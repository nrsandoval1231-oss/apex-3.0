import {
  getAuth,
  trackAuthFailures,
  type AuthRequestScope,
} from "../../../../lib/server/auth";
import { withDatabase } from "../../../../lib/server/db";
import {
  isInvalidTextInput,
  reportServerError,
} from "../../../../lib/server/observability";
const unavailable = () =>
  Response.json(
    { error: "Authentication is unavailable. Check server configuration." },
    { status: 503 },
  );
// A NUL in a token, state or similar is the caller's mistake, not a server fault: it is
// answered 400 and only counted by a static, unreported log line.
const badInput = () => {
  console.error("auth_bad_input");
  return Response.json(
    { error: "The request contains characters that are not allowed." },
    { status: 400 },
  );
};
async function handler(request: Request) {
  // Shared with the auth logger (see auth.ts) so a failure is reported exactly once.
  const scope: AuthRequestScope = { reported: false, badInput: false };
  try {
    const response = await trackAuthFailures(scope, () =>
      withDatabase(async () => (await getAuth()).handler(request)),
    );
    if (response.status < 500) return response;
    // Better Auth answered a server error itself. Whatever it logged has been reported
    // or recognised as bad input; if neither happened, report it here. The response is
    // replaced, so its headers, Set-Cookie included, are dropped on purpose: a request
    // that failed on the server should not change the caller's session state, and the
    // caller can retry.
    if (!scope.reported && scope.badInput) return badInput();
    if (!scope.reported) {
      scope.reported = true;
      reportServerError(new Error("Better Auth returned a server error"), {
        route: "auth",
        status: 503,
      });
    }
    return unavailable();
  } catch (error) {
    if (!scope.reported && isInvalidTextInput(error)) return badInput();
    if (!scope.reported)
      reportServerError(error, { route: "auth", status: 503 });
    return unavailable();
  }
}
export const GET = handler;
export const POST = handler;
