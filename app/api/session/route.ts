import {NextResponse} from "next/server";
import {z} from "zod";
import {assertOrigin,beginSession,endSession,hashPassword,matches,origin} from "../../../services/auth";
import {db} from "../../../services/db";
import {initialPortfolio} from "../../../services/seed";
import {demoMode} from "../../../services/mode";
import {allowRequest} from "../../../services/coordination";
import {createHash} from "node:crypto";
export const runtime="nodejs";
export const dynamic="force-dynamic";
export async function POST(req:Request){try{
 assertOrigin(req);const data=Object.fromEntries(await req.formData());
 if(data.mode==="logout"){await endSession();return NextResponse.redirect(new URL("/",origin()),303)}
 const email=z.email().parse(data.email).toLowerCase(),password=z.string().min(12).max(256).parse(data.password);
 const rateKey="login:"+createHash("sha256").update(email).digest("hex");
 if(!await allowRequest(rateKey,10,600000))throw new Error("Too many attempts. Try again in ten minutes.");
 let user=await db.user.findUnique({where:{email}});
 if(data.mode==="setup" && await db.user.count()===0){
 if(!demoMode() && (!process.env.SETUP_TOKEN || process.env.SETUP_TOKEN.length<32 || data.setupToken!==process.env.SETUP_TOKEN))throw new Error("Invalid setup token.");
 const name=z.string().trim().min(1).max(80).parse(data.name),hash=await hashPassword(password);
 user=await db.$transaction(async t=>{await t.workspace.create({data:{id:"local",name:"Devnfix"}});await t.appSettings.create({data:{id:"local",companyName:"Devnfix"}});await t.portfolioProject.createMany({data:initialPortfolio});return t.user.create({data:{email,name,password:hash,workspaceId:"local"}})})
 }else if(!user||!await matches(password,user.password)){throw new Error("Check your email and password.")}
 await beginSession(user!.id);await db.rateLimitBucket.deleteMany({where:{id:rateKey}});return NextResponse.redirect(new URL("/",origin()),303)
 }catch(error){const message=error instanceof Error && ["Check your email and password.","Too many attempts. Try again in ten minutes."].includes(error.message)?error.message:"Could not authenticate. Check the form and local address.";return NextResponse.redirect(new URL("/?error="+encodeURIComponent(message),origin()),303)}}

