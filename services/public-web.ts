import { lookup } from "node:dns/promises";
import http from "node:http";
import https from "node:https";
import { isIP } from "node:net";
import ipaddr from "ipaddr.js";
import robotsParser from "robots-parser";

const agentName = "DevnfixLeadEngine";
const maxRedirects = 3;
export function publicAddress(value: string): boolean {
  if (!ipaddr.isValid(value)) return false;
  const ip = ipaddr.parse(value);
  if (ip.range() !== "unicast") return false;
  if (ip.kind() === "ipv6") {
    const v6 = ip as ipaddr.IPv6;
    return v6.match(ipaddr.IPv6.parse("2000::"), 3)
      && !v6.match(ipaddr.IPv6.parse("2001::"), 23)
      && !v6.match(ipaddr.IPv6.parse("3fff::"), 20);
  }
  return true;
}

export function publicUrl(raw: string) {
  const url = new URL(raw);
  const name = url.hostname.replace(/^\[|\]$/g, "").replace(/\.$/, "").toLowerCase();
  if (!["https:", "http:"].includes(url.protocol) || url.username || url.password || url.port ||
      name === "localhost" || /\.(localhost|local|internal|home|test|invalid|onion)$/.test(name) ||
      (isIP(name) ? !publicAddress(name) : !name.includes("."))) {
    throw new Error("Choose a public website on a standard HTTP or HTTPS port.");
  }
  url.hash = "";
  return url;
}

type PageResponse = {status: number; body: string; headers: http.IncomingHttpHeaders};

async function fetchPinned(url: URL, maxBytes: number, deadline: number): Promise<PageResponse> {
  const host = url.hostname.replace(/^\[|\]$/g, "");
  const remaining = () => Math.max(1, deadline - Date.now());
  const deadlineSignal = AbortSignal.timeout(remaining());
  const addresses = await Promise.race([
    lookup(host, {all:true, verbatim:true}),
    new Promise<never>((_, reject) => deadlineSignal.addEventListener("abort", () => reject(new Error("Website lookup timed out.")), {once:true}))
  ]);
  if (!addresses.length || !addresses.every(record => publicAddress(record.address))) {
    throw new Error("Website points to a restricted network address.");
  }
  const transport = url.protocol === "https:" ? https : http;
  // Connect to the checked IP directly. Preserve the hostname for HTTP Host and TLS verification.
  return new Promise((resolve,reject) => {
    const req = transport.get({
      hostname: addresses[0].address, path: url.pathname + url.search,
      servername: isIP(host) ? undefined : host, agent:false, signal: deadlineSignal,
      headers:{Host:url.host,"User-Agent":agentName + "/1.0", "Accept-Encoding":"identity"},
      maxHeaderSize:16384
    }, res => {
      const chunks:Buffer[] = [];
      let bytes = 0;
      res.on("data", (chunk:Buffer) => {
        bytes += chunk.length;
        if (bytes > maxBytes) { req.destroy(new Error("Website exceeds the download limit.")); return; }
        chunks.push(chunk);
      });
      res.on("error",reject);
      res.on("end",() => resolve({status:res.statusCode ?? 0,body:Buffer.concat(chunks).toString("utf8"),headers:res.headers}));
    });
    req.on("error",reject);
  });
}

export async function fetchPublicHtml(raw: string) {
  let url = publicUrl(raw);
  const deadline = Date.now() + 15000;
  const policies = new Map<string,string>();
  for (let hop=0;hop<=maxRedirects;hop++) {
    const robots = new URL("/robots.txt",url.origin);
    if (!policies.has(url.origin)) {
      const result = await fetchPinned(robots, 512_000, deadline);
      if (result.status === 404 || result.status === 410) policies.set(url.origin, "");
      else if (result.status === 200 && !result.headers["content-encoding"]) policies.set(url.origin,result.body);
      else throw new Error("Unable to confirm the site's robots policy.");
    }
    const policy = robotsParser(robots.href,policies.get(url.origin) ?? "");
    if (policy.isAllowed(url.href,agentName) === false || (policy.getCrawlDelay(agentName) ?? 0) > 0) {
      throw new Error("This site's robots policy restricts this audit.");
    }
    const page = await fetchPinned(url, 1_000_000, deadline);
    if ([301,302,303,307,308].includes(page.status) && page.headers.location) {
      url = publicUrl(new URL(page.headers.location,url).href);
      continue;
    }
    if (page.status !== 200) throw new Error("The website returned HTTP " + page.status + ".");
    if (page.headers["content-encoding"] || !/^(text\/html|application\/xhtml\+xml)\b/i.test(page.headers["content-type"] ?? "")) {
      throw new Error("The website did not return an uncompressed HTML page.");
    }
    return {url:url.href, status:page.status, html:page.body};
  }
  throw new Error("Website redirect limit exceeded.");
}

