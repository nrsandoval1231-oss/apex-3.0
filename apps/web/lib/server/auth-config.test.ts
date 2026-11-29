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
  noTrustedDevice,
  staffTwoFactorRequired,
  stripTrustDeviceCookies,
  withoutTrustDeviceCookies,
  withoutTrustDeviceRequest,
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

describe("trust-device refusal", () => {
  it("strips both trust_device cookie names and keeps every other cookie, whatever the spacing", () => {
    expect(
      stripTrustDeviceCookies(
        "  better-auth.session_token=abc ;better-auth.trust_device=t1.sig%3D;" +
          "  __Secure-better-auth.trust_device = t2 ; theme=dark;; other=a=b ",
      ),
    ).toBe("better-auth.session_token=abc; theme=dark; other=a=b");
    // Any cookie prefix, __Host-, case and a bare name are covered too.
    expect(
      stripTrustDeviceCookies(
        "apex.trust_device=1;__Host-x.trust_device=2;BETTER-AUTH.TRUST_DEVICE=3;trust_device=4;a=1",
      ),
    ).toBe("a=1");
    // Lookalikes are not trust cookies.
    const kept =
      "trust_device_hint=1; better-auth.trust_devices=2; mytrust_device=3; x=trust_device";
    expect(stripTrustDeviceCookies(kept)).toBe(kept);
    expect(stripTrustDeviceCookies("better-auth.trust_device=1")).toBe("");
    expect(stripTrustDeviceCookies("")).toBe("");
  });

  it("strips the exact trust_device cookie names Better Auth reads for https and loopback http", async () => {
    for (const [url, expected] of [
      ["https://staging.apex.example", "__Secure-better-auth.trust_device"],
      ["http://127.0.0.1:3100", "better-auth.trust_device"],
    ] as const) {
      const context = await betterAuth({
        ...authOptions(url),
        secret: "x".repeat(40),
      }).$context;
      const name = context.createAuthCookie("trust_device").name;
      expect(name).toBe(expected);
      expect(stripTrustDeviceCookies(`${name}=v; keep=1`)).toBe("keep=1");
    }
  });

  it("copies request headers without trust cookies and leaves the original alone", () => {
    expect(withoutTrustDeviceCookies(undefined)).toBeUndefined();
    expect(withoutTrustDeviceCookies(new Headers())).toBeUndefined();
    expect(
      withoutTrustDeviceCookies(new Headers({ cookie: "a=1; b=2" })),
    ).toBeUndefined();
    const original = new Headers({
      origin: "https://apex.example",
      cookie: "better-auth.trust_device=t; better-auth.session_token=s",
    });
    const copy = withoutTrustDeviceCookies(original)!;
    expect(copy.get("cookie")).toBe("better-auth.session_token=s");
    expect(copy.get("origin")).toBe("https://apex.example");
    expect(original.get("cookie")).toContain("trust_device");
    // Only a trust cookie: the header is kept but empty, so it overrides the original.
    expect(
      withoutTrustDeviceCookies(
        new Headers({ cookie: "__Secure-better-auth.trust_device=t" }),
      )?.get("cookie"),
    ).toBe("");
  });

  it("forces trustDevice off in a two-factor request body", () => {
    expect(
      withoutTrustDeviceRequest({ code: "123456", trustDevice: true }),
    ).toEqual({
      code: "123456",
      trustDevice: false,
    });
    expect(withoutTrustDeviceRequest({ code: "123456" })).toBeUndefined();
    for (const body of [undefined, null, "trustDevice", [], 1])
      expect(withoutTrustDeviceRequest(body)).toBeUndefined();
  });

  it("is installed in the shared options next to a zero trust lifetime", () => {
    const plugins = authOptions("https://apex.example").plugins;
    expect(plugins).toContain(noTrustedDevice);
    const twoFactor = plugins.find((plugin) => plugin.id === "two-factor");
    expect(twoFactor?.options).toMatchObject({ trustDeviceMaxAge: 0 });
  });
});
