import { ContractView } from "../../../components/contract-panel";
export default async function Page({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const { id } = await params;
  return <ContractView id={id} />;
}
