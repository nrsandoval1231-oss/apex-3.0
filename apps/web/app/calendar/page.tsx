import type { Metadata } from "next";
import { PageHeader } from "../../components/ui";
import { Calendar } from "../../components/calendar";

import { resolveInitialDate } from "../../lib/calendar";

export const metadata: Metadata = { title: "Calendar | APEX 3.0" };

export default async function CalendarPage({
  searchParams,
}: {
  searchParams: Promise<{ date?: string }>;
}) {
  const { date } = await searchParams;
  const initialDate = resolveInitialDate(
    date,
    new Date().toISOString().slice(0, 10),
  );
  return (
    <div className="page calendar-page">
      <PageHeader
        title="Calendar"
        description="Project milestones and task deadlines from your workspace. Completed work leaves the active schedule."
      />
      <Calendar key={initialDate} initialDate={initialDate} />
    </div>
  );
}
