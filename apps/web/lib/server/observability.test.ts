import { afterEach, describe, expect, it, vi } from "vitest";
import { ConfigurationError } from "./config-error";
import { ArtifactStorageError } from "./artifact-storage";
import {
  registerErrorReporter,
  reportServerError,
  isInvalidTextInput,
  sanitizeError,
} from "./observability";

describe("server error sanitizer", () => {
  afterEach(() => {
    registerErrorReporter(undefined);
    vi.restoreAllMocks();
  });

  it("keeps only route, status, class name and a short code", () => {
    const error = Object.assign(
      new Error(
        'duplicate key value violates unique constraint "x": Key (email)=(jane@example.com) exists; token=sk_live_123',
      ),
      {
        code: "23505",
        stack: "at secret.ts:1",
        detail: "Key (email)=(jane@example.com)",
      },
    );
    const report = sanitizeError(error, { route: "operations", status: 503 });
    expect(report).toEqual({
      route: "operations",
      status: 503,
      name: "Error",
      code: "23505",
    });
    const serialized = JSON.stringify(report);
    for (const leak of [
      "jane@example.com",
      "sk_live",
      "secret.ts",
      "duplicate key",
    ])
      expect(serialized).not.toContain(leak);
  });

  it("reads a driver code from `cause` and accepts numeric codes", () => {
    class DriverError extends Error {}
    const wrapped = new DriverError(
      "Failed query: select * from customers where email = 'a@b.co'",
      {
        cause: Object.assign(new Error("password authentication failed"), {
          code: "28P01",
        }),
      },
    );
    expect(sanitizeError(wrapped, { route: "crm" })).toEqual({
      route: "crm",
      status: null,
      name: "Error",
      code: "28P01",
    });
    expect(
      sanitizeError(Object.assign(new Error("x"), { code: 500 }), {
        route: "crm",
      }).code,
    ).toBe("500");
  });

  it("reports a configuration error by class and static code, never by message", () => {
    const error = new ConfigurationError(
      "config.better_auth_secret",
      "BETTER_AUTH_SECRET must contain at least 32 characters",
    );
    const report = sanitizeError(error, { route: "auth", status: 503 });
    expect(report).toEqual({
      route: "auth",
      status: 503,
      name: "ConfigurationError",
      code: "config.better_auth_secret",
    });
    expect(JSON.stringify(report)).not.toMatch(/32|characters/);
  });

  it("includes a validated provider cause class (storage errors) and drops a hostile one", () => {
    const storage = new ArtifactStorageError(
      "unavailable",
      "bucket x key proposal-artifacts/t/h failed",
      "R2Error",
    );
    expect(
      sanitizeError(storage, { route: "proposals.artifact.read" }),
    ).toEqual({
      route: "proposals.artifact.read",
      status: null,
      name: "ArtifactStorageError",
      code: "unavailable",
      causeName: "R2Error",
    });
    const hostile = new ArtifactStorageError(
      "corrupt",
      "m",
      "bad name with spaces & token=abc",
    );
    expect(
      sanitizeError(hostile, { route: "proposals.artifact.read" }),
    ).not.toHaveProperty("causeName");
  });

  it("rejects hostile class names, codes and route labels instead of echoing them", () => {
    const error = Object.assign(new Error("m"), {
      name: "Bearer abc123 \n injected",
      code: "has spaces and secret=1",
    });
    expect(
      sanitizeError(error, { route: "/api/proposals/9f3a?token=abc" }),
    ).toEqual({
      route: "unknown",
      status: null,
      name: "Error",
      code: null,
    });
  });

  it("handles values that are not errors without reading them", () => {
    const hostile = {
      toString: () => {
        throw new Error("must not be called");
      },
      message: "secret",
    };
    expect(sanitizeError(hostile, { route: "design" })).toEqual({
      route: "design",
      status: null,
      name: "NonError:object",
      code: null,
    });
    expect(sanitizeError("password=hunter2", { route: "design" }).name).toBe(
      "NonError:string",
    );
    expect(sanitizeError(undefined, { route: "design" }).name).toBe(
      "NonError:undefined",
    );
    expect(sanitizeError(null, { route: "design" }).name).toBe(
      "NonError:object",
    );
  });

  it("logs one sanitized line and tolerates a missing or failing reporter", async () => {
    const log = vi.spyOn(console, "error").mockImplementation(() => undefined);
    const error = new TypeError("Bearer topsecret for jane@example.com");
    reportServerError(error, { route: "marketing", status: 503 });
    expect(log).toHaveBeenCalledTimes(1);
    const line = String(log.mock.calls[0]![0]);
    expect(line).toBe(
      'server_error {"route":"marketing","status":503,"name":"TypeError","code":null}',
    );
    expect(line).not.toMatch(/topsecret|jane/);

    const received: unknown[] = [];
    registerErrorReporter(({ report, error: original }) => {
      received.push(report, original);
    });
    reportServerError(error, { route: "marketing", status: 503 });
    expect(received).toEqual([
      { route: "marketing", status: 503, name: "TypeError", code: null },
      error,
    ]);

    registerErrorReporter(() => {
      throw new Error("reporter down");
    });
    expect(() =>
      reportServerError(error, { route: "marketing" }),
    ).not.toThrow();
    registerErrorReporter(async () => {
      throw new Error("async reporter down");
    });
    expect(() =>
      reportServerError(error, { route: "marketing" }),
    ).not.toThrow();
    await new Promise((resolve) => setTimeout(resolve, 0));
  });
});

describe("cause chain codes", () => {
  // A chain of `levels` errors; the SQLSTATE sits on the one at index `at` (0 = outermost).
  const chain = (levels: number, at: number, code: string) => {
    let error: Error = new Error("innermost");
    for (let index = levels - 1; index >= 0; index -= 1) {
      const next: Error = new Error(`level ${index}`, {
        cause: index === levels - 1 ? undefined : error,
      });
      if (index === at) Object.assign(next, { code });
      error = next;
    }
    return error;
  };

  it("finds a code up to four levels down, and no further", () => {
    expect(sanitizeError(chain(5, 3, "42501"), { route: "auth" }).code).toBe(
      "42501",
    );
    expect(
      sanitizeError(chain(6, 4, "42501"), { route: "auth" }).code,
    ).toBeNull();
  });

  it("recognises NUL-rejection SQLSTATEs at depth 0, 1 and not past the limit", () => {
    expect(isInvalidTextInput(chain(1, 0, "22021"))).toBe(true);
    // Auth stores no jsonb, so 22P05 there is a client-encoding fault, not bad input.
    expect(isInvalidTextInput(chain(2, 1, "22P05"))).toBe(false);
    expect(isInvalidTextInput(chain(2, 1, "22021"))).toBe(true);
    expect(isInvalidTextInput(chain(5, 3, "22021"))).toBe(true);
    expect(isInvalidTextInput(chain(6, 4, "22021"))).toBe(false);
    expect(isInvalidTextInput(chain(3, 1, "42501"))).toBe(false);
    expect(isInvalidTextInput("22021")).toBe(false);
    expect(isInvalidTextInput(undefined)).toBe(false);
  });

  it("still reports an error whose cause cannot be read", () => {
    const unreadable = Object.defineProperty(
      Object.assign(new Error("outer"), { code: "42501" }),
      "cause",
      {
        get() {
          throw new Error("unreadable cause");
        },
      },
    );
    expect(sanitizeError(unreadable, { route: "auth" }).code).toBe("42501");
    expect(isInvalidTextInput(unreadable)).toBe(false);
  });

  it("still reports an error whose code, or a cause's code, cannot be read", () => {
    const noCode = () =>
      Object.defineProperty(new Error("inner"), "code", {
        get() {
          throw new Error("unreadable code");
        },
      });
    const outer = Object.assign(new Error("outer", { cause: noCode() }), {
      code: "42501",
    });
    expect(sanitizeError(outer, { route: "auth" }).code).toBe("42501");
    expect(isInvalidTextInput(outer)).toBe(false);
    expect(sanitizeError(noCode(), { route: "auth" }).code).toBeNull();
    const past = Object.assign(noCode(), {
      cause: Object.assign(new Error("database"), { code: "22021" }),
    });
    expect(sanitizeError(past, { route: "auth" }).code).toBe("22021");
    expect(isInvalidTextInput(past)).toBe(true);
  });

  it("never throws while reporting an unreadable error", () => {
    const log = vi.spyOn(console, "error").mockImplementation(() => undefined);
    const unreadable = Object.defineProperty(
      new Error("jane@example.com"),
      "name",
      {
        get() {
          throw new Error("unreadable name");
        },
      },
    );
    expect(() =>
      reportServerError(unreadable, { route: "auth", status: 503 }),
    ).not.toThrow();
    expect(log.mock.calls).toEqual([
      [
        'server_error {"route":"auth","status":503,"name":"UnreadableError","code":null}',
      ],
    ]);
    log.mockRestore();
  });
});
