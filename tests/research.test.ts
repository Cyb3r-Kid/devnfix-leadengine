import { afterEach, describe, expect, it, vi } from "vitest";
import { publicAddress, publicUrl } from "../services/public-web";
import { inspectDocument, verifyEmail } from "../services/research";
import {
  buildMarketQueries,
  classifyQualification,
  classifyUrlKind,
  discoverBusinesses,
  extractBusinessName,
  extractPublicBusinessEmails,
  rankDiscoveryCandidates,
  recommendNiches,
  suggestNiche,
} from "../services/discovery";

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
describe("international no-website discovery",()=>{
  const input={industry:"Furniture",country:"United States",city:"Boston",businessName:"Beacon Mill",target:5};

  it("requires provider credentials",()=>{
    expect(()=>discoverBusinesses(input,"")).toThrow(/Tavily.*CSV/);
  });

  it("parses multi-country and multi-city international markets cleanly",()=>{
    expect(buildMarketQueries("Canada, United Kingdom","Toronto, Manchester")).toEqual([
      {country:"Canada",city:"Toronto"},
      {country:"United Kingdom",city:"Manchester"},
    ]);
    expect(buildMarketQueries("Germany, France","")).toEqual([
      {country:"Germany",city:""},
      {country:"France",city:""},
    ]);
  });

  it("distinguishes official websites from directories, social profiles, marketplaces, and blocked URLs",()=>{
    expect(classifyUrlKind(new URL("https://nordicwood.example/contact"))).toBe("independent");
    expect(classifyUrlKind(new URL("https://www.yelp.com/biz/nordic-wood"))).toBe("directory");
    expect(classifyUrlKind(new URL("https://www.facebook.com/nordicwood"))).toBe("social");
    expect(classifyUrlKind(new URL("https://nordicwood.etsy.com"))).toBe("marketplace");
    expect(classifyUrlKind(new URL("https://maps.google.com/?q=nordic+wood"))).toBe("blocked");
    expect(extractBusinessName("Beacon Mill Furniture - Yelp")).toBe("Beacon Mill Furniture");
  });

  it("extracts public business role emails with evidence and blocks personal or platform false positives",()=>{
    const emails=extractPublicBusinessEmails({
      sourceUrl:"https://www.hotfrog.example/company/beacon-mill",
      businessName:"Beacon Mill",
      html:`<body>
        <p>Support platform: support@hotfrog.example and abuse@hotfrog.example</p>
        <p>Personal owner contact: john.doe@gmail.com and sarah.smith@beaconmill.org</p>
        <p>No reply alerts: noreply@beaconmill.org</p>
        <p>Beacon Mill workshop enquiries: <a href="mailto:hello@beaconmill.org">hello@beaconmill.org</a></p>
      </body>`,
    });
    expect(emails).toHaveLength(1);
    expect(emails[0]).toMatchObject({
      email:"hello@beaconmill.org",
      sourceUrl:"https://www.hotfrog.example/company/beacon-mill",
    });
    expect(emails[0].evidence).toContain("hello@beaconmill.org");

    const listPage=extractPublicBusinessEmails({
      sourceUrl:"https://www.yellowpages.example/dir",
      businessName:"Target Roofing",
      html:`<body>
        <div>Other Plumbing Ltd — info@otherplumbing.example — phone 111</div>
        <div>${" ".repeat(40)}</div>
        <div>Target Roofing — quotes@targetroofing.example — phone 222</div>
      </body>`,
    });
    expect(listPage.map(item=>item.email)).toEqual(["quotes@targetroofing.example"]);
  });

  it("classifies websites, handles no-website vs uncertain vs false positives, and ranks qualified prospects first",async()=>{
    const fetchHtml=vi.fn(async(url:string)=>{
      if(url==="https://www.yelp.com/biz/oak-bakery-manchester"){
        return {
          url,
          html:`<html><body><h1>Oak Bakery</h1><p>Order desk: <a href="mailto:orders@oakbakery.co.uk">orders@oakbakery.co.uk</a></p></body></html>`,
        };
      }
      if(url==="https://orders-site.example" || url==="https://oakbakery.co.uk"){
        throw new Error("No site");
      }
      throw new Error("Robots restricted");
    });
    const checkEmail=vi.fn(async(email:string)=>{
      if(email==="orders@oakbakery.co.uk") return {status:"Unknown",detail:"Domain accepts mail routing. Mailbox existence is unconfirmed."};
      if(email==="hello@bad-domain.example") return {status:"Invalid",detail:"Domain does not resolve."};
      return {status:"Unknown",detail:"DNS verification was inconclusive."};
    });

    const fetcher=vi.fn(async(_url:string,init?:RequestInit)=>{
      const body=JSON.parse(String(init?.body)) as {query:string};
      // Stage 1 searches across 2 markets (Toronto, Manchester)
      if(body.query.includes("Toronto") && body.query.includes("business directory")){
        return Response.json({
          results:[
            {url:"https://www.yelp.com/search?find_desc=Bakery",title:"Top 10 Bakeries in Toronto | Yelp",content:"Top 10 listicle"},
            {url:"https://atelierbread.example/about",title:"Atelier Bread Toronto",content:"Artisan sourdough in Toronto."},
            {url:"https://www.yellowpages.ca/bus/maple-crumb",title:"Maple Crumb Bakery - Yellow Pages",content:"Maple Crumb Bakery Toronto"},
            {url:"https://www.hotfrog.ca/company/ambiguous-bakes",title:"Ambiguous Bakes - Hotfrog",content:"Ambiguous Bakes Toronto email info@ambiguousbakes.ca"},
          ],
        });
      }
      if(body.query.includes("Manchester") && body.query.includes("business directory")){
        return Response.json({
          results:[
            {url:"https://www.yelp.com/biz/oak-bakery-manchester",title:"Oak Bakery - Yelp",content:"Oak Bakery Manchester artisan bread"},
            {url:"https://www.yell.com/biz/oak-bakery-manchester",title:"Oak Bakery - Yell",content:"Duplicate directory listing for Oak Bakery"},
          ],
        });
      }
      // Stage 2 verification queries
      if(body.query.includes("Oak Bakery")){
        return Response.json({
          results:[
            {url:"https://www.facebook.com/oakbakerymanchester",title:"Oak Bakery | Facebook",content:"Local Manchester bakery"},
          ],
        });
      }
      if(body.query.includes("Maple Crumb Bakery")){
        return Response.json({
          results:[
            {url:"https://www.chamberofcommerce.com/maple-crumb",title:"Maple Crumb Bakery",content:"No public email listed"},
          ],
        });
      }
      if(body.query.includes("Ambiguous Bakes")){
        return Response.json({
          results:[
            {url:"https://ambiguousnews.org/feature",title:"Ambiguous story",content:"Ambiguous Bakes mentioned in local article"},
          ],
        });
      }
      return Response.json({results:[]});
    });
    vi.stubGlobal("fetch",fetcher);

    const candidates=await discoverBusinesses(
      {industry:"Bakery",country:"Canada, United Kingdom",city:"Toronto, Manchester",target:10},
      "tvly-secret-test-key",
      {fetchHtml,checkEmail}
    );

    expect(candidates.some(c=>c.name.includes("Top 10"))).toBe(false);
    // Qualified No-website + Discovered Email candidate ranked #1 and merged Yelp + Yell sources.
    expect(candidates[0]).toMatchObject({
      name:"Oak Bakery",
      country:"United Kingdom",
      city:"Manchester",
      website:"",
      websiteStatus:"No website found",
      publicEmail:"orders@oakbakery.co.uk",
      emailVerificationStatus:"Discovered",
      qualificationStatus:"Qualified",
      confidence:"High",
    });
    expect(candidates[0].sourceUrls).toContain("https://www.yelp.com/biz/oak-bakery-manchester");
    expect(candidates[0].sourceUrls).toContain("https://www.yell.com/biz/oak-bakery-manchester");

    // No website + no email -> Needs contact (ranked 2nd)
    const needsContact=candidates.find(c=>c.name==="Maple Crumb Bakery");
    expect(needsContact).toMatchObject({
      websiteStatus:"No website found",
      publicEmail:"",
      emailVerificationStatus:"None",
      qualificationStatus:"Needs contact",
    });

    // Ambiguous independent result -> Uncertain, never Qualified even with email
    const uncertain=candidates.find(c=>c.name==="Ambiguous Bakes");
    expect(uncertain).toMatchObject({
      websiteStatus:"Uncertain",
      publicEmail:"info@ambiguousbakes.ca",
      emailVerificationStatus:"Unverified",
      qualificationStatus:"Review needed",
    });

    // Direct independent site -> Website found -> Not qualified
    const withSite=candidates.find(c=>c.name==="Atelier Bread Toronto");
    expect(withSite).toMatchObject({
      website:"https://atelierbread.example",
      websiteStatus:"Website found",
      qualificationStatus:"Not qualified",
    });

    expect(candidates.map(c=>c.qualificationStatus)).toEqual([
      "Qualified",
      "Needs contact",
      "Review needed",
      "Not qualified",
    ]);
  });

  it("reclassifies custom-domain email hosting an active site as Website found and checks qualification guards",async()=>{
    const fetchHtml=vi.fn(async(url:string)=>{
      if(url==="https://nordicroast.example"){
        return {url:"https://nordicroast.example/",html:"<html><title>Nordic Roast Coffee</title><body>Official cafe</body></html>"};
      }
      throw new Error("Blocked");
    });
    const fetcher=vi.fn()
      .mockResolvedValueOnce(Response.json({
        results:[{url:"https://www.yelp.com/biz/nordic-roast",title:"Nordic Roast - Yelp",content:"Email: hello@nordicroast.example"}],
      }))
      .mockResolvedValueOnce(Response.json({
        results:[{url:"https://www.facebook.com/nordicroast",title:"Nordic Roast",content:"Facebook page"}],
      }));
    vi.stubGlobal("fetch",fetcher);

    const candidates=await discoverBusinesses(
      {industry:"Cafe",country:"Norway",city:"Oslo",target:5},
      "tvly-secret-test-key",
      {fetchHtml,checkEmail:async()=>({status:"Valid",detail:"Deliverable"})}
    );
    expect(candidates[0]).toMatchObject({
      website:"https://nordicroast.example",
      websiteStatus:"Website found",
      emailVerificationStatus:"Verified",
      qualificationStatus:"Not qualified",
    });

    expect(classifyQualification({
      websiteStatus:"No website found",
      publicEmail:"invalid@dead.example",
      emailSourceUrl:"https://dir.example/a",
      emailEvidence:"Found invalid@dead.example",
      emailVerificationStatus:"Invalid",
      sourceCount:2,
    }).qualificationStatus).toBe("Needs contact");
    expect(classifyQualification({
      websiteStatus:"Uncertain",
      publicEmail:"info@ambiguous.example",
      emailSourceUrl:"https://dir.example/a",
      emailEvidence:"Found info@ambiguous.example",
      emailVerificationStatus:"Verified",
      sourceCount:2,
    }).qualificationStatus).toBe("Review needed");

    const sorted=rankDiscoveryCandidates([
      {...candidates[0],qualificationStatus:"Not qualified"},
      {...candidates[0],name:"Beta",websiteStatus:"No website found",qualificationStatus:"Qualified",confidence:"Medium",emailVerificationStatus:"Discovered"},
      {...candidates[0],name:"Alpha",websiteStatus:"Uncertain",qualificationStatus:"Review needed",confidence:"Low"},
    ]);
    expect(sorted.map(c=>c.qualificationStatus)).toEqual(["Qualified","Review needed","Not qualified"]);
  });

  it("marks candidates Uncertain when verification fails or returns empty rather than claiming no website",async()=>{
    const fetcher=vi.fn()
      .mockResolvedValueOnce(Response.json({
        results:[{url:"https://www.yelp.com/biz/beacon-wood",title:"Beacon Wood - Yelp",content:"Local joinery"}],
      }))
      .mockResolvedValueOnce(Response.json({results:[]}));
    vi.stubGlobal("fetch",fetcher);

    const candidates=await discoverBusinesses(input,"tvly-secret-test-key",{fetchHtml:async()=>{throw new Error("Blocked")}});
    expect(candidates[0]).toMatchObject({
      websiteStatus:"Uncertain",
      qualificationStatus:"Review needed",
    });
  });

  it("batches above 20 candidates using exclude_domains without exceeding Tavily max_results",async()=>{
    const batch1=Array.from({length:20},(_,i)=>({url:`https://firm${i+1}.example/`,title:`Firm ${i+1}`,content:`Details ${i+1}`}));
    const batch2=[{url:"https://firm21.example/",title:"Firm 21",content:"Details 21"}];
    const fetcher=vi.fn()
      .mockResolvedValueOnce(Response.json({results:batch1}))
      .mockResolvedValueOnce(Response.json({results:batch2}));
    vi.stubGlobal("fetch",fetcher);
    const candidates=await discoverBusinesses({industry:"Architecture",country:"Canada",target:25},"tvly-secret-test-key",{fetchHtml:async()=>{throw new Error("skip")}});
    expect(fetcher).toHaveBeenCalledTimes(2);
    const body1=JSON.parse(String((fetcher.mock.calls[0][1] as RequestInit).body)) as {max_results:number;query:string};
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

