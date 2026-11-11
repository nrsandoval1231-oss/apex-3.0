import { handleAutomation } from "../../../../lib/server/automation";
import { withDatabase } from "../../../../lib/server/db";

export const POST = (request: Request) => withDatabase(() => handleAutomation(request));
