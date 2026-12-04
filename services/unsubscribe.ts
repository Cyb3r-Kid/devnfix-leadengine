import {timingSafeEqual} from "node:crypto";
import {z} from "zod";
import {signText} from "./crypto";
export function unsubscribeToken(email:string){const payload=Buffer.from(z.email().parse(email).toLowerCase()).toString("base64url");return payload+"."+signText("unsubscribe:"+payload)}
export function unsubscribeEmail(token:string){
 const [payload,signature,...extra]=token.split(".");if(!payload||!signature||extra.length||token.length>500)throw Error("Invalid unsubscribe link.");
 const expected=signText("unsubscribe:"+payload);
 if(Buffer.byteLength(signature)!==Buffer.byteLength(expected)||!timingSafeEqual(Buffer.from(signature),Buffer.from(expected)))throw Error("Invalid unsubscribe link.");
 return z.email().parse(Buffer.from(payload,"base64url").toString("utf8")).toLowerCase();
}
export function unsubscribeLink(email:string){const link=new URL("/unsubscribe",process.env.APP_ORIGIN||"http://localhost:3000");link.searchParams.set("token",unsubscribeToken(email));return link.href}
