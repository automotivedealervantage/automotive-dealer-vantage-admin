import "server-only";
import { daysBetween, nowISTLocal, todayIST } from "@/lib/dates";
import { money } from "@/lib/format";
import { canAccess, otherClaimDepartmentFilter, type SessionUser } from "@/lib/permissions";
import {
  accidentAmounts,
  alertPriority,
  claimPending,
  creditBillView,
  insuranceStatus,
  motorChassisPendingDays,
  otherClaimView,
  REPLACEMENT_DONE_STATUSES,
  TAT_ACTIVE_STATUSES,
  tatState,
  type Priority,
} from "@/lib/rules";
import type { Column, Row, Stat } from "@/lib/table";
import { loadScoped, matches, type SP } from "@/server/common";
import { nameMaps } from "@/server/scope";
import { pendingComplaints } from "./complaints";

export const OVERDUE_DAYS = 15;
export const ALERT_MODULES = ["Warranty", "FSC", "Other Claim", "Accident", "TAT", "Follow-up call", "Credit Bill", "Motor/Chassis", "Insurance", "Support", "Customer Alert", "Customer Complaint"] as const;

interface Alert {
  id: string;
  module: (typeof ALERT_MODULES)[number];
  reference: string;
  detail: string;
  since: string;
  ageDays: number;
  dueDate: string;
  priority: Priority;
  state: "Overdue" | "Due today" | "Open";
  href: string;
  dealerId: string;
  branchId: string;
}

export const alertColumns: Column[] = [
  { key: "priority", label: "Priority", type: "badge" },
  { key: "state", label: "State", type: "badge" },
  { key: "module", label: "Module" },
  { key: "reference", label: "Reference", link: true },
  { key: "detail", label: "Follow-up", wrap: true },
  { key: "since", label: "Since", type: "date" },
  { key: "ageDays", label: "Age", type: "days" },
  { key: "dueDate", label: "Due", type: "date" },
  { key: "branch", label: "Branch" },
  { key: "dealer", label: "Dealer", exportOnly: true },
];

const PRIORITY_ORDER: Record<Priority, number> = { Critical: 0, High: 1, Medium: 2, Low: 3 };

/** All open follow-ups the user is allowed to see, newest problems first. */
export async function collectAlerts(user: SessionUser, sp: SP): Promise<Alert[]> {
  const today = todayIST();
  const now = nowISTLocal();
  const out: Alert[] = [];
  /** dateOnly: overdue only by its due date, never by age */
  const push = ({ dateOnly, ...a }: Omit<Alert, "priority" | "state"> & { base?: Priority; dateOnly?: boolean }) => {
    const p = alertPriority({ ageDays: a.ageDays, dueDate: a.dueDate || undefined, overdueAfterDays: dateOnly ? Infinity : OVERDUE_DAYS, base: a.base }, today);
    out.push({ ...a, priority: p.priority, state: p.overdue ? "Overdue" : p.dueToday ? "Due today" : "Open" });
  };
  const age = (from: string) => (from ? Math.max(0, daysBetween(from.slice(0, 10), today)) : 0);

  if (canAccess(user, "warranty") || canAccess(user, "fsc")) {
    const { rows } = await loadScoped(user, "claims", sp);
    for (const c of rows) {
      const slug = c.claimType === "Warranty" ? "warranty" : "fsc";
      if (!canAccess(user, slug)) continue;
      const pending = claimPending(c.claimValue, c.creditValue, c.rejectionValue);
      if (pending <= 0 || c.status === "Credited" || c.status === "Rejected") continue;
      push({
        id: `claim:${c.id}`,
        module: c.claimType,
        reference: c.invoiceNo,
        detail: c.status === "Hold" ? `On hold: ${c.holdReason}` : c.deliveryStatus === "On The Way" ? `On The Way, pending ${money(pending)}` : `Credit pending ${money(pending)}`,
        since: c.invoiceDate,
        ageDays: age(c.invoiceDate),
        dueDate: "",
        href: `/claims/${slug}/${c.id}`,
        dealerId: c.dealerId,
        branchId: c.branchId,
        base: c.status === "Hold" ? "High" : undefined,
      });
    }
  }

  if (canAccess(user, "otherClaims")) {
    const dept = otherClaimDepartmentFilter(user);
    const { rows } = await loadScoped(user, "otherClaims", sp);
    for (const c of rows) {
      if (dept && c.claimDepartment !== dept) continue;
      const v = otherClaimView(c, today);
      if (v.claimStatus === "Credited") continue;
      const since = c.claimSent === "Yes" ? c.claimSentDate : c.claimDate;
      push({
        id: `other:${c.id}`,
        module: "Other Claim",
        reference: c.documentsNo || c.claimType,
        detail: c.claimSent === "Yes" ? `Processing, pending ${money(v.pendingValue)}` : `Not sent to company yet (${money(c.claimValue)})`,
        since,
        ageDays: age(since),
        dueDate: "",
        href: `/other-claims/${c.id}`,
        dealerId: c.dealerId,
        branchId: c.branchId,
      });
    }
  }

  if (canAccess(user, "accident")) {
    const { rows } = await loadScoped(user, "accidentClaims", sp);
    for (const a of rows) {
      if (a.status === "Claim Closed") continue;
      const amt = accidentAmounts(a);
      const since = a.intimationDate || a.vehicleInDate;
      push({
        id: `acc:${a.id}`,
        module: "Accident",
        reference: `${a.claimNo} · ${a.registrationNo}`,
        detail: amt.insurancePending > 0 || amt.customerPending > 0 ? `${a.status}: insurance ${money(amt.insurancePending)}, customer ${money(amt.customerPending)} pending` : a.status,
        since,
        ageDays: age(since),
        dueDate: "",
        href: `/accident-claims/${a.id}`,
        dealerId: a.dealerId,
        branchId: a.branchId,
      });
    }
  }

  if (canAccess(user, "tat")) {
    const { rows } = await loadScoped(user, "tat", sp);
    for (const t of rows) {
      if (!TAT_ACTIVE_STATUSES.includes(t.status)) continue;
      const s = tatState(t, now);
      if (!s.breached) continue;
      push({
        id: `tat:${t.id}`,
        module: "TAT",
        reference: `${t.jobCardNo} · ${t.registrationNo}`,
        detail: `TAT breached: ${s.elapsedLabel} against ${t.tatLimitHours}h (${t.status})`,
        since: t.startDatetime.slice(0, 10),
        ageDays: age(t.startDatetime),
        dueDate: "",
        href: `/tat/${t.id}`,
        dealerId: t.dealerId,
        branchId: t.branchId,
        base: "High",
      });
    }
  }

  if (canAccess(user, "serviceTracker")) {
    const [v, e, c] = await Promise.all([loadScoped(user, "serviceVehicles", sp), loadScoped(user, "serviceEntries", sp), loadScoped(user, "serviceCalls", sp)]);
    const vehicles = new Map(v.rows.map((x) => [x.id, x]));
    // Services due / missed are followed up in Service Tracker itself, not here (client request).
    // latest call per service with a follow-up date due
    const latest = new Map<string, (typeof c.rows)[number]>();
    for (const call of c.rows) {
      const prev = latest.get(call.serviceId);
      if (!prev || call.callDate > prev.callDate || (call.callDate === prev.callDate && call.createdAt > prev.createdAt)) latest.set(call.serviceId, call);
    }
    const doneServices = new Set(e.rows.filter((s) => s.completedDate).map((s) => s.id));
    for (const call of latest.values()) {
      if (!call.nextFollowUpDate || call.nextFollowUpDate > today || doneServices.has(call.serviceId)) continue;
      const sv = vehicles.get(call.vehicleId);
      if (!sv) continue;
      push({
        id: `call:${call.id}`,
        module: "Follow-up call",
        reference: `${sv.frameNo} · ${sv.customerName}`,
        detail: `Call back ${sv.mobileNumber} (last: ${call.callStatus})`,
        since: call.callDate,
        ageDays: age(call.callDate),
        dueDate: call.nextFollowUpDate,
        href: `/service-tracker/${sv.id}`,
        dealerId: call.dealerId,
        branchId: call.branchId,
      });
    }
  }

  if (canAccess(user, "creditBills")) {
    const { rows } = await loadScoped(user, "creditBills", sp);
    for (const b of rows) {
      const view = creditBillView(b, today);
      if (view.status === "Credited") continue;
      push({
        id: `bill:${b.id}`,
        module: "Credit Bill",
        reference: `${b.invoiceNo} · ${b.customerName}`,
        detail: `Due ${money(view.dueAmount)} of ${money(b.billAmount)}`,
        since: b.invoiceDate,
        ageDays: view.totalDays,
        dueDate: "",
        href: `/credit-bills/${b.id}`,
        dealerId: b.dealerId,
        branchId: b.branchId,
      });
    }
  }

  if (canAccess(user, "motorChassis")) {
    const { rows } = await loadScoped(user, "motorChassis", sp);
    for (const m of rows) {
      if (REPLACEMENT_DONE_STATUSES.includes(m.status)) continue;
      push({
        id: `mc:${m.id}`,
        module: "Motor/Chassis",
        reference: `${m.frameNo} · ${m.customerName}`,
        detail: `${m.replacementType}: ${m.status}${m.temporaryMotor === "Yes" ? " (float motor fitted)" : ""}`,
        since: m.complaintDate,
        ageDays: motorChassisPendingDays(m, today),
        dueDate: "",
        href: `/motor-chassis/${m.id}`,
        dealerId: m.dealerId,
        branchId: m.branchId,
      });
    }
  }

  if (canAccess(user, "vehicleInsurance")) {
    const { rows } = await loadScoped(user, "vehicles", sp);
    for (const v of rows) {
      if (v.status !== "SOLD") continue;
      const st = insuranceStatus(v, today);
      if (st !== "Expiring Soon" && st !== "Expired") continue;
      push({
        id: `ins:${v.id}`,
        module: "Insurance",
        reference: `${v.chassisNo} · ${v.customerName}`,
        detail: `Insurance ${st.toLowerCase()} (${v.insuranceCompany}), call ${v.mobileNo}`,
        since: v.registrationDate,
        ageDays: 0,
        dueDate: v.insuranceExpiryDate,
        href: `/vehicles/${v.id}/insurance`,
        dealerId: v.dealerId,
        branchId: v.branchId,
      });
    }
  }

  if (canAccess(user, "support")) {
    const { rows } = await loadScoped(user, "supportTickets", sp);
    for (const t of rows) {
      // Super Admin follows up open tickets; dealers/branches follow up tickets awaiting their reply
      const forSuper = user.role === "SUPER_ADMIN" && (t.status === "Open" || t.status === "In Progress");
      const forUser = user.role !== "SUPER_ADMIN" && t.status === "Resolved";
      if (!forSuper && !forUser) continue;
      push({
        id: `sup:${t.id}`,
        module: "Support",
        reference: t.ticketNo,
        detail: forSuper ? `${t.status}: ${t.subject}` : `Resolved, please confirm: ${t.subject}`,
        since: t.createdAt.slice(0, 10),
        ageDays: age(t.createdAt),
        dueDate: "",
        href: `/support/${t.id}`,
        dealerId: t.dealerId,
        branchId: t.branchId,
        base: t.priority === "Critical" ? "Critical" : t.priority === "High" ? "High" : undefined,
      });
    }
  }

  if (canAccess(user, "vehicleAlerts")) {
    const { rows } = await loadScoped(user, "vehicleAlerts", sp, { status: "Active" });
    for (const a of rows) {
      push({
        id: `cva:${a.id}`,
        module: "Customer Alert",
        reference: `${a.frameNo} · ${a.customerName}`,
        detail: `${a.issue} (${a.department} / ${a.employeeName})`,
        since: todayIST(new Date(a.createdAt)),
        ageDays: age(todayIST(new Date(a.createdAt))),
        dueDate: a.targetDate,
        href: `/vehicle-alerts/${a.id}`,
        dealerId: a.dealerId,
        branchId: a.branchId,
        dateOnly: true,
      });
    }
  }

  if (canAccess(user, "complaints")) {
    for (const c of await pendingComplaints(user, sp)) {
      push({
        id: `cmp:${c.id}`,
        module: "Customer Complaint",
        reference: `${c.ticketNo} · ${c.customerName}`,
        detail: `${c.reopenCount ? "Reopened by the customer" : c.status}: ${c.subject} (${c.department}${c.assignedName ? ` / ${c.assignedName}` : ", not assigned"})`,
        since: todayIST(new Date(c.createdAt)),
        ageDays: age(todayIST(new Date(c.createdAt))),
        dueDate: "",
        href: `/complaints/${c.id}`,
        dealerId: c.dealerId,
        branchId: c.branchId,
        base: c.reopenCount ? "High" : undefined,
      });
    }
  }

  return out.sort((a, b) => PRIORITY_ORDER[a.priority] - PRIORITY_ORDER[b.priority] || b.ageDays - a.ageDays);
}

export async function listAlerts(user: SessionUser, sp: SP): Promise<{ rows: Row[]; stats: Stat[] }> {
  const [all, names] = await Promise.all([collectAlerts(user, sp), nameMaps()]);
  const list = all
    .filter((a) => !sp.module || a.module === sp.module)
    .filter((a) => !sp.priority || a.priority === sp.priority)
    .filter((a) => !sp.state || a.state === sp.state)
    .filter((a) => matches(sp.q, a.reference, a.detail));
  const rows: Row[] = list.map((a) => ({
    id: a.id,
    href: a.href,
    priority: a.priority,
    state: a.state,
    module: a.module,
    reference: a.reference,
    detail: a.detail,
    since: a.since,
    ageDays: a.ageDays,
    dueDate: a.dueDate,
    branch: names.branch.get(a.branchId) ?? "—",
    dealer: names.dealer.get(a.dealerId) ?? "—",
  }));
  const stats: Stat[] = [
    { label: "Open follow-ups", value: String(all.length), tone: "blue" },
    { label: "Overdue", value: String(all.filter((a) => a.state === "Overdue").length), tone: "red", href: "/alerts?state=Overdue" },
    { label: "Due today", value: String(all.filter((a) => a.state === "Due today").length), tone: "orange", href: "/alerts?state=Due+today" },
    { label: "High / critical", value: String(all.filter((a) => a.priority === "High" || a.priority === "Critical").length), tone: "purple", href: "/alerts?priority=High" },
  ];
  return { rows, stats };
}
