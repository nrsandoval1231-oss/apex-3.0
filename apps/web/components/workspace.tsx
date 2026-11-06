"use client";
import { useEffect, useRef, useState } from "react";
import { useForm } from "react-hook-form";
import { useRouter } from "next/navigation";
import type { PipelineRow } from "../lib/pipeline";
import "./workspace.css";

type Intake = { name: string; email: string; phone: string; address: string; title: string; source: string; consent: string; followUp: string; nextAction: string; reason: string };
const date = (value: Date | string) => new Date(value).toISOString().slice(0,10);
const money = (cents: number) => new Intl.NumberFormat("en-US", { style: "currency", currency: "USD" }).format(cents / 100);
const fields = (form: HTMLFormElement) => Object.fromEntries(new FormData(form).entries());

export function PipelineWorkspace({ records, name, role }: { records: PipelineRow[]; name: string; role: string }) {
  const router = useRouter();
  useEffect(() => {
    // Server-rendered pages cannot write renewal cookies; the auth route can.
    const renew = () => { if (document.visibilityState === "visible") void fetch("/api/auth/get-session", { cache: "no-store" }).catch(() => {}); };
    renew(); const timer = window.setInterval(renew, 30 * 60 * 1000);
    document.addEventListener("visibilitychange", renew);
    return () => { window.clearInterval(timer); document.removeEventListener("visibilitychange", renew); };
  }, []);
  const [view, setView] = useState("All"), [selected, setSelected] = useState<string | null>(null);
  const [newLead, setNewLead] = useState(false), [pending, setPending] = useState(false);
  const [error, setError] = useState(""), [message, setMessage] = useState("");
  const retry = useRef<{ body: string; key: string } | null>(null);
  const { register, handleSubmit, reset } = useForm<Intake>();
  const visible = records.filter(r => view === "All" || (view === "Leads" ? !r.opportunityId : view === "Opportunities" ? r.opportunityId && !r.projectId : r.projectId));
  const record = visible.find(r => r.id === selected) ?? visible[0];
  async function submit(payload: Record<string, unknown>) {
    if (pending) return false;
    setPending(true); setError(""); setMessage("");
    const body = JSON.stringify(payload);
    if (retry.current?.body !== body) retry.current = { body, key: crypto.randomUUID() };
    try {
      const response = await fetch("/api/pipeline", { method: "POST", headers: { "Content-Type": "application/json", "Idempotency-Key": retry.current.key }, body });
      const result = await response.json();
      if (!response.ok) { setError(result.error ?? "Unable to save."); return false; }
      retry.current = null; setMessage("Saved successfully."); router.refresh(); return true;
    } catch { setError("Save could not be confirmed. Retry with the same details to avoid duplicates."); return false; }
    finally { setPending(false); }
  }
  const transition = (type: string, id: string) => (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault(); void submit({ type, id, ...fields(event.currentTarget) });
  };
  return <div>
    <header className="workspace-heading"><div><p className="workspace-eyebrow">CUSTOMER PIPELINE</p><h1>Your next project starts here.</h1><p>{name} · {role} · Saved workspace</p></div>
      <div className="workspace-actions"><button className="button button-primary" onClick={() => setNewLead(!newLead)}>{newLead ? "Close intake" : "New lead"}</button>
        <button className="button button-secondary" disabled={pending} onClick={async () => {
          try { const r = await fetch("/api/auth/sign-out", { method: "POST", headers: { "Content-Type": "application/json" }, body: "{}" });
            if (!r.ok) throw new Error(); router.replace("/sign-in"); router.refresh();
          } catch { setError("Unable to sign out. Please retry."); }
        }}>Sign out</button></div></header>
    <p className="workspace-notice">These records are saved to your workspace. Proposal and acceptance references are recorded manually; no messages, signatures or payments are processed here.</p>
    <div aria-live="polite">{error && <p role="alert" className="workspace-error">{error}</p>}{message && <p role="status" className="workspace-success">{message}</p>}</div>
    {newLead && <section className="panel pipeline-form"><h2>New customer inquiry</h2><form onSubmit={handleSubmit(async data => {
      if (await submit({ type: "intake", ...data, consent: data.consent === "yes" })) { reset(); setNewLead(false); setView("All"); }
    })}>
      <label>Customer name<input {...register("name", { required: true })} required maxLength={200} autoComplete="name" /></label>
      <label>Email<input {...register("email", { required: true })} required type="email" maxLength={254} autoComplete="email" /></label>
      <label>Phone<input {...register("phone", { required: true })} required type="tel" maxLength={200} autoComplete="tel" /></label>
      <label>Property address<input {...register("address", { required: true })} required minLength={5} maxLength={500} autoComplete="street-address" /></label>
      <label>Project name<input {...register("title", { required: true })} required maxLength={200} /></label>
      <label>Lead source<input {...register("source", { required: true })} required placeholder="Website, referral, phone…" maxLength={200} /></label>
      <label>Contact consent<select {...register("consent", { required: true })} required defaultValue=""><option value="" disabled>Select recorded consent</option><option value="yes">Granted</option><option value="no">Not granted</option></select></label>
      <label>Follow-up date<input {...register("followUp", { required: true })} required type="date" /></label>
      <label>Next action<input {...register("nextAction", { required: true })} required maxLength={200} /></label>
      <label>Intake note<input {...register("reason", { required: true })} required minLength={5} maxLength={500} /></label>
      <div className="full"><button className="button button-primary" disabled={pending}>{pending ? "Saving…" : "Save lead"}</button></div>
    </form></section>}
    <div className="workspace-tabs" role="group" aria-label="Pipeline stage">{["All", "Leads", "Opportunities", "Projects"].map(tab => <button key={tab} aria-pressed={view === tab} onClick={() => { setView(tab); setSelected(null); }}>{tab}</button>)}</div>
    <div className="pipeline-grid"><section className="pipeline-list" aria-label="Customer records">
      {visible.map(row => <button className="pipeline-record" key={row.id} aria-pressed={record?.id === row.id} onClick={() => { setSelected(row.id); setMessage(""); setError(""); }}><strong>{row.title}</strong><span>{row.name}</span><small>{row.projectId ? "Project active" : row.proposalId ? `Proposal v${row.version}` : row.opportunityId ? "Qualified opportunity" : "New lead"}</small><small>{row.projectId ? "Acceptance recorded" : `${date(row.followUp)} · ${row.nextAction}`}</small></button>)}
      {!visible.length && <div className="workspace-empty"><h2>No {view === "All" ? "records" : view.toLowerCase()} yet.</h2><p>Start with a new customer inquiry.</p></div>}
    </section>
    {record && <section className="panel pipeline-detail" key={record.id} aria-label="Selected customer"><p className="workspace-eyebrow">{record.projectId ? "PROJECT" : record.opportunityId ? "OPPORTUNITY" : "LEAD"}</p><h2>{record.title}</h2><p>{record.name}</p>
      <dl><dt>Property</dt><dd>{record.address}</dd><dt>Contact</dt><dd>{record.email}<br />{record.phone}</dd><dt>Source</dt><dd>{record.source}</dd><dt>Consent</dt><dd>{record.consent ? "Granted" : "Not granted"}</dd></dl>
      {!record.opportunityId && <form onSubmit={transition("qualify", record.id)}><h3>Qualify this inquiry</h3><label>Qualification note<input name="reason" required minLength={5} maxLength={500} placeholder="Scope and site confirmed…" /></label><button className="button button-primary" disabled={pending}>Qualify lead</button></form>}
      {!record.projectId && <form onSubmit={transition("followup", record.id)}><h3>Next follow-up</h3><label>Follow-up date<input name="followUp" type="date" required defaultValue={date(record.followUp)} /></label><label>Next action<input name="nextAction" required maxLength={200} defaultValue={record.nextAction} /></label><label>Update note<input name="reason" required minLength={5} maxLength={500} /></label><button className="button button-secondary" disabled={pending}>Save follow-up</button></form>}
      {record.proposalId && <section aria-label="Issued proposal"><h3>Issued proposal · v{record.version}</h3><p><strong>{money(record.amountCents!)}</strong></p><p>{record.basis}</p><p>Exact version reference<br /><code>{record.proposalId}</code></p></section>}
      {record.opportunityId && !record.projectId && <form onSubmit={event => {
        event.preventDefault(); const data = fields(event.currentTarget);
        const amount = String(data.amount);
        if (!/^\d+(\.\d{1,2})?$/.test(amount)) { setError("Enter an amount with no more than two decimal places."); return; }
        void submit({ type: "issue", id: record.opportunityId, expectedVersion: record.version, amountCents: Math.round(Number(amount) * 100), basis: data.basis, reason: data.reason });
      }}><h3>{record.proposalId ? "Record a revised proposal" : "Record an issued proposal"}</h3><p>Use a reviewed manual estimate. Saving records a version; it does not deliver a proposal to the customer.</p><label>Amount (USD)<input name="amount" type="number" min="0.01" max="20000000" step="0.01" required /></label><label>Price basis and estimate reference<textarea name="basis" minLength={5} maxLength={2000} required /></label><label>Issue note<input name="reason" minLength={5} maxLength={500} required /></label><button className="button button-secondary" disabled={pending}>Record proposal version</button></form>}
      {record.proposalId && !record.projectId && role !== "sales" && <form onSubmit={event => {
        event.preventDefault(); const data = fields(event.currentTarget);
        void submit({ type: "accept", id: record.opportunityId, proposalId: record.proposalId, confirmed: data.confirmed === "on", acceptanceReference: data.acceptanceReference, acceptedAt: data.acceptedAt, reason: data.reason });
      }}><h3>Record customer acceptance</h3><p>Record an existing signed acceptance for the exact version above. This creates one operational project; it does not execute a contract or verify a payment.</p><label>Signed acceptance reference<textarea name="acceptanceReference" required minLength={10} maxLength={1000} /></label><label>Acceptance date<input name="acceptedAt" type="date" required max={new Date().toISOString().slice(0,10)} /></label><label>Recording note<input name="reason" required minLength={5} maxLength={500} /></label><label className="checkbox-label"><input name="confirmed" type="checkbox" required />I checked the customer’s signed acceptance of this exact proposal version.</label><button className="button button-primary" disabled={pending}>Create project from acceptance</button></form>}
      {record.projectId && <section><h3>Project active</h3><p>Project reference<br /><code>{record.projectId}</code></p><p>Acceptance: {record.acceptanceReference}</p><p>Accepted {date(record.acceptedAt!)}</p><p>Invoice and payment status: unknown. Construction scheduling and milestones will follow in a later release.</p></section>}
    </section>}
    </div>
  </div>;
}
