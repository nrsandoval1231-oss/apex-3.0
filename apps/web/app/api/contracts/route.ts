import { handleContracts } from "../../../lib/server/contracts";
export const dynamic = "force-dynamic";
function handle(request: Request) {
  return handleContracts(request);
}
export { handle as GET, handle as POST };
