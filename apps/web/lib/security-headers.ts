// Response headers applied to every route by next.config.ts. Kept pure so the
// exact policy can be unit tested without starting a server.
export type HeaderRule = {
  source: string;
  headers: { key: string; value: string }[];
};

const turnstile = "https://challenges.cloudflare.com";

// Proposal artifacts (customer HTML preview and PDF) are rendered inside a
// sandboxed same-origin iframe and carry confidential pricing, so they keep a
// locked-down policy of their own. proposals.ts sends the same value itself.
export const privateArtifactCsp =
  "default-src 'none'; img-src data:; font-src data:; style-src 'unsafe-inline'; base-uri 'none'; form-action 'none'; frame-ancestors 'self'";

export function contentSecurityPolicy({
  development = false,
}: { development?: boolean } = {}) {
  return [
    "default-src 'self'",
    // Next.js 15 App Router hydrates through inline scripts and Tailwind v4
    // emits inline styles, so 'unsafe-inline' is required until nonces are
    // introduced. 'unsafe-eval' is needed only by the development bundler.
    `script-src 'self' 'unsafe-inline'${development ? " 'unsafe-eval'" : ""} ${turnstile}`,
    "style-src 'self' 'unsafe-inline'",
    "img-src 'self' data: blob:",
    "font-src 'self' data:",
    // Every fetch in the app targets same-origin /api routes. Turnstile is the
    // only third party the page talks to.
    `connect-src 'self' ${turnstile}`,
    // Proposal Studio previews are same-origin iframes; Turnstile renders in
    // its own challenge iframe.
    `frame-src 'self' ${turnstile}`,
    "object-src 'none'",
    "base-uri 'self'",
    "form-action 'self'",
    // Matches X-Frame-Options: the app embeds only its own proposal artifacts.
    "frame-ancestors 'self'",
  ].join("; ");
}

const common = [
  {
    key: "Strict-Transport-Security",
    value: "max-age=63072000; includeSubDomains",
  },
  { key: "X-Content-Type-Options", value: "nosniff" },
  { key: "X-Frame-Options", value: "SAMEORIGIN" },
  {
    key: "Permissions-Policy",
    value: "camera=(), microphone=(), geolocation=(), payment=(), usb=()",
  },
];

// Next applies every matching rule in order and a header set here replaces one
// set by a route handler. So the proposal API routes, which set their own
// Referrer-Policy and artifact CSP, are excluded from the general rule and get
// an explicit rule that repeats those values instead of being downgraded.
export const proposalApiSource = "/api/:segment(proposals|proposal-review)/:path*";
const generalSource =
  "/:path((?!api/proposals(?:/|$)|api/proposal-review(?:/|$)).*)";

export function securityHeaderRules({
  development = false,
}: { development?: boolean } = {}): HeaderRule[] {
  return [
    {
      source: generalSource,
      headers: [
        ...common,
        { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
        {
          key: "Content-Security-Policy",
          value: contentSecurityPolicy({ development }),
        },
      ],
    },
    // The customer review URL carries a bearer token, so never leak it through
    // Referer. Overlaps the general rule and is listed after it so it wins.
    {
      source: "/proposal-review/:path*",
      headers: [{ key: "Referrer-Policy", value: "no-referrer" }],
    },
    {
      source: proposalApiSource,
      headers: [
        ...common,
        { key: "Referrer-Policy", value: "no-referrer" },
        { key: "Content-Security-Policy", value: privateArtifactCsp },
      ],
    },
  ];
}
