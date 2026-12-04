import { createHash } from "node:crypto";
import { load } from "cheerio";
import type { AnyNode } from "domhandler";
import {unsubscribeLink} from "./unsubscribe";
import { z } from "zod";

const address = z.string().trim().email().max(254).transform(value => value.toLowerCase());
const optionalAddress = z.union([address, z.literal("")]);
const header = z.string().trim().min(1).max(250).regex(/^[^\r\n\x00-\x1f\x7f]+$/, "Header contains a line break or control character.");
export const draftInput = z.object({
  leadId: z.string().min(1), campaignId: z.string().default(""),
  to: address, cc: z.array(address).max(5).default([]), bcc: z.array(address).max(5).default([]),
  replyTo: optionalAddress.default(""), subject: header, body: z.string().trim().min(1).max(60000),
  format: z.enum(["plain", "rich"]).default("plain"), signature: z.string().max(4000).default(""),
  portfolioIds: z.array(z.string()).max(20).default([]), contactName: z.string().max(150).default(""),
  variables: z.record(z.string().regex(/^[a-z][a-z0-9_]{0,39}$/), z.string().max(2000)).default({})
});
export type DraftInput = z.infer<typeof draftInput>;
export type Message = { from: string; to: string; cc: string[]; bcc: string[]; replyTo: string; subject: string; text: string; html: string };
export type LeadFields = {name: string; website: string; industry: string; city: string; country: string};
export type Project = {id: string; name: string; url: string; industry: string};
export const digest = (value: string) => createHash("sha256").update(value).digest("hex");
const escape = (value: string) => value.replace(/[&<>"']/g, char => ({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[char]!));
function webLink(value: string) {
  try {
    const url = new URL(value);
    return ["https:", "http:"].includes(url.protocol) && !url.username && !url.password ? url.href : "";
  } catch { return ""; }
}
export function personalize(template: string, variables: Record<string,string>) {
  const result = template.replace(/\{\{\s*([a-zA-Z0-9_]+)\s*\}\}/g, (_, key: string) => {
    if (!Object.hasOwn(variables,key) || !variables[key].trim()) throw Error("Missing personalization value: " + key);
    return variables[key];
  });
  if (result.includes("{{") || result.includes("}}")) throw Error("Correct the unresolved personalization variable.");
  return result;
}
function linkedText(value: string) {
  return value.split(/(https?:\/\/[^\s<>"']+)/g).map(part => {
    const href = webLink(part);
    return href ? '<a href="' + escape(href) + '">' + escape(part) + '</a>' : escape(part);
  }).join("").replace(/\n/g, "<br>");
}
function renderRich(source: string, vars: Record<string,string>) {
  const $ = load(source, {}, false);
  $("script,style,iframe,svg,math,object,template").remove();
  function render(node: AnyNode): string {
    if (node.type === "text") return linkedText(personalize($(node).text(),vars));
    if (!("children" in node)) return "";
    const inner = node.children.map(child => render(child as typeof node)).join("");
    const name = "name" in node ? String(node.name) : "";
    if (name === "br") return "<br>";
    if (["p","div","b","strong","i","em","u","ul","ol","li"].includes(name)) return "<" + name + ">" + inner + "</" + name + ">";
    return inner;
  }
  return render($.root()[0]);
}
export function renderMessage(input: DraftInput, lead: LeadFields, projects: Project[], settings: {companyName:string;postalAddress:string}, from: string): Message {
  if (!from) throw Error("Connect Gmail to preview this message.");
  if (!settings.companyName.trim() || !settings.postalAddress.trim()) throw Error("Set a company name and postal address before previewing.");
  const all = [input.to,...input.cc,...input.bcc];
  if (new Set(all).size !== all.length) throw Error("Each recipient may appear only once.");
  const links = input.portfolioIds.map(id => {
    const project = projects.find(p=>p.id===id);
    if (!project || !webLink(project.url)) throw Error("A selected project is unavailable. Update your selection.");
    return project.name + " — " + project.url;
  }).join("\n");
  const vars = {...input.variables,business_name:lead.name,contact_name:input.contactName,website:lead.website,industry:lead.industry,city:lead.city,country:lead.country,portfolio_links:links};
  const subject = header.parse(personalize(input.subject,vars));
  const footer = [links && !/\{\{\s*portfolio_links\s*\}\}/.test(input.body) ? links : "",personalize(input.signature,vars),settings.companyName,settings.postalAddress,"To opt out of further email, reply with “unsubscribe”."];
  let text: string, html: string;
  if (input.format === "rich") {
    html = renderRich(input.body,vars);
    const $ = load(html,{},false);
    $("br").replaceWith("\n");
    $("p,div,li").append("\n");
    text = $.root().text().trim();
  } else {
    text = personalize(input.body,vars);
    html = linkedText(text);
  }
  if (!text.trim()) throw Error("Write a message before previewing.");
  const extra = [...footer,"Unsubscribe: "+unsubscribeLink(input.to)].filter(Boolean).join("\n\n");
  return {from: address.parse(from),to:input.to,cc:input.cc,bcc:input.bcc,replyTo:input.replyTo,subject,text:text+"\n\n"+extra,html:html+"<br><br>"+linkedText(extra)};
}

export function matchesPortfolio(industry:string, project:Project) {
  return !!industry.trim() && industry.trim().toLowerCase() === project.industry.trim().toLowerCase();
}
export function eligibleCountry(country:string, allowed:string) {
  return !!country.trim() && allowed.split(",").some(value=> value.trim().toLowerCase() === country.trim().toLowerCase());
}
