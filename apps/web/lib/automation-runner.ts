import {
  executeClaimedAutomationJob,
  type ClaimedAutomationJob,
} from "./automation-executor";
import { AUTOMATION_LEASE_SECONDS } from "./automation";

export type AutomationCommand =
  | { action: "claim"; workerId: string }
  | { action: "heartbeat"; jobId: string; leaseToken: string }
  | {
      action: "complete";
      jobId: string;
      leaseToken: string;
      outcome: "succeeded" | "failed";
      result?: Record<string, unknown>;
      error?: string;
    };
export type AutomationContractPost = (
  command: AutomationCommand,
) => Promise<{ job?: ClaimedAutomationJob | null }>;

/**
 * A definitive answer from the contract (an HTTP status). `post` implementations should throw
 * this for non-2xx responses: 4xx answers (other than 408/429) are not retried. Any other error,
 * such as a network failure or timeout, is treated as transient.
 */
export class AutomationHttpError extends Error {
  constructor(
    public status: number,
    message: string,
  ) {
    super(message);
  }
}

export type AutomationRunnerOptions = {
  /** Executes the claimed job; defaults to the local executor. May be asynchronous. */
  execute?: (
    job: ClaimedAutomationJob,
  ) => Record<string, unknown> | Promise<Record<string, unknown>>;
  /** How often a running job's lease is renewed. Default: a third of the lease. */
  heartbeatIntervalMs?: number;
  /** Total attempts for the completion receipt. Default 5. */
  completeAttempts?: number;
  /** Delay before retry `n` (1-based). Default: exponential from 500 ms, capped at 8 s. */
  retryDelayMs?: (attempt: number) => number;
  sleep?: (ms: number) => Promise<void>;
};

const transient = (error: unknown) =>
  !(error instanceof AutomationHttpError) ||
  error.status >= 500 ||
  error.status === 408 ||
  error.status === 429;

/** Claims at most one job, executes it, and submits a bounded lease-bound receipt. */
export async function runOneAutomationJob(
  post: AutomationContractPost,
  workerId: string,
  options: AutomationRunnerOptions = {},
) {
  const {
    execute = executeClaimedAutomationJob,
    heartbeatIntervalMs = (AUTOMATION_LEASE_SECONDS * 1000) / 3,
    completeAttempts = 5,
    retryDelayMs = (attempt) => Math.min(500 * 2 ** (attempt - 1), 8000),
    sleep = (ms) => new Promise<void>((resolve) => setTimeout(resolve, ms)),
  } = options;
  const claim = await post({ action: "claim", workerId });
  const job = claim.job;
  if (!job) return { status: "idle" as const };
  if (
    typeof job.id !== "string" ||
    typeof job.lease_token !== "string" ||
    !job.lease_token
  )
    throw new Error("Automation contract returned a malformed lease");
  const lease = { jobId: job.id, leaseToken: job.lease_token };

  // Keep the lease alive while a long job runs. A failed renewal is not fatal here: the
  // completion receipt is what the contract checks, and it reports a lost lease as 409.
  const heartbeat = setInterval(() => {
    post({ action: "heartbeat", ...lease }).catch(() => undefined);
  }, heartbeatIntervalMs);
  let result: Record<string, unknown> | undefined;
  let failure: string | undefined;
  try {
    result = await execute(job);
  } catch (error) {
    // Any throw is a failure, even one without a message: an empty message must
    // never be read as success.
    failure =
      (error instanceof Error ? error.message : "").slice(0, 1000) ||
      "Local automation execution failed";
  } finally {
    clearInterval(heartbeat);
  }

  // Completion is idempotent on the contract (a byte-identical receipt is acknowledged as a
  // duplicate), so a receipt whose response was lost is safely retried with backoff.
  const receipt: AutomationCommand =
    failure !== undefined
      ? { action: "complete", ...lease, outcome: "failed", error: failure }
      : { action: "complete", ...lease, outcome: "succeeded", result: result! };
  for (let attempt = 1; ; attempt++) {
    try {
      await post(receipt);
      break;
    } catch (error) {
      if (attempt >= completeAttempts || !transient(error)) throw error;
      await sleep(retryDelayMs(attempt));
    }
  }
  return failure
    ? { status: "failed" as const, jobId: job.id, kind: job.kind }
    : { status: "succeeded" as const, jobId: job.id, kind: job.kind };
}
