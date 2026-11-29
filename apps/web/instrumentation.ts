import type { Instrumentation } from "next";
import { reportServerError } from "./lib/server/observability";

// Next.js loads this module once per server instance, inside the Next.js server bundle (OpenNext
// rewrites the loader to a static require on the Worker), so the reporter it registers is the
// one every route handler's `reportServerError` call sees.
export async function register() {
  if (process.env.NEXT_RUNTIME !== "nodejs") return;
  const { registerSentryReporter } = await import("./lib/server/sentry");
  registerSentryReporter();
}

/**
 * Uncaught errors from rendering, route handlers and server actions. Only the route type is
 * reported as a static label: never the path, URL, headers or route parameters.
 */
export const onRequestError: Instrumentation.onRequestError = (
  error,
  _request,
  context,
) => {
  reportServerError(error, { route: `next.${context.routeType}`, status: 500 });
};
