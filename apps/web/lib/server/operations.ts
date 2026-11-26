import { and, eq, desc, isNotNull } from "drizzle-orm";
import { z } from "zod";
import * as s from "../../../../packages/database/src/schema";
import { getDatabase, withDatabase, type Database } from "./db";
import { getAuth } from "./auth";
import { staffTwoFactorRequired } from "./auth-config";
import { reportServerError } from "./observability";
import { readJsonBody } from "./http";
import {
  projectInput,
  taskInput,
  milestoneInput,
  type Snapshot,
} from "../operations";
export class OperationError extends Error {
  constructor(
    public status: number,
    message: string,
  ) {
    super(message);
  }
}
// Origin checks fail closed: the expected origin comes only from configuration,
// never from the request itself (a forged Host/URL must not self-authorize).
export function assertSameOrigin(request: Request) {
  let expected: string;
  try {
    const configured = new URL(process.env.BETTER_AUTH_URL ?? "");
    if (!["http:", "https:"].includes(configured.protocol)) throw new Error();
    expected = configured.origin;
  } catch {
    throw new OperationError(
      503,
      "Request origin verification is not configured",
    );
  }
  if (request.headers.get("origin") !== expected)
    throw new OperationError(403, "Request origin is not allowed");
}
export type Context = {
  tenantId: string;
  userId: string;
  role: "admin" | "manager" | "member";
};
export async function authorize(
  request: Request,
): Promise<{ db: Database; context: Context }> {
  if (!request.headers.get("cookie"))
    throw new OperationError(401, "Sign in to continue");
  const authSession = await (
    await getAuth()
  ).api.getSession({ headers: request.headers });
  if (!authSession) throw new OperationError(401, "Sign in to continue");
  const db = await getDatabase();
  const [membership] = await db
    .select()
    .from(s.memberships)
    .where(eq(s.memberships.userId, authSession.user.id));
  if (!membership || !["admin", "manager", "member"].includes(membership.role))
    throw new OperationError(403, "No workspace access has been assigned");
  // Deny-by-default for staff when enforcement is on: an admin or manager session
  // without a verified second factor reaches no workspace data.
  if (
    (membership.role === "admin" || membership.role === "manager") &&
    staffTwoFactorRequired() &&
    authSession.user.twoFactorEnabled !== true
  )
    throw new OperationError(
      403,
      "Two-factor authentication is required for admin and manager accounts",
    );
  return {
    db,
    context: {
      tenantId: membership.tenantId,
      userId: membership.userId,
      role: membership.role as Context["role"],
    },
  };
}
function publicRow<T extends { tenantId: string }>(
  row: T,
): Omit<T, "tenantId"> {
  const { tenantId: _, ...rest } = row;
  return rest;
}
export async function getSnapshot(
  db: Database,
  context: Context,
): Promise<Snapshot> {
  const tenantId = context.tenantId;
  const [projects, tasks, milestones, activity, users, customers] =
    await Promise.all([
      db.select().from(s.projects).where(eq(s.projects.tenantId, tenantId)),
      db.select().from(s.tasks).where(eq(s.tasks.tenantId, tenantId)),
      db.select().from(s.milestones).where(eq(s.milestones.tenantId, tenantId)),
      db
        .select()
        .from(s.activity)
        .where(eq(s.activity.tenantId, tenantId))
        .orderBy(desc(s.activity.createdAt))
        .limit(100),
      db
        .select({
          id: s.user.id,
          name: s.user.name,
          email: s.user.email,
          role: s.memberships.role,
        })
        .from(s.memberships)
        .innerJoin(s.user, eq(s.memberships.userId, s.user.id))
        .where(eq(s.memberships.tenantId, tenantId)),
      // Members receive no CRM records: only customers that one of this
      // tenant's projects is linked to (the project view needs their names).
      context.role === "member"
        ? db
            .selectDistinct({ id: s.customers.id, name: s.customers.name })
            .from(s.customers)
            .innerJoin(
              s.projects,
              and(
                eq(s.projects.tenantId, s.customers.tenantId),
                eq(s.projects.customerId, s.customers.id),
              ),
            )
            .where(eq(s.customers.tenantId, tenantId))
        : db
            .select({ id: s.customers.id, name: s.customers.name })
            .from(s.customers)
            .where(eq(s.customers.tenantId, tenantId)),
    ]);
  const currentUser = users.find((u) => u.id === context.userId);
  if (!currentUser)
    throw new OperationError(403, "Workspace membership unavailable");
  // Resolve lazily: CRM reuses this module's authentication and error boundary.
  const { getCrmSnapshot } = await import("./crm");
  const crm = await getCrmSnapshot(db, context);
  return {
    crm,
    projects: projects.map(publicRow),
    tasks: tasks.map((t) => ({
      ...publicRow(t),
      completedAt: t.completedAt?.toISOString() ?? null,
    })),
    milestones: milestones.map((m) => ({
      ...publicRow(m),
      completedAt: m.completedAt?.toISOString() ?? null,
    })),
    activity: activity.map((a) => ({
      ...publicRow(a),
      createdAt: a.createdAt.toISOString(),
    })),
    users,
    customers,
    currentUser,
    role: context.role,
  } as Snapshot;
}
export type Resource = "projects" | "tasks" | "milestones";
// Milestone columns written only by the construction module.
const constructionColumns = [
  "version",
  "phaseId",
  "sequence",
  "templateKey",
  "completedBy",
];
const uuid = z.string().uuid();
export async function mutate(
  db: Database,
  context: Context,
  resource: Resource,
  body: unknown,
  id?: string,
) {
  if (id && !uuid.safeParse(id).success)
    throw new OperationError(404, "Record not found");
  if (resource !== "tasks" && context.role === "member")
    throw new OperationError(
      403,
      "A project manager is required for this change",
    );
  if (!body || typeof body !== "object" || Array.isArray(body))
    throw new OperationError(400, "Expected an object");
  // Optional optimistic precondition: `expected` names fields and the values the
  // client last saw. The update is refused with 409 if any of them has changed,
  // so a toggle computed from a stale snapshot cannot silently undo a newer edit.
  const { expected, ...changes } = body as Record<string, unknown>;
  if (
    expected !== undefined &&
    (!id ||
      !expected ||
      typeof expected !== "object" ||
      Array.isArray(expected))
  )
    throw new OperationError(
      400,
      "expected must be an object and is only accepted on updates",
    );
  return db.transaction(async (tx) => {
    const table = s[resource];
    const existing = id
      ? (
          await tx
            .select()
            .from(table)
            .where(and(eq(table.tenantId, context.tenantId), eq(table.id, id)))
            .for("update")
        )[0]
      : undefined;
    if (id && !existing) throw new OperationError(404, "Record not found");
    // Separation of duties: members work only on their own tasks. They may change
    // a task only while it is assigned to them, may not hand it to someone else,
    // and every task they create is assigned to them. Managers and administrators
    // assign and edit any task.
    if (resource === "tasks" && context.role === "member") {
      const ownerChange = "ownerId" in changes ? changes.ownerId : undefined;
      if (existing) {
        if ((existing as { ownerId: string | null }).ownerId !== context.userId)
          throw new OperationError(
            403,
            "You can only change tasks assigned to you",
          );
        if (ownerChange !== undefined && ownerChange !== context.userId)
          throw new OperationError(
            403,
            "A project manager is required to reassign a task",
          );
      } else if (ownerChange === undefined || ownerChange === null)
        changes.ownerId = context.userId;
      else if (ownerChange !== context.userId)
        throw new OperationError(
          403,
          "Members can only create tasks assigned to themselves",
        );
    }
    if (
      existing &&
      "projectId" in existing &&
      "projectId" in changes &&
      existing.projectId !== changes.projectId
    )
      throw new OperationError(400, "A record cannot move between projects");
    const previous = existing ? publicRow(existing) : {};
    const {
      id: _id,
      completedAt: _completedAt,
      ...editable
    } = previous as Record<string, unknown>;
    // Milestone completion, gates and evidence belong to the construction
    // module: a milestone cannot be created complete, completed or reopened
    // here, and a completed milestone is read-only until it is reopened.
    if (resource === "milestones") {
      if (
        "status" in changes &&
        changes.status !==
          (existing ? (existing as { status: string }).status : "planned")
      )
        throw new OperationError(
          400,
          "Complete or reopen a milestone with its construction action",
        );
      if (existing && (existing as { status: string }).status === "complete")
        throw new OperationError(
          409,
          "A completed milestone is read-only. Reopen it to make changes.",
        );
    }
    if (expected)
      for (const [key, value] of Object.entries(expected)) {
        if (!(key in editable))
          throw new OperationError(400, `expected.${key} is not a field`);
        if (JSON.stringify(editable[key]) !== JSON.stringify(value))
          throw new OperationError(
            409,
            "This record changed. Refresh before saving.",
          );
      }
    const schema =
      resource === "projects"
        ? projectInput
        : resource === "tasks"
          ? taskInput
          : milestoneInput;
    // Construction columns are managed elsewhere and are not editable input.
    const input =
      resource === "milestones"
        ? Object.fromEntries(
            Object.entries(editable).filter(
              ([key]) => !constructionColumns.includes(key),
            ),
          )
        : editable;
    const parsed = schema.safeParse({ ...input, ...changes });
    if (!parsed.success)
      throw new OperationError(
        400,
        parsed.error.issues
          .map((i) => `${i.path.join(".")}: ${i.message}`)
          .join("; "),
      );
    const data = parsed.data;
    const owner =
      "managerId" in data
        ? data.managerId
        : "ownerId" in data
          ? data.ownerId
          : null;
    if (
      owner &&
      !(
        await tx
          .select()
          .from(s.memberships)
          .where(
            and(
              eq(s.memberships.tenantId, context.tenantId),
              eq(s.memberships.userId, owner),
            ),
          )
      )[0]
    )
      throw new OperationError(400, "Owner must belong to this workspace");
    if (
      "customerId" in data &&
      data.customerId &&
      !(
        await tx
          .select()
          .from(s.customers)
          .where(
            and(
              eq(s.customers.tenantId, context.tenantId),
              eq(s.customers.id, data.customerId),
            ),
          )
      )[0]
    )
      throw new OperationError(400, "Customer must belong to this workspace");
    if ("projectId" in data) {
      const [parent] = await tx
        .select({ status: s.projects.status })
        .from(s.projects)
        .where(
          and(
            eq(s.projects.tenantId, context.tenantId),
            eq(s.projects.id, data.projectId),
          ),
        );
      if (!parent) throw new OperationError(404, "Project not found");
      if (parent.status === "closed")
        throw new OperationError(409, "A closed project is read-only");
    }
    if (
      "milestoneId" in data &&
      data.milestoneId &&
      !(
        await tx
          .select()
          .from(s.milestones)
          .where(
            and(
              eq(s.milestones.tenantId, context.tenantId),
              eq(s.milestones.projectId, data.projectId),
              eq(s.milestones.id, data.milestoneId),
            ),
          )
      )[0]
    )
      throw new OperationError(
        400,
        "Milestone must belong to the same project",
      );
    const recordId = id ?? crypto.randomUUID();
    const completed =
      resource === "projects"
        ? {}
        : {
            completedAt:
              data.status === "complete"
                ? (("completedAt" in (existing ?? {})
                    ? (existing as { completedAt: Date | null }).completedAt
                    : null) ?? new Date())
                : null,
          };
    if (resource === "projects" && existing) {
      if ((existing as { status: string }).status === "closed")
        throw new OperationError(409, "A closed project is read-only");
      const { assertContractProjectEditable } = await import("./contracts");
      await assertContractProjectEditable(
        tx,
        context.tenantId,
        id!,
        existing as { customerId: string | null; status: string },
        data as { customerId?: string | null; status?: string },
      );
      if (
        (data as { status?: string }).status === "complete" &&
        (existing as { status: string }).status !== "complete"
      ) {
        const open = await tx
          .select({ id: s.milestones.id })
          .from(s.milestones)
          .where(
            and(
              eq(s.milestones.tenantId, context.tenantId),
              eq(s.milestones.projectId, id!),
              eq(s.milestones.status, "planned"),
              isNotNull(s.milestones.phaseId),
            ),
          );
        if (open.length)
          throw new OperationError(
            409,
            `Complete the construction milestones first (${open.length} still open)`,
          );
      }
    }
    if (resource === "projects") {
      const values = data as typeof s.projects.$inferInsert;
      if (id)
        await tx
          .update(s.projects)
          .set(values)
          .where(
            and(
              eq(s.projects.id, id),
              eq(s.projects.tenantId, context.tenantId),
            ),
          );
      else
        await tx
          .insert(s.projects)
          .values({ ...values, id: recordId, tenantId: context.tenantId });
    } else if (resource === "tasks") {
      const values = { ...data, ...completed } as typeof s.tasks.$inferInsert;
      if (id)
        await tx
          .update(s.tasks)
          .set(values)
          .where(
            and(eq(s.tasks.id, id), eq(s.tasks.tenantId, context.tenantId)),
          );
      else
        await tx
          .insert(s.tasks)
          .values({ ...values, id: recordId, tenantId: context.tenantId });
    } else {
      const values = {
        ...data,
        ...completed,
      } as typeof s.milestones.$inferInsert;
      if (id)
        await tx
          .update(s.milestones)
          .set(values)
          .where(
            and(
              eq(s.milestones.id, id),
              eq(s.milestones.tenantId, context.tenantId),
            ),
          );
      else
        await tx
          .insert(s.milestones)
          .values({ ...values, id: recordId, tenantId: context.tenantId });
    }
    const changed = Object.entries(data)
      .filter(
        ([key, value]) =>
          JSON.stringify(editable[key]) !== JSON.stringify(value),
      )
      .map(([key, value]) => `${key}: ${value ?? "cleared"}`);
    const title = "title" in data ? data.title : data.name;
    if (!id || changed.length)
      await tx.insert(s.activity).values({
        id: crypto.randomUUID(),
        tenantId: context.tenantId,
        projectId: "projectId" in data ? data.projectId : recordId,
        actorId: context.userId,
        eventType: `${resource}.${id ? "updated" : "created"}`,
        summary: `${id ? "Updated" : "Created"} ${resource.slice(0, -1)} “${title}”${id ? ` — ${changed.join("; ")}` : ""}`,
      });
    return { id: recordId };
  });
}
async function handleRequest(
  request: Request,
  resource?: Resource | "customers",
  id?: string,
) {
  try {
    if (request.method !== "GET") assertSameOrigin(request);
    const { db, context } = await authorize(request);
    if (!resource)
      return Response.json(await getSnapshot(db, context), {
        headers: { "Cache-Control": "private, no-store" },
      });
    // Streamed and bounded: the body is never buffered past the limit.
    const body = await readJsonBody(request, {
      limit: 32768,
      checkContentLength: true,
      requireJsonContentType: false,
      fail: (failure) =>
        failure === "too-large"
          ? new OperationError(413, "Request is too large")
          : new OperationError(400, "Invalid JSON"),
    });
    return Response.json(
      resource === "customers"
        ? await createCustomer(db, context, body)
        : await mutate(db, context, resource, body, id),
      { status: id ? 200 : 201 },
    );
  } catch (error) {
    if (error instanceof OperationError)
      return Response.json({ error: error.message }, { status: error.status });
    reportServerError(error, { route: "operations", status: 503 });
    return Response.json(
      {
        error:
          "Operations are unavailable. Check server configuration and database connectivity.",
      },
      { status: 503 },
    );
  }
}

export function handle(
  request: Request,
  resource?: Resource | "customers",
  id?: string,
) {
  return withDatabase(() => handleRequest(request, resource, id));
}

export async function createCustomer(
  db: Database,
  context: Context,
  body: unknown,
) {
  if (context.role === "member")
    throw new OperationError(
      403,
      "A project manager is required for this change",
    );
  const parsed = z
    .object({ name: z.string().trim().min(1).max(200) })
    .strict()
    .safeParse(body);
  if (!parsed.success)
    throw new OperationError(
      400,
      "Provide a customer name of 1–200 characters",
    );
  const record = {
    id: crypto.randomUUID(),
    tenantId: context.tenantId,
    name: parsed.data.name,
  };
  await db.insert(s.customers).values(record);
  return { id: record.id, name: record.name };
}
