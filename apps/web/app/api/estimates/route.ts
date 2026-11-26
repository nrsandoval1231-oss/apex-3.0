import { handleEstimates } from "../../../lib/server/estimates";
export const dynamic = "force-dynamic";
function handle(request: Request) {
  return handleEstimates(request);
}
export { handle as GET, handle as POST };
