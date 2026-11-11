"use client";
import Link from "next/link";
import { useEffect, useState } from "react";
import { useOperations } from "./operations-provider";

type Snapshot = { contents: Array<{ status: string; scheduledAt?: string | null }> };
export function MarketingPriorities() {
  const { data } = useOperations();
  const [snapshot, setSnapshot] = useState<Snapshot | null>(null);
  useEffect(() => {
    if (data?.role !== "admin" && data?.role !== "manager") return;
    let active = true;
    fetch("/api/marketing", { cache: "no-store" }).then(async (r) => {
      if (r.ok) { const v = await r.json(); if (active) setSnapshot(v); }
    }).catch(() => undefined);
    return () => { active = false; };
  }, [data?.role]);
  if (data?.role !== "admin" && data?.role !== "manager") return null;
  const items = snapshot?.contents ?? [];
  const inReview = items.filter((item) => item.status === "in_review").length;
  const scheduled = items.filter((item) => item.status === "scheduled").length;
  return <section className="marketing-priorities panel"><div><span className="marketing-kicker">MARKETING STUDIO</span><h2>Creative workflow</h2><p>{snapshot ? `${inReview} awaiting review · ${scheduled} scheduled internally` : "Loading current marketing work…"}</p></div><Link href="/marketing-studio">Open studio →</Link></section>;
}
