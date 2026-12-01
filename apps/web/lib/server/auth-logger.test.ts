import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { authLogger, trackAuthFailures, type AuthRequestScope } from "./auth";
import { registerErrorReporter } from "./observability";

const fresh = (): AuthRequestScope => ({ reported: false, badInput: false });
const withCode = (message: string, code: string, extra: Partial<Error> = {}) =>
  Object.assign(new Error(message), { code }, extra);

describe("auth logger", () => {
  const reporter = vi.fn();
  let printed: { mock: { calls: unknown[][] } };
  const lines = () => printed.mock.calls.map((call) => String(call[0]));

  beforeEach(() => {
    registerErrorReporter(reporter);
    printed = vi.spyOn(console, "error").mockImplementation(() => {});
  });
  afterEach(() => {
    registerErrorReporter(undefined);
    reporter.mockReset();
    vi.restoreAllMocks();
  });

  it("reports an error, and never throws, when its properties cannot be read", async () => {
    const unreadable = (key: string) =>
      Object.defineProperty(new Error("jane@example.com"), key, {
        get() {
          throw new Error("unreadable jane@example.com");
        },
      });
    for (const value of [unreadable("code"), unreadable("name")]) {
      reporter.mockReset();
      const scope = fresh();
      await trackAuthFailures(scope, async () => {
        authLogger.log("error", "failed", value);
      });
      expect(scope.reported).toBe(true);
      expect(reporter).toHaveBeenCalledTimes(1);
    }
    const scope = fresh();
    await trackAuthFailures(scope, async () => {
      authLogger.log("error", "failed for jane@example.com", {
        get error() {
          throw new Error("unreadable jane@example.com");
        },
      });
    });
    expect(scope.reported).toBe(false);
    expect(lines().join(" ")).not.toContain("jane");
  });

  describe("log calls without an Error", () => {
    it.each([
      [
        "warn",
        "Rate limiting could not determine a client IP and is falling back to a shared bucket.",
        "client_ip_unknown",
      ],
      [
        "error",
        "Invalid origin: https://evil.example/x?token=abc",
        "origin_rejected",
      ],
      ["error", "Invalid callbackURL: /a@b.co", "origin_rejected"],
      ["error", "Invalid redirectURL: /a", "origin_rejected"],
      [
        "error",
        "Blocked cross-site navigation login attempt (CSRF protection)",
        "origin_rejected",
      ],
      [
        "warn",
        "[better-auth] Warning: your BETTER_AUTH_SECRET should be at least 32 characters long.",
        "weak_secret",
      ],
      [
        "warn",
        "[better-auth] Warning: your BETTER_AUTH_SECRET appears low-entropy.",
        "weak_secret",
      ],
      [
        "error",
        'Model "widgets" was not found in the schema object',
        "model_not_found",
      ],
      ["error", "Something broke for jane@example.com", "unclassified"],
    ])("prints one static line for %s: %s", (level, message, code) => {
      authLogger.log(level, message, { email: "jane@example.com" }, "arg");
      expect(lines()).toEqual([
        `auth_notice ${JSON.stringify({ level, code })}`,
      ]);
      expect(lines().join("\n")).not.toMatch(
        /example|evil|token|widgets|Something/,
      );
      expect(reporter).not.toHaveBeenCalled();
    });

    it("prints nothing for other warnings and for lower levels", () => {
      authLogger.log("warn", "User not found", { email: "jane@example.com" });
      authLogger.log("warn", "Invalid password");
      authLogger.log("warn", "Invalid id token", { provider: "x" });
      authLogger.log("info", "Invalid origin: https://x");
      authLogger.log("debug", "Rate limiting could not determine a client IP");
      expect(lines()).toEqual([]);
    });
  });

  describe("Error arguments", () => {
    it("reports nothing and prints nothing outside a tracked auth request", () => {
      authLogger.log(
        "error",
        "INTERNAL_SERVER_ERROR",
        withCode("boom a@b.co", "42501"),
      );
      expect(reporter).not.toHaveBeenCalled();
      expect(lines()).toEqual([]);
    });

    it("reports the first Error once per request, from the message or an argument", () => {
      const scope = fresh();
      return trackAuthFailures(scope, async () => {
        authLogger.log("error", withCode("first a@b.co", "42501"));
        authLogger.log("error", "second", withCode("second", "XX000"));
        expect(reporter).toHaveBeenCalledTimes(1);
        expect(reporter.mock.calls[0]![0].report).toMatchObject({
          route: "auth",
          code: "42501",
        });
        expect(scope.reported).toBe(true);
        expect(lines().join("\n")).not.toContain("a@b.co");
      });
    });

    it("looks one level into a plain-object argument, and no deeper", () =>
      trackAuthFailures(fresh(), async () => {
        authLogger.log("error", "Error parsing JSON", {
          nested: { error: withCode("deep", "99999") },
        });
        expect(reporter).not.toHaveBeenCalled();
        authLogger.log("error", "Error parsing JSON", {
          error: withCode("shallow", "42501"),
        });
        expect(reporter).toHaveBeenCalledTimes(1);
      }));

    it("treats text PostgreSQL cannot store as bad input, not a fault", () => {
      const scope = fresh();
      return trackAuthFailures(scope, async () => {
        authLogger.log(
          "error",
          "Failed to parse state",
          new Error("Failed query", {
            cause: withCode("invalid byte", "22021"),
          }),
        );
        expect(reporter).not.toHaveBeenCalled();
        expect(scope).toEqual({ reported: false, badInput: true });
      });
    });

    it("skips caller-caused errors but reports real faults on the same path", () => {
      const zod = Object.assign(new Error("invalid"), { name: "ZodError" });
      const callerCaused = [
        withCode("State mismatch", "state_mismatch", { name: "StateError" }),
        withCode("State not found", "state_not_found"),
        withCode("State invalid", "state_invalid"),
        withCode("State mismatch", "state_security_mismatch"),
        zod,
      ];
      for (const error of callerCaused) {
        const scope = fresh();
        trackAuthFailures(scope, async () =>
          authLogger.log("error", "Failed to parse state", error),
        );
        expect(scope.reported).toBe(false);
      }
      expect(reporter).not.toHaveBeenCalled();
      const faults = [
        withCode("Unable to create verification", "state_generation_error"),
        new Error("Failed query", { cause: withCode("denied", "42501") }),
        new Error("plain failure"),
      ];
      for (const error of faults)
        trackAuthFailures(fresh(), async () =>
          authLogger.log("error", "Failed to parse state", error),
        );
      expect(reporter).toHaveBeenCalledTimes(3);
    });

    it("keeps concurrent requests apart", async () => {
      const tick = () => new Promise((resolve) => setTimeout(resolve, 1));
      const badScope = fresh();
      const faultScope = fresh();
      await Promise.all([
        trackAuthFailures(badScope, async () => {
          await tick();
          authLogger.log("error", "x", withCode("nul", "22021"));
          await tick();
        }),
        trackAuthFailures(faultScope, async () => {
          authLogger.log("error", "x", withCode("denied", "42501"));
          await tick();
          authLogger.log("error", "y", withCode("denied again", "42501"));
        }),
      ]);
      expect(badScope).toEqual({ reported: false, badInput: true });
      expect(faultScope).toEqual({ reported: true, badInput: false });
      expect(reporter).toHaveBeenCalledTimes(1);
    });
  });
});
