import { getRuntime } from "@/runtime";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

async function handle(request: Request): Promise<Response> {
  const runtime = await getRuntime();
  return runtime.auth.handler(request);
}

export { handle as GET, handle as POST };
