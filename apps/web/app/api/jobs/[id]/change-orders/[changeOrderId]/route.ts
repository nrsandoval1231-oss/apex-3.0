import { handleContracts } from "../../../../../../lib/server/contracts";
export const dynamic = "force-dynamic";
export async function POST(
  request: Request,
  context: { params: Promise<{ id: string; changeOrderId: string }> },
) {
  const { id, changeOrderId } = await context.params;
  return handleContracts(request, {
    kind: "change-order-decide",
    jobId: id,
    changeOrderId,
  });
}
