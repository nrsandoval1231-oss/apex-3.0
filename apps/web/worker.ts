// Worker entry (wrangler.jsonc `main`): the OpenNext-generated Worker wrapped with Sentry.
// `pnpm build:worker` must run first; it writes .open-next/worker.js. Sentry is initialized per
// request from the Worker env and stays disabled without a SENTRY_DSN secret (see
// lib/server/sentry.ts for the options and the scrubbing of every event).
import * as Sentry from "@sentry/cloudflare";
import handler from "./.open-next/worker.js";
import { sentryOptions, type SentryEnv } from "./lib/server/sentry";

// The generated Worker exports these Durable Object classes; keep exporting them so bindings
// that name them keep working exactly as with the default `.open-next/worker.js` entry.
export {
  BucketCachePurge,
  DOQueueHandler,
  DOShardedTagCache,
} from "./.open-next/worker.js";

export default Sentry.withSentry(
  (env: SentryEnv) => sentryOptions(env),
  handler,
);
