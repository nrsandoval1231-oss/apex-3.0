import { randomUUID } from "node:crypto";
import { hashPassword } from "better-auth/crypto";
import { z } from "zod";
import { type Database, user, account, staff, auditEvents } from "@apex/database";

// Operator-only provisioning, never exposed by a route or server action.
export async function provisionStaff(db: Database, input: unknown) {
  const data = z.object({ email: z.email().transform(v => v.toLowerCase()), name: z.string().trim().min(1).max(200),
    password: z.string().min(14).max(128), role: z.enum(["owner", "office", "sales", "field"]) }).parse(input);
  const password = await hashPassword(data.password);
  const id = randomUUID();
  await db.transaction(async tx => {
    await tx.insert(user).values({ id, name: data.name, email: data.email, emailVerified: true });
    await tx.insert(account).values({ id: randomUUID(), userId: id, providerId: "credential", accountId: id, password });
    await tx.insert(staff).values({ userId: id, role: data.role });
    await tx.insert(auditEvents).values({ id: randomUUID(), actorId: id, action: "staff-provisioned", entityId: id, reason: "Account provisioned through operator CLI" });
  });
  return id;
}
