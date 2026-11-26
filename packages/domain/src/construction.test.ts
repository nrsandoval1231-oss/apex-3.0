import { describe, expect, it } from "vitest";
import {
  DEFAULT_CONSTRUCTION_TEMPLATE,
  canMutateConstruction,
  decideMilestoneCompletion,
  decideMilestoneReopen,
  evaluateGates,
  evidenceHeads,
  validateTemplate,
  type EvidenceRecord,
  type GateRecord,
  type CompletionInput,
} from "./construction.js";

const gate = (
  id: string,
  type: GateRecord["evidenceType"] = "inspection",
): GateRecord => ({
  id,
  label: `Gate ${id}`,
  evidenceType: type,
  required: true,
});
const ev = (
  id: string,
  gateId: string | null,
  outcome: EvidenceRecord["outcome"],
  supersedesId: string | null = null,
  evidenceType: EvidenceRecord["evidenceType"] = "inspection",
): EvidenceRecord => ({ id, gateId, supersedesId, outcome, evidenceType });

describe("default construction template", () => {
  it("is valid versioned data that is explicitly not owner approved", () => {
    expect(validateTemplate(DEFAULT_CONSTRUCTION_TEMPLATE)).toEqual([]);
    expect(DEFAULT_CONSTRUCTION_TEMPLATE.version).toBe(1);
    expect(DEFAULT_CONSTRUCTION_TEMPLATE.status).toBe("unapproved_default");
    // 5 phases, one milestone each, 2+2+1+2+2 = 9 gates (counted by hand).
    expect(DEFAULT_CONSTRUCTION_TEMPLATE.phases).toHaveLength(5);
    const gates = DEFAULT_CONSTRUCTION_TEMPLATE.phases.flatMap((p) =>
      p.milestones.flatMap((m) => m.gates),
    );
    expect(gates).toHaveLength(9);
  });
  it("rejects repeated keys, empty phases and a bad version", () => {
    const base = DEFAULT_CONSTRUCTION_TEMPLATE;
    const repeated = {
      ...base,
      phases: [base.phases[0]!, base.phases[0]!],
    };
    expect(validateTemplate(repeated).length).toBeGreaterThan(0);
    expect(validateTemplate({ ...base, version: 0 })).toContain(
      "Template version must be a positive integer",
    );
    expect(validateTemplate({ ...base, phases: [] })).toContain(
      "Template has no phases",
    );
  });
});

describe("evidence heads and gate evaluation", () => {
  it("treats a record as current only until something supersedes it", () => {
    const records = [ev("a", "g1", "failed"), ev("b", "g1", "passed", "a")];
    expect(evidenceHeads(records).map((r) => r.id)).toEqual(["b"]);
  });
  it("is unmet without evidence and when the latest evidence failed", () => {
    const gates = [gate("g1"), gate("g2")];
    const none = evaluateGates(gates, []);
    expect(none.satisfied).toBe(false);
    expect(none.unmet.map((u) => u.reason)).toEqual([
      "no_evidence",
      "no_evidence",
    ]);
    const failed = evaluateGates(gates, [
      ev("a", "g1", "passed"),
      ev("b", "g2", "failed"),
    ]);
    expect(failed.unmet).toEqual([
      { gateId: "g2", label: "Gate g2", reason: "failed" },
    ]);
  });
  it("is met only by passed evidence of the gate type, using the current head", () => {
    const gates = [gate("g1")];
    expect(evaluateGates(gates, [ev("a", "g1", "passed")]).satisfied).toBe(
      true,
    );
    // A later correction that fails supersedes the earlier pass.
    expect(
      evaluateGates(gates, [
        ev("a", "g1", "passed"),
        ev("b", "g1", "failed", "a"),
      ]).satisfied,
    ).toBe(false);
    // The wrong evidence type cannot satisfy the gate.
    expect(
      evaluateGates(gates, [ev("a", "g1", "passed", null, "photo_reference")])
        .unmet[0]?.reason,
    ).toBe("wrong_type");
    // Supporting evidence that is not tied to a gate satisfies nothing.
    expect(evaluateGates(gates, [ev("a", null, "passed")]).satisfied).toBe(
      false,
    );
  });
  it("ignores gates that are not required", () => {
    expect(
      evaluateGates([{ ...gate("g1"), required: false }], []).satisfied,
    ).toBe(true);
  });
});

describe("milestone completion decisions", () => {
  const ok: CompletionInput = {
    role: "manager",
    projectStatus: "active",
    milestoneStatus: "planned",
    version: 3,
    expectedVersion: 3,
    gates: [gate("g1")],
    evidence: [ev("a", "g1", "passed")],
  };
  it("allows an admin or manager with satisfied gates on a fresh view", () => {
    expect(decideMilestoneCompletion(ok)).toEqual({ ok: true });
    expect(decideMilestoneCompletion({ ...ok, role: "admin" })).toEqual({
      ok: true,
    });
  });
  it("denies members first, regardless of anything else", () => {
    expect(
      decideMilestoneCompletion({ ...ok, role: "member", evidence: [] }),
    ).toEqual({
      ok: false,
      code: "forbidden",
    });
  });
  it("rejects stale views, repeats and unmet gates", () => {
    expect(
      decideMilestoneCompletion({ ...ok, expectedVersion: 2 }),
    ).toMatchObject({ code: "stale" });
    expect(
      decideMilestoneCompletion({ ...ok, milestoneStatus: "complete" }),
    ).toMatchObject({
      code: "already_complete",
    });
    const unmet = decideMilestoneCompletion({ ...ok, evidence: [] });
    expect(unmet).toMatchObject({ ok: false, code: "gates_unmet" });
  });
  it("refuses work on closed, cancelled and completed projects", () => {
    for (const status of ["complete", "closed", "cancelled"])
      expect(
        decideMilestoneCompletion({ ...ok, projectStatus: status }),
      ).toMatchObject({
        code: "project_read_only",
      });
    expect(canMutateConstruction("on_hold")).toBe(true);
  });
});

describe("milestone reopen decisions", () => {
  const ok = {
    role: "admin" as const,
    projectStatus: "active",
    milestoneStatus: "complete" as const,
    version: 4,
    expectedVersion: 4,
    reason: "Inspector withdrew approval",
    hasExternalReference: false,
  };
  it("allows an authorized, reasoned reopen of a completed milestone", () => {
    expect(decideMilestoneReopen(ok)).toEqual({ ok: true });
  });
  it("requires authority, freshness, a completed milestone and a reason", () => {
    expect(decideMilestoneReopen({ ...ok, role: "member" })).toMatchObject({
      code: "forbidden",
    });
    expect(decideMilestoneReopen({ ...ok, expectedVersion: 3 })).toMatchObject({
      code: "stale",
    });
    expect(
      decideMilestoneReopen({ ...ok, milestoneStatus: "planned" }),
    ).toMatchObject({
      code: "not_complete",
    });
    expect(decideMilestoneReopen({ ...ok, reason: " x " })).toMatchObject({
      code: "reason_required",
    });
  });
  it("is impossible once an external reference exists", () => {
    expect(
      decideMilestoneReopen({ ...ok, hasExternalReference: true }),
    ).toMatchObject({
      code: "external_reference_exists",
    });
  });
});
