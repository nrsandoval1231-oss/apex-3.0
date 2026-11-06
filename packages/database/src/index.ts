import postgres from "postgres";
import { drizzle } from "drizzle-orm/postgres-js";
import * as schema from "./schema";

export function connect(url: string) {
  if (!url) throw new Error("DATABASE_URL is required. No in-memory fallback is allowed.");
  const client = postgres(url, { max: 5, prepare: false });
  return { db: drizzle(client, { schema }), client };
}
export type Database = ReturnType<typeof connect>["db"];
export * from "./schema";
