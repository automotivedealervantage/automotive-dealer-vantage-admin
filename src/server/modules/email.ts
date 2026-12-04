import "server-only";
import { formatDate, todayIST } from "@/lib/dates";
import { money } from "@/lib/format";
import type { FormSection } from "@/lib/forms";
import { canAccess, otherClaimDepartmentFilter, type ModuleKey, type SessionUser } from "@/lib/permissions";
import { claimPending } from "@/lib/rules";
import type { Column, Row } from "@/lib/table";
import type { EmailLog, EmailLogClaim } from "@/lib/types";
import { dateFilter, loadScoped, matches, type SP } from "@/server/common";
import { nameMaps } from "@/server/scope";

export const emailSettingsSections: FormSection[] = [
  {
    title: "Claim follow-up recipients",
    fields: [
      { name: "toEmails", label: "To", type: "emails", required: true, maxLength: 1000, hint: "Company claim team addresses, separated by commas." },
      { name: "ccEmails", label: "CC", type: "emails", maxLength: 1000 },
    ],
  },
];

export function canEditEmailSettings(user: SessionUser): boolean {
  return user.role === "SUPER_ADMIN" || (user.role === "DEALER" && user.department === "ADMIN");
}

export interface PendingClaim extends EmailLogClaim {
  date: string;
  branchId: string;
  branch: string;
  detail: string;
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
        detail: `${c.status}${c.sapRsoNo ? ` · RSO ${c.sapRsoNo}` : ""}`,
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
      });
    }
  }
  return out
    .filter((c) => !sp.module || c.module === sp.module)
    .filter((c) => dateFilter(sp, c.date))
    .filter((c) => matches(sp.q, c.number, c.detail))
    .sort((a, b) => a.date.localeCompare(b.date));
}

export function defaultSubject(dealerName: string): string {
  return `Pending claim follow-up - ${dealerName} - ${formatDate(todayIST())}`;
}

/** Plain-text email body (also shown as the preview). */
export function emailBody(dealerName: string, claims: EmailLogClaim[], note: string, sender: string): string {
  const total = claims.reduce((s, c) => s + c.pendingValue, 0);
  const lines = claims.map((c, i) => `${i + 1}. ${c.module} ${c.number}: claim ${money(c.claimValue)}, credited ${money(c.creditValue)}, rejected ${money(c.rejectionValue)}, PENDING ${money(c.pendingValue)}`);
  return [
    "Dear Team,",
    "",
    `Please find below the claims of ${dealerName} that are still pending. Kindly arrange the credit at the earliest.`,
    "",
    ...lines,
    "",
    `Total pending: ${money(total)} (${claims.length} claim${claims.length === 1 ? "" : "s"})`,
    ...(note ? ["", note] : []),
    "",
    "Regards,",
    sender,
    dealerName,
  ].join("\n");
}

export const emailLogColumns: Column[] = [
  { key: "createdAt", label: "Created", type: "timestamp", link: true },
  { key: "subject", label: "Subject", wrap: true },
  { key: "claims", label: "Claims", type: "number" },
  { key: "totalPending", label: "Total pending", type: "money", total: true },
  { key: "status", label: "Status", type: "badge" },
  { key: "sentBy", label: "By" },
  { key: "dealer", label: "Dealer" },
  { key: "toEmails", label: "To", exportOnly: true },
  { key: "ccEmails", label: "CC", exportOnly: true },
  { key: "note", label: "Note", exportOnly: true },
  { key: "error", label: "Delivery note", exportOnly: true },
];

const LOG_MODULE: Record<EmailLogClaim["module"], ModuleKey> = { Warranty: "warranty", FSC: "fsc", Other: "otherClaims" };

/** A follow-up email is visible only to users who may see every claim module it lists. */
export function canSeeEmailLog(user: SessionUser, log: Pick<EmailLog, "claims">): boolean {
  return log.claims.every((c) => canAccess(user, LOG_MODULE[c.module]));
}

export async function listEmailLogs(user: SessionUser, sp: SP): Promise<Row[]> {
  const [{ rows }, names] = await Promise.all([loadScoped(user, "emailLogs", sp), nameMaps()]);
  return rows
    .filter((l) => canSeeEmailLog(user, l))
    .filter((l) => !sp.status || l.status === sp.status)
    .filter((l) => dateFilter(sp, l.createdAt.slice(0, 10)))
    .filter((l) => matches(sp.q, l.subject, l.sentBy, ...l.claims.map((c) => c.number)))
    .sort((a, b) => b.createdAt.localeCompare(a.createdAt))
    .map((l) => ({
      id: l.id,
      href: `/email-followups/history/${l.id}`,
      createdAt: l.createdAt,
      subject: l.subject,
      claims: l.claims.length,
      totalPending: l.totalPending,
      status: l.status,
      sentBy: `${l.sentBy} (${l.sentByRole})`,
      dealer: names.dealer.get(l.dealerId) ?? "—",
      toEmails: l.toEmails,
      ccEmails: l.ccEmails,
      note: l.note,
      error: l.error,
    }));
}
