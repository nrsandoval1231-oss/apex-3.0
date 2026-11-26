import { handleEstimates } from "../../../../lib/server/estimates";
export const dynamic = "force-dynamic";
async function handle(
  request: Request,
  context: { params: Promise<{ id: string }> },
) {
  const { id } = await context.params;
  return handleEstimates(request, { id });
}
export { handle as GET, handle as PATCH };
