import { handleContractBilling } from "../../../../../lib/server/billing";
export const dynamic = "force-dynamic";
async function handle(
  request: Request,
  context: { params: Promise<{ id: string }> },
) {
  const { id } = await context.params;
  return handleContractBilling(request, id);
}
export { handle as GET, handle as POST };
