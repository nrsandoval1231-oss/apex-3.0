import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const binding = { connectionString: "postgres://hyperdrive.invalid:5432/apex" };
let env: Record<string, unknown> = { HYPERDRIVE: binding };
vi.mock("@opennextjs/cloudflare", () => ({
  getCloudflareContext: async () => ({ env }),
}));

const { getDatabase, withDatabase, closeDatabase, isWorkerRuntime } =
  await import("./db");

type Client = {
  $client: { options: { connectionString: string }; ended: boolean };
};
const client = (db: unknown) => (db as Client).$client;

describe("database connection selection", () => {
  const saved = process.env.DATABASE_URL;
  beforeEach(() => {
    env = { HYPERDRIVE: binding };
    process.env.DATABASE_URL = "postgres://direct.invalid:5432/apex";
  });
  afterEach(async () => {
    vi.unstubAllGlobals();
    if (saved === undefined) delete process.env.DATABASE_URL;
    else process.env.DATABASE_URL = saved;
    await closeDatabase();
  });
  const onWorker = () =>
    vi.stubGlobal("navigator", { userAgent: "Cloudflare-Workers" });

  it("detects the Workers runtime only from the workerd user agent", () => {
    expect(isWorkerRuntime()).toBe(false);
    onWorker();
    expect(isWorkerRuntime()).toBe(true);
  });

  it("prefers the Hyperdrive binding on a Worker even when DATABASE_URL is set", async () => {
    onWorker();
    await withDatabase(async () => {
      expect(client(await getDatabase()).options.connectionString).toBe(
        binding.connectionString,
      );
    });
  });

  it("falls back to DATABASE_URL on a Worker only without a binding", async () => {
    onWorker();
    env = {};
    await withDatabase(async () => {
      expect(client(await getDatabase()).options.connectionString).toBe(
        process.env.DATABASE_URL,
      );
    });
  });

  it("never creates or reuses a module-global pool on a Worker", async () => {
    onWorker();
    await expect(getDatabase()).rejects.toThrow(/request scope/);
    env = {};
    await expect(getDatabase()).rejects.toThrow(/request scope/);
    const pools: Client["$client"][] = [];
    for (let i = 0; i < 2; i++)
      await withDatabase(async () => {
        const db = await getDatabase();
        // Reused within one request scope...
        expect(await getDatabase()).toBe(db);
        pools.push(client(db));
      });
    // ...but never across requests, and each request's pool is closed.
    expect(pools[0]).not.toBe(pools[1]);
    expect(pools.every((pool) => pool.ended)).toBe(true);
  });

  it("keeps the DATABASE_URL pool for Node scripts and tests", async () => {
    const first = client(await getDatabase());
    expect(first.options.connectionString).toBe(process.env.DATABASE_URL);
    expect(client(await getDatabase())).toBe(first);
  });
});
