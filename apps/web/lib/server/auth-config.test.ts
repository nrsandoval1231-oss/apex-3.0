import { betterAuth } from "better-auth";
import { describe, expect, it, vi } from "vitest";
import { getAuth } from "./auth";
import { ConfigurationError } from "./config-error";
import {
  RELAXED_RATE_LIMIT_ENV,
  authCookieSecurity,
  authOptions,
  authRateLimitOptions,
  authRateLimits,
  staffTwoFactorRequired,
} from "./auth-config";

describe("auth rate-limit options", () => {
  it("enables database-backed limiting with stricter credential rules by default", () => {
    const options = authRateLimitOptions({
      BETTER_AUTH_URL: "https://apex.example.com",
    });
    expect(options.enabled).toBe(true);
    expect(options.storage).toBe("database");
    expect(options.customRules["/sign-in/email"]).toEqual({
      window: 60,
      max: 5,
    });
    expect(options.customRules["/two-factor/*"]).toEqual({
      window: 60,
      max: 5,
    });
    expect({ window: options.window, max: options.max }).toEqual(
      authRateLimits.default,
    );
    expect(options.customRules["/sign-in/email"].max).toBeLessThan(options.max);
  });

  it("raises the ceilings for tests only on a loopback http origin and otherwise fails closed", () => {
    for (const url of [
      "http://127.0.0.1:3100",
      "http://localhost:3100",
      "http://[::1]:3100",
    ]) {
      const relaxed = authRateLimitOptions({
        [RELAXED_RATE_LIMIT_ENV]: "1",
        BETTER_AUTH_URL: url,
      });
      expect(relaxed.enabled).toBe(true);
      expect(relaxed.storage).toBe("database");
      expect(relaxed.customRules["/sign-in/email"].max).toBeGreaterThan(1000);
    }
    for (const url of [
      undefined,
      "",
      "not a url",
      "https://127.0.0.1:3100",
      "http://apex.example.com",
      "http://127.0.0.1.example.com",
      "http://localhost.example.com",
    ])
      expect(() =>
        authRateLimitOptions({
          [RELAXED_RATE_LIMIT_ENV]: "1",
          BETTER_AUTH_URL: url,
        }),
      ).toThrow(
        expect.objectContaining({
          code: "config.rate_limit_relax_flag",
          message: expect.stringContaining(RELAXED_RATE_LIMIT_ENV),
        }),
      );
    // Only the exact value "1" relaxes anything.
    expect(
      authRateLimitOptions({
        [RELAXED_RATE_LIMIT_ENV]: "true",
        BETTER_AUTH_URL: "https://apex.example.com",
      }).customRules["/sign-in/email"].max,
    ).toBe(5);
  });
});

describe("staff two-factor enforcement flag", () => {
  it("is off when unset or off, on when on, and fails closed for anything else", () => {
    expect(staffTwoFactorRequired({})).toBe(false);
    expect(staffTwoFactorRequired({ APEX_REQUIRE_2FA_FOR_STAFF: "" })).toBe(
      false,
    );
    expect(staffTwoFactorRequired({ APEX_REQUIRE_2FA_FOR_STAFF: "off" })).toBe(
      false,
    );
    expect(staffTwoFactorRequired({ APEX_REQUIRE_2FA_FOR_STAFF: " ON " })).toBe(
      true,
    );
    for (const value of ["true", "1", "yes", "enabled"])
      expect(() =>
        staffTwoFactorRequired({ APEX_REQUIRE_2FA_FOR_STAFF: value }),
      ).toThrow(
        expect.objectContaining({
          name: "ConfigurationError",
          code: "config.require_2fa_flag",
        }),
      );
    expect(() =>
      staffTwoFactorRequired({ APEX_REQUIRE_2FA_FOR_STAFF: "x" }),
    ).toThrow(ConfigurationError);
  });
});

describe("BETTER_AUTH_URL cookie security", () => {
  it("turns Secure cookies on for every https origin, including loopback https", () => {
    for (const url of [
      "https://apex.example.com",
      "https://staging.apex.example/base",
      "https://127.0.0.1:3100",
    ])
      expect(authCookieSecurity(url)).toEqual({ useSecureCookies: true });
  });

  it("allows plain http only on a loopback host, with Secure off", () => {
    for (const url of [
      "http://127.0.0.1:3100",
      "http://127.0.0.1:3102",
      "http://localhost:3000",
      "http://[::1]:3100",
    ])
      expect(authCookieSecurity(url)).toEqual({ useSecureCookies: false });
  });

  it("refuses plain http elsewhere, loopback lookalikes, other schemes and garbage", () => {
    for (const url of [
      undefined,
      "",
      "   ",
      "not a url",
      "apex.example.com",
      "//apex.example.com",
      "http://apex.example.com",
      "http://staging.apex.example",
      "http://127.0.0.1.example.com",
      "http://localhost.example.com",
      "http://10.0.0.5:3100",
      "ftp://apex.example.com",
      "ws://localhost:3100",
    ])
      expect(() => authCookieSecurity(url)).toThrow(
        expect.objectContaining({
          name: "ConfigurationError",
          code: "config.better_auth_url_https",
          message:
            "BETTER_AUTH_URL must be an https origin (plain http is allowed only for a loopback host)",
        }),
      );
    // The shared options builder used by getAuth() refuses the same URL.
    expect(() => authOptions("http://apex.example.com")).toThrow(
      ConfigurationError,
    );
  });

  // Builds Better Auth from the same options getAuth() uses (no database needed to
  // derive cookies) and inspects the cookies it would actually set.
  async function cookies(baseURL: string) {
    const auth = betterAuth({
      ...authOptions(baseURL),
      secret: "x".repeat(40),
    });
    const context = await auth.$context;
    return {
      sessionToken: context.authCookies.sessionToken,
      dontRemember: context.authCookies.dontRememberToken,
      twoFactor: context.createAuthCookie("two_factor"),
    };
  }

  it("sets Secure, __Secure- prefixed, httpOnly, lax auth cookies for an https origin", async () => {
    const { sessionToken, dontRemember, twoFactor } = await cookies(
      "https://staging.apex.example",
    );
    for (const cookie of [sessionToken, dontRemember, twoFactor]) {
      expect(cookie.name.startsWith("__Secure-")).toBe(true);
      expect(cookie.attributes).toMatchObject({
        secure: true,
        httpOnly: true,
        sameSite: "lax",
        path: "/",
      });
    }
    expect(sessionToken.name).toBe("__Secure-better-auth.session_token");
    expect(twoFactor.name).toBe("__Secure-better-auth.two_factor");
  });

  it("keeps unprefixed, non-Secure cookies only for a loopback http origin", async () => {
    const { sessionToken, twoFactor } = await cookies("http://127.0.0.1:3100");
    expect(sessionToken.name).toBe("better-auth.session_token");
    expect(twoFactor.name).toBe("better-auth.two_factor");
    for (const cookie of [sessionToken, twoFactor])
      expect(cookie.attributes).toMatchObject({
        secure: false,
        httpOnly: true,
        sameSite: "lax",
      });
  });
});

describe("getAuth BETTER_AUTH_URL check", () => {
  it("refuses a non-https, non-loopback origin before touching the database", async () => {
    vi.stubEnv("BETTER_AUTH_SECRET", "x".repeat(40));
    vi.stubEnv("DATABASE_URL", "");
    try {
      for (const url of ["http://staging.apex.example", "not a url"]) {
        vi.stubEnv("BETTER_AUTH_URL", url);
        // Without a database, getAuth() would otherwise fail with config.database_url.
        await expect(getAuth()).rejects.toMatchObject({
          name: "ConfigurationError",
          code: "config.better_auth_url_https",
        });
      }
    } finally {
      vi.unstubAllEnvs();
    }
  });
});
