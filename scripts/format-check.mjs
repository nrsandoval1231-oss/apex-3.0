#!/usr/bin/env node
// Prettier check limited to the files a change touches.
//
// The repository predates Prettier, so a repository-wide check would fail on
// untouched legacy files. This script checks only files that differ from the
// merge base with the base ref (the same convention as the documentation
// guard): committed changes, staged and unstaged edits, and new untracked
// files that are not git-ignored. Deleted files, files matched by
// .prettierignore and file types Prettier does not support are skipped.
//
// Usage: node scripts/format-check.mjs [--write]
//   --write   rewrite the selected files instead of checking them.
// Environment:
//   FORMAT_BASE_REF   base ref; defaults to DOCS_BASE_REF, then origin/main.
//                     On a branch stacked on an unmerged parent, point it at
//                     the parent branch.
//   DOCS_HEAD_REF     head ref (default HEAD). A head other than HEAD, or
//                     DOCS_COMPARE_MODE=push, compares committed revisions only.
import { spawnSync } from "node:child_process";
import { existsSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import * as prettier from "prettier";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const write = process.argv.includes("--write");
const baseRef =
  process.env.FORMAT_BASE_REF || process.env.DOCS_BASE_REF || "origin/main";
const headRef = process.env.DOCS_HEAD_REF || "HEAD";
const mode = process.env.DOCS_COMPARE_MODE || "pr";

function fail(message) {
  console.error(`Format check: ${message}`);
  process.exit(1);
}

function git(args, what) {
  const result = spawnSync("git", args, {
    cwd: root,
    encoding: "utf8",
    maxBuffer: 64 * 1024 * 1024,
  });
  if (result.error || result.status !== 0) {
    fail(
      `${what} failed: ${(result.stderr || result.error?.message || "").trim()}`,
    );
  }
  return result.stdout;
}

const names = (output) => output.split("\0").filter(Boolean);

for (const ref of [baseRef, headRef]) {
  const probe = spawnSync("git", ["rev-parse", "--verify", `${ref}^{commit}`], {
    cwd: root,
    stdio: "ignore",
  });
  if (probe.status !== 0) {
    fail(
      `missing commit ref '${ref}'. Fetch it, or set FORMAT_BASE_REF (or DOCS_BASE_REF) to a base that exists`,
    );
  }
}

const diffArgs = ["diff", "--name-only", "-z", "--diff-filter=ACMR"];
const candidates = new Set();
if (mode === "push") {
  names(git([...diffArgs, baseRef, headRef], "git diff")).forEach((f) =>
    candidates.add(f),
  );
} else if (mode === "pr") {
  const mergeBase = git(
    ["merge-base", baseRef, headRef],
    "git merge-base",
  ).trim();
  if (headRef === "HEAD") {
    // Committed work, staged and unstaged edits, and new untracked files.
    names(git([...diffArgs, mergeBase], "git diff")).forEach((f) =>
      candidates.add(f),
    );
    names(
      git(["ls-files", "-z", "--others", "--exclude-standard"], "git ls-files"),
    ).forEach((f) => candidates.add(f));
  } else {
    names(git([...diffArgs, mergeBase, headRef], "git diff")).forEach((f) =>
      candidates.add(f),
    );
  }
} else {
  fail(`invalid DOCS_COMPARE_MODE '${mode}'`);
}

const files = [];
let skipped = 0;
for (const file of [...candidates].sort()) {
  if (!existsSync(resolve(root, file))) {
    skipped += 1;
    continue;
  }
  const info = await prettier.getFileInfo(resolve(root, file), {
    ignorePath: resolve(root, ".prettierignore"),
    resolveConfig: false,
  });
  if (info.ignored || !info.inferredParser) skipped += 1;
  else files.push(file);
}

console.log(
  `Format check (${write ? "write" : "check"}): base ${baseRef}; ${files.length} file(s) selected, ${skipped} ignored or unsupported`,
);
if (files.length === 0) process.exit(0);

const prettierBin = createRequire(import.meta.url).resolve(
  "prettier/bin/prettier.cjs",
);
let status = 0;
for (let i = 0; i < files.length; i += 50) {
  const run = spawnSync(
    process.execPath,
    [
      prettierBin,
      write ? "--write" : "--check",
      "--ignore-unknown",
      "--log-level",
      write ? "log" : "warn",
      ...files.slice(i, i + 50),
    ],
    { cwd: root, stdio: "inherit" },
  );
  if (run.status !== 0) status = run.status ?? 1;
}
if (status !== 0) {
  console.error(
    "Format check: FAILED. Run 'pnpm run format:write' to rewrite the files listed above, then review the diff (on a stacked branch set FORMAT_BASE_REF to the parent branch first, or the rewrite will also touch the parent branches' files).",
  );
  process.exit(status);
}
console.log(
  write
    ? "Format check: files rewritten"
    : "Format check: PASS (all changed files are formatted)",
);
