import { handleProposals } from "../../../lib/server/proposals";
export const dynamic = "force-dynamic";
function handle(request: Request) {
  return handleProposals(request);
}
export { handle as GET, handle as POST };
