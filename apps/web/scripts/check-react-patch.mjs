#!/usr/bin/env node
// Run after `next build`; see react-patch.mjs for why and when to delete.
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { checkBuild } from "./react-patch.mjs";

try {
  const nextDir = join(dirname(fileURLToPath(import.meta.url)), "..", ".next");
  console.log(`React patch check: fixed in ${checkBuild(nextDir).join(", ")}`);
} catch (error) {
  console.error(error instanceof Error ? error.message : error);
  process.exit(1);
}
