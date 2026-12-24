import { createHmac, randomUUID, timingSafeEqual } from "node:crypto";
import type { AppRuntime } from "./runtime";

export const PRIVACY_COOKIE = "pref_subject";

function signPrivacySubject(secret: string, subject: string): string {
  const signature = createHmac("sha256", secret).update(subject).digest("base64url");
  return `${subject}.${signature}`;
}

function verifyPrivacySubject(secret: string, token: string): string | null {
  const dot = token.lastIndexOf(".");
  if (dot <= 0) return null;
  const subject = token.slice(0, dot);
  const supplied = token.slice(dot + 1);
  const expected = createHmac("sha256", secret).update(subject).digest("base64url");
  const a = Buffer.from(supplied);
  const b = Buffer.from(expected);
  if (a.length !== b.length || !timingSafeEqual(a, b)) return null;
  return subject;
}

function readCookie(headers: Headers, name: string): string | null {
  const header = headers.get("cookie");
  if (!header) return null;
  for (const part of header.split(";")) {
    const index = part.indexOf("=");
    if (index > 0 && part.slice(0, index).trim() === name) {
      return part.slice(index + 1).trim();
    }
  }
  return null;
}

export function readPrivacySubjectCookie(headers: Headers, secret: string): string | null {
  const raw = readCookie(headers, PRIVACY_COOKIE);
  if (!raw) return null;
  try {
    return verifyPrivacySubject(secret, decodeURIComponent(raw));
  } catch {
    return null;
  }
}

export async function readPrivacySubject(
  runtime: AppRuntime,
  headers: Headers,
): Promise<{ subject: string; source: "session" | "preference_cookie" } | null> {
  const session = await runtime.auth.api.getSession({ headers });
  if (session) {
    return { subject: `user:${session.user.id}`, source: "session" };
  }
  const subject = readPrivacySubjectCookie(headers, runtime.config.betterAuthSecret);
  if (subject) return { subject, source: "preference_cookie" };
  return null;
}

export async function resolvePrivacySubject(
  runtime: AppRuntime,
  headers: Headers,
): Promise<{ subject: string; source: string; setCookie?: string }> {
  const existing = await readPrivacySubject(runtime, headers);
  if (existing) return existing;
  const subject = `visitor:${randomUUID()}`;
  const token = signPrivacySubject(runtime.config.betterAuthSecret, subject);
  const secure = runtime.config.appUrl.startsWith("https://") ? "; Secure" : "";
  return {
    subject,
    source: "preference_cookie",
    setCookie: `${PRIVACY_COOKIE}=${encodeURIComponent(token)}; Path=/; HttpOnly; SameSite=Lax; Max-Age=2592000${secure}`,
  };
}
