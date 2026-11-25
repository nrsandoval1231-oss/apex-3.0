import { describe, expect, it } from "vitest";
import { readJsonBody, unexpectedResponseMessage } from "./read-json";

const html = "<!doctype html><title>502 Bad Gateway</title>";

describe("readJsonBody", () => {
  it("parses JSON bodies of any shape", async () => {
    expect(await readJsonBody(Response.json({ ok: 1 }))).toEqual({ ok: 1 });
    expect(await readJsonBody(Response.json([1, 2]))).toEqual([1, 2]);
    expect(
      await readJsonBody(Response.json({ error: "Denied" }, { status: 403 })),
    ).toEqual({ error: "Denied" });
  });

  it("turns an HTML error page into an empty body so fallbacks apply", async () => {
    const body = await readJsonBody(new Response(html, { status: 502 }));
    expect(body).toEqual({});
    expect(body.error ?? "Workspace unavailable.").toBe(
      "Workspace unavailable.",
    );
  });

  it("rejects a successful response that is not JSON with a readable message", async () => {
    await expect(
      readJsonBody(new Response(html, { status: 200 })),
    ).rejects.toThrow(unexpectedResponseMessage);
  });

  it("treats an empty body as an empty object", async () => {
    expect(await readJsonBody(new Response(null, { status: 204 }))).toEqual({});
    expect(await readJsonBody(new Response("", { status: 500 }))).toEqual({});
  });
});
