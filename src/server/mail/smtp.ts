import "server-only";
import nodemailer from "nodemailer";
import { emailDocument } from "@/lib/email-style";
import type { MailSender } from "@/lib/types";
import { decryptSecret, MailKeyError } from "./secret";

export interface OutgoingMail {
  to: string;
  cc?: string;
  bcc?: string;
  subject: string;
  html: string;
  text: string;
}

export type SendResult = { ok: true; messageId: string; note?: string } | { ok: false; error: string };

/** Clear message for a failed send, without passwords, usernames or server internals. */
export function mailError(e: unknown): string {
  if (e instanceof MailKeyError) return e.message;
  const err = e as { code?: string; responseCode?: number; message?: string };
  const code = err?.code ?? "";
  const rc = err?.responseCode ?? 0;
  if (code === "EAUTH" || rc === 535 || rc === 534) return "The mail server refused the login. Check the SMTP username and password (many providers need an app password).";
  if (code === "EDNS" || /ENOTFOUND|EAI_AGAIN/.test(err.message ?? "")) return "The SMTP host name was not found. Check the SMTP host.";
  if (/ECONNREFUSED/.test(err.message ?? "") || code === "ECONNREFUSED") return "The mail server refused the connection. Check the SMTP host, port and encryption mode.";
  if (/certificate|self[- ]signed|CERT_/i.test(err.message ?? "")) return "The mail server's security certificate is not valid, so the email was not sent. Check the SMTP host.";
  if (/wrong version number|ssl3_get_record|tls/i.test(err.message ?? "")) return "Secure connection failed. Check the encryption mode (SSL/TLS is usually port 465, STARTTLS port 587).";
  if (code === "EENVELOPE" || rc === 550 || rc === 553 || rc === 501) return "The mail server rejected a sender or recipient address.";
  if (rc >= 400) return `The mail server rejected the email (code ${rc}).`;
  if (code === "ETIMEDOUT" || code === "ECONNECTION" || /timeout/i.test(err.message ?? "")) return "Could not connect to the mail server in time. Check the SMTP host and port.";
  if (err?.message && err.message.startsWith("The saved SMTP password")) return err.message;
  return "The email could not be sent. Check the sender account settings and try again.";
}

function transport(sender: MailSender) {
  const ssl = sender.encryption === "SSL/TLS";
  return nodemailer.createTransport({
    host: sender.host,
    port: sender.port,
    secure: ssl,
    requireTLS: !ssl, // STARTTLS must be offered; plain text is never used
    auth: { user: sender.username, pass: decryptSecret(sender.passwordEnc) },
    connectionTimeout: 15_000,
    greetingTimeout: 15_000,
    socketTimeout: 30_000,
    tls: { minVersion: "TLSv1.2" }, // certificates are always verified
  });
}

const fromOf = (s: MailSender) => ({ name: s.senderName || s.senderEmail, address: s.senderEmail });

export async function sendMail(sender: MailSender, mail: OutgoingMail): Promise<SendResult> {
  try {
    const t = transport(sender);
    const info = await t.sendMail({ from: fromOf(sender), to: mail.to, cc: mail.cc || undefined, bcc: mail.bcc || undefined, subject: mail.subject, html: emailDocument(mail.html), text: mail.text });
    t.close();
    const addr = (a: unknown) => (typeof a === "string" ? a : ((a as { address?: string })?.address ?? "")).toLowerCase();
    const rejected = (info.rejected ?? []).map(addr);
    const toList = mail.to.split(",").map((x) => x.trim().toLowerCase());
    const toRejected = rejected.filter((r) => toList.includes(r));
    // a refused To address means the email did not reach its recipient
    if (toRejected.length || !(info.accepted ?? []).length) return { ok: false, error: `The mail server refused ${toRejected.length ? toRejected.join(", ") : "every recipient"}.` };
    return { ok: true, messageId: String(info.messageId ?? ""), ...(rejected.length ? { note: `Not delivered to: ${rejected.join(", ")}` } : {}) };
  } catch (e) {
    return { ok: false, error: mailError(e) };
  }
}
