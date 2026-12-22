import { createApiApp } from "@/http/app";
import { getRuntime } from "@/runtime";

const app = createApiApp({ getRuntime });

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

const handler = (request: Request): Response | Promise<Response> => app.fetch(request);

export {
  handler as DELETE,
  handler as GET,
  handler as HEAD,
  handler as OPTIONS,
  handler as PATCH,
  handler as POST,
  handler as PUT,
};
