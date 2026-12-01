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
      readJsonBody(
        post('{"a":1}', { "content-type": "Application/JSON; charset=utf-8" }),
        options,
      ),
    ).resolves.toEqual({ a: 1 });
  });
  it("rejects a missing or non-JSON content type with 415 before reading", async () => {
    for (const headers of [{}, { "content-type": "text/plain" }] as Record<
      string,
      string
    >[]) {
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
    await expect(
      readJsonBody(post("{nope", json), options),
    ).rejects.toMatchObject({
      failure: "invalid-json",
    });
  });
  describe("NUL characters", () => {
    const roomy = { limit: 4096, fail };
    // Raw JSON text, so a NUL is written as the escape \u0000 the way a client sends it.
    const nul = "\\u0000";
    it("rejects a NUL at the top level, nested, in an array and in a key", async () => {
      for (const raw of [
        `"a${nul}b"`,
        `{"a":"x${nul}"}`,
        `{"a":{"b":[1,{"c":"${nul}y"}]}}`,
        `["ok",["deep","a${nul}"]]`,
        `{"k${nul}":1}`,
        `{"a":{"${nul}":1}}`,
        `{"a":[{"b${nul}c":true}]}`,
      ])
        await expect(
          readJsonBody(post(raw, json), roomy),
          raw,
        ).rejects.toMatchObject({ failure: "invalid-json" });
    });
    it("rejects a raw NUL byte inside a string only through the JSON parser", async () => {
      // A literal control character in a string is invalid JSON already.
      await expect(
        readJsonBody(post('{"a":"x\0y"}', json), roomy),
      ).rejects.toMatchObject({ failure: "invalid-json" });
    });
    it("accepts an escaped backslash followed by the text u0000, other control characters and unicode", async () => {
      const value = {
        backslash: "\\u0000",
        escaped: "a\\\\u0000b",
        controls: "\u0001\u0008\t\n\u001f\u007f",
        unicode: "Zoë \u{1F3CA}   日本語",
        [`key\\u0000`]: ["\\u0000", 1, null, true],
      };
      await expect(
        readJsonBody(post(JSON.stringify(value), json), roomy),
      ).resolves.toEqual(value);
    });
    it("rejects a lone surrogate in a value, a key and a nested position, and accepts valid pairs", async () => {
      for (const raw of [
        '"a\\ud800b"',
        '{"a":"x\\udc00"}',
        '{"a":{"b":["ok",{"c":"\\ud83d"}]}}',
        '{"k\\udfff":1}',
        '["\\udc00\\ud800"]',
        '{"a":{"b\\ud800":true}}',
      ])
        await expect(
          readJsonBody(post(raw, json), roomy),
          raw,
        ).rejects.toMatchObject({ failure: "invalid-json" });
      // A well-formed pair, written as an escape or as the character itself.
      const emoji = {
        pair: "🏊 😀",
        "key 😀": ["😀", "x"],
      };
      await expect(
        readJsonBody(post('{"e":"\\ud83d\\ude00"}', json), roomy),
      ).resolves.toEqual({ e: "\u{1F600}" });
      await expect(
        readJsonBody(post(JSON.stringify(emoji), json), roomy),
      ).resolves.toEqual(emoji);
    });
    it("leaves the parsed value untouched, including a __proto__ key", async () => {
      const parsed = (await readJsonBody(
        post('{"__proto__":{"x":1},"a":[1,"b"]}', json),
        roomy,
      )) as Record<string, unknown>;
      expect(Object.getPrototypeOf(parsed)).toBe(Object.prototype);
      expect(Object.keys(parsed)).toEqual(["__proto__", "a"]);
      expect(
        Object.getOwnPropertyDescriptor(parsed, "__proto__")?.value,
      ).toEqual({ x: 1 });
    });
    it("scans deeply nested input without exhausting the stack", async () => {
      const depth = 20_000;
      // JSON.parse itself handles this depth; the scan must too, in both outcomes.
      const clean = `${"[".repeat(depth)}1${"]".repeat(depth)}`;
      await expect(
        readJsonBody(post(clean, json), { limit: 100_000, fail }).then(
          () => "parsed",
        ),
      ).resolves.toBe("parsed");
      const dirty = `${"[".repeat(depth)}"${nul}"${"]".repeat(depth)}`;
      await expect(
        readJsonBody(post(dirty, json), { limit: 100_000, fail }).then(
          () => "parsed",
          (error: TestError) => error.failure,
        ),
      ).resolves.toBe("invalid-json");
    });
  });
  it("rejects an absent body", async () => {
    await expect(
      readJsonBody(
        new Request("http://localhost/x", { headers: json }),
        options,
      ),
    ).rejects.toMatchObject({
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
    await expect(readJsonBody(post("{}", declared), options)).resolves.toEqual(
      {},
    );
  });
  it("accepts a body of exactly the limit and rejects one byte more", async () => {
    const exact = JSON.stringify({ k: "x".repeat(64 - 8) });
    expect(exact.length).toBe(64);
    await expect(
      readJsonBody(post(exact, json), options),
    ).resolves.toMatchObject({});
    await expect(
      readJsonBody(post(`${exact} `, json), options),
    ).rejects.toMatchObject({ failure: "too-large" });
  });
  it("cancels a stream that exceeds the limit without content-length", async () => {
    const chunk = encoder.encode("x".repeat(40));
    const { body, state } = stream([chunk, chunk, chunk]);
    await expect(readJsonBody(post(body, json), options)).rejects.toMatchObject(
      {
        failure: "too-large",
      },
    );
    expect(state.cancelled).toBe(true);
    // Stops pulling once the limit is crossed rather than draining all three chunks.
    expect(state.pulled).toBeLessThan(4);
  });
  it("assembles a document split across chunks, including a multi-byte character", async () => {
    const bytes = encoder.encode('{"name":"Zoë"}');
    const split = bytes.indexOf(0xc3) + 1; // between the two bytes of "ë"
    const { body } = stream([
      bytes.slice(0, 3),
      bytes.slice(3, split),
      bytes.slice(split),
    ]);
    await expect(readJsonBody(post(body, json), options)).resolves.toEqual({
      name: "Zoë",
    });
  });
  it("strips a leading byte-order mark by default and keeps it when asked", async () => {
    const withBom = new Uint8Array([
      0xef,
      0xbb,
      0xbf,
      ...encoder.encode('{"a":1}'),
    ]);
    await expect(readJsonBody(post(withBom, json), options)).resolves.toEqual({
      a: 1,
    });
    await expect(
      readJsonBody(post(withBom, json), { ...options, keepBom: true }),
    ).rejects.toMatchObject({ failure: "invalid-json" });
  });
  it("lets each caller shape its own error", async () => {
    class Custom extends Error {
      constructor(
        public status: number,
        message: string,
      ) {
        super(message);
      }
    }
    const custom = {
      limit: 4,
      fail: (failure: BodyFailure) =>
        failure === "too-large"
          ? new Custom(413, "Too big")
          : new Custom(400, "Nope"),
    };
    await expect(
      readJsonBody(post("[1,2,3]", json), custom),
    ).rejects.toMatchObject({
      status: 413,
      message: "Too big",
    });
  });
});

describe("readTextBody (raw string for signature verification)", () => {
  const options = { limit: 32, fail };
  it("returns the exact text, without requiring a content type", async () => {
    await expect(readTextBody(post('{"a": 1 }\n'), options)).resolves.toBe(
      '{"a": 1 }\n',
    );
  });
  it("preserves multi-byte characters split across chunks", async () => {
    const bytes = encoder.encode("héllo ✓");
    const { body } = stream([
      bytes.slice(0, 2),
      bytes.slice(2, 9),
      bytes.slice(9),
    ]);
    await expect(readTextBody(post(body), options)).resolves.toBe("héllo ✓");
  });
  it("reports a missing body", async () => {
    await expect(
      readTextBody(new Request("http://localhost/x"), options),
    ).rejects.toMatchObject({
      failure: "missing",
    });
  });
  it("rejects oversize input and cancels the stream", async () => {
    const { body, state } = stream([
      encoder.encode("x".repeat(20)),
      encoder.encode("x".repeat(20)),
    ]);
    await expect(readTextBody(post(body), options)).rejects.toMatchObject({
      failure: "too-large",
    });
    expect(state.cancelled).toBe(true);
  });
  it("accepts exactly the limit", async () => {
    await expect(
      readTextBody(post("x".repeat(32)), options),
    ).resolves.toHaveLength(32);
  });
});

describe("readBoundedBytes", () => {
  it("concatenates chunks in order", async () => {
    const { body } = stream([
      new Uint8Array([1, 2]),
      new Uint8Array([3]),
      new Uint8Array([4, 5]),
    ]);
    expect([
      ...(await readBoundedBytes(post(body), { limit: 10, fail })),
    ]).toEqual([1, 2, 3, 4, 5]);
  });
  it("treats a zero-length body as empty bytes", async () => {
    expect(
      (await readBoundedBytes(post(""), { limit: 10, fail })).byteLength,
    ).toBe(0);
  });
});
