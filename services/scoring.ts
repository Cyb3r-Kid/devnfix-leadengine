export function scoreLead(lead:{country:string;industry:string;websiteStatus:string},contacts:{status:string;sourceUrl:string}[]){
 return Math.min(100,(lead.websiteStatus==="No verified website"?40:lead.websiteStatus==="Official website"?10:0)+(lead.country.trim()?10:0)+(lead.industry.trim()?10:0)+(contacts.some(c=>!!c.sourceUrl.trim())?20:0)+(contacts.some(c=>c.status==="Valid")?20:0));
}
