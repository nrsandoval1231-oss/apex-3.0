import {
  pgTable,
  text,
  timestamp,
  boolean,
  uuid,
  date,
  unique,
  foreignKey,
  check,
  index,
  integer,
  bigint,
  uniqueIndex,
  jsonb,
} from "drizzle-orm/pg-core";
import { sql } from "drizzle-orm";
export const user = pgTable("user", {
  id: text("id").primaryKey(),
  name: text("name").notNull(),
  email: text("email").notNull().unique(),
  emailVerified: boolean("email_verified").notNull().default(false),
  image: text("image"),
  // Maintained by Better Auth's twoFactor plugin; true only after a TOTP
  // enrollment has been verified with a code from the authenticator.
  twoFactorEnabled: boolean("two_factor_enabled").notNull().default(false),
  createdAt: timestamp("created_at", { withTimezone: true })
    .notNull()
    .defaultNow(),
  updatedAt: timestamp("updated_at", { withTimezone: true })
    .notNull()
    .defaultNow(),
});
export const session = pgTable("session", {
  id: text("id").primaryKey(),
  expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
  token: text("token").notNull().unique(),
  createdAt: timestamp("created_at", { withTimezone: true })
    .notNull()
    .defaultNow(),
  updatedAt: timestamp("updated_at", { withTimezone: true })
    .notNull()
    .defaultNow(),
  ipAddress: text("ip_address"),
  userAgent: text("user_agent"),
  userId: text("user_id")
    .notNull()
    .references(() => user.id, { onDelete: "cascade" }),
});
export const account = pgTable("account", {
  id: text("id").primaryKey(),
  accountId: text("account_id").notNull(),
  providerId: text("provider_id").notNull(),
  userId: text("user_id")
    .notNull()
    .references(() => user.id, { onDelete: "cascade" }),
  accessToken: text("access_token"),
  refreshToken: text("refresh_token"),
  idToken: text("id_token"),
  accessTokenExpiresAt: timestamp("access_token_expires_at", {
    withTimezone: true,
  }),
  refreshTokenExpiresAt: timestamp("refresh_token_expires_at", {
    withTimezone: true,
  }),
  scope: text("scope"),
  password: text("password"),
  createdAt: timestamp("created_at", { withTimezone: true })
    .notNull()
    .defaultNow(),
  updatedAt: timestamp("updated_at", { withTimezone: true })
    .notNull()
    .defaultNow(),
});
export const verification = pgTable("verification", {
  id: text("id").primaryKey(),
  identifier: text("identifier").notNull(),
  value: text("value").notNull(),
  expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
  createdAt: timestamp("created_at", { withTimezone: true })
    .notNull()
    .defaultNow(),
  updatedAt: timestamp("updated_at", { withTimezone: true })
    .notNull()
    .defaultNow(),
});
// Better Auth twoFactor plugin storage. `secret` and `backupCodes` hold values
// encrypted with BETTER_AUTH_SECRET; the plugin owns every write to this table.
export const twoFactor = pgTable(
  "two_factor",
  {
    id: text("id").primaryKey(),
    secret: text("secret").notNull(),
    backupCodes: text("backup_codes").notNull(),
    userId: text("user_id")
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
    verified: boolean("verified").notNull().default(true),
    failedVerificationCount: integer("failed_verification_count")
      .notNull()
      .default(0),
    lockedUntil: timestamp("locked_until", { withTimezone: true }),
  },
  (t) => [uniqueIndex("two_factor_user_id_idx").on(t.userId)],
);
// Better Auth database-backed rate limiter (one row per client-address|path key).
// Workers isolates share no memory, so the in-memory limiter cannot enforce limits.
// Global, not tenant data: it holds no workspace or customer information.
export const rateLimit = pgTable(
  "rate_limit",
  {
    id: text("id").primaryKey(),
    key: text("key").notNull().unique(),
    count: integer("count").notNull(),
    lastRequest: bigint("last_request", { mode: "number" }).notNull(),
  },
  (t) => [index("rate_limit_last_request_idx").on(t.lastRequest)],
);
export const tenants = pgTable("tenants", {
  id: uuid("id").primaryKey(),
  name: text("name").notNull(),
});
export const memberships = pgTable(
  "memberships",
  {
    tenantId: uuid("tenant_id")
      .notNull()
      .references(() => tenants.id),
    userId: text("user_id")
      .notNull()
      .unique()
      .references(() => user.id),
    role: text("role").notNull(),
  },
  (t) => [
    unique().on(t.tenantId, t.userId),
    check("membership_role", sql`${t.role} in ('admin','manager','member')`),
  ],
);
export const customers = pgTable(
  "customers",
  {
    id: uuid("id").primaryKey(),
    tenantId: uuid("tenant_id")
      .notNull()
      .references(() => tenants.id),
    name: text("name").notNull(),
  },
  (t) => [unique().on(t.tenantId, t.id)],
);
// A site where work may happen. Belongs to one customer; a customer may have several.
// normalized_key is a lowercase street+postal match key for duplicate hints (never auto-merged).
export const properties = pgTable(
  "properties",
  {
    id: uuid("id").primaryKey(),
    tenantId: uuid("tenant_id").notNull(),
    customerId: uuid("customer_id").notNull(),
    label: text("label").notNull().default(""),
    street: text("street").notNull(),
    city: text("city").notNull().default(""),
    state: text("state").notNull().default(""),
    postalCode: text("postal_code").notNull().default(""),
    normalizedKey: text("normalized_key"),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .default(sql`clock_timestamp()`),
    createdBy: text("created_by"),
  },
  (t) => [
    unique().on(t.tenantId, t.id),
    unique().on(t.tenantId, t.customerId, t.id),
    foreignKey({
      columns: [t.tenantId, t.customerId],
      foreignColumns: [customers.tenantId, customers.id],
    }),
    index("property_match").on(t.tenantId, t.normalizedKey),
    index("property_customer").on(t.tenantId, t.customerId),
    uniqueIndex("property_customer_normalized_key_unique")
      .on(t.tenantId, t.customerId, t.normalizedKey)
      .where(sql`${t.normalizedKey} is not null`),
  ],
);
export const projects = pgTable(
  "projects",
  {
    id: uuid("id").primaryKey(),
    tenantId: uuid("tenant_id")
      .notNull()
      .references(() => tenants.id),
    name: text("name").notNull(),
    customerId: uuid("customer_id"),
    address: text("address").notNull().default(""),
    location: text("location").notNull().default(""),
    projectType: text("project_type").notNull().default(""),
    division: text("division").notNull().default(""),
    status: text("status").notNull().default("planned"),
    managerId: text("manager_id"),
    plannedStart: date("planned_start"),
    plannedEnd: date("planned_end"),
    actualStart: date("actual_start"),
    actualEnd: date("actual_end"),
    description: text("description").notNull().default(""),
  },
  (t) => [
    unique().on(t.tenantId, t.id),
    foreignKey({
      columns: [t.tenantId, t.customerId],
      foreignColumns: [customers.tenantId, customers.id],
    }),
    foreignKey({
      columns: [t.tenantId, t.managerId],
      foreignColumns: [memberships.tenantId, memberships.userId],
    }),
    check(
      "project_status",
      sql`${t.status} in ('planned','active','on_hold','complete','cancelled')`,
    ),
    check(
      "project_planned_dates",
      sql`${t.plannedEnd} is null or ${t.plannedStart} is null or ${t.plannedEnd} >= ${t.plannedStart}`,
    ),
    check(
      "project_actual_dates",
      sql`${t.actualEnd} is null or ${t.actualStart} is null or ${t.actualEnd} >= ${t.actualStart}`,
    ),
  ],
);
export const milestones = pgTable(
  "milestones",
  {
    id: uuid("id").primaryKey(),
    tenantId: uuid("tenant_id").notNull(),
    projectId: uuid("project_id").notNull(),
    name: text("name").notNull(),
    plannedDate: date("planned_date"),
    completedAt: timestamp("completed_at", { withTimezone: true }),
    status: text("status").notNull().default("planned"),
    ownerId: text("owner_id"),
  },
  (t) => [
    unique().on(t.tenantId, t.projectId, t.id),
    foreignKey({
      columns: [t.tenantId, t.projectId],
      foreignColumns: [projects.tenantId, projects.id],
    }),
    foreignKey({
      columns: [t.tenantId, t.ownerId],
      foreignColumns: [memberships.tenantId, memberships.userId],
    }),
    check("milestone_status", sql`${t.status} in ('planned','complete')`),
    check(
      "milestone_completion",
      sql`(${t.status} = 'complete') = (${t.completedAt} is not null)`,
    ),
    index("milestone_deadline").on(t.tenantId, t.plannedDate),
  ],
);
export const tasks = pgTable(
  "tasks",
  {
    id: uuid("id").primaryKey(),
    tenantId: uuid("tenant_id").notNull(),
    projectId: uuid("project_id").notNull(),
    title: text("title").notNull(),
    description: text("description").notNull().default(""),
    ownerId: text("owner_id"),
    priority: text("priority").notNull().default("normal"),
    status: text("status").notNull().default("open"),
    dueDate: date("due_date"),
    completedAt: timestamp("completed_at", { withTimezone: true }),
    milestoneId: uuid("milestone_id"),
  },
  (t) => [
    foreignKey({
      columns: [t.tenantId, t.projectId],
      foreignColumns: [projects.tenantId, projects.id],
    }),
    foreignKey({
      columns: [t.tenantId, t.ownerId],
      foreignColumns: [memberships.tenantId, memberships.userId],
    }),
    foreignKey({
      columns: [t.tenantId, t.projectId, t.milestoneId],
      foreignColumns: [
        milestones.tenantId,
        milestones.projectId,
        milestones.id,
      ],
    }),
    check("task_status", sql`${t.status} in ('open','in_progress','complete')`),
    check(
      "task_priority",
      sql`${t.priority} in ('low','normal','high','urgent')`,
    ),
    check(
      "task_completion",
      sql`(${t.status} = 'complete') = (${t.completedAt} is not null)`,
    ),
    index("task_deadline").on(t.tenantId, t.dueDate),
  ],
);
export const activity = pgTable(
  "activity",
  {
    id: uuid("id").primaryKey(),
    tenantId: uuid("tenant_id").notNull(),
    projectId: uuid("project_id").notNull(),
    eventType: text("event_type").notNull(),
    actorId: text("actor_id").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    summary: text("summary").notNull(),
  },
  (t) => [
    foreignKey({
      columns: [t.tenantId, t.projectId],
      foreignColumns: [projects.tenantId, projects.id],
    }),
    foreignKey({
      columns: [t.tenantId, t.actorId],
      foreignColumns: [memberships.tenantId, memberships.userId],
    }),
    index("activity_timeline").on(t.tenantId, t.createdAt),
  ],
);

export const customerContacts = pgTable(
  "customer_contacts",
  {
    id: uuid("id").primaryKey(),
    tenantId: uuid("tenant_id").notNull(),
    customerId: uuid("customer_id").notNull(),
    normalizedEmail: text("normalized_email").notNull(),
  },
  (t) => [
    unique().on(t.tenantId, t.normalizedEmail),
    foreignKey({
      columns: [t.tenantId, t.customerId],
      foreignColumns: [customers.tenantId, customers.id],
    }),
  ],
);
export const leads = pgTable(
  "leads",
  {
    id: uuid("id").primaryKey(),
    tenantId: uuid("tenant_id")
      .notNull()
      .references(() => tenants.id),
    customerId: uuid("customer_id"),
    // The site this opportunity is for; must belong to the lead's customer.
    propertyId: uuid("property_id"),
    name: text("name").notNull(),
    email: text("email").notNull(),
    phone: text("phone").notNull().default(""),
    division: text("division").notNull(),
    serviceInterest: text("service_interest").notNull().default(""),
    details: text("details").notNull(),
    source: text("source").notNull(),
    stage: text("stage").notNull().default("new"),
    qualification: text("qualification").notNull().default("unreviewed"),
    ownerId: text("owner_id"),
    nextFollowUp: date("next_follow_up"),
    consultationDate: date("consultation_date"),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .default(sql`clock_timestamp()`),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .notNull()
      .default(sql`clock_timestamp()`),
    version: integer("version").notNull().default(1),
    duplicateKey: text("duplicate_key"),
    // Set when an operator redacted this lead's personal data (see migration 0010).
    redactedAt: timestamp("redacted_at", { withTimezone: true }),
  },
  (t) => [
    unique().on(t.tenantId, t.id),
    unique().on(t.tenantId, t.duplicateKey),
    foreignKey({
      columns: [t.tenantId, t.customerId],
      foreignColumns: [customers.tenantId, customers.id],
    }),
    foreignKey({
      columns: [t.tenantId, t.ownerId],
      foreignColumns: [memberships.tenantId, memberships.userId],
    }),
    // Same tenant and same customer: a lead can never point at another customer's site.
    foreignKey({
      name: "lead_property_fk",
      columns: [t.tenantId, t.customerId, t.propertyId],
      foreignColumns: [
        properties.tenantId,
        properties.customerId,
        properties.id,
      ],
    }),
    check(
      "lead_property_customer",
      sql`${t.propertyId} is null or ${t.customerId} is not null`,
    ),
    check(
      "lead_division",
      sql`${t.division} in ('designer-pools','concrete-coating','design-renovation')`,
    ),
    check(
      "lead_stage",
      sql`${t.stage} in ('new','contacted','qualified','consultation','proposal','won','lost')`,
    ),
    check(
      "lead_qualification",
      sql`${t.qualification} in ('unreviewed','qualified','unqualified')`,
    ),
    index("lead_follow_up").on(t.tenantId, t.nextFollowUp),
    index("lead_recent").on(t.tenantId, t.createdAt),
    // Distinct lead sources per workspace for the opportunity search filter.
    index("lead_source").on(t.tenantId, t.source),
  ],
);
export const inquiries = pgTable(
  "inquiries",
  {
    id: uuid("id").primaryKey(),
    tenantId: uuid("tenant_id").notNull(),
    leadId: uuid("lead_id").notNull(),
    payload: jsonb("payload").notNull().$type<Record<string, unknown>>(),
    payloadHash: text("payload_hash").notNull(),
    fingerprint: text("fingerprint").notNull().default("global"),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .default(sql`clock_timestamp()`),
    // Only the gated personal-data redaction may set this (migration 0010).
    redactedAt: timestamp("redacted_at", { withTimezone: true }),
  },
  (t) => [
    unique().on(t.tenantId, t.id),
    index("inquiry_rate_window").on(t.tenantId, t.createdAt, t.fingerprint),
    index("inquiry_lead_timeline").on(t.tenantId, t.leadId, t.createdAt),
    foreignKey({
      columns: [t.tenantId, t.leadId],
      foreignColumns: [leads.tenantId, leads.id],
    }),
  ],
);
export const leadActivities = pgTable(
  "lead_activities",
  {
    id: uuid("id").primaryKey(),
    tenantId: uuid("tenant_id").notNull(),
    leadId: uuid("lead_id").notNull(),
    actorId: text("actor_id"),
    eventType: text("event_type").notNull(),
    summary: text("summary").notNull(),
    before: jsonb("before").$type<Record<string, unknown>>(),
    after: jsonb("after").$type<Record<string, unknown>>(),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .default(sql`clock_timestamp()`),
    // Only the gated personal-data redaction may set this (migration 0010).
    redactedAt: timestamp("redacted_at", { withTimezone: true }),
  },
  (t) => [
    index("lead_activity_timeline").on(t.tenantId, t.leadId, t.createdAt),
    foreignKey({
      columns: [t.tenantId, t.leadId],
      foreignColumns: [leads.tenantId, leads.id],
    }),
    foreignKey({
      columns: [t.tenantId, t.actorId],
      foreignColumns: [memberships.tenantId, memberships.userId],
    }),
  ],
);
