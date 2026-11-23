import { describe, expect, it, vi } from "vitest";
import {
  readBoundedBytes,
  readJsonBody,
  readTextBody,
  type BodyFail,
  type BodyFailure,
} from "./http";

class TestError extends Error {
  constructor(public failure: BodyFailure) {
    super(failure);
  }
}
const fail: BodyFail = (failure) => new TestError(failure);
const encoder = new TextEncoder();

function post(body: BodyInit | null, headers: Record<string, string> = {}) {
  return new Request("http://localhost/x", {
    method: "POST",
    headers,
    body,
    // Required by Node when the body is a ReadableStream.
    ...(body instanceof ReadableStream ? { duplex: "half" } : {}),
  } as RequestInit);
}
// A byte stream that records whether the consumer cancelled it.
function stream(chunks: Uint8Array[]) {
  const state = { cancelled: false, pulled: 0 };
  const body = new ReadableStream<Uint8Array>({
    pull(controller) {
      const next = chunks[state.pulled++];
      if (next) controller.enqueue(next);
      else controller.close();
    },
    cancel() {
      state.cancelled = true;
    },
  });
  return { body, state };
}
const json = { "content-type": "application/json" };

describe("readJsonBody", () => {
  const options = { limit: 64, fail };
  it("parses JSON and accepts a charset on the content type", async () => {
    await expect(
      readJsonBody(post('{"a":1}', { "content-type": "Application/JSON; charset=utf-8" }), options),
    ).resolves.toEqual({ a: 1 });
  });
  it("rejects a missing or non-JSON content type with 415 before reading", async () => {
    for (const headers of [{}, { "content-type": "text/plain" }] as Record<string, string>[]) {
      const request = post(stream([encoder.encode("{}")]).body, headers);
      const getReader = vi.spyOn(request.body!, "getReader");
      await expect(readJsonBody(request, options)).rejects.toMatchObject({
        failure: "unsupported-media-type",
      });
      expect(getReader).not.toHaveBeenCalled();
    }
  });
  it("can skip the content-type requirement", async () => {
    await expect(
      readJsonBody(post("[1]"), { ...options, requireJsonContentType: false }),
    ).resolves.toEqual([1]);
  });
  it("rejects invalid JSON", async () => {
    await expect(readJsonBody(post("{nope", json), options)).rejects.toMatchObject({
      failure: "invalid-json",
    });
  });
  it("rejects an absent body", async () => {
    await expect(readJsonBody(new Request("http://localhost/x", { headers: json }), options)).rejects.toMatchObject({
      failure: "missing",
    });
  });
  it("rejects a declared content-length above the limit only when asked, without reading", async () => {
    const declared = { ...json, "content-length": "65" };
    const request = post(stream([encoder.encode("{}")]).body, declared);
    const getReader = vi.spyOn(request.body!, "getReader");
    await expect(
      readJsonBody(request, { ...options, checkContentLength: true }),
    ).rejects.toMatchObject({ failure: "too-large" });
    expect(getReader).not.toHaveBeenCalled();
    // Without the option the streamed size alone decides.
    await expect(
      readJsonBody(post("{}", declared), options),
    ).resolves.toEqual({});
  });
  it("accepts a body of exactly the limit and rejects one byte more", async () => {
    const exact = JSON.stringify({ k: "x".repeat(64 - 8) });
    expect(exact.length).toBe(64);
    await expect(readJsonBody(post(exact, json), options)).resolves.toMatchObject({});
    await expect(
      readJsonBody(post(`${exact} `, json), options),
    ).rejects.toMatchObject({ failure: "too-large" });
  });
  it("cancels a stream that exceeds the limit without content-length", async () => {
    const chunk = encoder.encode("x".repeat(40));
    const { body, state } = stream([chunk, chunk, chunk]);
    await expect(readJsonBody(post(body, json), options)).rejects.toMatchObject({
      failure: "too-large",
    });
    expect(state.cancelled).toBe(true);
    // Stops pulling once the limit is crossed rather than draining all three chunks.
    expect(state.pulled).toBeLessThan(4);
  });
  it("assembles a document split across chunks, including a multi-byte character", async () => {
    const bytes = encoder.encode('{"name":"Zoë"}');
    const split = bytes.indexOf(0xc3) + 1; // between the two bytes of "ë"
    const { body } = stream([bytes.slice(0, 3), bytes.slice(3, split), bytes.slice(split)]);
    await expect(readJsonBody(post(body, json), options)).resolves.toEqual({ name: "Zoë" });
  });
  it("strips a leading byte-order mark by default and keeps it when asked", async () => {
    const withBom = new Uint8Array([0xef, 0xbb, 0xbf, ...encoder.encode('{"a":1}')]);
    await expect(readJsonBody(post(withBom, json), options)).resolves.toEqual({ a: 1 });
    await expect(
      readJsonBody(post(withBom, json), { ...options, keepBom: true }),
    ).rejects.toMatchObject({ failure: "invalid-json" });
  });
  it("lets each caller shape its own error", async () => {
    class Custom extends Error {
      constructor(public status: number, message: string) {
        super(message);
      }
    }
    const custom = {
      limit: 4,
      fail: (failure: BodyFailure) =>
        failure === "too-large" ? new Custom(413, "Too big") : new Custom(400, "Nope"),
    };
    await expect(readJsonBody(post("[1,2,3]", json), custom)).rejects.toMatchObject({
      status: 413,
      message: "Too big",
    });
  });
});

describe("readTextBody (raw string for signature verification)", () => {
  const options = { limit: 32, fail };
  it("returns the exact text, without requiring a content type", async () => {
    await expect(readTextBody(post('{"a": 1 }\n'), options)).resolves.toBe('{"a": 1 }\n');
  });
  it("preserves multi-byte characters split across chunks", async () => {
    const bytes = encoder.encode("héllo ✓");
    const { body } = stream([bytes.slice(0, 2), bytes.slice(2, 9), bytes.slice(9)]);
    await expect(readTextBody(post(body), options)).resolves.toBe("héllo ✓");
  });
  it("reports a missing body", async () => {
    await expect(readTextBody(new Request("http://localhost/x"), options)).rejects.toMatchObject({
      failure: "missing",
    });
  });
  it("rejects oversize input and cancels the stream", async () => {
    const { body, state } = stream([encoder.encode("x".repeat(20)), encoder.encode("x".repeat(20))]);
    await expect(readTextBody(post(body), options)).rejects.toMatchObject({
      failure: "too-large",
    });
    expect(state.cancelled).toBe(true);
  });
  it("accepts exactly the limit", async () => {
    await expect(readTextBody(post("x".repeat(32)), options)).resolves.toHaveLength(32);
  });
});

describe("readBoundedBytes", () => {
  it("concatenates chunks in order", async () => {
    const { body } = stream([new Uint8Array([1, 2]), new Uint8Array([3]), new Uint8Array([4, 5])]);
    expect([...(await readBoundedBytes(post(body), { limit: 10, fail }))]).toEqual([1, 2, 3, 4, 5]);
  });
  it("treats a zero-length body as empty bytes", async () => {
    expect((await readBoundedBytes(post(""), { limit: 10, fail })).byteLength).toBe(0);
  });
});
