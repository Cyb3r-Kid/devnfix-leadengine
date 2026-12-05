import {test,expect} from "@playwright/test";
test("owner completes the prospect-to-campaign workflow and all pages load",async({page})=>{
 const errors:string[]=[];page.on("pageerror",e=>errors.push(e.message));
 await page.goto("/");
 await page.getByLabel("Your name").fill("Test Owner");
 await page.getByLabel("Email",{exact:true}).fill("owner@example.org");
 await page.getByLabel("Password",{exact:true}).fill("browser-test-password");
 await page.getByRole("button",{name:"Create owner account"}).click();
 await expect(page.getByRole("heading",{name:"Your growth, at a glance"})).toBeVisible();
 await page.getByRole("link",{name:"Settings",exact:true}).click();
 await expect(page.getByRole("heading",{name:"Business and sending preferences"})).toBeVisible();
 await expect(page.getByRole("heading",{name:"Workspace configuration",exact:true})).toBeVisible();
 await expect(page.getByText("Authentication: signed in as Owner. Your account and saved records are real.",{exact:true})).toBeVisible();
 await expect(page.getByText("Workspace mode: demo. Email delivery: simulated.",{exact:true})).toBeVisible();
 await page.getByLabel("Postal address",{exact:true}).fill("Test address, Toronto");
 await page.getByLabel("Permitted countries (comma-separated)").fill("Canada");
 await page.getByRole("button",{name:"Save",exact:true}).first().click();
 await expect(page.getByText("Saved successfully.").first()).toBeVisible();
 await page.getByRole("link",{name:"Prospects",exact:true}).click();
 const card=page.locator("section.card").filter({has:page.getByRole("heading",{name:"Add a prospect",exact:true})});
 await card.getByLabel("Business name",{exact:true}).fill("Browser Studio");
 await card.getByLabel("country",{exact:true}).fill("Canada");
 await card.getByLabel("city",{exact:true}).fill("Toronto");
 await card.getByLabel("email",{exact:true}).fill("info@browser.example");
 await card.getByLabel("Contact source URL").fill("https://browser.example/contact");
 await card.getByRole("button",{name:"Save",exact:true}).click();
 await expect(page.getByRole("cell",{name:"Browser Studio",exact:true})).toBeVisible();
 await page.getByRole("button",{name:"Manage",exact:true}).click();
 const manage=page.locator("section.card").filter({has:page.getByRole("heading",{name:"Manage Browser Studio",exact:true})});
 const eligibility=manage.locator("form").filter({has:page.getByRole("button",{name:"Record eligibility",exact:true})});
 await eligibility.getByLabel("email",{exact:true}).fill("info@browser.example");
 await eligibility.getByLabel("Applicable eligibility basis").fill("Demo owner-reviewed basis");
 await eligibility.getByLabel("Evidence and review notes").fill("Demo fixture; no real outreach");
 await eligibility.getByRole("button",{name:"Record eligibility",exact:true}).click();
 await expect(eligibility.getByRole("status")).toBeVisible();
 await page.getByRole("link",{name:"Campaigns",exact:true}).click();
 const create=page.locator("section.card").filter({has:page.getByRole("heading",{name:"Create a campaign",exact:true})});
 await create.getByLabel("name",{exact:true}).fill("Browser campaign");
 await create.getByRole("button",{name:"Save",exact:true}).click();
 const campaign=page.locator("section.card").filter({has:page.getByRole("heading",{name:"Browser campaign",exact:true})});
 await campaign.getByRole("combobox",{name:"Prospect",exact:true}).selectOption({label:"Browser Studio"});
 await campaign.getByRole("button",{name:"Add prospect",exact:true}).click();
 await expect(campaign.getByText(/1 prospects/)).toBeVisible();
 await campaign.getByRole("button",{name:"Generate email previews",exact:true}).click();
 await expect(page.getByRole("status").first()).toBeVisible();
 await campaign.getByRole("button",{name:"Approve campaign and queue",exact:true}).click();
 await expect(campaign.locator("p").first()).toContainText("· Approved");
 await page.getByRole("link",{name:"Sending queue",exact:true}).click();
 await page.getByRole("button",{name:"Process eligible queue",exact:true}).click();
 await expect(page.getByText(/Browser campaign · Simulated/)).toBeVisible();
 const workspace=await (await page.request.get("/api/workspace")).json();
 const leadId=workspace.leads[0].id;
 async function api(payload:Record<string,unknown>,endpoint="manage"){
  const response=await page.request.post("/api/"+endpoint,{data:payload,headers:{origin:"http://localhost:3100"}});
  expect(response.ok(),await response.text()).toBe(true);return response.json();
 }
 await api({action:"followup",id:leadId,dueAt:new Date(Date.now()+86400000).toISOString(),note:"Review reply"},"workspace");
 await api({action:"meeting",leadId,title:"Website discovery",startsAt:new Date(Date.now()+86400000).toISOString(),duration:30});
 await api({action:"deal",leadId,title:"Website build",value:1200,currency:"USD",stage:"Won"});
 await api({action:"demoReply",id:leadId,body:"We need an ecommerce website. Our budget is USD 1200. Please schedule a call Friday."});
 const updated=await (await page.request.get("/api/workspace")).json();
 const intelligence=await api({action:"analyze",id:updated.conversations[0].id});
 expect(intelligence.result.category).toBe("Meeting request");
 expect(intelligence.result.budget).toContain("USD 1200");
 await api({action:"followupDone",id:updated.leads[0].reminders[0].id,completed:true});
 const link=updated.sent[0] ? (await (await page.request.get("/api/inbox")).json()).outgoing[0].body.match(/Unsubscribe: (https?:\/\/\S+)/)?.[1] : undefined;
 expect(link).toBeTruthy();
 const optOut=await page.request.post("/api/unsubscribe",{form:{token:new URL(link!).searchParams.get("token")!}});
 expect(optOut.ok()).toBe(true);
 const suppressed=await (await page.request.get("/api/workspace")).json();
 expect(suppressed.suppressions).toHaveLength(1);
 const paginated=await (await page.request.get("/api/leads?limit=1&search=Browser")).json();
 expect(paginated.total).toBe(1);expect(paginated.records).toHaveLength(1);
 for(const [link,heading] of [["Discovery","Discover businesses"],["Email Studio","Compose email"],["Inbox","Conversations"],["Follow-ups","Schedule follow-up"],["Meetings","Schedule meeting"],["Sales pipeline","Add a deal"],["Analytics","Revenue by currency"]]){
  await page.getByRole("link",{name:link,exact:true}).click();
  await expect(page.getByRole("heading",{name:heading,exact:true})).toBeVisible();
 }
 await page.getByRole("link",{name:"Follow-ups",exact:true}).click();
 const followupForm=page.locator("section.card").filter({has:page.getByRole("heading",{name:"Schedule follow-up",exact:true})});
 await followupForm.getByRole("combobox",{name:"Prospect",exact:true}).selectOption({label:"Browser Studio"});
 await followupForm.getByLabel("Due date (local time)").fill("2027-01-15T09:30");
 await followupForm.getByLabel("note",{exact:true}).fill("Timezone verification");
 await followupForm.getByRole("button",{name:"Save",exact:true}).click();
 await expect(followupForm.getByRole("status")).toBeVisible();
 const localIso=await page.evaluate(()=>new Date("2027-01-15T09:30").toISOString());
 const withFollowup=await (await page.request.get("/api/workspace")).json();
 expect(withFollowup.leads[0].reminders.find((f:{note:string})=>f.note==="Timezone verification").dueAt).toBe(localIso);
 await page.getByRole("link",{name:"Discovery",exact:true}).click();
 await expect(page.getByLabel("Country or countries (comma-separated)")).toBeVisible();
 await expect(page.getByText(/Configure TAVILY_API_KEY for online discovery/)).toBeVisible();
 await api({
  action:"saveCandidate",
  candidate:{
   name:"Bergen Woodcraft",
   industry:"Joinery",
   country:"Norway",
   city:"Bergen",
   website:"",
   websiteStatus:"No website found",
   websiteEvidence:"Verified public directories; no official website found.",
   publicEmail:"hello@bergenwood.example",
   emailVerificationStatus:"Discovered",
   emailSourceUrl:"https://directory.example/bergen-woodcraft",
   emailEvidence:"Public contact hello@bergenwood.example listed on directory.",
   sourceUrl:"https://directory.example/bergen-woodcraft",
   sourceUrls:["https://directory.example/bergen-woodcraft"],
  },
 },"research");
 await page.getByRole("link",{name:"Prospects",exact:true}).click();
 await page.getByLabel("Filter website").selectOption("No website found");
 await expect(page.getByRole("cell",{name:/Bergen Woodcraft/})).toBeVisible();
 await expect(page.getByRole("cell",{name:/hello@bergenwood\.example/})).toBeVisible();
 await page.getByRole("link",{name:"Analytics",exact:true}).click();
 await expect(page.getByRole("heading",{name:"Revenue by currency",exact:true})).toBeVisible();
 await page.screenshot({path:"test-results/desktop-analytics.png",fullPage:true});
 await page.setViewportSize({width:390,height:844});
 await page.reload();
 await expect(page.getByRole("button",{name:"Toggle navigation"})).toBeVisible();
 await expect(page.getByRole("heading",{name:"Revenue by currency",exact:true})).toBeVisible();
 expect(await page.evaluate(()=>document.documentElement.scrollWidth<=window.innerWidth)).toBe(true);
 await page.screenshot({path:"test-results/mobile-analytics.png",fullPage:true});
 expect(errors).toEqual([]);
});
test("unauthenticated API requests are rejected",async({request})=>{
 expect((await request.get("/api/workspace")).status()).toBe(401);
 expect((await request.get("/api/leads")).status()).toBe(401);
 expect((await request.get("/api/outreach")).status()).toBe(401);
 expect((await request.post("/api/worker")).status()).toBe(401);
 expect((await request.post("/api/manage",{data:{action:"stop",enabled:false},headers:{origin:"https://evil.example"}})).status()).toBe(403);
});
