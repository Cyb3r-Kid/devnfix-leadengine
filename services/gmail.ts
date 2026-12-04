import { createHash, randomBytes } from "node:crypto";
import { db } from "./db";
import { seal, open } from "./crypto";
import {demoMode, assertLiveConfiguration} from "./mode";
import { withLease, withLeaseWait } from "./coordination";
import { classifyReply, encodeMessage, parseMessage, senderAddress, validState, type GmailMessage, type OutgoingMessage } from "./gmail-protocol";

const api = "https://gmail.googleapis.com/gmail/v1/users/me";
const scopes = ["gmail.readonly", "gmail.send"].map(scope => "https://www.googleapis.com/auth/" + scope);
const accountId = "local";
const redirectUri = () => (process.env.APP_ORIGIN || "http://localhost:3000").replace(/\/+$/, "") + "/api/google/callback";
type Tokens = { access: string; refresh: string; expires: number };
type Grant = { access_token: string; refresh_token?: string; expires_in: number; scope?: string };

class GoogleError extends Error {
  constructor(readonly status: number) {
    super(status === 429 || status === 403 ? "Google denied access or reached its quota. Check scopes and try later." : status === 400 || status === 401 ? "Google authorization failed. Reconnect Gmail in Settings." : `Gmail request failed (HTTP ${status}).`);
  }
}

async function request<T>(url: string, options: RequestInit) {
  let response: Response;
  try {
    response = await fetch(url, { ...options, signal: AbortSignal.timeout(20_000), cache: "no-store", redirect: "error" });
  } catch {
    throw new Error("Google could not be reached. Check the network and Gmail account status.");
  }
  if (!response.ok) throw new GoogleError(response.status);
  return response.json() as Promise<T>;
}
function config() {
  const client_id = process.env.GOOGLE_CLIENT_ID, client_secret = process.env.GOOGLE_CLIENT_SECRET;
  if (!client_id || !client_secret) throw new Error("Set GOOGLE_CLIENT_ID and GOOGLE_CLIENT_SECRET, then restart the app.");
  return { client_id, client_secret };
}
async function grant(fields: Record<string, string>) {
  return request<Grant>("https://oauth2.googleapis.com/token", { method: "POST", body: new URLSearchParams({ ...config(), ...fields }) });
}
export function beginGoogle(userId: string) {
  if(demoMode())throw new Error("Google connection is disabled in demo mode.");
  if(process.env.VERCEL==="1" && !(process.env.APP_ORIGIN||"").startsWith("https://")){
    throw new Error("Set APP_ORIGIN to your HTTPS Vercel domain before connecting Gmail.");
  }
  const state = randomBytes(32).toString("base64url"), verifier = randomBytes(48).toString("base64url");
  const params = new URLSearchParams({ client_id: config().client_id, redirect_uri: redirectUri(), response_type: "code", scope: scopes.join(" "), access_type: "offline", prompt: "consent", state, code_challenge: createHash("sha256").update(verifier).digest("base64url"), code_challenge_method: "S256" });
  return { url: "https://accounts.google.com/o/oauth2/v2/auth?" + params, cookie: seal(JSON.stringify({ userId, state, verifier, expires: Date.now() + 600_000 })) };
}
export async function finishGoogle(userId: string, state: string, code: string, cookie: string) {
  if(demoMode())throw new Error("Google connection is disabled in demo mode.");
  let saved;
  try { saved = JSON.parse(open(cookie)); } catch { throw new Error("Google connection expired. Start again in Settings."); }
  if (userId !== saved.userId || !validState(saved.state, state, saved.expires) || !code) throw new Error("Invalid or expired Google connection request.");
  const auth = await grant({ code, code_verifier: saved.verifier, grant_type: "authorization_code", redirect_uri: redirectUri() });
  if (!auth.refresh_token || scopes.some(scope => !auth.scope?.split(" ").includes(scope))) throw new Error("Grant both Gmail permissions and offline access when connecting.");
  const profile = await request<{ emailAddress: string }>(api + "/profile", { headers: { Authorization: "Bearer " + auth.access_token } });
  const email = profile.emailAddress.toLowerCase();
  const token = seal(JSON.stringify({ access: auth.access_token, refresh: auth.refresh_token, expires: Date.now() + auth.expires_in * 1000 }));
  await db.$transaction(async tx => {
    const previous = await tx.gmailAccount.findUnique({ where: { id: accountId } });
    if (previous && previous.email !== email) throw new Error("Reconnect the Gmail address already associated with this workspace.");
    await tx.gmailAccount.upsert({ where: { id: accountId }, create: { id: accountId, token, email }, update: { token } });
    await tx.auditLog.create({ data: { action: "Gmail connected", entityId: accountId, detail: email } });
  });
}
export async function gmailStatus() {
  const account = await db.gmailAccount.findUnique({ where: { id: accountId } });
  return { configured: Boolean(process.env.GOOGLE_CLIENT_ID && process.env.GOOGLE_CLIENT_SECRET), connected: Boolean(account?.token), email: account?.email ?? "", syncedAt: account?.syncedAt ?? null };
}
async function readAccountTokens() {
  const account = await db.gmailAccount.findUnique({ where: { id: accountId } });
  if (!account?.token) throw new Error("Connect Gmail in Settings.");
  return { account, tokens: JSON.parse(open(account.token)) as Tokens };
}
async function access(force = false) {
  const initial = await readAccountTokens();
  if (!force && initial.tokens.expires > Date.now() + 60_000) {
    return { token: initial.tokens.access, email: initial.account.email };
  }
  await withLeaseWait(
    "gmail-refresh",
    async () => {
      const latest = await readAccountTokens();
      if (latest.account.token !== initial.account.token && latest.tokens.expires > Date.now() + 60_000) {
        return;
      }
      if (!force && latest.tokens.expires > Date.now() + 60_000) {
        return;
      }
      const auth = await grant({ refresh_token: latest.tokens.refresh, grant_type: "refresh_token" });
      const token = seal(JSON.stringify({ access: auth.access_token, refresh: auth.refresh_token || latest.tokens.refresh, expires: Date.now() + auth.expires_in * 1000 }));
      await db.gmailAccount.updateMany({ where: { id: accountId, token: latest.account.token }, data: { token } });
    },
    { duration: 30_000, waitMs: 5000, busyMessage: "Gmail token refresh is in progress. Try again shortly." }
  );
  const updated = await readAccountTokens();
  return { token: updated.tokens.access, email: updated.account.email };
}
async function get<T>(path: string) {
  const read = (token: string) => request<T>(api + path, { headers: { Authorization: "Bearer " + token } });
  try { return await read((await access()).token); }
  catch (error) { if (!(error instanceof GoogleError && error.status === 401)) throw error; }
  return read((await access(true)).token);
}
export async function disconnectGoogle() {
  if(demoMode())throw new Error("Google disconnection is disabled in demo mode.");
  const account = await db.gmailAccount.findUnique({ where: { id: accountId } });
  if (!account?.token) return;
  const refresh = (JSON.parse(open(account.token)) as Tokens).refresh;
  const result = await db.gmailAccount.updateMany({ where: { id: accountId, token: account.token }, data: { token: "" } });
  if (!result.count) throw new Error("Gmail account changed. Try disconnecting again.");
  await db.auditLog.create({ data: { action: "Gmail disconnected", entityId: accountId, detail: account.email } });
  try {
    const response = await fetch("https://oauth2.googleapis.com/revoke", { method: "POST", body: new URLSearchParams({ token: refresh }), signal: AbortSignal.timeout(10_000) });
    if (!response.ok && response.status !== 400) throw new Error();
  } catch {
    throw new Error("Local credentials removed. Google revocation could not be confirmed. Remove access in your Google Account.");
  }
}
export async function sendGmail(message: OutgoingMessage) {
  if(demoMode()){encodeMessage(message);return {id:"demo-"+randomBytes(12).toString("hex"),threadId:"demo-thread-"+randomBytes(12).toString("hex")};}
  assertLiveConfiguration();
  const raw = encodeMessage(message), account = await access();
  if (message.from.toLowerCase() !== account.email) throw new Error("Approved sender differs from connected Gmail account.");
  return request<{ id: string; threadId: string }>(api + "/messages/send", { method: "POST", headers: { Authorization: "Bearer " + account.token, "Content-Type": "application/json" }, body: JSON.stringify({ raw }) });
}
export async function fetchGmailThread(id: string) {
  if(demoMode())return {messages:[],demo:true};
  return get<{ messages: GmailMessage[] }>("/threads/" + encodeURIComponent(id) + "?format=full");
}

export async function saveIncoming(message: GmailMessage, owner: string) {
  if (!message.payload || message.labelIds?.some(id => ["SENT", "DRAFT", "TRASH", "SPAM"].includes(id))) return 0;
  const mail = parseMessage(message);
  if (mail.from === owner) return 0;
  const status = classifyReply(mail.body);
  const failed = mail.failed || senderAddress(mail.report.match(/Final-Recipient:\s*rfc822;\s*([^\r\n]+)/i)?.[1] || "");
  const complained = /^Feedback-Type:\s*abuse\s*$/im.test(mail.report)
    ? senderAddress(mail.report.match(/^Original-Rcpt-To:\s*(?:rfc822;\s*)?([^\r\n]+)/im)?.[1] ?? "") : null;
  const bounce = failed && (/^Status:\s*5\./im.test(mail.report) || (/^(?:mailer-daemon|postmaster)@/i.test(mail.from || "") && /failed permanently|permanent failure|address not found|\b5\.1\.1\b/i.test(mail.body)));
  return db.$transaction(async tx => {
    if (await tx.emailMessage.findUnique({ where: { id: message.id } })) return 0;
    const threads = await tx.sentEmail.findMany({ where: { gmailThreadId: message.threadId, fromEmail: owner }, take: 2 });
    const sent = threads.length === 1 ? threads[0] : undefined;
    const contacts = mail.from ? await tx.contact.findMany({ where: { email: mail.from }, take: 2 }) : [];
    const conflict = Boolean(sent && contacts.length === 1 && contacts[0].leadId !== sent.leadId);
    const leadId = conflict ? null : sent?.leadId ?? (contacts.length === 1 ? contacts[0].leadId : null);
    const campaignId = conflict ? null : sent?.campaignId ?? null;
    const conversation = await tx.conversation.upsert({ where: { threadId: message.threadId }, create: { threadId: message.threadId, subject: mail.subject, leadId, campaignId, status }, update: {} });
    await tx.emailMessage.create({ data: { id: message.id, conversationId: conversation.id, sender: mail.sender, recipient: mail.recipient, subject: mail.subject, body: mail.body, receivedAt: mail.date, original: JSON.stringify(message), attachments: JSON.stringify(mail.attachments) } });
    if (status === "Unsubscribe" && mail.from) {
      await tx.suppressionRecord.upsert({ where: { email: mail.from }, create: { email: mail.from, reason: "Unsubscribe" }, update: { reason: "Unsubscribe" } });
      await tx.conversation.update({ where: { id: conversation.id }, data: { status } });
    }
    if (bounce && failed) {
      const bounced = await tx.sentEmail.updateMany({ where: { recipient: failed, fromEmail: owner }, data: { status: "Bounced" } });
      if (bounced.count) await tx.suppressionRecord.upsert({ where: { email: failed }, create: { email: failed, reason: "Permanent bounce" }, update: {} });
    }
    if (complained && await tx.outreachRecipient.findUnique({ where: { email: complained } })) {
      await tx.suppressionRecord.upsert({ where: { email: complained }, create: { email: complained, reason: "Complaint" }, update: {} });
    }
    if (leadId) await tx.businessLead.updateMany({ where: { id: leadId, status: { in: ["New","Contacted","Sent","Prospect","Missing contact"] } }, data: { status: status === "Interested" ? "Interested" : "Replied" } });
    await tx.notification.create({ data: { title: leadId ? "Prospect reply" : "Unmatched incoming message", body: mail.subject } });
    return 1;
  });
}

interface IndexPage { messages?: { id: string }[]; nextPageToken?: string }
interface HistoryPage { historyId: string; nextPageToken?: string; history?: { messagesAdded?: {message:{id:string}}[] }[] }
async function synchronize(assertHeld: () => void) {
  const account = await db.gmailAccount.findUniqueOrThrow({ where: { id: accountId } });
  let cursor = account.historyId, page = "", added = 0;
  async function importIds(ids: string[]) {
    for (const id of new Set(ids)) {
      assertHeld();
      if (await db.emailMessage.findUnique({ where: { id }, select: { id: true } })) continue;
      let msg: GmailMessage;
      try { msg = await get<GmailMessage>("/messages/" + encodeURIComponent(id) + "?format=full"); }
      catch (error) { if (error instanceof GoogleError && error.status === 404) continue; throw error; }
      added += await saveIncoming(msg, account.email);
    }
  }
  if (cursor) {
    try {
      do {
        assertHeld();
        const query = new URLSearchParams({ startHistoryId: account.historyId!, historyTypes: "messageAdded", maxResults: "100" });
        if (page) query.set("pageToken", page);
        const result = await get<HistoryPage>("/history?" + query);
        await importIds(result.history?.flatMap(h => h.messagesAdded?.map(m => m.message.id) ?? []) ?? []);
        cursor = result.historyId;
        page = result.nextPageToken || "";
      } while (page);
    } catch (error) {
      if (!(error instanceof GoogleError && error.status === 404)) throw error;
      cursor = null; page = "";
    }
  }
  if (!cursor) {
    cursor = (await get<{ historyId: string }>("/profile")).historyId;
    const since = account.syncedAt ? "after:" + Math.floor(account.syncedAt.getTime() / 1000 - 86400) : "newer_than:30d";
    do {
      assertHeld();
      const query = new URLSearchParams({ q: since + " -in:sent -in:drafts", maxResults: "100" });
      if (page) query.set("pageToken", page);
      const result = await get<IndexPage>("/messages?" + query);
      await importIds(result.messages?.map(m => m.id) ?? []);
      page = result.nextPageToken || "";
    } while (page);
  }
  assertHeld();
  await db.gmailAccount.updateMany({ where: { id: accountId, email: account.email, historyId: account.historyId, token: { not: "" } }, data: { historyId: cursor, syncedAt: new Date() } });
  return { added };
}
export function syncGmail() {
  if(demoMode())return Promise.resolve({added:0,demo:true});
  return withLease("gmail-sync", assertHeld => synchronize(assertHeld), 120_000, "Gmail synchronization is already running. Try again shortly.");
}
