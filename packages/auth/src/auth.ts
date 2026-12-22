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
import { magicLink } from "better-auth/plugins/magic-link";
import nodemailer from "nodemailer";

export interface CreateAuthOptions {
  readonly baseURL: string;
  readonly secret: string;
  readonly trustedOrigins?: readonly string[];
  readonly smtp: { readonly host: string; readonly port: number; readonly from: string };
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

  const transporter = nodemailer.createTransport({
    host: options.smtp.host,
    port: options.smtp.port,
    secure: false,
  });
  const sendMail = async (input: { to: string; subject: string; text: string }): Promise<void> => {
    await transporter.sendMail({
      from: options.smtp.from,
      to: input.to,
      subject: input.subject,
      text: input.text,
    });
  };

  return betterAuth({
    database: adapter,
    baseURL: options.baseURL,
    secret: options.secret,
    trustedOrigins: [...(options.trustedOrigins ?? [options.baseURL])],
    emailAndPassword: {
      enabled: true,
      revokeSessionsOnPasswordReset: true,
      sendResetPassword: async ({ user, url }) => {
        await sendMail({
          to: user.email,
          subject: "Reset your password",
          text: `Use this link to reset your password: ${url}`,
        });
      },
    },
    plugins: [
      magicLink({
        expiresIn: 300,
        sendMagicLink: async ({ email, url }) => {
          await sendMail({
            to: email,
            subject: "Sign in to Service Business Platform",
            text: `Use this link to sign in: ${url}`,
          });
        },
      }),
    ],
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
