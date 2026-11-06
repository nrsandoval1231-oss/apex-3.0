import { createHash, randomUUID } from "node:crypto";
import { and, eq, asc, sql } from "drizzle-orm";
import { z } from "zod";
import { canCreateProject, type LeadStatus } from "@apex/domain";
import { type Database, staff, customers, properties, leads, opportunities, proposals, projects, commands, auditEvents } from "@apex/database";

export class PipelineError extends Error {
  constructor(public status: number, message: string) { super(message); }
}
const short = z.string().trim().min(1).max(200);
const reason = z.string().trim().min(5).max(500);
const day = z.string().regex(/^\d{4}-\d{2}-\d{2}$/).refine(v => {
  const d = new Date(`${v}T12:00:00Z`);
  return Number.isFinite(d.getTime()) && d.toISOString().slice(0, 10) === v;
}, "Enter a valid calendar date");
const commandSchema = z.discriminatedUnion("type", [
  z.object({ type: z.literal("intake"), name: short, email: z.email().max(254).transform(v => v.toLowerCase()), phone: short,
    address: z.string().trim().min(5).max(500), title: short, source: short, consent: z.boolean(),
    followUp: day, nextAction: short, reason }),
  z.object({ type: z.literal("qualify"), id: short, reason }),
  z.object({ type: z.literal("followup"), id: short, followUp: day, nextAction: short, reason }),
  z.object({ type: z.literal("issue"), id: short, expectedVersion: z.number().int().min(0), amountCents: z.number().int().min(1).max(2_000_000_000), basis: z.string().trim().min(5).max(2000), reason }),
  z.object({ type: z.literal("accept"), id: short, proposalId: short, confirmed: z.literal(true), acceptanceReference: z.string().trim().min(10).max(1000), acceptedAt: day.refine(v => v <= new Date().toISOString().slice(0, 10), "Acceptance cannot be future-dated"), reason }),
]);
type Tx = Parameters<Parameters<Database["transaction"]>[0]>[0];
export async function staffIdentity(db: Database | Tx, userId: string) {
  const [actor] = await db.select().from(staff).where(and(eq(staff.userId, userId), eq(staff.active, true))).limit(1);
  if (!actor || !["owner", "office", "sales"].includes(actor.role)) throw new PipelineError(403, "Your account does not have pipeline access.");
  return actor;
}
type Actor = Awaited<ReturnType<typeof staffIdentity>>;
const scope = (actor: Actor) => actor.role === "sales" ? eq(customers.ownerId, actor.userId) : sql`true`;

export async function listPipeline(db: Database, userId: string) {
  const actor = await staffIdentity(db, userId);
  return db.select({
    id: leads.id, title: leads.title, status: leads.status, source: leads.source, consent: leads.consent,
    nextAction: leads.nextAction, followUp: leads.followUp, customerId: customers.id,
    name: customers.name, email: customers.email, phone: customers.phone, address: properties.address,
    opportunityId: opportunities.id, version: opportunities.version, proposalId: proposals.id,
    amountCents: proposals.amountCents, basis: proposals.basis, projectId: projects.id,
    acceptanceReference: projects.acceptanceReference, acceptedAt: projects.acceptedAt,
  }).from(leads).innerJoin(properties, eq(properties.id, leads.propertyId))
    .innerJoin(customers, eq(customers.id, properties.customerId))
    .leftJoin(opportunities, eq(opportunities.leadId, leads.id))
    .leftJoin(proposals, and(eq(proposals.opportunityId, opportunities.id), eq(proposals.version, opportunities.version)))
    .leftJoin(projects, eq(projects.opportunityId, opportunities.id))
    .where(scope(actor)).orderBy(asc(leads.followUp), asc(leads.id));
}
export type PipelineRow = Awaited<ReturnType<typeof listPipeline>>[number];

export async function execute(db: Database, userId: string, key: string, input: unknown): Promise<{ id: string }> {
  await staffIdentity(db, userId);
  if (!z.uuid().safeParse(key).success) throw new PipelineError(400, "A valid request identifier is required.");
  const parsed = commandSchema.safeParse(input);
  if (!parsed.success) throw new PipelineError(400, parsed.error.issues.map(i => `${i.path.join(".")}: ${i.message}`).join("; "));
  const command = parsed.data;
  const digest = createHash("sha256").update(JSON.stringify(command)).digest("hex");
  return db.transaction(async tx => {
    const actor = await staffIdentity(tx, userId);
    await tx.execute(sql`select pg_advisory_xact_lock(hashtextextended(${userId + ":" + key}, 0))`);
    const [prior] = await tx.select().from(commands).where(and(eq(commands.actorId, userId), eq(commands.key, key)));
    if (prior) {
      if (prior.digest !== digest) throw new PipelineError(409, "This request identifier was already used for different data.");
      return prior.result;
    }
    let id: string;
    let action: string = command.type;
    if (command.type === "intake") {
      const customerId = randomUUID(), propertyId = randomUUID(); id = randomUUID();
      // A repeated email is not proof of shared identity. Retries use the request key.
      await tx.insert(customers).values({ id: customerId, name: command.name, email: command.email, phone: command.phone, ownerId: userId });
      await tx.insert(properties).values({ id: propertyId, customerId, address: command.address });
      await tx.insert(leads).values({ id, propertyId, title: command.title, source: command.source, consent: command.consent,
        followUp: new Date(`${command.followUp}T12:00:00Z`), nextAction: command.nextAction });
    } else {
      await tx.execute(sql`select pg_advisory_xact_lock(hashtextextended(${'pipeline:' + command.id}, 0))`);
      const leadId = command.type === "qualify" || command.type === "followup" ? command.id :
        (await tx.select({ id: opportunities.leadId }).from(opportunities).where(eq(opportunities.id, command.id)))[0]?.id;
      if (!leadId) throw new PipelineError(404, "Record not found.");
      const [lead] = await tx.select({ id: leads.id, status: leads.status }).from(leads)
        .innerJoin(properties, eq(properties.id, leads.propertyId)).innerJoin(customers, eq(customers.id, properties.customerId))
        .where(and(eq(leads.id, leadId), scope(actor))).for("update", { of: leads });
      if (!lead) throw new PipelineError(404, "Record not found.");
      const [existing] = await tx.select().from(opportunities).where(eq(opportunities.leadId, leadId));
      if (command.type === "followup") {
        if (lead.status === "signed") throw new PipelineError(409, "This lead has already become a project.");
        id = leadId;
        await tx.update(leads).set({ followUp: new Date(`${command.followUp}T12:00:00Z`), nextAction: command.nextAction }).where(eq(leads.id, leadId));
      } else if (command.type === "qualify") {
        if (existing) { id = existing.id; action = "qualify-retry"; }
        else {
          id = randomUUID();
          await tx.insert(opportunities).values({ id, leadId });
          await tx.update(leads).set({ status: "qualified" }).where(eq(leads.id, leadId));
        }
      } else {
        if (!existing) throw new PipelineError(409, "Qualify this lead first.");
        const [project] = await tx.select().from(projects).where(eq(projects.opportunityId, existing.id));
        if (command.type === "issue") {
          if (project) throw new PipelineError(409, "An accepted proposal cannot be revised through the sales pipeline.");
          if (existing.version !== command.expectedVersion) throw new PipelineError(409, "The proposal changed. Refresh before issuing.");
          id = randomUUID();
          await tx.insert(proposals).values({ id, opportunityId: existing.id, version: existing.version + 1,
            amountCents: command.amountCents, basis: command.basis, issuedBy: userId });
          await tx.update(opportunities).set({ version: existing.version + 1 }).where(eq(opportunities.id, existing.id));
        } else {
          if (actor.role === "sales") throw new PipelineError(403, "An owner or office user must record customer acceptance.");
          const [proposal] = await tx.select().from(proposals).where(and(eq(proposals.id, command.proposalId), eq(proposals.opportunityId, existing.id)));
          if (!proposal || proposal.version !== existing.version) throw new PipelineError(409, "Acceptance must identify the current issued proposal version.");
          if (project) {
            if (project.proposalId !== command.proposalId || project.acceptanceReference !== command.acceptanceReference || project.acceptedAt.toISOString().slice(0,10) !== command.acceptedAt) {
              throw new PipelineError(409, "Acceptance was already recorded with different evidence.");
            }
            id = project.id; action = "accept-retry";
          } else {
            if (!canCreateProject(lead.status as LeadStatus, "issued", command.confirmed)) throw new PipelineError(409, "This lead is not eligible for project creation.");
            id = randomUUID();
            await tx.insert(projects).values({ id, opportunityId: existing.id, proposalId: proposal.id,
              acceptanceReference: command.acceptanceReference, acceptedAt: new Date(`${command.acceptedAt}T12:00:00Z`), recordedBy: userId });
            await tx.update(leads).set({ status: "signed" }).where(eq(leads.id, leadId));
          }
        }
      }
    }
    await tx.insert(auditEvents).values({ id: randomUUID(), actorId: userId, action, entityId: id, reason: command.reason });
    const result = { id };
    await tx.insert(commands).values({ actorId: userId, key, digest, result });
    return result;
  });
}
