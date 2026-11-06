import { pgTable, text, timestamp, boolean, integer, bigint, jsonb, uniqueIndex, unique, primaryKey, check, foreignKey } from "drizzle-orm/pg-core";
import { sql } from "drizzle-orm";

const date = (name: string) => timestamp(name, { withTimezone: true, mode: "date" });
export const user = pgTable("auth_user", {
  id: text("id").primaryKey(), name: text("name").notNull(), email: text("email").notNull().unique(),
  emailVerified: boolean("email_verified").notNull().default(false), image: text("image"),
  createdAt: date("created_at").notNull().defaultNow(), updatedAt: date("updated_at").notNull().defaultNow(),
});
export const session = pgTable("auth_session", {
  id: text("id").primaryKey(), token: text("token").notNull().unique(), expiresAt: date("expires_at").notNull(),
  createdAt: date("created_at").notNull().defaultNow(), updatedAt: date("updated_at").notNull().defaultNow(),
  ipAddress: text("ip_address"), userAgent: text("user_agent"), userId: text("user_id").notNull().references(() => user.id, { onDelete: "cascade" }),
});
export const account = pgTable("auth_account", {
  id: text("id").primaryKey(), accountId: text("account_id").notNull(), providerId: text("provider_id").notNull(),
  userId: text("user_id").notNull().references(() => user.id, { onDelete: "cascade" }),
  accessToken: text("access_token"), refreshToken: text("refresh_token"), idToken: text("id_token"),
  accessTokenExpiresAt: date("access_token_expires_at"), refreshTokenExpiresAt: date("refresh_token_expires_at"),
  scope: text("scope"), password: text("password"),
  createdAt: date("created_at").notNull().defaultNow(), updatedAt: date("updated_at").notNull().defaultNow(),
}, t => [uniqueIndex("auth_provider_account").on(t.providerId, t.accountId)]);
export const verification = pgTable("auth_verification", {
  id: text("id").primaryKey(), identifier: text("identifier").notNull(), value: text("value").notNull(), expiresAt: date("expires_at").notNull(),
  createdAt: date("created_at").notNull().defaultNow(), updatedAt: date("updated_at").notNull().defaultNow(),
});
export const rateLimit = pgTable("auth_rate_limit", {
  id: text("id").primaryKey(), key: text("key").notNull().unique(), count: integer("count").notNull(),
  lastRequest: bigint("last_request", { mode: "number" }).notNull(),
});
export const staff = pgTable("staff", {
  userId: text("user_id").primaryKey().references(() => user.id), role: text("role").notNull(), active: boolean("active").notNull().default(true),
}, t => [check("staff_role", sql`${t.role} in ('owner','office','sales','field')`)]);
export const customers = pgTable("customers", {
  id: text("id").primaryKey(), name: text("name").notNull(), email: text("email").notNull(), phone: text("phone").notNull(),
  ownerId: text("owner_id").notNull().references(() => user.id), createdAt: date("created_at").notNull().defaultNow(),
});
export const properties = pgTable("properties", {
  id: text("id").primaryKey(), customerId: text("customer_id").notNull().references(() => customers.id), address: text("address").notNull(),
});
export const leads = pgTable("leads", {
  id: text("id").primaryKey(), propertyId: text("property_id").notNull().references(() => properties.id), title: text("title").notNull(),
  source: text("source").notNull(), consent: boolean("consent").notNull(), status: text("status").notNull().default("accepted"),
  nextAction: text("next_action").notNull(), followUp: date("follow_up").notNull(), createdAt: date("created_at").notNull().defaultNow(),
}, t => [check("lead_status", sql`${t.status} in ('accepted','qualified','signed')`)]);
export const opportunities = pgTable("opportunities", {
  id: text("id").primaryKey(), leadId: text("lead_id").notNull().unique().references(() => leads.id),
  version: integer("version").notNull().default(0), createdAt: date("created_at").notNull().defaultNow(),
});
export const proposals = pgTable("proposal_versions", {
  id: text("id").primaryKey(), opportunityId: text("opportunity_id").notNull().references(() => opportunities.id),
  version: integer("version").notNull(), amountCents: integer("amount_cents").notNull(), basis: text("basis").notNull(),
  issuedBy: text("issued_by").notNull().references(() => user.id), createdAt: date("created_at").notNull().defaultNow(),
}, t => [uniqueIndex("proposal_version_number").on(t.opportunityId, t.version), unique("proposal_identity").on(t.id, t.opportunityId), check("proposal_positive", sql`${t.amountCents} > 0`)]);
export const projects = pgTable("projects", {
  id: text("id").primaryKey(), opportunityId: text("opportunity_id").notNull().unique().references(() => opportunities.id),
  proposalId: text("proposal_id").notNull().unique().references(() => proposals.id),
  acceptanceReference: text("acceptance_reference").notNull(), acceptedAt: date("accepted_at").notNull(),
  recordedBy: text("recorded_by").notNull().references(() => user.id), status: text("status").notNull().default("active"),
  createdAt: date("created_at").notNull().defaultNow(),
}, t => [foreignKey({ name: "project_exact_proposal", columns: [t.proposalId, t.opportunityId], foreignColumns: [proposals.id, proposals.opportunityId] })]);
export const auditEvents = pgTable("audit_events", {
  id: text("id").primaryKey(), actorId: text("actor_id").notNull().references(() => user.id),
  action: text("action").notNull(), entityId: text("entity_id").notNull(), reason: text("reason").notNull(),
  createdAt: date("created_at").notNull().defaultNow(),
});
export const commands = pgTable("pipeline_commands", {
  actorId: text("actor_id").notNull().references(() => user.id), key: text("key").notNull(), digest: text("digest").notNull(),
  result: jsonb("result").$type<{ id: string }>().notNull(), createdAt: date("created_at").notNull().defaultNow(),
}, t => [primaryKey({ columns: [t.actorId, t.key] })]);
