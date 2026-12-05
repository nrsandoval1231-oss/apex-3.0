"use client";
import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useOperations } from "./operations-provider";
import { Button } from "./ui";
import "./proposal-studio.css";
import { readJsonBody } from "../lib/read-json";

export type ProposalDesignOption = {
  id: string;
  designId: string;
  opportunityId: string;
  revision: number;
  title: string;
  description?: string;
};
export function GenerateProposalAction({
  opportunityId,
  designRevisionId,
  stage,
}: {
  opportunityId: string;
  designRevisionId?: string;
  /** The opportunity's stage; a won or lost opportunity offers no new proposal. */
  stage?: string;
}) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const attempt = useRef<{ signature: string; key: string } | null>(null);
  async function generate() {
    if (busy) return;
    setBusy(true);
    setError("");
    try {
      // A saved estimate is never ignored: the proposal is generated from its saved version.
      const found = await fetch(
        `/api/estimates?opportunityId=${encodeURIComponent(opportunityId)}`,
        { cache: "no-store" },
      );
      const looked = await readJsonBody(found);
      if (!found.ok)
        throw new Error(
          looked.error ??
            "The saved estimate could not be checked. Please retry.",
        );
      const estimate = looked.estimate
        ? { id: looked.estimate.id, version: looked.estimate.version }
        : undefined;
      const signature = JSON.stringify({
        opportunityId,
        designRevisionId,
        estimate,
      });
      if (attempt.current?.signature !== signature)
        attempt.current = { signature, key: crypto.randomUUID() };
      const response = await fetch("/api/proposals", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          opportunityId,
          ...(designRevisionId ? { designRevisionId } : {}),
          ...(estimate ? { estimate } : {}),
          requestedType: "preliminary",
          idempotencyKey: attempt.current.key,
        }),
      });
      const result = await readJsonBody(response);
      if (!response.ok)
        throw new Error(
          result.error ?? "Proposal generation is unavailable. Please retry.",
        );
      attempt.current = null;
      router.push(`/proposal-studio?id=${encodeURIComponent(result.id)}`);
    } catch (cause) {
      setError(
        cause instanceof Error ? cause.message : "Could not generate proposal",
      );
    } finally {
      setBusy(false);
    }
  }
  if (stage === "won" || stage === "lost")
    return (
      <p className="proposal-launch-action">
        {stage === "won"
          ? "This opportunity is won; no new proposal can be generated. Its proposals are in "
          : "This opportunity is lost; no new proposal can be generated. Past proposals are in "}
        <Link href="/proposal-studio">Proposal Studio</Link>.
      </p>
    );
  return (
    <div className="proposal-launch-action">
      <Button
        type="button"
        variant="primary"
        disabled={busy}
        onClick={() => void generate()}
      >
        {busy ? "Creating proposal…" : "Generate Proposal"}
      </Button>
      {error && <p role="alert">{error}</p>}
    </div>
  );
}

export function DesignProposalLaunchpad() {
  const { data } = useOperations();
  const [designs, setDesigns] = useState<ProposalDesignOption[]>([]);
  const [selected, setSelected] = useState("");
  const [error, setError] = useState("");
  useEffect(() => {
    let alive = true;
    void fetch("/api/proposals", { cache: "no-store" })
      .then(async (response) => {
        const result = await readJsonBody(response);
        if (!response.ok)
          throw new Error(result.error ?? "Proposal sources unavailable");
        if (alive) setDesigns(result.designs ?? []);
      })
      .catch((cause) => {
        if (alive)
          setError(
            cause instanceof Error
              ? cause.message
              : "Proposal sources unavailable",
          );
      });
    return () => {
      alive = false;
    };
  }, []);
  if (!data || data.role === "member") return null;
  const design = designs.find((entry) => entry.id === selected);
  return (
    <section className="proposal-design-launch">
      <div>
        <p className="proposal-eyebrow">APEX Proposal Studio</p>
        <h2>From design to invitation.</h2>
        <p>
          Create a private, nonbinding draft from an exact saved design
          revision. Missing quantities, material selections and pricing remain
          visible.
        </p>
      </div>
      <label>
        Proposal design revision
        <select
          value={selected}
          onChange={(event) => setSelected(event.target.value)}
        >
          <option value="">Choose a saved revision</option>
          {designs.map((entry) => (
            <option key={entry.id} value={entry.id}>
              {entry.title} · revision {entry.revision}
            </option>
          ))}
        </select>
      </label>
      {design && (
        <GenerateProposalAction
          opportunityId={design.opportunityId}
          designRevisionId={design.id}
        />
      )}
      <a href="/proposal-studio">Open Proposal Studio →</a>
      {error && <p role="alert">{error}</p>}
    </section>
  );
}
