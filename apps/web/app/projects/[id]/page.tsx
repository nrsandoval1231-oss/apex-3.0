import Link from "next/link";
import { notFound } from "next/navigation";
import { ArrowLeft, CalendarDays, MapPin, UserRound } from "lucide-react";
import { activity, events, projects } from "../../../lib/demo";
import {
  EmptyState,
  formatDate,
  PageHeader,
  StatusBadge,
} from "../../../components/ui";
import "../../../components/records.css";
import "./project.css";

const tabs = [
  { id: "overview", label: "Overview" },
  { id: "schedule", label: "Schedule" },
  { id: "activity", label: "Activity" },
  { id: "documents", label: "Documents" },
] as const;
type ProjectTab = (typeof tabs)[number]["id"];

export default async function ProjectDetailPage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<{ tab?: string }>;
}) {
  const [{ id }, query] = await Promise.all([params, searchParams]);
  const project = projects.find((item) => item.id === id);
  if (!project) notFound();
  const requestedTab = query.tab;
  const selectedTab: ProjectTab = tabs.some((tab) => tab.id === requestedTab)
    ? (requestedTab as ProjectTab)
    : "overview";
  const projectEvents = events.filter((event) => event.recordId === project.id);
  const projectActivity = activity.filter((item) =>
    item.description.includes(project.name),
  );

  return (
    <>
      <Link href="/projects" className="back-link">
        <ArrowLeft size={16} aria-hidden="true" /> All projects
      </Link>
      <PageHeader title={project.name} description={project.description}>
        <StatusBadge>{project.status}</StatusBadge>
      </PageHeader>
      <nav className="record-tabs" aria-label="Project sections">
        {tabs.map((tab) => (
          <Link
            key={tab.id}
            href={`/projects/${project.id}${tab.id === "overview" ? "" : `?tab=${tab.id}`}`}
            aria-current={selectedTab === tab.id ? "page" : undefined}
          >
            {tab.label}
          </Link>
        ))}
      </nav>
      {selectedTab === "overview" && (
        <>
          <section
            className="panel detail-section"
            aria-labelledby="project-context"
          >
            <div className="section-heading">
              <h2 id="project-context">Project overview</h2>
              <span className="demo-record-label">Demonstration record</span>
            </div>
            <div className="detail-grid">
              <div>
                <span className="detail-label">Customer</span>
                <strong>{project.customer}</strong>
              </div>
              <div>
                <span className="detail-label">Property</span>
                <strong>
                  <MapPin size={15} aria-hidden="true" />
                  {project.property}
                </strong>
              </div>
              <div>
                <span className="detail-label">Current phase</span>
                <strong>{project.phase}</strong>
              </div>
              <div>
                <span className="detail-label">Project owner</span>
                <strong>
                  <UserRound size={15} aria-hidden="true" />
                  {project.owner}
                </strong>
              </div>
              <div>
                <span className="detail-label">Next milestone</span>
                <strong>{project.nextMilestone}</strong>
              </div>
              <div>
                <span className="detail-label">Target date</span>
                <strong>
                  <CalendarDays size={15} aria-hidden="true" />
                  {formatDate(project.milestoneDate)}
                </strong>
              </div>
            </div>
          </section>
          <section
            className="panel detail-section"
            aria-labelledby="blockers-title"
          >
            <div className="section-heading">
              <h2 id="blockers-title">Blockers</h2>
              <span className="demo-record-label">
                {project.blockers.length
                  ? `${project.blockers.length} reported`
                  : "None reported"}
              </span>
            </div>
            {project.blockers.length ? (
              <ul className="project-blockers">
                {project.blockers.map((blocker) => (
                  <li key={blocker}>{blocker}</li>
                ))}
              </ul>
            ) : (
              <p className="muted-copy">
                No blockers are reported in this fictional demonstration record.
              </p>
            )}
          </section>
        </>
      )}

      {selectedTab === "schedule" && (
        <section
          className="panel detail-section"
          aria-labelledby="schedule-title"
        >
          <div className="section-heading">
            <h2 id="schedule-title">Project schedule</h2>
            <span className="demo-record-label">
              Shared demonstration calendar
            </span>
          </div>
          {projectEvents.length ? (
            projectEvents.map((event) => (
              <article className="schedule-event" key={event.id}>
                <div>
                  <h3>{event.title}</h3>
                  <p>{event.description}</p>
                  <Link
                    href={`/calendar?date=${event.date}`}
                    className="schedule-calendar-link"
                  >
                    Open this date in Calendar
                  </Link>
                </div>
                <time dateTime={`${event.date}T${event.time}`}>
                  {formatDate(event.date)} · {event.time}
                </time>
              </article>
            ))
          ) : (
            <EmptyState
              title="No scheduled milestones"
              description="This demonstration project has no events in the shared calendar."
            />
          )}
        </section>
      )}

      {selectedTab === "activity" && (
        <section
          className="panel detail-section"
          aria-labelledby="activity-title"
        >
          <div className="section-heading">
            <h2 id="activity-title">Project activity</h2>
            <span className="demo-record-label">Demonstration entries</span>
          </div>
          {projectActivity.length ? (
            projectActivity.map((item) => (
              <article className="project-activity" key={item.id}>
                <time dateTime={item.date}>{formatDate(item.date)}</time>
                <div>
                  <h3>{item.title}</h3>
                  <p>{item.description}</p>
                </div>
              </article>
            ))
          ) : (
            <EmptyState
              title="No recorded activity"
              description="No activity entries are included for this fictional project."
            />
          )}
        </section>
      )}

      {selectedTab === "documents" && (
        <section
          className="panel detail-section"
          aria-labelledby="documents-title"
        >
          <div className="section-heading">
            <h2 id="documents-title">Project documents</h2>
          </div>
          <div className="document-empty">
            <EmptyState
              title="Documents are unavailable"
              description="Document storage is not connected in this local demonstration. No project files are available here."
            />
          </div>
        </section>
      )}
    </>
  );
}
