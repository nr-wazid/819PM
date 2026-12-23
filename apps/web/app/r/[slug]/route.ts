import { randomUUID } from "node:crypto";
import { resolvePublicShortLink } from "@/links";
import { getRuntime } from "@/runtime";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

function htmlResponse(status: number, title: string, message: string, traceId: string): Response {
  const body = `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${title}</title></head><body><h1>${title}</h1><p>${message}</p></body></html>`;
  return new Response(body, {
    status,
    headers: {
      "content-type": "text/html; charset=utf-8",
      "cache-control": "no-store",
      "x-trace-id": traceId,
    },
  });
}

export async function GET(
  request: Request,
  context: { params: Promise<{ slug: string }> },
): Promise<Response> {
  const traceId = randomUUID();
  try {
    const { slug } = await context.params;
    const runtime = await getRuntime();
    const result = await resolvePublicShortLink(runtime, slug, request.headers, traceId);
    if (result.kind === "redirect") {
      const headers: Record<string, string> = {
        location: result.destination,
        "cache-control": "no-store",
        "x-trace-id": traceId,
      };
      if (result.referralInvite) {
        const maxAge = Math.max(1, Math.floor((result.referralInvite.until - Date.now()) / 1000));
        headers["set-cookie"] =
          `sbp_referral=${encodeURIComponent(result.referralInvite.inviteId)}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${maxAge}`;
      }
      return new Response(null, { status: 302, headers });
    }
    if (result.kind === "expired") {
      return htmlResponse(
        410,
        "This short link has expired",
        "The printed code still points here, but its destination is no longer active.",
        traceId,
      );
    }
    if (result.kind === "disabled") {
      return htmlResponse(
        410,
        "This short link is disabled",
        "The printed code still points here, but the owner has disabled it.",
        traceId,
      );
    }
    return htmlResponse(
      404,
      "Short link not found",
      "No tracking link matches this address.",
      traceId,
    );
  } catch {
    return htmlResponse(
      500,
      "Short link unavailable",
      "The destination could not be resolved. Please try again.",
      traceId,
    );
  }
}
