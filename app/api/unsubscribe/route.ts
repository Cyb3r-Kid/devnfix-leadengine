import {db} from "@/services/db";
import {unsubscribeEmail} from "@/services/unsubscribe";
export const runtime="nodejs";
export const dynamic="force-dynamic";
export async function POST(req:Request){
 try{
  const body=await req.text();if(body.length>2000)return new Response("Invalid unsubscribe request.",{status:400});
  const email=unsubscribeEmail(new URLSearchParams(body).get("token")??"");
  await db.$transaction([db.suppressionRecord.upsert({where:{email},create:{email,reason:"Signed unsubscribe link"},update:{reason:"Signed unsubscribe link"}}),db.auditLog.create({data:{action:"Recipient unsubscribed",detail:email}})]);
  return Response.redirect(new URL("/unsubscribe?done=1",process.env.APP_ORIGIN||"http://localhost:3000"),303);
 }catch{return new Response("Invalid unsubscribe link.",{status:400})}
}
