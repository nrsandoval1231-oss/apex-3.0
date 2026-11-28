import { handleJobs } from "../../../lib/server/jobs";
export const dynamic = "force-dynamic";
function handle(request: Request) {
  return handleJobs(request);
}
export { handle as GET };
