"use client";
import {
  AlertCircle,
  ArrowRight,
  ArrowUpRight,
  CalendarDays,
  ChevronRight,
  Clock3,
} from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { activity, demoToday, opportunities, projects } from "../lib/demo";
import {
  Button,
  EmptyState,
  PageHeader,
  StatusBadge,
  formatDate,
  formatMoney,
} from "../components/ui";

export default function Home() {
  const router = useRouter();
  const due = opportunities.filter(
    (opportunity) => opportunity.followUp <= demoToday,
  );
  const active = projects.filter(
    (project) => !["Closed", "Complete"].includes(project.status),
  );
  const blockers = projects.flatMap((project) =>
    project.blockers.map((blocker) => ({ ...project, blocker })),
  );
  const today = new Date(`${demoToday}T12:00:00`);
  const dateLabel = new Intl.DateTimeFormat("en-US", {
    weekday: "long",
    month: "long",
    day: "numeric",
    year: "numeric",
  }).format(today);
  return (
    <div className="dashboard-page">
      <PageHeader
        title="Good morning, Nick."
        description={`${dateLabel} · Here’s what needs your attention today.`}
      >
        <Button onClick={() => router.push(`/calendar`)}>
          <CalendarDays size={16} /> Open calendar <ArrowRight size={15} />
        </Button>
      </PageHeader>
      <div className="dashboard-columns">
        <div className="dashboard-primary">
          <section className="work-section" aria-labelledby="attention-heading">
            <div className="section-heading">
              <div>
                <h2 id="attention-heading">Needs your attention</h2>
                <p>Items that need a decision or next step.</p>
              </div>
              <span className="section-count">
                {due.length + blockers.length}
              </span>
            </div>
            <div className="record-list attention-list">
              {blockers.map((project) => (
                <Link
                  className="record-row attention-row"
                  href={`/projects/${project.id}`}
                  key={`${project.id}-${project.blocker}`}
                >
                  <span className="row-marker marker-danger">
                    <AlertCircle size={17} />
                  </span>
                  <span className="row-copy">
                    <strong>{project.blocker}</strong>
                    <small>
                      {project.name} · {project.customer}
                    </small>
                  </span>
                  <span className="row-meta">
                    <StatusBadge>{project.status}</StatusBadge>
                    <ChevronRight size={16} />
                  </span>
                </Link>
              ))}
              {due.map((opportunity) => (
                <Link
                  className="record-row attention-row"
                  href={`/opportunities/${opportunity.id}`}
                  key={opportunity.id}
                >
                  <span className="row-marker marker-gold">
                    <Clock3 size={17} />
                  </span>
                  <span className="row-copy">
                    <strong>{opportunity.nextAction}</strong>
                    <small>
                      {opportunity.name} · {opportunity.customer}
                    </small>
                  </span>
                  <span className="row-meta">
                    <time dateTime={opportunity.followUp}>
                      {opportunity.followUp < demoToday ? "Overdue" : "Today"}
                    </time>
                    <ChevronRight size={16} />
                  </span>
                </Link>
              ))}
              {!due.length && !blockers.length && (
                <EmptyState
                  title="Nothing needs attention"
                  description="No follow-ups or project blockers are due."
                />
              )}
            </div>
          </section>
          <section
            className="work-section"
            aria-labelledby="opportunities-heading"
          >
            <div className="section-heading">
              <div>
                <h2 id="opportunities-heading">Opportunity follow-ups</h2>
                <p>Upcoming conversations and their next actions.</p>
              </div>
              <Link href="/opportunities" className="text-link">
                View pipeline <ArrowRight size={14} />
              </Link>
            </div>
            <div className="record-list">
              {opportunities.slice(0, 4).map((opportunity) => (
                <Link
                  className="record-row opportunity-summary"
                  href={`/opportunities/${opportunity.id}`}
                  key={opportunity.id}
                >
                  <span className="row-copy">
                    <strong>{opportunity.customer}</strong>
                    <small>
                      {opportunity.name}{" "}
                      <span className="row-separator">·</span>{" "}
                      {opportunity.nextAction}
                    </small>
                  </span>
                  <span className="row-value">
                    {formatMoney(opportunity.valueCents)}
                  </span>
                  <time dateTime={opportunity.followUp}>
                    {formatDate(opportunity.followUp)}
                  </time>
                  <ChevronRight className="row-chevron" size={16} />
                </Link>
              ))}
            </div>
          </section>
          <section className="work-section" aria-labelledby="projects-heading">
            <div className="section-heading">
              <div>
                <h2 id="projects-heading">Active projects</h2>
                <p>{active.length} projects in progress</p>
              </div>
              <Link href="/projects" className="text-link">
                View portfolio <ArrowRight size={14} />
              </Link>
            </div>
            <div className="record-list">
              {active.map((project) => (
                <Link
                  className="record-row project-summary"
                  href={`/projects/${project.id}`}
                  key={project.id}
                >
                  <span className="project-monogram">
                    {project.name
                      .split(" ")
                      .map((part) => part[0])
                      .slice(0, 2)
                      .join("")}
                  </span>
                  <span className="row-copy">
                    <strong>{project.name}</strong>
                    <small>
                      {project.phase} <span className="row-separator">·</span>{" "}
                      {project.customer}
                    </small>
                  </span>
                  <span className="row-copy milestone-copy">
                    <strong>{project.nextMilestone}</strong>
                    <small>{formatDate(project.milestoneDate)}</small>
                  </span>
                  <span className="row-meta">
                    <StatusBadge>{project.status}</StatusBadge>
                    <ChevronRight size={16} />
                  </span>
                </Link>
              ))}
            </div>
          </section>
        </div>
        <aside className="dashboard-rail" aria-label="Operational overview">
          <section className="rail-section">
            <div className="rail-title">
              <h2>Upcoming milestones</h2>
              <Link href="/calendar" aria-label="View calendar">
                <ArrowUpRight size={16} />
              </Link>
            </div>
            {projects.map((project) => (
              <Link
                href={`/projects/${project.id}`}
                className="milestone-item"
                key={project.id}
              >
                <span className="milestone-date">
                  <strong>
                    {new Intl.DateTimeFormat("en-US", {
                      day: "2-digit",
                    }).format(new Date(`${project.milestoneDate}T12:00:00`))}
                  </strong>
                  <small>
                    {new Intl.DateTimeFormat("en-US", {
                      month: "short",
                    }).format(new Date(`${project.milestoneDate}T12:00:00`))}
                  </small>
                </span>
                <span className="milestone-text">
                  <strong>{project.nextMilestone}</strong>
                  <small>{project.name}</small>
                </span>
              </Link>
            ))}
          </section>
          <section className="rail-section blockers-section">
            <div className="rail-title">
              <h2>Operational blockers</h2>
              <span className="section-count">{blockers.length}</span>
            </div>
            {blockers.length ? (
              blockers.map((project) => (
                <Link
                  href={`/projects/${project.id}`}
                  className="blocker-item"
                  key={`${project.id}-${project.blocker}`}
                >
                  <span className="blocker-icon">
                    <AlertCircle size={16} />
                  </span>
                  <span>
                    <strong>{project.blocker}</strong>
                    <small>{project.name}</small>
                  </span>
                </Link>
              ))
            ) : (
              <p className="rail-empty">No blockers are currently recorded.</p>
            )}
          </section>
          <section className="rail-section activity-section">
            <div className="rail-title">
              <h2>Recent activity</h2>
              <span className="activity-live">DEMO</span>
            </div>
            {activity.map((item) => (
              <div className="activity-item" key={item.id}>
                <span className="activity-dot" />
                <span>
                  <strong>{item.title}</strong>
                  <small>
                    {item.description} · {formatDate(item.date)}
                  </small>
                </span>
              </div>
            ))}
          </section>
          <div className="rail-footnote">
            <span>↗</span>
            <p>
              Operational context is based on fictional demonstration records.
            </p>
          </div>
        </aside>
      </div>
    </div>
  );
}
