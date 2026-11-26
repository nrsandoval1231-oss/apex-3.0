import { EstimateNew } from "../../../components/estimate-new";
export default async function Page({
  searchParams,
}: {
  searchParams: Promise<{
    opportunityId?: string;
    designerEstimateId?: string;
  }>;
}) {
  const params = await searchParams;
  return (
    <EstimateNew
      opportunityId={params.opportunityId ?? ""}
      designerEstimateId={params.designerEstimateId}
    />
  );
}
