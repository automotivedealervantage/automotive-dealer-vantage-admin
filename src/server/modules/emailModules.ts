import "server-only";
import { daysBetween, formatDate, formatDateTime, nowISTLocal, todayIST } from "@/lib/dates";
import { money, round2 } from "@/lib/format";
import { canAccess, type ModuleKey, type SessionUser } from "@/lib/permissions";
import {
  accidentAmounts,
  creditBillView,
  insuranceStatus,
  motorChassisPendingDays,
  REPLACEMENT_DONE_STATUSES,
  serviceLabel,
  serviceStatus,
  TAT_ACTIVE_STATUSES,
  tatState,
} from "@/lib/rules";
import type { FormSection } from "@/lib/forms";
import type { EmailLogClaim, EmailSection } from "@/lib/types";
import { dateFilter, loadScoped, matches, type SP } from "@/server/common";
import { nameMaps } from "@/server/scope";
import { pendingComplaints } from "./complaints";
import { DOCKET_SOURCES, loadDockets } from "./courierDockets";
import { delayReasonLabel } from "./tat";
import { emailColumns, emailTotals, pendingClaims, PRE_SETTLEMENT_REMARK } from "./email";

/**
 * Modules that can be followed up from the one common Email Follow-up screen.
 * Each module loads its records with its OWN existing rule (pending claims,
 * active TAT jobs, credit bills not fully credited...), inside the user's
 * dealer / branch scope, and builds its own table for the email.
 */
export type EmailModuleKey = "warranty" | "fsc" | "other" | "accident" | "tat" | "creditBills" | "motorChassis" | "serviceTracker" | "jobCards" | "insurance" | "support" | "complaints" | "courier";

export interface EmailRecord {
  key: string;
  module: EmailModuleKey;
  id: string;
  reference: string;
  date: string;
  dealerId: string;
  branchId: string;
  branch: string;
  status: string;
  /** one line for the record picker */
  summary: string;
  /** the email row, without the S.No column */
  row: string[];
  highlight?: boolean;
  /** claim modules: the claim values kept with the email */
  claim?: EmailLogClaim;
  /** amounts that are totalled in the email (by column label) */
  amounts?: Record<string, number>;
  /** courier dockets: the courier company (each courier gets its own email) */
  courier?: string;
}

export interface EmailModuleDef {
  key: EmailModuleKey;
  /** module name for the picker and subject */
  label: string;
  /** which records can be selected (shown to the user) */
  rule: string;
  permission: ModuleKey;
  /** email table columns, without S.No */
  columns: { label: string; num?: boolean }[];
  claim?: boolean;
  lead: (records: EmailRecord[]) => string;
}

const d = (v?: string | null) => (v ? formatDate(v) : "");
const NA = "Not available";
const or = (v: string | null | undefined) => (v && v.trim() ? v.trim() : "");

const CLAIM_MODULE: Record<"warranty" | "fsc" | "other", EmailLogClaim["module"]> = { warranty: "Warranty", fsc: "FSC", other: "Other" };

function claimColumns(m: EmailLogClaim["module"]) {
  return emailColumns(m)
    .slice(1)
    .map((c) => ({ label: c.label, num: c.num }));
}

function claimLead(records: EmailRecord[]): string {
  const claims = records.map((r) => r.claim!).filter(Boolean);
  const t = emailTotals(claims);
  return `${t.count} pending claim${t.count === 1 ? "" : "s"}: total ${money(t.totalValue)}, pending ${money(t.pendingValue)}${t.preSettlementValue ? `, of which ${money(t.preSettlementValue)} is requested as pre-settlement (${PRE_SETTLEMENT_REMARK})` : ""}.`;
}

export const EMAIL_MODULE_DEFS: EmailModuleDef[] = [
  { key: "warranty", label: "Warranty Claims", rule: "Claims with a pending value (not rejected)", permission: "warranty", claim: true, columns: claimColumns("Warranty"), lead: claimLead },
  { key: "fsc", label: "FSC Claims", rule: "Claims with a pending value (not rejected)", permission: "fsc", claim: true, columns: claimColumns("FSC"), lead: claimLead },
  { key: "other", label: "Other Claims", rule: "Claims sent to the company with a pending value", permission: "otherClaims", claim: true, columns: claimColumns("Other"), lead: claimLead },
  {
    key: "accident",
    label: "Accident Cases",
    rule: "Cases not closed",
    permission: "accident",
    columns: [
      { label: "Claim no." },
      { label: "Registration no." },
      { label: "Frame no." },
      { label: "Branch" },
      { label: "Insurance company" },
      { label: "Policy no." },
      { label: "Insurance claim no." },
      { label: "Surveyor" },
      { label: "Intimation date" },
      { label: "Status" },
      { label: "Insurance pending", num: true },
      { label: "Customer pending", num: true },
    ],
    lead: (r) => `${r.length} accident case${r.length === 1 ? "" : "s"} with their current insurance and payment status.`,
  },
  {
    key: "tat",
    label: "TAT Jobs",
    rule: "Jobs still active (Pending / Parts On The Way)",
    permission: "tat",
    columns: [
      { label: "Job card no." },
      { label: "Registration no." },
      { label: "Branch" },
      { label: "Work started" },
      { label: "Time taken" },
      { label: "TAT limit" },
      { label: "TAT breached" },
      { label: "Delay reason" },
      { label: "Status" },
    ],
    lead: (r) => {
      const breached = r.filter((x) => x.highlight).length;
      return `${r.length} active job${r.length === 1 ? "" : "s"}${breached ? `, ${breached} past the TAT limit` : ""}.`;
    },
  },
  {
    key: "creditBills",
    label: "Credit Bills",
    rule: "Bills not fully credited",
    permission: "creditBills",
    columns: [
      { label: "Invoice no." },
      { label: "Invoice date" },
      { label: "Branch" },
      { label: "Customer" },
      { label: "Bill type" },
      { label: "Bill amount", num: true },
      { label: "Credited", num: true },
      { label: "Due amount", num: true },
      { label: "Status" },
      { label: "Days", num: true },
    ],
    lead: (r) => `${r.length} credit bill${r.length === 1 ? "" : "s"} with ${money(round2(r.reduce((s, x) => s + (x.amounts?.["Due amount"] ?? 0), 0)))} due.`,
  },
  {
    key: "motorChassis",
    label: "Motor & Chassis Cases",
    rule: "Replacements not completed",
    permission: "motorChassis",
    columns: [
      { label: "Frame no." },
      { label: "Registration no." },
      { label: "Branch" },
      { label: "Replacement" },
      { label: "Motor / chassis no." },
      { label: "Complaint date" },
      { label: "Complaint" },
      { label: "Company mail date" },
      { label: "Mail reference" },
      { label: "Status" },
      { label: "Pending days", num: true },
    ],
    lead: (r) => `${r.length} replacement case${r.length === 1 ? "" : "s"} still open.`,
  },
  {
    key: "serviceTracker",
    label: "Service Tracker",
    rule: "Services due or appointment missed",
    permission: "serviceTracker",
    columns: [
      { label: "Frame no." },
      { label: "Registration no." },
      { label: "Branch" },
      { label: "Customer" },
      { label: "Service" },
      { label: "Due from" },
      { label: "Due to" },
      { label: "Appointment" },
      { label: "Status" },
      { label: "Last call" },
    ],
    lead: (r) => `${r.length} service${r.length === 1 ? "" : "s"} due or missed.`,
  },
  {
    key: "jobCards",
    label: "Job Cards",
    rule: "Job cards not invoiced, closed or cancelled",
    permission: "jobCards",
    columns: [
      { label: "Job card no." },
      { label: "Date" },
      { label: "Branch" },
      { label: "Registration no." },
      { label: "Frame no." },
      { label: "Customer" },
      { label: "Job type" },
      { label: "Status" },
      { label: "Service advisor" },
      { label: "Technician" },
    ],
    lead: (r) => `${r.length} open job card${r.length === 1 ? "" : "s"}.`,
  },
  {
    key: "insurance",
    label: "Vehicle Insurance",
    rule: "Sold vehicles with insurance expired or expiring in 30 days",
    permission: "vehicleInsurance",
    columns: [
      { label: "Chassis no." },
      { label: "Registration no." },
      { label: "Branch" },
      { label: "Model" },
      { label: "Customer" },
      { label: "Insurance company" },
      { label: "Policy no." },
      { label: "Expiry date" },
      { label: "Status" },
    ],
    lead: (r) => `${r.length} vehicle${r.length === 1 ? "" : "s"} with insurance expired or expiring soon.`,
  },
  {
    key: "support",
    label: "Support Tickets",
    rule: "Super Admin: open / in progress tickets; dealer and branch: resolved tickets to confirm",
    permission: "support",
    columns: [{ label: "Ticket no." }, { label: "Raised on" }, { label: "Branch" }, { label: "Subject" }, { label: "Category" }, { label: "Priority" }, { label: "Status" }, { label: "Raised by" }],
    lead: (r) => `${r.length} support ticket${r.length === 1 ? "" : "s"}.`,
  },
  {
    key: "complaints",
    label: "Customer Complaints",
    rule: "Complaints Open or In Process",
    permission: "complaints",
    columns: [
      { label: "Complaint no." },
      { label: "Received on" },
      { label: "Branch" },
      { label: "Customer" },
      { label: "Registration no." },
      { label: "Frame no." },
      { label: "Group / type" },
      { label: "Subject" },
      { label: "Department" },
      { label: "Assigned to" },
      { label: "Status" },
      { label: "Pending days", num: true },
    ],
    lead: (r) => {
      const again = r.filter((x) => x.highlight).length;
      return `${r.length} customer complaint${r.length === 1 ? "" : "s"} pending${again ? `, ${again} repeated or reopened` : ""}.`;
    },
  },
  {
    key: "courier",
    label: "Courier Dockets",
    rule: "Dockets On The Way (one email per courier company)",
    permission: "courierDockets",
    columns: [
      { label: "Courier company" },
      { label: "Docket no." },
      { label: "Dispatch date" },
      { label: "Destination" },
      { label: "Days count", num: true },
      { label: "Claim reference" },
      { label: "Branch" },
    ],
    lead: (r) => `${r.length} docket${r.length === 1 ? "" : "s"} not delivered yet.`,
  },
];

export const EMAIL_MODULE: Record<EmailModuleKey, EmailModuleDef> = Object.fromEntries(EMAIL_MODULE_DEFS.map((m) => [m.key, m])) as Record<EmailModuleKey, EmailModuleDef>;

export function isEmailModule(k: string): k is EmailModuleKey {
  return k in EMAIL_MODULE;
}

/** Modules this user may follow up (module permission, plus Other Claims department rules inside the loader). */
export function emailModulesFor(user: SessionUser): EmailModuleDef[] {
  return EMAIL_MODULE_DEFS.filter((m) => canAccess(user, m.permission));
}

/** The email module of an older claim email entry. */
export const CLAIM_MODULE_KEY: Record<EmailLogClaim["module"], EmailModuleKey> = { Warranty: "warranty", FSC: "fsc", Other: "other" };

/**
 * Eligible records of the given modules, in the user's scope (sp.dealer / sp.branch
 * are checked by loadScoped), filtered by sp.q and the date range.
 */
export async function loadEmailRecords(user: SessionUser, sp: SP, modules: EmailModuleKey[]): Promise<EmailRecord[]> {
  const allowed = new Set(emailModulesFor(user).map((m) => m.key));
  const want = new Set(modules.filter((m) => allowed.has(m)));
  if (!want.size) return [];
  const names = await nameMaps();
  const branchName = (id: string) => names.branch.get(id) ?? "";
  const today = todayIST();
  const out: EmailRecord[] = [];
  const base = (module: EmailModuleKey, r: { id: string; dealerId: string; branchId: string }) => ({ key: `${module}:${r.id}`, module, id: r.id, dealerId: r.dealerId, branchId: r.branchId, branch: branchName(r.branchId) });
  // sp without q / from / to: each module applies the search and dates to its own fields
  const scopeSp: SP = { dealer: sp.dealer, branch: sp.branch };

  // ---- claims: the existing claim follow-up rule and email columns ----
  const claimKeys = (["warranty", "fsc", "other"] as const).filter((k) => want.has(k));
  if (claimKeys.length) {
    const claims = await pendingClaims(user, scopeSp);
    for (const k of claimKeys) {
      const cols = emailColumns(CLAIM_MODULE[k]).slice(1);
      for (const c of claims.filter((x) => x.module === CLAIM_MODULE[k])) {
        const claim: EmailLogClaim = {
          module: c.module,
          id: c.id,
          number: c.number,
          claimValue: c.claimValue,
          creditValue: c.creditValue,
          rejectionValue: c.rejectionValue,
          pendingValue: c.pendingValue,
          date: c.date,
          branch: c.branch,
          claimType: c.claimType ?? "",
          sapRsoNo: c.sapRsoNo ?? "",
          lrNo: c.lrNo ?? "",
          lrDate: c.lrDate ?? "",
          courierName: c.courierName ?? "",
          deliveryStatus: c.deliveryStatus ?? "",
          status: c.status ?? "",
          preSettlement: !!c.preSettlement,
          remark: c.remark ?? "",
        };
        out.push({
          ...base(k, { id: c.id, dealerId: "", branchId: c.branchId }),
          dealerId: "", // filled below from the branch id
          reference: c.number,
          date: c.date,
          status: c.status ?? "",
          summary: `${c.detail} · pending ${money(c.pendingValue)}`,
          row: cols.map((col) => col.value(claim, 0)),
          highlight: !!c.preSettlement,
          claim,
        });
      }
    }
  }

  if (want.has("accident")) {
    const { rows } = await loadScoped(user, "accidentClaims", scopeSp);
    for (const a of rows) {
      if (a.status === "Claim Closed") continue;
      const amt = accidentAmounts(a);
      out.push({
        ...base("accident", a),
        reference: or(a.claimNo) || a.registrationNo,
        date: a.intimationDate || a.vehicleInDate,
        status: a.status,
        summary: `${a.registrationNo} · ${a.insuranceCompany || "no insurer"} · ${a.status}`,
        row: [or(a.claimNo), or(a.registrationNo), or(a.frameNo), branchName(a.branchId), or(a.insuranceCompany), or(a.policyNo), or(a.insuranceClaimNo), or(a.surveyorName), d(a.intimationDate), or(a.status), money(amt.insurancePending), money(amt.customerPending)],
        amounts: { "Insurance pending": amt.insurancePending, "Customer pending": amt.customerPending },
      });
    }
  }

  if (want.has("tat")) {
    const now = nowISTLocal();
    const { rows } = await loadScoped(user, "tat", scopeSp);
    for (const t of rows) {
      if (!TAT_ACTIVE_STATUSES.includes(t.status)) continue;
      const s = tatState(t, now);
      out.push({
        ...base("tat", t),
        reference: t.jobCardNo,
        date: t.startDatetime.slice(0, 10),
        status: t.status,
        summary: `${t.registrationNo} · ${s.elapsedLabel} of ${t.tatLimitHours}h${s.breached ? " · breached" : ""}`,
        row: [or(t.jobCardNo), or(t.registrationNo), branchName(t.branchId), formatDateTime(t.startDatetime), s.elapsedLabel, `${t.tatLimitHours} h`, s.breached ? "Yes" : "No", or(delayReasonLabel(t)), t.status],
        highlight: s.breached,
      });
    }
  }

  if (want.has("creditBills")) {
    const { rows } = await loadScoped(user, "creditBills", scopeSp);
    for (const b of rows) {
      const v = creditBillView(b, today);
      if (v.status === "Credited") continue;
      out.push({
        ...base("creditBills", b),
        reference: b.invoiceNo,
        date: b.invoiceDate,
        status: v.status,
        summary: `${b.customerName} · due ${money(v.dueAmount)} of ${money(b.billAmount)}`,
        row: [or(b.invoiceNo), d(b.invoiceDate), branchName(b.branchId), or(b.customerName), or(b.billType), money(b.billAmount), money(v.creditAmount), money(v.dueAmount), v.status, String(v.totalDays)],
        amounts: { "Bill amount": b.billAmount, Credited: v.creditAmount, "Due amount": v.dueAmount },
      });
    }
  }

  if (want.has("motorChassis")) {
    const { rows } = await loadScoped(user, "motorChassis", scopeSp);
    for (const m of rows) {
      if (REPLACEMENT_DONE_STATUSES.includes(m.status)) continue;
      const part = m.replacementType === "Chassis" ? m.chassisNo : m.motorNo;
      out.push({
        ...base("motorChassis", m),
        reference: m.frameNo,
        date: m.complaintDate,
        status: m.status,
        summary: `${m.replacementType} · ${m.vehicleRegistrationNo || m.frameNo} · ${m.status}`,
        row: [or(m.frameNo), or(m.vehicleRegistrationNo), branchName(m.branchId), or(m.replacementType), or(part), d(m.complaintDate), or(m.complaintReason), d(m.companyMailDate), or(m.companyMailReference), or(m.status), String(motorChassisPendingDays(m, today))],
      });
    }
  }

  if (want.has("serviceTracker")) {
    const [v, e, c] = await Promise.all([loadScoped(user, "serviceVehicles", scopeSp), loadScoped(user, "serviceEntries", scopeSp), loadScoped(user, "serviceCalls", scopeSp)]);
    const vehicles = new Map(v.rows.map((x) => [x.id, x]));
    const lastCall = new Map<string, (typeof c.rows)[number]>();
    for (const call of c.rows) {
      const prev = lastCall.get(call.serviceId);
      if (!prev || call.callDate > prev.callDate || (call.callDate === prev.callDate && call.createdAt > prev.createdAt)) lastCall.set(call.serviceId, call);
    }
    for (const s of e.rows) {
      const st = serviceStatus(s, today);
      if (st !== "Due" && st !== "Appointment Missed / Service Not Done") continue;
      const sv = vehicles.get(s.vehicleId);
      if (!sv) continue;
      const call = lastCall.get(s.id);
      out.push({
        ...base("serviceTracker", s),
        reference: sv.frameNo,
        date: s.appointmentDate || s.dueStartDate,
        status: st,
        summary: `${serviceLabel(s.serviceNo)} · ${sv.customerName} · ${st}`,
        row: [or(sv.frameNo), or(sv.registrationNo), branchName(s.branchId), or(sv.customerName), serviceLabel(s.serviceNo), d(s.dueStartDate), d(s.dueEndDate), d(s.appointmentDate), st, call ? `${d(call.callDate)}: ${call.callStatus}` : ""],
        highlight: st !== "Due",
      });
    }
  }

  if (want.has("jobCards")) {
    const { rows } = await loadScoped(user, "jobCards", scopeSp);
    for (const j of rows) {
      if (j.status === "Invoiced" || j.status === "Closed" || j.status === "Cancelled") continue;
      out.push({
        ...base("jobCards", j),
        reference: j.jobCardNo,
        date: j.jobCardDate,
        status: j.status,
        summary: `${j.registrationNo || j.frameNo} · ${j.jobType} · ${j.status}`,
        row: [or(j.jobCardNo), d(j.jobCardDate), branchName(j.branchId), or(j.registrationNo), or(j.frameNo), or(j.customerName), or(j.jobType), or(j.status), or(j.serviceAdvisor), or(j.technician)],
      });
    }
  }

  if (want.has("insurance")) {
    const { rows } = await loadScoped(user, "vehicles", scopeSp);
    for (const v of rows) {
      if (v.status !== "SOLD") continue;
      const st = insuranceStatus(v, today);
      if (st !== "Expiring Soon" && st !== "Expired") continue;
      out.push({
        ...base("insurance", v),
        reference: v.chassisNo,
        date: v.insuranceExpiryDate,
        status: st,
        summary: `${v.customerName} · ${v.insuranceCompany} · ${st.toLowerCase()} ${d(v.insuranceExpiryDate)}`,
        row: [or(v.chassisNo), or(v.registrationNo), branchName(v.branchId), or(v.modelDescription), or(v.customerName), or(v.insuranceCompany), or(v.insurancePolicyNo), d(v.insuranceExpiryDate), st],
        highlight: st === "Expired",
      });
    }
  }

  if (want.has("support")) {
    const { rows } = await loadScoped(user, "supportTickets", scopeSp);
    for (const t of rows) {
      const forSuper = user.role === "SUPER_ADMIN" && (t.status === "Open" || t.status === "In Progress");
      const forUser = user.role !== "SUPER_ADMIN" && t.status === "Resolved";
      if (!forSuper && !forUser) continue;
      out.push({
        ...base("support", t),
        reference: t.ticketNo,
        date: t.createdAt.slice(0, 10),
        status: t.status,
        summary: `${t.subject} · ${t.priority} · ${t.status}`,
        row: [or(t.ticketNo), d(t.createdAt.slice(0, 10)), branchName(t.branchId), or(t.subject), or(t.issueCategory), or(t.priority), t.status, or(t.raisedBy)],
      });
    }
  }

  if (want.has("complaints")) {
    for (const c of await pendingComplaints(user, scopeSp)) {
      // central (Manpower) complaints stay with Super Admin: the dealer can read every email sent from its own account
      if (c.central) continue;
      const received = todayIST(new Date(c.createdAt));
      out.push({
        ...base("complaints", c),
        reference: c.ticketNo,
        date: received,
        status: c.status,
        summary: `${c.subject} · ${c.customerName} · ${c.registrationNo}`,
        row: [c.ticketNo, d(received), branchName(c.branchId), or(c.customerName), or(c.registrationNo), or(c.frameNo), `${c.groupName} / ${c.typeName}`, or(c.subject), or(c.department), c.assignedName || "Not assigned", c.status, String(Math.max(0, daysBetween(received, today)))],
        highlight: c.repeatOf.length > 0 || c.reopenCount > 0,
      });
    }
  }

  if (want.has("courier")) {
    for (const k of await loadDockets(user, scopeSp)) {
      if (k.status !== "On The Way") continue;
      const days = k.days === null ? "" : String(k.days);
      const claim = `${DOCKET_SOURCES[k.source].label} ${k.claimNo}`;
      out.push({
        ...base("courier", k),
        reference: k.lrNo || k.claimNo,
        date: k.lrDate,
        status: k.status,
        summary: `${k.courierName || "No courier"} · ${claim}${days ? ` · ${days} day${days === "1" ? "" : "s"}` : ""}`,
        row: [or(k.courierName), or(k.lrNo), d(k.lrDate), or(k.destination), days, claim, branchName(k.branchId)],
        courier: k.courierName,
      });
    }
  }

  // dealer of every record comes from its branch id ("<dealer>_<branch>")
  for (const r of out) if (!r.dealerId) r.dealerId = r.branchId.split("_")[0] ?? "";
  const order = new Map(EMAIL_MODULE_DEFS.map((m, i) => [m.key, i]));
  return out
    .filter((r) => dateFilter(sp, r.date))
    .filter((r) => matches(sp.q, r.reference, r.summary, r.status))
    .sort((a, b) => order.get(a.module)! - order.get(b.module)! || a.date.localeCompare(b.date) || a.reference.localeCompare(b.reference, "en-IN", { numeric: true }));
}

/** One module's table for the email (rows numbered, totals for amount columns). */
export function buildSection(def: EmailModuleDef, records: EmailRecord[]): EmailSection {
  const columns = [{ label: "S.No" }, ...def.columns];
  const rows = records.map((r, i) => ({ cells: [String(i + 1), ...r.row.map((v) => v || NA)], highlight: r.highlight || undefined }));
  let total: string[] | undefined;
  if (def.claim) {
    const t = emailTotals(records.map((r) => r.claim!));
    total = columns.map((c, i) => (i === 0 ? `Total (${t.count})` : c.label === "Claim value" ? money(t.totalValue) : c.label === "Pending value" ? money(t.pendingValue) : c.label === "Remark" && t.preSettlementValue ? `Pre-settlement ${money(t.preSettlementValue)}` : ""));
  } else if (records.some((r) => r.amounts)) {
    total = columns.map((c, i) => (i === 0 ? `Total (${records.length})` : c.num && records.some((r) => r.amounts?.[c.label] !== undefined) ? money(round2(records.reduce((s, r) => s + (r.amounts?.[c.label] ?? 0), 0))) : ""));
  }
  return { module: def.key, title: def.label, lead: def.lead(records), columns, rows, total };
}

/** The table of older claim emails (Warranty, FSC or Other), from the claims kept with the email. */
export function claimSection(claims: EmailLogClaim[]): EmailSection {
  const key = CLAIM_MODULE_KEY[claims[0].module];
  const cols = emailColumns(claims[0].module).slice(1);
  return buildSection(
    EMAIL_MODULE[key],
    claims.map((c) => ({ key: "", module: key, id: c.id, reference: c.number, date: c.date ?? "", dealerId: "", branchId: "", branch: c.branch ?? "", status: c.status ?? "", summary: "", row: cols.map((col) => col.value(c, 0)), highlight: !!c.preSettlement, claim: c })),
  );
}

/** Modules with their own recipients (claims share one set). */
export const RECIPIENT_MODULES = EMAIL_MODULE_DEFS.filter((m) => !m.claim);

export const recipientSections: FormSection[] = [
  {
    title: "Courier docket reminder",
    fields: [{ name: "courierReminderDays", label: "Remind when a docket is On The Way for (days)", type: "number", min: 1, max: 365, hint: "Days after the dispatch date. Leave empty for no reminder. Only a reminder on this screen: no email is sent by itself." }],
  },
  {
    title: "Warranty, FSC and Other claims",
    fields: [
      { name: "toEmails", label: "To", type: "emails", maxLength: 1000, hint: "Company claim team addresses, separated by commas." },
      { name: "ccEmails", label: "CC", type: "emails", maxLength: 1000 },
    ],
  },
  ...RECIPIENT_MODULES.map((m) => ({
    title: m.label,
    fields: [
      { name: `to_${m.key}`, label: "To", type: "emails" as const, maxLength: 1000, hint: "Leave empty to enter the recipient when sending." },
      { name: `cc_${m.key}`, label: "CC", type: "emails" as const, maxLength: 1000 },
    ],
  })),
];

/** What the user keeps with a courier docket email after sending it. */
export const followUpSections: FormSection[] = [
  {
    fields: [
      { name: "nextFollowUpDate", label: "Next follow-up date", type: "date", hint: "A reminder shows on the Email Follow-up screen from this date." },
      { name: "followUpNote", label: "Remarks", type: "textarea", maxLength: 500 },
      { name: "followUpResponse", label: "Response received", type: "textarea", maxLength: 1000, hint: "The courier's reply, typed by hand." },
    ],
  },
];

/** Dealer sender account form (Super Admin). The password is never shown again after saving. */
export function senderSections(hasPassword: boolean): FormSection[] {
  return [
    {
      title: "Sender",
      fields: [
        { name: "senderName", label: "Sender display name", required: true, maxLength: 80, hint: "Shown to recipients, e.g. Dealer name - Service Team." },
        { name: "senderEmail", label: "Sender email", type: "email", required: true, maxLength: 254 },
      ],
    },
    {
      title: "Mail server (SMTP)",
      fields: [
        { name: "host", label: "SMTP host", required: true, maxLength: 253, placeholder: "smtp.example.com" },
        { name: "port", label: "SMTP port", type: "number", required: true, min: 1, max: 65535, hint: "Usually 465 for SSL/TLS or 587 for STARTTLS." },
        { name: "encryption", label: "Encryption", type: "select", required: true, options: ["SSL/TLS", "STARTTLS"] },
        { name: "username", label: "SMTP username", required: true, maxLength: 254, hint: "Often the same as the sender email." },
        {
          name: "password",
          label: "SMTP password / app password",
          type: "password",
          required: false,
          maxLength: 200,
          hint: hasPassword ? "Saved and encrypted. Leave empty to keep it; type a new one to replace it." : "Stored encrypted. It is never shown again after saving.",
        },
      ],
    },
    {
      title: "Defaults",
      fields: [
        { name: "defaultCc", label: "Default CC", type: "emails", maxLength: 1000, hint: "Added to every email of this dealer (can be edited before sending)." },
        { name: "defaultBcc", label: "Default BCC", type: "emails", maxLength: 1000 },
      ],
    },
  ];
}
