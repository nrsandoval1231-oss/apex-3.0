/**
 * Deletes expired automation claim receipts (the replay cache for signed claim requests).
 *
 *   pnpm --filter @apex/web db:purge-automation-receipts -- --days 30            (dry run)
 *   pnpm --filter @apex/web db:purge-automation-receipts -- --days 30 --apply
 *
 * Optional: --batch <n> sets the batch size (default 500, max 5000); --tenant <uuid> limits the run.
 * Requires an explicit DATABASE_URL. --apply must run as a PostgreSQL principal that is a member of
 * apex_automation_receipt_purger (the database refuses the delete for any other role, including the
 * runtime role). --days must be at least 1: see lib/server/automation-receipts.ts for why.
 */
import { drizzle } from "drizzle-orm/node-postgres";
import { Pool } from "pg";
import { purgeAutomationClaimReceipts } from "../lib/server/automation-receipts";

function option(args: string[], name: string) {
  const index = args.indexOf(name);
  if (index === -1) return undefined;
  const value = args[index + 1];
  if (!value || value.startsWith("--")) throw new Error(`${name} requires a value`);
  return value;
}

function whole(name: string, value: string | undefined, fallback?: number) {
  if (value === undefined) {
    if (fallback === undefined) throw new Error(`${name} is required`);
    return fallback;
  }
  if (!/^\d+$/.test(value)) throw new Error(`${name} must be a whole number`);
  return Number(value);
}

async function main() {
  const args = process.argv.slice(2).filter((arg) => arg !== "--");
  if (!process.env.DATABASE_URL)
    throw new Error("Set DATABASE_URL explicitly before purging automation receipts");
  const apply = args.includes("--apply");
  const olderThanDays = whole("--days", option(args, "--days"));
  const batchSize = whole("--batch", option(args, "--batch"), 500);
  const tenant = option(args, "--tenant");
  if (tenant !== undefined && !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/.test(tenant))
    throw new Error("--tenant must be a lowercase UUID");
  const pool = new Pool({ connectionString: process.env.DATABASE_URL });
  try {
    console.log(
      apply
        ? "APPLY mode: expired claim receipts will be deleted."
        : "Dry run: nothing will be deleted. Re-run with --apply to delete.",
    );
    const result = await purgeAutomationClaimReceipts(drizzle(pool), {
      olderThanDays,
      batchSize,
      apply,
      tenantId: tenant,
    });
    console.log(JSON.stringify(result, null, 2));
  } finally {
    await pool.end();
  }
}

main().catch((error) => {
  console.error(error instanceof Error ? error.message : error);
  process.exitCode = 1;
});
