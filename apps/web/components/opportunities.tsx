"use client";
import { disambiguateStaff } from "../lib/staff-labels";
import Link from "next/link";
import { useEffect, useState, type FormEvent } from "react";
import { useForm } from "react-hook-form";
import {
  ArrowUpRight,
  Plus,
  Search,
  Phone,
  Mail,
  CalendarClock,
} from "lucide-react";
import { useOperations } from "./operations-provider";
import { Button, EmptyState, PageHeader, StatusBadge } from "./ui";
import { GenerateProposalAction } from "./proposal-launchpad";
import { OpportunityLinkedRecords } from "./linked-records";
import { formatStaffDateTime } from "../lib/staff-time";
import {
  INQUIRY_RECEIPT_SUMMARY,
  inquiryFacts,
  isInquiryReceipt,
  withoutDuplicateReceipts,
} from "../lib/inquiry-display";
import {
  divisionLabels as divisions,
  stages,
  qualifications,
  leadInput,
  formatPropertyAddress,
  type Lead,
  type Property,
} from "../lib/crm";
import { rebaseAfterOwnChange, type OwnChange } from "../lib/lead-baseline";
import { useTodayKey } from "./use-local-today";
import { readJsonBody } from "../lib/read-json";
import {
  activityFieldLabel,
  activityReference,
  type ActivityNames,
} from "../lib/crm-history";
import {
  CRM_SNAPSHOT_LEAD_LIMIT,
  SEARCH_QUERY_MAX,
  type CrmSnapshot,
  type OpportunityPage,
} from "../lib/crm";
import "./opportunities.css";

const label = (value: string) =>
  value.replaceAll("_", " ").replace(/^./, (c) => c.toUpperCase());
const dateLabel = (value: string | null) =>
  value
    ? new Date(`${value.slice(0, 10)}T12:00:00`).toLocaleDateString("en-US", {
        month: "short",
        day: "numeric",
        year: "numeric",
      })
    : "Not scheduled";
function Options({ values }: { values: readonly string[] }) {
  return values.map((v) => (
    <option key={v} value={v}>
      {label(v)}
    </option>
  ));
}
function AccessDenied() {
  return (
    <EmptyState
      kind="locked"
      title="Opportunities access restricted"
      description="Lead intake and customer inquiries are available to managers and administrators."
    />
  );
}

export function OpportunitiesView() {
  const { data, refresh } = useOperations();
  const today = useTodayKey();
  const [query, setQuery] = useState("");
  const [filters, setFilters] = useState({
    division: "",
    source: "",
    stage: "",
    owner: "",
    qualification: "",
    view: "active",
    sort: "followup",
  });
  const [creating, setCreating] = useState(false);
  // "All opportunities" (including won and lost) is searched on the server, one
  // page at a time; the Active and New views filter the open-pipeline snapshot.
  const [debouncedQuery, setDebouncedQuery] = useState("");
  useEffect(() => {
    const timer = setTimeout(() => setDebouncedQuery(query.trim()), 250);
    return () => clearTimeout(timer);
  }, [query]);
  const searchParams =
    filters.view === "all"
      ? new URLSearchParams(
          Object.entries({
            view: "all",
            q: debouncedQuery,
            division: filters.division,
            source: filters.source.trim(),
            stage: filters.stage,
            owner: filters.owner,
            qualification: filters.qualification,
          }).filter(([, value]) => value),
        ).toString()
      : null;
  const [remote, setRemote] = useState<
    (OpportunityPage & { params: string; failed?: boolean }) | null
  >(null);
  const [loadingMore, setLoadingMore] = useState(false);
  const [retry, setRetry] = useState(0);
  useEffect(() => {
    if (searchParams === null) return;
    let cancelled = false;
    fetch(`/api/opportunities?${searchParams}`, { cache: "no-store" })
      .then(async (response) => {
        const body = await readJsonBody(response);
        if (cancelled) return;
        setRemote(
          response.ok && Array.isArray(body?.leads)
            ? {
                params: searchParams,
                leads: body.leads,
                nextCursor: body.nextCursor ?? null,
              }
            : {
                params: searchParams,
                leads: [],
                nextCursor: null,
                failed: true,
              },
        );
      })
      .catch(() => {
        if (!cancelled)
          setRemote({
            params: searchParams,
            leads: [],
            nextCursor: null,
            failed: true,
          });
      });
    return () => {
      cancelled = true;
    };
  }, [searchParams, retry]);
  if (!data) return null;
  if (data.role === "member") return <AccessDenied />;
  const crm = data.crm;
  if (!crm)
    return (
      <EmptyState
        kind="error"
        title="Opportunities unavailable"
        description="Lead data could not be loaded. Retry to reconnect."
        action={<Button onClick={() => void refresh()}>Retry</Button>}
      />
    );
  const leads = crm.leads;
  const staffNames = disambiguateStaff(data.users);
  const active = leads.filter((lead) => !["won", "lost"].includes(lead.stage));
  const serverView = filters.view === "all";
  const page = remote && remote.params === searchParams ? remote : null;
  async function loadMore() {
    if (!page?.nextCursor || searchParams === null) return;
    setLoadingMore(true);
    try {
      const response = await fetch(
        `/api/opportunities?${searchParams}&cursor=${encodeURIComponent(page.nextCursor)}`,
        { cache: "no-store" },
      );
      const body = await readJsonBody(response);
      if (!response.ok || !Array.isArray(body?.leads))
        throw new Error(body?.error || "Unable to load more opportunities.");
      setRemote((current) =>
        current && current.params === page.params
          ? {
              ...current,
              leads: [...current.leads, ...body.leads],
              nextCursor: body.nextCursor ?? null,
            }
          : current,
      );
    } catch {
      setRemote((current) =>
        current && current.params === page.params
          ? { ...current, failed: true }
          : current,
      );
    } finally {
      setLoadingMore(false);
    }
  }
  const filtered = serverView
    ? (page?.leads ?? [])
    : leads.filter(
        (lead) =>
          (filters.view !== "active" ||
            !["won", "lost"].includes(lead.stage)) &&
          (filters.view !== "new" || lead.stage === "new") &&
          (!filters.division || lead.division === filters.division) &&
          (!filters.source.trim() || lead.source === filters.source.trim()) &&
          (!filters.stage || lead.stage === filters.stage) &&
          (!filters.qualification ||
            lead.qualification === filters.qualification) &&
          (!filters.owner ||
            (filters.owner === "unassigned"
              ? !lead.ownerId
              : lead.ownerId === filters.owner)) &&
          `${lead.name} ${lead.email} ${lead.phone} ${lead.serviceInterest} ${lead.details}`
            .toLowerCase()
            .includes(query.toLowerCase()),
      );
  // Server pages arrive newest first; the snapshot views sort locally.
  const records = serverView
    ? filtered
    : [...filtered].sort((a, b) =>
        filters.sort === "name"
          ? a.name.localeCompare(b.name)
          : filters.sort === "newest"
            ? b.createdAt.localeCompare(a.createdAt)
            : (a.nextFollowUp || "9999").localeCompare(
                b.nextFollowUp || "9999",
              ) || b.createdAt.localeCompare(a.createdAt),
      );
  const hasFilters =
    Boolean(query.trim()) ||
    Object.entries(filters).some(
      ([key, value]) => !["view", "sort"].includes(key) && value.trim(),
    );
  const setFilter = (key: keyof typeof filters, value: string) =>
    setFilters({ ...filters, [key]: value });
  return (
    <div className="crm-workspace">
      <PageHeader
        eyebrow="Pipeline"
        title="Opportunities"
        description="Every inquiry, a clear next step."
      >
        <Button variant="primary" onClick={() => setCreating(!creating)}>
          <Plus size={16} /> Add opportunity
        </Button>
      </PageHeader>
      <div className="crm-metrics">
        <div>
          <span>Active opportunities</span>
          <strong>{crm.counts.open}</strong>
        </div>
        <div>
          <span>New inquiries</span>
          <strong>{crm.counts.new}</strong>
        </div>
        <div>
          <span>Follow-up due</span>
          <strong>
            {
              active.filter((l) => l.nextFollowUp && l.nextFollowUp <= today)
                .length
            }
          </strong>
          {crm.truncated && (
            <small>Among the {CRM_SNAPSHOT_LEAD_LIMIT} most urgent</small>
          )}
        </div>
        <div>
          <span>Consultations scheduled</span>
          <strong>
            {
              active.filter(
                (l) => l.consultationDate && l.consultationDate >= today,
              ).length
            }
          </strong>
          {crm.truncated && (
            <small>Among the {CRM_SNAPSHOT_LEAD_LIMIT} most urgent</small>
          )}
        </div>
      </div>
      {creating && (
        <section className="panel crm-section">
          <h2>New opportunity</h2>
          <p>Capture the contact and what they have in mind.</p>
          <LeadForm
            onClose={() => setCreating(false)}
            // A new lead belongs in the server-searched All opportunities list too.
            onSaved={() => setRetry((n) => n + 1)}
          />
        </section>
      )}
      <section className="panel crm-list-panel">
        <div className="crm-list-heading">
          <div className="crm-tabs" aria-label="Opportunity view">
            {[
              ["active", "Active leads"],
              ["new", "New leads"],
              ["all", "All opportunities"],
            ].map(([value, title]) => (
              <button
                key={value}
                type="button"
                aria-pressed={filters.view === value}
                onClick={() => setFilter("view", value)}
              >
                {title}
              </button>
            ))}
          </div>
          <span className="crm-result-count" role="status">
            {serverView && !page
              ? "Loading…"
              : `${records.length}${serverView && page?.nextCursor ? "+" : ""} ${
                  records.length === 1 && !page?.nextCursor
                    ? "opportunity"
                    : "opportunities"
                }`}
          </span>
        </div>
        <div className="operation-filters crm-filters">
          <label className="crm-search">
            Search opportunities
            <div>
              <Search size={16} />
              <input
                type="search"
                maxLength={SEARCH_QUERY_MAX}
                placeholder="Name, contact, or service…"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
              />
            </div>
          </label>
          <label>
            Division
            <select
              value={filters.division}
              onChange={(e) => setFilter("division", e.target.value)}
            >
              <option value="">All divisions</option>
              {Object.entries(divisions).map(([v, title]) => (
                <option key={v} value={v}>
                  {title}
                </option>
              ))}
            </select>
          </label>
          <label>
            Stage
            <select
              value={filters.stage}
              onChange={(e) => setFilter("stage", e.target.value)}
            >
              <option value="">All stages</option>
              <Options values={stages} />
            </select>
          </label>
          <label>
            Owner
            <select
              value={filters.owner}
              onChange={(e) => setFilter("owner", e.target.value)}
            >
              <option value="">All owners</option>
              <option value="unassigned">Unassigned</option>
              {disambiguateStaff(
                data.users.filter((u) => u.role !== "member"),
              ).map((u) => (
                <option key={u.id} value={u.id}>
                  {u.name}
                </option>
              ))}
            </select>
          </label>
          <label>
            Qualification
            <select
              value={filters.qualification}
              onChange={(e) => setFilter("qualification", e.target.value)}
            >
              <option value="">All qualifications</option>
              <Options values={qualifications} />
            </select>
          </label>
          {crm.sourcesTruncated ? (
            // More sources exist than the list carries: accept any source, with
            // the known ones as suggestions.
            <label>
              Source
              <input
                list="crm-source-options"
                value={filters.source}
                maxLength={300}
                placeholder="All sources"
                onChange={(e) => setFilter("source", e.target.value)}
              />
              <datalist id="crm-source-options">
                {crm.sources.map((source) => (
                  <option key={source} value={source} />
                ))}
              </datalist>
            </label>
          ) : (
            <label>
              Source
              <select
                value={filters.source}
                onChange={(e) => setFilter("source", e.target.value)}
              >
                <option value="">All sources</option>
                <Options values={crm.sources} />
              </select>
            </label>
          )}
          <label>
            Sort by
            <select
              value={serverView ? "newest" : filters.sort}
              disabled={serverView}
              onChange={(e) => setFilter("sort", e.target.value)}
            >
              <option value="followup">Next follow-up</option>
              <option value="newest">Newest first</option>
              <option value="name">Name A–Z</option>
            </select>
          </label>
        </div>
        {crm.truncated && !serverView && (
          <p className="operation-hint" role="note">
            Only the {CRM_SNAPSHOT_LEAD_LIMIT} most urgent open opportunities
            are shown here (due follow-ups, upcoming consultations and new leads
            first). Use All opportunities to search every lead.
          </p>
        )}
        <div className="crm-table" role="list" aria-label="Opportunities">
          {records.map((lead) => (
            <article className="crm-lead-row" role="listitem" key={lead.id}>
              <div className="crm-lead-identity">
                <span className="crm-avatar" aria-hidden="true">
                  {lead.name.slice(0, 1).toUpperCase()}
                </span>
                <div>
                  <Link prefetch={false} href={`/opportunities/${lead.id}`}>
                    {lead.name}
                    <ArrowUpRight size={14} aria-hidden="true" />
                  </Link>
                  <small>
                    {lead.serviceInterest || "Service interest not provided"}
                  </small>
                  <small>
                    {lead.email || lead.phone || "Contact details needed"}
                  </small>
                </div>
              </div>
              <div>
                <span>{divisions[lead.division]}</span>
                <small>
                  {label(lead.source)} · {label(lead.qualification)}
                </small>
              </div>
              <div>
                <StatusBadge>{label(lead.stage)}</StatusBadge>
                <GenerateProposalAction
                  opportunityId={lead.id}
                  stage={lead.stage}
                />
                <small>
                  {staffNames.find((u) => u.id === lead.ownerId)?.name ||
                    "Unassigned"}
                </small>
              </div>
              <div
                className={
                  lead.nextFollowUp &&
                  lead.nextFollowUp < today &&
                  !["won", "lost"].includes(lead.stage)
                    ? "crm-overdue"
                    : ""
                }
              >
                {["won", "lost"].includes(lead.stage) ? (
                  <small>No follow-up needed ({label(lead.stage)})</small>
                ) : (
                  <>
                    <span>
                      <CalendarClock size={14} />
                      {dateLabel(lead.nextFollowUp)}
                    </span>
                    <small>
                      {lead.nextFollowUp ? "Next follow-up" : "Set a follow-up"}
                    </small>
                  </>
                )}
              </div>
            </article>
          ))}
        </div>
        {serverView && page?.nextCursor && !page.failed && (
          <div className="crm-load-more">
            <Button disabled={loadingMore} onClick={() => void loadMore()}>
              {loadingMore ? "Loading…" : "Load more opportunities"}
            </Button>
          </div>
        )}
        {serverView && page?.failed && (
          <EmptyState
            kind="error"
            title="Opportunities unavailable"
            description="The opportunity list could not be loaded. Retry to reconnect."
            action={
              <Button
                onClick={() => {
                  setRemote(null);
                  setRetry((n) => n + 1);
                }}
              >
                Retry
              </Button>
            }
          />
        )}
        {!records.length && !(serverView && (!page || page.failed)) && (
          <EmptyState
            kind={(serverView ? hasFilters : leads.length) ? "search" : "empty"}
            title={
              (serverView ? hasFilters : leads.length)
                ? "No matching opportunities"
                : "Your next opportunity starts here"
            }
            description={
              (serverView ? hasFilters : leads.length)
                ? "Adjust your search or filters to see more leads."
                : "Website inquiries will appear here. You can also add an opportunity manually."
            }
            action={
              (serverView ? hasFilters : leads.length) ? (
                <Button
                  onClick={() => {
                    setQuery("");
                    setFilters({
                      division: "",
                      source: "",
                      stage: "",
                      owner: "",
                      qualification: "",
                      view: "all",
                      sort: "followup",
                    });
                  }}
                >
                  Clear filters
                </Button>
              ) : (
                <Button onClick={() => setCreating(true)}>
                  Add opportunity
                </Button>
              )
            }
          />
        )}
      </section>
    </div>
  );
}

type LeadFields = Omit<
  Lead,
  "id" | "createdAt" | "updatedAt" | "version" | "propertyId"
>;
type LeadFormValues = {
  [Key in keyof LeadFields]: NonNullable<LeadFields[Key]>;
};
function leadDefaults(lead?: Lead): LeadFormValues {
  return {
    name: lead?.name ?? "",
    email: lead?.email ?? "",
    phone: lead?.phone ?? "",
    division: lead?.division ?? "designer-pools",
    serviceInterest: lead?.serviceInterest ?? "",
    details: lead?.details ?? "",
    source: lead?.source ?? "manual",
    stage: lead?.stage ?? "new",
    qualification: lead?.qualification ?? "unreviewed",
    customerId: lead?.customerId ?? "",
    ownerId: lead?.ownerId ?? "",
    nextFollowUp: lead?.nextFollowUp ?? "",
    consultationDate: lead?.consultationDate ?? "",
  };
}
function LeadForm({
  lead,
  ownChange = null,
  onClose,
  onSaved,
}: {
  lead?: Lead;
  /** The user's own change elsewhere on the page (a property), by version. */
  ownChange?: OwnChange | null;
  onClose?: () => void;
  onSaved?: () => void;
}) {
  const { data, mutate } = useOperations();
  const [pending, setPending] = useState(false);
  const [message, setMessage] = useState("");
  const [baseline, setBaseline] = useState(lead);
  const [saveFailed, setSaveFailed] = useState(false);
  const rebased =
    lead && baseline ? rebaseAfterOwnChange(baseline, lead, ownChange) : null;
  // The user's own property change moves the version; it is not an outside change.
  useEffect(() => {
    if (rebased) setBaseline(rebased);
  }, [rebased]);
  const stale = Boolean(
    lead && baseline && !rebased && lead.version !== baseline.version,
  );
  const {
    register,
    handleSubmit,
    reset,
    setError,
    clearErrors,
    formState: { dirtyFields },
  } = useForm<LeadFormValues>({ defaultValues: leadDefaults(lead) });
  async function submit(draft: LeadFormValues) {
    if (stale) {
      setMessage(
        "This opportunity has changed. Reload the latest details before saving.",
      );
      return;
    }
    clearErrors();
    const parsed = leadInput.safeParse({
      ...draft,
      customerId: draft.customerId || null,
      ownerId: draft.ownerId || null,
      nextFollowUp: draft.nextFollowUp || null,
      consultationDate: draft.consultationDate || null,
    });
    if (!parsed.success) {
      const issue = parsed.error.issues[0];
      const field = issue?.path[0] as keyof LeadFormValues | undefined;
      if (field)
        setError(
          field,
          { type: "validate", message: issue.message },
          { shouldFocus: true },
        );
      setSaveFailed(true);
      setMessage(
        parsed.error.issues
          .map(
            (entry) =>
              `${label(String(entry.path[0] || "Opportunity"))}: ${entry.message}`,
          )
          .join(". "),
      );
      return;
    }
    const changes = baseline
      ? Object.fromEntries(
          Object.entries(parsed.data).filter(
            ([key]) => dirtyFields[key as keyof LeadFormValues],
          ),
        )
      : parsed.data;
    if (baseline && !Object.keys(changes).length) {
      setMessage("No changes to save.");
      return;
    }
    const values = baseline
      ? { ...changes, version: baseline.version }
      : parsed.data;
    setPending(true);
    setMessage("");
    setSaveFailed(false);
    try {
      const saved = (await mutate(
        lead ? `/api/opportunities/${lead.id}` : "/api/opportunities",
        lead ? "PATCH" : "POST",
        values,
      )) as { version?: number };
      if (baseline) {
        const updated = {
          ...baseline,
          ...changes,
          version: saved.version ?? baseline.version + 1,
        } as Lead;
        setBaseline(updated);
        reset(leadDefaults(updated));
      } else reset(leadDefaults());
      setMessage(lead ? "Changes saved." : "Opportunity created.");
      onSaved?.();
      onClose?.();
    } catch (error) {
      setSaveFailed(true);
      setMessage(
        error instanceof Error ? error.message : "Unable to save opportunity.",
      );
    } finally {
      setPending(false);
    }
  }
  return (
    <>
      <div aria-live="polite">
        {stale && (
          <div className="crm-stale" role="alert">
            <p>
              This opportunity changed since you opened it. Your edits are still
              shown. Reload the latest details before saving.
            </p>
            <Button
              type="button"
              onClick={() => {
                setBaseline(lead);
                reset(leadDefaults(lead));
                setMessage("");
                setSaveFailed(false);
              }}
            >
              Reload latest details
            </Button>
          </div>
        )}
      </div>
      <form className="operation-form crm-form" onSubmit={handleSubmit(submit)}>
        <fieldset
          className="operation-form crm-pending-fields"
          disabled={pending}
        >
          <div className="form-grid">
            <label>
              Name
              <input {...register("name")} required maxLength={200} />
            </label>
            <label>
              Email
              <input
                {...register("email")}
                type="email"
                required
                maxLength={254}
              />
            </label>
            <label>
              Phone
              <input {...register("phone")} type="tel" maxLength={35} />
            </label>
            <label>
              Division
              <select {...register("division")}>
                {Object.entries(divisions).map(([value, title]) => (
                  <option key={value} value={value}>
                    {title}
                  </option>
                ))}
              </select>
            </label>
          </div>
          <label>
            Service interest
            <input
              {...register("serviceInterest")}
              maxLength={200}
              placeholder="e.g. New pool and outdoor living"
            />
          </label>
          <label>
            Inquiry details
            <textarea {...register("details")} required maxLength={4000} />
          </label>
          <div className="form-grid">
            <label>
              Stage
              <select {...register("stage")}>
                <Options values={stages} />
              </select>
            </label>
            <label>
              Qualification
              <select {...register("qualification")}>
                <Options values={qualifications} />
              </select>
            </label>
            <label>
              Customer
              <select {...register("customerId")}>
                <option value="">Not linked to a customer</option>
                {data?.customers.map((customer) => (
                  <option value={customer.id} key={customer.id}>
                    {customer.name}
                  </option>
                ))}
              </select>
            </label>
            <label>
              Owner
              <select {...register("ownerId")}>
                <option value="">Unassigned</option>
                {disambiguateStaff(
                  data?.users.filter((u) => u.role !== "member") ?? [],
                ).map((u) => (
                  <option value={u.id} key={u.id}>
                    {u.name}
                  </option>
                ))}
              </select>
            </label>
            <label>
              Next follow-up
              <input type="date" {...register("nextFollowUp")} />
            </label>
            <label>
              Consultation date
              <input type="date" {...register("consultationDate")} />
            </label>
            {!lead && (
              <label>
                Source
                <input {...register("source")} maxLength={100} required />
              </label>
            )}
          </div>
          {message && <p role={saveFailed ? "alert" : "status"}>{message}</p>}
          {saveFailed && lead && (
            <Button type="button" onClick={() => window.location.reload()}>
              Reload latest details
            </Button>
          )}
          <div className="form-actions">
            {onClose && (
              <Button type="button" onClick={onClose}>
                Cancel
              </Button>
            )}
            <Button variant="primary" disabled={pending || stale}>
              {pending
                ? "Saving…"
                : lead
                  ? "Save changes"
                  : "Create opportunity"}
            </Button>
          </div>
        </fieldset>
      </form>
    </>
  );
}

export function OpportunityDetail({ id }: { id: string }) {
  const { data, mutate } = useOperations();
  const [pending, setPending] = useState(false);
  const [message, setMessage] = useState("");
  // The workspace snapshot carries only open leads and their latest entries; the
  // detail endpoint returns the lead itself and its longer history, so closed (won
  // or lost) leads and leads beyond the snapshot cap still open here. For a lead in
  // the snapshot the key changes whenever its copy of the lead or its newest
  // entries change (edits, notes, new inquiries); for one outside it, after every
  // change made on this page. Loaded data is tagged with the key it was fetched
  // for and is used only while that key is current, so a pending, failed or stale
  // request never hides newer snapshot entries or shows another lead's history.
  const [history, setHistory] = useState<
    | (Pick<CrmSnapshot, "activities" | "inquiries"> & {
        key: string;
        lead: Lead;
        properties: DetailProperty[];
        references: Pick<ActivityNames, "customers" | "properties">;
      })
    | { key: string; status: number }
    | null
  >(null);
  const [changes, setChanges] = useState(0);
  const snapshotLead = data?.crm?.leads.find((l) => l.id === id);
  const snapshotActivities =
    data?.crm?.activities.filter((a) => a.leadId === id) ?? [];
  const snapshotInquiries =
    data?.crm?.inquiries.filter((i) => i.leadId === id) ?? [];
  const newestId = (entries: { id: string; createdAt: string }[]) =>
    entries.reduce<{ id: string; createdAt: string } | null>(
      (newest, entry) =>
        !newest || entry.createdAt > newest.createdAt ? entry : newest,
      null,
    )?.id ?? "";
  const historyKey = !data?.crm
    ? null
    : snapshotLead
      ? [
          id,
          snapshotLead.version,
          snapshotActivities.length,
          newestId(snapshotActivities),
          snapshotInquiries.length,
          newestId(snapshotInquiries),
        ].join("|")
      : `${id}|detail|${changes}`;
  useEffect(() => {
    if (!historyKey) return;
    let cancelled = false;
    fetch(`/api/opportunities/${encodeURIComponent(id)}`, {
      cache: "no-store",
    })
      .then(async (response) => {
        const body = await readJsonBody(response);
        if (cancelled) return;
        if (response.ok && body?.lead && body?.activities && body?.inquiries)
          setHistory({
            key: historyKey,
            lead: body.lead,
            activities: body.activities,
            inquiries: body.inquiries,
            properties: Array.isArray(body.properties) ? body.properties : [],
            references: {
              customers: Array.isArray(body.references?.customers)
                ? body.references.customers
                : [],
              properties: Array.isArray(body.references?.properties)
                ? body.references.properties
                : [],
            },
          });
        else setHistory({ key: historyKey, status: response.status });
      })
      // The snapshot entries stay visible if the detail request fails.
      .catch(() => {
        if (!cancelled) setHistory({ key: historyKey, status: 0 });
      });
    return () => {
      cancelled = true;
    };
  }, [id, historyKey]);
  const refreshDetail = () => setChanges((n) => n + 1);
  const [ownChange, setOwnChange] = useState<OwnChange | null>(null);
  if (!data) return null;
  if (data.role === "member") return <AccessDenied />;
  if (!data.crm)
    return (
      <EmptyState
        kind="error"
        title="Opportunities unavailable"
        description="Lead data could not be loaded. Retry to reconnect."
        action={<Link href="/opportunities">Back to opportunities</Link>}
      />
    );
  const loaded =
    history && history.key === historyKey && "lead" in history ? history : null;
  const failed =
    history && history.key === historyKey && "status" in history
      ? history.status
      : null;
  const lead = snapshotLead ?? loaded?.lead;
  if (!lead)
    return failed === null ? (
      <p className="operation-hint" role="status">
        Loading opportunity…
      </p>
    ) : failed === 404 ? (
      <EmptyState
        title="Opportunity not found"
        description="This lead may be unavailable or you may not have access."
        action={<Link href="/opportunities">Back to opportunities</Link>}
      />
    ) : (
      <EmptyState
        kind="error"
        title="Opportunity unavailable"
        description="This opportunity could not be loaded. Retry to reconnect."
        action={<Button onClick={refreshDetail}>Retry</Button>}
      />
    );
  const activities = withoutDuplicateReceipts(
    loaded?.activities ?? snapshotActivities,
  );
  const inquiries = loaded?.inquiries ?? snapshotInquiries;
  async function addNote(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!lead) return;
    const form = event.currentTarget;
    setPending(true);
    setMessage("");
    try {
      await mutate(`/api/opportunities/${id}`, "PATCH", {
        note: new FormData(form).get("note"),
      });
      form.reset();
      setMessage("Note added.");
      refreshDetail();
    } catch (error) {
      setMessage(
        error instanceof Error ? error.message : "Unable to add note.",
      );
    } finally {
      setPending(false);
    }
  }
  return (
    <div className="crm-workspace">
      <Link className="crm-back" href="/opportunities">
        ← Opportunities
      </Link>
      <PageHeader
        eyebrow="Opportunity"
        title={lead.name}
        description={`${divisions[lead.division]} · ${lead.serviceInterest || "Service interest not provided"}`}
      >
        <StatusBadge>{label(lead.stage)}</StatusBadge>
        <GenerateProposalAction opportunityId={lead.id} stage={lead.stage} />
      </PageHeader>
      <div className="crm-contact-strip">
        {lead.email && (
          <a href={`mailto:${lead.email}`}>
            <Mail size={16} />
            {lead.email}
          </a>
        )}
        {lead.phone && (
          <a href={`tel:${lead.phone}`}>
            <Phone size={16} />
            {lead.phone}
          </a>
        )}
        {!["won", "lost"].includes(lead.stage) && (
          <span>
            <CalendarClock size={16} />
            Follow-up: {dateLabel(lead.nextFollowUp)}
          </span>
        )}
      </div>
      <div className="crm-detail-grid">
        <div>
          {lead.stage === "won" && (
            <OpportunityLinkedRecords opportunityId={lead.id} />
          )}
          <section className="panel crm-section">
            <h2>Opportunity details</h2>
            <p>Keep contact information and the next step up to date.</p>
            <LeadForm
              key={lead.id}
              lead={lead}
              ownChange={ownChange}
              onSaved={refreshDetail}
            />
          </section>
          <PropertySection
            lead={lead}
            properties={loaded?.properties ?? null}
            propertiesFailed={failed !== null}
            inquiryAddress={
              [...inquiries]
                .sort((a, b) => b.createdAt.localeCompare(a.createdAt))
                .map((i) => i.payload.projectAddress)
                .find((v): v is string => typeof v === "string" && !!v) ?? ""
            }
            onSaved={(change) => {
              if (change) setOwnChange(change);
              refreshDetail();
            }}
          />
        </div>
        <div>
          <section className="panel crm-section">
            <h2>Activity & notes</h2>
            <p>A permanent record of conversations and changes.</p>
            <form className="operation-form" onSubmit={addNote}>
              <fieldset
                className="operation-form crm-pending-fields"
                disabled={pending}
              >
                <label>
                  Add a note
                  <textarea
                    name="note"
                    required
                    maxLength={4000}
                    placeholder="What happened, and what comes next?"
                  />
                </label>
                <Button variant="primary" disabled={pending}>
                  {pending ? "Adding…" : "Add note"}
                </Button>
              </fieldset>
              {message && <p role="status">{message}</p>}
            </form>
            <div className="crm-activity">
              {activities.length ? (
                [...activities]
                  .sort((a, b) => b.createdAt.localeCompare(a.createdAt))
                  .map((activity) => (
                    <article key={activity.id}>
                      <ActivityRecord
                        value={activity as unknown as Record<string, unknown>}
                        users={data.users}
                        references={
                          loaded?.references ?? {
                            customers: [],
                            properties: [],
                          }
                        }
                      />
                    </article>
                  ))
              ) : (
                <p>No activity recorded yet.</p>
              )}
            </div>
          </section>
          <section className="panel crm-section">
            <h2>Inquiry & attribution</h2>
            <dl className="crm-facts">
              <dt>Source</dt>
              <dd>{label(lead.source)}</dd>
              {!inquiries.length && (
                <>
                  <dt>Created</dt>
                  <dd>{formatStaffDateTime(lead.createdAt)}</dd>
                </>
              )}
            </dl>
            {inquiries.length ? (
              inquiries.map((inquiry) => (
                <div className="crm-inquiry" key={inquiry.id}>
                  <dl className="crm-facts">
                    {inquiryFacts(inquiry).map((fact) => (
                      <div key={fact.label}>
                        <dt>{fact.label}</dt>
                        <dd>{fact.value}</dd>
                      </div>
                    ))}
                  </dl>
                </div>
              ))
            ) : (
              <p>
                This opportunity was entered manually. No website inquiry
                evidence is attached.
              </p>
            )}
          </section>
        </div>
      </div>
    </div>
  );
}
type DetailProperty = Property & { possibleDuplicate: boolean };
/** The opportunity's project site: pick one of the customer's properties or add one. */
function PropertySection({
  lead,
  properties,
  inquiryAddress,
  onSaved,
  propertiesFailed,
}: {
  lead: Lead;
  properties: DetailProperty[] | null;
  propertiesFailed: boolean;
  inquiryAddress: string;
  onSaved: (change?: OwnChange) => void;
}) {
  const { mutate } = useOperations();
  const [pending, setPending] = useState(false);
  const [message, setMessage] = useState("");
  const [adding, setAdding] = useState(false);
  const linked = properties?.find((p) => p.id === lead.propertyId);
  async function save(change: Record<string, unknown>, done: string) {
    setPending(true);
    setMessage("");
    try {
      const saved = (await mutate(`/api/opportunities/${lead.id}`, "PATCH", {
        version: lead.version,
        ...change,
      })) as { version?: number } | undefined;
      setMessage(done);
      setAdding(false);
      onSaved(
        saved?.version === undefined
          ? undefined
          : { from: lead.version, to: saved.version },
      );
    } catch (error) {
      setMessage(
        error instanceof Error ? error.message : "Unable to save the property.",
      );
    } finally {
      setPending(false);
    }
  }
  function add(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    const field = (name: string) => String(form.get(name) ?? "").trim();
    void save(
      {
        newProperty: {
          label: field("label"),
          street: field("street"),
          city: field("city"),
          state: field("state"),
          postalCode: field("postalCode"),
        },
      },
      "Property added.",
    );
  }
  return (
    <section className="panel crm-section" aria-labelledby="crm-property">
      <h2 id="crm-property">Project property</h2>
      {!lead.customerId ? (
        <p>Link a customer to this opportunity before adding a property.</p>
      ) : properties === null ? (
        <p>
          {propertiesFailed
            ? "Properties are unavailable. Reload the page to retry."
            : "Loading properties…"}
        </p>
      ) : (
        <fieldset
          className="operation-form crm-pending-fields"
          disabled={pending}
        >
          <p>
            {linked
              ? `Site: ${linked.label ? `${linked.label} · ` : ""}${formatPropertyAddress(linked)}`
              : "No property linked. Proposals stay preliminary until one is."}
          </p>
          {linked?.possibleDuplicate && (
            <p role="note">
              Possible duplicate: another customer has a property at this
              address. Review it before merging any records.
            </p>
          )}
          {properties.length > 0 && (
            <label>
              Customer properties
              <select
                value={lead.propertyId ?? ""}
                onChange={(event) =>
                  void save(
                    { propertyId: event.target.value || null },
                    event.target.value
                      ? "Property linked."
                      : "Property unlinked.",
                  )
                }
              >
                <option value="">No property</option>
                {properties.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.label ? `${p.label} · ` : ""}
                    {formatPropertyAddress(p)}
                  </option>
                ))}
              </select>
            </label>
          )}
          {adding ? (
            <form className="operation-form" onSubmit={add}>
              <label>
                Street address
                <input
                  name="street"
                  required
                  maxLength={200}
                  aria-describedby={
                    inquiryAddress ? "property-street-hint" : undefined
                  }
                />
              </label>
              {inquiryAddress && (
                <p id="property-street-hint">From inquiry: {inquiryAddress}</p>
              )}
              <label>
                City
                <input name="city" maxLength={100} />
              </label>
              <label>
                State
                <input name="state" maxLength={50} />
              </label>
              <label>
                ZIP
                <input name="postalCode" maxLength={20} />
              </label>
              <label>
                Label <span>(optional)</span>
                <input
                  name="label"
                  maxLength={100}
                  placeholder="For example, main house"
                />
              </label>
              <div className="form-actions">
                <Button variant="primary">
                  {pending ? "Saving…" : "Save property"}
                </Button>
                <Button type="button" onClick={() => setAdding(false)}>
                  Cancel
                </Button>
              </div>
            </form>
          ) : (
            <Button onClick={() => setAdding(true)}>Add property</Button>
          )}
        </fieldset>
      )}
      {message && <p role="status">{message}</p>}
    </section>
  );
}
function readable(value: unknown): string {
  if (value === null || value === "") return "Not set";
  if (typeof value === "object")
    return Object.entries(value as Record<string, unknown>)
      .map(
        ([key, entry]) =>
          `${label(key.replace(/([A-Z])/g, " $1"))}: ${readable(entry)}`,
      )
      .join(" · ");
  return String(value);
}
function ActivityRecord({
  value,
  users,
  references,
}: {
  value: Record<string, unknown>;
  users: { id: string; name: string }[];
  references: Pick<ActivityNames, "customers" | "properties">;
}) {
  const before = value.before as Record<string, unknown> | null;
  const after = value.after as Record<string, unknown> | null;
  // The "inquiry recorded" entry only carries the internal submission id: say what
  // happened and show nothing else.
  const receipt = isInquiryReceipt(value.eventType);
  const changed = receipt
    ? []
    : Object.keys(after || {}).filter(
        (key) =>
          !["id", "version", "createdAt", "updatedAt"].includes(key) &&
          JSON.stringify(before?.[key]) !== JSON.stringify(after?.[key]),
      );
  const fieldValue = (key: string, entry: unknown) =>
    activityReference(key, entry, { users, ...references }) ??
    (key === "division" && typeof entry === "string"
      ? divisions[entry as keyof typeof divisions] || entry
      : key === "stage" && typeof entry === "string"
        ? label(entry)
        : readable(entry));
  return (
    <>
      <small>
        {formatStaffDateTime(String(value.createdAt))} ·{" "}
        {users.find((u) => u.id === value.actorId)?.name ||
          (value.actorId ? "Workspace user" : "Website intake")}
      </small>
      <p className="crm-activity-summary">
        {receipt
          ? INQUIRY_RECEIPT_SUMMARY
          : String(
              value.summary || label(String(value.eventType || "Updated")),
            )}
      </p>
      {changed.length > 0 && (
        <dl className="crm-facts">
          {changed.map((key) => (
            <div key={key}>
              <dt>{activityFieldLabel(key)}</dt>
              <dd>
                {before && (
                  <>
                    <span className="crm-before">
                      {fieldValue(key, before[key])}
                    </span>{" "}
                    →{" "}
                  </>
                )}
                {fieldValue(key, after?.[key])}
              </dd>
            </div>
          ))}
        </dl>
      )}
    </>
  );
}
