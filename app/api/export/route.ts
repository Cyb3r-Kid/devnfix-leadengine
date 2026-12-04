import {requireUser} from "../../../services/auth";
import {db} from "../../../services/db";
import {csvCell} from "../../../services/prospects";
export const runtime="nodejs";
export const dynamic="force-dynamic";
export async function GET(req:Request){try{await requireUser()}catch{return new Response("Sign in required",{status:401})}const kind=new URL(req.url).searchParams.get("kind");let content:string;
 if(kind==="campaigns")content=JSON.stringify(await db.campaign.findMany({include:{members:true,sentEmails:true}}),null,2);
 else if(kind==="conversations")content=JSON.stringify(await db.conversation.findMany({include:{messages:true}}),null,2);
 else{const leads=await db.businessLead.findMany({include:{contacts:true,sources:true}});const rows=leads.flatMap(l=>(l.contacts.length?l.contacts:[null]).map(c=>[l.name,l.industry,l.country,l.city,l.website,c?.email||"",c?.sourceUrl||l.sources[0]?.url||"",l.status]));content="\uFEFF"+[["name","industry","country","city","website","email","sourceUrl","status"],...rows].map(r=>r.map(csvCell).join(",")).join("\r\n")}
 const json=kind==="campaigns"||kind==="conversations";return new Response(content,{headers:{"Content-Type":json?"application/json":"text/csv; charset=utf-8","Cache-Control":"no-store","Content-Disposition":'attachment; filename="leadengine-'+(json?kind+".json":"prospects.csv")+'"' }})}

