import { recommendNiches } from "./niches";
export { recommendNiches } from "./niches";
import { z } from "zod";
import { load } from "cheerio";
import { fetchPublicHtml, publicUrl } from "./public-web";
import { verifyEmail } from "./research";

const DiscoveryQuery = z.object({
  industry: z.string().trim().min(1).max(120),
  country: z.string().trim().min(1).max(300),
  city: z.string().trim().max(300).optional(),
  businessName: z.string().trim().max(200).optional(),
  target: z.number().int().min(1).max(100).default(20),
});
export type DiscoveryInput = z.input<typeof DiscoveryQuery>;

export type WebsiteStatus = "Website found" | "No website found" | "Uncertain";
export type EmailVerificationStatus = "Discovered" | "Unverified" | "Verified" | "Invalid" | "None";
export type QualificationStatus = "Qualified" | "Needs contact" | "Review needed" | "Not qualified";
export type ConfidenceLevel = "High" | "Medium" | "Low";

export type BusinessCandidate = {
  name: string;
  website: string;
  websiteStatus: WebsiteStatus;
  websiteEvidence: string;
  publicEmail: string;
  emailVerificationStatus: EmailVerificationStatus;
  emailSourceUrl: string;
  emailEvidence: string;
  source: string;
  sourceUrl: string;
  sourceUrls: string[];
  summary?: string;
  industry: string;
  country: string;
  city: string;
  qualificationStatus: QualificationStatus;
  confidence: ConfidenceLevel;
};

export type DiscoveryDependencies = {
  fetchHtml?: (url: string) => Promise<{ url: string; html: string }>;
  checkEmail?: (email: string) => Promise<{ status: string; detail: string }>;
};

export interface DiscoveryProvider {
  search(input: DiscoveryInput, deps?: DiscoveryDependencies): Promise<BusinessCandidate[]>;
}

const EXCLUDED_NOISE_DOMAINS = [
  "google.com",
  "youtube.com",
  "wikipedia.org",
  "wikidata.org",
  "pinterest.com",
  "tiktok.com",
];

const BLOCKED_DOMAIN_RE =
  /(^|\.)(google|youtube|youtu\.be|wikipedia|wikidata|wikimedia|pinterest|bing|baidu|duckduckgo|reddit|quora|medium|substack)\./i;
const DIRECTORY_DOMAIN_RE =
  /(^|\.)(yelp|yellowpages|yell|hotfrog|kompass|bbb\.org|chamberofcommerce|dnb\.com|opencorporates|crunchbase|trustpilot|clutch\.co|houzz|tripadvisor|foursquare|manta|mapquest|superpages|angi|angieslist|thumbtack|bark\.com|checkatrade|paginasamarillas|gelbeseiten|pagesjaunes|justdial|indiamart|sulekha|truelocal|thomsonlocal|localsearch|cybo|cylex|cylex-uk|infobel|europages|brownbook|tuugo|merchantcircle|bizapedia|zoominfo|rocketreach|apollo\.io|alignable|whitepages|branchenbuch|dasoertliche|11880|goyellow|scoot|freeindex|business\.site)\./i;
const SOCIAL_DOMAIN_RE =
  /(^|\.)(facebook|fb\.com|instagram|linkedin|twitter|x\.com|tiktok|threads\.net|linktr\.ee|linkin\.bio|wa\.me)\./i;
const MARKETPLACE_DOMAIN_RE =
  /(^|\.)(etsy|amazon|ebay|airbnb|booking\.com|ubereats|doordash|deliveroo|just-eat|groupon|wixsite|weebly|blogspot|wordpress|shopify|myshopify|squarespace)\./i;

const CONSUMER_WEBMAIL_DOMAINS = new Set([
  "gmail.com",
  "googlemail.com",
  "yahoo.com",
  "yahoo.co.uk",
  "yahoo.ca",
  "yahoo.fr",
  "yahoo.de",
  "yahoo.in",
  "hotmail.com",
  "hotmail.co.uk",
  "outlook.com",
  "live.com",
  "msn.com",
  "icloud.com",
  "me.com",
  "mac.com",
  "aol.com",
  "proton.me",
  "protonmail.com",
  "gmx.com",
  "gmx.de",
  "gmx.net",
  "mail.com",
  "ymail.com",
  "zoho.com",
]);

const BUSINESS_ROLE_LOCAL_RE =
  /^(hello|info|office|sales|contact|enquiries|inquiries|enquiry|inquiry|business|studio|reception|team|support|booking|bookings|reservations|appointments|orders|quotes|estimate|estimates|mail|desk|shop|store|clinic|service|services|admin)([._+-][a-z0-9]{1,20})?$/i;

const REJECTED_EMAIL_LOCAL_RE =
  /^(no-?reply|do-?not-?reply|mailer-daemon|postmaster|abuse|privacy|gdpr|dpo|legal|dmca|security|hostmaster|root|webmaster|unsubscribe|careers|jobs|hr|press|media|feedback)$/i;

const NAME_STOP_WORDS = new Set([
  "ltd",
  "llc",
  "inc",
  "corp",
  "gmbh",
  "pty",
  "plc",
  "co",
  "the",
  "and",
  "for",
  "of",
  "in",
  "at",
  "services",
  "service",
  "company",
  "group",
  "official",
  "home",
  "website",
]);

const MAX_MARKETS = 6;
const MAX_VERIFIED_CANDIDATES = 12;
const VERIFY_CONCURRENCY = 3;

const cleanText = (value: string, maxLength: number) =>
  load(value, null, false).text().trim().replace(/\s+/g, " ").slice(0, maxLength);

const rootDomain = (hostname: string) => hostname.toLowerCase().replace(/^www\./, "");

type UrlKind = "blocked" | "directory" | "social" | "marketplace" | "independent";

export function classifyUrlKind(url: URL): UrlKind {
  const host = rootDomain(url.hostname);
  if (
    BLOCKED_DOMAIN_RE.test(host) ||
    url.hostname.toLowerCase().startsWith("maps.") ||
    /\/maps(\/|$)/i.test(url.pathname)
  ) {
    return "blocked";
  }
  if (DIRECTORY_DOMAIN_RE.test(host)) return "directory";
  if (SOCIAL_DOMAIN_RE.test(host)) return "social";
  if (MARKETPLACE_DOMAIN_RE.test(host)) return "marketplace";
  return "independent";
}

function isListicleOrIndexPage(rawTitle: string, url: URL): boolean {
  const title = cleanText(rawTitle, 200);
  if (!title) return true;
  if (
    /^\s*(top|best)\s+\d+/i.test(title) ||
    /^\s*\d+\s+(best|top)\b/i.test(title) ||
    /\b(near me|near you)\b/i.test(title) ||
    /^(find|browse|compare|search)\s+/i.test(title)
  ) {
    return true;
  }
  const kind = classifyUrlKind(url);
  if (kind === "directory" && /^\/(search|categories?|c|near-me|find)(\/|$)/i.test(url.pathname)) {
    return true;
  }
  return false;
}

export function extractBusinessName(rawTitle: string): string {
  const cleaned = cleanText(rawTitle, 200)
    .replace(
      /\s*[-|·•–—:]\s*(Yelp|Yellow Pages|Yell|Hotfrog|Kompass|BBB|Better Business Bureau|Chamber of Commerce|Trustpilot|Clutch|Houzz|Tripadvisor|Foursquare|Manta|Facebook|Instagram|LinkedIn|OpenCorporates|Checkatrade|Bark|Etsy|Official Site|Official Website|Home Page|Home)\b.*$/i,
      ""
    )
    .replace(/\s*\|\s*[^|]{2,40}\.(com|co\.uk|ca|de|fr|au|in|org|net)\s*$/i, "")
    .trim()
    .slice(0, 140);
  return cleaned.length >= 2 ? cleaned : "";
}

function tokenizeBrand(name: string): string[] {
  const normalized = name
    .toLowerCase()
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[^a-z0-9\s]/g, " ")
    .split(/\s+/)
    .filter(token => token.length >= 2);
  const filtered = normalized.filter(token => token.length >= 3 && !NAME_STOP_WORDS.has(token));
  return filtered.length ? filtered : normalized;
}

function normalizeIdentityKey(name: string, city: string, country: string): string {
  return [name, city, country]
    .map(part =>
      part
        .toLowerCase()
        .normalize("NFKD")
        .replace(/[\u0300-\u036f]/g, "")
        .replace(/[^a-z0-9\s]/g, " ")
        .replace(/\s+/g, " ")
        .trim()
    )
    .join("|");
}

function assessDomainMatch(
  businessName: string,
  url: URL,
  title: string,
  snippet: string
): "match" | "ambiguous" | "mismatch" {
  const kind = classifyUrlKind(url);
  if (kind !== "independent") return "mismatch";
  const tokens = tokenizeBrand(businessName);
  if (!tokens.length) return "ambiguous";
  const host = rootDomain(url.hostname).replace(/[^a-z0-9]/g, "");
  const titleLower = title.toLowerCase();
  const titleMatches = tokens.filter(token => titleLower.includes(token));
  const domainTokenMatches = tokens.filter(token => token.length >= 4 && host.includes(token));
  const slug = tokens.join("");
  const partialSlug = tokens.slice(0, 2).join("");

  if (slug.length >= 4 && host.includes(slug) && (tokens.length >= 2 || titleMatches.length === 1)) {
    return "match";
  }
  if (tokens.length >= 2 && partialSlug.length >= 6 && host.includes(partialSlug)) {
    return "match";
  }
  if (
    domainTokenMatches.length === tokens.length ||
    (tokens.length >= 2 && titleMatches.length === tokens.length && domainTokenMatches.length >= 1) ||
    (tokens.length >= 2 && titleMatches.length === tokens.length)
  ) {
    return "match";
  }

  const snippetLower = snippet.toLowerCase();
  const snippetMatches = tokens.filter(token => snippetLower.includes(token));
  if (domainTokenMatches.length >= 1 || (titleMatches.length >= 1 && snippetMatches.length >= 1)) {
    return "ambiguous";
  }
  return "mismatch";
}

export function isAcceptablePublicBusinessEmail(email: string, sourceHost?: string): boolean {
  const normalized = email.trim().toLowerCase();
  if (!z.email().safeParse(normalized).success) return false;
  const at = normalized.indexOf("@");
  if (at <= 0) return false;
  const local = normalized.slice(0, at);
  const domain = rootDomain(normalized.slice(at + 1));
  if (!domain || !domain.includes(".")) return false;
  if (/\.(png|jpe?g|gif|svg|webp|css|js)$/i.test(domain)) return false;
  if (REJECTED_EMAIL_LOCAL_RE.test(local)) return false;
  if (CONSUMER_WEBMAIL_DOMAINS.has(domain)) return false;
  if (sourceHost && domain === rootDomain(sourceHost)) return false;
  if (BLOCKED_DOMAIN_RE.test(domain) || DIRECTORY_DOMAIN_RE.test(domain) || SOCIAL_DOMAIN_RE.test(domain) || MARKETPLACE_DOMAIN_RE.test(domain)) {
    return false;
  }
  if (["example.com", "example.org", "example.net", "sentry.io", "w3.org", "schema.org"].includes(domain)) {
    return false;
  }
  return BUSINESS_ROLE_LOCAL_RE.test(local);
}

export type ExtractedEmail = {
  email: string;
  sourceUrl: string;
  evidence: string;
};

function excerptAround(text: string, needle: string): string {
  const lower = text.toLowerCase();
  const idx = lower.indexOf(needle.toLowerCase());
  if (idx === -1) return text.slice(0, 220);
  const start = Math.max(0, idx - 90);
  const end = Math.min(text.length, idx + needle.length + 110);
  return text.slice(start, end).trim();
}

export function extractPublicBusinessEmails(options: {
  sourceUrl: string;
  businessName: string;
  snippet?: string;
  html?: string;
}): ExtractedEmail[] {
  const results = new Map<string, ExtractedEmail>();
  const sourceHost = (() => {
    try {
      return new URL(options.sourceUrl).hostname;
    } catch {
      return "";
    }
  })();

  const tryAdd = (rawEmail: string, textContext: string, forceNearbyCheck: boolean) => {
    const email = rawEmail.trim().toLowerCase();
    if (!isAcceptablePublicBusinessEmail(email, sourceHost) || results.has(email)) return;
    if (forceNearbyCheck && results.size > 0) return;
    const evidence = cleanText(excerptAround(textContext, email), 260);
    if (!evidence) return;
    if (forceNearbyCheck && options.businessName) {
      const tokens = tokenizeBrand(options.businessName);
      const hay = textContext.toLowerCase();
      const idx = hay.indexOf(email);
      const nearby = idx >= 0 ? hay.slice(Math.max(0, idx - 320), Math.min(hay.length, idx + 320)) : hay;
      const nearbyMatch = tokens.some(t => nearby.includes(t));
      if (!nearbyMatch && tokens.length > 0 && !tokens.some(t => email.includes(t))) {
        return;
      }
    }
    results.set(email, { email, sourceUrl: options.sourceUrl, evidence });
  };

  if (options.snippet) {
    const snippetText = cleanText(options.snippet, 4000);
    for (const match of snippetText.match(/[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/gi) ?? []) {
      tryAdd(match, snippetText, false);
    }
  }

  if (options.html) {
    const $ = load(options.html);
    $("script,style,noscript,template,[hidden]").remove();
    const visibleText = cleanText($("body").text() || $.text(), 50_000);
    const mailtos: string[] = [];
    $("a[href^='mailto:' i]").each((_, el) => {
      const href = $(el).attr("href") ?? "";
      try {
        decodeURIComponent(href.slice(7).split("?")[0])
          .split(",")
          .forEach(addr => mailtos.push(addr));
      } catch { /* ignore malformed mailto */ }
    });
    const uniqueFoundCount = new Set(
      [
        ...mailtos.map(m => m.trim().toLowerCase()),
        ...(visibleText.match(/[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/gi) ?? []).map(m => m.toLowerCase()),
      ].filter(addr => isAcceptablePublicBusinessEmail(addr, sourceHost))
    ).size;

    if (uniqueFoundCount > 1 && options.businessName) {
      const tokens = tokenizeBrand(options.businessName);
      const blocks: Array<{ text: string; emails: string[] }> = [];
      $("article, section, tr, li, div, p").each((_, el) => {
        const text = cleanText($(el).text(), 600);
        if (!text || text.length > 450) return;
        const lower = text.toLowerCase();
        if (!tokens.length || !tokens.every(token => lower.includes(token))) return;
        const blockEmails = [
          ...$(el)
            .find("a[href^='mailto:' i]")
            .map((__, a) => {
              const href = $(a).attr("href") ?? "";
              try {
                return decodeURIComponent(href.slice(7).split("?")[0]).split(",");
              } catch {
                return [];
              }
            })
            .get(),
          ...(text.match(/[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/gi) ?? []),
        ].filter(addr => isAcceptablePublicBusinessEmail(addr, sourceHost));
        const uniqueEmails = [...new Set(blockEmails.map(addr => addr.trim().toLowerCase()))];
        const uniqueDomains = new Set(uniqueEmails.map(addr => addr.split("@")[1] ?? ""));
        if (uniqueEmails.length >= 1 && uniqueDomains.size === 1) {
          blocks.push({ text, emails: uniqueEmails });
        }
      });
      blocks.sort((a, b) => a.text.length - b.text.length);
      if (blocks[0]) {
        tryAdd(blocks[0].emails[0], blocks[0].text, false);
      }
    } else {
      for (const addr of mailtos) {
        tryAdd(addr, visibleText || addr, false);
      }
      for (const match of visibleText.match(/[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/gi) ?? []) {
        tryAdd(match, visibleText, false);
      }
    }
  }

  return [...results.values()];
}

function extractOutboundWebsiteFromHtml(html: string, pageUrl: string, businessName: string): URL | null {
  const $ = load(html);
  $("script,style,noscript,template,[hidden]").remove();
  const baseHost = rootDomain(new URL(pageUrl).hostname);
  const candidates: URL[] = [];
  $("a[href]").slice(0, 500).each((_, el) => {
    const href = $(el).attr("href") ?? "";
    const label = cleanText($(el).text() + " " + ($(el).attr("aria-label") ?? ""), 120).toLowerCase();
    try {
      const target = publicUrl(new URL(href, pageUrl).href);
      const targetHost = rootDomain(target.hostname);
      if (targetHost === baseHost || classifyUrlKind(target) !== "independent") return;
      if (/\b(website|visit site|visit website|official|homepage|web)\b/i.test(label) || assessDomainMatch(businessName, target, label, "") === "match") {
        candidates.push(target);
      }
    } catch { /* skip invalid links */ }
  });
  return candidates[0] ?? null;
}

function parseList(raw: string | undefined, maxItems: number): string[] {
  if (!raw) return [];
  const seen = new Set<string>();
  const items: string[] = [];
  for (const part of raw.split(/[,;\n]+/)) {
    const clean = part.trim().replace(/\s+/g, " ");
    if (!clean) continue;
    const key = clean.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    items.push(clean);
    if (items.length >= maxItems) break;
  }
  return items;
}

export function buildMarketQueries(countryInput: string, cityInput?: string): Array<{ country: string; city: string }> {
  const countries = parseList(countryInput, 5);
  const cities = parseList(cityInput, 6);
  if (!countries.length) return [];
  const markets: Array<{ country: string; city: string }> = [];
  if (!cities.length) {
    return countries.map(country => ({ country, city: "" }));
  }
  if (countries.length === 1) {
    return cities.map(city => ({ country: countries[0], city })).slice(0, MAX_MARKETS);
  }
  if (cities.length === 1) {
    return countries.map(country => ({ country, city: cities[0] })).slice(0, MAX_MARKETS);
  }
  if (countries.length === cities.length) {
    return countries.map((country, idx) => ({ country, city: cities[idx] })).slice(0, MAX_MARKETS);
  }
  for (const country of countries) {
    for (const city of cities) {
      markets.push({ country, city });
      if (markets.length >= MAX_MARKETS) return markets;
    }
  }
  return markets;
}

export function classifyQualification(params: {
  websiteStatus: WebsiteStatus;
  publicEmail: string;
  emailSourceUrl: string;
  emailEvidence: string;
  emailVerificationStatus: EmailVerificationStatus;
  sourceCount: number;
}): { qualificationStatus: QualificationStatus; confidence: ConfidenceLevel } {
  const hasSupportedEmail =
    Boolean(params.publicEmail) &&
    Boolean(params.emailSourceUrl) &&
    Boolean(params.emailEvidence) &&
    params.emailVerificationStatus !== "Invalid" &&
    params.emailVerificationStatus !== "None";

  if (params.websiteStatus === "No website found" && hasSupportedEmail) {
    const confidence: ConfidenceLevel =
      params.emailVerificationStatus === "Verified" ||
      (params.emailVerificationStatus === "Discovered" && params.sourceCount >= 2)
        ? "High"
        : "Medium";
    return { qualificationStatus: "Qualified", confidence };
  }
  if (params.websiteStatus === "No website found") {
    return {
      qualificationStatus: "Needs contact",
      confidence: params.sourceCount >= 2 ? "Medium" : "Low",
    };
  }
  if (params.websiteStatus === "Uncertain") {
    return { qualificationStatus: "Review needed", confidence: "Low" };
  }
  return {
    qualificationStatus: "Not qualified",
    confidence: params.sourceCount >= 2 ? "High" : "Medium",
  };
}

export function rankDiscoveryCandidates(candidates: BusinessCandidate[]): BusinessCandidate[] {
  const qualOrder: Record<QualificationStatus, number> = {
    Qualified: 0,
    "Needs contact": 1,
    "Review needed": 2,
    "Not qualified": 3,
  };
  const emailOrder: Record<EmailVerificationStatus, number> = {
    Verified: 0,
    Discovered: 1,
    Unverified: 2,
    None: 3,
    Invalid: 4,
  };
  const confOrder: Record<ConfidenceLevel, number> = { High: 0, Medium: 1, Low: 2 };
  return [...candidates].sort(
    (a, b) =>
      qualOrder[a.qualificationStatus] - qualOrder[b.qualificationStatus] ||
      emailOrder[a.emailVerificationStatus] - emailOrder[b.emailVerificationStatus] ||
      confOrder[a.confidence] - confOrder[b.confidence] ||
      b.sourceUrls.length - a.sourceUrls.length ||
      a.name.localeCompare(b.name)
  );
}

type TavilyResultItem = { url: string; title: string; content?: string };

class TavilyClientError extends Error {
  constructor(message: string, readonly fatal: boolean) {
    super(message);
  }
}

async function queryTavily(
  apiKey: string,
  terms: string,
  maxResults: number,
  excludeDomains: string[] = EXCLUDED_NOISE_DOMAINS
): Promise<TavilyResultItem[]> {
  let res: Response;
  try {
    res = await fetch("https://api.tavily.com/search", {
      method: "POST",
      headers: {
        Accept: "application/json",
        "Content-Type": "application/json",
        Authorization: "Bearer " + apiKey,
      },
      body: JSON.stringify({
        query: terms.slice(0, 1400),
        topic: "general",
        search_depth: "basic",
        max_results: Math.min(20, Math.max(1, maxResults)),
        include_answer: false,
        include_raw_content: false,
        include_images: false,
        exclude_domains: excludeDomains.slice(0, 150),
      }),
      signal: AbortSignal.timeout(15000),
      redirect: "error",
    });
  } catch {
    throw new TavilyClientError("Tavily Search could not be reached. Check the network and try again.", false);
  }
  if (!res.ok) {
    if (res.status === 401 || res.status === 403) {
      throw new TavilyClientError("Tavily authentication failed. Check TAVILY_API_KEY and quota.", true);
    }
    if (res.status === 429) {
      throw new TavilyClientError("Tavily rate limit reached (HTTP 429). Try again shortly.", true);
    }
    if (res.status === 432 || res.status === 433) {
      throw new TavilyClientError("Tavily plan or usage limit reached (HTTP " + res.status + "). Check your Tavily quota.", true);
    }
    throw new TavilyClientError("Tavily Search returned HTTP " + res.status + ". Check the query and quota.", false);
  }
  const payload = (await res.json().catch(() => null)) as { results?: unknown } | null;
  if (!payload || !Array.isArray(payload.results)) {
    throw new TavilyClientError("Tavily Search returned an invalid response.", false);
  }
  const parsed: TavilyResultItem[] = [];
  for (const item of payload.results) {
    const check = z
      .object({
        url: z.string().max(4000),
        title: z.string().max(2000),
        content: z.string().max(5000).optional(),
      })
      .safeParse(item);
    if (check.success) parsed.push(check.data);
  }
  return parsed;
}

type DraftCandidate = {
  key: string;
  name: string;
  industry: string;
  country: string;
  city: string;
  website: string;
  websiteStatus: WebsiteStatus;
  websiteEvidence: string;
  sourceUrls: string[];
  snippets: Array<{ url: string; title: string; content: string }>;
  summary: string;
  extractedEmail: ExtractedEmail | null;
};

async function mapConcurrent<T, R>(items: T[], limit: number, worker: (item: T, index: number) => Promise<R>): Promise<R[]> {
  const results: R[] = new Array(items.length);
  let cursor = 0;
  async function runWorker() {
    while (cursor < items.length) {
      const idx = cursor++;
      results[idx] = await worker(items[idx], idx);
    }
  }
  await Promise.all(Array.from({ length: Math.min(limit, Math.max(1, items.length)) }, () => runWorker()));
  return results;
}

export class TavilySearchProvider implements DiscoveryProvider {
  constructor(private readonly apiKey: string) {}

  async search(input: DiscoveryInput, deps: DiscoveryDependencies = {}): Promise<BusinessCandidate[]> {
    const query = DiscoveryQuery.parse(input);
    const markets = buildMarketQueries(query.country, query.city);
    if (!markets.length) return [];

    const fetchHtml = deps.fetchHtml ?? fetchPublicHtml;
    const checkEmail = deps.checkEmail ?? ((email: string) => verifyEmail(email, ""));
    const candidateMap = new Map<string, DraftCandidate>();
    const domainIndex = new Map<string, string>();

    const perMarketTarget = Math.min(20, Math.max(query.target, Math.ceil(query.target / markets.length)));

    // Stage 1: Discover candidate businesses per country/city across directories, listings, and web profiles.
    for (const market of markets) {
      if (candidateMap.size >= query.target * 2) break;
      const maxPasses = markets.length === 1 ? Math.min(5, Math.ceil(query.target / 20)) : 1;
      const seenDomains: string[] = [];

      for (let pass = 0; pass < maxPasses && candidateMap.size < query.target; pass++) {
        const batchSize =
          markets.length === 1
            ? Math.min(20, Math.max(1, query.target - candidateMap.size))
            : perMarketTarget;
        const terms = query.businessName
          ? [query.businessName, query.industry, market.city, market.country]
          : [query.industry, market.city, market.country, "business directory contact"];
        const searchString = terms.filter(Boolean).join(" ").replace(/\s+/g, " ").trim();
        const excludeDomains = [...EXCLUDED_NOISE_DOMAINS, ...seenDomains].slice(0, 150);
        const results = await queryTavily(this.apiKey, searchString, batchSize, excludeDomains);

        let addedThisPass = 0;
        for (const item of results) {
          let url: URL;
          try {
            url = publicUrl(item.url);
          } catch {
            continue;
          }
          const kind = classifyUrlKind(url);
          if (kind === "blocked") continue;
          if (isListicleOrIndexPage(item.title, url)) continue;

          const name = extractBusinessName(item.title);
          if (!name) continue;

          const snippet = item.content ? cleanText(item.content, 500) : "";
          const host = rootDomain(url.hostname);
          if (kind === "independent") seenDomains.push(host);

          const directWebsite = kind === "independent" ? url.origin : "";
          const identityKey = directWebsite
            ? domainIndex.get(host) ?? `domain:${host}`
            : `name:${normalizeIdentityKey(name, market.city, market.country)}`;

          const existing = candidateMap.get(identityKey);
          const emailsFromSnippet = extractPublicBusinessEmails({
            sourceUrl: url.href,
            businessName: name,
            snippet,
          });

          if (existing) {
            if (!existing.sourceUrls.includes(url.href)) existing.sourceUrls.push(url.href);
            if (!existing.summary && snippet) existing.summary = snippet.slice(0, 400);
            existing.snippets.push({ url: url.href, title: item.title, content: snippet });
            if (!existing.extractedEmail && emailsFromSnippet[0]) {
              existing.extractedEmail = emailsFromSnippet[0];
            }
            if (!existing.website && directWebsite) {
              existing.website = directWebsite;
              existing.websiteStatus = "Website found";
              existing.websiteEvidence = "Official website identified at " + url.href;
              domainIndex.set(host, identityKey);
            }
            continue;
          }

          if (directWebsite) domainIndex.set(host, identityKey);
          const initialStatus: WebsiteStatus = directWebsite ? "Website found" : "Uncertain";
          const initialEvidence = directWebsite
            ? "Official website identified at " + url.href
            : "Discovered via public listing (" + host + "); official website not confirmed yet.";

          candidateMap.set(identityKey, {
            key: identityKey,
            name,
            industry: query.industry,
            country: market.country,
            city: market.city,
            website: directWebsite,
            websiteStatus: initialStatus,
            websiteEvidence: initialEvidence,
            sourceUrls: [url.href],
            snippets: [{ url: url.href, title: item.title, content: snippet }],
            summary: snippet.slice(0, 400),
            extractedEmail: emailsFromSnippet[0] ?? null,
          });
          addedThisPass++;
        }
        if (!results.length || addedThisPass === 0 || results.length < batchSize) break;
      }
    }

    const candidates = [...candidateMap.values()].slice(0, query.target);
    let verifyBudgetUsed = 0;

    // Stage 2 & 3: Verify official website status and discover evidence-backed public business emails.
    const finalized = await mapConcurrent(candidates, VERIFY_CONCURRENCY, async candidate => {
      let website = candidate.website;
      let websiteStatus: WebsiteStatus = candidate.websiteStatus;
      let websiteEvidence = candidate.websiteEvidence;
      let extractedEmail = candidate.extractedEmail;
      const sourceUrls = [...candidate.sourceUrls];

      const addSource = (url: string) => {
        if (url && !sourceUrls.includes(url)) sourceUrls.push(url);
      };

      // Step 2a: If no direct website yet, inspect primary public listing HTML when robots.txt allows.
      if (websiteStatus !== "Website found" && sourceUrls[0]) {
        try {
          const listingPage = await fetchHtml(sourceUrls[0]);
          const foundSite = extractOutboundWebsiteFromHtml(listingPage.html, listingPage.url, candidate.name);
          if (foundSite) {
            website = foundSite.origin;
            websiteStatus = "Website found";
            websiteEvidence = "Official website linked on public listing: " + foundSite.href;
            addSource(foundSite.href);
          }
          if (!extractedEmail) {
            const htmlEmails = extractPublicBusinessEmails({
              sourceUrl: listingPage.url,
              businessName: candidate.name,
              html: listingPage.html,
            });
            if (htmlEmails[0]) extractedEmail = htmlEmails[0];
          }
        } catch {
          // Robots disallow or listing page inaccessible; rely on Tavily evidence instead of failing discovery.
        }
      }

      // Step 2b: Dedicated verification search when official website is still unconfirmed.
      const withinBudget = query.businessName || verifyBudgetUsed < MAX_VERIFIED_CANDIDATES;
      if (websiteStatus !== "Website found" && withinBudget) {
        verifyBudgetUsed++;
        const verifyTerms = [candidate.name, candidate.city, candidate.country, "official website"]
          .filter(Boolean)
          .join(" ");
        try {
          const verifyResults = await queryTavily(this.apiKey, verifyTerms, 5, EXCLUDED_NOISE_DOMAINS);
          let matchedSite: URL | null = null;
          let ambiguousSite: URL | null = null;

          for (const item of verifyResults) {
            let resultUrl: URL;
            try {
              resultUrl = publicUrl(item.url);
            } catch {
              continue;
            }
            const kind = classifyUrlKind(resultUrl);
            if (kind === "blocked") continue;

            const text = item.content ? cleanText(item.content, 500) : "";
            if (!extractedEmail) {
              const found = extractPublicBusinessEmails({
                sourceUrl: resultUrl.href,
                businessName: candidate.name,
                snippet: text,
              });
              if (found[0]) {
                extractedEmail = found[0];
                addSource(resultUrl.href);
              }
            }

            if (kind === "independent") {
              const match = assessDomainMatch(candidate.name, resultUrl, item.title, text);
              if (match === "match" && !matchedSite) {
                matchedSite = resultUrl;
                addSource(resultUrl.href);
              } else if (match === "ambiguous" && !ambiguousSite) {
                ambiguousSite = resultUrl;
                addSource(resultUrl.href);
              }
            } else {
              addSource(resultUrl.href);
            }
          }

          if (matchedSite) {
            website = matchedSite.origin;
            websiteStatus = "Website found";
            websiteEvidence = "Official website verified via search: " + matchedSite.href;
          } else if (ambiguousSite) {
            website = "";
            websiteStatus = "Uncertain";
            websiteEvidence = "Possible third-party or partial domain match (" + ambiguousSite.href + "); manual review required.";
          } else if (verifyResults.length > 0) {
            website = "";
            websiteStatus = "No website found";
            websiteEvidence = "Searched public listings and web sources; only directory/social profiles found, no identifiable official website.";
          } else {
            website = "";
            websiteStatus = "Uncertain";
            websiteEvidence = "Website verification returned insufficient public results; remains Uncertain.";
          }
        } catch (error) {
          if (error instanceof TavilyClientError && error.fatal) throw error;
          website = "";
          websiteStatus = "Uncertain";
          websiteEvidence = "Website verification could not complete; status remains Uncertain.";
        }
      } else if (websiteStatus !== "Website found") {
        website = "";
        websiteStatus = "Uncertain";
        websiteEvidence = "Additional website verification required; not automatically marked without a check.";
      }

      // Step 3a: For confirmed no-website candidates without an email yet, run a targeted public contact search.
      if (websiteStatus === "No website found" && !extractedEmail) {
        const contactTerms = [candidate.name, candidate.city, candidate.country, "contact email"]
          .filter(Boolean)
          .join(" ");
        try {
          const contactResults = await queryTavily(this.apiKey, contactTerms, 5, EXCLUDED_NOISE_DOMAINS);
          for (const item of contactResults) {
            let contactUrl: URL;
            try {
              contactUrl = publicUrl(item.url);
            } catch {
              continue;
            }
            if (classifyUrlKind(contactUrl) === "blocked") continue;
            const snippet = item.content ? cleanText(item.content, 500) : "";
            const fromSnippet = extractPublicBusinessEmails({
              sourceUrl: contactUrl.href,
              businessName: candidate.name,
              snippet,
            });
            if (fromSnippet[0]) {
              extractedEmail = fromSnippet[0];
              addSource(contactUrl.href);
              break;
            }
            if (classifyUrlKind(contactUrl) !== "independent") {
              try {
                const page = await fetchHtml(contactUrl.href);
                const fromHtml = extractPublicBusinessEmails({
                  sourceUrl: page.url,
                  businessName: candidate.name,
                  html: page.html,
                });
                if (fromHtml[0]) {
                  extractedEmail = fromHtml[0];
                  addSource(page.url);
                  break;
                }
              } catch { /* skip inaccessible or robots-restricted listing */ }
            }
          }
        } catch (error) {
          if (error instanceof TavilyClientError && error.fatal) throw error;
        }
      }

      // Step 3b: If a no-website candidate yielded a custom-domain email, confirm that domain does not host the business site.
      if (websiteStatus === "No website found" && extractedEmail) {
        const emailDomain = rootDomain(extractedEmail.email.split("@")[1] ?? "");
        if (emailDomain && !DIRECTORY_DOMAIN_RE.test(emailDomain) && !SOCIAL_DOMAIN_RE.test(emailDomain)) {
          try {
            const site = await fetchHtml("https://" + emailDomain);
            const match = assessDomainMatch(candidate.name, new URL(site.url), cleanText(site.html.slice(0, 4000), 200), "");
            if (match === "match") {
              website = new URL(site.url).origin;
              websiteStatus = "Website found";
              websiteEvidence = "Active website found at public email domain: " + site.url;
              addSource(site.url);
            }
          } catch { /* Domain is email-only or unreachable over HTTPS; keep No website found. */ }
        }
      }

      // Step 3c: Verify syntax/DNS routing without auto-promoting unverified emails to Verified.
      let publicEmail = "";
      let emailVerificationStatus: EmailVerificationStatus = "None";
      let emailSourceUrl = "";
      let emailEvidence = "";

      if (extractedEmail) {
        const verification = await checkEmail(extractedEmail.email).catch(() => ({
          status: "Unknown",
          detail: "DNS verification was inconclusive.",
        }));
        if (verification.status === "Invalid") {
          emailVerificationStatus = "Invalid";
          publicEmail = extractedEmail.email;
          emailSourceUrl = extractedEmail.sourceUrl;
          emailEvidence = extractedEmail.evidence + " (" + verification.detail + ")";
        } else if (verification.status === "Valid") {
          emailVerificationStatus = "Verified";
          publicEmail = extractedEmail.email;
          emailSourceUrl = extractedEmail.sourceUrl;
          emailEvidence = extractedEmail.evidence;
        } else if (
          verification.status === "Discovered" ||
          /accepts mail routing|mx verified/i.test(verification.detail)
        ) {
          emailVerificationStatus = "Discovered";
          publicEmail = extractedEmail.email;
          emailSourceUrl = extractedEmail.sourceUrl;
          emailEvidence = extractedEmail.evidence;
        } else {
          emailVerificationStatus = "Unverified";
          publicEmail = extractedEmail.email;
          emailSourceUrl = extractedEmail.sourceUrl;
          emailEvidence = extractedEmail.evidence;
        }
      }

      const { qualificationStatus, confidence } = classifyQualification({
        websiteStatus,
        publicEmail,
        emailSourceUrl,
        emailEvidence,
        emailVerificationStatus,
        sourceCount: sourceUrls.length,
      });

      return {
        name: candidate.name,
        website,
        websiteStatus,
        websiteEvidence,
        publicEmail,
        emailVerificationStatus,
        emailSourceUrl,
        emailEvidence,
        source: "Tavily Search",
        sourceUrl: sourceUrls[0] ?? "",
        sourceUrls,
        ...(candidate.summary ? { summary: candidate.summary } : {}),
        industry: candidate.industry,
        country: candidate.country,
        city: candidate.city,
        qualificationStatus,
        confidence,
      };
    });

    return rankDiscoveryCandidates(finalized);
  }
}

export function discoverBusinesses(
  input: DiscoveryInput,
  key = process.env.TAVILY_API_KEY,
  deps?: DiscoveryDependencies
) {
  if (!key?.trim()) throw new Error("Configure a Tavily API key for discovery or import a CSV.");
  return new TavilySearchProvider(key.trim()).search(input, deps);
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

