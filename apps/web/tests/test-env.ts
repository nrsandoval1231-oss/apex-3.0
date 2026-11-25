import { tmpdir } from "node:os";
import { join } from "node:path";

// Local test configuration only. These are Cloudflare's published Turnstile test
// keys, which always pass and issue no real challenge. They are applied only to the
// Playwright web servers started below, never as application defaults.
export const turnstileTest = {
  siteKey: "1x00000000000000000000AA",
  secretKey: "1x0000000000000000000000000000000AA",
  token: "XXXX.DUMMY.TOKEN.XXXX",
};
export const webServerTestEnv = {
  // Local filesystem stand-in for the private R2 bucket; outside the repository by design.
  // Disposable and content-addressed: files are keyed by tenant and SHA-256, so stale or
  // shared contents can never be mistaken for another artifact and may be deleted at any time.
  APEX_ARTIFACT_STORAGE_DIR:
    process.env.APEX_ARTIFACT_STORAGE_DIR ??
    join(tmpdir(), "apex-playwright-artifacts"),
  // Playwright signs in repeatedly from one address with no Cloudflare client-address header.
  // The database-backed limiter stays on; only its ceilings rise. Auth refuses this flag
  // unless BETTER_AUTH_URL is plain-http loopback, so it cannot reach a real deployment.
  APEX_AUTH_RATE_LIMIT_RELAXED_FOR_TESTS: "1",
  NEXT_PUBLIC_TURNSTILE_SITE_KEY: turnstileTest.siteKey,
  TURNSTILE_SECRET_KEY: turnstileTest.secretKey,
  // Disposable value for the local test server; an explicit environment value wins.
  PROPOSAL_SHARE_SECRET:
    process.env.PROPOSAL_SHARE_SECRET ??
    "playwright-local-proposal-share-secret-0123456789",
};

// scripts/ci.sh builds the app once, then sets APEX_E2E_PREBUILT=1 so each suite only
// starts that build. Run on its own, a suite builds first (with the test site key above).
export function webServerCommand(port: number): string {
  const start = `corepack pnpm exec next start --hostname 127.0.0.1 --port ${port}`;
  return process.env.APEX_E2E_PREBUILT === "1"
    ? start
    : `corepack pnpm exec next build && ${start}`;
}
