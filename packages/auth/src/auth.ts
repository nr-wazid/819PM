import { createHash, randomUUID } from "node:crypto";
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
import { APIError, createAuthMiddleware } from "better-auth/api";
import { magicLink } from "better-auth/plugins/magic-link";
import { twoFactor } from "better-auth/plugins/two-factor";
import nodemailer from "nodemailer";

export interface CreateAuthOptions {
  readonly baseURL: string;
  readonly secret: string;
  readonly trustedOrigins?: readonly string[];
  readonly smtp: { readonly host: string; readonly port: number; readonly from: string };
}

export type Auth = ReturnType<typeof createAuth>;

export async function updateAuthUserEmail(
  auth: Auth,
  userId: string,
  email: string,
): Promise<void> {
  const context = await auth.$context;
  const updated = await context.internalAdapter.updateUser(userId, {
    email,
    emailVerified: true,
  });
  if (!updated) throw new Error("Auth user email update failed");
}

const TOTP_USED_CODE_TTL_MS = 10 * 60 * 1000;
const LOGIN_THROTTLE_MAX_FAILURES = 5;
const LOGIN_THROTTLE_WINDOW_MS = 15 * 60 * 1000;
const LOGIN_THROTTLE_LOCK_MS = 15 * 60 * 1000;
const SECURITY_ALERT_RULE_LOGIN = "login.repeated_failures";

function normalizeEmail(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const normalized = value.trim().toLowerCase();
  return normalized.length > 0 ? normalized : null;
}

function loginThrottleKey(email: string): string {
  return `login:${createHash("sha256").update(email).digest("hex")}`;
}

function loginAlertFingerprint(email: string): string {
  return createHash("sha256").update(`login-failures-alert:${email}`).digest("hex");
}

function hookPath(context: unknown): string | undefined {
  if (context && typeof context === "object" && "path" in context) {
    const path = (context as { path?: unknown }).path;
    if (typeof path === "string") return path;
  }
  return undefined;
}

function hashMfaCode(code: string): string {
  return createHash("sha256").update(code).digest("hex");
}

function _hookUserId(record: unknown): string | null {
  if (record && typeof record === "object" && "userId" in record) {
    const userId = (record as { userId?: unknown }).userId;
    if (typeof userId === "string" && userId.length > 0) return userId;
  }
  return null;
}

function returnedErrorCode(returned: unknown): string | null {
  if (!(returned instanceof Error)) return null;
  if (returned && typeof returned === "object" && "body" in returned) {
    const body = (returned as { body?: unknown }).body;
    if (body && typeof body === "object" && "code" in body) {
      const code = (body as { code?: unknown }).code;
      if (typeof code === "string") return code;
    }
  }
  return "UNKNOWN";
}

function returnedUser(returned: unknown): { id?: string; twoFactorEnabled?: boolean } | null {
  if (returned instanceof Error || !returned || typeof returned !== "object") return null;
  if (!("user" in returned)) return null;
  const user = (returned as { user?: unknown }).user;
  return user && typeof user === "object"
    ? (user as { id?: string; twoFactorEnabled?: boolean })
    : null;
}

function hookSessionUserId(ctx: unknown): string | null {
  const context = (ctx as { context?: { session?: unknown } }).context;
  const session = context?.session;
  if (session && typeof session === "object" && "user" in session) {
    const user = (session as { user?: unknown }).user;
    if (user && typeof user === "object" && "id" in user) {
      const id = (user as { id?: unknown }).id;
      if (typeof id === "string" && id.length > 0) return id;
    }
  }
  return null;
}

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

  async function appendMfaAudit(
    action: string,
    userId: string,
    change: Record<string, unknown>,
    trace = randomUUID(),
  ): Promise<void> {
    await database.transaction(async (tx) => {
      await tx.audit.append({
        actorKey: `user:${userId}`,
        action,
        targetKey: `user:${userId}`,
        outcome: "success",
        change,
        trace,
        at: systemClock.nowMs(),
      });
    });
  }

  async function appendLoginRecord(method: string, userId: string): Promise<void> {
    try {
      await database.transaction(async (tx) => {
        await tx.loginRecords.append({
          userId,
          method,
          outcome: "success",
          at: systemClock.nowMs(),
        });
      });
    } catch {
      // A login record is a security aid; the already-created session stays valid.
    }
  }

  return betterAuth({
    database: adapter,
    baseURL: options.baseURL,
    secret: options.secret,
    trustedOrigins: [...(options.trustedOrigins ?? [options.baseURL])],
    rateLimit: {
      customRules: {
        "/sign-in/email": false,
      },
    },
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
      twoFactor({
        issuer: "Service Business Platform",
      }),
    ],
    hooks: {
      before: createAuthMiddleware(async (ctx) => {
        if (ctx.path === "/magic-link/verify") {
          const query = (ctx as { query?: Record<string, unknown> }).query ?? {};
          const requestUrl = (ctx as { request?: { url?: string } }).request?.url;
          const token =
            typeof query.token === "string"
              ? query.token
              : requestUrl
                ? (new URL(requestUrl).searchParams.get("token") ?? "")
                : "";
          if (!token) return;
          try {
            const identifier = `magic-link:${token}`;
            const record = await ctx.context.internalAdapter.findVerificationValue(identifier);
            if (!record || new Date(record.expiresAt).getTime() <= Date.now()) return;
            const parsed = JSON.parse(record.value) as { type?: unknown; email?: unknown };
            if (parsed.type !== "magic-link" || typeof parsed.email !== "string") return;
            const found = await ctx.context.internalAdapter.findUserByEmail(parsed.email);
            const user = found?.user as { id?: string; twoFactorEnabled?: boolean } | undefined;
            if (!user?.twoFactorEnabled || !user.id) return;
            await ctx.context.internalAdapter.consumeVerificationValue(identifier);
            await appendMfaAudit("mfa.magic_link_blocked", user.id, { method: "magic_link" });
            const fallback = new URL("/sign-in", ctx.context.baseURL);
            fallback.searchParams.set("error", "mfa_required");
            throw ctx.redirect(fallback.toString());
          } catch (error) {
            if (
              error instanceof APIError ||
              (error instanceof Error && error.name === "APIError")
            ) {
              throw error;
            }
            // If resolution fails, let the normal endpoint handle or deny the link.
          }
          return;
        }
        if (ctx.path === "/sign-in/email") {
          const email = normalizeEmail((ctx.body as { email?: unknown } | undefined)?.email);
          if (!email) return;
          const key = loginThrottleKey(email);
          const throttle = await database.transaction(async (tx) => tx.security.getThrottle(key));
          if (throttle?.lockedUntil !== null && throttle?.lockedUntil !== undefined) {
            if (throttle.lockedUntil > Date.now()) {
              throw new APIError("TOO_MANY_REQUESTS", {
                code: "LOGIN_THROTTLED",
                message: "Too many failed sign-in attempts. Try again later.",
              });
            }
          }
          return;
        }
        if (ctx.path !== "/two-factor/verify-totp") return;
        const codeValue = (ctx.body as { code?: unknown } | undefined)?.code;
        const code = typeof codeValue === "string" ? codeValue.trim() : "";
        if (!/^\d{6}$/.test(code)) return;
        try {
          const twoFactorCookie = ctx.context.createAuthCookie("two_factor");
          const identifier = await ctx.getSignedCookie(twoFactorCookie.name, ctx.context.secret);
          if (!identifier) return;
          const verification = await ctx.context.internalAdapter.findVerificationValue(identifier);
          if (!verification || new Date(verification.expiresAt).getTime() <= Date.now()) return;
          const userId = verification.value;
          const now = Date.now();
          const codeHash = hashMfaCode(code);
          const claimed = await database.transaction(async (tx) => {
            await tx.mfa.pruneUsedCodes(now - TOTP_USED_CODE_TTL_MS);
            return tx.mfa.claimUsedCode({ userId, kind: "totp", codeHash, at: now });
          });
          if (!claimed) {
            throw new APIError("UNAUTHORIZED", {
              message:
                "This verification code has already been used. Wait for a new code and try again.",
              code: "CODE_ALREADY_USED",
            });
          }
        } catch (error) {
          if (error instanceof APIError || (error instanceof Error && error.name === "APIError"))
            throw error;
          // Challenge resolution is best-effort; the endpoint still validates the challenge.
        }
      }),
      after: createAuthMiddleware(async (ctx) => {
        if (ctx.path === "/sign-in/email") {
          const returned = ctx.context.returned;
          if (returnedErrorCode(returned) === "LOGIN_THROTTLED") return;
          const email = normalizeEmail((ctx.body as { email?: unknown } | undefined)?.email);
          const newSession = (
            ctx.context as { newSession?: { user?: { id?: string; twoFactorEnabled?: boolean } } }
          ).newSession;
          if (newSession?.user?.id) {
            if (email) {
              await database.transaction(async (tx) =>
                tx.security.clearLoginFailures(loginThrottleKey(email)),
              );
            }
            if (!newSession.user.twoFactorEnabled) {
              await appendLoginRecord("password", newSession.user.id);
            }
            return;
          }
          if (!email) return;
          const now = systemClock.nowMs();
          let userId: string | null = null;
          try {
            const found = await ctx.context.internalAdapter.findUserByEmail(email);
            const candidate = found?.user as { id?: string } | undefined;
            userId = candidate?.id ?? null;
          } catch {
            userId = null;
          }
          const trace = randomUUID();
          await database.transaction(async (tx) => {
            const outcome = await tx.security.recordLoginFailure({
              throttleKey: loginThrottleKey(email),
              fingerprint: loginAlertFingerprint(email),
              userId,
              now,
              windowMs: LOGIN_THROTTLE_WINDOW_MS,
              maxFailures: LOGIN_THROTTLE_MAX_FAILURES,
              lockMs: LOGIN_THROTTLE_LOCK_MS,
              rule: SECURITY_ALERT_RULE_LOGIN,
              severity: "warning",
            });
            await tx.loginRecords.append({
              ...(userId ? { userId } : {}),
              method: "password",
              outcome: "failure",
              at: now,
            });
            if (outcome.thresholdReached && outcome.alert) {
              await tx.audit.append({
                actorKey: "system:auth",
                action: outcome.alertCreated ? "security.alert.opened" : "security.alert.updated",
                targetKey: `alert:${outcome.alert.id}`,
                outcome: "success",
                change: {
                  alertId: outcome.alert.id,
                  rule: outcome.alert.rule,
                  severity: outcome.alert.severity,
                  occurrences: outcome.alert.occurrences,
                  reopened: outcome.alertReopened,
                  locked: outcome.locked,
                },
                trace,
                at: now,
              });
              await tx.outbox.append({
                aggregateType: "security_alert",
                aggregateId: outcome.alert.id,
                streamSequence: outcome.alert.revision,
                eventType: "security.alerted",
                eventVersion: 1,
                occurredAt: now,
                trace,
                payload: {
                  alertId: outcome.alert.id,
                  severity: outcome.alert.severity,
                  rule: outcome.alert.rule,
                },
                availableAt: now,
              });
            }
          });
          return;
        }
        if (ctx.path === "/two-factor/enable") {
          const returned = ctx.context.returned;
          if (
            returned &&
            !(returned instanceof Error) &&
            typeof returned === "object" &&
            "totpURI" in returned
          ) {
            const userId = hookSessionUserId(ctx);
            if (userId) {
              await appendMfaAudit("mfa.enrollment_started", userId, {
                method: "totp",
                recoveryIssued: true,
              });
            }
          }
          return;
        }
        if (ctx.path === "/two-factor/verify-backup-code") {
          const recoveredUser = returnedUser(ctx.context.returned);
          if (recoveredUser?.id) {
            await appendMfaAudit("mfa.recovery_used", recoveredUser.id, { method: "backup_code" });
            await appendLoginRecord("mfa_recovery", recoveredUser.id);
          }
          return;
        }
        if (ctx.path === "/two-factor/disable") {
          const disabledReturned = ctx.context.returned;
          if (
            disabledReturned &&
            !(disabledReturned instanceof Error) &&
            typeof disabledReturned === "object" &&
            "status" in disabledReturned
          ) {
            const userId = hookSessionUserId(ctx);
            if (userId) await appendMfaAudit("mfa.disabled", userId, { method: "totp" });
          }
          return;
        }
        if (ctx.path !== "/two-factor/verify-totp") return;
        const returned = ctx.context.returned;
        if (!(returned instanceof Error)) {
          const enrolledUserId = hookSessionUserId(ctx);
          if (enrolledUserId) {
            await appendMfaAudit("mfa.enabled", enrolledUserId, { method: "totp" });
          } else {
            const verifiedUser = returnedUser(returned);
            if (verifiedUser?.id) {
              await appendMfaAudit("mfa.totp_verified", verifiedUser.id, { method: "totp" });
              await appendLoginRecord("mfa_totp", verifiedUser.id);
            }
          }
          return;
        }
        if (returnedErrorCode(returned) === "CODE_ALREADY_USED") return;
        const codeValue = (ctx.body as { code?: unknown } | undefined)?.code;
        const code = typeof codeValue === "string" ? codeValue.trim() : "";
        if (!/^\d{6}$/.test(code)) return;
        try {
          const twoFactorCookie = ctx.context.createAuthCookie("two_factor");
          const identifier = await ctx.getSignedCookie(twoFactorCookie.name, ctx.context.secret);
          if (!identifier) return;
          const verification = await ctx.context.internalAdapter.findVerificationValue(identifier);
          if (!verification) return;
          await database.transaction(async (tx) => {
            await tx.mfa.releaseUsedCode({
              userId: verification.value,
              kind: "totp",
              codeHash: hashMfaCode(code),
            });
          });
        } catch {
          // A failed attempt leaves no session; stale claims expire automatically.
        }
      }),
    },
    databaseHooks: {
      session: {
        create: {
          after: async (session, context) => {
            if (hookPath(context) !== "/magic-link/verify") return;
            await appendLoginRecord("magic_link", session.userId);
          },
        },
      },
    },
    telemetry: {
      enabled: false,
    },
  });
}
