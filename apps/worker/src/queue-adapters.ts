import { createServer as createHttpServer, type Server as HttpServer } from "node:http";
import { createServer as createNetServer } from "node:net";
import { Queue, Worker } from "bullmq";
import { convertV4MiniflareOptions, Miniflare, NoOpLog } from "miniflare";

export interface QueueWakeMessage {
  readonly jobId: string;
  readonly trace: string;
}

export type QueueDeliveryDecision = "ack" | "retry";

export type QueueWakeHandler = (
  message: QueueWakeMessage,
  meta: { readonly attempt: number },
) => Promise<QueueDeliveryDecision>;

export interface QueueWakeAdapter {
  readonly name: "bullmq" | "cloudflare";
  setHandler(handler: QueueWakeHandler): void;
  publish(message: QueueWakeMessage): Promise<void>;
  close(): Promise<void>;
}

function parseRedisUrl(redisUrl: string): { host: string; port: number; password?: string } {
  let url: URL;
  try {
    url = new URL(redisUrl);
  } catch {
    throw new Error("REDIS_URL must be a valid redis:// URL");
  }
  if (url.protocol !== "redis:" && url.protocol !== "rediss:") {
    throw new Error("REDIS_URL must use redis:// or rediss://");
  }
  const port = url.port ? Number(url.port) : 6379;
  if (!Number.isSafeInteger(port) || port < 1 || port > 65535) {
    throw new Error("REDIS_URL port is invalid");
  }
  return {
    host: url.hostname,
    port,
    ...(url.password ? { password: decodeURIComponent(url.password) } : {}),
  };
}

export async function createBullMqWakeAdapter(options: {
  readonly queueName: string;
  readonly redisUrl?: string;
}): Promise<QueueWakeAdapter> {
  const connection = parseRedisUrl(
    options.redisUrl ?? process.env.REDIS_URL ?? "redis://127.0.0.1:6379",
  );
  const jobOptions = {
    attempts: 20,
    backoff: { type: "fixed" as const, delay: 100 },
    removeOnComplete: 100,
    removeOnFail: 100,
  };
  const queue = new Queue<QueueWakeMessage>(options.queueName, {
    connection,
    defaultJobOptions: jobOptions,
  });
  let handler: QueueWakeHandler = async () => "ack";
  const worker = new Worker<QueueWakeMessage>(
    options.queueName,
    async (job) => {
      const decision = await handler(job.data, { attempt: job.attemptsMade + 1 });
      if (decision === "retry") {
        throw new Error("Queue handler requested retry");
      }
      return { acknowledged: true };
    },
    { connection, concurrency: 1 },
  );
  const workerErrors: Error[] = [];
  worker.on("error", (error) => {
    workerErrors.push(error);
  });
  await worker.waitUntilReady();
  await queue.waitUntilReady();
  return {
    name: "bullmq",
    setHandler(next) {
      handler = next;
    },
    async publish(message) {
      if (workerErrors.length > 0) {
        throw workerErrors[0];
      }
      await queue.add("wake", message, jobOptions);
    },
    async close() {
      await worker.close();
      await queue.obliterate({ force: true }).catch(() => undefined);
      await queue.close();
    },
  };
}

async function freePort(): Promise<number> {
  const listener = createNetServer();
  await new Promise<void>((resolve, reject) => {
    listener.once("error", reject);
    listener.listen(0, "127.0.0.1", () => resolve());
  });
  const address = listener.address();
  const port = typeof address === "object" && address ? address.port : 0;
  await new Promise<void>((resolve) => listener.close(() => resolve()));
  return port;
}

export async function createCloudflareQueuesWakeAdapter(options: {
  readonly queueName: string;
}): Promise<QueueWakeAdapter> {
  let handler: QueueWakeHandler = async () => "ack";
  const bridgePort = await freePort();
  const bridgeUrl = `http://127.0.0.1:${bridgePort}/message`;
  const bridge: HttpServer = createHttpServer((request, response) => {
    if (request.method !== "POST" || request.url !== "/message") {
      response.writeHead(404, { "content-type": "application/json" });
      response.end(JSON.stringify({ action: "ack" }));
      return;
    }
    const chunks: Buffer[] = [];
    let size = 0;
    request.on("data", (chunk: Buffer) => {
      size += chunk.length;
      if (size <= 64 * 1024) chunks.push(chunk);
    });
    request.on("end", () => {
      void (async () => {
        if (size > 64 * 1024) {
          response.writeHead(200, { "content-type": "application/json" });
          response.end(JSON.stringify({ action: "retry" }));
          return;
        }
        let decision: QueueDeliveryDecision = "retry";
        try {
          const parsed = JSON.parse(Buffer.concat(chunks).toString("utf8")) as {
            body?: unknown;
            attempts?: unknown;
          };
          const body = parsed.body as { jobId?: unknown; trace?: unknown } | undefined;
          if (
            body &&
            typeof body.jobId === "string" &&
            typeof body.trace === "string" &&
            body.jobId.length > 0 &&
            body.trace.length > 0
          ) {
            decision = await handler(
              { jobId: body.jobId, trace: body.trace },
              { attempt: typeof parsed.attempts === "number" ? parsed.attempts : 1 },
            );
          }
        } catch {
          decision = "retry";
        }
        response.writeHead(200, { "content-type": "application/json" });
        response.end(JSON.stringify({ action: decision }));
      })();
    });
  });
  await new Promise<void>((resolve) => bridge.listen(bridgePort, "127.0.0.1", () => resolve()));

  const script = `
export default {
  async fetch() {
    return new Response("ok");
  },
  async queue(batch) {
    for (const message of batch.messages) {
      try {
        const response = await fetch(${JSON.stringify(bridgeUrl)}, {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ body: message.body, attempts: message.attempts })
        });
        const data = await response.json();
        if (data && data.action === "retry") {
          message.retry();
        } else {
          message.ack();
        }
      } catch {
        message.retry();
      }
    }
  }
};`;
  let miniflare: Miniflare;
  let producer: Awaited<ReturnType<Miniflare["getQueueProducer"]>>;
  try {
    miniflare = new Miniflare(
      convertV4MiniflareOptions({
        modules: true,
        script,
        compatibilityDate: "2026-01-01",
        queueProducers: { JOBS: { queueName: options.queueName } },
        queueConsumers: {
          [options.queueName]: {
            maxBatchSize: 1,
            maxBatchTimeout: 0.1,
            maxRetries: 20,
            retryDelay: 1,
          },
        },
        log: new NoOpLog(),
      }),
    );
    producer = await miniflare.getQueueProducer("JOBS");
  } catch (error) {
    await new Promise<void>((resolve) => bridge.close(() => resolve()));
    throw error;
  }
  return {
    name: "cloudflare",
    setHandler(next) {
      handler = next;
    },
    async publish(message) {
      await (producer as { send(message: QueueWakeMessage): Promise<unknown> }).send({
        jobId: message.jobId,
        trace: message.trace,
      });
    },
    async close() {
      try {
        await miniflare.dispose();
      } finally {
        await new Promise<void>((resolve) => bridge.close(() => resolve()));
      }
    },
  };
}
