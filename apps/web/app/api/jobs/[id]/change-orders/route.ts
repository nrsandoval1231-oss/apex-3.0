import { handleContracts } from "../../../../../lib/server/contracts";
export const dynamic = "force-dynamic";
export async function POST(
  request: Request,
  context: { params: Promise<{ id: string }> },
) {
  const { id } = await context.params;
  return handleContracts(request, { kind: "change-order-create", jobId: id });
}
