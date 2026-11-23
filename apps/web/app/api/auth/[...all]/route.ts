import { getAuth } from "../../../../lib/server/auth";
import { withDatabase } from "../../../../lib/server/db";
import { reportServerError } from "../../../../lib/server/observability";
async function handler(request: Request) {
  try {
    return await withDatabase(async () => (await getAuth()).handler(request));
  } catch (error) {
    reportServerError(error, { route: "auth", status: 503 });
    return Response.json(
      { error: "Authentication is unavailable. Check server configuration." },
      { status: 503 },
    );
  }
}
export const GET = handler;
export const POST = handler;
