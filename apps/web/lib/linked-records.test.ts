import { describe, expect, it } from "vitest";
import {
  opportunityHref,
  opportunityLinks,
  projectHref,
  projectLinks,
  proposalHref,
} from "./linked-records";

const proposal = (id: string, status = "draft", opportunityId = "opp-1") => ({
  id,
  opportunityId,
  status,
});
const job = (proposalId: string, projectId = "proj-1") => ({
  proposalId,
  project: { id: projectId, name: "Fictional Pool" },
});

describe("opportunityLinks", () => {
  it("links nothing for an opportunity with no proposal", () => {
    expect(opportunityLinks([], [])).toEqual({
      proposalId: null,
      project: null,
    });
  });
  it("prefers the proposal that became a project", () => {
    expect(
      opportunityLinks(
        [proposal("p3"), proposal("p2", "accepted"), proposal("p1")],
        [job("p1")],
      ),
    ).toEqual({
      proposalId: "p1",
      project: { id: "proj-1", name: "Fictional Pool" },
    });
  });
  it("then an accepted proposal, then the newest", () => {
    expect(
      opportunityLinks([proposal("p2"), proposal("p1", "accepted")], []),
    ).toEqual({ proposalId: "p1", project: null });
    expect(opportunityLinks([proposal("p2"), proposal("p1")], [])).toEqual({
      proposalId: "p2",
      project: null,
    });
  });
  it("ignores jobs from other opportunities", () => {
    expect(
      opportunityLinks([proposal("p1")], [job("other")]).project,
    ).toBeNull();
  });
});

describe("projectLinks", () => {
  it("finds the proposal and the opportunity it belongs to", () => {
    expect(
      projectLinks(job("p1"), [proposal("p1", "accepted", "opp-9")]),
    ).toEqual({
      proposalId: "p1",
      opportunityId: "opp-9",
    });
  });
  it("keeps the proposal link when its opportunity is unknown", () => {
    expect(projectLinks(job("p1"), [])).toEqual({
      proposalId: "p1",
      opportunityId: null,
    });
  });
  it("links nothing for a project that was not built from a contract", () => {
    expect(projectLinks(null, [proposal("p1")])).toEqual({
      proposalId: null,
      opportunityId: null,
    });
  });
});

describe("hrefs", () => {
  it("preselect the proposal in Proposal Studio", () => {
    expect(proposalHref("abc")).toBe("/proposal-studio?id=abc");
    expect(opportunityHref("abc")).toBe("/opportunities/abc");
    expect(projectHref("abc")).toBe("/projects/abc");
  });
});
