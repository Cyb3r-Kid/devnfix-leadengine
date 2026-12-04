import { Resolver } from "node:dns/promises";
import { load } from "cheerio";
import { z } from "zod";
import { fetchPublicHtml, publicUrl } from "./public-web";
import { withLease } from "./coordination";

const roleMailbox = /^(hello|info|office|sales|contact|enquiries|inquiries|enquiry|inquiry|business|studio|reception|team|support)@/i;
const unique = (items:string[]) => [...new Set(items.filter(Boolean))].slice(0,50);
const clean = (text:string) => text.trim().replace(/\s+/g," ").slice(0,300);

export function inspectDocument(html:string, website:string) {
  const $ = load(html);
  $("script,style,noscript,template,[hidden]").remove();
  const textOf = (selector:string) => unique($(selector).map((_,el)=>clean($(el).text())).get());
  const anchors = $("a[href]").slice(0,1000).map((_,el)=>({
    text:clean($(el).text() || $(el).attr("aria-label") || ""),
    href:$(el).attr("href") ?? ""
  })).get();
  const emails:string[] = [];
  const portfolioLinks:string[] = [];
  const pageHost = new URL(website).hostname.replace(/^www\./,"").toLowerCase();
  function addEmail(value:string) {
    const email = value.trim().toLowerCase();
    if (roleMailbox.test(email) && email.split("@")[1] === pageHost && z.email().safeParse(email).success) emails.push(email);
  }
  for (const anchor of anchors) {
    if (/^mailto:/i.test(anchor.href)) {
      try { decodeURIComponent(anchor.href.slice(7).split("?")[0]).split(",").forEach(addEmail); } catch { /* malformed URL */ }
    }
    if (/portfolio|case stud|projects|our work/i.test(anchor.text)) {
      try { portfolioLinks.push(publicUrl(new URL(anchor.href, website).href).href); } catch { /* Skip non-web links. */ }
    }
  }
  const visibleText = $("body").find("*").addBack().contents().filter((_, node)=>node.type === "text").map((_,node)=>$(node).text()).get().join(" ");
  for (const address of visibleText.match(/[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/gi) ?? []) addEmail(address);
  return {
    title:clean($("title").first().text()), description:clean($('meta[name="description" i]').first().attr("content") ?? ""),
    mobileViewport: /width\s*=\s*device-width/i.test($('meta[name="viewport" i]').attr("content") ?? ""),
    headings:textOf("h1,h2,h3"), navigation:textOf("nav a,[role=navigation] a"),
    cta:unique(anchors.filter(a=>/contact|book|quote|appointment|schedule|enquir|get in touch/i.test(a.text)).map(a=>a.text)),
    portfolioLinks:unique(portfolioLinks), emails:unique(emails),
    imageCount:$("img").length, imagesWithoutAlt:$("img:not([alt])").length,
  };
}

// Feed Chromium only locally generated, escaped markup to inspect accessible link names.
// Active site content, external assets and CSS never run on the operator's machine.
async function inspectLinkNames(html:string) {
  const $ = load(html);
  const escape = (s:string) => s.replace(/[&<>"']/g, ch=>({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[ch] ?? ""));
  const links = $("a[href]").slice(0,200).map((_,el)=>{
    const a=$(el);
    return '<a href="#" aria-label="'+escape((a.attr("aria-label") ?? "").slice(0,256))+'">'+
      escape(clean(a.text() || a.find("img").first().attr("alt") || ""))+'</a>';
  }).get().join("\n");
  const { chromium } = await import("playwright");
  const browser = await chromium.launch({headless:true, timeout:8000, chromiumSandbox:true});
  try {
    const context = await browser.newContext({offline:true, javaScriptEnabled:false, serviceWorkers:"block"});
    const page = await context.newPage();
    await page.setContent(links,{timeout:3000});
    return await page.getByRole("link",{name:"",exact:true}).count();
  } finally { await browser.close(); }
}

async function lighthouse(url:string, key:string) {
  const endpoint = new URL("https://www.googleapis.com/pagespeedonline/v5/runPagespeed");
  endpoint.search = new URLSearchParams({url, key, strategy:"mobile", fields:"lighthouseResult(categories/performance/score,categories/accessibility/score,runtimeError)"}).toString();
  endpoint.searchParams.append("category","performance");
  endpoint.searchParams.append("category","accessibility");
  const res = await fetch(endpoint,{signal:AbortSignal.timeout(75000),redirect:"error"});
  if (!res.ok) throw new Error("Lighthouse service returned HTTP " + res.status);
  const result = (await res.json()).lighthouseResult;
  if (result?.runtimeError) throw new Error("Lighthouse could not audit this page.");
  const score = (n:unknown) => typeof n === "number" ? Math.round(n * 100) : null;
  return {performance:score(result?.categories?.performance?.score), accessibility:score(result?.categories?.accessibility?.score)};
}

export async function analyzeWebsite(raw:string) {
  return withLease("website-audit", async assertHeld => {
    const page = await fetchPublicHtml(raw);
    assertHeld();
    const findings = inspectDocument(page.html,page.url);
    const limitations:string[] = [];
    const observations = [findings.imageCount + " images in source HTML; " + findings.imagesWithoutAlt + " lack an alt attribute."];
    try {
      const unnamed = await inspectLinkNames(page.html);
      observations.push(unnamed+" unnamed links in the offline sample of up to 200 anchors.");
    } catch { limitations.push("Offline Chromium inspection unavailable. Install Chromium with npx playwright install chromium."); }
    let scores:{performance:number|null;accessibility:number|null}={performance:null,accessibility:null};
    if (process.env.PAGESPEED_API_KEY) {
      try { scores=await lighthouse(page.url, process.env.PAGESPEED_API_KEY); }
      catch { limitations.push("Google PageSpeed Insights did not return Lighthouse scores."); }
    } else limitations.push("Set PAGESPEED_API_KEY to measure mobile Lighthouse scores.");
    assertHeld();
    return {url:page.url,status:page.status,...findings,...scores,observations,limitations,auditedAt:new Date().toISOString()};
  }, 120_000, "Another website audit is running. Try again after it finishes.");
}

export async function verifyEmail(raw:string, key=process.env.HUNTER_API_KEY) {
  const email=raw.trim().toLowerCase();
  const result=(status:"Invalid"|"Unknown"|"Risky"|"Valid",method:string,detail:string)=>({email,status,method,detail,verifiedAt:new Date().toISOString()});
  if (!z.email().safeParse(email).success) return result("Invalid","Syntax","Invalid address format.");
  const domain=email.split("@")[1];
  const resolver=new Resolver({timeout:3000,tries:1});
  try {
    const mx = await resolver.resolveMx(domain);
    if (!mx.length || mx.every(entry=>!entry.exchange || entry.exchange===".")) return result("Invalid","DNS MX","Domain publishes no mail exchanger.");
  } catch(error) {
    const code=(error as NodeJS.ErrnoException).code;
    if (code==="ENOTFOUND") return result("Invalid","DNS","Domain does not resolve.");
    return result("Unknown","DNS MX",code==="ENODATA"?"No explicit MX record. Implicit delivery has not been verified.":"DNS verification was inconclusive.");
  }
  if (!key) return result("Unknown","Syntax and DNS MX","Domain accepts mail routing. Mailbox existence is unconfirmed.");
  try {
    const url=new URL("https://api.hunter.io/v2/email-verifier");
    url.search=new URLSearchParams({email,api_key:key}).toString();
    const res=await fetch(url,{signal:AbortSignal.timeout(12000),redirect:"error"});
    if (!res.ok) return result("Unknown","Hunter","Verification provider returned HTTP "+res.status+".");
    const value=(await res.json()).data?.status;
    if(value==="valid") return result("Valid","Hunter","Provider assessed the address as deliverable.");
    if(value==="invalid") return result("Invalid","Hunter","Provider assessed the address as undeliverable.");
    if(value==="accept_all" || value==="webmail" || value==="disposable") return result("Risky","Hunter","Provider reported "+value+".");
    return result("Unknown","Hunter","Provider could not determine deliverability.");
  } catch { return result("Unknown","Hunter","Verification provider unavailable."); }
}

