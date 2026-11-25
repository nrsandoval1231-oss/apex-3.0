import { describe, expect, it, vi } from "vitest";
import { TURNSTILE_VERIFY_URL, verifyTurnstile } from "./turnstile";

const reply = (body: unknown, init?: ResponseInit) => Response.json(body, init);
const base = { secret: "server-secret", token: "visitor-token" };

describe("verifyTurnstile", () => {
  it("posts the secret, token, remote IP and idempotency key to siteverify", async () => {
    const fetchImpl = vi.fn(async () => reply({ success: true }));
    await expect(
      verifyTurnstile({
        ...base,
        remoteIp: "203.0.113.9",
        idempotencyKey: "0b0f4a36-6c3f-4a5b-9f38-4b3f2d1a9e10",
        fetchImpl: fetchImpl as unknown as typeof fetch,
      }),
    ).resolves.toEqual({ ok: true });
    const [url, init] = fetchImpl.mock.calls[0] as unknown as [
      string,
      RequestInit,
    ];
    expect(url).toBe(TURNSTILE_VERIFY_URL);
    expect(init.method).toBe("POST");
    expect(JSON.parse(String(init.body))).toEqual({
      secret: "server-secret",
      response: "visitor-token",
      remoteip: "203.0.113.9",
      idempotency_key: "0b0f4a36-6c3f-4a5b-9f38-4b3f2d1a9e10",
    });
    expect(init.signal).toBeInstanceOf(AbortSignal);
  });
  it("omits remoteip and idempotency_key when they are not known", async () => {
    const fetchImpl = vi.fn(async () => reply({ success: true }));
    await verifyTurnstile({
      ...base,
      remoteIp: null,
      fetchImpl: fetchImpl as unknown as typeof fetch,
    });
    const body = JSON.parse(
      String(
        (fetchImpl.mock.calls[0] as unknown as [string, RequestInit])[1].body,
      ),
    );
    expect(body).toEqual({
      secret: "server-secret",
      response: "visitor-token",
    });
  });
  it("rejects a missing, non-string, empty or oversized token without calling Cloudflare", async () => {
    const fetchImpl = vi.fn();
    for (const token of [undefined, null, "", 42, {}, "x".repeat(2049)])
      await expect(
        verifyTurnstile({
          ...base,
          token,
          fetchImpl: fetchImpl as unknown as typeof fetch,
        }),
      ).resolves.toEqual({ ok: false, reason: "invalid" });
    expect(fetchImpl).not.toHaveBeenCalled();
  });
  it("treats a failed verdict as an invalid token", async () => {
    for (const codes of [
      ["invalid-input-response"],
      ["timeout-or-duplicate"],
      [],
    ])
      await expect(
        verifyTurnstile({
          ...base,
          fetchImpl: (async () =>
            reply({
              success: false,
              "error-codes": codes,
            })) as unknown as typeof fetch,
        }),
      ).resolves.toEqual({ ok: false, reason: "invalid" });
  });
  it("treats secret/verifier faults as unavailable so a misconfiguration fails closed as 503, not as a bad visitor", async () => {
    for (const code of [
      "invalid-input-secret",
      "missing-input-secret",
      "bad-request",
      "internal-error",
    ])
      await expect(
        verifyTurnstile({
          ...base,
          fetchImpl: (async () =>
            reply({
              success: false,
              "error-codes": ["invalid-input-response", code],
            })) as unknown as typeof fetch,
        }),
      ).resolves.toEqual({ ok: false, reason: "unavailable" });
  });
  it("is unavailable on network failure, timeout, non-200 and malformed responses", async () => {
    const cases: (() => Promise<Response>)[] = [
      async () => {
        throw new TypeError("network down");
      },
      async () => {
        throw new DOMException("timed out", "TimeoutError");
      },
      async () => reply({ success: true }, { status: 500 }),
      async () => new Response("<html>", { status: 200 }),
      async () => reply(null),
      async () => reply({ unexpected: true }),
    ];
    for (const fetchImpl of cases)
      await expect(
        verifyTurnstile({
          ...base,
          fetchImpl: fetchImpl as unknown as typeof fetch,
        }),
      ).resolves.toEqual({ ok: false, reason: "unavailable" });
  });
  describe("hostname binding", () => {
    const answer = (body: unknown) =>
      (async () => reply(body)) as unknown as typeof fetch;
    const expectedHostname = "apex.example.org";
    it("accepts a verdict for the expected hostname, ignoring case", async () => {
      for (const hostname of ["apex.example.org", "APEX.Example.org"])
        await expect(
          verifyTurnstile({
            ...base,
            expectedHostname,
            fetchImpl: answer({ success: true, hostname }),
          }),
        ).resolves.toEqual({ ok: true });
    });
    it("rejects a verdict reported for a different hostname", async () => {
      for (const hostname of [
        "evil.test",
        "apex.example.org.evil.test",
        "example.com",
      ])
        await expect(
          verifyTurnstile({
            ...base,
            expectedHostname,
            fetchImpl: answer({ success: true, hostname }),
          }),
        ).resolves.toEqual({ ok: false, reason: "invalid" });
    });
    it("fails closed when a real secret gets a verdict without a usable hostname", async () => {
      for (const body of [
        { success: true },
        { success: true, hostname: null },
        { success: true, hostname: 7 },
      ])
        await expect(
          verifyTurnstile({
            ...base,
            expectedHostname,
            fetchImpl: answer(body),
          }),
        ).resolves.toEqual({ ok: false, reason: "invalid" });
    });
    it("skips the comparison only for Cloudflare's documented dummy secrets", async () => {
      const fetchImpl = answer({ success: true, hostname: "example.com" });
      for (const secret of [
        "1x0000000000000000000000000000000AA",
        "2x0000000000000000000000000000000AA",
        "3x0000000000000000000000000000000AA",
      ])
        await expect(
          verifyTurnstile({
            ...base,
            secret,
            expectedHostname,
            fetchImpl,
            publicOrigin: "http://127.0.0.1:3100",
          }),
        ).resolves.toEqual({ ok: true });
      // Look-alikes are real secrets as far as this check is concerned.
      for (const secret of [
        "1x000",
        "4x0000000000000000000000000000000AA",
        "0x4AAAAAAAreal-secret-value",
      ])
        await expect(
          verifyTurnstile({ ...base, secret, expectedHostname, fetchImpl }),
        ).resolves.toEqual({ ok: false, reason: "invalid" });
    });
    it("refuses a dummy secret (fail closed, before any network call) unless the public origin is plain-http loopback", async () => {
      const fetchImpl = vi.fn(
        answer({ success: true, hostname: "example.com" }),
      );
      const secret = "1x0000000000000000000000000000000AA";
      for (const publicOrigin of [
        "https://apex.example.org",
        "https://localhost:3100",
        "http://apex.example.org",
        "http://127.0.0.2:3100",
        "",
        "not a url",
        undefined,
      ])
        await expect(
          verifyTurnstile({
            ...base,
            secret,
            expectedHostname,
            fetchImpl,
            publicOrigin: publicOrigin as string,
          }),
        ).resolves.toEqual({ ok: false, reason: "unavailable" });
      expect(fetchImpl).not.toHaveBeenCalled();
      for (const publicOrigin of [
        "http://localhost:3100",
        "http://127.0.0.1:3000",
        "http://[::1]:3100",
      ])
        await expect(
          verifyTurnstile({
            ...base,
            secret,
            expectedHostname,
            fetchImpl,
            publicOrigin,
          }),
        ).resolves.toEqual({ ok: true });
      // A real secret is unaffected by the public origin.
      await expect(
        verifyTurnstile({
          ...base,
          expectedHostname,
          publicOrigin: "https://apex.example.org",
          fetchImpl: answer({ success: true, hostname: expectedHostname }),
        }),
      ).resolves.toEqual({ ok: true });
    });
    it("does not require a hostname when none is expected", async () => {
      await expect(
        verifyTurnstile({ ...base, fetchImpl: answer({ success: true }) }),
      ).resolves.toEqual({ ok: true });
    });
  });
  it("aborts a verifier that never answers within the timeout", async () => {
    const fetchImpl = (_url: string, init: RequestInit) =>
      new Promise<Response>((_resolve, reject) =>
        init.signal!.addEventListener("abort", () =>
          reject(init.signal!.reason),
        ),
      );
    await expect(
      verifyTurnstile({
        ...base,
        timeoutMs: 20,
        fetchImpl: fetchImpl as unknown as typeof fetch,
      }),
    ).resolves.toEqual({ ok: false, reason: "unavailable" });
  });
});
