import { handle } from "../../../lib/server/operations";
export const POST = (request: Request) => handle(request, "milestones");
