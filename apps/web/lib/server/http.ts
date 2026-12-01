// Shared bounded request-body readers. Each caller keeps its own size limit,
// content-type requirement and error shape by supplying `fail`, which maps a
// failure kind to the caller's own error (status and message). This module
// deliberately has no dependency on any caller's error class.
export type BodyFailure =
  "unsupported-media-type" | "too-large" | "missing" | "invalid-json";
export type BodyFail = (failure: BodyFailure) => Error;
export type BodyOptions = {
  limit: number;
  fail: BodyFail;
  // When true, a declared Content-Length above the limit is rejected before
  // any bytes are read. The streamed size is always enforced regardless.
  checkContentLength?: boolean;
};
export type JsonBodyOptions = BodyOptions & {
  // Require a JSON Content-Type before reading anything.
  requireJsonContentType?: boolean;
  // Keep a leading UTF-8 byte-order mark instead of stripping it (a kept BOM
  // makes JSON.parse fail, which is how the proposal reader has always behaved).
  keepBom?: boolean;
};

export async function readBoundedBytes(
  request: Request,
  { limit, fail, checkContentLength = false }: BodyOptions,
): Promise<Uint8Array> {
  if (
    checkContentLength &&
    Number(request.headers.get("content-length") ?? 0) > limit
  )
    throw fail("too-large");
  const reader = request.body?.getReader();
  if (!reader) throw fail("missing");
  const chunks: Uint8Array[] = [];
  let size = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > limit) {
        await reader.cancel();
        throw fail("too-large");
      }
      chunks.push(value);
    }
  } finally {
    reader.releaseLock();
  }
  const bytes = new Uint8Array(size);
  let offset = 0;
  for (const chunk of chunks) {
    bytes.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return bytes;
}

// Raw text, e.g. for verifying an HMAC over the exact bytes received.
export async function readTextBody(
  request: Request,
  options: BodyOptions,
): Promise<string> {
  return new TextDecoder().decode(await readBoundedBytes(request, options));
}

export async function readJsonBody(
  request: Request,
  {
    requireJsonContentType = true,
    keepBom = false,
    ...options
  }: JsonBodyOptions,
): Promise<unknown> {
  if (
    requireJsonContentType &&
    !request.headers
      .get("content-type")
      ?.toLowerCase()
      .startsWith("application/json")
  )
    throw options.fail("unsupported-media-type");
  const bytes = await readBoundedBytes(request, options);
  let parsed: unknown;
  try {
    parsed = JSON.parse(
      new TextDecoder("utf-8", { ignoreBOM: keepBom }).decode(bytes),
    ) as unknown;
  } catch {
    throw options.fail("invalid-json");
  }
  // PostgreSQL text and jsonb cannot store NUL or a lone surrogate (it is not valid
  // UTF-8), so a body carrying one would only fail later as a database error. It is
  // refused here, as invalid JSON, instead.
  if (hasUnstorableText(parsed)) throw options.fail("invalid-json");
  return parsed;
}

// A NUL, or a UTF-16 surrogate without its partner. A regular expression rather than
// String.isWellFormed, so it needs no newer runtime or lib.
const UNSTORABLE =
  /\0|[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/;

// Looks at the parsed value, so an escaped backslash followed by the text u0000 is not
// mistaken for a NUL. Iterative (an explicit stack) so deep nesting cannot overflow the
// call stack, and read-only.
function hasUnstorableText(root: unknown): boolean {
  const pending: unknown[] = [root];
  while (pending.length) {
    const value = pending.pop();
    if (typeof value === "string") {
      if (UNSTORABLE.test(value)) return true;
    } else if (Array.isArray(value)) {
      for (const item of value) pending.push(item);
    } else if (typeof value === "object" && value !== null) {
      for (const key of Object.keys(value)) {
        if (UNSTORABLE.test(key)) return true;
        pending.push((value as Record<string, unknown>)[key]);
      }
    }
  }
  return false;
}
