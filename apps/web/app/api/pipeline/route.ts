import { authentication, database } from "../../../lib/server";
import { execute, listPipeline, PipelineError } from "../../../lib/pipeline";

export const dynamic = "force-dynamic";
const json = (body: unknown, status = 200) => Response.json(body, { status, headers: { "Cache-Control": "private, no-store" } });
async function handle(request: Request, write: boolean) {
  let renewedCookies: string[] = [];
  const respond = (body: unknown, status = 200) => {
    const response = json(body, status);
    for (const cookie of renewedCookies) response.headers.append("Set-Cookie", cookie);
    return response;
  };
  try {
    if (write) {
      const origin = request.headers.get("origin");
      const expected = new URL(process.env.BETTER_AUTH_URL ?? "").origin;
      if (!origin || origin !== expected || request.headers.get("content-type")?.split(";")[0] !== "application/json") return json({ error: "Request origin or content type is invalid." }, 403);
    }
    const sessionResult = await authentication().api.getSession({ headers: request.headers, returnHeaders: true });
    renewedCookies = sessionResult.headers.getSetCookie();
    const session = sessionResult.response;
    if (!session) return respond({ error: "Sign in to continue." }, 401);
    if (!write) return respond(await listPipeline(database(), session.user.id));
    if (Number(request.headers.get("content-length")) > 16_384) return json({ error: "Request too large." }, 413);
    const reader = request.body?.getReader();
    const chunks: Uint8Array[] = []; let size = 0;
    if (reader) {
      try {
        while (true) {
          const chunk = await reader.read(); if (chunk.done) break;
          size += chunk.value.byteLength;
          if (size > 16_384) { await reader.cancel(); return respond({ error: "Request too large." }, 413); }
          chunks.push(chunk.value);
        }
      } finally { reader.releaseLock(); }
    }
    const bytes = new Uint8Array(size); let offset = 0;
    for (const chunk of chunks) { bytes.set(chunk, offset); offset += chunk.byteLength; }
    const text = new TextDecoder().decode(bytes);
    let payload: unknown;
    try { payload = JSON.parse(text); } catch { return json({ error: "Invalid JSON." }, 400); }
    return respond(await execute(database(), session.user.id, request.headers.get("idempotency-key") ?? "", payload));
  } catch (error) {
    if (error instanceof PipelineError) return respond({ error: error.message }, error.status);
    // Database/auth failures never return credentials, query parameters or customer data.
    return json({ error: "The workspace is unavailable. Please retry shortly." }, 503);
  }
}
export const GET = (request: Request) => handle(request, false);
export const POST = (request: Request) => handle(request, true);
