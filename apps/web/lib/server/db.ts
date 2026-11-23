import { AsyncLocalStorage } from "node:async_hooks";
import { Socket } from "node:net";
import { drizzle } from "drizzle-orm/node-postgres";
import { Pool } from "pg";
import * as schema from "../../../../packages/database/src/index";
import { ConfigurationError } from "./config-error";
type RequestDatabase = {
  pool?: Pool;
  db?: ReturnType<typeof drizzle<typeof schema>>;
};
const requestDatabase = new AsyncLocalStorage<RequestDatabase>();
let localPool: Pool | undefined;
export async function getDatabase() {
  const request = requestDatabase.getStore();
  if (request?.db) return request.db;
  let connectionString = process.env.DATABASE_URL;
  const usingHyperdrive = !connectionString;
  if (!connectionString) {
    const { getCloudflareContext } = await import("@opennextjs/cloudflare");
    const { env } = await getCloudflareContext({ async: true });
    connectionString = (
      env as unknown as { HYPERDRIVE?: { connectionString: string } }
    ).HYPERDRIVE?.connectionString;
  }
  if (!connectionString)
    throw new ConfigurationError(
      "config.database_url",
      "PostgreSQL is not configured",
    );
  if (!request && !process.env.DATABASE_URL)
    throw new Error("Hyperdrive database access requires a request scope");
  const pool = request
    ? new Pool({
        connectionString,
        // Hyperdrive handles upstream TLS. Native nodejs_compat sockets avoid
        // pg-cloudflare's pending-reader failure during request pool teardown.
        ...(usingHyperdrive ? { stream: () => new Socket() } : {}),
        max: 5,
        connectionTimeoutMillis: 5000,
        idleTimeoutMillis: 10000,
      })
    : (localPool ??= new Pool({
        connectionString,
        max: 5,
        connectionTimeoutMillis: 5000,
        idleTimeoutMillis: 10000,
      }));
  const db = drizzle(pool, { schema });
  if (request) {
    request.pool = pool;
    request.db = db;
  }
  return db;
}
export type Database = Awaited<ReturnType<typeof getDatabase>>;
export async function withDatabase<T>(callback: () => Promise<T>): Promise<T> {
  const scope: RequestDatabase = {};
  return requestDatabase.run(scope, async () => {
    try {
      return await callback();
    } finally {
      await scope.pool?.end();
    }
  });
}
export async function closeDatabase() {
  await localPool?.end();
  localPool = undefined;
}
