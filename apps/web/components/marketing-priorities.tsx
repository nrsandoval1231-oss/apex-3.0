"use client";
import Link from "next/link";
import { useEffect, useState } from "react";
import { useOperations } from "./operations-provider";
import { readJsonBody } from "../lib/read-json";

type Snapshot = {
  contents: Array<{ status: string; scheduledAt?: string | null }>;
};
export function MarketingPriorities() {
  const { data } = useOperations();
  const [snapshot, setSnapshot] = useState<Snapshot | null>(null);
  const [state, setState] = useState<"loading" | "ready" | "error">("loading");
  const [retry, setRetry] = useState(0);
  useEffect(() => {
    if (data?.role !== "admin" && data?.role !== "manager") return;
    let active = true;
    setState("loading");
    fetch("/api/marketing", { cache: "no-store" })
      .then(async (r) => {
        if (!r.ok) throw new Error("Marketing workspace unavailable");
        const v = await readJsonBody(r);
        if (active) {
          setSnapshot(v);
          setState("ready");
        }
      })
      .catch(() => {
        if (active) setState("error");
      });
    return () => {
      active = false;
    };
  }, [data?.role, retry]);
  if (data?.role !== "admin" && data?.role !== "manager") return null;
  const items = snapshot?.contents ?? [];
  const inReview = items.filter((item) => item.status === "in_review").length;
  const scheduled = items.filter((item) => item.status === "scheduled").length;
  return (
    <section className="marketing-priorities panel">
      <div>
        <span className="marketing-kicker">MARKETING STUDIO</span>
        <h2>Creative workflow</h2>
        <p>
          {state === "ready"
            ? `${inReview} awaiting review · ${scheduled} scheduled internally`
            : state === "error"
              ? "Marketing priorities are unavailable right now."
              : "Loading current marketing work…"}
        </p>
      </div>
      {state === "error" ? (
        <button
          className="button button-small"
          onClick={() => setRetry((value) => value + 1)}
        >
          Retry
        </button>
      ) : (
        <Link href="/marketing-studio" className="button">
          Open studio →
        </Link>
      )}
    </section>
  );
}
