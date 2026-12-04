import {z} from "zod";
import {requireUser} from "@/services/auth";
import {db,containsInsensitive} from "@/services/db";
export const dynamic="force-dynamic";
export async function GET(req:Request){
 if(!await requireUser().catch(()=>null))return Response.json({error:"Sign in required."},{status:401});
 try{
  const q=new URL(req.url).searchParams;
  const page=z.coerce.number().int().min(1).parse(q.get("page")||1),limit=z.coerce.number().int().min(1).max(100).parse(q.get("limit")||25);
  const search=(q.get("search")??"").slice(0,200);
  const text=containsInsensitive(search);
  const where={archived:q.get("archived")==="true",...(q.get("country")?{country:q.get("country")!}:{}),...(q.get("status")?{status:q.get("status")!}:{}),...(q.get("industry")?{industry:q.get("industry")!}:{}),...(q.get("websiteStatus")?{websiteStatus:q.get("websiteStatus")!}:{}),...(search?{OR:[{name:text},{city:text},{contacts:{some:{email:text}}}]}:{})};
  const [records,total]=await Promise.all([db.businessLead.findMany({where,skip:(page-1)*limit,take:limit,include:{contacts:true,sources:true},orderBy:{createdAt:"desc"}}),db.businessLead.count({where})]);
  return Response.json({records,total,page,limit},{headers:{"Cache-Control":"no-store"}});
 }catch{return Response.json({error:"Invalid pagination or filters."},{status:400})}
}
