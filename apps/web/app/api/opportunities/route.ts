import { handleCrm } from "../../../lib/server/crm";
export const dynamic="force-dynamic";
export const GET=(request:Request)=>handleCrm(request);
export const POST=(request:Request)=>handleCrm(request);
