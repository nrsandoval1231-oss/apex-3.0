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
// Only ever used outside a Worker (Node scripts, tests, `next dev`).
let localPool: Pool | undefined;
// workerd sets this user agent; Node never does.
export function isWorkerRuntime() {
  return (
    typeof navigator !== "undefined" &&
    navigator.userAgent === "Cloudflare-Workers"
  );
}
async function hyperdriveConnectionString(): Promise<string | undefined> {
  const { getCloudflareContext } = await import("@opennextjs/cloudflare");
  const { env } = await getCloudflareContext({ async: true });
  return (env as unknown as { HYPERDRIVE?: { connectionString?: string } })
    .HYPERDRIVE?.connectionString;
}
// Connection selection:
//  - On a Worker the HYPERDRIVE binding always wins when present, even if a
//    DATABASE_URL variable is also configured, so application traffic never
//    bypasses Hyperdrive by accident. DATABASE_URL is only a fallback there.
//  - Off a Worker, DATABASE_URL is used; Hyperdrive is tried only without it.
//  - On a Worker a pool is created per request scope and closed when the scope
//    ends. A module-global pool is never created or reused there: Workers must
//    not share I/O objects across requests, so access outside withDatabase fails.
export async function getDatabase() {
  const request = requestDatabase.getStore();
  if (request?.db) return request.db;
  const worker = isWorkerRuntime();
  let connectionString: string | undefined;
  let usingHyperdrive = false;
  if (worker || !process.env.DATABASE_URL) {
    connectionString = await hyperdriveConnectionString();
    usingHyperdrive = Boolean(connectionString);
  }
  connectionString ??= process.env.DATABASE_URL;
  if (!connectionString)
    throw new ConfigurationError(
      "config.database_url",
      "PostgreSQL is not configured",
    );
  if (!request && (worker || usingHyperdrive))
    throw new Error("Worker database access requires a request scope");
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
