import { migrateAll } from "./migrate-all";
if (!process.env.DATABASE_URL)
  throw new Error("Set DATABASE_URL explicitly before running migrations");
await migrateAll(process.env.DATABASE_URL);
console.log("PostgreSQL core and proposal migrations applied");
