import {timingSafeEqual} from "node:crypto";
import {processQueue} from "@/services/campaigns";
export async function POST(req:Request){
 const expected=process.env.WORKER_SECRET;
 const received=req.headers.get("authorization")?.replace(/^Bearer /,"")??"";
 if(!expected || expected.length<32 || Buffer.byteLength(expected)!==Buffer.byteLength(received) || !timingSafeEqual(Buffer.from(expected),Buffer.from(received)))return Response.json({error:"Unauthorized."},{status:401});
 try{return Response.json(await processQueue())}catch{return Response.json({error:"Worker failed; inspect queue."},{status:503})}
}
