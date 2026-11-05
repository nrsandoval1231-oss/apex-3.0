import { EmptyState } from "../components/ui";
export default function Loading() {
  return (
    <div className="state-page">
      <EmptyState
        kind="loading"
        title="Loading workspace"
        description="Preparing the current demonstration view."
      />
    </div>
  );
}
