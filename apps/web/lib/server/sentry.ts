// Server-side Sentry error reporting for the Cloudflare Worker.
//
// worker.ts initializes the SDK per request (`withSentry(sentryOptions, handler)`), and
// instrumentation.ts registers `sentryReporter` with the observability seam, so every catch-all
// 5xx path and every uncaught Next.js request error reaches Sentry. Without a SENTRY_DSN the SDK
// is disabled and the reporter does nothing.
//
// The privacy contract of observability.ts applies to everything sent: no error message, request
// URL, headers, body, cookies, user, breadcrumbs, local variables or source lines, because
// database and library messages can quote customer values. Three layers enforce it:
//   1. the SDK's own collection, tracing, logs and metrics are turned off below;
//   2. beforeSend rebuilds every error event from an allowlist (`scrubEvent`);
//   3. the transport's fetch (`guardedFetch`), which every envelope passes through, including the
//      SDK's internal error events that skip event processors and beforeSend: it sends only to
//      the DSN's origin, keeps only error events (scrubbed again) and client reports, and strips
//      the envelope header to its event id, send time and SDK name/version.
import * as Sentry from "@sentry/cloudflare";
import type {
  CloudflareOptions,
  ErrorEvent,
  Event,
  Exception,
  StackFrame,
} from "@sentry/cloudflare";
import {
  isSafeCode,
  isSafeLabel,
  registerErrorReporter,
  type ErrorReporter,
} from "./observability";

/** The Worker variables Sentry reads. SENTRY_DSN is a Worker secret. */
export type SentryEnv = {
  SENTRY_DSN?: string;
  SENTRY_ENVIRONMENT?: string;
  SENTRY_RELEASE?: string;
};

const TAG_RULES: Record<string, (value: unknown) => boolean> = {
  route: isSafeLabel,
  status: (value) => typeof value === "string" && /^[1-5][0-9]{2}$/.test(value),
  code: isSafeCode,
  causeName: isSafeLabel,
};
const CONTEXTS = ["runtime", "os", "cloud_resource"] as const;
const CONTEXT_VALUE = /^[A-Za-z0-9_.:\- ]{1,64}$/;
const LEVELS = new Set(["fatal", "error", "warning", "log", "info", "debug"]);
const HEX_ID = /^[0-9a-f]{32}$/;
const VERSION = /^[A-Za-z0-9_.+-]{1,64}$/;
const FRAME_TEXT_MAX = 200;

function text(value: unknown): string | undefined {
  const trimmed = typeof value === "string" ? value.trim() : "";
  return trimmed || undefined;
}

function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/** The origin events may be sent to: the DSN's own ingest host, never a tunnel. */
function dsnOrigin(dsn: string | undefined): string | undefined {
  if (!dsn) return undefined;
  try {
    return new URL(dsn).origin;
  } catch {
    return undefined;
  }
}

/**
 * Builds the SDK options from the Worker env. Pure: no globals, no I/O. Options the SDK would
 * otherwise take from env (SENTRY_RELEASE when blank, SENTRY_TRACES_SAMPLE_RATE, SENTRY_DEBUG,
 * SENTRY_TRACE_LIFECYCLE) are set explicitly so env cannot widen collection. SENTRY_TUNNEL cannot
 * be overridden here (the SDK reads it from env when `tunnel` is unset); guardedFetch refuses
 * any destination other than the DSN's origin instead.
 */
export function sentryOptions(env: SentryEnv | undefined): CloudflareOptions {
  const dsn = text(env?.SENTRY_DSN);
  const origin = dsnOrigin(dsn);
  return {
    enabled: dsn !== undefined,
    ...(dsn ? { dsn } : {}),
    environment: text(env?.SENTRY_ENVIRONMENT) ?? "unset",
    // Always present, even as undefined: the SDK only falls back to env.SENTRY_RELEASE (or build
    // metadata) when the key is missing, so a blank release stays unset.
    release: text(env?.SENTRY_RELEASE),
    // No tracing. tracesSampler is consulted before an incoming sampled `sentry-trace` header;
    // tracesSampleRate 0 keeps SENTRY_TRACES_SAMPLE_RATE in env from turning it on.
    tracesSampler: () => 0,
    tracesSampleRate: 0,
    // No span streaming: the only telemetry is error events.
    traceLifecycle: "static",
    debug: false,
    attachStacktrace: false,
    maxBreadcrumbs: 0,
    beforeBreadcrumb: () => null,
    beforeSend: (event) => scrubEvent(event),
    beforeSendTransaction: () => null,
    // Logs and metrics skip beforeSend and event processors (and logs carry the scope user).
    beforeSendLog: () => null,
    beforeSendMetric: () => null,
    dataCollection: {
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
    },
    // Replaces the SDK defaults: no request data, console or fetch breadcrumbs, or HTTP spans.
    defaultIntegrations: [
      Sentry.dedupeIntegration(),
      Sentry.linkedErrorsIntegration(),
    ],
    transportOptions: { fetch: guardedFetch(origin) },
  };
}

/**
 * The fetch the SDK's Cloudflare transport sends envelopes with. Refuses any destination but
 * the DSN's origin (a SENTRY_TUNNEL in env included), and sends only what `filterEnvelope`
 * keeps. `globalThis.fetch` is read per call, never captured at module load.
 */
function guardedFetch(origin: string | undefined): typeof fetch {
  return async (input, init) => {
    let target: string | undefined;
    try {
      target =
        typeof input === "string" || input instanceof URL
          ? new URL(input).origin
          : undefined;
    } catch {
      target = undefined;
    }
    if (!origin || target !== origin) {
      console.error('sentry_send_refused {"reason":"destination"}');
      return new Response(null, { status: 403 });
    }
    const body = filterEnvelope(init?.body);
    if (body === null) return new Response(null, { status: 200 });
    return globalThis.fetch(input, { ...init, body });
  };
}

/**
 * Re-checks a serialized envelope: keeps only `event` items (scrubbed again) and
 * `client_report` items, and reduces the header to event id, send time and SDK name/version
 * (dropping the dynamic sampling context `trace` and any `dsn`). Returns null when nothing may
 * be sent, including for binary bodies (attachments) and anything it cannot parse.
 */
export function filterEnvelope(body: unknown): string | null {
  if (typeof body !== "string") return null;
  const lines = body.split("\n");
  // A header line, then pairs of item header and JSON payload (payloads hold no raw newlines).
  if (lines.length < 3 || lines.length % 2 === 0) return null;
  try {
    const header: unknown = JSON.parse(lines[0]!);
    if (!isObject(header)) return null;
    const kept: string[] = [];
    for (let index = 1; index < lines.length; index += 2) {
      const itemHeader: unknown = JSON.parse(lines[index]!);
      const type = isObject(itemHeader) ? itemHeader.type : undefined;
      const payload: unknown = JSON.parse(lines[index + 1]!);
      if (!isObject(payload)) continue;
      if (type === "event") {
        if (payload.type !== undefined) continue;
        kept.push(
          JSON.stringify({ type }),
          JSON.stringify(scrubEvent(payload)),
        );
      } else if (type === "client_report") {
        kept.push(
          JSON.stringify({ type }),
          JSON.stringify(scrubClientReport(payload)),
        );
      }
    }
    if (!kept.length) return null;
    const sdk = scrubSdk(header.sdk);
    const safeHeader = {
      ...(typeof header.event_id === "string" && HEX_ID.test(header.event_id)
        ? { event_id: header.event_id }
        : {}),
      ...(typeof header.sent_at === "string" &&
      !Number.isNaN(Date.parse(header.sent_at))
        ? { sent_at: header.sent_at }
        : {}),
      ...(sdk ? { sdk } : {}),
    };
    return [JSON.stringify(safeHeader), ...kept].join("\n");
  } catch {
    return null;
  }
}

/** Client reports count dropped events by reason and category; nothing else is kept. */
function scrubClientReport(report: Record<string, unknown>) {
  const discarded = Array.isArray(report.discarded_events)
    ? report.discarded_events
    : [];
  return {
    ...(typeof report.timestamp === "number"
      ? { timestamp: report.timestamp }
      : {}),
    discarded_events: discarded
      .filter(
        (
          entry,
        ): entry is { reason: string; category: string; quantity: number } =>
          isObject(entry) &&
          isSafeLabel(entry.reason) &&
          isSafeLabel(entry.category) &&
          typeof entry.quantity === "number",
      )
      .map(({ reason, category, quantity }) => ({
        reason,
        category,
        quantity,
      })),
  };
}

function scrubSdk(sdk: unknown): Event["sdk"] {
  if (
    !isObject(sdk) ||
    !isSafeLabel(sdk.name) ||
    typeof sdk.version !== "string"
  )
    return undefined;
  if (!VERSION.test(sdk.version)) return undefined;
  return { name: sdk.name, version: sdk.version };
}

/** Removes a query string or fragment and caps the length of a frame's location text. */
function frameText(value: unknown): string | undefined {
  if (typeof value !== "string") return undefined;
  const cleaned = value.replace(/[?#][\s\S]*$/, "").slice(0, FRAME_TEXT_MAX);
  return cleaned || undefined;
}

function scrubFrame(frame: unknown): StackFrame {
  if (!isObject(frame)) return {};
  // Drops vars, pre_context, context_line, post_context and module metadata.
  const filename = frameText(frame.filename);
  const absPath = frameText(frame.abs_path);
  const fn = frameText(frame.function);
  const module = frameText(frame.module);
  return {
    ...(filename ? { filename } : {}),
    ...(absPath ? { abs_path: absPath } : {}),
    ...(fn ? { function: fn } : {}),
    ...(module ? { module } : {}),
    ...(typeof frame.lineno === "number" ? { lineno: frame.lineno } : {}),
    ...(typeof frame.colno === "number" ? { colno: frame.colno } : {}),
    ...(typeof frame.in_app === "boolean" ? { in_app: frame.in_app } : {}),
  };
}

function scrubMechanism(mechanism: unknown): Exception["mechanism"] {
  if (!isObject(mechanism)) return undefined;
  return {
    type: isSafeLabel(mechanism.type) ? mechanism.type : "generic",
    ...(typeof mechanism.handled === "boolean"
      ? { handled: mechanism.handled }
      : {}),
    ...(typeof mechanism.synthetic === "boolean"
      ? { synthetic: mechanism.synthetic }
      : {}),
    ...(isSafeLabel(mechanism.source) ? { source: mechanism.source } : {}),
    ...(typeof mechanism.is_exception_group === "boolean"
      ? { is_exception_group: mechanism.is_exception_group }
      : {}),
    ...(typeof mechanism.exception_id === "number"
      ? { exception_id: mechanism.exception_id }
      : {}),
    ...(typeof mechanism.parent_id === "number"
      ? { parent_id: mechanism.parent_id }
      : {}),
  };
}

function scrubTags(tags: unknown): Record<string, string> {
  const safe: Record<string, string> = {};
  if (!isObject(tags)) return safe;
  for (const [key, rule] of Object.entries(TAG_RULES)) {
    const value = tags[key];
    if (rule(value)) safe[key] = value as string;
  }
  return safe;
}

/** The only exception text that leaves the Worker, built from validated labels. */
function summary(type: string, tags: Record<string, string>): string {
  if (!tags.route) return `${type} (message redacted)`;
  const detail = [tags.status, tags.code].filter(Boolean).join(" ");
  return `${type} at ${tags.route}${detail ? ` (${detail})` : ""}`;
}

function scrubContexts(contexts: unknown): Event["contexts"] {
  if (!isObject(contexts)) return undefined;
  const safe: NonNullable<Event["contexts"]> = {};
  for (const name of CONTEXTS) {
    const context = contexts[name];
    if (!isObject(context)) continue;
    const kept = Object.fromEntries(
      Object.entries(context).filter(
        ([key, value]) =>
          isSafeLabel(key) &&
          typeof value === "string" &&
          CONTEXT_VALUE.test(value),
      ),
    );
    if (Object.keys(kept).length) safe[name] = kept;
  }
  return Object.keys(safe).length ? safe : undefined;
}

/**
 * Rebuilds an error event from an allowlist. Kept: event id, timestamp, level, platform,
 * environment, release, dist, SDK name and version, the validated route, status,
 * code and causeName tags, runtime/os/cloud_resource contexts, and per exception its validated
 * type, a redacted summary, a reduced mechanism and stack frame locations. Everything else is
 * dropped: message text, request, user, breadcrumbs, extra, server_name, transaction (it can
 * hold a URL path), fingerprint, modules, threads, other contexts and tags, and the SDK
 * processing metadata (dynamic sampling context). Accepts parsed JSON from the wire too.
 */
export function scrubEvent(event: ErrorEvent): ErrorEvent;
export function scrubEvent(event: Event | Record<string, unknown>): Event;
export function scrubEvent(input: Event | Record<string, unknown>): Event {
  const event = input as Record<string, unknown>;
  const tags = scrubTags(event.tags);
  const contexts = scrubContexts(event.contexts);
  const exception = isObject(event.exception) ? event.exception : {};
  const rawValues = Array.isArray(exception.values) ? exception.values : [];
  const values = rawValues.filter(isObject).map((raw): Exception => {
    const type = isSafeLabel(raw.type) ? raw.type : "Error";
    const mechanism = scrubMechanism(raw.mechanism);
    const stacktrace = isObject(raw.stacktrace) ? raw.stacktrace : {};
    const frames = Array.isArray(stacktrace.frames)
      ? stacktrace.frames
      : undefined;
    return {
      type,
      value: summary(type, tags),
      ...(mechanism ? { mechanism } : {}),
      ...(frames ? { stacktrace: { frames: frames.map(scrubFrame) } } : {}),
    };
  });
  const sdk = scrubSdk(event.sdk);
  const level =
    typeof event.level === "string" && LEVELS.has(event.level)
      ? event.level
      : undefined;
  return {
    type: undefined,
    ...(typeof event.event_id === "string" && HEX_ID.test(event.event_id)
      ? { event_id: event.event_id }
      : {}),
    ...(typeof event.timestamp === "number"
      ? { timestamp: event.timestamp }
      : {}),
    ...(level ? { level: level as Event["level"] } : {}),
    ...(isSafeLabel(event.platform) ? { platform: event.platform } : {}),
    ...(typeof event.environment === "string"
      ? { environment: event.environment.slice(0, 64) }
      : {}),
    ...(typeof event.release === "string"
      ? { release: event.release.slice(0, 200) }
      : {}),
    ...(typeof event.dist === "string"
      ? { dist: event.dist.slice(0, 64) }
      : {}),
    ...(sdk ? { sdk } : {}),
    ...(Object.keys(tags).length ? { tags } : {}),
    ...(contexts ? { contexts } : {}),
    ...(values.length ? { exception: { values } } : {}),
    ...(event.message !== undefined || event.logentry !== undefined
      ? { message: "(message redacted)" }
      : {}),
  };
}

/**
 * Sends the original error (for its class, stack and linked causes) with the sanitized report
 * as tags. beforeSend replaces every exception value with a summary of those tags. A no-op when
 * no enabled client is active (no DSN, or outside the Worker).
 */
export const sentryReporter: ErrorReporter = ({ report, error }) => {
  if (!Sentry.isEnabled()) return;
  const tags: Record<string, string> = { route: report.route };
  if (report.status !== null) tags.status = String(report.status);
  if (report.code) tags.code = report.code;
  if (report.causeName) tags.causeName = report.causeName;
  Sentry.captureException(error, { tags });
};

/** Called once from instrumentation.ts `register()`, inside the Next.js server bundle. */
export function registerSentryReporter() {
  registerErrorReporter(sentryReporter);
}
