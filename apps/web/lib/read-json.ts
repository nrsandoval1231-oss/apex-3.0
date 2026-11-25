/**
 * Read a fetch response body as JSON without trusting it to be JSON.
 *
 * `response.json()` throws "Unexpected token <" when a proxy, the platform or
 * a crashed route answers with an HTML error page, which hides the real
 * failure from the user. This helper:
 * - returns the parsed JSON (any shape, as `response.json()` would);
 * - returns `{}` for an empty body, or for a non-JSON body on an error
 *   status, so callers' `result.error ?? "fallback"` messages still apply;
 * - throws a readable error when a successful status carries a non-JSON body.
 */
export const unexpectedResponseMessage =
  "The server sent an unexpected response. Please retry.";

// The result mirrors Response.json(), whose callers read fields such as `error`.
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export async function readJsonBody(response: Response): Promise<any> {
  let text: string;
  try {
    text = await response.text();
  } catch {
    if (response.ok) throw new Error(unexpectedResponseMessage);
    return {};
  }
  if (!text.trim()) return {};
  try {
    return JSON.parse(text);
  } catch {
    if (response.ok) throw new Error(unexpectedResponseMessage);
    return {};
  }
}
