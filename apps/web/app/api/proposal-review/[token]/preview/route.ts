import { handleProposals } from "../../../../../lib/server/proposals";
export const dynamic = "force-dynamic";
async function handle(
  request: Request,
  context: { params: Promise<{ token: string }> },
) {
  const { token } = await context.params;
  return handleProposals(request, { token, artifact: "html" });
}
export { handle as GET, handle as POST };
