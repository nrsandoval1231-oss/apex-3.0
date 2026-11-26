import { handleConstruction } from "../../../../../lib/server/construction";
type Params = { params: Promise<{ id: string }> };
export async function GET(request: Request, { params }: Params) {
  return handleConstruction(request, "view", (await params).id);
}
export async function POST(request: Request, { params }: Params) {
  return handleConstruction(request, "apply", (await params).id);
}
