import { handleContracts } from "../../../../lib/server/contracts";
export const dynamic = "force-dynamic";
export async function GET(
  request: Request,
  context: { params: Promise<{ id: string }> },
) {
  const { id } = await context.params;
  return handleContracts(request, { kind: "detail", id });
}
