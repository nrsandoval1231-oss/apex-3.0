import { describe, expect, it } from "vitest";
import { isOperationsPath } from "./site-routes";

describe("public and operations route boundaries", () => {
  it("retains authentication for workspace roots, records, and workspace 404 paths", () => {
    for (const path of [
      "/today",
      "/tasks",
      "/projects",
      "/calendar",
      "/more",
      "/opportunities",
      "/projects/project-id",
      "/tasks/task-id",
      "/opportunities/opportunity-id",
      "/projects/missing/deep",
      "/calendar/unavailable",
      "/marketing-studio",
      "/marketing-studio/calendar",
      "/design-studio",
      "/proposal-studio",
      "/proposal-studio/missing",
      "/contracts/contract-id",
    ]) {
      expect(isOperationsPath(path), path).toBe(true);
    }
  });
  it("leaves public pages, public typos, and lookalike namespaces outside the workspace", () => {
    for (const path of [
      null,
      "/",
      "/designer-pools",
      "/pools",
      "/company/unknown",
      "/projects-archive",
      "/today-news",
      "/tasks-old",
      "/more-info",
      "/calendarical",
      "/opportunities-public",
      "/marketing-studio-old",
      "/proposal-review/private-token",
      "/proposal-studio-public",
    ]) {
      expect(isOperationsPath(path), String(path)).toBe(false);
    }
  });
});
