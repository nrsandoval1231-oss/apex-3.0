import { ProposalStudio } from "../../components/proposal-studio";
export default async function Page({
  searchParams,
}: {
  searchParams: Promise<{ id?: string; opportunityId?: string }>;
}) {
  const params = await searchParams;
  return (
    <ProposalStudio
      initialProposalId={params.id}
      initialOpportunityId={params.opportunityId}
    />
  );
}
