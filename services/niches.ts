const niches = [
  ["Interior design studios","Room and project galleries","Organize case studies by room type and project scope."],
  ["Architecture firms","Project pages and firm credentials","Connect completed projects to services and enquiry forms."],
  ["Construction companies","Service areas and project references","Help buyers request a quote for a defined scope of work."],
  ["Furniture manufacturers","Product catalogues and specification sheets","Make materials, dimensions and trade enquiries easy to find."],
  ["Real estate agencies","Property listings and viewing enquiries","Review how a prospective buyer books a viewing on mobile."],
  ["Dental clinics","Treatment information and appointment requests","Review patient navigation and the booking journey."],
  ["Medical clinics","Practitioner profiles and clinic locations","Clarify department navigation and appointment availability."],
  ["Manufacturing businesses","Technical product pages and RFQ forms","Review access to certifications and specification documents."],
  ["Hospitality businesses","Accommodation galleries and booking links","Trace the journey from room discovery to reservation."],
  ["Professional service firms","Service descriptions and team credentials","Clarify specialisms, relevant case studies and consultation options."]
] as const;
type PortfolioSample={name:string;industry:string;url:string};
export type RecommendationInput={country?:string;industry?:string;portfolio?:PortfolioSample[]};
export function recommendNiches({country,industry,portfolio=[]}:RecommendationInput={}) {
  const term=industry?.trim().slice(0,100);
  let matches:readonly (readonly string[])[]=term ? niches.filter(row=>row[0].toLowerCase().includes(term.toLowerCase())) : niches;
  if(term && !matches.length) matches=[[term,"Service information and a public business contact route","Review whether the website answers a typical buyer's first questions."]];
  return matches.map(([name,requirements,opportunities])=>{
    const tokens=name.toLowerCase().match(/[a-z]{4,}/g) ?? [];
    return {
      industry:name,countries:country?.trim() ? [country.trim()] : [],
      requirements,opportunities,competition:"Unmeasured", portfolio:portfolio.filter(p=>tokens.some(t=>p.industry.toLowerCase().includes(t) || p.name.toLowerCase().includes(t))),
      sources:["https://www.w3.org/WAI/test-evaluate/preliminary/","https://web.dev/learn/performance/"],
      rationale:"A site review can assess "+requirements.toLowerCase()+" against a concrete visitor task.",method:"Rule-based"
    };
  });
}
