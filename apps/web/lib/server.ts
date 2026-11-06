import { connect } from "@apex/database";
import { createAuth } from "./session";
let connection: ReturnType<typeof connect> | undefined;
let auth: ReturnType<typeof createAuth> | undefined;
export function database() {
  connection ??= connect(process.env.DATABASE_URL ?? "");
  return connection.db;
}
export function authentication() {
  auth ??= createAuth(database(), process.env.BETTER_AUTH_SECRET ?? "", process.env.BETTER_AUTH_URL ?? "");
  return auth;
}
