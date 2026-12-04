import { afterEach, describe, expect, it, vi } from "vitest";
import { publicAddress, publicUrl } from "../services/public-web";
import { inspectDocument, verifyEmail } from "../services/research";
import { discoverBusinesses, recommendNiches, suggestNiche } from "../services/discovery";

afterEach(()=>{vi.unstubAllGlobals();vi.unstubAllEnvs();});
describe("public website validation",()=>{
  it.each(["127.0.0.1","169.254.169.254","10.1.1.1","192.168.1.1","224.0.0.1","::","::1","::ffff:127.0.0.1","fd00::1","fe80::1","2001:db8::1","3fff::1"])("restricts %s",ip=>{
    expect(publicAddress(ip)).toBe(false);
  });
  it.each(["https://localhost/","http://127.1","ftp://example.com","https://name:password@site.example","http://site.example:9999","http://[::1]/"])("rejects %s",url=>{
    expect(()=>publicUrl(url)).toThrow();
  });
  it("accepts public addresses and strips fragments",()=>{
    expect(publicAddress("1.1.1.1")).toBe(true);
    expect(publicAddress("2606:4700:4700::1111")).toBe(true);
    expect(publicUrl("https://example.org/work#intro").href).toBe("https://example.org/work");
  });
});
describe("measured website findings",()=>{
  it("captures public same-domain role mailboxes and visible evidence",()=>{
    const data=inspectDocument(`<title>Practice</title><meta name="viewport" content="width=device-width">
      <body><h1>Projects</h1><nav><a href="/work">Our work</a></nav><a href="/quote">Get a quote</a>
      <a href="mailto:HELLO@example.org?subject=Website">Email us</a><img><img alt="">
      <span>office@example.org</span><span>director@example.org</span><span>info@other.org</span>
      <script>const a="contact@example.org"</script></body>`,"https://example.org/");
    expect(data.emails.sort()).toEqual(["hello@example.org","office@example.org"]);
    expect(data.portfolioLinks).toEqual(["https://example.org/work"]);
    expect(data.cta).toContain("Get a quote");
    expect(data.imagesWithoutAlt).toBe(1);
    expect(data.mobileViewport).toBe(true);
  });
  it("checks syntax before using DNS",async()=>{
    expect(await verifyEmail("not-a-mailbox")).toMatchObject({status:"Invalid",method:"Syntax"});
  });
});
describe("search provider",()=>{
  const input={industry:"Furniture",country:"United States",city:"Boston",businessName:"Beacon Mill",target:3};
  it("requires provider credentials",()=>{expect(()=>discoverBusinesses(input,"")).toThrow(/Tavily.*CSV/);});
  it("calls Tavily POST /search with Bearer auth, filters directories/SSRF URLs, and returns clean details",async()=>{
    const fetcher=vi.fn().mockResolvedValueOnce(
      Response.json({
        results:[
          {url:"https://www.yelp.com/biz/beacon",title:"Yelp Listing",content:"Directory snippet"},
          {url:"http://127.0.0.1/admin",title:"Internal",content:"Restricted"},
          {url:"https://studio.example/project",title:"Beacon <b>Mill</b> Studio",content:"Custom woodworking and <i>furniture</i> studio."},
          {url:"https://www.studio.example/about",title:"Duplicate Studio",content:"Duplicate domain"},
          {url:"https://workshop.example/work",title:"Workshop Boston",content:"Showroom and custom tables"},
        ],
      })
    );
    vi.stubGlobal("fetch",fetcher);
    const candidates=await discoverBusinesses(input,"tvly-secret-test-key");
    expect(fetcher).toHaveBeenCalledTimes(1);
    const [reqUrl,reqInit]=fetcher.mock.calls[0] as [string,RequestInit];
    expect(reqUrl).toBe("https://api.tavily.com/search");
    expect(reqInit.method).toBe("POST");
    expect((reqInit.headers as Record<string,string>).Authorization).toBe("Bearer tvly-secret-test-key");
    const sentBody=JSON.parse(String(reqInit.body)) as {query:string;max_results:number;exclude_domains:string[];topic:string;search_depth:string};
    expect(sentBody.topic).toBe("general");
    expect(sentBody.search_depth).toBe("basic");
    expect(sentBody.max_results).toBe(3);
    expect(sentBody.query).toContain("Beacon Mill");
    expect(sentBody.query).toContain("Furniture");
    expect(sentBody.query).toContain("Boston");
    expect(sentBody.query).toContain("United States");
    expect(sentBody.exclude_domains).toContain("yelp.com");
    expect(candidates).toHaveLength(2);
    expect(candidates[0]).toMatchObject({
      name:"Beacon Mill Studio",
      website:"https://studio.example",
      sourceUrl:"https://studio.example/project",
      source:"Tavily Search",
      summary:"Custom woodworking and furniture studio.",
      industry:"Furniture",
      country:"United States",
      city:"Boston",
    });
    expect(candidates[1]).toMatchObject({
      name:"Workshop Boston",
      sourceUrl:"https://workshop.example/work",
      source:"Tavily Search",
    });
    expect(candidates[0]).not.toHaveProperty("email");
  });
  it("batches above 20 candidates using exclude_domains without exceeding Tavily max_results",async()=>{
    const batch1=Array.from({length:20},(_,i)=>({url:`https://firm${i+1}.example/`,title:`Firm ${i+1}`,content:`Details ${i+1}`}));
    const batch2=[{url:"https://firm21.example/",title:"Firm 21",content:"Details 21"}];
    const fetcher=vi.fn()
      .mockResolvedValueOnce(Response.json({results:batch1}))
      .mockResolvedValueOnce(Response.json({results:batch2}));
    vi.stubGlobal("fetch",fetcher);
    const candidates=await discoverBusinesses({industry:"Architecture",country:"Canada",target:25},"tvly-secret-test-key");
    expect(fetcher).toHaveBeenCalledTimes(2);
    const body1=JSON.parse(String((fetcher.mock.calls[0][1] as RequestInit).body)) as {max_results:number};
    const body2=JSON.parse(String((fetcher.mock.calls[1][1] as RequestInit).body)) as {max_results:number;exclude_domains:string[]};
    expect(body1.max_results).toBe(20);
    expect(body2.max_results).toBe(5);
    expect(body2.exclude_domains).toContain("firm1.example");
    expect(candidates).toHaveLength(21);
  });
  it("reports provider failures cleanly without leaking API keys",async()=>{
    vi.stubGlobal("fetch",vi.fn().mockResolvedValue(new Response(null,{status:401})));
    await expect(discoverBusinesses(input,"tvly-secret-test-key")).rejects.toThrow(/authentication failed/);
    vi.stubGlobal("fetch",vi.fn().mockResolvedValue(new Response(null,{status:429})));
    await expect(discoverBusinesses(input,"tvly-secret-test-key")).rejects.toThrow(/429/);
    vi.stubGlobal("fetch",vi.fn().mockResolvedValue(new Response(null,{status:432})));
    await expect(discoverBusinesses(input,"tvly-secret-test-key")).rejects.toThrow(/432/);
    vi.stubGlobal("fetch",vi.fn().mockRejectedValue(new Error("socket hang up tvly-secret-test-key")));
    await expect(discoverBusinesses(input,"tvly-secret-test-key")).rejects.not.toThrow(/tvly-secret-test-key/);
  });
});
describe("niche research",()=>{
  it("matches portfolio industry and preserves custom niches",()=>{
    const item={name:"Furniture Showcase",industry:"Furniture",url:"https://example.org/"};
    expect(recommendNiches({industry:"Furniture",country:"Canada",portfolio:[item]})[0]).toMatchObject({portfolio:[item],countries:["Canada"],competition:"Unmeasured"});
    expect(recommendNiches({industry:"Ceramics"})[0].industry).toBe("Ceramics");
  });
  it("retains the rule-based fallback when Gemini is unavailable",async()=>{
    expect(await suggestNiche("Architecture","Canada","")).toMatchObject({industry:"Architecture firms",method:"Rule-based",aiSuggestion:null});
  });
});

