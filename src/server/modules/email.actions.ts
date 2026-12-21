"use server";

import { revalidatePath } from "next/cache";
import { unstable_rethrow } from "next/navigation";
import type { ActionState } from "@/lib/action-state";
import type { ComposeInput, ComposeResult, SendOutcome, SendResult } from "@/lib/email-draft";
import { EMAIL_RE } from "@/lib/forms";
import { roleLabel, type SessionUser } from "@/lib/permissions";
import type { Dealer, EmailLog, EmailLogClaim, MailSender } from "@/lib/types";
import { AccessError, assertModule } from "@/server/auth/dal";
import { audit, changedFields } from "@/server/audit";
import { guarded, parseForm, RuleError } from "@/server/common";
import { sendMail } from "@/server/mail/smtp";
import { encryptSecret, MailKeyError } from "@/server/mail/secret";
import { ScopeError, userCanSee } from "@/server/scope";
import { getStore } from "@/server/store";
import { canEditEmailSettings, canSeeEmailLog, emailClosing, emailIntro, emailTotals, withClaimDetails } from "./email";
import { followUpDateError } from "./courierDockets";
import { composeEmails, parseAddresses, renderEmailHtml, renderEmailText, usableSender, type EmailContent } from "./emailCompose";
import { claimSection, followUpSections, recipientSections, RECIPIENT_MODULES, senderSections } from "./emailModules";

function resolveDealerId(user: SessionUser, requested: string): string {
  if (user.role === "SUPER_ADMIN") {
    if (!requested) throw new RuleError("Select the dealer first.");
    return requested;
  }
  return user.dealerId ?? "";
}

function errorText(e: unknown): string {
  unstable_rethrow(e);
  if (e instanceof AccessError || e instanceof ScopeError || e instanceof RuleError || e instanceof MailKeyError) return e.message;
  console.error(e);
  return "Something went wrong. Please try again.";
}

// ---------------------------------------------------------------------------
// Module recipients (dealer Admin or Super Admin)
// ---------------------------------------------------------------------------

export async function saveEmailSettingsAction(dealerIdInput: string, _prev: ActionState, formData: FormData): Promise<ActionState> {
  return guarded(async () => {
    const user = await assertModule("emailFollowups");
    if (!canEditEmailSettings(user)) throw new RuleError("Only Super Admin or the dealer's Admin login can change email recipients.");
    const dealerId = resolveDealerId(user, dealerIdInput);
    const store = getStore();
    const dealer = await store.get("dealers", dealerId);
    if (!dealer) throw new RuleError("Dealer not found.");
    const parsed = parseForm(recipientSections, formData);
    if ("state" in parsed) return parsed.state;
    const v = parsed.values;
    const modules: Record<string, { to: string; cc: string }> = {};
    for (const m of RECIPIENT_MODULES) if (v[`to_${m.key}`] || v[`cc_${m.key}`]) modules[m.key] = { to: v[`to_${m.key}`] ?? "", cc: v[`cc_${m.key}`] ?? "" };
    const data = { toEmails: v.toEmails ?? "", ccEmails: v.ccEmails ?? "", modules, courierReminderDays: Math.round(Number(v.courierReminderDays || 0)) };
    const existing = (await store.list("emailSettings", { dealerId }))[0];
    if (existing) await store.update("emailSettings", existing.id, data);
    else await store.create("emailSettings", { dealerId, ...data });
    const summary = [`Docket reminder: ${data.courierReminderDays ? `${data.courierReminderDays} days` : "off"}`, `Claims: ${data.toEmails || "none"}`, ...Object.entries(modules).map(([k, r]) => `${k}: ${r.to || "none"}`)].join("; ");
    await audit(user, "update", "email settings", dealerId, `${dealer.code}: ${summary}`.slice(0, 900), { dealerId, branchId: "" });
    return { ok: true, message: "Email recipients saved." };
  });
}

// ---------------------------------------------------------------------------
// Dealer sender account (Super Admin only)
// ---------------------------------------------------------------------------

async function superAdminDealer(dealerId: string): Promise<{ user: SessionUser; dealer: Dealer; sender: MailSender | null }> {
  const user = await assertModule("emailFollowups");
  if (user.role !== "SUPER_ADMIN") throw new AccessError("Only Super Admin can change a dealer's sender email account.");
  const store = getStore();
  const dealer = dealerId ? await store.get("dealers", dealerId) : null;
  if (!dealer) throw new RuleError("Select the dealer first.");
  const sender = (await store.list("mailSenders", { dealerId: dealer.id }))[0] ?? null;
  return { user, dealer, sender };
}

export async function saveSenderAction(dealerId: string, _prev: ActionState, formData: FormData): Promise<ActionState> {
  return guarded(async () => {
    const { user, dealer, sender } = await superAdminDealer(dealerId);
    const parsed = parseForm(senderSections(!!sender?.passwordEnc), formData);
    if ("state" in parsed) return parsed.state;
    const v = parsed.values;
    const port = Number(v.port);
    if (!Number.isInteger(port) || port < 1 || port > 65535) return { error: "Please correct the highlighted fields.", fieldErrors: { port: "Enter a port between 1 and 65535." } };
    if (!/^[A-Za-z0-9.-]{3,253}$/.test(v.host)) return { error: "Please correct the highlighted fields.", fieldErrors: { host: "Enter the SMTP host name, e.g. smtp.example.com." } };
    // the two standard ports only work with their own encryption mode
    if (port === 587 && v.encryption === "SSL/TLS")
      return { error: "Port 587 needs STARTTLS. Choose Encryption: STARTTLS, or use port 465 for SSL/TLS.", fieldErrors: { encryption: "Port 587 uses STARTTLS.", port: "Use 465 for SSL/TLS." } };
    if (port === 465 && v.encryption === "STARTTLS")
      return { error: "Port 465 needs SSL/TLS. Choose Encryption: SSL/TLS, or use port 587 for STARTTLS.", fieldErrors: { encryption: "Port 465 uses SSL/TLS.", port: "Use 587 for STARTTLS." } };
    const password = String(formData.get("password") ?? "");
    if (!sender?.passwordEnc && !password) return { error: "Please correct the highlighted fields.", fieldErrors: { password: "Enter the SMTP password or app password." } };
    const store = getStore();
    const patch = {
      senderName: v.senderName,
      senderEmail: v.senderEmail,
      host: v.host.toLowerCase(),
      port,
      username: v.username,
      encryption: v.encryption as MailSender["encryption"],
      defaultCc: v.defaultCc ?? "",
      defaultBcc: v.defaultBcc ?? "",
      updatedBy: user.username,
      ...(password ? { passwordEnc: encryptSecret(password) } : {}),
    };
    // which fields changed (never the password value itself)
    const changed = sender
      ? (Object.keys(patch) as (keyof typeof patch)[]).filter((k) => k !== "updatedBy" && k !== "passwordEnc" && String(sender[k as keyof MailSender] ?? "") !== String(patch[k] ?? ""))
      : ["new account"];
    if (password) changed.push("password" as never);
    // settings changed: they must be tested again before the account is shown as Active
    if (sender) await store.update("mailSenders", sender.id, { ...patch, status: sender.enabled ? "Configured" : "Inactive" });
    else await store.create("mailSenders", { dealerId: dealer.id, ...patch, passwordEnc: patch.passwordEnc ?? "", enabled: true, status: "Configured", testedAt: "", testResult: "" });
    await audit(user, "update", "email sender", dealer.id, `${dealer.code}: sender ${v.senderEmail} via ${patch.host}:${port}; changed ${changed.join(", ") || "nothing"}`, { dealerId: dealer.id, branchId: "" });
    return { ok: true, message: "Sender account saved. Send a test email to check it." };
  });
}

export async function testSenderAction(dealerId: string, _prev: ActionState, formData: FormData): Promise<ActionState> {
  return guarded(async () => {
    const { user, dealer, sender } = await superAdminDealer(dealerId);
    if (!sender?.passwordEnc) throw new RuleError("Save the sender account first.");
    const to = String(formData.get("testTo") ?? "").trim().toLowerCase();
    if (!EMAIL_RE.test(to)) return { error: "Please correct the highlighted fields.", fieldErrors: { testTo: "Enter a valid email address." } };
    const content: EmailContent = {
      intro: `This is a test email from the Automotive Dealer Vantage DMS.\n\nIt confirms that follow-up emails of ${dealer.name} can be sent from ${sender.senderEmail}.`,
      sections: [],
      closing: "No reply is needed.",
    };
    const res = await sendMail(sender, { to, subject: `Test email - ${dealer.name}`, html: renderEmailHtml(content), text: renderEmailText(content) });
    const now = new Date().toISOString();
    await getStore().update("mailSenders", sender.id, {
      testedAt: now,
      testResult: res.ok ? `Test email sent to ${to}.` : res.error,
      status: res.ok ? (sender.enabled ? "Active" : "Inactive") : "Test Failed",
    });
    await audit(user, "email", "email sender", dealer.id, `${dealer.code}: test email to ${to}: ${res.ok ? "sent" : `failed (${res.error})`}`, { dealerId: dealer.id, branchId: "" });
    return res.ok ? { ok: true, message: `Test email sent to ${to}. The sender account is ${sender.enabled ? "Active" : "saved but turned off"}.` } : { error: `Test failed: ${res.error}` };
  });
}

export async function setSenderEnabledAction(dealerId: string, enabled: boolean): Promise<ActionState> {
  return guarded(async () => {
    const { user, dealer, sender } = await superAdminDealer(dealerId);
    if (!sender) throw new RuleError("Save the sender account first.");
    const status: MailSender["status"] = !enabled ? "Inactive" : sender.testResult && sender.status !== "Test Failed" && sender.testedAt ? "Active" : sender.status === "Test Failed" ? "Test Failed" : "Configured";
    await getStore().update("mailSenders", sender.id, { enabled, status, updatedBy: user.username });
    await audit(user, "status", "email sender", dealer.id, `${dealer.code}: sender ${enabled ? "turned on" : "turned off"}`, { dealerId: dealer.id, branchId: "" });
    return { ok: true, message: enabled ? "Sender account turned on." : "Sender account turned off. No emails are sent for this dealer until it is turned on." };
  });
}

// ---------------------------------------------------------------------------
// Compose, preview and send
// ---------------------------------------------------------------------------

/** Builds the emails for the selected records (nothing is saved or sent). */
export async function prepareEmailsAction(input: ComposeInput): Promise<ComposeResult> {
  try {
    const user = await assertModule("emailFollowups");
    const { sender, emails } = await composeEmails(user, input);
    return { ok: true, drafts: emails.map((e) => e.draft), sender: sender ? `${sender.senderName} <${sender.senderEmail}>` : "" };
  } catch (e) {
    return { ok: false, error: errorText(e) };
  }
}

interface LogContent {
  dealer: Dealer;
  branchId: string;
  to: string;
  cc: string;
  bcc: string;
  subject: string;
  content: EmailContent;
  modules: string[];
  records: NonNullable<EmailLog["records"]>;
  claims: EmailLogClaim[];
  requestId: string;
  groupKey: string;
  resentFrom?: string;
  nextFollowUpDate?: string;
  followUpNote?: string;
}

/** Saves the email as Pending, sends it, then marks it Sent or Failed. */
async function sendAndLog(user: SessionUser, sender: MailSender, e: LogContent): Promise<SendOutcome> {
  const store = getStore();
  const totals = emailTotals(e.claims);
  const log = await store.create("emailLogs", {
    dealerId: e.dealer.id,
    branchId: e.branchId,
    sentBy: user.username,
    sentByRole: roleLabel(user),
    toEmails: e.to,
    ccEmails: e.cc,
    bccEmails: e.bcc,
    subject: e.subject,
    note: "",
    claims: e.claims,
    totalPending: totals.pendingValue,
    totalValue: totals.totalValue,
    preSettlementValue: totals.preSettlementValue,
    status: "Pending",
    error: "",
    modules: e.modules,
    records: e.records,
    sections: e.content.sections,
    intro: e.content.intro,
    closing: e.content.closing,
    senderName: sender.senderName,
    senderEmail: sender.senderEmail,
    requestId: e.requestId,
    groupKey: e.groupKey,
    ...(e.resentFrom ? { resentFrom: e.resentFrom } : {}),
    ...(e.modules.includes("courier") ? { hasDockets: true, nextFollowUpDate: e.nextFollowUpDate ?? "", followUpNote: e.followUpNote ?? "", followUpResponse: "" } : {}),
  });
  const res = await sendMail(sender, { to: e.to, cc: e.cc, bcc: e.bcc, subject: e.subject, html: renderEmailHtml(e.content), text: renderEmailText(e.content) });
  const now = new Date().toISOString();
  await store.update("emailLogs", log.id, res.ok ? { status: "Sent", sentAt: now, messageId: res.messageId.slice(0, 300), error: res.note ?? "" } : { status: "Failed", error: res.error });
  await audit(
    user,
    "email",
    "follow-up email",
    log.id,
    `${res.ok ? "Sent" : "Failed"}: ${e.modules.join(", ")} (${e.records.length} record(s)) to ${e.to}${e.cc ? `; CC ${e.cc}` : ""}${e.bcc ? `; BCC ${e.bcc}` : ""}${e.nextFollowUpDate ? `; next follow-up ${e.nextFollowUpDate}` : ""}${res.ok ? "" : `: ${res.error}`}`.slice(0, 900),
    { dealerId: e.dealer.id, branchId: e.branchId },
  );
  return { key: e.groupKey, to: e.to, subject: e.subject, status: res.ok ? "Sent" : "Failed", error: res.ok ? "" : res.error, logId: log.id };
}

/** Sends the prepared emails. A repeated request (same request id) never sends again. */
export async function sendEmailsAction(input: ComposeInput & { requestId: string }): Promise<SendResult> {
  try {
    const user = await assertModule("emailFollowups");
    if (!/^[A-Za-z0-9-]{16,64}$/.test(input.requestId ?? "")) throw new RuleError("Prepare the emails again before sending.");
    const store = getStore();
    const dealerId = user.role === "SUPER_ADMIN" ? input.dealerId : user.dealerId ?? "";
    const earlier = dealerId ? await store.list("emailLogs", { dealerId, requestId: input.requestId }) : [];
    if (earlier.length) {
      return {
        ok: true,
        repeated: true,
        results: earlier.map((l) => ({ key: l.groupKey ?? l.id, to: l.toEmails, subject: l.subject, status: l.status === "Sent" ? "Sent" : "Failed", error: l.status === "Sent" ? "" : l.error || l.status, logId: l.id })),
      };
    }
    const { dealer, sender, emails } = await composeEmails(user, input);
    const usable = usableSender(sender);
    if (!usable.ok) throw new RuleError(usable.error);
    for (const e of emails) if (!e.draft.to) throw new RuleError(`Enter the To address for "${e.draft.subject}" (${e.draft.modules.map((m) => m.label).join(", ")}). No recipient is set for this module.`);
    const results: SendOutcome[] = [];
    for (const e of emails) {
      results.push(
        await sendAndLog(user, usable.sender, {
          dealer,
          branchId: e.branchId,
          to: e.draft.to,
          cc: e.draft.cc,
          bcc: e.draft.bcc,
          subject: e.draft.subject,
          content: e.content,
          modules: e.draft.modules.map((m) => m.key),
          records: e.records.map((r) => ({ module: r.module, id: r.id, reference: r.reference, branchId: r.branchId })),
          claims: e.records.flatMap((r) => (r.claim ? [r.claim] : [])),
          requestId: input.requestId,
          groupKey: e.draft.key,
          nextFollowUpDate: e.draft.nextFollowUpDate,
          followUpNote: e.draft.followUpNote,
        }),
      );
    }
    revalidatePath("/email-followups", "layout");
    return { ok: true, results, repeated: false };
  } catch (e) {
    return { ok: false, error: errorText(e) };
  }
}

/** Next follow-up date, note and the reply received for a courier docket email (the sent email itself never changes). */
export async function saveFollowUpAction(id: string, _prev: ActionState, formData: FormData): Promise<ActionState> {
  return guarded(async () => {
    const user = await assertModule("emailFollowups");
    const store = getStore();
    const log = await store.get("emailLogs", id);
    if (!log || !userCanSee(user, log) || !canSeeEmailLog(user, log) || !log.hasDockets) throw new RuleError("Email not found.");
    const parsed = parseForm(followUpSections, formData);
    if ("state" in parsed) return parsed.state;
    const v = parsed.values;
    const dateError = v.nextFollowUpDate !== (log.nextFollowUpDate ?? "") ? followUpDateError(v.nextFollowUpDate) : "";
    if (dateError) return { error: "Please correct the highlighted fields.", fieldErrors: { nextFollowUpDate: dateError } };
    const next = { nextFollowUpDate: v.nextFollowUpDate, followUpNote: v.followUpNote, followUpResponse: v.followUpResponse };
    await store.update("emailLogs", id, next);
    await audit(user, "update", "follow-up email", id, changedFields(log, next, { nextFollowUpDate: "Next follow-up", followUpNote: "Remarks", followUpResponse: "Response" }), { dealerId: log.dealerId, branchId: log.branchId });
    return { ok: true, message: "Follow-up saved." };
  });
}

/** Sends a saved email again (a new history entry; the old one is kept as it was). */
export async function resendEmailAction(id: string, requestId: string, confirmSent: boolean): Promise<ActionState> {
  return guarded(async () => {
    const user = await assertModule("emailFollowups");
    const store = getStore();
    const log = await store.get("emailLogs", id);
    if (!log || !userCanSee(user, log) || !canSeeEmailLog(user, log)) throw new RuleError("Email not found.");
    if (log.status === "Pending") throw new RuleError("This email is still being sent.");
    if (log.status === "Sent" && !confirmSent) throw new RuleError("This email was already sent. Confirm to send it again.");
    if (!/^[A-Za-z0-9-]{16,64}$/.test(requestId)) throw new RuleError("Reload the page and try again.");
    const again = await store.list("emailLogs", { dealerId: log.dealerId, requestId });
    if (again.length) return { ok: true, message: `Already sent again (${again[0].status}).`, data: { logId: again[0].id } };
    const dealer = await store.get("dealers", log.dealerId);
    if (!dealer) throw new RuleError("Dealer not found.");
    const sender = (await store.list("mailSenders", { dealerId: dealer.id }))[0] ?? null;
    const usable = usableSender(sender);
    if (!usable.ok) throw new RuleError(usable.error);
    let content: EmailContent;
    let claims = log.claims;
    if (log.sections) content = { intro: log.intro ?? "", sections: log.sections, closing: log.closing ?? "" };
    else {
      // an older claim email (prepared before sending was connected)
      claims = await withClaimDetails(log.claims);
      const totals = emailTotals(claims);
      const [first, ...rest] = emailClosing(dealer.name, usable.sender.senderName || log.sentBy);
      content = {
        intro: [...emailIntro(dealer.name, totals), ...(log.note ? [log.note] : [])].join("\n\n"),
        sections: (["Warranty", "FSC", "Other"] as const).map((m) => claims.filter((c) => c.module === m)).filter((l) => l.length).map((l) => claimSection(l)),
        closing: `${first}\n\n${rest.join("\n")}`,
      };
    }
    const out = await sendAndLog(user, usable.sender, {
      dealer,
      branchId: log.branchId,
      to: parseAddresses(log.toEmails, "To", true),
      cc: parseAddresses(log.ccEmails ?? "", "CC"),
      bcc: parseAddresses(log.bccEmails ?? "", "BCC"),
      subject: log.subject,
      content,
      modules: log.modules ?? [...new Set(claims.map((c) => ({ Warranty: "warranty", FSC: "fsc", Other: "other" })[c.module]))],
      records: log.records ?? claims.map((c) => ({ module: ({ Warranty: "warranty", FSC: "fsc", Other: "other" } as const)[c.module], id: c.id, reference: c.number, branchId: log.branchId })),
      claims,
      requestId,
      groupKey: log.groupKey ?? "resend",
      resentFrom: log.id,
      nextFollowUpDate: log.nextFollowUpDate,
      followUpNote: log.followUpNote,
    });
    return out.status === "Sent" ? { ok: true, message: `${log.status === "Queued" ? "Sent" : "Sent again"} to ${out.to}. It is saved as a new entry in the history.`, data: { logId: out.logId } } : { error: `Sending failed: ${out.error}`, data: { logId: out.logId } };
  });
}
