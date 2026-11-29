import { afterEach, describe, expect, it, vi } from "vitest";
import { onRequestError, register } from "../../instrumentation";
import {
  registerErrorReporter,
  type SanitizedErrorReport,
} from "./observability";
import { registerSentryReporter } from "./sentry";

vi.mock("./sentry", () => ({ registerSentryReporter: vi.fn() }));

describe("instrumentation", () => {
  afterEach(() => {
    registerErrorReporter(undefined);
    vi.unstubAllEnvs();
    vi.restoreAllMocks();
    vi.mocked(registerSentryReporter).mockClear();
  });

  it("registers the Sentry reporter in the Node.js server runtime only", async () => {
    vi.stubEnv("NEXT_RUNTIME", "edge");
    await register();
    expect(registerSentryReporter).not.toHaveBeenCalled();
    vi.stubEnv("NEXT_RUNTIME", "nodejs");
    await register();
    expect(registerSentryReporter).toHaveBeenCalledTimes(1);
  });

  it("reports uncaught request errors by route type only, never the path or URL", async () => {
    const log = vi.spyOn(console, "error").mockImplementation(() => undefined);
    const received: SanitizedErrorReport[] = [];
    registerErrorReporter(({ report }) => void received.push(report));
    const error = new TypeError("Cannot read jane@example.com");
    const request = {
      path: "/api/opportunities/0b7c1e2a-1111-4111-8111-111111111111?token=sk_live_abc",
      method: "POST",
      headers: { cookie: "better-auth.session_token=s3cr3t" },
    };
    for (const routeType of [
      "render",
      "route",
      "action",
      "middleware",
    ] as const)
      await onRequestError(error, request, {
        routerKind: "App Router",
        routePath: "/api/opportunities/[id]",
        routeType,
        revalidateReason: undefined,
      });
    expect(received).toEqual(
      ["render", "route", "action", "middleware"].map((type) => ({
        route: `next.${type}`,
        status: 500,
        name: "TypeError",
        code: null,
      })),
    );
    const logged = JSON.stringify(log.mock.calls);
    for (const leak of [
      "opportunities",
      "0b7c1e2a",
      "sk_live",
      "s3cr3t",
      "jane",
      "[id]",
    ])
      expect(JSON.stringify(received) + logged).not.toContain(leak);
  });
});
