// Server-side error reporting seam. It installs no SDK and holds no credentials: the Sentry
// reporter (lib/server/sentry.ts) is registered once through `registerErrorReporter` from
// instrumentation.ts, and every catch-all 5xx path in the request handlers calls
// `reportServerError`.
//
// The log line and the sanitized report carry only a static route label, the error class
// name and a short machine code. They never include the error message, stack, request URL,
// headers, body, tokens or identifiers, because messages from the database driver and
// libraries can quote customer values.

export type ServerErrorContext = {
  /** Static label such as "operations" or "proposals.artifact"; never a URL or identifier. */
  route: string;
  /** HTTP status returned to the caller, when known. */
  status?: number;
};

export type SanitizedErrorReport = {
  route: string;
  status: number | null;
  name: string;
  code: string | null;
  /** Class name of an underlying provider failure, when the error carries one. */
  causeName?: string;
};

export type ErrorReporter = (details: {
  report: SanitizedErrorReport;
  /** The original value. A reporter must scrub it (for example in Sentry's beforeSend). */
  error: unknown;
}) => void | Promise<void>;

// The reporter lives on a process-wide slot, not in module state: Next.js can compile this
// module more than once (instrumentation.ts and the route handlers sit in different webpack
// layers), and every copy must see the reporter that instrumentation registered.
const REPORTER = Symbol.for("apex.observability.errorReporter");
type ReporterSlot = { [REPORTER]?: ErrorReporter };

/** Registers (or, with undefined, clears) the single reporter. */
export function registerErrorReporter(next: ErrorReporter | undefined) {
  (globalThis as ReporterSlot)[REPORTER] = next;
}

const LABEL = /^[A-Za-z][A-Za-z0-9_.:-]{0,63}$/;
const CODE = /^[A-Za-z0-9_.:-]{1,64}$/;

/** A static label (route, class name): letters, digits and `_.:-`, starting with a letter. */
export function isSafeLabel(value: unknown): value is string {
  return typeof value === "string" && LABEL.test(value);
}

/** A short machine code such as a PostgreSQL SQLSTATE. */
export function isSafeCode(value: unknown): value is string {
  return typeof value === "string" && CODE.test(value);
}

function codeOf(value: unknown): string | null {
  const code = (value as { code?: unknown } | null | undefined)?.code;
  if (typeof code === "number" && Number.isFinite(code)) return String(code);
  return typeof code === "string" && CODE.test(code) ? code : null;
}

export function sanitizeError(
  error: unknown,
  context: ServerErrorContext,
): SanitizedErrorReport {
  const base = {
    route: LABEL.test(context.route) ? context.route : "unknown",
    status:
      typeof context.status === "number" && Number.isInteger(context.status)
        ? context.status
        : null,
  };
  if (!(error instanceof Error))
    return { ...base, name: `NonError:${typeof error}`, code: null };
  const name = LABEL.test(error.name) ? error.name : "Error";
  // Database drivers wrap the useful code (for example a PostgreSQL SQLSTATE) in `cause`.
  const code = codeOf(error) ?? codeOf((error as { cause?: unknown }).cause);
  const causeName = (error as { causeName?: unknown }).causeName;
  return {
    ...base,
    name,
    code,
    ...(typeof causeName === "string" && LABEL.test(causeName)
      ? { causeName }
      : {}),
  };
}

export function reportServerError(
  error: unknown,
  context: ServerErrorContext,
): void {
  const report = sanitizeError(error, context);
  console.error(`server_error ${JSON.stringify(report)}`);
  const reporter = (globalThis as ReporterSlot)[REPORTER];
  if (!reporter) return;
  try {
    // A failing reporter must never change the response the caller already decided on.
    void Promise.resolve(reporter({ report, error })).catch(() => undefined);
  } catch {
    // ignored by design
  }
}
