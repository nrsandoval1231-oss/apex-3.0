import { afterAll, beforeAll, describe, it, expect } from "vitest";
import { eq, sql } from "drizzle-orm";
import * as s from "../../../../packages/database/src/schema";
import * as m from "../../../../packages/database/src/schema-marketing";
import { getDatabase, closeDatabase, type Database } from "./db";
import { getMarketingSnapshot, mutateMarketing } from "./marketing";
import type { Context } from "./operations";

describe.skipIf(!process.env.DATABASE_URL)(
  "marketing PostgreSQL persistence",
  () => {
    let db: Database;
    const tenantId = crypto.randomUUID(),
      otherTenant = crypto.randomUUID(),
      userId = crypto.randomUUID(),
      reviewerId = crypto.randomUUID(),
      adminId = crypto.randomUUID();
    let ctx: Context, reviewerCtx: Context, adminCtx: Context;
    beforeAll(async () => {
      db = await getDatabase();
      await db.insert(s.tenants).values([
        { id: tenantId, name: "Marketing test" },
        { id: otherTenant, name: "Other marketing" },
      ]);
      await db.insert(s.user).values([
        {
          id: userId,
          name: "Marketing manager",
          email: `${userId}@example.test`,
        },
        {
          id: reviewerId,
          name: "Reviewing manager",
          email: `${reviewerId}@example.test`,
        },
        {
          id: adminId,
          name: "Workspace owner",
          email: `${adminId}@example.test`,
        },
      ]);
      await db.insert(s.memberships).values([
        { tenantId, userId, role: "manager" },
        { tenantId, userId: reviewerId, role: "manager" },
        { tenantId, userId: adminId, role: "admin" },
      ]);
      ctx = { tenantId, userId, role: "manager" };
      reviewerCtx = { tenantId, userId: reviewerId, role: "manager" };
      adminCtx = { tenantId, userId: adminId, role: "admin" };
    });
    afterAll(async () => {
      await db.transaction(async (tx) => {
        await tx.execute(sql`set local session_replication_role = replica`);
        for (const table of [
          m.marketingCommands,
          m.marketingApprovals,
          m.marketingEvents,
          m.marketingRevisions,
          m.marketingContents,
          m.marketingAssets,
          m.marketingCampaigns,
          m.marketingCommands,
        ])
          await tx.delete(table).where(eq(table.tenantId, tenantId));
        await tx
          .delete(s.memberships)
          .where(eq(s.memberships.tenantId, tenantId));
      });
      await db.delete(s.user).where(eq(s.user.id, userId));
      await db.delete(s.user).where(eq(s.user.id, reviewerId));
      await db.delete(s.user).where(eq(s.user.id, adminId));
      await db.delete(s.tenants).where(eq(s.tenants.id, tenantId));
      await db.delete(s.tenants).where(eq(s.tenants.id, otherTenant));
      await closeDatabase();
    });
    const send = (cmd: unknown, key = crypto.randomUUID()) =>
      mutateMarketing(db, ctx, cmd, key);
    // Approvals come from a second manager: an author cannot approve their own revision.
    const review = (cmd: unknown, key = crypto.randomUUID()) =>
      mutateMarketing(db, reviewerCtx, cmd, key);
    it("supports idempotent retries and rejects key reuse with different intent", async () => {
      const cmd = {
        action: "createCampaign",
        name: "Spring",
        division: "designer-pools",
        objective: "Showcase outdoor living",
      };
      const [a, b] = await Promise.all([
        send(cmd, "campaign-key"),
        send(cmd, "campaign-key"),
      ]);
      expect(a.campaigns).toHaveLength(1);
      expect(b.campaigns).toHaveLength(1);
      await expect(
        send({ ...cmd, name: "Other" }, "campaign-key"),
      ).rejects.toMatchObject({ status: 409 });
    });
    it("retains exact artwork bytes in approved evidence and blocks invalid creative approval", async () => {
      const command = {
        action: "createContent",
        title: "Pinned concept",
        division: "designer-pools",
        format: "static",
        headline: "Room for memories",
        caption: "An original architectural concept.",
        assetIds: [],
      };
      const created = (await send(command)).contents.find(
        (c) => c.title === command.title,
      )!;
      expect(created.creative?.available).toBe(true);
      expect(created.creative?.svgs[0]).toContain("Concept illustration");
      await send({ action: "submitContent", id: created.id, version: 1 });
      const approved = await review({
        action: "approveContent",
        id: created.id,
        version: 2,
      });
      const revision = approved.revisions.find(
        (r) => r.contentId === created.id,
      )!;
      const approval = approved.approvals.find(
        (a) => a.contentId === created.id,
      )!;
      expect(approval.contentHash).toBe(revision.contentHash);
      expect(revision.payload.creative).toEqual(created.creative);
      await send({
        ...command,
        title: "An unrelated story",
        headline: "Another direction",
      });
      expect(
        (await getMarketingSnapshot(db, ctx)).contents.find(
          (c) => c.id === created.id,
        )?.creative,
      ).toEqual(created.creative);
      const invalid = (
        await send({
          ...command,
          title: "Long draft",
          caption: "C".repeat(1201),
        })
      ).contents.find((c) => c.title === "Long draft")!;
      expect(invalid.creative?.available).toBe(false);
      await send({ action: "submitContent", id: invalid.id, version: 1 });
      await expect(
        review({ action: "approveContent", id: invalid.id, version: 2 }),
      ).rejects.toMatchObject({ status: 400 });
    });
    it("never lets the author of a revision approve it, in the API or the database", async () => {
      const created = (
        await send({
          action: "createContent",
          title: "Own work",
          division: "designer-pools",
          format: "static",
          headline: "Written by the author",
          caption: "An original concept.",
          assetIds: [],
        })
      ).contents.find((c) => c.title === "Own work")!;
      expect(created.revisionAuthorId).toBe(userId);
      await send({ action: "submitContent", id: created.id, version: 1 });
      // The author is refused; nothing is recorded and the content stays in review.
      await expect(
        send({ action: "approveContent", id: created.id, version: 2 }),
      ).rejects.toMatchObject({ status: 403 });
      const pending = await getMarketingSnapshot(db, ctx);
      expect(pending.contents.find((c) => c.id === created.id)?.status).toBe(
        "in_review",
      );
      expect(
        pending.approvals.filter((a) => a.contentId === created.id),
      ).toHaveLength(0);
      // The database refuses the same approval even if the application check is bypassed.
      const [content] = await db
        .select()
        .from(m.marketingContents)
        .where(eq(m.marketingContents.id, created.id));
      const [revision] = await db
        .select()
        .from(m.marketingRevisions)
        .where(eq(m.marketingRevisions.id, content.currentRevisionId));
      const approval = {
        id: crypto.randomUUID(),
        tenantId,
        contentId: created.id,
        revisionId: revision.id,
        contentHash: revision.contentHash,
        assetHashes: revision.assetHashes,
        actorId: userId,
      };
      await expect(
        db
          .insert(m.marketingApprovals)
          .values({ ...approval, decision: "approved" })
          .then(
            () => "inserted",
            (e: { cause?: { message?: string } }) => e.cause?.message,
          ),
      ).resolves.toMatch(/cannot be approved by its own author/);
      // An author may still send their own work back, and another manager may approve.
      await expect(
        send({
          action: "rejectContent",
          id: created.id,
          version: 2,
          reason: "Needs a stronger headline",
        }),
      ).resolves.toBeTruthy();
      await send({ action: "submitContent", id: created.id, version: 3 });
      const approved = await review({
        action: "approveContent",
        id: created.id,
        version: 4,
      });
      expect(approved.contents.find((c) => c.id === created.id)?.status).toBe(
        "approved",
      );
      expect(
        approved.approvals.find(
          (a) => a.contentId === created.id && a.decision === "approved",
        )?.actorId,
      ).toBe(reviewerId);
    });
    it("lets only an administrator approve their own revision, as an explicit recorded owner exception", async () => {
      const create = async (actor: Context, title: string) => {
        const created = (
          await mutateMarketing(
            db,
            actor,
            {
              action: "createContent",
              title,
              division: "designer-pools",
              format: "static",
              headline: "Owner exception",
              caption: "An original concept.",
              assetIds: [],
            },
            crypto.randomUUID(),
          )
        ).contents.find((c) => c.title === title)!;
        await mutateMarketing(
          db,
          actor,
          { action: "submitContent", id: created.id, version: 1 },
          crypto.randomUUID(),
        );
        return created.id;
      };
      const approve = (actor: Context, id: string, selfApproval?: true) =>
        mutateMarketing(
          db,
          actor,
          {
            action: "approveContent",
            id,
            version: 2,
            ...(selfApproval ? { selfApproval } : {}),
          },
          crypto.randomUUID(),
        );
      // A manager can never approve their own revision, flagged or not.
      const managersOwn = await create(ctx, "Manager's own");
      await expect(approve(ctx, managersOwn, true)).rejects.toMatchObject({
        status: 403,
      });
      // The flag applies only to the approver's own revision.
      await expect(
        approve(reviewerCtx, managersOwn, true),
      ).rejects.toMatchObject({ status: 400 });
      // An administrator must request the exception explicitly...
      const ownersOwn = await create(adminCtx, "Owner's own");
      await expect(approve(adminCtx, ownersOwn)).rejects.toMatchObject({
        status: 403,
      });
      // ...and then it is allowed and recorded on the approval and its event.
      const approved = await approve(adminCtx, ownersOwn, true);
      expect(approved.contents.find((c) => c.id === ownersOwn)?.status).toBe(
        "approved",
      );
      const approval = approved.approvals.find(
        (a) => a.contentId === ownersOwn && a.decision === "approved",
      )!;
      expect(approval).toMatchObject({ actorId: adminId, selfApproved: true });
      expect(
        approved.events.find(
          (e) => e.entityId === ownersOwn && e.eventType === "content.approved",
        )?.details,
      ).toMatchObject({ selfApproved: true });
      // An ordinary approval by someone else is never marked as an exception.
      const reviewed = await approve(reviewerCtx, managersOwn);
      expect(
        reviewed.approvals.find(
          (a) => a.contentId === managersOwn && a.decision === "approved",
        )?.selfApproved,
      ).toBe(false);
      // The database holds the same line for writers that bypass the application.
      const directInsert = async (
        contentId: string,
        actorId: string,
        selfApproved: boolean,
      ) => {
        const [content] = await db
          .select()
          .from(m.marketingContents)
          .where(eq(m.marketingContents.id, contentId));
        const [revision] = await db
          .select()
          .from(m.marketingRevisions)
          .where(eq(m.marketingRevisions.id, content.currentRevisionId));
        return db
          .insert(m.marketingApprovals)
          .values({
            id: crypto.randomUUID(),
            tenantId,
            contentId,
            revisionId: revision.id,
            contentHash: revision.contentHash,
            assetHashes: revision.assetHashes,
            actorId,
            decision: "approved",
            selfApproved,
          })
          .then(
            () => "inserted",
            (e: { cause?: { message?: string } }) => e.cause?.message,
          );
      };
      const managerDraft = await create(ctx, "Manager draft for the trigger");
      // A manager's self-approval is refused even when flagged.
      await expect(directInsert(managerDraft, userId, true)).resolves.toMatch(
        /cannot be approved by its own author/,
      );
      // The flag is refused on anyone else's approval.
      await expect(
        directInsert(managerDraft, reviewerId, true),
      ).resolves.toMatch(/applies only to an approval of the approver's own/);
    });
    it("requires retained artwork when scheduling an older approved revision", async () => {
      const id = crypto.randomUUID(),
        revisionId = crypto.randomUUID(),
        contentHash = "a".repeat(64);
      await db.transaction(async (tx) => {
        await tx.insert(m.marketingContents).values({
          id,
          tenantId,
          title: "Legacy draft",
          division: "designer-pools",
          format: "static",
          caption: "Recorded before artwork pinning",
          headline: "Legacy concept",
          status: "approved",
          version: 1,
          currentRevisionId: revisionId,
          createdBy: userId,
        });
        await tx.insert(m.marketingRevisions).values({
          id: revisionId,
          tenantId,
          contentId: id,
          version: 1,
          payload: { title: "Legacy draft" },
          contentHash,
          assetHashes: {},
          createdBy: userId,
        });
        await tx.insert(m.marketingApprovals).values({
          id: crypto.randomUUID(),
          tenantId,
          contentId: id,
          revisionId,
          contentHash,
          assetHashes: {},
          actorId: reviewerId,
          decision: "approved",
        });
      });
      await expect(
        send({
          action: "scheduleContent",
          id,
          version: 1,
          scheduledAt: new Date(Date.now() + 86400000).toISOString(),
          channel: "instagram",
        }),
      ).rejects.toMatchObject({ status: 409 });
    });
    it("blocks unconsented assets and enforces tenant, revision, approval, and concurrency boundaries", async () => {
      const unconsented = (
        await send({
          action: "registerAsset",
          name: "No consent",
          division: "designer-pools",
          sourceUrl: "https://example.test/image.jpg",
          sha256: "a".repeat(64),
          rights: "owned",
          consent: false,
        })
      ).assets[0];
      await expect(
        send({
          action: "createContent",
          title: "Blocked use",
          division: "designer-pools",
          format: "static",
          caption: "A caption",
          headline: "A headline",
          assetIds: [unconsented.id],
        }),
      ).rejects.toMatchObject({ status: 400 });
      const asset = (
        await send({
          action: "registerAsset",
          name: "Approved photo",
          division: "designer-pools",
          sourceUrl: "https://example.test/image.jpg",
          sha256: "b".repeat(64),
          rights: "licensed",
          consent: true,
        })
      ).assets[0];
      const content = (
        await send({
          action: "createContent",
          title: "Pool season",
          division: "designer-pools",
          format: "static",
          caption: "Enjoy your outdoor space",
          headline: "A pool for summer",
          assetIds: [asset.id],
        })
      ).contents[0];
      await expect(
        mutateMarketing(
          db,
          { ...ctx, tenantId: otherTenant },
          {
            action: "reviseContent",
            id: content.id,
            version: 1,
            title: "Forged",
            caption: "x",
            headline: "y",
            assetIds: [],
          },
          "foreign",
        ),
      ).rejects.toMatchObject({ status: 404 });
      const concurrent = await Promise.allSettled([
        send({ action: "submitContent", id: content.id, version: 1 }),
        send({ action: "submitContent", id: content.id, version: 1 }),
      ]);
      expect(concurrent.filter((r) => r.status === "fulfilled")).toHaveLength(
        1,
      );
      expect(
        concurrent.filter(
          (r) => r.status === "rejected" && r.reason?.status === 409,
        ),
      ).toHaveLength(1);
      const approved = (
        await review({ action: "approveContent", id: content.id, version: 2 })
      ).contents[0];
      expect(approved.status).toBe("approved");
      await expect(
        send({
          action: "scheduleContent",
          id: content.id,
          version: 1,
          scheduledAt: new Date(Date.now() + 86400000).toISOString(),
          channel: "instagram",
        }),
      ).rejects.toMatchObject({ status: 409 });
      const revised = (
        await send({
          action: "reviseContent",
          id: content.id,
          version: 3,
          title: "Pool season edited",
          caption: "Enjoy the backyard",
          headline: "A pool for summer",
          assetIds: [asset.id],
        })
      ).contents[0];
      expect(revised.status).toBe("draft");
      expect(revised.version).toBe(4);
      await expect(
        send({
          action: "scheduleContent",
          id: content.id,
          version: 4,
          scheduledAt: new Date(Date.now() + 86400000).toISOString(),
          channel: "instagram",
        }),
      ).rejects.toMatchObject({ status: 409 });
      const revision = (
        await db
          .select()
          .from(m.marketingRevisions)
          .where(eq(m.marketingRevisions.contentId, content.id))
      )[0];
      await expect(
        db
          .update(m.marketingRevisions)
          .set({ contentHash: "f".repeat(64) })
          .where(eq(m.marketingRevisions.id, revision.id)),
      ).rejects.toThrow();
      await expect(
        db
          .update(m.marketingAssets)
          .set({ sourceUrl: "https://example.test/changed" })
          .where(eq(m.marketingAssets.id, asset.id)),
      ).rejects.toThrow();
      await expect(
        db.execute(sql`truncate marketing_events`),
      ).rejects.toThrow();
      await expect(
        getMarketingSnapshot(db, { ...ctx, role: "member" }),
      ).rejects.toMatchObject({ status: 403 });
      expect(
        await getMarketingSnapshot(db, { ...ctx, tenantId: otherTenant }),
      ).toMatchObject({ campaigns: [], assets: [], contents: [], events: [] });
    });
  },
);
