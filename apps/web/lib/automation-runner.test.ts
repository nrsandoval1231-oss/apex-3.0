import { describe, expect, it, vi } from "vitest";
import { runOneAutomationJob } from "./automation-runner";
import type { AutomationCommand } from "./automation-runner";

describe("local runner contract", () => {
  it("persists generated concept results through a mocked signed-contract client", async () => {
    const lease = { id: "ba8e5d73-85bb-4c67-a98a-57c71adf95b3", kind: "production", lease_token: "b028416c-0504-4a2a-ac71-4a53b5ec45ef", payload: { division: "designer-pools", format: "post", topic: "A family gathering space" } };
    const post = vi.fn(async (command: AutomationCommand) => command.action === "claim" ? { job: lease } : { job: null });
    const receipt = await runOneAutomationJob(post, "local-worker");
    expect(receipt).toEqual({ status: "succeeded", jobId: lease.id, kind: "production" });
    expect(post).toHaveBeenNthCalledWith(1, { action: "claim", workerId: "local-worker" });
    const completion = post.mock.calls[1][0] as { action: string; outcome: string; result: Record<string, unknown> };
    expect(completion).toMatchObject({ action: "complete", outcome: "succeeded" });
    expect(completion.result).toMatchObject({ type: "static_concept_art", creative: { conceptLabel: "Concept illustration" } });
    expect(completion.result.artwork).toBeDefined();
  });

  it("persists unavailable provider jobs as failed and idles when no job is claimable", async () => {
    const failedPost = vi.fn(async (command: AutomationCommand) => command.action === "claim"
      ? { job: { id: "791741a3-a63c-40ef-b30a-8d65cd1609da", kind: "performance_snapshot", lease_token: "8cf5a582-3e37-4d85-881e-6f6c87d31f08", payload: {} } }
      : { job: null });
    expect(await runOneAutomationJob(failedPost, "worker")).toMatchObject({ status: "failed", kind: "performance_snapshot" });
    expect(failedPost.mock.calls[1][0]).toMatchObject({ action: "complete", outcome: "failed", error: expect.stringMatching(/not configured/) });
    expect(await runOneAutomationJob(async () => ({ job: null }), "worker")).toEqual({ status: "idle" });
  });
});
