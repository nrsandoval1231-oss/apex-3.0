import { Pool } from "pg";
import { drizzle } from "drizzle-orm/node-postgres";
import { provisionWorkspace, type ProvisioningRole } from "./src/provisioning";
import * as schema from "./src/schema";

function required(name: string) {
  const value = process.env[name];
  if (!value) throw new Error("missing");
  return value;
}

async function main() {
  if (process.env.APEX_ALLOW_WORKSPACE_PROVISIONING !== "1")
    throw new Error("disabled");
  const connectionString = required("DATABASE_URL");
  const role = required("APEX_PROVISION_ROLE");
  if (role !== "admin" && role !== "manager") throw new Error("invalid");
  const input = {
    tenantId: required("APEX_PROVISION_TENANT_ID"),
    tenantName: required("APEX_PROVISION_TENANT_NAME"),
    email: required("APEX_PROVISION_EMAIL"),
    personName: required("APEX_PROVISION_PERSON_NAME"),
    role: role as ProvisioningRole,
    password: required("APEX_PROVISION_PASSWORD"),
  };
  const pool = new Pool({
    connectionString,
    max: 1,
    connectionTimeoutMillis: 5000,
  });
  try {
    const result = await provisionWorkspace(drizzle(pool, { schema }), input);
    console.log(JSON.stringify(result));
  } finally {
    await pool.end();
  }
}

main().catch(() => {
  // Keep database details, email addresses, and secret values out of CLI output.
  console.error(
    "Workspace provisioning failed. Check the explicit gate and configured inputs.",
  );
  process.exitCode = 1;
});
