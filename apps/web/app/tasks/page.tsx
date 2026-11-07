import { Suspense } from "react";
import { TasksView } from "../../components/operations-views";
export default function Page() {
  return (
    <Suspense fallback={<p>Loading tasks…</p>}>
      <TasksView />
    </Suspense>
  );
}
