import { handleMarketing } from "../../../lib/server/marketing";
export const dynamic = "force-dynamic";
export const GET = (request: Request) => handleMarketing(request);
export const POST = (request: Request) => handleMarketing(request);
