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
  // Without a valid ?date the calendar opens on the viewer's local day, which
  // only the browser knows; the server never substitutes its own UTC date.
  const initialDate = resolveInitialDate(date, "") || undefined;
  return (
    <div className="page calendar-page">
      <PageHeader
        eyebrow="Schedule"
        title="Calendar"
        description="Project milestones and task deadlines from your workspace. Completed work leaves the active schedule."
      />
      <Calendar key={initialDate ?? "today"} initialDate={initialDate} />
    </div>
  );
}
