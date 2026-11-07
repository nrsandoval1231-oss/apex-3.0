import { handle } from "../../../lib/server/operations";
export const dynamic = "force-dynamic";
export const GET = (request: Request) => handle(request);
