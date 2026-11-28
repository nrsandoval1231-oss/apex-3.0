import { handleBillingMilestoneAction } from "../../../../../../lib/server/billing";
export const dynamic = "force-dynamic";
async function handle(
  request: Request,
  context: { params: Promise<{ id: string }> },
) {
  const { id } = await context.params;
  return handleBillingMilestoneAction(request, id);
}
export { handle as POST };
