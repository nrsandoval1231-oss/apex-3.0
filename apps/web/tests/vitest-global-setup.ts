// Vitest global setup.
//
// 1. Announces an explicit database-test opt-out once per run.
// 2. Gives every Vitest worker its own database. Test files run in parallel and
//    some take table-level locks (TRUNCATE) or run long transactions, so a
//    shared database deadlocks (40P01). A template database is migrated once
//    and cloned per worker; tests/vitest-database-guard.ts points each worker
//    at its clone through the provided `apexWorkerDatabaseUrls`.
import { randomBytes } from "node:crypto";
import { Client } from "pg";
import type { TestProject } from "vitest/node";
import { migrateAll } from "../../../packages/database/migrate-all";
import { databaseTestsOptedOut } from "./vitest-database-policy";

declare module "vitest" {
  interface ProvidedContext {
    apexWorkerDatabaseUrls: string[];
  }
}

const quote = (name: string) => `"${name}"`;
const withDatabase = (base: string, name: string) => {
  const url = new URL(base);
  url.pathname = `/${name}`;
  return url.toString();
};
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

async function withAdmin<T>(url: string, fn: (c: Client) => Promise<T>) {
  const client = new Client({ connectionString: url });
  await client.connect();
  try {
    return await fn(client);
  } finally {
    await client.end().catch(() => undefined);
  }
}

export default async function setup(project: TestProject) {
  const baseUrl = process.env.DATABASE_URL;
  if (databaseTestsOptedOut() && !baseUrl) {
    const banner = [
      "################################################################",
      "# APEX_SKIP_DB_TESTS=1: DATABASE INTEGRATION TESTS ARE SKIPPED",
      "# (lib/server/*.integration.test.ts). This is NOT a full pass.",
      "################################################################",
    ].join("\n");
    console.warn(banner);
    return () => console.warn(banner);
  }
  if (!baseUrl) return;

  const workers = Math.max(1, Number(project.config.maxWorkers) || 1);
  const prefix = `apex_vt_${randomBytes(4).toString("hex")}`;
  const template = `${prefix}_tpl`;
  const names = Array.from({ length: workers }, (_, i) => `${prefix}_${i + 1}`);
  const urls = names.map((name) => withDatabase(baseUrl, name));

  const dropAll = async () => {
    await withAdmin(baseUrl, async (admin) => {
      for (const name of [...names, template])
        await admin.query(`drop database if exists ${quote(name)} with (force)`);
    });
  };

  try {
    await withAdmin(baseUrl, (admin) =>
      admin.query(`create database ${quote(template)}`),
    );
  } catch (error) {
    throw new Error(
      `Could not create the Vitest template database ${template}: ${String((error as Error).message).split("\n")[0]}. ` +
        "Each Vitest worker needs its own database, so the DATABASE_URL role needs CREATEDB " +
        "(ALTER ROLE <user> CREATEDB) on the disposable server.",
    );
  }
  try {
    await migrateAll(withDatabase(baseUrl, template));
    await withAdmin(baseUrl, async (admin) => {
      for (const name of names) {
        // CREATE DATABASE ... TEMPLATE needs the template to have no sessions;
        // the migration pool's backends may take a moment to disconnect.
        for (let attempt = 0; ; attempt++) {
          try {
            await admin.query(
              `create database ${quote(name)} template ${quote(template)}`,
            );
            break;
          } catch (error) {
            const code = (error as { code?: string }).code;
            if (code === "55006" && attempt < 50) {
              await sleep(200);
              continue;
            }
            throw error;
          }
        }
      }
    });
  } catch (error) {
    await dropAll().catch(() => undefined);
    throw new Error(
      `Could not prepare per-worker Vitest databases from ${template}: ${String((error as Error).message).split("\n")[0]}. ` +
        "The DATABASE_URL role needs CREATEDB (ALTER ROLE <user> CREATEDB).",
    );
  }

  project.provide("apexWorkerDatabaseUrls", urls);
  return dropAll;
}
