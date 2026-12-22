import { schemaLevelFor } from "@sbp/database";
import { notReadyResponse, readyResponse } from "@/http/probes";
import { getRuntime } from "@/runtime";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

export async function GET(): Promise<Response> {
  try {
    const appRuntime = await getRuntime();
    const healthy = await appRuntime.database.transaction(async (tx) => {
      const installation = await tx.installations.getSingleton();
      return (
        installation !== null &&
        installation.schemaLevel === schemaLevelFor(appRuntime.database.dialect)
      );
    });
    return healthy ? readyResponse() : notReadyResponse();
  } catch {
    return notReadyResponse();
  }
}
