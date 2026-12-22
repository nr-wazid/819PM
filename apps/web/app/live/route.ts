import { liveResponse } from "@/http/probes";

export const dynamic = "force-dynamic";

export function GET(): Response {
  return liveResponse();
}
