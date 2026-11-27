#!/usr/bin/env node
// Scope guard: blocks scope growth while the owner's feature freeze is in
// force (see AGENTS.md "Immediate priority"). Compares the branch with its
// base and fails when it adds any of:
//   - a page, layout or API route under apps/web/app (a new screen or endpoint)
//   - a workspace app or package (apps/*/package.json, packages/*/package.json)
//   - a runtime or dev dependency in any package.json
//   - a file under automation/
//   - any added or changed file under .github/ (CI workflows)
// Fixes, refactors and tests inside existing surfaces pass. An owner-approved
// exception is APEX_SCOPE_APPROVED="<reason>" on the command line; agents
// must never set it themselves.
import { execFileSync } from "node:child_process";

const base = process.env.SCOPE_BASE_REF ?? "origin/main";
const head = process.env.SCOPE_HEAD_REF ?? "HEAD";

function git(...args) {
  return execFileSync("git", ["-c", "core.quotePath=false", ...args], {
    encoding: "utf8",
    stdio: ["ignore", "pipe", "pipe"],
  });
}

for (const ref of [base, head]) {
  try {
    git("rev-parse", "--verify", `${ref}^{commit}`);
  } catch {
    console.error(`Scope guard: missing commit ref ${ref}`);
    process.exit(1);
  }
}
const mergeBase = git("merge-base", base, head).trim();

const added = git(
  "diff",
  "--name-only",
  "--no-ext-diff",
  "--find-renames",
  "--diff-filter=ACR",
  mergeBase,
  head,
)
  .split("\n")
  .filter(Boolean);

const violations = [];
const ROUTE_FILE = /^apps\/web\/app\/.*\/?(page|layout|route)\.(tsx?|jsx?)$/;
for (const file of added) {
  if (ROUTE_FILE.test(file)) violations.push(`new screen or endpoint: ${file}`);
  else if (/^(apps|packages)\/[^/]+\/package\.json$/.test(file))
    violations.push(`new workspace package: ${file}`);
  else if (file.startsWith("automation/"))
    violations.push(`new automation: ${file}`);
}

function depsAt(ref, file) {
  let text;
  try {
    text = git("show", `${ref}:${file}`);
  } catch {
    return new Set();
  }
  const json = JSON.parse(text);
  const names = new Set();
  for (const field of [
    "dependencies",
    "devDependencies",
    "optionalDependencies",
    "peerDependencies",
  ])
    for (const name of Object.keys(json[field] ?? {})) names.add(name);
  return names;
}

const changed = git("diff", "--name-only", "--no-ext-diff", mergeBase, head)
  .split("\n")
  .filter(Boolean);
for (const file of changed)
  if (file.startsWith(".github/"))
    violations.push(`CI workflow change: ${file}`);

const manifests = git("diff", "--name-only", "--no-ext-diff", mergeBase, head)
  .split("\n")
  .filter((f) => f === "package.json" || f.endsWith("/package.json"));
for (const file of manifests) {
  const before = depsAt(mergeBase, file);
  for (const name of depsAt(head, file))
    if (!before.has(name))
      violations.push(`new dependency in ${file}: ${name}`);
}

if (violations.length === 0) {
  console.log(
    "Scope guard: PASS (no new screens, endpoints, packages, dependencies, automation or workflow changes)",
  );
  process.exit(0);
}

const approval = (process.env.APEX_SCOPE_APPROVED ?? "").trim();
const report = violations.map((v) => `  ${v}`).join("\n");
if (approval) {
  console.log(
    `Scope guard: OWNER-APPROVED EXCEPTION (${approval}):\n${report}`,
  );
  process.exit(0);
}
console.error(
  `Scope guard: the feature freeze blocks these changes:\n${report}`,
);
console.error(
  'Fix within existing surfaces, or get explicit owner approval and rerun with APEX_SCOPE_APPROVED="<reason>".',
);
process.exit(1);
