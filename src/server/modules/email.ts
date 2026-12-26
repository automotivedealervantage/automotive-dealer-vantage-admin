import "server-only";
import { formatDate, todayIST } from "@/lib/dates";
import { money, round2 } from "@/lib/format";
import { canAccess, otherClaimDepartmentFilter, type ModuleKey, type SessionUser } from "@/lib/permissions";
import { claimPending } from "@/lib/rules";
import type { Column, Row } from "@/lib/table";
import type { EmailLog, EmailLogClaim } from "@/lib/types";
import { dateFilter, loadScoped, matches, type SP } from "@/server/common";
import { nameMaps } from "@/server/scope";
import { getStore } from "@/server/store";
import { DOCKET_SOURCES, parseDocketId } from "./courierDockets";

export function canEditEmailSettings(user: SessionUser): boolean {
  return user.role === "SUPER_ADMIN" || (user.role === "DEALER" && user.department === "ADMIN");
}

export interface PendingClaim extends EmailLogClaim {
  date: string;
  branchId: string;
  branch: string;
  detail: string;
}

export const PRE_SETTLEMENT_REMARK = "Request for Pre-Settlement";

/** Remark printed against a claim in the follow-up email. */
function claimRemark(status: string, preSettlement: boolean, holdReason = ""): string {
  if (preSettlement) return PRE_SETTLEMENT_REMARK;
  if (status === "Partially Credited") return "Request for balance credit";
  if (status === "Hold") return `On hold${holdReason ? `: ${holdReason}` : ""}. Request to release`;
  return "Request for credit";
}

/** Claims with a pending value that the user may include in a follow-up email. */
export async function pendingClaims(user: SessionUser, sp: SP): Promise<PendingClaim[]> {
  const names = await nameMaps();
  const out: PendingClaim[] = [];
  if (canAccess(user, "warranty") || canAccess(user, "fsc")) {
    const { rows } = await loadScoped(user, "claims", sp);
    for (const c of rows) {
      if (!canAccess(user, c.claimType === "Warranty" ? "warranty" : "fsc")) continue;
      const pending = claimPending(c.claimValue, c.creditValue, c.rejectionValue);
      if (pending <= 0 || c.status === "Rejected") continue;
      const preSettlement = c.deliveryStatus === "On The Way";
      out.push({
        module: c.claimType,
        id: c.id,
        number: c.invoiceNo,
        claimValue: c.claimValue,
        creditValue: c.creditValue,
        rejectionValue: c.rejectionValue,
        pendingValue: pending,
        date: c.invoiceDate,
        branchId: c.branchId,
        branch: names.branch.get(c.branchId) ?? "",
        detail: `${c.status} · ${c.deliveryStatus}${c.sapRsoNo ? ` · RSO ${c.sapRsoNo}` : ""}`,
        claimType: c.claimType,
        sapRsoNo: c.sapRsoNo,
        lrNo: c.lrNo,
        lrDate: c.lrDate,
        courierName: c.courierName,
        deliveryStatus: c.deliveryStatus,
        status: c.status,
        preSettlement,
        remark: claimRemark(c.status, preSettlement, c.holdReason),
      });
    }
  }
  if (canAccess(user, "otherClaims")) {
    const dept = otherClaimDepartmentFilter(user);
    const { rows } = await loadScoped(user, "otherClaims", sp);
    for (const c of rows) {
      if (dept && c.claimDepartment !== dept) continue;
      if (c.claimSent !== "Yes") continue; // only claims already sent to the company are followed up
      const pending = claimPending(c.claimValue, c.creditValue, c.rejectionValue);
      if (pending <= 0) continue;
      out.push({
        module: "Other",
        id: c.id,
        number: c.documentsNo || c.claimType,
        claimValue: c.claimValue,
        creditValue: c.creditValue,
        rejectionValue: c.rejectionValue,
        pendingValue: pending,
        date: c.claimSentDate || c.claimDate,
        branchId: c.branchId,
        branch: names.branch.get(c.branchId) ?? "",
        detail: `${c.claimType} (${c.claimDepartment})`,
        claimType: `${c.claimType}${c.claimDescription ? ` - ${c.claimDescription}` : ""}`.slice(0, 160),
        status: c.creditValue > 0 ? "Partially Credited" : "Pending",
        preSettlement: false,
        remark: claimRemark(c.creditValue > 0 ? "Partially Credited" : "Pending", false),
      });
    }
  }
  return out
    .filter((c) => !sp.module || c.module === sp.module)
    .filter((c) => dateFilter(sp, c.date))
    .filter((c) => matches(sp.q, c.number, c.detail))
    .sort((a, b) => a.date.localeCompare(b.date));
}

/**
 * Emails prepared before full details were stored keep only amounts. Their
 * details (dates, courier, delivery, remark) are read from the claims as they
 * are now; amounts stay as they were when the email was prepared.
 */
export async function withClaimDetails(claims: EmailLogClaim[]): Promise<EmailLogClaim[]> {
  const missing = claims.filter((c) => c.date === undefined);
  if (!missing.length) return claims;
  const store = getStore();
  const [main, other, names] = await Promise.all([
    store.getMany("claims", missing.filter((c) => c.module !== "Other").map((c) => c.id)),
    store.getMany("otherClaims", missing.filter((c) => c.module === "Other").map((c) => c.id)),
    nameMaps(),
  ]);
  return claims.map((c) => {
    if (c.date !== undefined) return c;
    if (c.module === "Other") {
      const o = other.get(c.id);
      if (!o) return c;
      const status = o.creditValue > 0 ? "Partially Credited" : "Pending";
      return { ...c, date: o.claimSentDate || o.claimDate, branch: names.branch.get(o.branchId) ?? "", claimType: o.claimType, status, preSettlement: false, remark: claimRemark(status, false) };
    }
    const m = main.get(c.id);
    if (!m) return c;
    const preSettlement = m.deliveryStatus === "On The Way";
    return {
      ...c,
      date: m.invoiceDate,
      branch: names.branch.get(m.branchId) ?? "",
      claimType: m.claimType,
      sapRsoNo: m.sapRsoNo,
      lrNo: m.lrNo,
      lrDate: m.lrDate,
      courierName: m.courierName,
      deliveryStatus: m.deliveryStatus,
      status: m.status,
      preSettlement,
      remark: claimRemark(m.status, preSettlement, m.holdReason),
    };
  });
}

export const EMAIL_MODULES: { module: EmailLogClaim["module"]; title: string }[] = [
  { module: "Warranty", title: "Warranty claims" },
  { module: "FSC", title: "FSC claims" },
  { module: "Other", title: "Other claims" },
];

export interface EmailTotals {
  count: number;
  totalValue: number;
  pendingValue: number;
  preSettlementValue: number;
}

export function emailTotals(claims: EmailLogClaim[]): EmailTotals {
  const sum = (f: (c: EmailLogClaim) => number) => round2(claims.reduce((t, c) => t + f(c), 0));
  return {
    count: claims.length,
    totalValue: sum((c) => c.claimValue),
    pendingValue: sum((c) => c.pendingValue),
    preSettlementValue: sum((c) => (c.preSettlement ? c.pendingValue : 0)),
  };
}

/** One table per module, in a fixed order; modules without claims are left out. */
export function emailGroups(claims: EmailLogClaim[]) {
  return EMAIL_MODULES.map((m) => {
    const list = claims.filter((c) => c.module === m.module);
    return { ...m, claims: list, totals: emailTotals(list) };
  }).filter((g) => g.claims.length);
}

export interface EmailColumn {
  label: string;
  value: (c: EmailLogClaim, i: number) => string;
  num?: boolean;
}

/** Columns of a module's table (Warranty / FSC carry courier and delivery details). */
export function emailColumns(module: EmailLogClaim["module"]): EmailColumn[] {
  const d = (v?: string) => (v ? formatDate(v) : "");
  const head: EmailColumn[] = [
    { label: "S.No", value: (_c, i) => String(i + 1) },
    { label: module === "Other" ? "Document no." : "Claim / Ref no.", value: (c) => c.number },
    { label: module === "Other" ? "Sent date" : "Claim date", value: (c) => d(c.date) },
    { label: "Branch", value: (c) => c.branch ?? "" },
  ];
  const courier: EmailColumn[] =
    module === "Other"
      ? [{ label: "Claim type", value: (c) => c.claimType ?? "" }]
      : [
          { label: "SAP RSO no.", value: (c) => c.sapRsoNo ?? "" },
          { label: "LR no.", value: (c) => c.lrNo ?? "" },
          { label: "LR date", value: (c) => d(c.lrDate) },
          { label: "Courier", value: (c) => c.courierName ?? "" },
          { label: "Delivery status", value: (c) => c.deliveryStatus ?? "" },
        ];
  const values: EmailColumn[] = [
    { label: "Claim value", value: (c) => money(c.claimValue), num: true },
    { label: "Credited", value: (c) => money(c.creditValue), num: true },
    { label: "Rejected", value: (c) => money(c.rejectionValue), num: true },
    { label: "Pending value", value: (c) => money(c.pendingValue), num: true },
    { label: "Remark", value: (c) => c.remark ?? "" },
  ];
  return [...head, ...courier, ...values];
}

export function emailIntro(dealerName: string, totals: EmailTotals): string[] {
  return [
    "Dear Sir / Madam,",
    `Greetings from ${dealerName}.`,
    `Please find below the module-wise details of our ${totals.count} pending claim${totals.count === 1 ? "" : "s"}. We request you to kindly arrange the credit of the pending value at the earliest.`,
    ...(totals.preSettlementValue > 0
      ? [`Claims marked "${PRE_SETTLEMENT_REMARK}" are on the way to you. We request pre-settlement of their value (${money(totals.preSettlementValue)}) without waiting for the documents to reach.`]
      : []),
  ];
}

const plainName = (v: string) => v.toLowerCase().replace(/[^\p{L}\p{N}]/gu, "");
const sameName = (a: string, b: string) => plainName(a) !== "" && plainName(a) === plainName(b);

/** Names under "Thanks & Regards": one line when the sender name is the dealer name. */
export function signatureNames(sender: string, dealerName: string): string[] {
  return !sender.trim() || sameName(sender, dealerName) ? [dealerName] : [sender, dealerName];
}

/** Drops a line that only repeats the line above it (older emails had the dealer name twice). */
export function withoutRepeatedLines(text: string): string {
  return text
    .split("\n")
    .filter((l, i, all) => i === 0 || !l.trim() || !sameName(l, all[i - 1]))
    .join("\n");
}

export function emailClosing(dealerName: string, sender: string): string[] {
  return ["Kindly confirm and share the credit note details once processed. For any clarification, please contact us.", "Thanks & Regards,", ...signatureNames(sender, dealerName)];
}

const esc = (v: string) => v.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

/** HTML email (bordered tables) for the mail server; every value is escaped. */
export function emailHtml(dealerName: string, claims: EmailLogClaim[], note: string, sender: string): string {
  const totals = emailTotals(claims);
  const cell = "border:1px solid #9aa4b2;padding:6px 8px;font-size:13px;";
  const th = `${cell}background:#eef2f7;font-weight:600;text-align:left;`;
  const table = (head: string, body: string) => `<table style="border-collapse:collapse;margin:8px 0 18px;font-family:Arial,sans-serif"><thead>${head}</thead><tbody>${body}</tbody></table>`;
  const p = (t: string) => `<p style="margin:0 0 10px;font-family:Arial,sans-serif;font-size:14px">${esc(t)}</p>`;
  const summary = table(
    `<tr><th style="${th}">Total value</th><th style="${th}">Pending value</th><th style="${th}">Pre-settlement value</th><th style="${th}">Claims</th></tr>`,
    `<tr><td style="${cell}text-align:right">${esc(money(totals.totalValue))}</td><td style="${cell}text-align:right"><b>${esc(money(totals.pendingValue))}</b></td><td style="${cell}text-align:right">${esc(money(totals.preSettlementValue))}</td><td style="${cell}text-align:right">${totals.count}</td></tr>`,
  );
  const groups = emailGroups(claims)
    .map((g) => {
      const cols = emailColumns(g.module);
      const head = `<tr>${cols.map((c) => `<th style="${th}">${esc(c.label)}</th>`).join("")}</tr>`;
      const rows = g.claims
        .map((c, i) => `<tr${c.preSettlement ? ' style="background:#fff7e6"' : ""}>${cols.map((col) => `<td style="${cell}${col.num ? "text-align:right;" : ""}">${esc(col.value(c, i))}</td>`).join("")}</tr>`)
        .join("");
      const lead = cols.findIndex((c) => c.label === "Claim value");
      const total = `<tr><td style="${cell}font-weight:600" colspan="${lead}">Total (${g.totals.count})</td><td style="${cell}text-align:right;font-weight:600">${esc(money(g.totals.totalValue))}</td><td style="${cell}"></td><td style="${cell}"></td><td style="${cell}text-align:right;font-weight:600">${esc(money(g.totals.pendingValue))}</td><td style="${cell}">${g.totals.preSettlementValue ? esc(`Pre-settlement ${money(g.totals.preSettlementValue)}`) : ""}</td></tr>`;
      return `<h3 style="font-family:Arial,sans-serif;font-size:15px;margin:14px 0 4px">${esc(g.title)}</h3>${table(head, rows + total)}`;
    })
    .join("");
  return [...emailIntro(dealerName, totals).map(p), summary, groups, ...(note ? [p(note)] : []), ...emailClosing(dealerName, sender).map(p)].join("\n");
}

/** Plain-text version of the same email (for mail clients without HTML). */
export function emailBody(dealerName: string, claims: EmailLogClaim[], note: string, sender: string): string {
  const totals = emailTotals(claims);
  const lines: string[] = [...emailIntro(dealerName, totals), ""];
  lines.push(`Total value: ${money(totals.totalValue)} | Pending value: ${money(totals.pendingValue)} | Pre-settlement value: ${money(totals.preSettlementValue)}`, "");
  for (const g of emailGroups(claims)) {
    const cols = emailColumns(g.module);
    lines.push(`${g.title.toUpperCase()}`);
    g.claims.forEach((c, i) => lines.push(cols.map((col) => `${col.label}: ${col.value(c, i) || "-"}`).join(" | ")));
    lines.push(`Total: claim ${money(g.totals.totalValue)}, pending ${money(g.totals.pendingValue)}${g.totals.preSettlementValue ? `, pre-settlement ${money(g.totals.preSettlementValue)}` : ""}`, "");
  }
  if (note) lines.push(note, "");
  lines.push(...emailClosing(dealerName, sender));
  return lines.join("\n");
}

export const emailLogColumns: Column[] = [
  { key: "createdAt", label: "Created", type: "timestamp", link: true },
  { key: "subject", label: "Subject", wrap: true },
  { key: "modules", label: "Modules", wrap: true },
  { key: "records", label: "Records", type: "number" },
  { key: "toEmails", label: "To", wrap: true },
  { key: "status", label: "Status", type: "badge" },
  { key: "sentBy", label: "By" },
  { key: "dealer", label: "Dealer" },
  { key: "branch", label: "Branch", exportOnly: true },
  { key: "senderEmail", label: "Sender", exportOnly: true },
  { key: "ccEmails", label: "CC", exportOnly: true },
  { key: "bccEmails", label: "BCC", exportOnly: true },
  { key: "totalValue", label: "Claim value", type: "money", exportOnly: true },
  { key: "totalPending", label: "Pending claim value", type: "money", exportOnly: true },
  { key: "sentAt", label: "Sent at", type: "timestamp", exportOnly: true },
  { key: "error", label: "Delivery note", exportOnly: true },
];

/** Email module key -> module permission (kept here so this file does not import the module registry). */
const MODULE_PERMISSION: Record<string, ModuleKey> = {
  warranty: "warranty",
  fsc: "fsc",
  other: "otherClaims",
  accident: "accident",
  tat: "tat",
  creditBills: "creditBills",
  motorChassis: "motorChassis",
  serviceTracker: "serviceTracker",
  jobCards: "jobCards",
  insurance: "vehicleInsurance",
  support: "support",
  complaints: "complaints",
  courier: "courierDockets",
};
export const EMAIL_MODULE_LABELS: Record<string, string> = {
  warranty: "Warranty Claims",
  fsc: "FSC Claims",
  other: "Other Claims",
  accident: "Accident Cases",
  tat: "TAT Jobs",
  creditBills: "Credit Bills",
  motorChassis: "Motor & Chassis Cases",
  serviceTracker: "Service Tracker",
  jobCards: "Job Cards",
  insurance: "Vehicle Insurance",
  support: "Support Tickets",
  complaints: "Customer Complaints",
  courier: "Courier Dockets",
};
const CLAIM_KEY: Record<EmailLogClaim["module"], string> = { Warranty: "warranty", FSC: "fsc", Other: "other" };

/** Email module keys of a saved email (older claim emails: from their claims). */
export function logModules(log: Pick<EmailLog, "claims" | "modules">): string[] {
  return log.modules ?? [...new Set(log.claims.map((c) => CLAIM_KEY[c.module]))];
}

/** An email is visible only to users who may see every module it lists. */
export function canSeeEmailLog(user: SessionUser, log: Pick<EmailLog, "claims" | "modules" | "records">): boolean {
  // a courier docket belongs to its claim module
  const dockets = (log.records ?? []).filter((r) => r.module === "courier").map((r) => parseDocketId(r.id));
  return logModules(log).every((m) => !!MODULE_PERMISSION[m] && canAccess(user, MODULE_PERMISSION[m])) && dockets.every((k) => !!k && canAccess(user, DOCKET_SOURCES[k.source].module));
}

export async function listEmailLogs(user: SessionUser, sp: SP): Promise<Row[]> {
  const [{ rows }, names] = await Promise.all([loadScoped(user, "emailLogs", sp), nameMaps()]);
  return rows
    .filter((l) => canSeeEmailLog(user, l))
    .filter((l) => !sp.status || l.status === sp.status)
    .filter((l) => !sp.module || logModules(l).includes(sp.module))
    .filter((l) => dateFilter(sp, l.createdAt.slice(0, 10)))
    .filter((l) => !sp.sender || l.sentBy === sp.sender)
    .filter((l) => matches(sp.q, l.subject, l.sentBy, l.senderEmail, l.toEmails, l.ccEmails, l.bccEmails, ...l.claims.map((c) => c.number), ...(l.records ?? []).map((r) => r.reference)))
    .sort((a, b) => b.createdAt.localeCompare(a.createdAt))
    .map((l) => ({
      id: l.id,
      href: `/email-followups/history/${l.id}`,
      createdAt: l.createdAt,
      subject: l.subject,
      modules: logModules(l).map((m) => EMAIL_MODULE_LABELS[m] ?? m).join(", "),
      records: l.records?.length ?? l.claims.length,
      totalPending: l.totalPending,
      totalValue: l.totalValue ?? round2(l.claims.reduce((t, c) => t + c.claimValue, 0)),
      status: l.status,
      sentBy: `${l.sentBy} (${l.sentByRole})`,
      sentByUser: l.sentBy,
      dealer: names.dealer.get(l.dealerId) ?? "—",
      branch: l.branchId ? names.branch.get(l.branchId) ?? "" : "",
      senderEmail: l.senderEmail ?? "",
      toEmails: l.toEmails,
      ccEmails: l.ccEmails,
      bccEmails: l.bccEmails ?? "",
      sentAt: l.sentAt ?? "",
      error: l.error,
    }));
}
