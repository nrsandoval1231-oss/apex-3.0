import { hashPassword } from "better-auth/crypto";
import { and, eq, sql } from "drizzle-orm";
import type { NodePgDatabase } from "drizzle-orm/node-postgres";
import { z } from "zod";
import * as s from "./schema";

export type ProvisioningRole = "admin" | "manager";
export type WorkspaceProvisionInput = {
  tenantId: string;
  tenantName: string;
  email: string;
  personName: string;
  role: ProvisioningRole;
  password: string;
};
export type WorkspaceProvisionResult = {
  tenantId: string;
  userId: string;
  created: boolean;
};
export type ProvisioningDatabase = NodePgDatabase<typeof s>;

export class ProvisioningError extends Error {
  constructor(
    public readonly code: "invalid_input" | "conflict",
    message: string,
  ) {
    super(message);
  }
}

function cleanName(value: string, label: string, max: number) {
  const result = value.trim();
  if (!result || result.length > max || /[\u0000-\u001f\u007f]/.test(result))
    throw new ProvisioningError("invalid_input", `Invalid ${label}`);
  return result;
}

function validate(input: WorkspaceProvisionInput): WorkspaceProvisionInput {
  if (
    !input ||
    typeof input !== "object" ||
    !/^[\da-f]{8}-[\da-f]{4}-[\da-f]{4}-[\da-f]{4}-[\da-f]{12}$/i.test(
      input.tenantId,
    )
  )
    throw new ProvisioningError("invalid_input", "Invalid tenant ID");
  const tenantName = cleanName(input.tenantName, "workspace name", 160);
  const personName = cleanName(input.personName, "person name", 160);
  const email = input.email.trim().toLowerCase();
  if (
    email.length > 254 ||
    !z.email().safeParse(email).success ||
    /[\u0000-\u001f\u007f]/.test(email)
  )
    throw new ProvisioningError("invalid_input", "Invalid email address");
  if (input.role !== "admin" && input.role !== "manager")
    throw new ProvisioningError(
      "invalid_input",
      "Role must be admin or manager",
    );
  if (
    typeof input.password !== "string" ||
    input.password.length < 12 ||
    input.password.length > 128
  )
    throw new ProvisioningError(
      "invalid_input",
      "Password must contain 12 to 128 characters",
    );
  return {
    ...input,
    tenantId: input.tenantId.toLowerCase(),
    tenantName,
    personName,
    email,
  };
}

/** Create a workspace and its first privileged login, or safely recognize an exact retry. */
export async function provisionWorkspace(
  db: ProvisioningDatabase,
  unvalidated: WorkspaceProvisionInput,
): Promise<WorkspaceProvisionResult> {
  const input = validate(unvalidated);
  return db.transaction(async (tx) => {
    // Lock in stable order so retries and competing tenant/email pairs cannot race.
    for (const lockKey of [
      `email:${input.email}`,
      `tenant:${input.tenantId}`,
    ].sort())
      await tx.execute(
        sql`select pg_advisory_xact_lock(hashtextextended(${lockKey},0))`,
      );

    const existingTenant = (
      await tx
        .select()
        .from(s.tenants)
        .where(eq(s.tenants.id, input.tenantId))
        .for("update")
    )[0];
    if (existingTenant && existingTenant.name !== input.tenantName)
      throw new ProvisioningError(
        "conflict",
        "Workspace ID already exists with a different name",
      );

    const existingUser = (
      await tx
        .select()
        .from(s.user)
        .where(sql`lower(${s.user.email}) = ${input.email}`)
        .limit(1)
        .for("update")
    )[0];
    if (existingUser) {
      if (existingUser.name !== input.personName)
        throw new ProvisioningError(
          "conflict",
          "Email already exists with a different person name",
        );
      const membership = (
        await tx
          .select()
          .from(s.memberships)
          .where(eq(s.memberships.userId, existingUser.id))
          .for("update")
      )[0];
      if (
        !membership ||
        membership.tenantId !== input.tenantId ||
        membership.role !== input.role
      )
        throw new ProvisioningError(
          "conflict",
          "Email already has a different workspace membership or role",
        );
      const credential = (
        await tx
          .select({ id: s.account.id })
          .from(s.account)
          .where(
            and(
              eq(s.account.userId, existingUser.id),
              eq(s.account.providerId, "credential"),
            ),
          )
          .limit(1)
      )[0];
      if (!credential)
        throw new ProvisioningError(
          "conflict",
          "Existing workspace login has no credential account",
        );
      return {
        tenantId: input.tenantId,
        userId: existingUser.id,
        created: false,
      };
    }

    if (!existingTenant)
      await tx
        .insert(s.tenants)
        .values({ id: input.tenantId, name: input.tenantName });
    const userId = crypto.randomUUID();
    await tx.insert(s.user).values({
      id: userId,
      name: input.personName,
      email: input.email,
      emailVerified: false,
    });
    const passwordHash = await hashPassword(input.password);
    await tx.insert(s.account).values({
      id: crypto.randomUUID(),
      accountId: userId,
      providerId: "credential",
      userId,
      password: passwordHash,
    });
    await tx.insert(s.memberships).values({
      tenantId: input.tenantId,
      userId,
      role: input.role,
    });
    return { tenantId: input.tenantId, userId, created: true };
  });
}
