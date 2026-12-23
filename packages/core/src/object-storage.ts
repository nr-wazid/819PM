import { createHash, createHmac } from "node:crypto";

export interface ObjectStorageConfig {
  readonly endpoint: string;
  readonly region: string;
  readonly accessKeyId: string;
  readonly secretAccessKey: string;
  readonly bucket: string;
}

export interface ObjectStorage {
  putObject(input: {
    key: string;
    bytes: Uint8Array;
    contentType: string;
  }): Promise<{ readonly key: string; readonly size: number; readonly digest: string }>;
  getObject(key: string): Promise<Uint8Array>;
  headObject(key: string): Promise<{ readonly exists: boolean; readonly size: number }>;
  deleteObject(key: string): Promise<void>;
  ensureBucket(): Promise<void>;
}

export class ObjectStorageError extends Error {
  readonly status: number;
  constructor(message: string, status: number) {
    super(message);
    this.name = "ObjectStorageError";
    this.status = status;
  }
}

function sha256Hex(value: Uint8Array | string): string {
  return createHash("sha256").update(value).digest("hex");
}
function hmac(key: string | Buffer, value: string): Buffer {
  return createHmac("sha256", key).update(value).digest();
}
function encodeKeyPath(key: string): string {
  return key
    .split("/")
    .map((segment) => encodeURIComponent(segment))
    .join("/");
}
function amzDate(now: Date): string {
  return now
    .toISOString()
    .replace(/[-:]/g, "")
    .replace(/\.\d{3}/, "");
}

async function signedFetch(
  config: ObjectStorageConfig,
  input: {
    method: string;
    path: string;
    body?: Uint8Array;
    contentType?: string;
  },
): Promise<Response> {
  const url = new URL(input.path, `${config.endpoint.replace(/\/+$/, "")}/`);
  const host = url.host;
  const now = new Date();
  const timestamp = amzDate(now);
  const date = timestamp.slice(0, 8);
  const payloadHash = sha256Hex(input.body ?? "");
  const canonicalHeaders = `host:${host}\nx-amz-content-sha256:${payloadHash}\nx-amz-date:${timestamp}\n`;
  const signedHeaders = "host;x-amz-content-sha256;x-amz-date";
  const canonicalRequest = `${input.method}\n${url.pathname}\n\n${canonicalHeaders}\n${signedHeaders}\n${payloadHash}`;
  const scope = `${date}/${config.region}/s3/aws4_request`;
  const stringToSign = `AWS4-HMAC-SHA256\n${timestamp}\n${scope}\n${sha256Hex(canonicalRequest)}`;
  const kDate = hmac(`AWS4${config.secretAccessKey}`, date);
  const kRegion = hmac(kDate, config.region);
  const kService = hmac(kRegion, "s3");
  const kSigning = hmac(kService, "aws4_request");
  const signature = createHmac("sha256", kSigning).update(stringToSign).digest("hex");
  const authorization = `AWS4-HMAC-SHA256 Credential=${config.accessKeyId}/${scope}, SignedHeaders=${signedHeaders}, Signature=${signature}`;
  const headers: Record<string, string> = {
    host,
    "x-amz-content-sha256": payloadHash,
    "x-amz-date": timestamp,
    authorization,
  };
  if (input.contentType) headers["content-type"] = input.contentType;
  return fetch(url, {
    method: input.method,
    headers,
    ...(input.body ? { body: input.body as unknown as BodyInit } : {}),
  });
}

export function createObjectStorage(config: ObjectStorageConfig): ObjectStorage {
  const bucketPath = `/${encodeURIComponent(config.bucket)}`;
  return {
    async ensureBucket(): Promise<void> {
      const response = await signedFetch(config, { method: "PUT", path: bucketPath });
      if (response.status === 200 || response.status === 409) return;
      const text = await response.text().catch(() => "");
      throw new ObjectStorageError(
        `Object storage bucket setup failed (${response.status}): ${text.slice(0, 120)}`,
        response.status,
      );
    },
    async putObject(input): Promise<{ key: string; size: number; digest: string }> {
      const response = await signedFetch(config, {
        method: "PUT",
        path: `${bucketPath}/${encodeKeyPath(input.key)}`,
        body: input.bytes,
        contentType: input.contentType,
      });
      if (!response.ok) {
        const text = await response.text().catch(() => "");
        throw new ObjectStorageError(
          `Object storage put failed (${response.status}): ${text.slice(0, 120)}`,
          response.status,
        );
      }
      await response.body?.cancel().catch(() => undefined);
      return { key: input.key, size: input.bytes.byteLength, digest: sha256Hex(input.bytes) };
    },
    async getObject(key: string): Promise<Uint8Array> {
      const response = await signedFetch(config, {
        method: "GET",
        path: `${bucketPath}/${encodeKeyPath(key)}`,
      });
      if (!response.ok) {
        await response.body?.cancel().catch(() => undefined);
        throw new ObjectStorageError(
          `Object storage get failed (${response.status})`,
          response.status,
        );
      }
      return new Uint8Array(await response.arrayBuffer());
    },
    async headObject(key: string): Promise<{ exists: boolean; size: number }> {
      const response = await signedFetch(config, {
        method: "HEAD",
        path: `${bucketPath}/${encodeKeyPath(key)}`,
      });
      if (response.status === 404) {
        await response.body?.cancel().catch(() => undefined);
        return { exists: false, size: 0 };
      }
      if (!response.ok) {
        await response.body?.cancel().catch(() => undefined);
        throw new ObjectStorageError(
          `Object storage head failed (${response.status})`,
          response.status,
        );
      }
      const length = Number(response.headers.get("content-length") ?? "0");
      await response.body?.cancel().catch(() => undefined);
      return { exists: true, size: Number.isFinite(length) ? length : 0 };
    },
    async deleteObject(key: string): Promise<void> {
      const response = await signedFetch(config, {
        method: "DELETE",
        path: `${bucketPath}/${encodeKeyPath(key)}`,
      });
      if (response.status === 404 || response.ok) {
        await response.body?.cancel().catch(() => undefined);
        return;
      }
      await response.body?.cancel().catch(() => undefined);
      throw new ObjectStorageError(
        `Object storage delete failed (${response.status})`,
        response.status,
      );
    },
  };
}
