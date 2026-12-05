// Vitest setup file: database integration tests must never pass by skipping.
//
// The lib/server/*.integration.test.ts files skip themselves when DATABASE_URL
// is unset, which used to leave `pnpm test` green without running them. This
// file runs before every test file: when an integration file is collected
// without DATABASE_URL it fails that file with a clear message, unless the
// caller opted out explicitly with APEX_SKIP_DB_TESTS=1.
import { expect, inject } from "vitest";
import { databaseTestsOptedOut } from "./vitest-database-policy";

declare module "vitest" {
  interface ProvidedContext {
    apexWorkerDatabaseUrls: string[];
  }
}

// Each Vitest worker (fork) has its own database cloned from a migrated
// template by tests/vitest-global-setup.ts. VITEST_POOL_ID is the 1-based
// worker slot, at most maxWorkers. Never fall back to the shared database.
const workerUrls = inject("apexWorkerDatabaseUrls");
if (workerUrls && workerUrls.length > 0) {
  const poolId = Number(process.env.VITEST_POOL_ID);
  const url = workerUrls[poolId - 1];
  if (!Number.isInteger(poolId) || !url)
    throw new Error(
      `VITEST_POOL_ID '${process.env.VITEST_POOL_ID}' has no per-worker database (${workerUrls.length} were created)`,
    );
  process.env.DATABASE_URL = url;
}

const testPath = expect.getState().testPath ?? "";
const isIntegrationFile = /\.integration\.test\.[cm]?[jt]s$/.test(testPath);

if (isIntegrationFile && !process.env.DATABASE_URL) {
  const file = testPath.split(/[\\/]/).pop();
  if (databaseTestsOptedOut()) {
    console.warn(
      `SKIPPED database integration tests in ${file}: APEX_SKIP_DB_TESTS=1 and DATABASE_URL is unset (not a full pass).`,
    );
  } else {
    throw new Error(
      `${file} is a database integration test but DATABASE_URL is unset. ` +
        "Point DATABASE_URL at a disposable local PostgreSQL database " +
        "(see .env.example), or set APEX_SKIP_DB_TESTS=1 to skip the " +
        "database tests explicitly.",
    );
  }
}
