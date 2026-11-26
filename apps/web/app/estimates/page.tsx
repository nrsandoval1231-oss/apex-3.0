import { EstimatesIndex } from "../../components/estimate-list";
export default async function Page({
  searchParams,
}: {
  searchParams: Promise<{ opportunityId?: string }>;
}) {
  const params = await searchParams;
  return <EstimatesIndex initialOpportunityId={params.opportunityId} />;
}
