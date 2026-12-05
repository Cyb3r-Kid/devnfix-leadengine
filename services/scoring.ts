export function scoreLead(lead:{country:string;industry:string;websiteStatus:string},contacts:{status:string;sourceUrl:string}[]){
 const siteScore = ["No verified website","No website found"].includes(lead.websiteStatus) ? 40 : ["Official website","Website found"].includes(lead.websiteStatus) ? 10 : 0;
 return Math.min(100,siteScore+(lead.country.trim()?10:0)+(lead.industry.trim()?10:0)+(contacts.some(c=>!!c.sourceUrl.trim())?20:0)+(contacts.some(c=>c.status==="Valid")?20:0));
}
