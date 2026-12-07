"use client";
import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type FormEvent,
} from "react";
import { useOperations } from "./operations-provider";
import { localDateTimeToIso } from "../lib/local-date";
import { generateCreative } from "../lib/creative";
import {
  buildCreativeArtifact,
  type CreativeArtifact,
} from "../lib/creative-artifact";
import * as Dialog from "@radix-ui/react-dialog";
import { readJsonBody } from "../lib/read-json";

type Division = "designer-pools" | "concrete-coating" | "design-renovation";
type Content = {
  id: string;
  title: string;
  division: Division;
  format: "static" | "carousel" | "reel";
  caption: string;
  headline: string;
  status: "draft" | "rejected" | "in_review" | "approved" | "scheduled";
  version: number;
  scheduledAt?: string | null;
  channel?: string | null;
  campaignId?: string | null;
  assetIds: string[];
  createdAt: string;
  creative?: CreativeArtifact | null;
  revisionAuthorId?: string;
};
type Campaign = {
  id: string;
  name: string;
  division: Division;
  objective: string;
  createdAt: string;
};
type Asset = {
  id: string;
  name: string;
  division: Division;
  sourceUrl: string;
  sha256: string;
  rights: string;
  consent: boolean;
};
type Event = {
  id: string;
  eventType?: string;
  createdAt: string;
  contentId?: string;
  detail?: string;
  details?: { selfApproved?: boolean } | null;
};
type Snapshot = {
  campaigns: Campaign[];
  assets: Asset[];
  contents: Content[];
  events: Event[];
};
const divisions: Array<[Division, string]> = [
  ["designer-pools", "Designer Pools"],
  ["concrete-coating", "Concrete Coating"],
  ["design-renovation", "Design & Renovation"],
];
const tabs = [
  "Overview",
  "Creative",
  "Library",
  "Calendar",
  "Approval queue",
  "Scheduled",
  "History",
  "Campaigns",
  "Reporting",
] as const;
type Tab = (typeof tabs)[number];
const empty: Snapshot = { campaigns: [], assets: [], contents: [], events: [] };
const dateText = (value?: string | null) =>
  value ? new Date(value).toLocaleString() : "Not scheduled";
// Mirrors the scheduleContent command schema in lib/marketing.ts.
const scheduleChannels = [
  ["instagram", "Instagram"],
  ["facebook", "Facebook"],
] as const;
type ScheduleChannel = (typeof scheduleChannels)[number][0];
type ContentDialog = { kind: "reject" | "schedule"; item: Content };

export function MarketingStudio() {
  const { data: workspace } = useOperations();
  const [snapshot, setSnapshot] = useState<Snapshot>(empty);
  const [hasLoaded, setHasLoaded] = useState(false);
  const hasLoadedRef = useRef(false);
  const [staleData, setStaleData] = useState(false);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [tab, setTab] = useState<Tab>("Overview");
  const [busy, setBusy] = useState(false);
  const idempotencyKeys = useRef(new Map<string, string>());
  const [selectedDivision, setSelectedDivision] =
    useState<Division>("designer-pools");
  const [draft, setDraft] = useState({
    title: "",
    format: "static" as Content["format"],
    headline: "",
    caption: "",
    campaignId: "",
    assetIds: [] as string[],
  });
  const [editing, setEditing] = useState<string | null>(null);
  const [editorVersion, setEditorVersion] = useState<number | null>(null);
  const [staleRevision, setStaleRevision] = useState(false);
  const [campaignOpen, setCampaignOpen] = useState(false);
  const [assetOpen, setAssetOpen] = useState(false);
  const [topic, setTopic] = useState("");
  const [contentDialog, setContentDialog] = useState<ContentDialog | null>(
    null,
  );
  const manager = workspace?.role === "admin" || workspace?.role === "manager";
  const reloadRevision = async () => {
    const latest = await refresh();
    if (!latest || !editing) return;
    const content = latest.contents.find((item) => item.id === editing);
    if (!content) return;
    setEditorVersion(content.version);
    setDraft({
      title: content.title,
      format: content.format,
      headline: content.headline,
      caption: content.caption,
      campaignId: content.campaignId ?? "",
      assetIds: content.assetIds ?? [],
    });
    setStaleRevision(false);
    setError("Latest revision loaded. Your unsaved changes were replaced.");
  };
  const refresh = useCallback(async (): Promise<Snapshot | null> => {
    setLoading(true);
    setError("");
    try {
      const response = await fetch("/api/marketing", { cache: "no-store" });
      const body = await readJsonBody(response);
      if (!response.ok)
        throw new Error(body.error || "Marketing workspace unavailable.");
      setSnapshot(body);
      hasLoadedRef.current = true;
      setHasLoaded(true);
      setStaleData(false);
      return body as Snapshot;
    } catch (e) {
      setError(
        e instanceof Error ? e.message : "Unable to load marketing records.",
      );
      setStaleData(hasLoadedRef.current);
      return null;
    } finally {
      setLoading(false);
    }
  }, []);
  useEffect(() => {
    if (manager) void refresh();
  }, [manager, refresh]);
  const mutate = async (action: string, fields: Record<string, unknown>) => {
    setBusy(true);
    setError("");
    setNotice("");
    const fingerprint = JSON.stringify({ action, ...fields });
    const key = idempotencyKeys.current.get(fingerprint) ?? crypto.randomUUID();
    idempotencyKeys.current.set(fingerprint, key);
    try {
      const response = await fetch("/api/marketing", {
        method: "POST",
        headers: { "Content-Type": "application/json", "Idempotency-Key": key },
        body: JSON.stringify({ action, ...fields }),
      });
      const body = await readJsonBody(response);
      if (!response.ok) {
        if (response.status === 409) setStaleRevision(true);
        throw new Error(body.error || "Unable to save marketing record.");
      }
      if (body.contents && body.campaigns) {
        setSnapshot(body);
        hasLoadedRef.current = true;
        setHasLoaded(true);
        setStaleData(false);
      } else await refresh();
      idempotencyKeys.current.delete(fingerprint);
      setNotice("Saved. Your marketing records are up to date.");
      return true;
    } catch (e) {
      setError(
        e instanceof Error ? e.message : "Unable to save marketing record.",
      );
      return false;
    } finally {
      setBusy(false);
    }
  };
  const records = useMemo(
    () => snapshot.contents.filter((c) => c.division === selectedDivision),
    [snapshot.contents, selectedDivision],
  );
  const visible =
    tab === "Approval queue"
      ? records.filter((c) => c.status === "in_review")
      : tab === "Scheduled" || tab === "Calendar"
        ? records.filter((c) => c.status === "scheduled")
        : tab === "History"
          ? records.filter((c) =>
              ["approved", "scheduled", "rejected"].includes(c.status),
            )
          : records;
  if (!workspace) return null;
  if (!manager)
    return (
      <main className="studio-denied">
        <p>Marketing Studio is available to managers and admins.</p>
      </main>
    );
  const edit = (content: Content) => {
    setEditing(content.id);
    setEditorVersion(content.version);
    setStaleRevision(false);
    setDraft({
      title: content.title,
      format: content.format,
      headline: content.headline,
      caption: content.caption,
      campaignId: content.campaignId ?? "",
      assetIds: content.assetIds ?? [],
    });
    setTab("Creative");
  };
  const generate = () => {
    const subject = topic.trim();
    if (!subject) {
      setNotice("");
      setError("Enter a creative topic to generate concept copy.");
      return;
    }
    const history = snapshot.contents
      .filter((item) => item.division === selectedDivision)
      .map((item) => ({
        headline: item.headline,
        topic: item.title,
        date: item.createdAt.slice(0, 10),
      }))
      .slice(-500);
    try {
      const result = generateCreative({
        division: selectedDivision,
        format: draft.format === "static" ? "post" : draft.format,
        topic: subject,
        history,
      });
      setTopic(subject);
      setDraft({
        ...draft,
        title: draft.title || result.topic,
        headline: result.headline,
        caption: result.caption,
      });
      setError("");
    } catch (reason) {
      setError(
        reason instanceof Error
          ? reason.message
          : "Could not generate this concept. Shorten the topic and retry.",
      );
    }
  };
  const submitContent = async (event: FormEvent) => {
    event.preventDefault();
    const fields = {
      title: draft.title,
      division: selectedDivision,
      format: draft.format,
      caption: draft.caption,
      headline: draft.headline,
      ...(draft.campaignId ? { campaignId: draft.campaignId } : {}),
      assetIds: draft.assetIds,
    };
    const ok = editing
      ? await mutate("reviseContent", {
          id: editing,
          version: editorVersion,
          title: fields.title,
          caption: fields.caption,
          headline: fields.headline,
          assetIds: fields.assetIds,
        })
      : await mutate("createContent", fields);
    if (ok) {
      setEditing(null);
      setEditorVersion(null);
      setStaleRevision(false);
      setDraft({
        title: "",
        format: "static",
        headline: "",
        caption: "",
        campaignId: "",
        assetIds: [],
      });
      setTab("Library");
    }
  };
  const submitCampaign = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    if (
      await mutate("createCampaign", {
        name: form.get("name"),
        division: selectedDivision,
        objective: form.get("objective"),
      })
    )
      setCampaignOpen(false);
  };
  const submitAsset = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    if (
      await mutate("registerAsset", {
        name: form.get("name"),
        division: selectedDivision,
        sourceUrl: form.get("sourceUrl"),
        sha256: form.get("sha256"),
        rights: form.get("rights"),
        consent: form.get("consent") === "on",
      })
    )
      setAssetOpen(false);
  };
  const action = (
    command: string,
    item: Content,
    more: Record<string, unknown> = {},
  ) => void mutate(command, { id: item.id, version: item.version, ...more });
  const dialogAction = async (
    command: "rejectContent" | "scheduleContent",
    fields: Record<string, unknown>,
  ) => {
    if (!contentDialog) return;
    const { item } = contentDialog;
    if (
      await mutate(command, { id: item.id, version: item.version, ...fields })
    )
      setContentDialog(null);
  };
  const savedContent = editing
    ? snapshot.contents.find((item) => item.id === editing)
    : undefined;
  const previewIsPinned = Boolean(
    savedContent?.creative &&
    savedContent.title === draft.title &&
    savedContent.headline === draft.headline &&
    savedContent.caption === draft.caption,
  );
  const previewArtifact =
    tab === "Creative"
      ? previewIsPinned
        ? savedContent!.creative!
        : buildCreativeArtifact({
            division: selectedDivision,
            format: draft.format,
            title: draft.title,
            headline: draft.headline,
            caption: draft.caption,
          })
      : null;
  return (
    <div className="marketing-studio">
      <div className="studio-heading">
        <div>
          <span className="studio-eyebrow">APEX · BRAND OPERATIONS</span>
          <h1>Marketing Studio</h1>
          <p>
            Plan campaigns, shape creative, and move content through review.
          </p>
        </div>
        <button
          className="studio-button studio-button-primary"
          onClick={() => {
            setEditing(null);
            setEditorVersion(null);
            setStaleRevision(false);
            setDraft({
              title: "",
              format: "static",
              headline: "",
              caption: "",
              campaignId: "",
              assetIds: [],
            });
            setTab("Creative");
          }}
        >
          ＋ Create content
        </button>
      </div>
      <div className="studio-toolbar">
        <div
          className="studio-tabs"
          role="tablist"
          aria-label="Marketing Studio sections"
        >
          {tabs.map((item) => (
            <button
              role="tab"
              aria-selected={tab === item}
              className={tab === item ? "selected" : ""}
              key={item}
              onClick={() => setTab(item)}
            >
              {item}
            </button>
          ))}
        </div>
        <label className="studio-division">
          Division
          <select
            disabled={!!editing}
            value={selectedDivision}
            onChange={(e) => setSelectedDivision(e.target.value as Division)}
          >
            {divisions.map(([value, label]) => (
              <option key={value} value={value}>
                {label}
              </option>
            ))}
          </select>
        </label>
      </div>
      {error && (
        <div className="studio-alert" role="alert">
          <span>
            {staleData ? `Showing last loaded marketing data. ${error}` : error}
          </span>
          <button
            onClick={() =>
              staleRevision ? void reloadRevision() : void refresh()
            }
          >
            {staleRevision ? "Reload current revision" : "Retry"}
          </button>
        </div>
      )}
      {notice && (
        <p className="studio-notice" role="status">
          {notice}
        </p>
      )}
      <div className="studio-body">
        {tab === "Overview" && (
          <>
            <div className="studio-welcome">
              <div>
                <span className="studio-eyebrow">WORKFLOW OVERVIEW</span>
                <h2>Good work starts with a clear brief.</h2>
                <p>
                  Keep campaign direction, approved creative, and planned
                  publishing in one place.
                </p>
              </div>
              <button
                className="studio-button"
                onClick={() => setCampaignOpen(true)}
              >
                ＋ New campaign
              </button>
            </div>
            <div className="studio-stat-grid">
              {[
                [
                  "Campaigns",
                  snapshot.campaigns.filter(
                    (x) => x.division === selectedDivision,
                  ).length,
                ],
                [
                  "Content drafts",
                  records.filter((x) => x.status === "draft").length,
                ],
                [
                  "In review",
                  records.filter((x) => x.status === "in_review").length,
                ],
                [
                  "Scheduled internally",
                  records.filter((x) => x.status === "scheduled").length,
                ],
              ].map(([label, count]) => (
                <article className="studio-stat" key={label}>
                  <span>{label}</span>
                  <strong>{loading || !hasLoaded ? "—" : count}</strong>
                </article>
              ))}
            </div>
            <div className="studio-columns">
              <section className="studio-panel">
                <header>
                  <div>
                    <span className="studio-eyebrow">NEXT UP</span>
                    <h3>Review queue</h3>
                  </div>
                  <button onClick={() => setTab("Approval queue")}>
                    View queue →
                  </button>
                </header>
                {!hasLoaded ? (
                  <Empty
                    title="Review queue unavailable"
                    detail="Load current marketing records to see items waiting for review."
                  />
                ) : records.filter((x) => x.status === "in_review").slice(0, 3)
                    .length ? (
                  records
                    .filter((x) => x.status === "in_review")
                    .slice(0, 3)
                    .map((item) => (
                      <ContentRow key={item.id} item={item} onEdit={edit} />
                    ))
                ) : (
                  <Empty
                    title="Nothing waiting for review"
                    detail="Submitted content will appear here for a manager to review."
                  />
                )}
              </section>
              <section className="studio-panel">
                <header>
                  <div>
                    <span className="studio-eyebrow">PLANNED</span>
                    <h3>Upcoming content</h3>
                  </div>
                  <button onClick={() => setTab("Calendar")}>
                    Open calendar →
                  </button>
                </header>
                {!hasLoaded ? (
                  <Empty
                    title="Schedule unavailable"
                    detail="Load current marketing records to see planned content."
                  />
                ) : records.filter((x) => x.status === "scheduled").length ? (
                  records
                    .filter((x) => x.status === "scheduled")
                    .slice(0, 3)
                    .map((item) => (
                      <ContentRow key={item.id} item={item} onEdit={edit} />
                    ))
                ) : (
                  <Empty
                    title="No content scheduled"
                    detail="Only internal scheduling is available here. Nothing is published automatically."
                  />
                )}
              </section>
            </div>
          </>
        )}
        {tab === "Creative" && (
          <section className="studio-panel studio-creative">
            <div className="studio-panel-heading">
              <div>
                <span className="studio-eyebrow">CREATIVE WORKSPACE</span>
                <h2>{editing ? "Revise content" : "Create content"}</h2>
                <p>
                  Draft copy, choose a format, and preview the creative before
                  review.
                </p>
              </div>
              <button
                className="studio-button"
                onClick={() => {
                  setCampaignOpen(true);
                }}
              >
                ＋ Campaign
              </button>
            </div>
            <div className="creative-grid">
              <form className="studio-form" onSubmit={submitContent}>
                <label>
                  Content title
                  <input
                    disabled={busy}
                    required
                    value={draft.title}
                    onChange={(e) =>
                      setDraft({ ...draft, title: e.target.value })
                    }
                    placeholder="e.g. A quieter kind of backyard"
                    maxLength={200}
                  />
                </label>
                <div className="studio-form-row">
                  <label>
                    Format
                    <select
                      disabled={busy || !!editing}
                      value={draft.format}
                      onChange={(e) =>
                        setDraft({
                          ...draft,
                          format: e.target.value as Content["format"],
                        })
                      }
                    >
                      <option value="static">Static</option>
                      <option value="carousel">Carousel</option>
                      <option value="reel">Reel</option>
                    </select>
                  </label>
                  <label>
                    Campaign
                    <select
                      disabled={busy || !!editing}
                      value={draft.campaignId}
                      onChange={(e) =>
                        setDraft({ ...draft, campaignId: e.target.value })
                      }
                    >
                      <option value="">No campaign</option>
                      {snapshot.campaigns
                        .filter((c) => c.division === selectedDivision)
                        .map((c) => (
                          <option key={c.id} value={c.id}>
                            {c.name}
                          </option>
                        ))}
                    </select>
                  </label>
                </div>
                <label>
                  Creative topic
                  <input
                    disabled={busy}
                    value={topic}
                    onChange={(e) => setTopic(e.target.value)}
                    placeholder="e.g. relaxing poolside evenings"
                    maxLength={180}
                  />
                </label>
                <button
                  type="button"
                  className="studio-button"
                  disabled={busy}
                  onClick={generate}
                >
                  Generate concept copy
                </button>
                <label>
                  Headline
                  <input
                    disabled={busy}
                    value={draft.headline}
                    onChange={(e) =>
                      setDraft({ ...draft, headline: e.target.value })
                    }
                    placeholder="A place to come home to"
                    maxLength={300}
                  />
                </label>
                <label>
                  Caption
                  <textarea
                    disabled={busy}
                    rows={5}
                    value={draft.caption}
                    onChange={(e) =>
                      setDraft({ ...draft, caption: e.target.value })
                    }
                    placeholder="Write a caption for this content…"
                    maxLength={5000}
                  />
                </label>
                {snapshot.assets.filter(
                  (asset) => asset.division === selectedDivision,
                ).length > 0 && (
                  <fieldset className="studio-assets">
                    <legend>Creative assets</legend>
                    {snapshot.assets
                      .filter((asset) => asset.division === selectedDivision)
                      .map((asset) => (
                        <label key={asset.id}>
                          <input
                            type="checkbox"
                            disabled={
                              busy ||
                              !asset.consent ||
                              asset.rights === "concept"
                            }
                            checked={draft.assetIds.includes(asset.id)}
                            onChange={(e) =>
                              setDraft({
                                ...draft,
                                assetIds: e.target.checked
                                  ? [...draft.assetIds, asset.id]
                                  : draft.assetIds.filter(
                                      (id) => id !== asset.id,
                                    ),
                              })
                            }
                          />
                          {asset.name} · {asset.rights}
                        </label>
                      ))}
                  </fieldset>
                )}
                <div className="studio-form-actions">
                  <button
                    className="studio-button studio-button-primary"
                    disabled={busy}
                  >
                    {busy
                      ? "Saving…"
                      : editing
                        ? "Save revision"
                        : "Save draft"}
                  </button>
                  <button
                    type="button"
                    className="studio-button"
                    disabled={busy}
                    onClick={() => setAssetOpen(true)}
                  >
                    ＋ Register asset
                  </button>
                </div>
              </form>
              <CreativePreview artifact={previewArtifact!} />
            </div>
          </section>
        )}
        {tab === "Campaigns" && (
          <section className="studio-panel">
            <header>
              <div>
                <span className="studio-eyebrow">CAMPAIGN PLANNING</span>
                <h2>Campaigns</h2>
              </div>
              <button
                className="studio-button studio-button-primary"
                onClick={() => setCampaignOpen(true)}
              >
                ＋ New campaign
              </button>
            </header>
            {snapshot.campaigns
              .filter((c) => c.division === selectedDivision)
              .map((c) => (
                <article className="studio-campaign" key={c.id}>
                  <div>
                    <h3>{c.name}</h3>
                    <p>{c.objective}</p>
                  </div>
                  <span>
                    {
                      snapshot.contents.filter(
                        (item) => item.campaignId === c.id,
                      ).length
                    }{" "}
                    content items
                  </span>
                </article>
              ))}
            {!hasLoaded && (
              <Empty
                title={loading ? "Loading campaigns…" : "Campaigns unavailable"}
                detail={
                  loading
                    ? "Marketing records are loading."
                    : "Load current marketing records to see campaigns."
                }
              />
            )}
            {hasLoaded &&
              !snapshot.campaigns.some(
                (c) => c.division === selectedDivision,
              ) && (
                <Empty
                  title="No campaigns yet"
                  detail="Create a campaign to give content a shared objective."
                />
              )}
          </section>
        )}
        {tab === "Library" && (
          <section className="studio-panel">
            <header>
              <div>
                <span className="studio-eyebrow">CONTENT LIBRARY</span>
                <h2>Content</h2>
              </div>
              <button
                className="studio-button"
                onClick={() => setAssetOpen(true)}
              >
                ＋ Register asset
              </button>
            </header>
            <RecordList
              items={visible}
              onEdit={edit}
              action={action}
              onDialog={(kind, item) => setContentDialog({ kind, item })}
              busy={busy}
              viewerId={workspace.currentUser.id}
              viewerIsAdmin={workspace.role === "admin"}
            />
            <div className="studio-assets-library">
              <h3>Registered asset metadata</h3>
              {snapshot.assets.filter(
                (asset) => asset.division === selectedDivision,
              ).length ? (
                snapshot.assets
                  .filter((asset) => asset.division === selectedDivision)
                  .map((asset) => (
                    <article key={asset.id}>
                      <div>
                        <strong>{asset.name}</strong>
                        <small>{asset.sourceUrl}</small>
                      </div>
                      <span>
                        {asset.rights} ·{" "}
                        {asset.consent ? "consent recorded" : "consent missing"}
                      </span>
                      <code>{asset.sha256}</code>
                    </article>
                  ))
              ) : (
                <p>No asset metadata recorded for this division.</p>
              )}
            </div>
          </section>
        )}
        {(
          ["Calendar", "Approval queue", "Scheduled", "History"] as Tab[]
        ).includes(tab) && (
          <section className="studio-panel">
            <header>
              <div>
                <span className="studio-eyebrow">{tab.toUpperCase()}</span>
                <h2>{tab}</h2>
              </div>
            </header>
            {tab === "Calendar" && (
              <p className="studio-hint">
                Planned dates reflect internal coordination. Publishing requires
                a connected channel workflow.
              </p>
            )}
            <RecordList
              items={visible}
              onEdit={edit}
              action={action}
              onDialog={(kind, item) => setContentDialog({ kind, item })}
              busy={busy}
              viewerId={workspace.currentUser.id}
              viewerIsAdmin={workspace.role === "admin"}
            />
          </section>
        )}
        {tab === "Reporting" && (
          <section className="studio-panel">
            <header>
              <div>
                <span className="studio-eyebrow">REPORTING</span>
                <h2>Workflow activity</h2>
              </div>
            </header>
            <p className="studio-hint">
              These are recorded workflow counts only. No reach, engagement, or
              publishing metrics are available until a channel integration
              exists.
            </p>
            <div className="studio-stat-grid">
              <article className="studio-stat">
                <span>Drafts</span>
                <strong>
                  {!hasLoaded || loading
                    ? "—"
                    : records.filter((x) => x.status === "draft").length}
                </strong>
              </article>
              <article className="studio-stat">
                <span>Submitted for review</span>
                <strong>
                  {!hasLoaded || loading
                    ? "—"
                    : records.filter((x) => x.status === "in_review").length}
                </strong>
              </article>
              <article className="studio-stat">
                <span>Approved</span>
                <strong>
                  {!hasLoaded || loading
                    ? "—"
                    : records.filter((x) => x.status === "approved").length}
                </strong>
              </article>
              <article className="studio-stat">
                <span>Scheduled internally</span>
                <strong>
                  {!hasLoaded || loading
                    ? "—"
                    : records.filter((x) => x.status === "scheduled").length}
                </strong>
              </article>
            </div>
            {snapshot.events.length > 0 && (
              <div className="studio-events">
                {snapshot.events.slice(0, 10).map((event) => (
                  <p key={event.id}>
                    {event.eventType || "Workflow event"}
                    {event.details?.selfApproved
                      ? " (owner exception)"
                      : ""} · {dateText(event.createdAt)}
                  </p>
                ))}
              </div>
            )}
          </section>
        )}
      </div>
      {campaignOpen && (
        <Modal title="New campaign" onClose={() => setCampaignOpen(false)}>
          <form className="studio-form" onSubmit={submitCampaign}>
            <label>
              Campaign name
              <input
                name="name"
                required
                placeholder="Spring backyard refresh"
              />
            </label>
            <label>
              Objective
              <textarea
                name="objective"
                required
                rows={3}
                placeholder="What should this campaign accomplish?"
              />
            </label>
            <button
              className="studio-button studio-button-primary"
              disabled={busy}
            >
              Create campaign
            </button>
          </form>
        </Modal>
      )}
      {contentDialog?.kind === "reject" && (
        <RequestChangesDialog
          item={contentDialog.item}
          busy={busy}
          error={error}
          onClose={() => setContentDialog(null)}
          onSubmit={(reason) => dialogAction("rejectContent", { reason })}
        />
      )}
      {contentDialog?.kind === "schedule" && (
        <ScheduleDialog
          item={contentDialog.item}
          busy={busy}
          error={error}
          onClose={() => setContentDialog(null)}
          onSubmit={(scheduledAt, channel) =>
            dialogAction("scheduleContent", { scheduledAt, channel })
          }
        />
      )}
      {assetOpen && (
        <Modal
          title="Register creative asset"
          onClose={() => setAssetOpen(false)}
        >
          <form className="studio-form" onSubmit={submitAsset}>
            <label>
              Asset name
              <input name="name" required disabled={busy} />
            </label>
            <label>
              Source URL
              <input
                name="sourceUrl"
                type="url"
                pattern="https://.*"
                required
                placeholder="https://…"
                disabled={busy}
              />
            </label>
            <label>
              Recorded SHA-256 checksum
              <input
                name="sha256"
                pattern="[A-Fa-f0-9]{64}"
                required
                disabled={busy}
              />
            </label>
            <label>
              Recorded rights
              <select name="rights" disabled={busy}>
                <option value="owned">Owned</option>
                <option value="licensed">Licensed</option>
              </select>
            </label>
            <label className="studio-check">
              <input name="consent" type="checkbox" disabled={busy} /> Required
              consent is recorded
            </label>
            <p className="studio-hint">
              Asset details and rights are recorded as supplied. Source media is
              not uploaded or verified here.
            </p>
            <button
              className="studio-button studio-button-primary"
              disabled={busy}
            >
              Register asset
            </button>
          </form>
        </Modal>
      )}
    </div>
  );
}

function Empty({ title, detail }: { title: string; detail: string }) {
  return (
    <div className="studio-empty">
      <span>✳</span>
      <strong>{title}</strong>
      <p>{detail}</p>
    </div>
  );
}
function ContentRow({
  item,
  onEdit,
}: {
  item: Content;
  onEdit: (item: Content) => void;
}) {
  return (
    <article className="studio-content-row">
      <div>
        <h4>{item.title}</h4>
        <p>
          {item.format} · Updated {dateText(item.createdAt)}
        </p>
      </div>
      <span className={`studio-status status-${item.status}`}>
        {item.status.replace("_", " ")}
      </span>
      <button onClick={() => onEdit(item)}>Open</button>
    </article>
  );
}
function RecordList({
  items,
  onEdit,
  action,
  onDialog,
  busy,
  viewerId,
  viewerIsAdmin,
}: {
  items: Content[];
  onEdit: (item: Content) => void;
  action: (
    command: string,
    item: Content,
    more?: Record<string, unknown>,
  ) => void;
  onDialog: (kind: ContentDialog["kind"], item: Content) => void;
  busy: boolean;
  viewerId: string;
  viewerIsAdmin: boolean;
}) {
  return items.length ? (
    <div className="studio-record-list">
      {items.map((item) => (
        <article className="studio-record" key={item.id}>
          <div className="studio-record-main">
            <div>
              <span className={`studio-status status-${item.status}`}>
                {item.status.replace("_", " ")}
              </span>
              <span className="studio-format">{item.format}</span>
            </div>
            <h3>{item.title}</h3>
            <p>{item.headline || item.caption || "No copy added yet."}</p>
            <small>
              {item.campaignId ? "Campaign linked" : "No campaign"} ·{" "}
              {item.scheduledAt ? dateText(item.scheduledAt) : "No schedule"} ·
              revision {item.version}
            </small>
          </div>
          <div className="studio-record-actions">
            <button className="studio-button" onClick={() => onEdit(item)}>
              Edit
            </button>
            {(item.status === "draft" || item.status === "rejected") && (
              <button
                disabled={busy}
                onClick={() => action("submitContent", item)}
              >
                {item.status === "rejected" ? "Resubmit" : "Submit"}
              </button>
            )}
            {item.status === "in_review" &&
              (item.revisionAuthorId !== viewerId ? (
                <>
                  <button
                    disabled={busy}
                    onClick={() => action("approveContent", item)}
                  >
                    Approve
                  </button>
                  <button
                    disabled={busy}
                    onClick={() => onDialog("reject", item)}
                  >
                    Request changes
                  </button>
                </>
              ) : viewerIsAdmin ? (
                <>
                  <button
                    disabled={busy}
                    aria-describedby={`own-revision-${item.id}`}
                    onClick={() =>
                      action("approveContent", item, { selfApproval: true })
                    }
                  >
                    Approve as owner exception
                  </button>
                  <button
                    disabled={busy}
                    onClick={() => onDialog("reject", item)}
                  >
                    Request changes
                  </button>
                  <small id={`own-revision-${item.id}`}>
                    You wrote this revision. Approving it yourself is recorded
                    as an owner exception to separation of duties.
                  </small>
                </>
              ) : (
                <>
                  <button disabled aria-describedby={`own-revision-${item.id}`}>
                    Approve
                  </button>
                  <button
                    disabled={busy}
                    onClick={() => onDialog("reject", item)}
                  >
                    Request changes
                  </button>
                  <small id={`own-revision-${item.id}`}>
                    You wrote this revision, so another manager or administrator
                    must approve it.
                  </small>
                </>
              ))}
            {item.status === "approved" && (
              <button
                disabled={busy}
                onClick={() => onDialog("schedule", item)}
              >
                Schedule
              </button>
            )}
            {item.status === "scheduled" && (
              <button
                disabled={busy}
                onClick={() => action("cancelSchedule", item)}
              >
                Cancel schedule
              </button>
            )}
          </div>
        </article>
      ))}
    </div>
  ) : (
    <Empty
      title="No records in this view"
      detail="Create content or change the division to see saved work here."
    />
  );
}
function CreativePreview({ artifact }: { artifact: CreativeArtifact }) {
  const dataUrl = (svg: string) =>
    `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`;
  return (
    <aside className="creative-preview">
      <div className="preview-label">
        <span>PREVIEW · {artifact.rendererVersion}</span>
        <span>ROTATION {artifact.rotation}</span>
      </div>
      {artifact.available ? (
        <>
          {artifact.storyboard.length ? (
            <div className="preview-storyboard">
              <span>CONCEPT STORYBOARD · NOT A VIDEO</span>
              {artifact.storyboard.map((scene, index) => (
                <article key={scene}>
                  <b>0{index + 1}</b>
                  <p>{scene}</p>
                </article>
              ))}
              {artifact.svgs[0] && (
                <img
                  alt="Concept illustration title card"
                  src={dataUrl(artifact.svgs[0])}
                />
              )}
            </div>
          ) : (
            <div className="preview-slides">
              {artifact.svgs.map((svg, index) => (
                <article key={index}>
                  <img
                    alt={`Concept illustration${artifact.svgs.length > 1 ? `, slide ${index + 1}` : ""}`}
                    src={dataUrl(svg)}
                  />
                  <a
                    download={`apex-concept-${index + 1}.svg`}
                    href={dataUrl(svg)}
                  >
                    Download SVG
                  </a>
                </article>
              ))}
            </div>
          )}
        </>
      ) : (
        <div className="studio-preview-unavailable">
          <strong>Artwork preview unavailable</strong>
          <ul>
            {artifact.issues.map((issue) => (
              <li key={issue}>{issue}</li>
            ))}
          </ul>
          <p>
            Your copy is preserved. Shorten the copy to generate artwork and
            submit it for approval.
          </p>
        </div>
      )}
      <p className="preview-disclaimer">
        Concept illustration · does not depict a completed project
      </p>
    </aside>
  );
}
function Modal({
  title,
  onClose,
  children,
}: {
  title: string;
  onClose: () => void;
  children: React.ReactNode;
}) {
  return (
    <Dialog.Root
      open
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
    >
      <Dialog.Portal>
        <Dialog.Overlay className="studio-modal-backdrop" />
        <Dialog.Content className="studio-modal">
          <header>
            <Dialog.Title>{title}</Dialog.Title>
            <Dialog.Close asChild>
              <button aria-label="Close">×</button>
            </Dialog.Close>
          </header>
          {children}
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}
function FormError({ message }: { message: string }) {
  return message ? (
    <p className="studio-alert" role="alert">
      {message}
    </p>
  ) : null;
}
function RequestChangesDialog({
  item,
  busy,
  error,
  onClose,
  onSubmit,
}: {
  item: Content;
  busy: boolean;
  error: string;
  onClose: () => void;
  onSubmit: (reason: string) => void;
}) {
  const [reason, setReason] = useState("");
  const [invalid, setInvalid] = useState("");
  const submit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const trimmed = reason.trim();
    if (!trimmed) {
      setInvalid("Enter the changes this content needs.");
      return;
    }
    setInvalid("");
    onSubmit(trimmed);
  };
  return (
    <Modal title="Request changes" onClose={onClose}>
      <form className="studio-form" onSubmit={submit} noValidate>
        <p className="studio-hint">{item.title}</p>
        <FormError message={invalid || error} />
        <label>
          Reason for requesting changes
          <textarea
            name="reason"
            rows={4}
            required
            maxLength={1000}
            value={reason}
            onChange={(event) => setReason(event.target.value)}
            aria-invalid={Boolean(invalid)}
            disabled={busy}
          />
        </label>
        <button
          type="submit"
          className="studio-button studio-button-primary"
          disabled={busy}
        >
          Send back for changes
        </button>
      </form>
    </Modal>
  );
}
function ScheduleDialog({
  item,
  busy,
  error,
  onClose,
  onSubmit,
}: {
  item: Content;
  busy: boolean;
  error: string;
  onClose: () => void;
  onSubmit: (scheduledAt: string, channel: ScheduleChannel) => void;
}) {
  const [when, setWhen] = useState("");
  const [channel, setChannel] = useState("");
  const [invalid, setInvalid] = useState("");
  const submit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const scheduledAt = localDateTimeToIso(when);
    if (!scheduledAt) {
      setInvalid("Choose a valid date and time.");
      return;
    }
    if (Date.parse(scheduledAt) <= Date.now()) {
      setInvalid("Choose a date and time in the future.");
      return;
    }
    const selected = scheduleChannels.find(([value]) => value === channel);
    if (!selected) {
      setInvalid("Choose a channel.");
      return;
    }
    setInvalid("");
    onSubmit(scheduledAt, selected[0]);
  };
  return (
    <Modal title="Schedule content" onClose={onClose}>
      <form className="studio-form" onSubmit={submit} noValidate>
        <p className="studio-hint">
          {item.title}. Times are in your local time zone. Scheduling records an
          internal plan; publishing requires a connected channel workflow.
        </p>
        <FormError message={invalid || error} />
        <label>
          Date and time
          <input
            name="scheduledAt"
            type="datetime-local"
            required
            value={when}
            onChange={(event) => setWhen(event.target.value)}
            aria-invalid={invalid.includes("date")}
            disabled={busy}
          />
        </label>
        <label>
          Channel
          <select
            name="channel"
            required
            value={channel}
            onChange={(event) => setChannel(event.target.value)}
            aria-invalid={invalid.includes("channel")}
            disabled={busy}
          >
            <option value="">Choose a channel</option>
            {scheduleChannels.map(([value, label]) => (
              <option key={value} value={value}>
                {label}
              </option>
            ))}
          </select>
        </label>
        <button
          type="submit"
          className="studio-button studio-button-primary"
          disabled={busy}
        >
          Schedule
        </button>
      </form>
    </Modal>
  );
}
