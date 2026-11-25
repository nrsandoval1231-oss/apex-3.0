/**
 * Redacts one person's personal data from CRM intake records (an erasure request).
 *
 *   tsx scripts/redact-crm-personal-data.ts --tenant <uuid> --email <address> --reference <ticket>          (dry run)
 *   tsx scripts/redact-crm-personal-data.ts --tenant <uuid> --lead <uuid> --reference <ticket> --apply
 *
 * Select the person by exactly one of --email (every lead and inquiry with that address) or
 * --lead (that opportunity only). --reference is recorded in the audit activity, so use a ticket
 * id, never personal data. Requires an explicit DATABASE_URL. --apply must run as a PostgreSQL
 * principal with inherited membership in apex_crm_redactor (the database refuses the redaction
 * for any other role, including the runtime role). See lib/server/crm-redaction.ts for exactly
 * what is changed and what is kept.
 */
import { drizzle } from "drizzle-orm/node-postgres";
import { Pool } from "pg";
import { redactCrmPersonalData } from "../lib/server/crm-redaction";

function option(args: string[], name: string) {
  const index = args.indexOf(name);
  if (index === -1) return undefined;
  const value = args[index + 1];
  if (!value || value.startsWith("--"))
    throw new Error(`${name} requires a value`);
  return value;
}

async function main() {
  const args = process.argv.slice(2).filter((arg) => arg !== "--");
  if (!process.env.DATABASE_URL)
    throw new Error("Set DATABASE_URL explicitly before redacting CRM records");
  const apply = args.includes("--apply");
  const tenantId = option(args, "--tenant");
  const reference = option(args, "--reference");
  if (!tenantId) throw new Error("--tenant is required");
  if (!reference) throw new Error("--reference is required");
  const pool = new Pool({ connectionString: process.env.DATABASE_URL });
  try {
    console.log(
      apply
        ? "APPLY mode: the selected personal data will be redacted. This cannot be undone."
        : "Dry run: nothing will be changed. Re-run with --apply to redact.",
    );
    const result = await redactCrmPersonalData(
      drizzle(pool),
      {
        tenantId,
        email: option(args, "--email"),
        leadId: option(args, "--lead"),
        reference,
      },
      { apply },
    );
    console.log(JSON.stringify(result, null, 2));
    if (result.customersRetained.length)
      console.log(
        "Some linked customers are kept because projects, proposals or other leads depend on them; review them manually.",
      );
  } finally {
    await pool.end();
  }
}

main().catch((error) => {
  // Surface the database guard's explanation, never the SQL text or parameters.
  const cause = (error as { cause?: { message?: string } })?.cause?.message;
  console.error(cause ?? (error instanceof Error ? error.message : error));
  process.exitCode = 1;
});
