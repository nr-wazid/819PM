import { type Auth, claimInstallationOwner, createAuth } from "@sbp/auth";
import { type Clock, systemClock } from "@sbp/core";
import { type DatabaseHandle, openPostgresDatabase } from "@sbp/database";
import { type AppConfig, loadConfig } from "./config";

export interface AppRuntime {
  readonly config: AppConfig;
  readonly database: DatabaseHandle;
  readonly auth: Auth;
  readonly clock: Clock;
  readonly claimToken: string;
  claimOwner(input: {
    email: string;
    credential: string;
    claimProof: string;
    traceId?: string;
  }): Promise<{ userId: string; traceId: string }>;
}

let runtimePromise: Promise<AppRuntime> | undefined;

async function createRuntime(): Promise<AppRuntime> {
  const config = loadConfig(process.env);
  let database: DatabaseHandle;
  if (config.dbDialect === "postgres") {
    database = openPostgresDatabase(config.databaseUrl as string);
  } else {
    // Loaded only at runtime on Bun so Next.js build workers never evaluate bun:sqlite.
    const { openSqliteDatabase } = await import("@sbp/database/sqlite");
    database = openSqliteDatabase(config.sqlitePath as string);
  }
  const auth = createAuth(database, {
    baseURL: config.appUrl,
    secret: config.betterAuthSecret,
    trustedOrigins: [config.appOrigin],
    smtp: { host: config.smtpHost, port: config.smtpPort, from: config.smtpFrom },
  });
  const clock = systemClock;
  return {
    config,
    database,
    auth,
    clock,
    claimToken: config.installClaimToken,
    claimOwner: (input) =>
      claimInstallationOwner(
        {
          database,
          auth,
          claimToken: config.installClaimToken,
          clock,
        },
        input,
      ),
  };
}

export function getRuntime(): Promise<AppRuntime> {
  runtimePromise ??= createRuntime();
  return runtimePromise;
}

export async function closeRuntime(): Promise<void> {
  const pending = runtimePromise;
  runtimePromise = undefined;
  if (!pending) {
    return;
  }
  const runtime = await pending;
  await runtime.database.close();
}
