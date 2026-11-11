import { handleInquiry } from "../../../lib/server/crm";
export const POST=(request:Request)=>handleInquiry(request);
