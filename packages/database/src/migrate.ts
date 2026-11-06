import { migrate } from "drizzle-orm/postgres-js/migrator";
import { connect } from "./index";
const { db, client } = connect(process.env.DATABASE_URL ?? "");
try { await migrate(db, { migrationsFolder: new URL("../migrations", import.meta.url).pathname }); }
finally { await client.end(); }
