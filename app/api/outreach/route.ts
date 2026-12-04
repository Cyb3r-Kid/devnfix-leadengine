import { z } from "zod";
import { requireUser, requireOwner, assertOrigin } from "../../../services/auth";
import { operations, OutreachError, runOutreach, studioData } from "../../../services/outreach";

export const runtime="nodejs";
export const dynamic="force-dynamic";

export async function GET(){
  try { await requireUser(); }
  catch { return Response.json({error:"Sign in required."},{status:401}); }
  return Response.json(await studioData(),{headers:{"Cache-Control":"no-store"}});
}

export async function POST(req:Request){
  try { assertOrigin(req); }
  catch { return Response.json({error:"Invalid origin."},{status:403}); }
  const user=await requireOwner().catch(()=>null);
  if(!user) return Response.json({error:"Sign in required."},{status:401});
  if(!req.headers.get("content-type")?.startsWith("application/json")) return Response.json({error:"JSON required."},{status:415});
  const body=await req.text();
  if(Buffer.byteLength(body)>500000) return Response.json({error:"Message exceeds the size limit."},{status:413});
  try {
    const data=operations.parse(JSON.parse(body));
    return Response.json(await runOutreach(data,user.id));
  } catch(error) {
    if(error instanceof z.ZodError) return Response.json({error:error.issues.map(i=>i.path.join(".")+" "+i.message).join(" · ")},{status:400});
    if(error instanceof SyntaxError) return Response.json({error:"Invalid JSON."},{status:400});
    if(error instanceof OutreachError) return Response.json({error:error.message},{status:409});
    return Response.json({error:"The operation could not finish. Check the queue and Gmail connection before trying again."},{status:503});
  }
}
