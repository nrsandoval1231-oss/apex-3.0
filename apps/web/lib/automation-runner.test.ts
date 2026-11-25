import { describe, expect, it, vi } from "vitest";
import { AutomationHttpError, runOneAutomationJob } from "./automation-runner";
import type { AutomationCommand } from "./automation-runner";

describe("local runner contract", () => {
  it("persists generated concept results through a mocked signed-contract client", async () => {
    const lease = {
      id: "ba8e5d73-85bb-4c67-a98a-57c71adf95b3",
      kind: "production",
      lease_token: "b028416c-0504-4a2a-ac71-4a53b5ec45ef",
      payload: {
        division: "designer-pools",
        format: "post",
        topic: "A family gathering space",
      },
    };
    const post = vi.fn(async (command: AutomationCommand) =>
      command.action === "claim" ? { job: lease } : { job: null },
    );
    const receipt = await runOneAutomationJob(post, "local-worker");
    expect(receipt).toEqual({
      status: "succeeded",
      jobId: lease.id,
      kind: "production",
    });
    expect(post).toHaveBeenNthCalledWith(1, {
      action: "claim",
      workerId: "local-worker",
    });
    const completion = post.mock.calls[1][0] as {
      action: string;
      outcome: string;
      result: Record<string, unknown>;
    };
    expect(completion).toMatchObject({
      action: "complete",
      outcome: "succeeded",
    });
    expect(completion.result).toMatchObject({
      type: "static_concept_art",
      creative: { conceptLabel: "Concept illustration" },
    });
    expect(completion.result.artwork).toBeDefined();
  });

  it("persists unavailable provider jobs as failed and idles when no job is claimable", async () => {
    const failedPost = vi.fn(async (command: AutomationCommand) =>
      command.action === "claim"
        ? {
            job: {
              id: "791741a3-a63c-40ef-b30a-8d65cd1609da",
              kind: "performance_snapshot",
              lease_token: "8cf5a582-3e37-4d85-881e-6f6c87d31f08",
              payload: {},
            },
          }
        : { job: null },
    );
    expect(await runOneAutomationJob(failedPost, "worker")).toMatchObject({
      status: "failed",
      kind: "performance_snapshot",
    });
    expect(failedPost.mock.calls[1][0]).toMatchObject({
      action: "complete",
      outcome: "failed",
      error: expect.stringMatching(/not configured/),
    });
    expect(
      await runOneAutomationJob(async () => ({ job: null }), "worker"),
    ).toEqual({ status: "idle" });
  });

  const lease = {
    id: "ba8e5d73-85bb-4c67-a98a-57c71adf95b3",
    kind: "quality_review",
    lease_token: "b028416c-0504-4a2a-ac71-4a53b5ec45ef",
    payload: {},
  };

  it("records a throw as failed even when the error has no message", async () => {
    for (const thrown of [new Error(""), "not an Error"]) {
      const post = vi.fn(async (command: AutomationCommand) =>
        command.action === "claim" ? { job: lease } : { job: null },
      );
      const receipt = await runOneAutomationJob(post, "worker", {
        execute: async () => {
          throw thrown;
        },
      });
      expect(receipt).toMatchObject({ status: "failed" });
      expect(post.mock.calls.at(-1)?.[0]).toEqual({
        action: "complete",
        jobId: lease.id,
        leaseToken: lease.lease_token,
        outcome: "failed",
        error: "Local automation execution failed",
      });
    }
  });

  it("renews the lease while a long job runs and stops once it finishes", async () => {
    const post = vi.fn(async (command: AutomationCommand) =>
      command.action === "claim" ? { job: lease } : { job: null },
    );
    const receipt = await runOneAutomationJob(post, "worker", {
      heartbeatIntervalMs: 5,
      execute: () =>
        new Promise((resolve) =>
          setTimeout(() => resolve({ type: "slow" }), 60),
        ),
    });
    expect(receipt).toMatchObject({ status: "succeeded" });
    const actions = post.mock.calls.map(([command]) => command.action);
    expect(actions[0]).toBe("claim");
    expect(actions.at(-1)).toBe("complete");
    const heartbeats = post.mock.calls.filter(
      ([command]) => command.action === "heartbeat",
    );
    expect(heartbeats.length).toBeGreaterThanOrEqual(2);
    expect(heartbeats[0][0]).toEqual({
      action: "heartbeat",
      jobId: lease.id,
      leaseToken: lease.lease_token,
    });
    const count = post.mock.calls.length;
    await new Promise((resolve) => setTimeout(resolve, 30));
    expect(post.mock.calls.length).toBe(count);
  });

  it("retries the completion receipt with backoff on transient errors", async () => {
    let completes = 0;
    const post = vi.fn(async (command: AutomationCommand) => {
      if (command.action === "claim") return { job: lease };
      if (++completes < 3)
        throw completes === 1
          ? new TypeError("fetch failed")
          : new AutomationHttpError(503, "unavailable");
      return { job: null };
    });
    const delays: number[] = [];
    const receipt = await runOneAutomationJob(post, "worker", {
      execute: () => ({ type: "ok" }),
      sleep: async (ms) => {
        delays.push(ms);
      },
    });
    expect(receipt).toMatchObject({ status: "succeeded" });
    expect(completes).toBe(3);
    expect(delays).toEqual([500, 1000]);
    // Every retry sends the identical receipt, which the contract acknowledges idempotently.
    const receipts = post.mock.calls
      .filter(([command]) => command.action === "complete")
      .map(([command]) => command);
    expect(
      new Set(receipts.map((command) => JSON.stringify(command))).size,
    ).toBe(1);
  });

  it("does not retry a definitive rejection and gives up after the attempt limit", async () => {
    const sleep = vi.fn(async () => undefined);
    const rejected = vi.fn(async (command: AutomationCommand) => {
      if (command.action === "claim") return { job: lease };
      throw new AutomationHttpError(409, "Job lease is invalid or expired");
    });
    await expect(
      runOneAutomationJob(rejected, "worker", { execute: () => ({}), sleep }),
    ).rejects.toThrow(/lease/);
    expect(
      rejected.mock.calls.filter(([command]) => command.action === "complete"),
    ).toHaveLength(1);
    expect(sleep).not.toHaveBeenCalled();
    const offline = vi.fn(async (command: AutomationCommand) => {
      if (command.action === "claim") return { job: lease };
      throw new TypeError("fetch failed");
    });
    await expect(
      runOneAutomationJob(offline, "worker", {
        execute: () => ({}),
        sleep,
        completeAttempts: 4,
      }),
    ).rejects.toThrow(/fetch failed/);
    expect(
      offline.mock.calls.filter(([command]) => command.action === "complete"),
    ).toHaveLength(4);
    expect(sleep).toHaveBeenCalledTimes(3);
  });
});
