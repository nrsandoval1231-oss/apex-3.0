import { notFound } from "next/navigation";
import { DesignerEditor } from "../../../../components/designer-editor/designer-editor";

const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** Open an existing design in the Designer: /design-studio/<designId>/editor */
export default async function Page({
  params,
}: {
  params: Promise<{ designId: string }>;
}) {
  const { designId } = await params;
  if (!uuid.test(designId)) notFound();
  return <DesignerEditor designId={designId} opportunityId={null} />;
}
