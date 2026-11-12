import {execFileSync} from "node:child_process";
import {mkdir,writeFile} from "node:fs/promises";
import {join} from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { and, eq, sql } from "drizzle-orm";
import * as s from "../../../../packages/database/src/schema";
import * as d from "../../../../packages/database/src/schema-design";
import { appendDesignRevision, createDesign } from "./design";
import { createDesignerEstimate, listDesignerEstimates } from "./designer-estimates";
import * as p from "../../../../packages/database/src/schema-proposals";
import * as e from "../../../../packages/database/src/schema-designer-estimates";
import { getDatabase, closeDatabase, type Database } from "./db";
import { generateProposal, getProposal, listProposals, proposalAction, getCustomerProposal, customerProposalAction } from "./proposals";
import type { Context } from "./operations";

import { verifiedManual } from "../../tests/proposal-fixtures";
import { STANDARD_MODEL } from "../../../../packages/designer-engine/src/standardModel";
import { serializeJob } from "../../../../packages/designer-engine/src/jobFile";
import { DESIGNER_ENGINE_VERSION } from "../../../../packages/designer-engine/src/apexSubmission";
import { QUANTITY_MODEL_VERSION } from "../../../../packages/designer-engine/src/approvedTakeoff";

describe.skipIf(!process.env.DATABASE_URL)("Proposal Studio PostgreSQL security and snapshot evidence", () => {
  let db: Database;
  const tenantId = crypto.randomUUID(), otherTenant = crypto.randomUUID();
  const managerId = crypto.randomUUID(), memberId = crypto.randomUUID(), otherManagerId = crypto.randomUUID();
  const customerId = crypto.randomUUID(), otherCustomerId = crypto.randomUUID(), reassignedCustomerId = crypto.randomUUID();
  const opportunityId = crypto.randomUUID(), otherOpportunityId = crypto.randomUUID(), secondOpportunityId = crypto.randomUUID();
  const manager: Context = { tenantId, userId: managerId, role: "manager" };
  const outsider: Context = { tenantId: otherTenant, userId: otherManagerId, role: "manager" };
  beforeAll(async () => {
    db = await getDatabase();
    await db.insert(s.tenants).values([{ id: tenantId, name: "Proposal acceptance" }, { id: otherTenant, name: "Other proposal acceptance" }]);
    await db.insert(s.user).values([{ id: managerId, name: "Proposal Manager", email: `${managerId}@example.test` }, { id: memberId, name: "Proposal Member", email: `${memberId}@example.test` }, { id: otherManagerId, name: "Other Manager", email: `${otherManagerId}@example.test` }]);
    await db.insert(s.memberships).values([{ tenantId, userId: managerId, role: "manager" }, { tenantId, userId: memberId, role: "member" }, { tenantId: otherTenant, userId: otherManagerId, role: "manager" }]);
    await db.insert(s.customers).values([{ id: customerId, tenantId, name: "Fictional proposal homeowner" }, { id: otherCustomerId, tenantId: otherTenant, name: "Other fictional homeowner" }, { id: reassignedCustomerId, tenantId, name: "Fictional reassigned homeowner" }]);
    await db.insert(s.leads).values([{ id: opportunityId, customerId, tenantId, name: "Fictional sourced pool", email: "proposal@example.test", division: "designer-pools", details: "Independent proposal fixture", source: "test" }, { id: secondOpportunityId, customerId, tenantId, name: "Second fictional opportunity", email: "second-proposal@example.test", division:"designer-pools", details:"Second independent fixture", source:"test" }, { id: otherOpportunityId, customerId: otherCustomerId, tenantId: otherTenant, name: "Other sourced pool", email: "other-proposal@example.test", division: "designer-pools", details: "Other independent fixture", source: "test" }]);
  });
  afterAll(async () => {
    await db.transaction(async (tx) => {
      await tx.execute(sql`set local session_replication_role = replica`);
      for (const table of [p.proposalEvents, p.proposalArtifacts, p.proposalGenerationRequests, p.proposalShareGrants, p.proposalVersions, p.proposals]) await tx.delete(table).where(sql`${table.tenantId} in (${tenantId},${otherTenant})`);
      await tx.delete(e.designerEstimates).where(sql`${e.designerEstimates.tenantId} in (${tenantId},${otherTenant})`);
      await tx.delete(d.designRevisions).where(eq(d.designRevisions.tenantId,tenantId));
      await tx.delete(d.designs).where(eq(d.designs.tenantId,tenantId));
      await tx.delete(s.leads).where(sql`${s.leads.tenantId} in (${tenantId},${otherTenant})`);
      await tx.delete(s.customers).where(sql`${s.customers.tenantId} in (${tenantId},${otherTenant})`);
      await tx.delete(s.memberships).where(sql`${s.memberships.tenantId} in (${tenantId},${otherTenant})`);
      await tx.delete(s.user).where(sql`${s.user.id} in (${managerId},${memberId},${otherManagerId})`);
      await tx.delete(s.tenants).where(sql`${s.tenants.id} in (${tenantId},${otherTenant})`);
    });
    await closeDatabase();
  });
  it("creates an honest preliminary source snapshot, is idempotent, and denies another tenant or member", async () => {
    const input = { opportunityId, requestedType: "preliminary", idempotencyKey: crypto.randomUUID() };
    const [first, retried] = await Promise.all([generateProposal(db, manager, input), generateProposal(db, manager, input)]);
    expect(retried).toMatchObject({ id: first.id, versionId: first.versionId, contentHash: first.contentHash });
    expect(first.readiness).toBe("Preliminary");
    const found = await getProposal(db, manager, first.id);
    expect(found.validation.state).toBe("Preliminary");
    expect(found.validation.issues.length).toBeGreaterThan(0);
    expect(found.document.investment).toBeNull();
    await expect(generateProposal(db, manager, { ...input, opportunityId: otherOpportunityId })).rejects.toThrow();
    await expect(getProposal(db, outsider, first.id)).rejects.toMatchObject({ status: 404 });
    await expect(getProposal(db, { ...manager, userId: memberId, role: "member" }, first.id)).rejects.toMatchObject({ status: 403 });
    await expect(generateProposal(db, manager, { opportunityId: otherOpportunityId, requestedType: "preliminary", idempotencyKey: crypto.randomUUID() })).rejects.toMatchObject({ status: 404 });
    const rows = await db.select().from(p.proposalGenerationRequests).where(and(eq(p.proposalGenerationRequests.tenantId, tenantId), eq(p.proposalGenerationRequests.idempotencyKey, input.idempotencyKey)));
    expect(rows).toHaveLength(1);
  });
  it("resolves an exact existing Design Studio revision without relying on the active unmerged geometry branch", async () => {
    const design = await createDesign(db, manager, {opportunityId,title:"Actual sourced design fixture",description:"Customer supplied design narrative",sourceReference:"Independent saved design source",measurements:{length:"20 ft"}});
    const created = await generateProposal(db,manager,{opportunityId,designRevisionId:design.id,requestedType:"preliminary",idempotencyKey:crypto.randomUUID()});
    const detail = await getProposal(db,manager,created.id);
    expect(detail.document.design?.title).toBe("Actual sourced design fixture");
    expect(detail.document.design?.description).toBe("Customer supplied design narrative");
    expect(detail.document.design?.dimensionsVerified).toBe(false);
    expect(detail.document.design?.geometry).toBeUndefined();
    await expect(generateProposal(db,manager,{opportunityId:secondOpportunityId,designRevisionId:design.id,requestedType:"preliminary",idempotencyKey:crypto.randomUUID()})).rejects.toMatchObject({status:404});
  });
  it("snapshots an explicitly selected unapproved estimate revision and leaves old proposal evidence unchanged", async () => {
    const geometryEnvelope = {
      schemaVersion: 1 as const,
      engineVersion: DESIGNER_ENGINE_VERSION,
      quantityModelVersion: QUANTITY_MODEL_VERSION,
      jobFile: serializeJob({ ...STANDARD_MODEL, equipment: undefined }),
    };
    const design = await createDesign(db, manager, {
      opportunityId,
      title: "Saved geometry source",
      description: "Customer supplied pool geometry",
      sourceReference: "Customer supplied geometry file",
      geometryEnvelope,
    });
    const estimate = await createDesignerEstimate(db, manager, {
      designRevisionId: design.id,
      idempotencyKey: crypto.randomUUID(),
    });
    await expect(generateProposal(db, manager, {
      opportunityId,
      designRevisionId: design.id,
      estimateRevisionId: estimate.id,
      requestedType: "preliminary",
      idempotencyKey: crypto.randomUUID(),
      manual: { ...verifiedManual(), sourceReference: "Attempted takeoff override", verified: true },
    })).rejects.toMatchObject({ status: 409 });
    const first = await generateProposal(db, manager, {
      opportunityId,
      designRevisionId: design.id,
      estimateRevisionId: estimate.id,
      requestedType: "preliminary",
      idempotencyKey: crypto.randomUUID(),
    });
    const before = await getProposal(db, manager, first.id, first.versionId);
    expect(before.document.design?.geometry).toMatchObject({
      schemaVersion: 1,
      unit: "ft",
      length: STANDARD_MODEL.pool.lengthFt,
      width: STANDARD_MODEL.pool.widthFt,
    });
    const [versionRow] = await db.select().from(p.proposalVersions).where(eq(p.proposalVersions.id, first.versionId));
    const source = (versionRow.snapshot.source as unknown as { design: { value: { designerSource: { envelope: unknown; estimateRevision: { id: string }; estimateDraft: { status: string; designRevision: { id: string }; quantities: unknown[] } } } } }).design.value.designerSource;
    expect(source.envelope).toEqual(geometryEnvelope);
    expect(source.estimateRevision.id).toBe(estimate.id);
    expect(source.estimateDraft).toMatchObject({
      status: "unapproved",
      designRevision: { id: design.id },
    });
    expect(source.estimateDraft.quantities.length).toBeGreaterThan(0);
    expect(before.validation.state).toBe("Preliminary");
    expect(JSON.stringify(before.document)).not.toContain("designerSource");
    const edited = await appendDesignRevision(db, manager, design.designId, {
      version: 1,
      title: "Saved geometry source revised",
      description: "Customer revised pool geometry",
      sourceReference: "Customer supplied geometry file, revision 2",
      geometryEnvelope,
    });
    expect((await listDesignerEstimates(db, manager, opportunityId))[0]).toMatchObject({ id: estimate.id, stale: true });
    const editedEstimate = await createDesignerEstimate(db, manager, { designRevisionId: edited.id, idempotencyKey: crypto.randomUUID() });
    const secondProposal = await generateProposal(db, manager, {
      opportunityId,
      designRevisionId: edited.id,
      estimateRevisionId: editedEstimate.id,
      requestedType: "preliminary",
      idempotencyKey: crypto.randomUUID(),
    });
    const [secondVersion] = await db.select().from(p.proposalVersions).where(eq(p.proposalVersions.id, secondProposal.versionId));
    const secondSource = (secondVersion.snapshot.source as unknown as { design: { value: { designerSource: { estimateRevision: { id: string; stale: boolean } } } } }).design.value.designerSource;
    expect(secondSource.estimateRevision).toEqual({ id: editedEstimate.id, revision: "2", status: "unapproved", stale: false });
    expect((await db.select().from(p.proposalVersions).where(eq(p.proposalVersions.id, first.versionId)))[0].snapshot).toEqual(versionRow.snapshot);
    await expect(generateProposal(db, manager, {
      opportunityId,
      designRevisionId: design.id,
      estimateRevisionId: estimate.id,
      requestedType: "contract-ready",
      idempotencyKey: crypto.randomUUID(),
    })).rejects.toThrow();
    expect((await getProposal(db, manager, first.id, first.versionId)).document).toEqual(before.document);
  });
  it("does not recompute a proposal from a historical v5 estimate", async () => {
    const designId = crypto.randomUUID();
    const revisionId = crypto.randomUUID();
    const estimateId = crypto.randomUUID();
    const envelope = {
      schemaVersion: 1 as const,
      engineVersion: DESIGNER_ENGINE_VERSION,
      quantityModelVersion: "designer-quantity-v5",
      jobFile: serializeJob({ ...STANDARD_MODEL, equipment: undefined }),
    };
    await db.insert(d.designs).values({ id: designId, tenantId, opportunityId, version: 1, createdBy: managerId });
    await db.insert(d.designRevisions).values({
      id: revisionId, tenantId, designId, revision: 1, title: "Historical quantity model",
      description: "Previously saved geometry", sourceReference: "Historical Designer source",
      measurements: null, geometryEnvelope: envelope, measurementsVerified: false, createdBy: managerId,
    });
    await db.insert(e.designerEstimates).values({
      id: estimateId, tenantId, opportunityId, designId, revision: 1, designRevisionId: revisionId,
      designRevision: 1, status: "unapproved", sourceEnvelope: envelope,
      engineVersion: DESIGNER_ENGINE_VERSION, quantityModelVersion: "designer-quantity-v5",
      jobInputSha256: "a".repeat(64), quantityPayloadSha256: "b".repeat(64), calcLedgerSha256: "c".repeat(64),
      quantities: [{ code: "historical.quantity", unit: "ft", value: 1 }], calcLedger: [], assumptions: [],
      idempotencyKey: crypto.randomUUID(), requestHash: "d".repeat(64), createdBy: managerId,
    });
    await expect(generateProposal(db, manager, {
      opportunityId, designRevisionId: revisionId, estimateRevisionId: estimateId,
      requestedType: "preliminary", idempotencyKey: crypto.randomUUID(),
    })).rejects.toMatchObject({
      status: 422,
      message: "Save a new design revision using current quantity model before creating a proposal from this estimate",
    });
  });
  it("rejects missing or inconsistent contract-ready finances without creating a proposal", async () => {
    const before = await db.select().from(p.proposals).where(eq(p.proposals.tenantId, tenantId));
    await expect(generateProposal(db, manager, { opportunityId, requestedType: "contract-ready", idempotencyKey: crypto.randomUUID() })).rejects.toThrow();
    const manual = verifiedManual(); manual.financial.lines[0].amount.amountMinor = 1.25;
    await expect(generateProposal(db, manager, { opportunityId, requestedType: "contract-ready", idempotencyKey: crypto.randomUUID(), manual })).rejects.toThrow();
    const after = await db.select().from(p.proposals).where(eq(p.proposals.tenantId, tenantId));
    expect(after).toHaveLength(before.length);
  });
  it("blocks a changed design paired with stale takeoff evidence even for preliminary generation", async () => {
    const manual=verifiedManual();manual.design.revision="2";manual.design.geometry.length=40;manual.design.geometry.profile[0].length=40;
    const before=await db.select().from(p.proposalVersions).where(eq(p.proposalVersions.tenantId,tenantId));
    await expect(generateProposal(db,manager,{opportunityId,requestedType:"preliminary",idempotencyKey:crypto.randomUUID(),manual})).rejects.toMatchObject({status:422});
    const after=await db.select().from(p.proposalVersions).where(eq(p.proposalVersions.tenantId,tenantId));
    expect(after).toHaveLength(before.length);
  });
  it("explicitly revokes a shared preliminary proposal even without a preset snapshot expiration", async () => {
    const created = await generateProposal(db, manager, {opportunityId,requestedType:"preliminary",idempotencyKey:crypto.randomUUID()});
    const before = await getProposal(db, manager, created.id);
    expect(before.document.expiresAt).toBeNull();
    await proposalAction(db, manager, created.id, {action:"submit",versionId:created.versionId,idempotencyKey:crypto.randomUUID()});
    await proposalAction(db, manager, created.id, {action:"approve",versionId:created.versionId,idempotencyKey:crypto.randomUUID()});
    const shared = await proposalAction(db, manager, created.id, {action:"share",versionId:created.versionId,idempotencyKey:crypto.randomUUID(),expiresAt:new Date(Date.now()+86400000).toISOString()});
    const token = new URL(shared.reviewUrl!,"https://example.test").pathname.split("/").pop()!;
    expect((await getCustomerProposal(db, token)).versionId).toBe(created.versionId);
    await proposalAction(db, manager, created.id, {action:"expire",versionId:created.versionId,idempotencyKey:crypto.randomUUID()});
    await expect(getCustomerProposal(db, token)).rejects.toMatchObject({status:410});
    await expect(customerProposalAction(db, token,{action:"acknowledge",idempotencyKey:crypto.randomUUID()})).rejects.toMatchObject({status:410});
    expect((await getProposal(db,manager,created.id)).document).toEqual(before.document);
  });
  it("records change requests and declines against the exact shared version idempotently", async () => {
    for(const action of ["change-request","decline"] as const) {
      const created=await generateProposal(db,manager,{opportunityId,requestedType:"preliminary",idempotencyKey:crypto.randomUUID()});
      await proposalAction(db,manager,created.id,{action:"submit",versionId:created.versionId,idempotencyKey:crypto.randomUUID()});
      await proposalAction(db,manager,created.id,{action:"approve",versionId:created.versionId,idempotencyKey:crypto.randomUUID()});
      const shared=await proposalAction(db,manager,created.id,{action:"share",versionId:created.versionId,idempotencyKey:crypto.randomUUID(),expiresAt:new Date(Date.now()+86400000).toISOString()});
      const token=new URL(shared.reviewUrl!,"https://example.test").pathname.split("/").pop()!;
      const response={action,message:"Independent recorded homeowner decision",idempotencyKey:crypto.randomUUID()};
      const recorded=await customerProposalAction(db,token,response);
      expect(recorded.status).toBe(action==="decline"?"declined":"revision-requested");
      expect(await customerProposalAction(db,token,response)).toEqual(recorded);
      const rows=await db.select().from(p.proposalEvents).where(and(eq(p.proposalEvents.tenantId,tenantId),eq(p.proposalEvents.idempotencyKey,response.idempotencyKey)));
      expect(rows).toHaveLength(1);expect(rows[0].versionId).toBe(created.versionId);
      expect(rows[0].payload.message).toBe(response.message);
    }
  });
  it("honors total-only contract disclosure without serializing the internal cost-plus breakdown", async () => {
    const manual = verifiedManual(); manual.financial.terms.disclosure = "total-only";
    const created = await generateProposal(db, manager, {opportunityId,requestedType:"contract-ready",idempotencyKey:crypto.randomUUID(),manual});
    const detail = await getProposal(db, manager, created.id);
    expect(detail.document.investment?.totalMinor).toBe(143000);
    expect(detail.document.investment?.rows).toEqual([{label:"Authorized customer estimate",amountMinor:143000}]);
    expect(JSON.stringify(detail.document)).not.toContain("CONFIDENTIAL");
    expect(JSON.stringify(detail.document)).not.toContain("Builder fee");
  });
  it("pins source prices/materials, protects approved snapshots, scopes review and records exact-version acknowledgment without project creation", async () => {
    const projectCount = (await db.select().from(s.projects).where(eq(s.projects.tenantId, tenantId))).length;
    const manual = verifiedManual();
    const first = await generateProposal(db, manager, { opportunityId, requestedType: "contract-ready", idempotencyKey: crypto.randomUUID(), manual });
    expect(first.readiness).toBe("Ready");
    await db.update(s.leads).set({customerId:reassignedCustomerId}).where(eq(s.leads.id,opportunityId));
    try {
      await expect(generateProposal(db, manager, {opportunityId,proposalId:first.id,requestedType:"contract-ready",idempotencyKey:crypto.randomUUID(),manual})).rejects.toMatchObject({status:409});
    } finally {
      await db.update(s.leads).set({customerId}).where(eq(s.leads.id,opportunityId));
    }

    const initial = await getProposal(db, manager, first.id, first.versionId);
    // Independent arithmetic: 100000 direct + 20000 allowance + 18000 fee + 5000 tax = 143000 cents.
    expect(initial.document.investment?.totalMinor).toBe(143000);
    if(process.env.APEX_PROPOSAL_EVIDENCE_DIR) {
      const outputDir=process.env.APEX_PROPOSAL_EVIDENCE_DIR;
      await mkdir(outputDir,{recursive:true});
      const [artifact] = await db.select().from(p.proposalArtifacts).where(and(eq(p.proposalArtifacts.versionId,first.versionId),eq(p.proposalArtifacts.kind,"pdf")));
      const path=join(outputDir,"apex-proposal-generated-service.pdf");
      await writeFile(path,Buffer.from(artifact.contentBase64,"base64"));
      await writeFile(join(outputDir,"apex-proposal-generated-service-document.json"),JSON.stringify(initial.document,null,2));
      const extracted=execFileSync("pdftotext",["-layout",path,"-"],{encoding:"utf8"});
      await writeFile(join(outputDir,"apex-proposal-generated-service.txt"),extracted);
      expect(extracted).toContain("USD 1,430.00");
      for(const item of [...initial.document.scope.inclusions,...initial.document.scope.exclusions,...initial.document.scope.allowances]) expect(extracted.replace(/\s+/g," ")).toContain(item.replace(/\s+/g," "));
    }
    await proposalAction(db, manager, first.id, { action: "submit", versionId: first.versionId, idempotencyKey: crypto.randomUUID() });
    await proposalAction(db, manager, first.id, { action: "approve", versionId: first.versionId, idempotencyKey: crypto.randomUUID() });
    await expect(db.update(p.proposalVersions).set({ contentHash: "0".repeat(64) }).where(eq(p.proposalVersions.id, first.versionId))).rejects.toThrow();
    const share = await proposalAction(db, manager, first.id, { action: "share", versionId: first.versionId, idempotencyKey: crypto.randomUUID(), expiresAt: new Date(Date.now() + 86400000).toISOString() });
    const token = new URL(share.reviewUrl!, "https://example.test").pathname.split("/").pop()!;
    const customer = await getCustomerProposal(db, token);
    expect(customer.versionId).toBe(first.versionId);
    expect(customer.document.investment?.totalMinor).toBe(143000);
    expect(JSON.stringify(customer)).not.toContain("CONFIDENTIAL");
    expect(JSON.stringify(customer)).not.toContain('"committed"');
    expect(JSON.stringify(customer)).not.toContain('"actual"');
    await expect(getCustomerProposal(db, crypto.randomUUID().replaceAll("-", ""))).rejects.toThrow();
    await customerProposalAction(db, token, { action: "view", idempotencyKey: crypto.randomUUID() });
    await customerProposalAction(db, token, { action: "comment", message: "Please review the material sample", idempotencyKey: crypto.randomUUID() });
    const revisedManual = structuredClone(manual);
    revisedManual.financial.lines[0].amount.amountMinor = 110000;
    revisedManual.pricing.records[0].amount.amountMinor = 110000;
    revisedManual.financial.lines[0].source.revision = "2";
    revisedManual.materials[0].name = "Revised fictional finish";
    const revised = await generateProposal(db, manager, { opportunityId, proposalId: first.id, requestedType: "contract-ready", idempotencyKey: crypto.randomUUID(), manual: revisedManual });
    expect(revised.version).toBe(2);
    const old = await getProposal(db, manager, first.id, first.versionId);
    expect(old.document).toEqual(initial.document);
    expect(old.status).toBe("superseded");
    const next = await getProposal(db, manager, first.id, revised.versionId);
    expect(next.document.investment?.totalMinor).toBe(154500);
    expect(next.document.materials[0].name).toBe("Revised fictional finish");
    await expect(getCustomerProposal(db, token)).rejects.toThrow();
    await expect(proposalAction(db, manager, first.id, { action: "approve", versionId: first.versionId, idempotencyKey: crypto.randomUUID() })).rejects.toThrow();
    await proposalAction(db, manager, first.id, { action: "submit", versionId: revised.versionId, idempotencyKey: crypto.randomUUID() });
    await proposalAction(db, manager, first.id, { action: "approve", versionId: revised.versionId, idempotencyKey: crypto.randomUUID() });
    const secondShare = await proposalAction(db, manager, first.id, { action: "share", versionId: revised.versionId, idempotencyKey: crypto.randomUUID(), expiresAt: new Date(Date.now()+86400000).toISOString() });
    const secondToken = new URL(secondShare.reviewUrl!, "https://example.test").pathname.split("/").pop()!;
    const otherProposal = await generateProposal(db, outsider, {opportunityId:otherOpportunityId,requestedType:"preliminary",idempotencyKey:crypto.randomUUID()});
    await proposalAction(db,outsider,otherProposal.id,{action:"submit",versionId:otherProposal.versionId,idempotencyKey:crypto.randomUUID()});
    await proposalAction(db,outsider,otherProposal.id,{action:"approve",versionId:otherProposal.versionId,idempotencyKey:crypto.randomUUID()});
    const otherShared=await proposalAction(db,outsider,otherProposal.id,{action:"share",versionId:otherProposal.versionId,idempotencyKey:crypto.randomUUID(),expiresAt:new Date(Date.now()+86400000).toISOString()});
    const otherToken=new URL(otherShared.reviewUrl!,"https://example.test").pathname.split("/").pop()!;
    expect((await getCustomerProposal(db,otherToken)).document.customerName).toBe("Other fictional homeowner");
    expect((await getCustomerProposal(db,secondToken)).document.customerName).toBe("Fictional proposal homeowner");
    await expect(customerProposalAction(db, secondToken, {action:"acknowledge",versionId:otherProposal.versionId,idempotencyKey:crypto.randomUUID()})).rejects.toMatchObject({status:409});
    const requestId = crypto.randomUUID();
    const response = { action: "acknowledge", idempotencyKey: requestId };
    await customerProposalAction(db, secondToken, response);
    await customerProposalAction(db, secondToken, response);
    const receipt = await db.select().from(p.proposalEvents).where(and(eq(p.proposalEvents.tenantId, tenantId), eq(p.proposalEvents.idempotencyKey, requestId)));
    expect(receipt).toHaveLength(1); expect(receipt[0].versionId).toBe(revised.versionId);
    expect((await db.select().from(s.projects).where(eq(s.projects.tenantId, tenantId))).length).toBe(projectCount);
    const handoffKey = crypto.randomUUID();
    const handoff = await proposalAction(db,manager,first.id,{action:"handoff",versionId:revised.versionId,idempotencyKey:handoffKey});
    expect(handoff.handoff).toMatchObject({customerAcknowledgment:{verifiedSignerIdentity:false,contractExecution:false},projectCreated:false,contractSigned:false,messageSent:false});
    expect(handoff.handoff).toMatchObject({integrations:{email:{status:"unavailable"},electronicSignature:{status:"unavailable"},projectHandoff:{status:"unavailable"},quickBooks:{status:"unavailable"}}});
    expect(await proposalAction(db,manager,first.id,{action:"handoff",versionId:revised.versionId,idempotencyKey:handoffKey})).toEqual(handoff);
    expect((await db.select().from(s.projects).where(eq(s.projects.tenantId, tenantId))).length).toBe(projectCount);
    const accepted = await getProposal(db,manager,first.id);
    const revoked = await proposalAction(db,manager,first.id,{action:"revoke",versionId:revised.versionId,idempotencyKey:crypto.randomUUID()});
    expect(revoked.status).toBe("accepted");
    await expect(getCustomerProposal(db,secondToken)).rejects.toMatchObject({status:410});
    const retainedAcceptance = await getProposal(db,manager,first.id);
    expect(retainedAcceptance.status).toBe("accepted");
    expect(retainedAcceptance.document).toEqual(accepted.document);
    expect((await listProposals(db, manager, opportunityId)).proposals.some((proposal) => proposal.id === first.id)).toBe(true);
  });
});
