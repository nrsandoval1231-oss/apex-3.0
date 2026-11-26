import {
  CircleSlash,
  DraftingCompass,
  FileText,
  HandCoins,
  LifeBuoy,
  Megaphone,
  Settings2,
  Users,
  Wrench,
} from "lucide-react";
import { PageHeader } from "../../components/ui";
import Link from "next/link";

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
    name: "Estimating",
    category: "Commercial",
    description: "Scope, allowances, and approved estimate revisions.",
    icon: HandCoins,
    href: "/estimates",
  },
  {
    name: "Proposals & Contracts",
    category: "Commercial",
    description: "Customer proposals and recorded contract evidence.",
    icon: FileText,
  },
  {
    name: "Customers",
    category: "Relationships",
    description: "Customer and property records with communication history.",
    icon: Users,
  },
  {
    name: "Vendors",
    category: "Operations",
    description: "Supplier details and procurement coordination.",
    icon: Wrench,
  },
  {
    name: "Finance",
    category: "Administration",
    description: "Billing references and verified accounting connections.",
    icon: HandCoins,
  },
  {
    name: "Warranty",
    category: "Service",
    description: "Warranty cases, visits, and service history.",
    icon: LifeBuoy,
  },
  {
    name: "Reports",
    category: "Insights",
    description: "Operational reporting as verified records become available.",
    icon: FileText,
  },
  {
    name: "Administration",
    category: "System",
    description: "People, permissions, settings, and integrations.",
    icon: Settings2,
  },
];
export default function MorePage() {
  return (
    <div className="more-page">
      <PageHeader
        eyebrow="Workspace"
        title="More"
        description="Additional capabilities for the APEX workspace."
      />
      <section className="more-intro">
        <div className="more-intro-icon">
          <CircleSlash size={19} />
        </div>
        <div>
          <strong>More workspace modules</strong>
          <p>
            Marketing, design and estimating workspaces are ready to open. Other
            modules are being built.
          </p>
        </div>
      </section>
      <div className="module-directory">
        {modules.map((module) => {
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
              {module.href ? (
                <Link className="module-state" href={module.href}>
                  Open studio ↗
                </Link>
              ) : (
                <span className="module-state">
                  <span />
                  Unavailable
                </span>
              )}
            </article>
          );
        })}
      </div>
    </div>
  );
}
