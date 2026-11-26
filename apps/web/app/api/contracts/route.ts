import { handleContracts } from "../../../lib/server/contracts";
export const dynamic = "force-dynamic";
export const GET = (request: Request) =>
  handleContracts(request, { kind: "lookup" });
