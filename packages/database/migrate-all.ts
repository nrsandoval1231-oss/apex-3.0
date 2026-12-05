import { Pool } from "pg";
import { drizzle } from "drizzle-orm/node-postgres";
import { migrate } from "drizzle-orm/node-postgres/migrator";
import { fileURLToPath } from "node:url";

/**
 * Applies both migration streams (core, then proposals) to the database at
 * `url`. Shared by the `migrate.ts` CLI and the Vitest global setup, which
 * migrates a template database once and clones it per worker.
 */
export async function migrateAll(url: string): Promise<void> {
  const pool = new Pool({ connectionString: url });
  try {
    await migrate(drizzle(pool), {
      migrationsFolder: fileURLToPath(new URL("./migrations", import.meta.url)),
    });
    await migrate(drizzle(pool), {
      migrationsFolder: fileURLToPath(
        new URL("./proposal-migrations", import.meta.url),
      ),
      migrationsTable: "__drizzle_proposal_migrations",
    });
  } finally {
    await pool.end();
  }
}
