#!/usr/bin/env bun
import { createServer } from "node:http";
import { fileURLToPath } from "node:url";
import { ConfigError, loadConfig } from "./config";

Object.assign(process.env, { NODE_ENV: "production" });

let port: number;
try {
  const config = loadConfig(process.env);
  port = config.port;
} catch (error) {
  const message = error instanceof ConfigError ? error.message : "Invalid configuration.";
  process.stderr.write(`Startup configuration error: ${message}\n`);
  process.exit(1);
}

const appDirectory = fileURLToPath(new URL("..", import.meta.url));

const nextModule = await import("next");
const next = nextModule.default;

const app = next({
  dev: false,
  dir: appDirectory,
  hostname: "0.0.0.0",
  port,
});

await app.prepare();

const handle = app.getRequestHandler();
const server = createServer((request, response) => {
  void handle(request, response).catch(() => {
    if (response.headersSent) {
      response.end();
      return;
    }
    response.statusCode = 500;
    response.setHeader("content-type", "application/json");
    response.end(
      JSON.stringify({
        code: "INTERNAL_ERROR",
        message: "The request could not be completed.",
        traceId: crypto.randomUUID(),
        retryable: false,
      }),
    );
  });
});

server.on("error", (error) => {
  process.stderr.write(`Server error: ${error.message}\n`);
  process.exit(1);
});

server.listen(port, "0.0.0.0", () => {
  process.stdout.write(`Service Business Platform listening on port ${port}\n`);
});

let shuttingDown = false;
function shutdown(): void {
  if (shuttingDown) {
    return;
  }
  shuttingDown = true;
  server.close(() => {
    process.exit(0);
  });
  setTimeout(() => {
    process.exit(0);
  }, 2000).unref();
}

process.on("SIGTERM", shutdown);
process.on("SIGINT", shutdown);
