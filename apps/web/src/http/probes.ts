import { liveResponseSchema, notReadyResponseSchema, readyResponseSchema } from "@sbp/contracts";

const NO_STORE_HEADERS = { "cache-control": "no-store" } as const;

export function liveResponse(): Response {
  const body = liveResponseSchema.parse({ status: "ok" });
  return Response.json(body, { status: 200, headers: NO_STORE_HEADERS });
}

export function readyResponse(): Response {
  const body = readyResponseSchema.parse({ status: "ready" });
  return Response.json(body, { status: 200, headers: NO_STORE_HEADERS });
}

export function notReadyResponse(): Response {
  const body = notReadyResponseSchema.parse({ status: "not_ready" });
  return Response.json(body, { status: 503, headers: NO_STORE_HEADERS });
}
