import { connect } from "@apex/database";
import { provisionStaff } from "../lib/staff-admin";
async function main() {
  const { db, client } = connect(process.env.DATABASE_URL ?? "");
  try {
    await provisionStaff(db, { email: process.env.APEX_STAFF_EMAIL, name: process.env.APEX_STAFF_NAME,
      password: process.env.APEX_STAFF_PASSWORD, role: process.env.APEX_STAFF_ROLE });
    console.log("Staff account provisioned. Password is never printed.");
  } finally { await client.end(); }
}
main().catch(() => { console.error("Provisioning failed. Check required environment inputs and duplicate email."); process.exitCode = 1; });
