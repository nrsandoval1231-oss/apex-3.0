import { handle } from "../../../../lib/server/operations";
export async function PATCH(
  request: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  return handle(request, "milestones", (await params).id);
}
