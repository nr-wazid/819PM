import type { Clock, InstallationRecord } from "@sbp/core";
import { type DatabaseHandle, schemaLevelFor } from "@sbp/database";

export interface HealthCheckResult {
  readonly key: "installation";
  readonly state: "ok" | "degraded" | "failed";
  readonly detailCode: string;
  readonly latencyMs: number;
  readonly observedAt: number;
  readonly installationId: string | null;
}

export async function checkInstallationHealth(
  database: DatabaseHandle,
  clock: Clock,
): Promise<HealthCheckResult> {
  const wallStart = performance.now();
  let record: InstallationRecord | null = null;
  let storageFailure = false;

  try {
    record = await database.transaction(async (tx) => tx.installations.getSingleton());
  } catch {
    storageFailure = true;
  }

  const latencyMs = Math.max(0, Math.round(performance.now() - wallStart));
  const observedAt = clock.nowMs();

  if (storageFailure) {
    return {
      key: "installation",
      state: "failed",
      detailCode: "storage_unavailable",
      latencyMs,
      observedAt,
      installationId: null,
    };
  }
  if (!record) {
    return {
      key: "installation",
      state: "failed",
      detailCode: "installation_missing",
      latencyMs,
      observedAt,
      installationId: null,
    };
  }
  if (record.schemaLevel !== schemaLevelFor(database.dialect)) {
    return {
      key: "installation",
      state: "degraded",
      detailCode: "schema_mismatch",
      latencyMs,
      observedAt,
      installationId: record.id,
    };
  }
  if (record.operatingState !== "active") {
    return {
      key: "installation",
      state: "degraded",
      detailCode: `state_${record.operatingState}`,
      latencyMs,
      observedAt,
      installationId: record.id,
    };
  }
  return {
    key: "installation",
    state: "ok",
    detailCode: "ok",
    latencyMs,
    observedAt,
    installationId: record.id,
  };
}
