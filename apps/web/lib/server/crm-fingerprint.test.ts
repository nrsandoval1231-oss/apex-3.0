import { createHash, createHmac } from "node:crypto";
import { describe, expect, it } from "vitest";
import {
  INQUIRY_FINGERPRINT_CONTEXT,
  callerBucket,
  callerFingerprint,
} from "./crm";

const secret = "fingerprint-test-secret-at-least-32-characters";

describe("inquiry caller buckets", () => {
  it("keeps IPv4 callers per address and treats IPv4-mapped IPv6 as IPv4", () => {
    expect(callerBucket("203.0.113.7")).toBe("v4:203.0.113.7");
    expect(callerBucket(" 203.0.113.7 ")).toBe("v4:203.0.113.7");
    expect(callerBucket("::ffff:203.0.113.7")).toBe("v4:203.0.113.7");
    expect(callerBucket("::ffff:cb00:7107")).toBe("v4:203.0.113.7");
    expect(callerBucket("203.0.113.8")).not.toBe(callerBucket("203.0.113.7"));
  });

  it("buckets IPv6 callers by /64 whatever the notation", () => {
    const bucket = "v6:2001:db8:a:b::/64";
    for (const address of [
      "2001:db8:a:b::1",
      "2001:0DB8:000a:000b:ffff:ffff:ffff:ffff",
      "[2001:db8:a:b::42]",
      "2001:db8:a:b:1:2:3:4%eth0",
      "2001:db8:a:b:1:2:192.0.2.1",
    ])
      expect(callerBucket(address)).toBe(bucket);
    expect(callerBucket("2001:db8:a:c::1")).toBe("v6:2001:db8:a:c::/64");
    expect(callerBucket("::1")).toBe("v6:0:0:0:0::/64");
    expect(callerBucket("fe80::1")).toBe("v6:fe80:0:0:0::/64");
  });

  it("keeps unparseable values distinct instead of merging them", () => {
    for (const address of [
      "2001:db8::a::1",
      "1:2:3:4:5:6:7:8:9",
      "300.1.1.1",
      "not-an-ip",
    ])
      expect(callerBucket(address)).toBe(`other:${address}`);
  });
});

describe("inquiry caller fingerprints", () => {
  it("is a keyed HMAC derived from the server secret, not a bare hash of the address", async () => {
    const address = "203.0.113.7";
    const fingerprint = await callerFingerprint(address, secret);
    expect(fingerprint).toMatch(/^[0-9a-f]{64}$/);
    expect(fingerprint).not.toBe(
      createHash("sha256").update(address).digest("hex"),
    );
    const key = createHmac("sha256", secret)
      .update(INQUIRY_FINGERPRINT_CONTEXT)
      .digest();
    expect(fingerprint).toBe(
      createHmac("sha256", key).update("v4:203.0.113.7").digest("hex"),
    );
    expect(await callerFingerprint(address, secret)).toBe(fingerprint);
    expect(await callerFingerprint(address, `${secret}-rotated`)).not.toBe(
      fingerprint,
    );
    expect(await callerFingerprint("2001:db8::1", secret)).toBe(
      await callerFingerprint("2001:db8::ffff", secret),
    );
  });

  it("fails closed without a usable server secret", async () => {
    for (const missing of ["", "too-short"])
      await expect(
        callerFingerprint("203.0.113.7", missing),
      ).rejects.toMatchObject({ status: 503 });
  });
});
