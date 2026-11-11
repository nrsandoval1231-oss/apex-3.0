import { handleCrm } from "../../../../lib/server/crm";
type Params={params:Promise<{id:string}>};
export const GET=async(request:Request,{params}:Params)=>handleCrm(request,(await params).id);
export const PATCH=async(request:Request,{params}:Params)=>handleCrm(request,(await params).id);
