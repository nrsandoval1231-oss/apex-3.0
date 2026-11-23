import { afterEach, describe, expect, it } from "vitest";
import { assertSameOrigin } from "./operations";

const original = process.env.BETTER_AUTH_URL;
afterEach(() => {
  if (original === undefined) delete process.env.BETTER_AUTH_URL;
  else process.env.BETTER_AUTH_URL = original;
});
const request = (origin?: string, url = "https://app.example.test/api/x") =>
  new Request(url, { method: "POST", headers: origin ? { origin } : {} });

describe("assertSameOrigin", () => {
  it("fails closed with 503 when BETTER_AUTH_URL is unset, empty or invalid, even if the request origin matches its own URL", () => {
    for (const value of [undefined, "", "not a url", "file:///etc/passwd", "javascript:alert(1)"]) {
      if (value === undefined) delete process.env.BETTER_AUTH_URL;
      else process.env.BETTER_AUTH_URL = value;
      expect(() => assertSameOrigin(request("https://app.example.test"))).toThrowError(
        expect.objectContaining({ status: 503 }),
      );
    }
  });
  it("rejects a different, missing or opaque origin with 403", () => {
    process.env.BETTER_AUTH_URL = "https://app.example.test";
    for (const origin of ["https://evil.test", "http://app.example.test", "https://app.example.test:8443", "null", undefined])
      expect(() => assertSameOrigin(request(origin))).toThrowError(
        expect.objectContaining({ status: 403, message: "Request origin is not allowed" }),
      );
  });
  it("accepts the configured origin, ignoring any path on BETTER_AUTH_URL", () => {
    process.env.BETTER_AUTH_URL = "https://app.example.test/some/base";
    expect(() => assertSameOrigin(request("https://app.example.test"))).not.toThrow();
  });
  it("does not trust the request URL as the expected origin", () => {
    process.env.BETTER_AUTH_URL = "https://app.example.test";
    expect(() =>
      assertSameOrigin(request("https://evil.test", "https://evil.test/api/x")),
    ).toThrowError(expect.objectContaining({ status: 403 }));
  });
});
