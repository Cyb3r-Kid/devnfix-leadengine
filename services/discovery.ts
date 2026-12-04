import { recommendNiches } from "./niches";
export { recommendNiches } from "./niches";
import { z } from "zod";
import { load } from "cheerio";
import { publicUrl } from "./public-web";

const DiscoveryQuery = z.object({
  industry:z.string().trim().min(1).max(100), country:z.string().trim().min(1).max(80),
  city:z.string().trim().max(100).optional(), businessName:z.string().trim().max(200).optional(),
  target:z.number().int().min(1).max(100).default(20)
});
export type DiscoveryInput = z.input<typeof DiscoveryQuery>;
export type BusinessCandidate = {
  name: string;
  website: string;
  source: string;
  sourceUrl: string;
  summary?: string;
  industry: string;
  country: string;
  city: string;
};
export interface DiscoveryProvider { search(input:DiscoveryInput):Promise<BusinessCandidate[]> }
const DIRECTORY_DOMAINS = [
  "google.com",
  "yelp.com",
  "houzz.com",
  "facebook.com",
  "instagram.com",
  "linkedin.com",
  "tripadvisor.com",
  "clutch.co",
  "yellowpages.com",
  "pinterest.com",
  "wikipedia.org",
  "youtube.com",
];
const directory = /(^|\.)(google|yelp|houzz|facebook|instagram|linkedin|tripadvisor|clutch|yellowpages|pinterest|wikipedia|youtube)\./i;
const cleanText = (value: string, maxLength: number) =>
  load(value, null, false).text().trim().replace(/\s+/g, " ").slice(0, maxLength);

export class TavilySearchProvider implements DiscoveryProvider {
  constructor(private readonly apiKey:string) {}
  async search(input:DiscoveryInput) {
    const query=DiscoveryQuery.parse(input);
    const terms=[query.businessName,query.industry,query.city,query.country,"official website"]
      .filter(Boolean)
      .join(" ")
      .replace(/\s+/g," ")
      .trim()
      .slice(0,1400);
    const businesses = new Map<string,BusinessCandidate>();
    const maxPasses=Math.min(5,Math.ceil(query.target/20));
    for(let pass=0;pass<maxPasses && businesses.size<query.target;pass++) {
      const batchSize=Math.min(20,query.target-businesses.size);
      const excludeDomains=[...DIRECTORY_DOMAINS,...businesses.keys()].slice(0,150);
      let res:Response;
      try {
        res=await fetch("https://api.tavily.com/search",{
          method:"POST",
          headers:{
            "Accept":"application/json",
            "Content-Type":"application/json",
            "Authorization":"Bearer "+this.apiKey,
          },
          body:JSON.stringify({
            query:terms,
            topic:"general",
            search_depth:"basic",
            max_results:batchSize,
            include_answer:false,
            include_raw_content:false,
            include_images:false,
            exclude_domains:excludeDomains,
          }),
          signal:AbortSignal.timeout(15000),
          redirect:"error",
        });
      } catch {
        throw new Error("Tavily Search could not be reached. Check the network and try again.");
      }
      if(!res.ok) {
        if(res.status===401 || res.status===403) {
          throw new Error("Tavily authentication failed. Check TAVILY_API_KEY and quota.");
        }
        if(res.status===429) {
          throw new Error("Tavily rate limit reached (HTTP 429). Try again shortly.");
        }
        if(res.status===432 || res.status===433) {
          throw new Error("Tavily plan or usage limit reached (HTTP "+res.status+"). Check your Tavily quota.");
        }
        throw new Error("Tavily Search returned HTTP "+res.status+". Check the query and quota.");
      }
      const payload=await res.json().catch(()=>null) as {results?:unknown}|null;
      if(!payload || !Array.isArray(payload.results)) {
        throw new Error("Tavily Search returned an invalid response.");
      }
      const results=payload.results;
      let addedThisPass=0;
      for (const item of results) {
        const parsed=z.object({
          url:z.string().max(4000),
          title:z.string().max(2000),
          content:z.string().max(5000).optional(),
        }).safeParse(item);
        if (!parsed.success) continue;
        try {
          const url=publicUrl(parsed.data.url);
          const domain=url.hostname.toLowerCase().replace(/^www\./,"");
          if(directory.test(domain) || businesses.has(domain)) continue;
          const name=cleanText(parsed.data.title,180);
          if(!name) continue;
          const summary=parsed.data.content ? cleanText(parsed.data.content,400) : "";
          businesses.set(domain,{
            name,
            website:url.origin,
            source:"Tavily Search",
            sourceUrl:url.href,
            ...(summary ? {summary} : {}),
            industry:query.industry,
            country:query.country,
            city:query.city ?? "",
          });
          addedThisPass++;
          if(businesses.size>=query.target) break;
        } catch { /* Ignore malformed or restricted result URLs. */ }
      }
      if (!results.length || addedThisPass===0 || results.length<batchSize) break;
    }
    return [...businesses.values()];
  }
}
export function discoverBusinesses(input:DiscoveryInput, key=process.env.TAVILY_API_KEY) {
  if(!key?.trim()) throw new Error("Configure a Tavily API key for discovery or import a CSV.");
  return new TavilySearchProvider(key.trim()).search(input);
}

export async function suggestNiche(industry:string,country:string,key=process.env.GEMINI_API_KEY) {
  const base=recommendNiches({industry,country})[0];
  const model=process.env.GEMINI_MODEL;
  if(!key || !model || !/^[a-zA-Z0-9.-]+$/.test(model)) return {...base,aiSuggestion:null};
  const res=await fetch("https://generativelanguage.googleapis.com/v1beta/models/"+model+":generateContent",{
    method:"POST", headers:{"Content-Type":"application/json","x-goog-api-key":key},signal:AbortSignal.timeout(12000),redirect:"error",
    body:JSON.stringify({systemInstruction:{parts:[{text:"Suggest one practical website review question for this business niche and country. Do not include market or financial claims. Use plain text."}]},
      contents:[{parts:[{text:JSON.stringify({industry:industry.slice(0,100),country:country.slice(0,100)})}]}],
      generationConfig:{maxOutputTokens:250}})
  }).catch(()=>null);
  if(!res?.ok) return {...base,aiSuggestion:null};
  const json=await res.json().catch(()=>null);
  const suggestion=json?.candidates?.[0]?.content?.parts?.find((part:{text?:unknown})=>typeof part.text==="string")?.text;
  return {...base,aiSuggestion:typeof suggestion==="string" ? suggestion.trim().slice(0,1200) : null};
}

