import { getAuth } from "../../../../lib/server/auth";
import { withDatabase } from "../../../../lib/server/db";
async function handler(request: Request) {
  try {
    return await withDatabase(async () => (await getAuth()).handler(request));
  } catch (error) {
    console.error(
      "Authentication unavailable",
      error instanceof Error ? error.message : "configuration",
    );
    return Response.json(
      { error: "Authentication is unavailable. Check server configuration." },
      { status: 503 },
    );
  }
}
export const GET = handler;
export const POST = handler;
