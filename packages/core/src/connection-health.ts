export type ConnectionStatus = "configured" | "connected" | "error" | "disconnected";
export type ConnectionHealthStatus = ConnectionStatus | "expired";

export interface ConnectionHealthSource {
  readonly state: ConnectionStatus;
  readonly config: Readonly<Record<string, unknown>>;
  readonly lastErrorCode?: string | null;
}

export interface ConnectionHealth {
  readonly status: ConnectionHealthStatus;
  readonly healthy: boolean;
  readonly expiresAt: number | null;
  readonly reason: string;
  readonly recovery: string | null;
}

export function isValidConnectionExpiresAt(value: unknown): value is number {
  return typeof value === "number" && Number.isSafeInteger(value) && value > 0;
}

export function readConnectionExpiresAt(config: Readonly<Record<string, unknown>>): number | null {
  const value = config.expiresAt;
  return isValidConnectionExpiresAt(value) ? value : null;
}

export function connectionConfigWithExpiry(
  config: Readonly<Record<string, unknown>>,
  expiresAt: number | null | undefined,
): Record<string, unknown> {
  const next: Record<string, unknown> = { ...config };
  if (expiresAt === undefined) return next;
  if (expiresAt === null) {
    delete next.expiresAt;
    return next;
  }
  next.expiresAt = expiresAt;
  return next;
}

export function connectionHealth(source: ConnectionHealthSource, now: number): ConnectionHealth {
  const expiresAt = readConnectionExpiresAt(source.config);
  if (source.state === "disconnected") {
    return {
      status: "disconnected",
      healthy: false,
      expiresAt,
      reason: "disconnected",
      recovery: "Reconnect the provider and test the connection before continuing.",
    };
  }
  if (expiresAt !== null && expiresAt <= now) {
    return {
      status: "expired",
      healthy: false,
      expiresAt,
      reason: "provider_expired",
      recovery:
        "Renew the provider credential or expiry and test the connection before continuing.",
    };
  }
  if (source.state === "connected") {
    return {
      status: "connected",
      healthy: true,
      expiresAt,
      reason: "connected",
      recovery: null,
    };
  }
  if (source.state === "error") {
    return {
      status: "error",
      healthy: false,
      expiresAt,
      reason: source.lastErrorCode ?? "provider_error",
      recovery: "Check the provider credential and authorization, then test the connection again.",
    };
  }
  return {
    status: "configured",
    healthy: false,
    expiresAt,
    reason: "not_tested",
    recovery: "Test the connection to verify its provider capabilities.",
  };
}
