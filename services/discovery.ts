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
export type BusinessCandidate = {name:string;website:string;source:string;sourceUrl:string;industry:string;country:string;city:string};
export interface DiscoveryProvider { search(input:DiscoveryInput):Promise<BusinessCandidate[]> }
const directory = /(^|\.)(google|yelp|houzz|facebook|instagram|linkedin|tripadvisor|clutch|yellowpages|pinterest|wikipedia|youtube)\./i;

export class BraveSearchProvider implements DiscoveryProvider {
  constructor(private readonly apiKey:string) {}
  async search(input:DiscoveryInput) {
    const query=DiscoveryQuery.parse(input);
    const terms=[query.businessName,query.industry,query.city,query.country,"official website"].filter(Boolean).join(" ");
    const businesses = new Map<string,BusinessCandidate>();
    const pageSize=Math.min(20,query.target);
    for(let page=0;page<10 && businesses.size<query.target;page++) {
      const endpoint=new URL("https://api.search.brave.com/res/v1/web/search");
      endpoint.search=new URLSearchParams({q:terms,count:String(pageSize),offset:String(page),safesearch:"moderate",text_decorations:"false"}).toString();
      const res=await fetch(endpoint,{headers:{"Accept":"application/json","X-Subscription-Token":this.apiKey},signal:AbortSignal.timeout(9000),redirect:"error"});
      if(!res.ok) throw new Error("Brave Search returned HTTP "+res.status+". Check the subscription and quota.");
      const payload=await res.json();
      const results:unknown[]=payload.web?.results ?? [];
      for (const item of results) {
        const parsed=z.object({url:z.string().max(4000),title:z.string().max(2000)}).safeParse(item);
        if (!parsed.success) continue;
        try {
          const url=publicUrl(parsed.data.url);
          const domain=url.hostname.toLowerCase().replace(/^www\./,"");
          if(directory.test(domain) || businesses.has(domain)) continue;
          const name=load(parsed.data.title,null,false).text().trim().slice(0,180);
          if(!name) continue;
          businesses.set(domain,{name,website:url.origin,source:"Brave Search",sourceUrl:url.href,industry:query.industry,country:query.country,city:query.city ?? ""});
          if(businesses.size>=query.target) break;
        } catch { /* Ignore malformed result URLs. */ }
      }
      if (!payload.query?.more_results_available || !results.length) break;
    }
    return [...businesses.values()];
  }
}
export function discoverBusinesses(input:DiscoveryInput, key=process.env.BRAVE_SEARCH_API_KEY) {
  if(!key) throw new Error("Configure a Brave Search API key for discovery or import a CSV.");
  return new BraveSearchProvider(key).search(input);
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

