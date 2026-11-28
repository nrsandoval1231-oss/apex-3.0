import { handleContractChangeOrders } from "../../../../../lib/server/change-orders";

export const dynamic = "force-dynamic";

async function handle(
  request: Request,
  context: { params: Promise<{ id: string }> },
) {
  const { id } = await context.params;
  return handleContractChangeOrders(request, { id });
}

export { handle as GET, handle as POST };
