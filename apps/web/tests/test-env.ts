// Local test configuration only. These are Cloudflare's published Turnstile test
// keys, which always pass and issue no real challenge. They are applied only to the
// Playwright web servers started below, never as application defaults.
export const turnstileTest = {
  siteKey: "1x00000000000000000000AA",
  secretKey: "1x0000000000000000000000000000000AA",
  token: "XXXX.DUMMY.TOKEN.XXXX",
};
export const webServerTestEnv = {
  NEXT_PUBLIC_TURNSTILE_SITE_KEY: turnstileTest.siteKey,
  TURNSTILE_SECRET_KEY: turnstileTest.secretKey,
  // Disposable value for the local test server; an explicit environment value wins.
  PROPOSAL_SHARE_SECRET:
    process.env.PROPOSAL_SHARE_SECRET ??
    "playwright-local-proposal-share-secret-0123456789",
};
