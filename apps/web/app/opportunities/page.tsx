import { EmptyState, PageHeader } from "../../components/ui";
export default function Page() {
  return (
    <>
      <PageHeader title="Opportunities" />
      <EmptyState
        title="Lead intake is not connected"
        description="Project operations are available through Projects and Tasks. Lead intake is a later development slice."
      />
    </>
  );
}
