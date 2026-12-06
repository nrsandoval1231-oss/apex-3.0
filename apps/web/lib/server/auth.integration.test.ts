import { createHmac } from "node:crypto";
import { inspect } from "node:util";
import {
  afterAll,
  afterEach,
  beforeAll,
  describe,
  expect,
  it,
  vi,
} from "vitest";
import { and, eq, gte, inArray, like, or, sql } from "drizzle-orm";
import { hashPassword } from "better-auth/crypto";
import * as s from "../../../../packages/database/src/schema";
import { closeDatabase, getDatabase, type Database } from "./db";
import { getAuth } from "./auth";
import { GET, POST } from "../../app/api/auth/[...all]/route";
import { registerErrorReporter } from "./observability";
import { OperationError, authorize, handle } from "./operations";

const BASE = "http://localhost:3100";
const PASSWORD = "test-password-12345";
const BASE32 = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";

// RFC 4648 base32 -> bytes (Better Auth encodes the TOTP secret this way in the otpauth URI).
function base32Decode(input: string): Buffer {
  let bits = "";
  for (const char of input.replace(/=+$/, "").toUpperCase())
    bits += BASE32.indexOf(char).toString(2).padStart(5, "0");
  const bytes: number[] = [];
  for (let i = 0; i + 8 <= bits.length; i += 8)
    bytes.push(Number.parseInt(bits.slice(i, i + 8), 2));
  return Buffer.from(bytes);
}

// RFC 6238 TOTP (HMAC-SHA1, 30 s, 6 digits) so no authenticator dependency is needed.
function totp(secret: Buffer, at = Date.now()): string {
  const counter = Buffer.alloc(8);
  counter.writeBigUInt64BE(BigInt(Math.floor(at / 1000 / 30)));
  const mac = createHmac("sha1", secret).update(counter).digest();
  const offset = mac[mac.length - 1]! & 0xf;
  const code =
    (((mac[offset]! & 0x7f) << 24) |
      (mac[offset + 1]! << 16) |
      (mac[offset + 2]! << 8) |
      mac[offset + 3]!) %
    1_000_000;
  return code.toString().padStart(6, "0");
}

type Jar = Map<string, string>;
function absorb(jar: Jar, response: Response, keepExpired = false) {
  for (const line of response.headers.getSetCookie()) {
    const [pair, ...attributes] = line.split(";").map((part) => part.trim());
    const [name, ...rest] = pair!.split("=");
    const value = rest.join("=");
    const expired = attributes.some((a) => /^max-age=0$/i.test(a));
    if ((expired && !keepExpired) || !value) jar.delete(name!);
    else jar.set(name!, value);
  }
}
const cookieHeader = (jar: Jar) =>
  [...jar].map(([name, value]) => `${name}=${value}`).join("; ");

// Distinct documentation-range addresses per test: limiter rows persist in the database.
const randomIp = () =>
  `198.18.${Math.floor(Math.random() * 256)}.${Math.floor(Math.random() * 254) + 1}`;

describe.skipIf(!process.env.DATABASE_URL)(
  "Better Auth rate limiting, two-factor and staff enforcement against PostgreSQL",
  () => {
    let db: Database;
    const tenantId = crypto.randomUUID();
    const userIds: string[] = [];
    const limiterKeys: string[] = [];
    const startedAt = new Date(Date.now() - 1000);

    async function call(
      path: string,
      init: {
        body?: unknown;
        ip?: string | null;
        jar?: Jar;
        headers?: Record<string, string>;
        keepExpired?: boolean;
      } = {},
    ) {
      const headers: Record<string, string> = {
        "content-type": "application/json",
        origin: BASE,
        ...init.headers,
      };
      if (init.ip) {
        headers["cf-connecting-ip"] = init.ip;
        limiterKeys.push(`${init.ip}|${path}`);
      }
      if (init.jar && init.jar.size) headers.cookie = cookieHeader(init.jar);
      const response = await (
        await getAuth()
      ).handler(
        new Request(`${BASE}/api/auth${path}`, {
          method: "POST",
          headers,
          body: JSON.stringify(init.body ?? {}),
        }),
      );
      if (init.jar) absorb(init.jar, response, init.keepExpired);
      return response;
    }

    async function createUser(role: "admin" | "manager" | "member") {
      const id = crypto.randomUUID();
      userIds.push(id);
      await db
        .insert(s.user)
        .values({ id, name: `Auth ${role}`, email: `${id}@example.test` });
      await db.insert(s.memberships).values({ tenantId, userId: id, role });
      await db.insert(s.account).values({
        id: crypto.randomUUID(),
        accountId: id,
        providerId: "credential",
        userId: id,
        password: await hashPassword(PASSWORD),
      });
      return { id, email: `${id}@example.test` };
    }

    const signIn = (
      email: string,
      ip: string,
      jar: Jar = new Map(),
      password = PASSWORD,
    ) => call("/sign-in/email", { body: { email, password }, ip, jar });

    // Enrolls TOTP end to end and returns the secret, backup codes and a 2FA-verified session.
    async function enroll(user: { email: string }) {
      const jar: Jar = new Map();
      const ip = randomIp();
      expect((await signIn(user.email, ip, jar)).status).toBe(200);
      const enabled = await call("/two-factor/enable", {
        body: { password: PASSWORD },
        ip,
        jar,
      });
      expect(enabled.status).toBe(200);
      const payload = (await enabled.json()) as {
        totpURI: string;
        backupCodes: string[];
      };
      const secret = base32Decode(
        new URL(payload.totpURI).searchParams.get("secret")!,
      );
      expect(new URL(payload.totpURI).pathname).toContain(
        encodeURIComponent("Apex Designer Pools"),
      );
      const verified = await call("/two-factor/verify-totp", {
        body: { code: totp(secret) },
        ip,
        jar,
      });
      expect(verified.status).toBe(200);
      return { secret, backupCodes: payload.backupCodes, jar };
    }

    beforeAll(async () => {
      process.env.BETTER_AUTH_URL = BASE;
      process.env.BETTER_AUTH_SECRET =
        "integration-test-secret-at-least-32-characters";
      delete process.env.APEX_AUTH_RATE_LIMIT_RELAXED_FOR_TESTS;
      db = await getDatabase();
      await db
        .insert(s.tenants)
        .values({ id: tenantId, name: "Auth integration" });
    });

    afterEach(() => vi.unstubAllEnvs());

    afterAll(async () => {
      if (!db) return;
      if (limiterKeys.length)
        await db
          .delete(s.rateLimit)
          .where(inArray(s.rateLimit.key, limiterKeys));
      await db.delete(s.rateLimit).where(like(s.rateLimit.key, "127.0.0.1|%"));
      await db
        .delete(s.rateLimit)
        .where(like(s.rateLimit.key, "no-trusted-ip|%"));
      // Two-factor challenges and trust records this run created (they expire on their own anyway).
      await db
        .delete(s.verification)
        .where(
          and(
            gte(s.verification.createdAt, startedAt),
            or(
              like(s.verification.identifier, "2fa-%"),
              like(s.verification.identifier, "trust-device-%"),
            ),
          ),
        );
      if (userIds.length) {
        await db
          .delete(s.memberships)
          .where(inArray(s.memberships.userId, userIds));
        await db.delete(s.user).where(inArray(s.user.id, userIds));
      }
      await db.delete(s.tenants).where(eq(s.tenants.id, tenantId));
      await closeDatabase();
    });

    it("rejects any membership role other than admin, manager or member at the database", async () => {
      const id = crypto.randomUUID();
      userIds.push(id);
      await db
        .insert(s.user)
        .values({ id, name: "Role check", email: `${id}@example.test` });
      for (const role of ["owner", "Admin", "", "superuser", "admin "]) {
        const error = await db
          .insert(s.memberships)
          .values({ tenantId, userId: id, role })
          .then(
            () => null,
            (e: { cause?: { code?: string; constraint?: string } }) => e.cause,
          );
        expect(error, `role "${role}"`).toMatchObject({
          code: "23514",
          constraint: "membership_role",
        });
      }
      await db
        .insert(s.memberships)
        .values({ tenantId, userId: id, role: "manager" });
    });

    it("limits repeated bad sign-ins per client address in the database without affecting other addresses", async () => {
      const user = await createUser("member");
      const attacker = randomIp();
      const bystander = randomIp();
      for (let attempt = 0; attempt < 5; attempt++)
        expect(
          (await signIn(user.email, attacker, new Map(), "wrong-password-0000"))
            .status,
        ).toBe(401);
      const limited = await signIn(
        user.email,
        attacker,
        new Map(),
        "wrong-password-0000",
      );
      expect(limited.status).toBe(429);
      expect(Number(limited.headers.get("x-retry-after"))).toBeGreaterThan(0);
      // The correct password from the limited address is refused too: it cannot be used to probe.
      expect((await signIn(user.email, attacker)).status).toBe(429);
      // A different address, and a different endpoint on the limited one, are unaffected.
      const jar: Jar = new Map();
      expect((await signIn(user.email, bystander, jar)).status).toBe(200);
      expect(jar.get("better-auth.session_token")).toBeTruthy();
      limiterKeys.push(`${attacker}|/get-session`);
      const otherPath = await (
        await getAuth()
      ).handler(
        new Request(`${BASE}/api/auth/get-session`, {
          headers: { origin: BASE, "cf-connecting-ip": attacker },
        }),
      );
      expect(otherPath.status).toBe(200);

      // The counter lives in PostgreSQL, so it is shared across isolates and restarts.
      const [row] = await db
        .select()
        .from(s.rateLimit)
        .where(eq(s.rateLimit.key, `${attacker}|/sign-in/email`));
      expect(row?.count).toBe(5);
      expect(row?.lastRequest).toBeGreaterThan(Date.now() - 60_000);

      // After the window passes the legitimate user can sign in again from that address.
      await db
        .update(s.rateLimit)
        .set({ lastRequest: Date.now() - 61_000 })
        .where(eq(s.rateLimit.key, `${attacker}|/sign-in/email`));
      expect((await signIn(user.email, attacker)).status).toBe(200);
    });

    it("never disables limiting when no trusted client address is present and ignores X-Forwarded-For", async () => {
      await db.delete(s.rateLimit).where(like(s.rateLimit.key, "127.0.0.1|%"));
      await db
        .delete(s.rateLimit)
        .where(like(s.rateLimit.key, "no-trusted-ip|%"));
      const user = await createUser("member");
      const statuses: number[] = [];
      for (let attempt = 0; attempt < 7; attempt++)
        statuses.push(
          (
            await call("/sign-in/email", {
              body: { email: user.email, password: "wrong-password-0000" },
              // A rotating spoofed forwarded address must not mint fresh buckets.
              headers: { "x-forwarded-for": `203.0.113.${attempt + 1}` },
            })
          ).status,
        );
      expect(statuses).toEqual([401, 401, 401, 401, 401, 429, 429]);
      const rows = await db
        .select()
        .from(s.rateLimit)
        .where(
          sql`${s.rateLimit.key} in ('127.0.0.1|/sign-in/email','no-trusted-ip|/sign-in/email')`,
        );
      // One shared bucket (the loopback fallback under test, "no-trusted-ip" in production).
      expect(rows).toHaveLength(1);
    });

    it("enrolls TOTP, requires the second factor on sign-in, counts wrong codes against the limiter and burns backup codes", async () => {
      const user = await createUser("admin");
      const { secret, backupCodes } = await enroll(user);
      const [stored] = await db
        .select()
        .from(s.user)
        .where(eq(s.user.id, user.id));
      expect(stored?.twoFactorEnabled).toBe(true);
      const [factor] = await db
        .select()
        .from(s.twoFactor)
        .where(eq(s.twoFactor.userId, user.id));
      // The secret is stored encrypted, never as the raw base32 value.
      expect(factor?.verified).toBe(true);
      expect(factor?.secret).not.toContain(secret.toString("utf8"));

      // Sign-in now stops at a challenge: no session cookie until the second factor passes.
      const challenge = new Map<string, string>();
      const ipA = randomIp();
      const first = await signIn(user.email, ipA, challenge);
      expect(first.status).toBe(200);
      expect(await first.json()).toMatchObject({
        twoFactorRedirect: true,
        twoFactorMethods: ["totp"],
      });
      expect(
        [...challenge.keys()].some((name) => name.includes("session_token")),
      ).toBe(false);
      expect(
        (
          await (
            await getAuth()
          ).handler(
            new Request(`${BASE}/api/auth/get-session`, {
              headers: { origin: BASE, cookie: cookieHeader(challenge) },
            }),
          )
        ).status,
      ).toBe(200);
      await expect(
        authorize(
          new Request(`${BASE}/api/operations`, {
            headers: { cookie: cookieHeader(challenge) },
          }),
        ),
      ).rejects.toMatchObject({ status: 401 });

      // Wrong codes are refused and count against the verify limiter; a correct code still passes.
      for (let attempt = 0; attempt < 3; attempt++) {
        const wrong = await call("/two-factor/verify-totp", {
          body: { code: "000000" },
          ip: ipA,
          jar: challenge,
        });
        expect(wrong.status).toBe(401);
      }
      const [counted] = await db
        .select()
        .from(s.rateLimit)
        .where(eq(s.rateLimit.key, `${ipA}|/two-factor/verify-totp`));
      expect(counted?.count).toBe(3);
      const ok = await call("/two-factor/verify-totp", {
        body: { code: totp(secret) },
        ip: ipA,
        jar: challenge,
      });
      expect(ok.status).toBe(200);
      expect(
        [...challenge.keys()].some((name) => name.includes("session_token")),
      ).toBe(true);

      // Brute force: five wrong codes exhaust the address budget, so even a correct sixth is 429.
      const ipB = randomIp();
      const brute = new Map<string, string>();
      expect((await signIn(user.email, ipB, brute)).status).toBe(200);
      for (let attempt = 0; attempt < 5; attempt++)
        expect(
          (
            await call("/two-factor/verify-totp", {
              body: { code: "000000" },
              ip: ipB,
              jar: brute,
            })
          ).status,
        ).toBe(401);
      const blocked = await call("/two-factor/verify-totp", {
        body: { code: totp(secret) },
        ip: ipB,
        jar: brute,
      });
      expect(blocked.status).toBe(429);
      const [failures] = await db
        .select()
        .from(s.twoFactor)
        .where(eq(s.twoFactor.userId, user.id));
      expect(failures?.failedVerificationCount).toBe(5);

      // A backup code signs in exactly once.
      const ipC = randomIp();
      const viaBackup = new Map<string, string>();
      await signIn(user.email, ipC, viaBackup);
      const accepted = await call("/two-factor/verify-backup-code", {
        body: { code: backupCodes[0] },
        ip: ipC,
        jar: viaBackup,
      });
      expect(accepted.status).toBe(200);
      const reuse = new Map<string, string>();
      await signIn(user.email, ipC, reuse);
      const replay = await call("/two-factor/verify-backup-code", {
        body: { code: backupCodes[0] },
        ip: ipC,
        jar: reuse,
      });
      expect(replay.status).toBeGreaterThanOrEqual(400);
      expect(
        [...reuse.keys()].some((name) => name.includes("session_token")),
      ).toBe(false);
      // A different unused code still works.
      const other = await call("/two-factor/verify-backup-code", {
        body: { code: backupCodes[1] },
        ip: ipC,
        jar: reuse,
      });
      expect(other.status).toBe(200);
    });

    it("does not let a 'trust this device' request skip the second factor", async () => {
      const user = await createUser("manager");
      const { secret } = await enroll(user);
      const ip = randomIp();
      const jar: Jar = new Map();
      await signIn(user.email, ip, jar);
      // keepExpired: even if the server issues a trust cookie with Max-Age=0, hand it back to
      // the server on the next sign-in, as a client that ignores the expiry would.
      const verified = await call("/two-factor/verify-totp", {
        body: { code: totp(secret), trustDevice: true },
        ip,
        jar,
        keepExpired: true,
      });
      expect(verified.status).toBe(200);
      // Server side: no trust record that is still valid exists for this user.
      const records = await db
        .select()
        .from(s.verification)
        .where(
          and(
            like(s.verification.identifier, "trust-device-%"),
            eq(s.verification.value, user.id),
          ),
        );
      expect(
        records.every((record) => record.expiresAt.getTime() <= Date.now()),
      ).toBe(true);
      const again = await signIn(user.email, ip, jar);
      expect(await again.json()).toMatchObject({ twoFactorRedirect: true });
    });

    it("issues no trust record or cookie and still demands the second factor after the clock steps back", async () => {
      const user = await createUser("admin");
      const { secret } = await enroll(user);
      const ip = randomIp();
      const jar: Jar = new Map();
      vi.useFakeTimers({ toFake: ["Date"] });
      try {
        const now = Date.now();
        vi.setSystemTime(now);
        await signIn(user.email, ip, jar);
        const verified = await call("/two-factor/verify-totp", {
          body: { code: totp(secret), trustDevice: true },
          ip,
          jar,
          keepExpired: true,
        });
        expect(verified.status).toBe(200);
        expect(
          verified.headers
            .getSetCookie()
            .some((line) => line.includes("trust_device")),
        ).toBe(false);
        const records = await db
          .select()
          .from(s.verification)
          .where(
            and(
              like(s.verification.identifier, "trust-device-%"),
              eq(s.verification.value, user.id),
            ),
          );
        expect(records).toHaveLength(0);
        // A backward step: any record issued "now" with a zero lifetime would look valid again.
        vi.setSystemTime(now - 60_000);
        const again = await signIn(user.email, ip, jar);
        expect(await again.json()).toMatchObject({ twoFactorRedirect: true });
      } finally {
        vi.useRealTimers();
      }
    });

    it("ignores a still-valid trust record and correctly signed trust cookie that already exist", async () => {
      const user = await createUser("manager");
      await enroll(user);
      // Exactly what the plugin issues for trustDevice: true with a 30-day lifetime.
      const secret = process.env.BETTER_AUTH_SECRET!;
      const identifier = `trust-device-${crypto.randomUUID().replaceAll("-", "")}`;
      await db.insert(s.verification).values({
        id: crypto.randomUUID(),
        identifier,
        value: user.id,
        expiresAt: new Date(Date.now() + 30 * 24 * 60 * 60 * 1000),
      });
      const token = createHmac("sha256", secret)
        .update(`${user.id}!${identifier}`)
        .digest("base64url");
      const value = `${token}!${identifier}`;
      const signature = createHmac("sha256", secret)
        .update(value)
        .digest("base64");
      const jar: Jar = new Map([
        [
          "better-auth.trust_device",
          encodeURIComponent(`${value}.${signature}`),
        ],
      ]);
      const response = await signIn(user.email, randomIp(), jar);
      expect(response.status).toBe(200);
      expect(await response.json()).toMatchObject({ twoFactorRedirect: true });
      expect(
        [...jar.keys()].some((name) => name.includes("session_token")),
      ).toBe(false);
    });

    it("revokes password-only sessions created before enrollment while keeping the enrolling session", async () => {
      const user = await createUser("admin");
      const before: Jar = new Map();
      expect((await signIn(user.email, randomIp(), before)).status).toBe(200);
      const request = (jar: Jar) =>
        new Request(`${BASE}/api/operations`, {
          headers: { cookie: cookieHeader(jar) },
        });
      expect((await authorize(request(before))).context.userId).toBe(user.id);

      const { jar: enrolled } = await enroll(user);
      // The pre-enrollment session (the attacker's, or a forgotten device) is gone from the database...
      await expect(authorize(request(before))).rejects.toMatchObject({
        status: 401,
      });
      // ...and the session issued by the enrollment itself works.
      expect((await authorize(request(enrolled))).context.userId).toBe(user.id);
      vi.stubEnv("APEX_REQUIRE_2FA_FOR_STAFF", "on");
      expect((await authorize(request(enrolled))).context.role).toBe("admin");
      await expect(authorize(request(before))).rejects.toMatchObject({
        status: 401,
      });
    });

    it("enforces a verified second factor for admin and manager only when APEX_REQUIRE_2FA_FOR_STAFF is on", async () => {
      const admin = await createUser("admin");
      const manager = await createUser("manager");
      const member = await createUser("member");
      const sessions: Record<string, string> = {};
      for (const user of [admin, manager, member]) {
        const jar: Jar = new Map();
        expect((await signIn(user.email, randomIp(), jar)).status).toBe(200);
        sessions[user.id] = cookieHeader(jar);
      }
      const enrolled = await createUser("admin");
      const twoFactorSession = cookieHeader((await enroll(enrolled)).jar);
      const as = (cookie: string) =>
        authorize(
          new Request(`${BASE}/api/operations`, { headers: { cookie } }),
        );

      // Default and explicit off: nothing changes.
      for (const value of [undefined, "", "off"]) {
        if (value === undefined)
          vi.stubEnv(
            "APEX_REQUIRE_2FA_FOR_STAFF",
            undefined as unknown as string,
          );
        else vi.stubEnv("APEX_REQUIRE_2FA_FOR_STAFF", value);
        expect((await as(sessions[admin.id]!)).context.role).toBe("admin");
        expect((await as(sessions[manager.id]!)).context.role).toBe("manager");
      }

      vi.stubEnv("APEX_REQUIRE_2FA_FOR_STAFF", "on");
      for (const staff of [admin, manager]) {
        const denied = await as(sessions[staff.id]!).catch((error) => error);
        expect(denied).toBeInstanceOf(OperationError);
        expect(denied.status).toBe(403);
        expect(denied.message).toMatch(
          /two-factor authentication is required/i,
        );
      }
      expect((await as(sessions[member.id]!)).context.role).toBe("member");
      expect((await as(twoFactorSession)).context.role).toBe("admin");

      // A typo must fail closed, not silently turn enforcement off.
      vi.stubEnv("APEX_REQUIRE_2FA_FOR_STAFF", "true");
      await expect(as(sessions[admin.id]!)).rejects.toThrow(
        /APEX_REQUIRE_2FA_FOR_STAFF/,
      );
    });

    describe("auth route error reporting", () => {
      // A login that can use only the rate limiter's table: every other auth table is
      // denied (42501), so the sign-in user lookup and the session lookups fail inside
      // Better Auth after the limiter has passed. Granting the minimum, on a table no
      // other test file grants or revokes, avoids concurrent ACL updates (XX000).
      const role = `apex_auth_limiter_${crypto.randomUUID().replaceAll("-", "").slice(0, 12)}`;
      const rolePassword = crypto.randomUUID().replaceAll("-", "");
      const reporter = vi.fn();
      let output: { mock: { calls: unknown[][] }; mockRestore: () => void }[] =
        [];

      const routeCall = async (
        method: "GET" | "POST",
        path: string,
        ip: string,
        options: { body?: unknown; jar?: Jar } = {},
      ) => {
        limiterKeys.push(`${ip}|${path.split("?")[0]}`);
        const headers: Record<string, string> = {
          "content-type": "application/json",
          origin: BASE,
          "cf-connecting-ip": ip,
        };
        if (options.jar?.size) headers.cookie = cookieHeader(options.jar);
        const request = new Request(`${BASE}/api/auth${path}`, {
          method,
          headers,
          ...(method === "POST"
            ? { body: JSON.stringify(options.body ?? {}) }
            : {}),
        });
        const response = await (method === "GET" ? GET : POST)(request);
        if (options.jar) absorb(options.jar, response);
        return response;
      };
      const routePost = (path: string, body: unknown, ip: string, jar?: Jar) =>
        routeCall("POST", path, ip, { body, jar });
      const captured = () =>
        output
          .flatMap((spy) => spy.mock.calls)
          .map((args) =>
            args.map((arg) => inspect(arg, { depth: 6 })).join(" "),
          )
          .join("\n");
      const quiet = () => {
        output = (["log", "info", "warn", "error", "debug"] as const).map((m) =>
          vi.spyOn(console, m).mockImplementation(() => {}),
        );
      };
      const restrictedUrl = () => {
        const url = new URL(process.env.DATABASE_URL!);
        url.username = role;
        url.password = rolePassword;
        return url.toString();
      };
      // A signed-in session made while the full database is still in use.
      async function signedIn() {
        const user = await createUser("member");
        const jar: Jar = new Map();
        expect((await signIn(user.email, randomIp(), jar)).status).toBe(200);
        const token = decodeURIComponent(jar.get("better-auth.session_token")!);
        const secrets = [
          user.email,
          user.id,
          PASSWORD,
          cookieHeader(jar),
          token,
          token.split(".")[0]!,
        ];
        return { user, jar, secrets };
      }
      const expectNoSecrets = (logs: string, secrets: string[]) => {
        for (const secret of secrets) expect(logs).not.toContain(secret);
      };

      beforeAll(async () => {
        registerErrorReporter(reporter);
        await db.execute(
          sql.raw(
            `create role "${role}" login password '${rolePassword}' nosuperuser nocreatedb nocreaterole`,
          ),
        );
        await db.execute(
          sql.raw(
            `grant select, insert, update, delete on table rate_limit to "${role}"`,
          ),
        );
        // Lets a bad token reach PostgreSQL (and be refused as invalid text) rather than
        // fail the privilege check first.
        await db.execute(
          sql.raw(`grant select on table verification to "${role}"`),
        );
      });
      afterAll(async () => {
        registerErrorReporter(undefined);
        // Cleanup that never hides an earlier failure and never leaves a LOGIN role:
        // the revoke is retried once (it can lose a race on the table's ACL row).
        for (let attempt = 1; ; attempt += 1) {
          try {
            await db.execute(
              sql.raw(
                `revoke all on table rate_limit, verification from "${role}"`,
              ),
            );
            await db.execute(sql.raw(`drop role if exists "${role}"`));
            return;
          } catch (error) {
            if (attempt === 2) throw error;
          }
        }
      });
      afterEach(() => {
        reporter.mockClear();
        for (const spy of output) spy.mockRestore();
        output = [];
        vi.unstubAllEnvs();
      });

      it("reports an unexpected sign-in failure once, answers 503 and logs no personal data", async () => {
        const user = await createUser("member");
        vi.stubEnv("DATABASE_URL", restrictedUrl());
        quiet();
        const response = await routePost(
          "/sign-in/email",
          { email: user.email, password: PASSWORD },
          randomIp(),
        );
        const logs = captured();
        expect(response.status).toBe(503);
        expect(await response.json()).toEqual({
          error: "Authentication is unavailable. Check server configuration.",
        });
        expect(reporter).toHaveBeenCalledTimes(1);
        expect(reporter.mock.calls[0]![0].report).toMatchObject({
          route: "auth",
          status: 503,
          code: "42501",
        });
        expect(logs).toContain("server_error");
        expectNoSecrets(logs, [user.email, user.id, PASSWORD]);
      });

      it("reports a failed session lookup once, answers get-session with 503 and logs no token", async () => {
        const { jar, secrets } = await signedIn();
        vi.stubEnv("DATABASE_URL", restrictedUrl());
        quiet();
        const response = await routeCall("GET", "/get-session", randomIp(), {
          jar,
        });
        const logs = captured();
        expect(response.status).toBe(503);
        expect(await response.json()).toEqual({
          error: "Authentication is unavailable. Check server configuration.",
        });
        expect(reporter).toHaveBeenCalledTimes(1);
        expect(reporter.mock.calls[0]![0].report).toMatchObject({
          route: "auth",
          code: "42501",
        });
        expectNoSecrets(logs, secrets);
      });

      it("reports a failed sign-out lookup once without logging the session token", async () => {
        const { jar, secrets } = await signedIn();
        vi.stubEnv("DATABASE_URL", restrictedUrl());
        quiet();
        const response = await routePost("/sign-out", {}, randomIp(), jar);
        const logs = captured();
        // Better Auth treats sign-out as best effort and still clears the cookie.
        expect(response.status).toBe(200);
        expect(reporter).toHaveBeenCalledTimes(1);
        expect(reporter.mock.calls[0]![0].report).toMatchObject({
          route: "auth",
          code: "42501",
        });
        expectNoSecrets(logs, secrets);
      });

      it("reports a failed session lookup behind an application route once, keeping the SQLSTATE", async () => {
        const { jar } = await signedIn();
        vi.stubEnv("DATABASE_URL", restrictedUrl());
        quiet();
        const response = await handle(
          new Request(`${BASE}/api/operations`, {
            headers: { cookie: cookieHeader(jar) },
          }),
        );
        expect(response.status).toBe(503);
        expect(reporter).toHaveBeenCalledTimes(1);
        expect(reporter.mock.calls[0]![0].report).toMatchObject({
          route: "operations",
          code: "42501",
        });
      });

      it("reports a failed two-factor verification once even with a challenge and a session cookie", async () => {
        const user = await createUser("admin");
        const { jar } = await enroll(user);
        // The challenge cookie of a second sign-in joins the session cookie in one jar.
        const challenge: Jar = new Map();
        expect((await signIn(user.email, randomIp(), challenge)).status).toBe(
          200,
        );
        for (const [name, value] of challenge)
          if (name.includes("two_factor")) jar.set(name, value);
        expect([...jar.keys()].some((n) => n.includes("two_factor"))).toBe(
          true,
        );
        vi.stubEnv("DATABASE_URL", restrictedUrl());
        quiet();
        const response = await routePost(
          "/two-factor/verify-totp",
          { code: "000000" },
          randomIp(),
          jar,
        );
        expect(response.status).toBe(503);
        expect(reporter).toHaveBeenCalledTimes(1);
        expectNoSecrets(captured(), [user.email, cookieHeader(jar)]);
      });

      it("answers list-sessions with 401 and one report when the session table is denied", async () => {
        const { jar, secrets } = await signedIn();
        vi.stubEnv("DATABASE_URL", restrictedUrl());
        quiet();
        const response = await routeCall("GET", "/list-sessions", randomIp(), {
          jar,
        });
        expect(response.status).toBe(401);
        expect(reporter).toHaveBeenCalledTimes(1);
        expectNoSecrets(captured(), secrets);
      });

      it("treats an ordinary OAuth callback with a bogus state as the caller's mistake", async () => {
        quiet();
        const state = `state-${crypto.randomUUID()}`;
        for (const query of [
          `state=${state}&code=x`,
          `error=denied&state=${state}`,
          `state=${state}`,
          "",
        ]) {
          const response = await routeCall(
            "GET",
            `/callback/google${query ? `?${query}` : ""}`,
            randomIp(),
          );
          expect(response.status, query).toBeLessThan(500);
        }
        expect(reporter).not.toHaveBeenCalled();
        expectNoSecrets(captured(), [state]);
      });

      it("keeps concurrent requests apart: bad input answers 400, a real fault 503, one report each fault", async () => {
        const pairs = 5;
        vi.stubEnv("DATABASE_URL", restrictedUrl());
        const user = await createUser("member");
        quiet();
        const results = await Promise.all(
          Array.from({ length: pairs }, () => [
            routePost(
              "/reset-password",
              { newPassword: "a-new-password-123", token: "a\0b" },
              randomIp(),
            ),
            routePost(
              "/sign-in/email",
              { email: user.email, password: PASSWORD },
              randomIp(),
            ),
          ]).flat(),
        );
        expect(results.map((r) => r.status)).toEqual(
          Array.from({ length: pairs }, () => [400, 503]).flat(),
        );
        expect(reporter).toHaveBeenCalledTimes(pairs);
        for (const [{ report }] of reporter.mock.calls)
          expect(report).toMatchObject({ route: "auth", status: 503 });
        expect(captured().match(/auth_bad_input/g)).toHaveLength(pairs);
        expectNoSecrets(captured(), [user.email, PASSWORD]);
      });

      it("answers invalid characters on auth endpoints with 400 and no report", async () => {
        quiet();
        const attempts = [
          await routePost(
            "/reset-password",
            { newPassword: "a-new-password-123", token: "a\0b" },
            randomIp(),
          ),
          await routeCall(
            "GET",
            "/reset-password/a%00b?callbackURL=/",
            randomIp(),
          ),
          await routeCall("GET", "/verify-email?token=%00", randomIp()),
          await routeCall("GET", "/callback/google?state=abc%00", randomIp()),
        ];
        const logs = captured();
        expect(attempts[0]!.status).toBe(400);
        for (const [index, response] of attempts.entries())
          expect(response.status, `attempt ${index}`).toBeLessThan(500);
        expect(reporter).not.toHaveBeenCalled();
        expect(logs).not.toContain("22021");
      });

      it("leaves ordinary sign-in failures as they were and reports none of them", async () => {
        const user = await createUser("member");
        const ip = randomIp();
        quiet();
        const wrong = await routePost(
          "/sign-in/email",
          { email: user.email, password: "wrong-password-1" },
          ip,
        );
        expect(wrong.status).toBe(401);
        expect(((await wrong.json()) as { code: string }).code).toBe(
          "INVALID_EMAIL_OR_PASSWORD",
        );
        const invalid = await routePost(
          "/sign-in/email",
          { email: "not-an-email", password: PASSWORD },
          ip,
        );
        expect(invalid.status).toBe(400);
        const signUp = await routePost(
          "/sign-up/email",
          {
            email: `${crypto.randomUUID()}@example.test`,
            password: PASSWORD,
            name: "x",
          },
          ip,
        );
        expect(signUp.status).toBe(400);
        // The wrong password and the invalid email were attempts one and two against the
        // sign-in limit of five (sign-up is another path); three more fill it, and the
        // sixth is limited.
        for (let attempt = 0; attempt < 3; attempt += 1)
          await routePost(
            "/sign-in/email",
            { email: user.email, password: "wrong-password-1" },
            ip,
          );
        const limited = await routePost(
          "/sign-in/email",
          { email: user.email, password: "wrong-password-1" },
          ip,
        );
        expect(limited.status).toBe(429);
        const unknown = await routePost("/no-such-endpoint", {}, ip);
        expect(unknown.status).toBe(404);
        expect(reporter).not.toHaveBeenCalled();
        expectNoSecrets(captured(), [user.email, user.id, PASSWORD]);
      });

      it("keeps the two-factor challenge and invalid-code answers unchanged through the route", async () => {
        const user = await createUser("admin");
        const { secret } = await enroll(user);
        const ip = randomIp();
        const jar: Jar = new Map();
        quiet();
        const challenge = await routePost(
          "/sign-in/email",
          { email: user.email, password: PASSWORD },
          ip,
          jar,
        );
        expect(challenge.status).toBe(200);
        expect(await challenge.json()).toMatchObject({
          twoFactorRedirect: true,
        });
        const wrong = await routePost(
          "/two-factor/verify-totp",
          { code: totp(secret, Date.now() + 10 * 60_000) },
          ip,
          jar,
        );
        expect(wrong.status).toBe(401);
        const right = await routePost(
          "/two-factor/verify-totp",
          { code: totp(secret) },
          ip,
          jar,
        );
        expect(right.status).toBe(200);
        expect(reporter).not.toHaveBeenCalled();
        expectNoSecrets(captured(), [user.email, PASSWORD]);
      });
    });

    it("reports missing auth configuration with a static ConfigurationError code", async () => {
      vi.stubEnv("BETTER_AUTH_SECRET", "too-short");
      await expect(getAuth()).rejects.toMatchObject({
        name: "ConfigurationError",
        code: "config.better_auth_secret",
      });
      vi.unstubAllEnvs();
      vi.stubEnv("BETTER_AUTH_URL", "");
      await expect(getAuth()).rejects.toMatchObject({
        name: "ConfigurationError",
        code: "config.better_auth_url",
      });
    });
  },
);
