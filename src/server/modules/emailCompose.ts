import "server-only";
import { formatDate } from "@/lib/dates";
import type { ComposeInput, DraftEdit, EmailDraft } from "@/lib/email-draft";
import { EMAIL_FONT } from "@/lib/email-style";
import { EMAIL_RE, splitEmails } from "@/lib/forms";
import type { SessionUser } from "@/lib/permissions";
import { todayIST } from "@/lib/dates";
import type { Dealer, EmailSection, EmailSettings, MailSender } from "@/lib/types";
import { RuleError } from "@/server/common";
import { getStore } from "@/server/store";
import { couriers, findCourier, followUpDateError, plainCourier } from "./courierDockets";
import { emailClosing, emailIntro, emailTotals, signatureNames, withoutRepeatedLines } from "./email";
import { buildSection, EMAIL_MODULE, EMAIL_MODULE_DEFS, isEmailModule, loadEmailRecords, type EmailModuleKey, type EmailRecord } from "./emailModules";

export const MAX_EMAILS_PER_SEND = 15;
export const MAX_RECORDS = 500;
const MAX_ADDRESSES = 25;

/** Validates a To / CC / BCC list: real addresses only, no header injection. */
export function parseAddresses(value: string, label: string, required = false): string {
  if (/[\r\n]/.test(value)) throw new RuleError(`${label} cannot contain line breaks.`);
  const list = [...new Set(splitEmails(value))];
  if (required && !list.length) throw new RuleError(`${label}: enter at least one email address.`);
  const bad = list.find((e) => !EMAIL_RE.test(e) || e.length > 254);
  if (bad) throw new RuleError(`${label}: "${bad}" is not a valid email address.`);
  if (list.length > MAX_ADDRESSES) throw new RuleError(`${label}: at most ${MAX_ADDRESSES} addresses.`);
  return list.join(", ");
}

const joinList = (...lists: string[]) => [...new Set(lists.flatMap((l) => splitEmails(l)))].join(", ");

/** Configured recipients of a module (claims share the claim recipients). */
export function moduleRecipients(settings: EmailSettings | undefined, m: EmailModuleKey): { to: string; cc: string } {
  if (!settings) return { to: "", cc: "" };
  const own = settings.modules?.[m];
  if (own?.to) return own;
  if (EMAIL_MODULE[m].claim) return { to: settings.toEmails ?? "", cc: settings.ccEmails ?? "" };
  return { to: "", cc: own?.cc ?? "" };
}

export interface EmailContent {
  intro: string;
  sections: EmailSection[];
  closing: string;
}

const esc = (v: string) => v.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
const FONT = EMAIL_FONT;
/** "₹ 1,000.00" never breaks after the symbol. */
const rupee = (v: string) => v.replace(/₹ /g, "₹\u00a0");

function paragraphs(text: string): string {
  return text
    .split(/\n\s*\n/)
    .map((p) => p.trim())
    .filter(Boolean)
    .map((p) => `<p style="${FONT}font-size:14px;line-height:1.55;margin:0 0 12px">${esc(rupee(p)).replace(/\n/g, "<br>")}</p>`)
    .join("\n");
}

/** The HTML email (every value escaped). The preview shows exactly this. */
export function renderEmailHtml(c: EmailContent): string {
  // every cell is centred both ways (client rule, same as the Excel sheets)
  const cell = `${FONT}border:1px solid #b8c2ce;padding:7px 8px;font-size:13px;line-height:1.35;text-align:center;vertical-align:middle;`;
  const th = `${cell}background:#e6edf6;color:#14304f;font-weight:600;`;
  const sections = c.sections
    .map((s) => {
      const td = (v: string, i: number, style = "", span = 1) =>
        `<td${span > 1 ? ` colspan="${span}"` : ""} align="center" valign="middle" style="${cell}${s.columns[i]?.num ? "white-space:nowrap;" : ""}${style}">${esc(rupee(v))}</td>`;
      const head = `<tr>${s.columns.map((col) => `<th align="center" valign="middle" style="${th}">${esc(col.label)}</th>`).join("")}</tr>`;
      const rows = s.rows
        .map((r) => {
          const bg = r.highlight ? "background:#fff7e6;" : "";
          return `<tr${bg ? ` style="${bg}"` : ""}>${r.cells.map((v, i) => td(v, i, bg)).join("")}</tr>`;
        })
        .join("");
      let total = "";
      if (s.total) {
        // "Total (n)" runs across the empty cells up to the first amount
        const next = s.total.findIndex((v, i) => i > 0 && v);
        const lead = next < 0 ? s.total.length : next;
        const bold = "background:#f3f6fa;font-weight:600;";
        total = `<tr style="background:#f3f6fa">${td(s.total[0], 0, bold, lead)}${s.total.slice(lead).map((v, k) => td(v, k + lead, bold)).join("")}</tr>`;
      }
      return `<h3 style="${FONT}font-size:16px;line-height:1.4;color:#14304f;margin:20px 0 4px">${esc(s.title)}</h3><p style="${FONT}font-size:13px;line-height:1.5;margin:0 0 8px;color:#3b4552">${esc(rupee(s.lead))}</p><div style="max-width:100%;overflow-x:auto;-webkit-overflow-scrolling:touch;margin:0 0 16px"><table class="em-t" cellpadding="0" cellspacing="0" style="border-collapse:collapse">${`<thead>${head}</thead><tbody>${rows}${total}</tbody>`}</table></div>`;
    })
    .join("\n");
  return `<div class="em" style="${FONT}color:#1f2933;max-width:1200px">\n${paragraphs(c.intro)}\n${sections}\n${paragraphs(withoutRepeatedLines(c.closing))}\n</div>`;
}

/** Plain-text version of the same email. */
export function renderEmailText(c: EmailContent): string {
  const lines: string[] = [c.intro.trim(), ""];
  for (const s of c.sections) {
    lines.push(s.title.toUpperCase(), s.lead);
    for (const r of s.rows) lines.push(r.cells.map((v, i) => `${s.columns[i]?.label}: ${v || "-"}`).join(" | "));
    if (s.total) lines.push(s.total.filter(Boolean).join(" | "));
    lines.push("");
  }
  lines.push(withoutRepeatedLines(c.closing.trim()));
  return lines.join("\n");
}

function listLabel(labels: string[]): string {
  return labels.length <= 1 ? labels.join("") : `${labels.slice(0, -1).join(", ")} and ${labels.at(-1)}`;
}

export function defaultTexts(dealer: Dealer, modules: EmailModuleKey[], records: EmailRecord[], senderName: string) {
  const claimsOnly = modules.every((m) => EMAIL_MODULE[m].claim);
  if (claimsOnly) {
    // the existing claim follow-up wording
    const totals = emailTotals(records.map((r) => r.claim!).filter(Boolean));
    return {
      subject: `Pending claim follow-up - ${dealer.name} - ${formatDate(todayIST())}`,
      intro: emailIntro(dealer.name, totals).join("\n\n"),
      closing: (() => {
        const [first, ...rest] = emailClosing(dealer.name, senderName);
        return `${first}\n\n${rest.join("\n")}`;
      })(),
    };
  }
  if (modules.length === 1 && modules[0] === "courier") {
    const courier = records[0]?.courier || "Courier";
    const one = records.length === 1;
    return {
      subject: `Delivery Status Follow-up - ${courier} - ${one ? `Docket ${records[0].reference}` : `${records.length} dockets`}`,
      intro: `Dear Sir / Madam,\n\nThe docket${one ? "" : "s"} below, sent by ${dealer.name} through ${courier}, ${one ? "is" : "are"} not delivered yet as per our records.`,
      closing: `Kindly share the latest delivery status and the expected delivery date.\n\nThanks & Regards,\n${signatureNames(senderName, dealer.name).join("\n")}`,
    };
  }
  return {
    subject: `Follow-up: ${listLabel(modules.map((m) => EMAIL_MODULE[m].label))} - ${dealer.name}`,
    intro: `Dear Sir / Madam,\n\nPlease find below the selected follow-up details from ${dealer.name}.`,
    closing: `Kindly review the above items and share an update.\n\nThanks & Regards,\n${signatureNames(senderName, dealer.name).join("\n")}`,
  };
}

export interface ComposedEmail {
  draft: EmailDraft;
  content: EmailContent;
  records: EmailRecord[];
  branchId: string;
}

/**
 * Re-reads the selected records on the server (scope, module rules, dealer) and
 * groups them by recipient: modules with the same configured To go in one email;
 * a module without recipients gets its own email (recipient entered by hand).
 */
export async function composeEmails(user: SessionUser, input: ComposeInput): Promise<{ dealer: Dealer; sender: MailSender | null; emails: ComposedEmail[] }> {
  const store = getStore();
  const dealerId = user.role === "SUPER_ADMIN" ? input.dealerId : user.dealerId ?? "";
  const dealer = dealerId ? await store.get("dealers", dealerId) : null;
  if (!dealer || !dealer.active) throw new RuleError("Select an active dealer.");
  const keys = [...new Set(input.keys.map(String))].slice(0, MAX_RECORDS + 1);
  if (!keys.length) throw new RuleError("Select at least one record.");
  if (keys.length > MAX_RECORDS) throw new RuleError(`Select at most ${MAX_RECORDS} records in one go.`);
  const modules = [...new Set(keys.map((k) => k.split(":")[0]))];
  if (!modules.every(isEmailModule)) throw new RuleError("Unknown module in the selection.");

  const sp = { dealer: user.role === "SUPER_ADMIN" ? dealer.id : undefined, branch: input.branch || undefined };
  const available = await loadEmailRecords(user, sp, modules as EmailModuleKey[]);
  const wanted = new Set(keys);
  const chosen = available.filter((r) => wanted.has(r.key) && r.dealerId === dealer.id);
  if (chosen.length !== keys.length) throw new RuleError("Some selected records are no longer open or are not available to you. Load the records again.");

  const [settings, sender] = await Promise.all([store.list("emailSettings", { dealerId: dealer.id }).then((l) => l[0]), store.list("mailSenders", { dealerId: dealer.id }).then((l) => l[0] ?? null)]);
  const senderName = sender?.senderName || dealer.name;

  // group modules by their configured To
  const groups = new Map<string, { modules: EmailModuleKey[]; to: string; cc: string; courier?: string }>();
  for (const def of EMAIL_MODULE_DEFS) {
    if (!chosen.some((r) => r.module === def.key)) continue;
    const rec = moduleRecipients(settings, def.key);
    if (def.key === "courier") {
      // one email per courier company, to its own address (else the module's recipient)
      const list = await couriers(dealer.id);
      for (const r of chosen) {
        if (r.module !== "courier") continue;
        const name = plainCourier(r.courier ?? "");
        groups.set(`courier:${name}`, { modules: ["courier"], to: findCourier(list, name)?.email || rec.to, cc: rec.cc, courier: name });
      }
      continue;
    }
    const to = splitEmails(rec.to).sort().join(", ");
    const key = to ? `to:${to}` : `manual:${def.key}`;
    const g = groups.get(key) ?? { modules: [], to, cc: "" };
    g.modules.push(def.key);
    g.cc = joinList(g.cc, rec.cc);
    groups.set(key, g);
  }
  if (groups.size > MAX_EMAILS_PER_SEND) throw new RuleError(`This selection makes ${groups.size} separate emails; send at most ${MAX_EMAILS_PER_SEND} at a time.`);

  const edits = new Map((input.edits ?? []).map((e) => [e.key, e]));
  const emails: ComposedEmail[] = [];
  for (const [key, g] of groups) {
    const records = chosen.filter((r) => g.modules.includes(r.module) && (g.courier === undefined || plainCourier(r.courier ?? "") === g.courier));
    const defaults = defaultTexts(dealer, g.modules, records, senderName);
    const e: DraftEdit | undefined = edits.get(key);
    const subject = (e?.subject ?? defaults.subject).replace(/[\r\n]+/g, " ").trim();
    if (!subject) throw new RuleError("Every email needs a subject.");
    if (subject.length > 200) throw new RuleError("The subject can be at most 200 characters.");
    const intro = (e?.intro ?? defaults.intro).slice(0, 4000);
    const closing = (e?.closing ?? defaults.closing).slice(0, 2000);
    const to = parseAddresses(e ? e.to : g.to, "To");
    const cc = parseAddresses(e ? e.cc : joinList(g.cc, sender?.defaultCc ?? ""), "CC");
    const bcc = parseAddresses(e ? e.bcc : sender?.defaultBcc ?? "", "BCC");
    const sections = g.modules.map((m) =>
      buildSection(
        EMAIL_MODULE[m],
        records.filter((r) => r.module === m),
      ),
    );
    const content = { intro, sections, closing };
    const nextFollowUpDate = g.courier === undefined ? "" : e?.nextFollowUpDate ?? "";
    const dateError = followUpDateError(nextFollowUpDate);
    if (dateError) throw new RuleError(dateError);
    const branches = new Set(records.map((r) => r.branchId));
    emails.push({
      draft: {
        key,
        to,
        cc,
        bcc,
        subject,
        intro,
        closing,
        nextFollowUpDate,
        followUpNote: g.courier === undefined ? "" : (e?.followUpNote ?? "").trim().slice(0, 500),
        modules: g.modules.map((m) => ({ key: m, label: EMAIL_MODULE[m].label, count: records.filter((r) => r.module === m).length })),
        records: records.length,
        configured: !!g.to,
        html: renderEmailHtml(content),
      },
      content,
      records,
      branchId: user.role === "BRANCH" ? user.branchId ?? "" : branches.size === 1 ? [...branches][0] : "",
    });
  }
  return { dealer, sender, emails };
}

/** A dealer's sender, if it may be used to send. */
export function usableSender(sender: MailSender | null): { ok: true; sender: MailSender } | { ok: false; error: string } {
  if (!sender || !sender.passwordEnc) return { ok: false, error: "This dealer has no sender email account yet. Super Admin sets it in Email Follow-up → Sender account." };
  if (!sender.enabled || sender.status === "Inactive") return { ok: false, error: "This dealer's sender email account is turned off. Super Admin can turn it on in Email Follow-up → Sender account." };
  if (sender.status === "Test Failed") return { ok: false, error: "The last test of this dealer's sender email account failed. Super Admin must fix it and send a test email first." };
  return { ok: true, sender };
}
