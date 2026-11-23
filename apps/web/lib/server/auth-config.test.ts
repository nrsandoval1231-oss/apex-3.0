import { describe, expect, it } from "vitest";
import { ConfigurationError } from "./config-error";
import {
  RELAXED_RATE_LIMIT_ENV,
  authRateLimitOptions,
  authRateLimits,
  staffTwoFactorRequired,
} from "./auth-config";

describe("auth rate-limit options", () => {
  it("enables database-backed limiting with stricter credential rules by default", () => {
    const options = authRateLimitOptions({ BETTER_AUTH_URL: "https://apex.example.com" });
    expect(options.enabled).toBe(true);
    expect(options.storage).toBe("database");
    expect(options.customRules["/sign-in/email"]).toEqual({ window: 60, max: 5 });
    expect(options.customRules["/two-factor/*"]).toEqual({ window: 60, max: 5 });
    expect({ window: options.window, max: options.max }).toEqual(authRateLimits.default);
    expect(options.customRules["/sign-in/email"].max).toBeLessThan(options.max);
  });

  it("raises the ceilings for tests only on a loopback http origin and otherwise fails closed", () => {
    for (const url of ["http://127.0.0.1:3100", "http://localhost:3100", "http://[::1]:3100"]) {
      const relaxed = authRateLimitOptions({ [RELAXED_RATE_LIMIT_ENV]: "1", BETTER_AUTH_URL: url });
      expect(relaxed.enabled).toBe(true);
      expect(relaxed.storage).toBe("database");
      expect(relaxed.customRules["/sign-in/email"].max).toBeGreaterThan(1000);
    }
    for (const url of [undefined, "", "not a url", "https://127.0.0.1:3100", "http://apex.example.com", "http://127.0.0.1.example.com", "http://localhost.example.com"])
      expect(() => authRateLimitOptions({ [RELAXED_RATE_LIMIT_ENV]: "1", BETTER_AUTH_URL: url })).toThrow(
        expect.objectContaining({ code: "config.rate_limit_relax_flag", message: expect.stringContaining(RELAXED_RATE_LIMIT_ENV) }),
      );
    // Only the exact value "1" relaxes anything.
    expect(authRateLimitOptions({ [RELAXED_RATE_LIMIT_ENV]: "true", BETTER_AUTH_URL: "https://apex.example.com" }).customRules["/sign-in/email"].max).toBe(5);
  });
});

describe("staff two-factor enforcement flag", () => {
  it("is off when unset or off, on when on, and fails closed for anything else", () => {
    expect(staffTwoFactorRequired({})).toBe(false);
    expect(staffTwoFactorRequired({ APEX_REQUIRE_2FA_FOR_STAFF: "" })).toBe(false);
    expect(staffTwoFactorRequired({ APEX_REQUIRE_2FA_FOR_STAFF: "off" })).toBe(false);
    expect(staffTwoFactorRequired({ APEX_REQUIRE_2FA_FOR_STAFF: " ON " })).toBe(true);
    for (const value of ["true", "1", "yes", "enabled"])
      expect(() => staffTwoFactorRequired({ APEX_REQUIRE_2FA_FOR_STAFF: value })).toThrow(
        expect.objectContaining({ name: "ConfigurationError", code: "config.require_2fa_flag" }),
      );
    expect(() => staffTwoFactorRequired({ APEX_REQUIRE_2FA_FOR_STAFF: "x" })).toThrow(ConfigurationError);
  });
});
