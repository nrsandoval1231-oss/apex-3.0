import "../../components/records.css";
import { OpportunityList } from "../../components/record-list";
import { PageHeader } from "../../components/ui";

export default function OpportunitiesPage() {
  return (
    <>
      <PageHeader
        title="Opportunities"
        description="Keep discovery, follow-ups and customer decisions moving."
      />
      <OpportunityList />
    </>
  );
}
