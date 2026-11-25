import { and, desc, eq, inArray, sql } from "drizzle-orm";
import * as m from "../../../../packages/database/src/schema-marketing";
import { withDatabase, type Database } from "./db";
import { reportServerError } from "./observability";
import {
  assertSameOrigin,
  authorize,
  OperationError,
  type Context,
} from "./operations";
import { commandSchema } from "../marketing";
import {
  buildCreativeArtifact,
  type CreativeArtifact,
  type CreativeArtifactInput,
} from "../creative-artifact";

function manager(context: Context) {
  if (context.role === "member")
    throw new OperationError(403, "A manager is required to access marketing");
}
const json = (value: unknown) => JSON.stringify(value);
async function digest(value: string) {
  return Array.from(
    new Uint8Array(
      await crypto.subtle.digest("SHA-256", new TextEncoder().encode(value)),
    ),
    (v) => v.toString(16).padStart(2, "0"),
  ).join("");
}
function safeClaims(value: string) {
  if (
    /\b(guaranteed?|#1|number one|best in (the )?(country|state|world)|100%|certified|award[- ]winning|no.?risk)\b/i.test(
      value,
    )
  )
    throw new OperationError(400, "Remove claims that have not been verified");
}
type MarketingContentRow = {
  id: string;
  title: string;
  division: string;
  format: string;
  caption: string;
  headline: string;
  status: string;
  version: number;
  scheduled_at: Date | null;
  channel: string | null;
  campaign_id: string | null;
  asset_ids: string[] | null;
  creative_artifact: CreativeArtifact | null;
  revision_author: string;
  created_at: Date;
};
function publicContent(r: MarketingContentRow) {
  const createdAt = r.created_at,
    scheduledAt = r.scheduled_at;
  return {
    id: r.id,
    title: r.title,
    division: r.division,
    format: r.format,
    caption: r.caption,
    headline: r.headline,
    status: r.status,
    version: r.version,
    scheduledAt: scheduledAt
      ? scheduledAt instanceof Date
        ? scheduledAt.toISOString()
        : new Date(scheduledAt).toISOString()
      : null,
    channel: r.channel,
    campaignId: r.campaign_id,
    assetIds: r.asset_ids ?? [],
    creative: r.creative_artifact ?? null,
    // Author of the current revision: approval requires a different person.
    revisionAuthorId: r.revision_author,
    createdAt:
      createdAt instanceof Date
        ? createdAt.toISOString()
        : new Date(createdAt).toISOString(),
  };
}
export async function getMarketingSnapshot(db: Database, context: Context) {
  manager(context);
  const [campaigns, assets, contents, events, revisions, approvals] =
    await Promise.all([
      db
        .select()
        .from(m.marketingCampaigns)
        .where(eq(m.marketingCampaigns.tenantId, context.tenantId))
        .orderBy(desc(m.marketingCampaigns.createdAt)),
      db
        .select()
        .from(m.marketingAssets)
        .where(eq(m.marketingAssets.tenantId, context.tenantId))
        .orderBy(desc(m.marketingAssets.createdAt)),
      db.execute(
        sql`select c.*, r.payload->'assetIds' as asset_ids, r.payload->'creative' as creative_artifact, r.created_by as revision_author from marketing_contents c join marketing_revisions r on r.tenant_id=c.tenant_id and r.id=c.current_revision_id where c.tenant_id=${context.tenantId} order by c.created_at desc`,
      ),
      db
        .select()
        .from(m.marketingEvents)
        .where(eq(m.marketingEvents.tenantId, context.tenantId))
        .orderBy(desc(m.marketingEvents.createdAt))
        .limit(200),
      db
        .select()
        .from(m.marketingRevisions)
        .where(eq(m.marketingRevisions.tenantId, context.tenantId))
        .orderBy(desc(m.marketingRevisions.createdAt))
        .limit(500),
      db
        .select()
        .from(m.marketingApprovals)
        .where(eq(m.marketingApprovals.tenantId, context.tenantId))
        .orderBy(desc(m.marketingApprovals.createdAt))
        .limit(500),
    ]);
  return {
    campaigns: campaigns.map(({ tenantId: _, ...r }) => ({
      ...r,
      createdAt: r.createdAt.toISOString(),
    })),
    assets: assets.map(({ tenantId: _, ...r }) => ({
      ...r,
      createdAt: r.createdAt.toISOString(),
    })),
    contents: (contents.rows as MarketingContentRow[]).map(publicContent),
    events: events.map(({ tenantId: _, ...r }) => ({
      ...r,
      createdAt: r.createdAt.toISOString(),
    })),
    revisions: revisions.map(({ tenantId: _, ...r }) => ({
      ...r,
      createdAt: r.createdAt.toISOString(),
    })),
    approvals: approvals.map(({ tenantId: _, ...r }) => ({
      ...r,
      createdAt: r.createdAt.toISOString(),
    })),
  };
}
export async function mutateMarketing(
  db: Database,
  context: Context,
  raw: unknown,
  key: string,
) {
  manager(context);
  if (!key || key.length > 200)
    throw new OperationError(400, "Provide a valid Idempotency-Key header");
  const parsed = commandSchema.safeParse(raw);
  if (!parsed.success)
    throw new OperationError(400, "Provide valid marketing command details");
  const cmd = parsed.data,
    requestHash = await digest(JSON.stringify(cmd));
  await db.transaction(async (tx) => {
    await tx.execute(
      sql`select pg_advisory_xact_lock(hashtextextended(${context.tenantId + ":" + key},0))`,
    );
    const prior = (
      await tx
        .select()
        .from(m.marketingCommands)
        .where(
          and(
            eq(m.marketingCommands.tenantId, context.tenantId),
            eq(m.marketingCommands.key, key),
          ),
        )
    )[0];
    if (prior) {
      if (prior.requestHash !== requestHash)
        throw new OperationError(
          409,
          "Idempotency key was already used for another command",
        );
      return;
    }
    const recordEvent = async (
      type: string,
      kind: string,
      id: string,
      details: Record<string, unknown> = {},
    ) => {
      await tx.insert(m.marketingEvents).values({
        id: crypto.randomUUID(),
        tenantId: context.tenantId,
        actorId: context.userId,
        eventType: type,
        entityType: kind,
        entityId: id,
        details,
      });
    };
    let entityId: string;
    if (cmd.action === "createCampaign") {
      entityId = crypto.randomUUID();
      await tx.insert(m.marketingCampaigns).values({
        id: entityId,
        tenantId: context.tenantId,
        createdBy: context.userId,
        ...cmd,
      });
      await recordEvent("campaign.created", "campaign", entityId);
    } else if (cmd.action === "registerAsset") {
      entityId = crypto.randomUUID();
      const { action: _, ...v } = cmd;
      await tx.insert(m.marketingAssets).values({
        id: entityId,
        tenantId: context.tenantId,
        createdBy: context.userId,
        ...v,
      });
      await recordEvent("asset.registered", "asset", entityId, {
        sha256: cmd.sha256,
        rights: cmd.rights,
        consent: cmd.consent,
      });
    } else if (cmd.action === "createContent") {
      safeClaims(cmd.caption + " " + cmd.headline);
      entityId = crypto.randomUUID();
      if (
        cmd.campaignId &&
        !(
          await tx
            .select({ id: m.marketingCampaigns.id })
            .from(m.marketingCampaigns)
            .where(
              and(
                eq(m.marketingCampaigns.tenantId, context.tenantId),
                eq(m.marketingCampaigns.id, cmd.campaignId),
                eq(m.marketingCampaigns.division, cmd.division),
              ),
            )
        )[0]
      )
        throw new OperationError(
          400,
          "Campaign must belong to this workspace and division",
        );
      const assets = cmd.assetIds.length
        ? await tx
            .select()
            .from(m.marketingAssets)
            .where(
              and(
                eq(m.marketingAssets.tenantId, context.tenantId),
                inArray(m.marketingAssets.id, cmd.assetIds),
              ),
            )
        : [];
      if (
        assets.length !== new Set(cmd.assetIds).size ||
        assets.some(
          (a) =>
            !a.consent || a.rights === "concept" || a.division !== cmd.division,
        )
      )
        throw new OperationError(
          400,
          "Every asset must have consent, approved rights, and match the content division",
        );
      const payload = {
        title: cmd.title,
        division: cmd.division,
        format: cmd.format,
        caption: cmd.caption,
        headline: cmd.headline,
        campaignId: cmd.campaignId ?? null,
        assetIds: cmd.assetIds,
        creative: buildCreativeArtifact(cmd),
      };
      const hash = await digest(json(payload)),
        assetHashes = Object.fromEntries(assets.map((a) => [a.id, a.sha256]));
      const revisionId = crypto.randomUUID();
      await tx.insert(m.marketingContents).values({
        id: entityId,
        tenantId: context.tenantId,
        campaignId: cmd.campaignId ?? null,
        title: cmd.title,
        division: cmd.division,
        format: cmd.format,
        caption: cmd.caption,
        headline: cmd.headline,
        status: "draft",
        version: 1,
        currentRevisionId: revisionId,
        createdBy: context.userId,
      });
      await tx.insert(m.marketingRevisions).values({
        id: revisionId,
        tenantId: context.tenantId,
        contentId: entityId,
        version: 1,
        payload,
        contentHash: hash,
        assetHashes,
        createdBy: context.userId,
      });
      await recordEvent("content.created", "content", entityId, {
        revisionId,
        contentHash: hash,
      });
    } else {
      const item = (
        await tx
          .select()
          .from(m.marketingContents)
          .where(
            and(
              eq(m.marketingContents.tenantId, context.tenantId),
              eq(m.marketingContents.id, cmd.id),
            ),
          )
          .for("update")
      )[0];
      if (!item) throw new OperationError(404, "Content not found");
      entityId = item.id;
      if (item.version !== cmd.version)
        throw new OperationError(
          409,
          "Content changed. Refresh before continuing.",
        );
      if (cmd.action === "reviseContent") {
        if (item.status === "scheduled")
          throw new OperationError(409, "Cancel the schedule before editing");
        safeClaims(cmd.caption + " " + cmd.headline);
        const assets = cmd.assetIds.length
          ? await tx
              .select()
              .from(m.marketingAssets)
              .where(
                and(
                  eq(m.marketingAssets.tenantId, context.tenantId),
                  inArray(m.marketingAssets.id, cmd.assetIds),
                ),
              )
          : [];
        if (
          assets.length !== new Set(cmd.assetIds).size ||
          assets.some(
            (a) =>
              !a.consent ||
              a.rights === "concept" ||
              a.division !== item.division,
          )
        )
          throw new OperationError(
            400,
            "Every asset must have consent, approved rights, and match the content division",
          );
        const payload = {
          title: cmd.title,
          division: item.division,
          format: item.format,
          caption: cmd.caption,
          headline: cmd.headline,
          campaignId: item.campaignId,
          assetIds: cmd.assetIds,
          creative: buildCreativeArtifact({
            ...cmd,
            division: item.division as CreativeArtifactInput["division"],
            format: item.format as CreativeArtifactInput["format"],
          }),
        };
        const hash = await digest(json(payload)),
          revisionId = crypto.randomUUID(),
          version = item.version + 1,
          assetHashes = Object.fromEntries(assets.map((a) => [a.id, a.sha256]));
        await tx.insert(m.marketingRevisions).values({
          id: revisionId,
          tenantId: context.tenantId,
          contentId: item.id,
          version,
          payload,
          contentHash: hash,
          assetHashes,
          createdBy: context.userId,
        });
        await tx
          .update(m.marketingContents)
          .set({
            title: cmd.title,
            caption: cmd.caption,
            headline: cmd.headline,
            status: "draft",
            version,
            currentRevisionId: revisionId,
            scheduledAt: null,
            channel: null,
          })
          .where(
            and(
              eq(m.marketingContents.tenantId, context.tenantId),
              eq(m.marketingContents.id, item.id),
            ),
          );
        await recordEvent("content.revised", "content", item.id, {
          revisionId,
          contentHash: hash,
        });
      } else if (cmd.action === "submitContent") {
        if (item.status !== "draft" && item.status !== "rejected")
          throw new OperationError(409, "Only draft content can be submitted");
        await tx
          .update(m.marketingContents)
          .set({ status: "in_review", version: item.version + 1 })
          .where(eq(m.marketingContents.id, item.id));
        await recordEvent("content.submitted", "content", item.id, {
          version: item.version,
        });
      } else if (
        cmd.action === "approveContent" ||
        cmd.action === "rejectContent"
      ) {
        if (item.status !== "in_review")
          throw new OperationError(
            409,
            "Only content in review can be decided",
          );
        const revision = (
          await tx
            .select()
            .from(m.marketingRevisions)
            .where(
              and(
                eq(m.marketingRevisions.tenantId, context.tenantId),
                eq(m.marketingRevisions.id, item.currentRevisionId),
              ),
            )
        )[0];
        // Separation of duties: the person who wrote this exact revision cannot
        // approve it, with one recorded exception: a workspace administrator may
        // approve their own revision by explicitly requesting a self-approval.
        // Anyone may send work back. The database enforces the same rules.
        const ownRevision = revision.createdBy === context.userId;
        const selfApproval =
          cmd.action === "approveContent" && cmd.selfApproval === true;
        if (selfApproval && !ownRevision)
          throw new OperationError(
            400,
            "A self-approval applies only to a revision you wrote",
          );
        if (cmd.action === "approveContent" && ownRevision && !selfApproval)
          throw new OperationError(
            403,
            context.role === "admin"
              ? "You wrote this revision. Approve it as an owner exception, or ask another manager or administrator to approve it"
              : "Another manager or administrator must approve a revision you wrote",
          );
        if (selfApproval && context.role !== "admin")
          throw new OperationError(
            403,
            "Only a workspace administrator may approve their own revision",
          );
        if (
          cmd.action === "approveContent" &&
          (revision.payload.creative as CreativeArtifact | undefined)
            ?.available !== true
        )
          throw new OperationError(
            400,
            "This revision needs valid generated artwork before approval. Revise the copy and preview first.",
          );
        const decision =
            cmd.action === "approveContent" ? "approved" : "rejected",
          reason = cmd.action === "rejectContent" ? cmd.reason : null;
        await tx.insert(m.marketingApprovals).values({
          id: crypto.randomUUID(),
          tenantId: context.tenantId,
          contentId: item.id,
          revisionId: revision.id,
          contentHash: revision.contentHash,
          assetHashes: revision.assetHashes,
          actorId: context.userId,
          decision,
          reason,
          selfApproved: selfApproval,
        });
        await tx
          .update(m.marketingContents)
          .set({ status: decision, version: item.version + 1 })
          .where(eq(m.marketingContents.id, item.id));
        await recordEvent(`content.${decision}`, "content", item.id, {
          revisionId: revision.id,
          contentHash: revision.contentHash,
          assetHashes: revision.assetHashes,
          ...(selfApproval ? { selfApproved: true } : {}),
        });
      } else if (cmd.action === "scheduleContent") {
        if (item.status !== "approved")
          throw new OperationError(
            409,
            "Approve this exact revision before scheduling",
          );
        const rev = (
          await tx
            .select()
            .from(m.marketingRevisions)
            .where(
              and(
                eq(m.marketingRevisions.tenantId, context.tenantId),
                eq(m.marketingRevisions.id, item.currentRevisionId),
              ),
            )
        )[0];
        const approval = (
          await tx
            .select()
            .from(m.marketingApprovals)
            .where(
              and(
                eq(m.marketingApprovals.tenantId, context.tenantId),
                eq(m.marketingApprovals.contentId, item.id),
                eq(m.marketingApprovals.revisionId, rev.id),
                eq(m.marketingApprovals.contentHash, rev.contentHash),
                eq(m.marketingApprovals.decision, "approved"),
              ),
            )
        )[0];
        if (
          (rev.payload.creative as CreativeArtifact | undefined)?.available !==
          true
        )
          throw new OperationError(
            409,
            "Revise this content and approve its exact generated artwork before scheduling.",
          );
        if (!approval || json(approval.assetHashes) !== json(rev.assetHashes))
          throw new OperationError(
            409,
            "Approval does not match the current content and asset hashes",
          );
        if (new Date(cmd.scheduledAt) <= new Date())
          throw new OperationError(400, "Schedule time must be in the future");
        await tx
          .update(m.marketingContents)
          .set({
            status: "scheduled",
            scheduledAt: new Date(cmd.scheduledAt),
            channel: cmd.channel,
            version: item.version + 1,
          })
          .where(eq(m.marketingContents.id, item.id));
        await recordEvent("content.scheduled", "content", item.id, {
          revisionId: rev.id,
          channel: cmd.channel,
          scheduledAt: cmd.scheduledAt,
        });
      } else if (cmd.action === "cancelSchedule") {
        if (item.status !== "scheduled")
          throw new OperationError(409, "Content is not scheduled");
        await tx
          .update(m.marketingContents)
          .set({
            status: "approved",
            scheduledAt: null,
            channel: null,
            version: item.version + 1,
          })
          .where(eq(m.marketingContents.id, item.id));
        await recordEvent("content.schedule_cancelled", "content", item.id);
      }
    }
    await tx.insert(m.marketingCommands).values({
      tenantId: context.tenantId,
      key,
      requestHash,
      result: { entityId },
    });
  });
  return getMarketingSnapshot(db, context);
}
async function requestBody(request: Request): Promise<unknown> {
  if (
    !request.headers
      .get("content-type")
      ?.toLowerCase()
      .startsWith("application/json")
  )
    throw new OperationError(415, "Use application/json");
  if (Number(request.headers.get("content-length") ?? 0) > 16384)
    throw new OperationError(413, "Request is too large");
  const reader = request.body?.getReader();
  if (!reader) throw new OperationError(400, "Invalid JSON");
  const chunks: Uint8Array[] = [];
  let size = 0;
  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.byteLength;
    if (size > 16384) {
      await reader.cancel();
      throw new OperationError(413, "Request is too large");
    }
    chunks.push(value);
  }
  const bytes = new Uint8Array(size);
  let offset = 0;
  for (const chunk of chunks) {
    bytes.set(chunk, offset);
    offset += chunk.byteLength;
  }
  try {
    return JSON.parse(new TextDecoder().decode(bytes)) as unknown;
  } catch {
    throw new OperationError(400, "Invalid JSON");
  }
}
export function handleMarketing(request: Request) {
  return withDatabase(async () => {
    try {
      if (request.method !== "GET") assertSameOrigin(request);
      const { db, context } = await authorize(request);
      manager(context);
      if (request.method === "GET")
        return Response.json(await getMarketingSnapshot(db, context), {
          headers: { "Cache-Control": "private, no-store" },
        });
      if (request.method !== "POST")
        throw new OperationError(405, "Method not allowed");
      const body = await requestBody(request);
      return Response.json(
        await mutateMarketing(
          db,
          context,
          body,
          request.headers.get("Idempotency-Key") ?? "",
        ),
        { headers: { "Cache-Control": "private, no-store" } },
      );
    } catch (e) {
      if (e instanceof OperationError)
        return Response.json(
          { error: e.message },
          { status: e.status, headers: { "Cache-Control": "no-store" } },
        );
      reportServerError(e, { route: "marketing", status: 503 });
      return Response.json(
        { error: "Marketing is unavailable. Please retry." },
        { status: 503, headers: { "Cache-Control": "no-store" } },
      );
    }
  });
}
