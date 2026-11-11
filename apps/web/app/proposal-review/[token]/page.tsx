import { ProposalCustomerReview } from "../../../components/proposal-customer-review";
export const metadata = {
  title: "Your Private Proposal · APEX Designer Pools",
  robots: { index: false, follow: false },
  referrer: "no-referrer",
};
export default async function Page({
  params,
}: {
  params: Promise<{ token: string }>;
}) {
  const { token } = await params;
  return <ProposalCustomerReview token={token} />;
}
