import {z} from "zod";
import {parse} from "csv-parse/sync";
import {db} from "./db";
import type {Prisma} from "@prisma/client";
export const url=z.string().trim().max(2048).refine(s=>{try{const u=new URL(s);return ["http:","https:"].includes(u.protocol)&&!u.username&&!u.password}catch{return false}},"Enter a public HTTP or HTTPS URL.");
const short=z.string().trim().max(200).default("");
export const leadInput=z.object({name:short.pipe(z.string().min(1)),industry:short,country:short,city:short,website:z.union([url,z.literal("")]).default(""),email:z.union([z.email(),z.literal("")]).default(""),sourceUrl:z.string().trim().max(2048).default(""),method:short.default("Manual")});
export function identity(p:z.infer<typeof leadInput>){return p.website?"domain:"+new URL(p.website).hostname.toLowerCase().replace(/^www\./,""):"name:"+[p.name,p.city,p.country].map(s=>s.toLowerCase().replace(/\s+/g," ").trim()).join("|")}
export async function saveLead(tx:Prisma.TransactionClient,p:z.infer<typeof leadInput>){
 const key=identity(p);const lead=await tx.businessLead.upsert({where:{identity:key},update:{},create:{identity:key,name:p.name,industry:p.industry,country:p.country,city:p.city,website:p.website,status:p.email?"New":"Missing contact"}});
 if(p.email){const email=p.email.toLowerCase();const c=await tx.contact.upsert({where:{email},update:{},create:{email,leadId:lead.id,sourceUrl:p.sourceUrl,method:p.method}});if(c.leadId!==lead.id)throw new Error("Email already belongs to another prospect.");if(lead.status==="Missing contact")await tx.businessLead.update({where:{id:lead.id},data:{status:"New"}})}
 if(!await tx.leadSource.findFirst({where:{leadId:lead.id,method:p.method,url:p.sourceUrl}}))await tx.leadSource.create({data:{leadId:lead.id,method:p.method,url:p.sourceUrl}});
 return lead
}
export async function importCsv(csv:string){const rows:unknown[]=parse(csv,{columns:(headers:string[])=>headers.map(h=>h.trim().toLowerCase()),bom:true,skip_empty_lines:true,trim:true});if(!rows.length||rows.length>500)throw new Error("Import 1 to 500 rows at a time.");const parsed=rows.map((row,i)=>{const r=leadInput.safeParse(row);if(!r.success)throw new Error("Check CSV row "+(i+2)+" for a business name, valid website and email.");return {...r.data,method:"CSV",sourceUrl:r.data.sourceUrl||String((row as Record<string,unknown>).sourceurl||"").slice(0,2048)}});return db.$transaction(async tx=>{for(const p of parsed)await saveLead(tx,p);return parsed.length},{timeout:60000})}
export function csvCell(value:string){return '"'+(/^[\s]*[=+@\-\t\r]/.test(value)?"'":"")+value.replaceAll('"','""')+'"'}

