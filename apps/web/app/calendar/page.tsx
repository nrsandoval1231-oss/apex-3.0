import type { Metadata } from "next";
import { PageHeader } from "../../components/ui";
import { Calendar } from "../../components/calendar";
import { demoToday } from "../../lib/demo";
import { resolveInitialDate } from "../../lib/calendar";

export const metadata: Metadata = { title: "Calendar | APEX 3.0" };

export default async function CalendarPage({
  searchParams,
}: {
  searchParams: Promise<{ date?: string }>;
}) {
  const { date } = await searchParams;
  const initialDate = resolveInitialDate(date, demoToday);
  return (
    <div className="page calendar-page">
      <PageHeader
        title="Calendar"
        description="A shared view of fictional project milestones and opportunity follow-ups."
      />
      <Calendar key={initialDate} initialDate={initialDate} />
    </div>
  );
}
