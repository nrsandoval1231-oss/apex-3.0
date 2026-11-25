import { signAutomationBody } from "../apps/web/lib/automation";
import {
  AutomationHttpError,
  runOneAutomationJob,
  type AutomationCommand,
} from "../apps/web/lib/automation-runner";

const secret = process.env.APEX_AUTOMATION_HMAC_SECRET;
const configuredOrigin =
  process.env.APEX_AUTOMATION_ORIGIN ?? "http://127.0.0.1:3000";
const workerId = process.env.APEX_AUTOMATION_WORKER_ID ?? "apex-local-worker";
if (!secret || secret.length < 32)
  throw new Error(
    "APEX_AUTOMATION_HMAC_SECRET must be configured with at least 32 characters",
  );
if (!/^[a-zA-Z0-9._-]{1,80}$/.test(workerId))
  throw new Error("APEX_AUTOMATION_WORKER_ID contains unsupported characters");

const origin = new URL(configuredOrigin);
if (
  origin.protocol !== "http:" ||
  !["127.0.0.1", "localhost", "[::1]"].includes(origin.hostname) ||
  origin.username ||
  origin.password ||
  origin.pathname !== "/" ||
  origin.search ||
  origin.hash
) {
  throw new Error(
    "APEX_AUTOMATION_ORIGIN must be a loopback HTTP origin, such as http://127.0.0.1:3000",
  );
}

async function post(command: AutomationCommand): Promise<{
  job?: {
    id: string;
    kind: string;
    payload: Record<string, unknown>;
    lease_token: string;
  } | null;
}> {
  const body = JSON.stringify(command);
  const timestamp = String(Date.now());
  const signature = await signAutomationBody(secret!, timestamp, body);
  const response = await fetch(new URL("/api/automation/jobs", origin), {
    method: "POST",
    redirect: "error",
    headers: {
      "content-type": "application/json",
      "x-apex-timestamp": timestamp,
      "x-apex-signature": signature,
    },
    body,
  });
  const result = (await response.json().catch(() => ({}))) as {
    job?: {
      id: string;
      kind: string;
      payload: Record<string, unknown>;
      lease_token: string;
    } | null;
    error?: string;
  };
  // A typed error lets the runner retry only transient failures (5xx, 408, 429), never a 4xx refusal.
  if (!response.ok)
    throw new AutomationHttpError(
      response.status,
      `Automation contract returned HTTP ${response.status}: ${result.error ?? "request failed"}`,
    );
  return result;
}

const receipt = await runOneAutomationJob(post, workerId);
if (receipt.status === "idle") console.log("No automation job is available.");
else console.log(`Job ${receipt.jobId} (${receipt.kind}) ${receipt.status}.`);
