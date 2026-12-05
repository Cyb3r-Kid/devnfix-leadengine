# Discovery and website research

## Business discovery

Configure `TAVILY_API_KEY` (server-side only; never expose it in `NEXT_PUBLIC_` variables) for Tavily Search API access permitting your intended storage and use. The server calls `POST https://api.tavily.com/search` with `Authorization: Bearer` authentication. Searches support single or comma-separated multiple countries and cities alongside industry/category, optional business name, and target count (`1–100`, fetched in Tavily batches of up to `20`).

For each business found across public directories, trade/chamber listings, and public profiles, discovery checks for an official website before classifying `websiteStatus` (`Website found`, `No website found`, or `Uncertain`). A single directory listing lacking a website never causes an automatic `No website found` claim; incomplete or ambiguous checks stay `Uncertain`.

Public business email discovery checks public source content and robots-compliant listing pages for role-based business email addresses backed by a source URL and excerpt (`Discovered`, `Unverified`, or `Verified` states—never invented, guessed, or collected from private personal accounts). Only candidates verified as `No website found` with an evidence-backed public business email qualify as `Qualified` and rank first. CSV import and manual entry remain available offline. [Tavily Search API documentation](https://docs.tavily.com)

Site coverage, robots policies, licensing, and API quotas affect the returned candidate count. Missing credentials, provider rate limits, or upstream errors fail the request clearly.

## Website audits

The server checks robots.txt, resolves the destination, validates all addresses and connects directly to a checked IP. Each redirect repeats the checks. It only accepts standard HTTP(S) ports and identity-encoded HTML with a 1 MB response limit. Website requests share a 15-second deadline. The auditor permits three redirects and one active audit per application process. A restricted robots policy or an inconclusive robots response stops the audit.

Public source HTML supplies the title, description, viewport indicator, link labels, calls to action, project links, and image alternative-text counts. Contact candidates are same-domain public role mailboxes explicitly printed or linked on that page. Review every candidate and retain its collection URL. Automatic inspection covers the selected page. A JavaScript-only site may yield few findings.

Install the local audit browser with `npx playwright install chromium`. The offline Chromium sample inspects accessible names for the first 200 links, using reconstructed, escaped markup. It loads no site resources. The browser measurement can be unavailable independently of the HTML inspection.

To request full mobile Lighthouse performance and accessibility scores, enable Google PageSpeed Insights API and set `PAGESPEED_API_KEY`. The configured integration sends the public page URL to Google, where Lighthouse runs. Scores are nullable if the service is unavailable or the page cannot be audited. [Google PageSpeed API](https://developers.google.com/speed/docs/insights/v5/reference/pagespeedapi/runpagespeed)

## Contact validation

Validation first checks syntax, then the domain's mail exchanger records. A published MX record indicates a routing configuration. Mailbox-level deliverability remains unknown. Set `HUNTER_API_KEY` to submit the selected address to the licensed verification provider after the MX check. An inconclusive response remains unknown. Review legal eligibility and suppression independently of deliverability. [Hunter Email Verifier](https://hunter.io/api-documentation/v2#email-verifier)

## Niche Finder

The local catalogue includes ten suggested industries and supports custom industries. Recommendations describe buyer tasks and website features to review. Country selection identifies the user's intended market. Competition remains unmeasured. The linked W3C and web.dev references explain evaluation methods. The app makes no market-size or profitability estimates.

Optionally set `GEMINI_API_KEY` and `GEMINI_MODEL` to a text generation model enabled for your Google project. Only the requested industry and country are sent for a niche suggestion. Provider outages fall back to the local recommendation. [Gemini API](https://ai.google.dev/api/generate-content)

