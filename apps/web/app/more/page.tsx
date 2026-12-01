"use client";
import { DraftingCompass, FileText, Megaphone } from "lucide-react";
import Link from "next/link";
import { PageHeader } from "../../components/ui";
import { useOperations } from "../../components/operations-provider";

/** Only capabilities that open a real screen are listed. */
const modules = [
  {
    name: "Marketing Studio",
    category: "Marketing",
    description: "Campaigns, creative review, and scheduled content.",
    icon: Megaphone,
    href: "/marketing-studio",
  },
  {
    name: "Design Studio",
    category: "Design",
    description: "Pool layouts, revisions, and measured quantities.",
    icon: DraftingCompass,
    href: "/design-studio",
  },
  {
    name: "Proposals & Contracts",
    category: "Commercial",
    description: "Customer proposals and recorded contract evidence.",
    icon: FileText,
    href: "/proposal-studio",
  },
];
export default function MorePage() {
  const { data } = useOperations();
  // These tools are for managers and administrators; members are not sent to
  // screens that would turn them away.
  const available =
    data?.role === "admin" || data?.role === "manager" ? modules : [];
  return (
    <div className="more-page">
      <PageHeader
        eyebrow="Workspace"
        title="More"
        description="Workspace tools that are ready to open."
      />
      {available.length === 0 ? (
        <p className="more-empty">
          No additional tools are available for your role.
        </p>
      ) : (
        <div className="module-directory">
          {available.map((module) => {
            const Icon = module.icon;
            return (
              <article className="module-row" key={module.name}>
                <span className="module-icon">
                  <Icon size={19} strokeWidth={1.6} />
                </span>
                <div className="module-content">
                  <span className="module-category">{module.category}</span>
                  <h2>{module.name}</h2>
                  <p>{module.description}</p>
                </div>
                <Link
                  className="module-state"
                  href={module.href}
                  aria-label={`Open ${module.name}`}
                >
                  Open ↗
                </Link>
              </article>
            );
          })}
        </div>
      )}
    </div>
  );
}
