import { executeClaimedAutomationJob, type ClaimedAutomationJob } from "./automation-executor";

export type AutomationCommand =
  | { action: "claim"; workerId: string }
  | { action: "complete"; jobId: string; leaseToken: string; outcome: "succeeded" | "failed"; result?: Record<string, unknown>; error?: string };
export type AutomationContractPost = (command: AutomationCommand) => Promise<{ job?: ClaimedAutomationJob | null }>;

/** Claims at most one job, executes it, and submits a bounded lease-bound receipt. */
export async function runOneAutomationJob(post: AutomationContractPost, workerId: string) {
  const claim = await post({ action: "claim", workerId });
  const job = claim.job;
  if (!job) return { status: "idle" as const };
  if (typeof job.id !== "string" || typeof job.lease_token !== "string" || !job.lease_token) throw new Error("Automation contract returned a malformed lease");
  let result: Record<string, unknown> | undefined;
  let failure: string | undefined;
  try {
    result = executeClaimedAutomationJob(job);
  } catch (error) {
    failure = (error instanceof Error ? error.message : "Local automation execution failed").slice(0, 1000);
  }
  if (failure) {
    await post({ action: "complete", jobId: job.id, leaseToken: job.lease_token, outcome: "failed", error: failure });
    return { status: "failed" as const, jobId: job.id, kind: job.kind };
  }
  await post({ action: "complete", jobId: job.id, leaseToken: job.lease_token, outcome: "succeeded", result: result! });
  return { status: "succeeded" as const, jobId: job.id, kind: job.kind };
}
