import assert from "node:assert/strict";
import { Pool, type QueryResult } from "pg";
import { signAutomationBody } from "../lib/automation";
import {
  runOneAutomationJob,
  type AutomationCommand,
} from "../lib/automation-runner";

async function main() {
  assert.equal(
    process.env.APEX_ALLOW_DEV_FIXTURES,
    "1",
    "Opt into disposable local fixtures",
  );
  const origin = new URL(
    process.env.APEX_AUTOMATION_ORIGIN ?? "http://127.0.0.1:3100",
  );
  const database = new URL(process.env.DATABASE_URL ?? "postgres://invalid");
  const tenantId = process.env.APEX_AUTOMATION_TENANT_ID;
  const secret = process.env.APEX_AUTOMATION_HMAC_SECRET;
  assert(
    origin.protocol === "http:" &&
      ["127.0.0.1", "localhost", "[::1]"].includes(origin.hostname) &&
      !origin.username &&
      !origin.password &&
      !origin.search &&
      !origin.hash &&
      origin.pathname === "/",
    "Use a loopback HTTP origin",
  );
  assert(
    ["postgres:", "postgresql:"].includes(database.protocol) &&
      ["127.0.0.1", "localhost", "[::1]"].includes(database.hostname) &&
      !database.search,
    "Use a local PostgreSQL URL without driver overrides",
  );
  assert.equal(
    tenantId,
    "55555555-5555-4555-8555-555555555555",
    "Use the dedicated fictional automation fixture tenant",
  );
  assert(
    secret && secret.length >= 32,
    "Configure the local automation signing secret",
  );
  const pool = new Pool({ connectionString: database.toString() });
  async function post(command: AutomationCommand | Record<string, unknown>) {
    const body = JSON.stringify(command),
      timestamp = String(Date.now());
    const response = await fetch(new URL("/api/automation/jobs", origin), {
      method: "POST",
      redirect: "error",
      headers: {
        "content-type": "application/json",
        "x-apex-timestamp": timestamp,
        "x-apex-signature": await signAutomationBody(secret!, timestamp, body),
      },
      body,
    });
    const result = await response.json();
    assert.equal(
      response.status,
      200,
      `Signed local contract failed with HTTP ${response.status}`,
    );
    return result;
  }
  try {
    await pool.query(
      "INSERT INTO tenants(id,name) VALUES ($1,'Fictional local release automation') ON CONFLICT DO NOTHING",
      [tenantId],
    );
    const monday = new Date();
    monday.setUTCDate(monday.getUTCDate() - ((monday.getUTCDay() + 6) % 7));
    const fixtures = [
      {
        kind: "weekly_planning",
        payload: { weekStarting: monday.toISOString().slice(0, 10) },
        type: "weekly_cadence",
        status: "succeeded",
      },
      {
        kind: "production",
        payload: {
          division: "designer-pools",
          format: "carousel",
          topic: "Fictional family gathering concept",
        },
        type: "static_concept_art",
        status: "succeeded",
      },
      {
        kind: "quality_review",
        payload: {
          creative: {
            headline: "Guaranteed results: 40% growth",
            caption: "Fictional quality rejection fixture",
            brief: "A post concept",
            format: "post",
          },
        },
        type: "quality_review",
        status: "succeeded",
      },
      {
        kind: "performance_snapshot",
        payload: {},
        type: null,
        status: "failed",
      },
    ];
    for (const fixture of fixtures) {
      const pending: QueryResult<{ id: string }> = await pool.query<{
        id: string;
      }>(
        "SELECT id FROM automation_jobs WHERE tenant_id=$1 AND (status='queued' OR status='running')",
        [tenantId],
      );
      assert.equal(
        pending.rowCount,
        0,
        "Do not claim unrelated work in the fixture tenant",
      );
      const queued = await post({
        action: "enqueue",
        idempotencyKey: crypto.randomUUID(),
        kind: fixture.kind,
        payload: fixture.payload,
      });
      const receipt = await runOneAutomationJob(
        post,
        `local-smoke-${crypto.randomUUID()}`,
      );
      assert(
        receipt.status !== "idle",
        "The enqueued fixture must be claimable",
      );
      assert.equal(receipt.jobId, queued.job.id);
      assert.equal(receipt.status, fixture.status);
      type SavedJob = {
        status: string;
        result: Record<string, unknown> | null;
        error: string | null;
      };
      const saved: SavedJob = (
        await pool.query<SavedJob>(
          "SELECT status,result,error FROM automation_jobs WHERE tenant_id=$1 AND id=$2",
          [tenantId, queued.job.id],
        )
      ).rows[0];
      assert.equal(saved.status, fixture.status);
      if (fixture.type) {
        assert(saved.result);
        assert.equal(saved.result.type, fixture.type);
      }
      if (fixture.kind === "production") {
        assert(saved.result && Array.isArray(saved.result.artwork));
        assert.equal(saved.result.artwork.length, 3);
        assert(
          saved.result.artwork.every(
            (svg: unknown) =>
              typeof svg === "string" &&
              svg.includes("Concept illustration") &&
              !svg.includes("<script>"),
          ),
        );
      }
      if (fixture.kind === "quality_review") {
        assert(saved.result);
        assert.equal(saved.result.valid, false);
      }
      if (fixture.kind === "performance_snapshot")
        assert.match(saved.error ?? "", /not configured/);
      console.log(
        `${fixture.kind}: real loopback execution and PostgreSQL receipt PASS (${fixture.status})`,
      );
    }
  } finally {
    await pool.end();
  }
}
void main().catch(() => {
  console.error(
    "Local automation smoke failed; inspect the local fixture API/database without printing secrets.",
  );
  process.exitCode = 1;
});
