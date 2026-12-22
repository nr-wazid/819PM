import { liveResponseSchema, readyResponseSchema } from "@sbp/contracts";

const NO_STORE_HEADERS = { "cache-control": "no-store" } as const;

export function liveResponse(): Response {
  const body = liveResponseSchema.parse({ status: "ok" });
  return Response.json(body, { status: 200, headers: NO_STORE_HEADERS });
}

export function readyResponse(): Response {
  const body = readyResponseSchema.parse({ status: "ready", checks: { config: "ok" } });
  return Response.json(body, { status: 200, headers: NO_STORE_HEADERS });
}
