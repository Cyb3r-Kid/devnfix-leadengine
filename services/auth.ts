import {cookies} from "next/headers";
import {argon2, randomBytes, timingSafeEqual,createHash} from "node:crypto";
import {db} from "./db";
export const origin=()=>process.env.APP_ORIGIN||"http://localhost:3000";
export function assertOrigin(req:Request){if(req.headers.get("origin")!==origin() || req.headers.get("host")!==new URL(origin()).host) throw new Error("Invalid request origin.")}
const digest=(s:string)=>createHash("sha256").update(s).digest("hex");
export async function currentUser(){const token=(await cookies()).get("lead_session")?.value;if(!token)return null;const session=await db.session.findUnique({where:{id:digest(token)},include:{user:{select:{id:true,name:true,email:true,role:true}}}});return session&&session.expiresAt>new Date()?session.user:null}
export async function requireUser(){const u=await currentUser();if(!u)throw new Error("Sign in required.");return u}
export function assertOwner(user:{role:string}){if(user.role!=="Owner")throw new Error("Owner permission required.")}
export async function requireOwner(){const user=await requireUser();assertOwner(user);return user}
function derive(password:string,salt:Buffer){return new Promise<Buffer>((resolve,reject)=>argon2("argon2id",{message:password,nonce:salt,parallelism:1,memory:65536,passes:3,tagLength:32},(e,k)=>e?reject(e):resolve(k)))}
export async function hashPassword(p:string){const salt=randomBytes(16);return salt.toString("hex")+"."+(await derive(p,salt)).toString("hex")}
export async function matches(p:string,hash:string){const [s,k]=hash.split(".");return timingSafeEqual(await derive(p,Buffer.from(s,"hex")),Buffer.from(k,"hex"))}
export async function beginSession(userId:string){const token=randomBytes(32).toString("hex"),expires=new Date(Date.now()+12*3600000);await db.session.create({data:{id:digest(token),userId,expiresAt:expires}});(await cookies()).set("lead_session",token,{httpOnly:true,sameSite:"lax",secure:origin().startsWith("https:"),expires,path:"/"})}
export async function endSession(){const c=await cookies(),token=c.get("lead_session")?.value;if(token)await db.session.deleteMany({where:{id:digest(token)}});c.delete("lead_session")}


