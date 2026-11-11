import { Pool } from "pg";
import { drizzle } from "drizzle-orm/node-postgres";
import { migrate } from "drizzle-orm/node-postgres/migrator";
import { fileURLToPath } from "node:url";
if (!process.env.DATABASE_URL)
  throw new Error("Set DATABASE_URL explicitly before running migrations");
const pool = new Pool({ connectionString: process.env.DATABASE_URL });
try {
  await migrate(drizzle(pool), {
    migrationsFolder: fileURLToPath(new URL("./migrations", import.meta.url)),
  });
  await migrate(drizzle(pool), {
    migrationsFolder: fileURLToPath(new URL("./proposal-migrations", import.meta.url)),
    migrationsTable: "__drizzle_proposal_migrations",
  });
  console.log("PostgreSQL core and proposal migrations applied");
} finally {
  await pool.end();
}
