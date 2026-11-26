"use client";
import Link from "next/link";
import { useEffect, useMemo, useState } from "react";
import { useOperations } from "./operations-provider";
import { readJsonBody } from "../lib/read-json";
import { Button, EmptyState, PageHeader } from "./ui";
import type { DesignRevision } from "../lib/design";
import "./design-studio.css";

type StoredRevision = DesignRevision & { version: number };
export function DesignStudio() {
  const { data } = useOperations();
  const [designs, setDesigns] = useState<StoredRevision[]>([]);
  const [selected, setSelected] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [form, setForm] = useState({
    opportunityId: "",
    title: "",
    description: "",
    sourceReference: "",
    measurements: "",
  });
  const load = async () => {
    const response = await fetch("/api/designs", { cache: "no-store" });
    if (!response.ok)
      throw new Error(
        (await readJsonBody(response)).error ?? "Could not load designs",
      );
    setDesigns(await readJsonBody(response));
  };
  useEffect(() => {
    void load().catch((e) => setError(e.message));
  }, []);
  const current = designs.find((d) => d.designId === selected);
  const history = useMemo(
    () =>
      designs
        .filter((d) => d.designId === selected)
        .sort((a, b) => b.revision - a.revision),
    [designs, selected],
  );
  if (!data) return null;
  if (data.role === "member")
    return (
      <EmptyState
        kind="locked"
        title="Design Studio access restricted"
        description="Design records are available to managers and administrators."
      />
    );
  const submit = async (event: React.FormEvent) => {
    event.preventDefault();
    setBusy(true);
    setError("");
    try {
      const measurements = form.measurements.trim()
        ? JSON.parse(form.measurements)
        : undefined;
      const payload = {
        title: form.title,
        description: form.description,
        sourceReference: form.sourceReference,
        ...(measurements === undefined ? {} : { measurements }),
      };
      const response = await fetch(
        current
          ? `/api/designs?id=${encodeURIComponent(current.designId)}`
          : "/api/designs",
        {
          method: current ? "PATCH" : "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(
            current
              ? { ...payload, version: current.version }
              : { ...payload, opportunityId: form.opportunityId },
          ),
        },
      );
      const result = await readJsonBody(response);
      if (!response.ok)
        throw new Error(result.error ?? "Could not save design");
      await load();
      setSelected(result.designId);
      setForm((f) => ({
        ...f,
        title: "",
        description: "",
        sourceReference: "",
        measurements: "",
      }));
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not save design");
    } finally {
      setBusy(false);
    }
  };
  const chosen = current;
  return (
    <main className="design-studio">
      <PageHeader
        eyebrow="Design"
        title="Design Studio"
        description="Capture sourced design concepts and preserve each revision for an existing opportunity."
      />
      <section className="design-grid">
        <div className="design-panel">
          <h2>{chosen ? `Revise ${chosen.title}` : "Start a design record"}</h2>
          <p>
            Design records remain precontract. Measurements are stored as
            unverified input.
          </p>
          <form onSubmit={(e) => void submit(e)} className="design-form">
            {!chosen && (
              <label>
                Existing opportunity
                <select
                  required
                  value={form.opportunityId}
                  onChange={(e) =>
                    setForm({ ...form, opportunityId: e.target.value })
                  }
                >
                  <option value="">Select opportunity</option>
                  {(data.crm?.leads ?? []).map((lead) => (
                    <option key={lead.id} value={lead.id}>
                      {lead.name} · {lead.serviceInterest || lead.division}
                    </option>
                  ))}
                </select>
              </label>
            )}
            {chosen && (
              <button
                type="button"
                className="design-link"
                onClick={() => setSelected("")}
              >
                Create another design
              </button>
            )}
            {chosen && (
              <Link
                className="design-link"
                href={`/design-studio/${chosen.designId}/editor`}
              >
                Open in the Designer
              </Link>
            )}
            {!chosen && form.opportunityId && (
              <Link
                className="design-link"
                href={`/design-studio/editor?opportunityId=${encodeURIComponent(form.opportunityId)}`}
              >
                Model this pool in the Designer
              </Link>
            )}
            <label>
              Design title
              <input
                required
                maxLength={160}
                value={form.title}
                onChange={(e) => setForm({ ...form, title: e.target.value })}
              />
            </label>
            <label>
              Description
              <textarea
                required
                maxLength={10000}
                rows={4}
                value={form.description}
                onChange={(e) =>
                  setForm({ ...form, description: e.target.value })
                }
              />
            </label>
            <label>
              Source reference
              <input
                required
                maxLength={2000}
                placeholder="Customer conversation, sketch, or supplied reference"
                value={form.sourceReference}
                onChange={(e) =>
                  setForm({ ...form, sourceReference: e.target.value })
                }
              />
            </label>
            <label>
              Measurements (optional JSON)
              <textarea
                rows={3}
                placeholder='{"poolLength":"32 ft"}'
                value={form.measurements}
                onChange={(e) =>
                  setForm({ ...form, measurements: e.target.value })
                }
              />
            </label>
            {form.measurements.trim() && (
              <p className="design-unverified">
                Measurements are recorded as unverified.
              </p>
            )}
            {error && (
              <p className="design-error" role="alert">
                {error}
              </p>
            )}
            <Button type="submit" disabled={busy}>
              {busy ? "Saving…" : chosen ? "Append revision" : "Create design"}
            </Button>
          </form>
        </div>
        <div className="design-panel">
          <h2>Design history</h2>
          {!designs.length ? (
            <p>No design records yet.</p>
          ) : (
            <div className="design-list">
              {designs
                .filter(
                  (d, i, all) =>
                    all.findIndex((x) => x.designId === d.designId) === i,
                )
                .map((d) => (
                  <button
                    key={d.designId}
                    className={
                      d.designId === selected
                        ? "design-record active"
                        : "design-record"
                    }
                    onClick={() => {
                      setSelected(d.designId);
                      setForm({
                        opportunityId: "",
                        title: d.title,
                        description: d.description,
                        sourceReference: d.sourceReference,
                        measurements: d.measurements
                          ? JSON.stringify(d.measurements, null, 2)
                          : "",
                      });
                    }}
                  >
                    <strong>{d.title}</strong>
                    <span>
                      Opportunity · {d.opportunityId.slice(0, 8)} ·{" "}
                      {designs.filter((r) => r.designId === d.designId).length}{" "}
                      revisions
                    </span>
                  </button>
                ))}
            </div>
          )}
          {chosen && (
            <div className="design-revisions">
              <h3>Revisions</h3>
              {history.map((r) => (
                <article key={r.revision}>
                  <strong>
                    Revision {r.revision}: {r.title}
                  </strong>
                  <p>{r.description}</p>
                  <small>
                    Source: {r.sourceReference} ·{" "}
                    {new Date(r.createdAt).toLocaleString()}
                  </small>
                  {r.measurements && (
                    <pre>
                      {JSON.stringify(r.measurements, null, 2)}
                      {"\n"}Unverified
                    </pre>
                  )}
                </article>
              ))}
            </div>
          )}
        </div>
      </section>
    </main>
  );
}
