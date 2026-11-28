import * as Sentry from "@sentry/cloudflare";
import type { ErrorEvent, Event } from "@sentry/cloudflare";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { registerErrorReporter, reportServerError } from "./observability";
import {
  filterEnvelope,
  registerSentryReporter,
  scrubEvent,
  sentryOptions,
  sentryReporter,
  type SentryEnv,
} from "./sentry";

const DSN = "https://public@example.invalid/1";
const EVENT_ID = "0123456789abcdef0123456789abcdef";

describe("sentryOptions", () => {
  it("is disabled, with no DSN, when SENTRY_DSN is missing or blank", () => {
    for (const env of [
      undefined,
      {},
      { SENTRY_DSN: "" },
      { SENTRY_DSN: "   " },
    ]) {
      const options = sentryOptions(env);
      expect(options.enabled).toBe(false);
      expect(options).not.toHaveProperty("dsn");
      expect(options.environment).toBe("unset");
    }
  });

  it("is enabled with a DSN and sets environment and release explicitly", () => {
    const options = sentryOptions({
      SENTRY_DSN: ` ${DSN} `,
      SENTRY_ENVIRONMENT: "staging",
      SENTRY_RELEASE: "apex@abc123",
    });
    expect(options).toMatchObject({
      enabled: true,
      dsn: DSN,
      environment: "staging",
      release: "apex@abc123",
    });
  });

  it("keeps a blank release unset, even after the SDK's env fallback", () => {
    const env = { SENTRY_DSN: DSN, SENTRY_RELEASE: "   " };
    const options = sentryOptions(env);
    expect(options).toHaveProperty("release", undefined);
    expect(
      Sentry._INTERNAL_getFinalOptions(options, env).release,
    ).toBeUndefined();
  });

  it("pins tracing, logs, metrics and breadcrumbs off against env", () => {
    const env = {
      SENTRY_DSN: DSN,
      SENTRY_TRACES_SAMPLE_RATE: "1",
      SENTRY_DEBUG: "true",
      SENTRY_TRACE_LIFECYCLE: "stream",
    };
    const options = Sentry._INTERNAL_getFinalOptions(sentryOptions(env), env);
    expect(options.tracesSampleRate).toBe(0);
    expect(
      options.tracesSampler?.({ name: "GET /", parentSampled: true } as never),
    ).toBe(0);
    expect(options.traceLifecycle).toBe("static");
    expect(options.debug).toBe(false);
    expect(options.maxBreadcrumbs).toBe(0);
    expect(
      options.beforeBreadcrumb?.({ message: "jane@example.com" }),
    ).toBeNull();
    expect(
      options.beforeSendTransaction?.({ type: "transaction" }, {}),
    ).toBeNull();
    expect(
      options.beforeSendLog?.({ level: "info", message: "jane@example.com" }),
    ).toBeNull();
    expect(
      options.beforeSendMetric?.({
        name: "m",
        type: "counter",
        value: 1,
      } as never),
    ).toBeNull();
  });

  it("turns all default data collection off and keeps only two integrations", () => {
    const options = sentryOptions({ SENTRY_DSN: DSN });
    expect(options.dataCollection).toEqual({
      userInfo: false,
      cookies: false,
      httpHeaders: false,
      httpBodies: [],
      urlQueryParams: false,
      graphQL: { document: false, variables: false },
      genAI: { inputs: false, outputs: false },
      mcp: { inputs: false, outputs: false },
      databaseQueryData: false,
      queues: false,
      stackFrameVariables: false,
      frameContextLines: 0,
    });
    const integrations = options.defaultIntegrations;
    expect(
      integrations && integrations.map((integration) => integration.name),
    ).toEqual(["Dedupe", "LinkedErrors"]);
  });
});

describe("beforeSend scrubber", () => {
  it("rebuilds an event from the allowlist, dropping request, user and message data", () => {
    const hostile = {
      type: undefined,
      event_id: EVENT_ID,
      timestamp: 1_800_000_000,
      level: "error",
      platform: "javascript",
      environment: "staging",
      release: "apex@abc123",
      server_name: "jane-laptop",
      transaction:
        "POST /api/opportunities/0b7c1e2a-1111-4111-8111-111111111111",
      message: "Failed for jane@example.com",
      logentry: { message: "Failed for %s", params: ["jane@example.com"] },
      request: {
        url: "https://apex.example/api/opportunities/0b7c?token=sk_live_abc",
        method: "POST",
        data: '{"email":"jane@example.com"}',
        headers: {
          authorization: "Bearer topsecret",
          cookie: "session=s3cr3t",
        },
        cookies: { session: "s3cr3t" },
        query_string: "token=sk_live_abc",
      },
      user: { id: "u-1", email: "jane@example.com", ip_address: "203.0.113.7" },
      breadcrumbs: [
        { message: "select * from customers where email='jane@example.com'" },
      ],
      extra: { body: "jane@example.com" },
      fingerprint: ["jane@example.com"],
      modules: { pg: "8.0.0" },
      sdk: {
        name: "sentry.javascript.cloudflare",
        version: "11.20.0",
        integrations: ["Dedupe", "bad name jane@example.com"],
        settings: { note: "jane@example.com" },
      },
      tags: {
        route: "crm",
        status: "500",
        code: "23505",
        causeName: "bad name with spaces",
        email: "jane@example.com",
      },
      contexts: {
        runtime: { name: "cloudflare" },
        culture: { locale: "en-US", timezone: "America/Chicago" },
        customer: { email: "jane@example.com" },
        trace: { trace_id: "a".repeat(32), span_id: "b".repeat(16) },
      },
      sdkProcessingMetadata: {
        normalizedRequest: {
          url: "https://apex.example/api/x?token=sk_live_abc",
        },
        dynamicSamplingContext: { transaction: "POST /api/opportunities/0b7c" },
      },
      exception: {
        values: [
          {
            type: "Bearer abc injected",
            value:
              'duplicate key value violates unique constraint "x": Key (email)=(jane@example.com)',
            module: "secret",
            mechanism: {
              type: "generic",
              handled: true,
              data: { email: "jane@example.com" },
              exception_id: 0,
            },
            stacktrace: {
              frames: [
                {
                  filename: "file:///bundle/index.js?token=sk_live_abc",
                  abs_path: "file:///bundle/index.js#jane@example.com",
                  module: "index.js?email=jane@example.com",
                  function: `handle${"x".repeat(300)}`,
                  lineno: 10,
                  colno: 5,
                  in_app: true,
                  vars: { email: "jane@example.com" },
                  pre_context: ["const email = 'jane@example.com';"],
                  context_line: "throw new Error(email);",
                  post_context: ["}"],
                  module_metadata: { email: "jane@example.com" },
                },
              ],
            },
          },
        ],
      },
    } as unknown as ErrorEvent;

    const beforeSend = sentryOptions({ SENTRY_DSN: DSN }).beforeSend;
    const scrubbed = beforeSend?.(hostile, {
      originalException: new Error("jane@example.com"),
    });
    expect(scrubbed).toEqual({
      type: undefined,
      event_id: EVENT_ID,
      timestamp: 1_800_000_000,
      level: "error",
      platform: "javascript",
      environment: "staging",
      release: "apex@abc123",
      sdk: { name: "sentry.javascript.cloudflare", version: "11.20.0" },
      tags: { route: "crm", status: "500", code: "23505" },
      contexts: { runtime: { name: "cloudflare" } },
      message: "(message redacted)",
      exception: {
        values: [
          {
            type: "Error",
            value: "Error at crm (500 23505)",
            mechanism: { type: "generic", handled: true, exception_id: 0 },
            stacktrace: {
              frames: [
                {
                  filename: "file:///bundle/index.js",
                  abs_path: "file:///bundle/index.js",
                  module: "index.js",
                  function: `handle${"x".repeat(194)}`,
                  lineno: 10,
                  colno: 5,
                  in_app: true,
                },
              ],
            },
          },
        ],
      },
    });
    const serialized = JSON.stringify(scrubbed);
    for (const leak of [
      "jane",
      "sk_live",
      "Bearer",
      "s3cr3t",
      "203.0.113",
      "opportunities",
      "duplicate key",
    ])
      expect(serialized).not.toContain(leak);
    // Idempotent: the transport scrubs an already scrubbed event again.
    expect(scrubEvent(scrubbed as Event)).toEqual(scrubbed);
  });

  it("redacts an exception value without a validated route", () => {
    const event: Event = {
      exception: {
        values: [{ type: "TypeError", value: "Cannot read jane@example.com" }],
      },
    };
    expect(scrubEvent(event).exception?.values).toEqual([
      { type: "TypeError", value: "TypeError (message redacted)" },
    ]);
  });
});

describe("transport envelope filter", () => {
  const line = (value: unknown) => JSON.stringify(value);

  it("keeps scrubbed events and client reports, drops other items and the trace header", () => {
    const body = [
      line({
        event_id: EVENT_ID,
        sent_at: "2026-11-28T00:00:00.000Z",
        sdk: { name: "sentry.javascript.cloudflare", version: "11.20.0" },
        dsn: DSN,
        trace: {
          trace_id: "a".repeat(32),
          transaction: "POST /api/opportunities/0b7c",
        },
      }),
      line({ type: "event" }),
      line({
        event_id: EVENT_ID,
        message: "jane@example.com",
        user: { email: "jane@example.com" },
      }),
      line({ type: "transaction" }),
      line({ type: "transaction", transaction: "GET /api/opportunities/0b7c" }),
      line({ type: "log", item_count: 1 }),
      line({ items: [{ body: "jane@example.com" }] }),
      line({ type: "client_report" }),
      line({
        timestamp: 1,
        discarded_events: [
          {
            reason: "before_send",
            category: "error",
            quantity: 2,
            note: "jane@example.com",
          },
        ],
      }),
    ].join("\n");
    const filtered = filterEnvelope(body);
    expect(filtered?.split("\n").map((part) => JSON.parse(part))).toEqual([
      {
        event_id: EVENT_ID,
        sent_at: "2026-11-28T00:00:00.000Z",
        sdk: { name: "sentry.javascript.cloudflare", version: "11.20.0" },
      },
      { type: "event" },
      { event_id: EVENT_ID, message: "(message redacted)" },
      { type: "client_report" },
      {
        timestamp: 1,
        discarded_events: [
          { reason: "before_send", category: "error", quantity: 2 },
        ],
      },
    ]);
  });

  it("sends nothing for binary, malformed or empty envelopes", () => {
    expect(filterEnvelope(new Uint8Array([1, 2, 3]))).toBeNull();
    expect(filterEnvelope("not json\n{}\n{}")).toBeNull();
    expect(
      filterEnvelope(`${line({})}\n${line({ type: "event" })}`),
    ).toBeNull();
    expect(
      filterEnvelope(
        `${line({})}\n${line({ type: "span" })}\n${line({ name: "x" })}`,
      ),
    ).toBeNull();
  });
});

// End to end through the real SDK and its Cloudflare transport: the Worker wrapper
// (`withSentry`, as worker.ts uses it), the registered reporter, beforeSend, and the guarded
// transport fetch, with the global fetch replaced by a recorder (nothing leaves the process).
describe("Sentry in the Worker request path (offline)", () => {
  let sent: { url: string; body: string }[];
  let built: string[][];
  let clients: ReturnType<typeof Sentry.getClient>[];

  beforeEach(() => {
    sent = [];
    built = [];
    clients = [];
    registerSentryReporter();
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: string | URL, init?: RequestInit) => {
        sent.push({ url: String(input), body: String(init?.body) });
        return new Response("{}", { status: 200 });
      }),
    );
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    vi.spyOn(console, "log").mockImplementation(() => undefined);
  });

  afterEach(async () => {
    registerErrorReporter(undefined);
    // The SDK caches one client per isolate; close it so the next test initializes its own.
    for (const client of clients) await client?.close();
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  function worker(fetch: (request: Request) => Promise<Response>) {
    const handler = {
      fetch: async (request: Request) => {
        const client = Sentry.getClient();
        if (!clients.includes(client)) {
          clients.push(client);
          // Records the item types the SDK builds, before the transport filter.
          client?.on("beforeEnvelope", (envelope) => {
            built.push(
              envelope[1].map(([itemHeader]) => String(itemHeader.type)),
            );
          });
        }
        return fetch(request);
      },
    };
    return Sentry.withSentry((env: SentryEnv) => sentryOptions(env), handler);
  }

  async function call(
    wrapped: ReturnType<typeof worker>,
    env: SentryEnv & Record<string, string>,
    extraHeaders: Record<string, string> = {},
  ): Promise<Response | unknown> {
    const pending: Promise<unknown>[] = [];
    const ctx = {
      waitUntil: (promise: Promise<unknown>) => void pending.push(promise),
      passThroughOnException: () => undefined,
      props: {},
    };
    const request = new Request(
      "https://apex.example/api/opportunities/0b7c1e2a-1111-4111-8111-111111111111?token=sk_live_abc",
      {
        method: "POST",
        headers: {
          authorization: "Bearer topsecret",
          cookie: "better-auth.session_token=s3cr3t",
          "cf-connecting-ip": "203.0.113.7",
          "content-type": "application/json",
          ...extraHeaders,
        },
        body: JSON.stringify({ email: "jane@example.com", phone: "555-0100" }),
      },
    );
    let result: Response | unknown;
    try {
      result = await (
        wrapped.fetch as (
          r: Request,
          e: SentryEnv,
          c: typeof ctx,
        ) => Promise<Response>
      )(request, env, ctx);
    } catch (error) {
      result = error;
    }
    // Read the body as the runtime would: the SDK ends the request (and flushes) only once a
    // body it treats as streamed has been sent.
    if (result instanceof Response) await result.clone().text();
    while (pending.length) await Promise.allSettled(pending.splice(0));
    return result;
  }

  function parse(envelope: string) {
    const [header, ...rest] = envelope.split("\n");
    const items: { type: string; payload: Event }[] = [];
    for (let index = 0; index < rest.length; index += 2)
      items.push({
        type: (JSON.parse(rest[index]!) as { type: string }).type,
        payload: JSON.parse(rest[index + 1]!) as Event,
      });
    return { header: JSON.parse(header!) as Record<string, unknown>, items };
  }

  function onlyEvent() {
    expect(sent).toHaveLength(1);
    expect(sent[0]!.url.startsWith("https://example.invalid/")).toBe(true);
    const { header, items } = parse(sent[0]!.body);
    expect(header).not.toHaveProperty("trace");
    expect(items.map(({ type }) => type)).toEqual(["event"]);
    return items[0]!.payload;
  }

  const LEAKS = [
    "jane@example.com",
    "duplicate key",
    "555-0100",
    "sk_live_abc",
    "topsecret",
    "s3cr3t",
    "203.0.113.7",
    "/api/opportunities",
    "0b7c1e2a",
  ];
  const expectNoLeaks = (extra: string[] = []) => {
    for (const { body } of sent)
      for (const leak of [...LEAKS, ...extra]) expect(body).not.toContain(leak);
  };

  it("sends a reported 5xx with sanitized tags and nothing from the error, request or scope", async () => {
    const wrapped = worker(async () => {
      // Data a library might attach to the scope; none of it may leave the Worker.
      Sentry.setUser({ id: "u-1", email: "jane@example.com" });
      Sentry.setExtra("body", "jane@example.com");
      Sentry.setContext("customer", { email: "jane@example.com" });
      Sentry.setTag("email", "jane@example.com");
      Sentry.addBreadcrumb({ message: "jane@example.com" });
      console.log("lookup for jane@example.com");
      const error = Object.assign(
        new Error(
          "duplicate key value violates unique constraint: email=jane@example.com",
        ),
        { code: "23505" },
      );
      reportServerError(error, { route: "crm", status: 500 });
      return new Response('{"error":"unavailable"}', { status: 500 });
    });
    const response = await call(wrapped, {
      SENTRY_DSN: DSN,
      SENTRY_ENVIRONMENT: "test",
    });
    expect(response).toBeInstanceOf(Response);
    expect((response as Response).status).toBe(500);

    expectNoLeaks();
    const event = onlyEvent();
    expect(event.tags).toEqual({ route: "crm", status: "500", code: "23505" });
    expect(event.environment).toBe("test");
    expect(event.sdk).toEqual({
      name: "sentry.javascript.cloudflare",
      version: "11.20.0",
    });
    expect(
      event.exception?.values?.map(({ type, value }) => ({ type, value })),
    ).toEqual([{ type: "Error", value: "Error at crm (500 23505)" }]);
    for (const field of [
      "request",
      "user",
      "breadcrumbs",
      "extra",
      "transaction",
      "server_name",
      "message",
    ])
      expect(event).not.toHaveProperty(field);
    expect(
      Object.keys(event.contexts ?? {}).every((name) =>
        ["runtime", "os", "cloud_resource"].includes(name),
      ),
    ).toBe(true);
    const frames = event.exception?.values?.[0]?.stacktrace?.frames ?? [];
    expect(frames.length).toBeGreaterThan(0);
    for (const frame of frames) {
      for (const field of [
        "vars",
        "pre_context",
        "context_line",
        "post_context",
      ])
        expect(frame).not.toHaveProperty(field);
    }
  });

  it("scrubs a linked cause that quotes a customer value", async () => {
    const wrapped = worker(async () => {
      const cause = Object.assign(
        new Error(
          "duplicate key value violates unique constraint: email=jane@example.com",
        ),
        { code: "23505" },
      );
      reportServerError(
        new Error("Failed query: insert into leads", { cause }),
        {
          route: "inquiries",
          status: 503,
        },
      );
      return new Response(null, { status: 503 });
    });
    await call(wrapped, { SENTRY_DSN: DSN });
    expectNoLeaks(["Failed query"]);
    const event = onlyEvent();
    expect(
      event.exception?.values?.map(({ type, value }) => ({ type, value })),
    ).toEqual([
      { type: "Error", value: "Error at inquiries (503 23505)" },
      { type: "Error", value: "Error at inquiries (503 23505)" },
    ]);
  });

  it("scrubs a thrown non-Error object, reported or uncaught", async () => {
    const reported = worker(async () => {
      reportServerError(
        { email: "jane@example.com" },
        { route: "crm", status: 500 },
      );
      return new Response(null, { status: 500 });
    });
    await call(reported, { SENTRY_DSN: DSN });
    const event = onlyEvent();
    expect(event.tags).toEqual({ route: "crm", status: "500" });
    expect(event).not.toHaveProperty("extra");
    expectNoLeaks(["__serialized__"]);

    for (const client of clients.splice(0)) await client?.close();
    sent = [];
    const uncaught = worker(async () => {
      throw { email: "jane@example.com" };
    });
    await call(uncaught, { SENTRY_DSN: DSN });
    expect(onlyEvent()).not.toHaveProperty("extra");
    expectNoLeaks(["__serialized__"]);
  });

  it("scrubs an uncaught error that the SDK's own request wrapper captures", async () => {
    const wrapped = worker(async () => {
      throw new Error(
        "password authentication failed for user jane@example.com",
      );
    });
    const result = await call(wrapped, { SENTRY_DSN: DSN });
    expect(result).toBeInstanceOf(Error);
    expectNoLeaks(["password authentication"]);
    const event = onlyEvent();
    expect(event.environment).toBe("unset");
    expect(
      event.exception?.values?.map(({ type, value }) => ({ type, value })),
    ).toEqual([{ type: "Error", value: "Error (message redacted)" }]);
    expect(event).not.toHaveProperty("request");
    expect(event).not.toHaveProperty("transaction");
  });

  it("scrubs the SDK's internal error event, which skips event processors and beforeSend", async () => {
    let thrown = false;
    const wrapped = worker(async () => {
      Sentry.setUser({ id: "u-1", email: "jane@example.com" });
      Sentry.setExtra("body", "jane@example.com");
      Sentry.getClient()?.on("beforeSendEvent", () => {
        if (thrown) return;
        thrown = true;
        throw new Error("hook failed for jane@example.com");
      });
      reportServerError(new Error("jane@example.com"), {
        route: "crm",
        status: 500,
      });
      return new Response(null, { status: 500 });
    });
    await call(wrapped, { SENTRY_DSN: DSN, SENTRY_NAME: "jane-laptop" });
    expect(thrown).toBe(true);
    expectNoLeaks(["hook failed", "jane-laptop"]);
    const event = onlyEvent();
    expect(event.exception?.values?.[0]?.mechanism?.type).toBe("internal");
    for (const field of ["user", "extra", "server_name"])
      expect(event).not.toHaveProperty(field);
  });

  it("does not trace an incoming sampled trace and sends no trace header", async () => {
    let recording: boolean | undefined;
    const wrapped = worker(async () => {
      recording = Sentry.getActiveSpan()?.isRecording();
      reportServerError(new Error("jane@example.com"), {
        route: "crm",
        status: 500,
      });
      return new Response(null, { status: 500 });
    });
    await call(
      wrapped,
      { SENTRY_DSN: DSN },
      {
        "sentry-trace": `${"a".repeat(32)}-${"b".repeat(16)}-1`,
        baggage:
          "sentry-trace_id=" +
          "a".repeat(32) +
          ",sentry-sampled=true,sentry-sample_rate=1,sentry-public_key=public,sentry-transaction=POST%20%2Fapi%2Fopportunities",
      },
    );
    expect(recording).not.toBe(true);
    expect(built.flat()).not.toContain("transaction");
    expect(built.flat()).not.toContain("span");
    expectNoLeaks();
    onlyEvent();
  });

  it("refuses a SENTRY_TUNNEL that is not the DSN's origin", async () => {
    const wrapped = worker(async () => {
      reportServerError(new Error("jane@example.com"), {
        route: "crm",
        status: 500,
      });
      return new Response(null, { status: 500 });
    });
    await call(wrapped, {
      SENTRY_DSN: DSN,
      SENTRY_TUNNEL: "https://tunnel.example/collect",
    });
    expect(built.flat()).toContain("event");
    expect(sent).toEqual([]);
  });

  it("sends nothing and captures nothing without a DSN", async () => {
    let enabled: boolean | undefined;
    let afterReport: string | undefined;
    let afterDirectCapture: string | undefined;
    const wrapped = worker(async () => {
      enabled = Sentry.isEnabled();
      reportServerError(new Error("jane@example.com"), {
        route: "crm",
        status: 500,
      });
      await Promise.resolve();
      afterReport = Sentry.lastEventId();
      // Proves the probe works: a direct capture on the same disabled client sets lastEventId.
      Sentry.captureException(new Error("probe"));
      await new Promise((resolve) => setTimeout(resolve, 0));
      afterDirectCapture = Sentry.lastEventId();
      return new Response(null, { status: 500 });
    });
    await call(wrapped, {});
    expect(enabled).toBe(false);
    expect(afterReport).toBeUndefined();
    expect(afterDirectCapture).toMatch(/^[0-9a-f]{32}$/);
    expect(sent).toEqual([]);
  });

  it("is a no-op outside an initialized Worker request", () => {
    expect(Sentry.isEnabled()).toBe(false);
    expect(Sentry.getClient()).toBeUndefined();
    expect(() =>
      sentryReporter({
        report: { route: "crm", status: 500, name: "Error", code: null },
        error: new Error("jane@example.com"),
      }),
    ).not.toThrow();
    expect(sent).toEqual([]);
  });
});
