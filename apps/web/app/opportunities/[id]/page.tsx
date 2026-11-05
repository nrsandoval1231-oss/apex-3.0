import Link from "next/link";
import { notFound } from "next/navigation";
import { ArrowLeft, CalendarDays, MapPin, UserRound } from "lucide-react";
import { opportunities } from "../../../lib/demo";
import {
  formatDate,
  formatMoney,
  PageHeader,
  StatusBadge,
} from "../../../components/ui";
import "../../../components/records.css";

export default async function OpportunityDetailPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const { id } = await params;
  const opportunity = opportunities.find((item) => item.id === id);
  if (!opportunity) notFound();

  return (
    <>
      <Link href="/opportunities" className="back-link">
        <ArrowLeft size={16} aria-hidden="true" /> All opportunities
      </Link>
      <PageHeader
        title={opportunity.name}
        description={opportunity.description}
      >
        <StatusBadge>{opportunity.status}</StatusBadge>
      </PageHeader>
      <section
        className="panel detail-section"
        aria-labelledby="opportunity-context"
      >
        <div className="section-heading">
          <h2 id="opportunity-context">Customer context</h2>
          <span className="demo-record-label">Demonstration record</span>
        </div>
        <div className="detail-grid">
          <div>
            <span className="detail-label">Customer</span>
            <strong>{opportunity.customer}</strong>
          </div>
          <div>
            <span className="detail-label">Property</span>
            <strong>
              <MapPin size={15} aria-hidden="true" />
              {opportunity.property}
            </strong>
          </div>
          <div>
            <span className="detail-label">Pipeline stage</span>
            <strong>{opportunity.stage}</strong>
          </div>
          <div>
            <span className="detail-label">Estimated project value</span>
            <strong className="numeric">
              {formatMoney(opportunity.valueCents)}
            </strong>
          </div>
          <div>
            <span className="detail-label">Assigned owner</span>
            <strong>
              <UserRound size={15} aria-hidden="true" />
              {opportunity.owner}
            </strong>
          </div>
          <div>
            <span className="detail-label">Follow-up date</span>
            <strong>
              <CalendarDays size={15} aria-hidden="true" />
              {formatDate(opportunity.followUp)}
            </strong>
          </div>
        </div>
      </section>
      <section
        className="panel detail-section next-action-section"
        aria-labelledby="next-action-heading"
      >
        <div className="section-heading">
          <h2 id="next-action-heading">Next action</h2>
          <span className="badge">{formatDate(opportunity.followUp)}</span>
        </div>
        <p>{opportunity.nextAction}</p>
        <p className="muted-copy">
          This is a fictional planning example. No customer communication has
          been sent.
        </p>
      </section>
      <div className="detail-footer">
        <Link
          href={`/calendar?date=${opportunity.followUp}`}
          className="button-secondary"
        >
          <CalendarDays size={16} aria-hidden="true" /> View follow-up in
          calendar
        </Link>
      </div>
    </>
  );
}
