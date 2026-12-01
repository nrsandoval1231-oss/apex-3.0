import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { checkBuild, classifyReactDom } from "./react-patch.mjs";

const head =
  "function iM(e,n,t){var r=e.pingCache;null!==r&&r.delete(n),e.pingedLanes|=e.suspendedLanes&t,e.warmLanes&=~t,uA===e&&(uI&t)===t&&(";
const tail = ",uX===uI&&(uX=0)),iB(e)}function iA(e,n){0===n&&(n=eC())}";
const cond = "(4===uB||3===uB&&(0x3c00000&uI)===uI&&300>ea()-u0)";
const buggy = `${head}${cond}?0==(2&uM)&&ip(e,0):uK|=t${tail}`;
const fixed = `${head}${cond}&&0==(2&uM)?ip(e,0):uK|=t${tail}`;
const dollar = (source) => source.replace(/uK|uM|ip/g, (id) => `$${id}`);

describe("classifyReactDom", () => {
  it("flags the buggy minified form", () => {
    expect(classifyReactDom(buggy)).toBe("buggy");
  });

  it("accepts the fixed form", () => {
    expect(classifyReactDom(fixed)).toBe("fixed");
  });

  it("accepts the nested ternary form", () => {
    const nested = `${head}${cond}?0==(2&uM)?ip(e,0):uK|=t:uK|=t${tail}`;
    expect(classifyReactDom(nested)).toBe("fixed");
  });

  it("handles $ in minified identifiers", () => {
    expect(classifyReactDom(dollar(fixed))).toBe("fixed");
    expect(classifyReactDom(dollar(buggy))).toBe("buggy");
  });

  it("reports an unrecognised pingSuspendedRoot", () => {
    expect(classifyReactDom(`${head}uB?ip(e,0):uK${tail}`)).toBe("unknown");
  });

  it("reports missing React DOM code", () => {
    expect(classifyReactDom("function f(e){return e.pingedLanes}")).toBe(
      "missing",
    );
  });
});

describe("checkBuild", () => {
  const dirs = [];
  afterEach(() => {
    for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true });
  });

  function build(rootMainFiles, chunks) {
    const dir = mkdtempSync(join(tmpdir(), "react-patch-"));
    dirs.push(dir);
    mkdirSync(join(dir, "static"));
    writeFileSync(
      join(dir, "build-manifest.json"),
      JSON.stringify({ rootMainFiles }),
    );
    for (const [file, source] of Object.entries(chunks)) {
      writeFileSync(join(dir, file), source);
    }
    return dir;
  }

  it("passes a fixed chunk and ignores unrelated chunks", () => {
    const dir = build(["static/a.js", "static/b.js"], {
      "static/a.js": fixed,
      "static/b.js": "console.log(1)",
    });
    expect(checkBuild(dir)).toEqual(["static/a.js"]);
  });

  it("fails a buggy chunk", () => {
    const dir = build(["static/a.js"], { "static/a.js": buggy });
    expect(() => checkBuild(dir)).toThrow(/pnpm install/);
  });

  it("fails when no root chunk has React DOM", () => {
    expect(() => checkBuild(build([], {}))).toThrow(/update/);
  });

  it("fails when a root chunk is missing", () => {
    expect(() => checkBuild(build(["static/gone.js"], {}))).toThrow(
      /cannot read/,
    );
  });

  it("fails when fixed and buggy chunks are mixed", () => {
    const dir = build(["static/a.js", "static/b.js"], {
      "static/a.js": fixed,
      "static/b.js": buggy,
    });
    expect(() => checkBuild(dir)).toThrow(/static\/b\.js/);
  });
});
