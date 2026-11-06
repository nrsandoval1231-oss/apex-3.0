import { authentication } from "../../../../lib/server";
export const dynamic = "force-dynamic";
export async function GET(request: Request) { return authentication().handler(request); }
export async function POST(request: Request) { return authentication().handler(request); }
