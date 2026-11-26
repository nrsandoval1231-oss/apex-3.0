import { notFound } from "next/navigation";
import { DesignerEditor } from "../../../components/designer-editor/designer-editor";

const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** Start a Designer model for an existing opportunity: /design-studio/editor?opportunityId=… */
export default async function Page({
  searchParams,
}: {
  searchParams: Promise<{ opportunityId?: string }>;
}) {
  const { opportunityId } = await searchParams;
  if (!opportunityId || !uuid.test(opportunityId)) notFound();
  return <DesignerEditor designId={null} opportunityId={opportunityId} />;
}
