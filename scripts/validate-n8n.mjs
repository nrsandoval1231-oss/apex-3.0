import { readdir, readFile } from "node:fs/promises";
import { join } from "node:path";

const directory = new URL("../automation/n8n/", import.meta.url);
const expected = new Set([
  "approval.json", "competitor-intelligence.json", "meta-publishing.json", "performance.json",
  "production.json", "quality-review.json", "weekly-planning.json",
]);
const files = (await readdir(directory)).filter((name) => name.endsWith(".json"));
if (files.length !== expected.size || files.some((name) => !expected.has(name))) throw new Error("Unexpected n8n workflow set");
const ids = new Set();
for (const file of files) {
  const path = join(directory.pathname, file);
  const workflow = JSON.parse(await readFile(path, "utf8"));
  if (workflow.active !== false) throw new Error(`${file}: workflow must be inactive`);
  if (!Array.isArray(workflow.nodes) || workflow.nodes.length !== 2) throw new Error(`${file}: expected a trigger and one contract node`);
  if (!workflow.connections || Object.keys(workflow.connections).length !== 1) throw new Error(`${file}: missing single bounded connection`);
  const nodeNames = new Set(workflow.nodes.map((node) => node.name));
  for (const [source, outputs] of Object.entries(workflow.connections)) {
    if (!nodeNames.has(source)) throw new Error(`${file}: connection source is missing`);
    for (const target of outputs.main.flat()) if (!nodeNames.has(target.node)) throw new Error(`${file}: connection target is missing`);
  }
  for (const node of workflow.nodes) {
    if (ids.has(node.id)) throw new Error(`${file}: duplicate node id`);
    ids.add(node.id);
    if (node.credentials) throw new Error(`${file}: embedded credential reference`);
    if (!['n8n-nodes-base.manualTrigger', 'n8n-nodes-base.code'].includes(node.type)) throw new Error(`${file}: unexpected node type ${node.type}`);
    if (node.type === "n8n-nodes-base.code") {
      if (typeof node.parameters?.jsCode !== "string") throw new Error(`${file}: missing code source`);
      try { new Function(node.parameters.jsCode); } catch { throw new Error(`${file}: invalid code-node JavaScript syntax`); }
    }
    const source = JSON.stringify(node.parameters ?? {});
    if (/https?:\/\/|Bearer\s+[A-Za-z0-9._-]{16,}|["']?(?:secret|token|password|authorization)["']?\s*[:=]\s*["'][^"']{8,}["']/i.test(source)) throw new Error(`${file}: embedded URL or credential-like value`);
  }
  const adapter = workflow.nodes.find((node) => node.name === "Unavailable signed contract adapter");
  if (!adapter?.parameters?.jsCode?.includes("status: 'unavailable'")) throw new Error(`${file}: n8n adapter availability must be explicit`);
  if (JSON.stringify(workflow).includes('active": true')) throw new Error(`${file}: activation found`);
}
console.log(`Validated ${files.length} inactive, credential-free n8n workflow exports.`);
