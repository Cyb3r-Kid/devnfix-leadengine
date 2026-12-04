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
  const input={industry:"Furniture",country:"United States",city:"Boston",target:3};
  it("requires provider credentials",()=>{expect(()=>discoverBusinesses(input,"")).toThrow(/CSV/);});
  it("deduplicates websites across pages and keeps the source",async()=>{
    const fetcher=vi.fn()
      .mockResolvedValueOnce(Response.json({web:{results:[{url:"https://studio.example/project",title:"Studio"},{url:"https://www.studio.example/",title:"Duplicate"}]},query:{more_results_available:true}}))
      .mockResolvedValueOnce(Response.json({web:{results:[{url:"https://workshop.example/work",title:"<b>Workshop</b>"}]}}));
    vi.stubGlobal("fetch",fetcher);
    const candidates=await discoverBusinesses(input,"test-only");
    expect(candidates).toHaveLength(2);
    expect(candidates[1]).toMatchObject({name:"Workshop",sourceUrl:"https://workshop.example/work",source:"Brave Search"});
    expect(fetcher.mock.calls[1][0].searchParams.get("offset")).toBe("1");
  });
  it("reports provider failures",async()=>{
    vi.stubGlobal("fetch",vi.fn().mockResolvedValue(new Response(null,{status:429})));
    await expect(discoverBusinesses(input,"test-only")).rejects.toThrow(/429/);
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

