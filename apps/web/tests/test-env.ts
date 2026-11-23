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
    process.env.APEX_ARTIFACT_STORAGE_DIR ?? join(tmpdir(), "apex-playwright-artifacts"),
  NEXT_PUBLIC_TURNSTILE_SITE_KEY: turnstileTest.siteKey,
  TURNSTILE_SECRET_KEY: turnstileTest.secretKey,
  // Disposable value for the local test server; an explicit environment value wins.
  PROPOSAL_SHARE_SECRET:
    process.env.PROPOSAL_SHARE_SECRET ??
    "playwright-local-proposal-share-secret-0123456789",
};
