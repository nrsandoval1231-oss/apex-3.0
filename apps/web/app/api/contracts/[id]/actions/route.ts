import { handleContracts } from "../../../../../lib/server/contracts";
export const dynamic = "force-dynamic";
async function handle(
  request: Request,
  context: { params: Promise<{ id: string }> },
) {
  const { id } = await context.params;
  return handleContracts(request, { id, action: true });
}
export { handle as GET, handle as POST };
