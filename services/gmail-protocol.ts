import { randomBytes, timingSafeEqual } from "node:crypto";
import { z } from "zod";
import {analyzeRules} from "./intelligence";

export interface OutgoingMessage {
  from: string;
  to: string;
  cc?: string | string[];
  bcc?: string | string[];
  replyTo?: string;
  subject: string;
  text: string;
  html?: string;
  messageId?: string;
}

export function validState(expected: string, received: string, expires: number) {
  const left = Buffer.from(expected);
  const right = Buffer.from(received);
  return expires > Date.now() && left.length > 0 && left.length === right.length && timingSafeEqual(left, right);
}

const email = z.email();
function addresses(input: string | string[]) {
  const values = Array.isArray(input) ? input : input.split(",");
  return values.map(value => email.parse(value.trim())).join(", ");
}

function mimePart(type: string, content: string) {
  const data = Buffer.from(content).toString("base64").match(/.{1,76}/g) ?? [];
  return [`Content-Type: ${type}; charset=UTF-8`, "Content-Transfer-Encoding: base64", "", ...data].join("\r\n");
}

export function encodeMessage(message: OutgoingMessage) {
  if (!message.subject.trim() || /[\x00-\x1f\x7f]/.test(message.subject) || message.subject.length > 250) throw new Error("Enter a single-line subject of up to 250 characters.");
  if (!message.text.trim()) throw new Error("The email body is empty.");
  const chunks: string[] = [];
  let chunk = "";
  for (const char of message.subject) {
    if (Buffer.byteLength(chunk + char) > 42) { chunks.push(chunk); chunk = ""; }
    chunk += char;
  }
  chunks.push(chunk);
  const subject = chunks.map(value => `=?UTF-8?B?${Buffer.from(value).toString("base64")}?=`).join("\r\n ");
  const headers = [`From: ${email.parse(message.from)}`, `To: ${email.parse(message.to)}`, `Subject: ${subject}`, "MIME-Version: 1.0", `Date: ${new Date().toUTCString()}`];
  if (message.messageId) {
    if (!/^<[a-zA-Z0-9._+-]+@[a-zA-Z0-9.-]+>$/.test(message.messageId)) throw new Error("Invalid message identifier.");
    headers.push(`Message-ID: ${message.messageId}`);
  }
  if (message.cc?.length) headers.push(`Cc: ${addresses(message.cc)}`);
  if (message.bcc?.length) headers.push(`Bcc: ${addresses(message.bcc)}`);
  if (message.replyTo) headers.push(`Reply-To: ${email.parse(message.replyTo)}`);
  if (message.html) {
    const boundary = randomBytes(18).toString("hex");
    headers.push(`Content-Type: multipart/alternative; boundary="${boundary}"`, "", `--${boundary}`, mimePart("text/plain", message.text), `--${boundary}`, mimePart("text/html", message.html), `--${boundary}--`);
  } else headers.push(mimePart("text/plain", message.text));
  return Buffer.from(headers.join("\r\n")).toString("base64url");
}

interface Part {
  mimeType?: string;
  filename?: string;
  parts?: Part[];
  headers?: { name: string; value: string }[];
  body?: { data?: string; size?: number; attachmentId?: string };
}
export interface GmailMessage {
  id: string;
  threadId: string;
  internalDate: string;
  labelIds?: string[];
  payload?: Part;
  snippet?: string;
}
export function senderAddress(header: string) {
  const addr = (header.match(/<([^<>]+)>\s*$/)?.[1] ?? header).trim().toLowerCase();
  return email.safeParse(addr).success ? addr : null;
}
export function parseMessage(message: GmailMessage) {
  const root = message.payload;
  const header = (key: string) => root?.headers?.find(h => h.name.toLowerCase() === key)?.value ?? "";
  const plain: string[] = [], rich: string[] = [], report: string[] = [];
  const attachments: { filename: string; type?: string; size: number }[] = [];
  function visit(part: Part) {
    if (part.filename || part.body?.attachmentId) {
      attachments.push({ filename: part.filename ?? "", type: part.mimeType, size: part.body?.size ?? 0 });
      return;
    }
    if (part.body?.data) {
      const text = Buffer.from(part.body.data, "base64url").toString("utf8");
      if (part.mimeType === "text/plain") plain.push(text);
      if (part.mimeType === "text/html") rich.push(text.replace(/<[^>]*>/g, " "));
      if (part.mimeType === "message/delivery-status" || part.mimeType === "message/feedback-report") report.push(text);
    }
    part.parts?.forEach(visit);
  }
  if (root) visit(root);
  const body = (plain.length ? plain : rich).join("\n") || message.snippet || "";
  return { subject: header("subject"), sender: header("from"), recipient: header("to"), from: senderAddress(header("from")), body, attachments, report: report.join("\n"), failed: senderAddress(header("x-failed-recipients")), date: new Date(Number(message.internalDate)) };
}

export function classifyReply(body: string) {
  return analyzeRules(body).category;
}
