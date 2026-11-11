import { handleProposals } from "../../../../../lib/server/proposals";
export const dynamic = "force-dynamic";
async function handle(
  request: Request,
  context: { params: Promise<{ id: string }> },
) {
  const { id } = await context.params;
  return handleProposals(request, { id, artifact: "html" });
}
export { handle as GET, handle as POST };
