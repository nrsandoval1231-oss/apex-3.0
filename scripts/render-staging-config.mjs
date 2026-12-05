#!/usr/bin/env node
// Renders the untracked apps/web/wrangler.staging.jsonc from environment values.
// Used by .github/workflows/deploy-staging.yml; it never contacts Cloudflare.
// The structural fields (main, compatibility date and flags, assets) come from the
// tracked apps/web/wrangler.jsonc so the staging config cannot drift from it. Values
// are validated and serialized with JSON.stringify, never interpolated into text.
import { readFileSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

/** Parses JSONC: strips comments and trailing commas outside of strings. */
export function parseJsonc(text) {
  let out = "";
  let i = 0;
  while (i < text.length) {
    const c = text[i];
    if (c === '"') {
      let j = i + 1;
      while (j < text.length && text[j] !== '"') j += text[j] === "\\" ? 2 : 1;
      out += text.slice(i, j + 1);
      i = j + 1;
    } else if (c === "/" && text[i + 1] === "/") {
      while (i < text.length && text[i] !== "\n") i++;
    } else if (c === "/" && text[i + 1] === "*") {
      const end = text.indexOf("*/", i + 2);
      if (end === -1) throw new Error("Unterminated comment in JSONC");
      i = end + 2;
    } else if (c === ",") {
      let j = i + 1;
      while (j < text.length && /\s|\/|\*/.test(text[j])) {
        if (text[j] === "/" && text[j + 1] === "/") {
          while (j < text.length && text[j] !== "\n") j++;
        } else if (text[j] === "/" && text[j + 1] === "*") {
          j = text.indexOf("*/", j + 2) + 2;
        } else j++;
      }
      if (text[j] === "}" || text[j] === "]") i++;
      else {
        out += c;
        i++;
      }
    } else {
      out += c;
      i++;
    }
  }
  return JSON.parse(out);
}

const rules = {
  APEX_WORKER_NAME: [/^[a-z0-9][a-z0-9-]{0,62}$/, "a lowercase Worker name"],
  APEX_HYPERDRIVE_ID: [/^[0-9a-f]{32}$/, "a 32-character hex Hyperdrive ID"],
  APEX_R2_BUCKET: [/^[a-z0-9][a-z0-9-]{1,61}[a-z0-9]$/, "an R2 bucket name"],
  APEX_INQUIRY_TENANT_ID: [
    /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/,
    "a lowercase UUID",
  ],
  APEX_SENTRY_ENVIRONMENT: [/^[a-z0-9_-]{1,32}$/, "a short lowercase label"],
};

export function renderStagingConfig(base, env) {
  const problems = [];
  const value = (name) => {
    const v = env[name];
    if (typeof v !== "string" || v === "") {
      problems.push(`${name} is missing`);
      return "";
    }
    const rule = rules[name];
    if (rule && !rule[0].test(v)) problems.push(`${name} must be ${rule[1]}`);
    return v;
  };
  const name = value("APEX_WORKER_NAME");
  const hyperdrive = value("APEX_HYPERDRIVE_ID");
  const bucket = value("APEX_R2_BUCKET");
  const tenant = value("APEX_INQUIRY_TENANT_ID");
  const sentryEnvironment = value("APEX_SENTRY_ENVIRONMENT");
  const rawUrl = value("APEX_BASE_URL");
  let origin = "";
  try {
    const url = new URL(rawUrl);
    if (
      url.protocol !== "https:" ||
      url.origin !== rawUrl ||
      url.username ||
      url.password
    )
      throw new Error("not an origin");
    origin = url.origin;
  } catch {
    if (rawUrl)
      problems.push("APEX_BASE_URL must be an exact https origin, no path");
  }
  if (/^0+$/.test(hyperdrive))
    problems.push("APEX_HYPERDRIVE_ID is the placeholder");
  if (bucket.endsWith("-placeholder"))
    problems.push("APEX_R2_BUCKET is the placeholder");
  if (name === base.name)
    problems.push(
      "APEX_WORKER_NAME must differ from the tracked placeholder name",
    );
  for (const field of [
    "main",
    "compatibility_date",
    "compatibility_flags",
    "assets",
  ])
    if (base[field] === undefined)
      problems.push(`wrangler.jsonc lacks ${field}`);
  if (problems.length) throw new Error(problems.join("\n"));
  return {
    $schema: base.$schema,
    name,
    main: base.main,
    compatibility_date: base.compatibility_date,
    compatibility_flags: base.compatibility_flags,
    assets: base.assets,
    workers_dev: true,
    preview_urls: false,
    hyperdrive: [{ binding: "HYPERDRIVE", id: hyperdrive }],
    r2_buckets: [{ binding: "ARTIFACTS", bucket_name: bucket }],
    vars: {
      BETTER_AUTH_URL: origin,
      APEX_INQUIRY_TENANT_ID: tenant,
      SENTRY_ENVIRONMENT: sentryEnvironment,
    },
  };
}

if (
  process.argv[1] &&
  resolve(process.argv[1]) === fileURLToPath(import.meta.url)
) {
  // --web <dir> renders into another checkout's apps/web (the release tooling comes from
  // the dispatched main commit while the app may be an older reviewed commit).
  const flag = process.argv.indexOf("--web");
  const web =
    flag === -1
      ? join(dirname(fileURLToPath(import.meta.url)), "..", "apps", "web")
      : resolve(process.argv[flag + 1] ?? "");
  try {
    const base = parseJsonc(readFileSync(join(web, "wrangler.jsonc"), "utf8"));
    const config = renderStagingConfig(base, process.env);
    // "wx": never overwrite an existing config.
    writeFileSync(
      join(web, "wrangler.staging.jsonc"),
      `${JSON.stringify(config, null, 2)}\n`,
      { flag: "wx" },
    );
    console.log(
      `Rendered apps/web/wrangler.staging.jsonc for Worker ${config.name}`,
    );
  } catch (error) {
    console.error(`render-staging-config: ${error.message}`);
    process.exit(1);
  }
}
