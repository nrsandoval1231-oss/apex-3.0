import { handleConstruction } from "../../../../../lib/server/construction";
export async function POST(
  request: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  return handleConstruction(request, "complete", (await params).id);
}
