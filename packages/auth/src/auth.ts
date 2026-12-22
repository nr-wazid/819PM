import { systemClock } from "@sbp/core";
import {
  type DatabaseHandle,
  type PostgresDatabaseHandle,
  postgresAuthSchema,
  sqliteAuthSchema,
} from "@sbp/database";
import type { SqliteDatabaseHandle } from "@sbp/database/sqlite";
import { betterAuth } from "better-auth";
import { drizzleAdapter } from "better-auth/adapters/drizzle";

export interface CreateAuthOptions {
  readonly baseURL: string;
  readonly secret: string;
  readonly trustedOrigins?: readonly string[];
}

export type Auth = ReturnType<typeof createAuth>;

export function createAuth(database: DatabaseHandle, options: CreateAuthOptions) {
  const adapter =
    database.dialect === "sqlite"
      ? drizzleAdapter((database as SqliteDatabaseHandle).drizzle, {
          provider: "sqlite",
          schema: sqliteAuthSchema,
        })
      : drizzleAdapter((database as PostgresDatabaseHandle).drizzle, {
          provider: "pg",
          schema: postgresAuthSchema,
        });
  if (!adapter) {
    throw new Error("Unsupported database handle for authentication");
  }

  return betterAuth({
    database: adapter,
    baseURL: options.baseURL,
    secret: options.secret,
    trustedOrigins: [...(options.trustedOrigins ?? [options.baseURL])],
    emailAndPassword: {
      enabled: true,
    },
    databaseHooks: {
      session: {
        create: {
          after: async (session) => {
            try {
              await database.transaction(async (tx) => {
                await tx.loginRecords.append({
                  userId: session.userId,
                  method: "password",
                  outcome: "success",
                  at: systemClock.nowMs(),
                });
              });
            } catch {
              // A login record is a security aid; the already-created session stays valid.
            }
          },
        },
      },
    },
    telemetry: {
      enabled: false,
    },
  });
}
