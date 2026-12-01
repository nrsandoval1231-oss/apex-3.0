// Build check: the App Router client bundle must carry the React
// `pingSuspendedRoot` fix (facebook/react#36134). Without it a wake-up that
// arrives during render is dropped and a client navigation can hang forever.
// next@15.5.29 bundles an affected React; patches/next@15.5.29.patch fixes it.
//
// Only `rootMainFiles` count: they are the App Router chunks actually shipped
// (the Pages Router framework chunk uses npm react-dom instead). Minified
// identifiers vary, so the matcher is anchored on property names.
//
// Delete this file, check-react-patch.mjs, the patch and
// pnpm.patchedDependencies once Next is on a release containing the fix:
// >= 16.3.0, or a 15.5.x with vercel/next.js#100770.
import { readFileSync } from "node:fs";
import { join } from "node:path";

const ID = String.raw`[\w$]+`;
// pingSuspendedRoot head, then the tail holding the render-phase branch.
const PING = new RegExp(
  String.raw`\.pingedLanes\|=${ID}\.suspendedLanes&(${ID}),${ID}\.warmLanes&=~\1,([\s\S]{0,400})`,
  "g",
);
// Buggy: `<cond>?0==(2&ctx)&&fresh(e,0):pinged|=t` (ping lost in render).
const BUGGY = new RegExp(
  String.raw`\?0===?\(2&${ID}\)&&${ID}\(${ID},0\):${ID}\|=${ID}`,
);
// Fixed: `<cond>&&0==(2&ctx)?fresh(e,0):pinged|=t`, or the nested ternary
// `<cond>?0==(2&ctx)?fresh(e,0):pinged|=t:pinged|=t`.
const FIXED = new RegExp(
  String.raw`(?:\)&&|\?)0===?\(2&${ID}\)\?${ID}\(${ID},0\):${ID}\|=${ID}(?:[,)]|:${ID}\|=${ID})`,
);

/** @returns {"fixed" | "buggy" | "unknown" | "missing"} */
export function classifyReactDom(source) {
  const states = [...source.matchAll(PING)].map(([, , tail]) => {
    if (BUGGY.test(tail)) return "buggy";
    return FIXED.test(tail) ? "fixed" : "unknown";
  });
  if (states.length === 0) return "missing";
  for (const bad of ["buggy", "unknown"]) {
    if (states.includes(bad)) return bad;
  }
  return "fixed";
}

const UPDATE = "update scripts/react-patch.mjs for this Next release";

/**
 * Checks the React DOM code in a built `.next` directory.
 * @returns {string[]} the root chunks containing the fixed code
 * @throws {Error} when a chunk is buggy, unrecognised, or none has the code
 */
export function checkBuild(nextDir) {
  const manifest = JSON.parse(
    readFileSync(join(nextDir, "build-manifest.json"), "utf8"),
  );
  const fixed = [];
  for (const file of manifest.rootMainFiles ?? []) {
    let source;
    try {
      source = readFileSync(join(nextDir, file), "utf8");
    } catch {
      throw new Error(`React patch check: cannot read root chunk ${file}.`);
    }
    const state = classifyReactDom(source);
    if (state === "buggy") {
      throw new Error(
        `React patch check: ${file} lacks the facebook/react#36134 fix (navigation can hang). Apply patches/next@15.5.29.patch with pnpm install, or upgrade Next.`,
      );
    }
    if (state === "unknown") {
      throw new Error(
        `React patch check: unrecognised pingSuspendedRoot in ${file}; ${UPDATE}.`,
      );
    }
    if (state === "fixed") fixed.push(file);
  }
  if (fixed.length === 0) {
    throw new Error(
      `React patch check: React DOM pingSuspendedRoot not found in rootMainFiles; ${UPDATE}.`,
    );
  }
  return fixed;
}
