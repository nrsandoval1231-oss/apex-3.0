import { handleJobs } from "../../../../lib/server/jobs";
export const dynamic = "force-dynamic";
async function handle(
  request: Request,
  context: { params: Promise<{ id: string }> },
) {
  const { id } = await context.params;
  return handleJobs(request, { id });
}
export { handle as GET, handle as POST };
