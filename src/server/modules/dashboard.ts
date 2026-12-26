import "server-only";
import { nowISTLocal, todayIST } from "@/lib/dates";
import { count, moneyShort } from "@/lib/format";
import { canAccess, otherClaimDepartmentFilter, type SessionUser } from "@/lib/permissions";
import {
  accidentAmounts,
  claimPending,
  CLAIM_STATUSES,
  creditBillView,
  insuranceStatus,
  otherClaimView,
  REPLACEMENT_DONE_STATUSES,
  serviceStatus,
  TAT_ACTIVE_STATUSES,
  tatState,
} from "@/lib/rules";
import type { Stat, Tone } from "@/lib/table";
import { loadScoped, type SP } from "@/server/common";
import { collectAlerts } from "./alerts";
import { pendingComplaints } from "./complaints";

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const STATUS_TONE: Record<string, Tone> = { Pending: "orange", "Partially Credited": "blue", Credited: "green", Rejected: "red", Hold: "purple" };

function lastMonths(n: number, today: string): string[] {
  const [y, m] = today.split("-").map(Number);
  const out: string[] = [];
  for (let i = n - 1; i >= 0; i--) {
    const d = new Date(Date.UTC(y, m - 1 - i, 1));
    out.push(d.toISOString().slice(0, 7));
  }
  return out;
}

export interface DashboardData {
  stats: Stat[];
  claimMix: { label: string; value: number; tone: Tone }[] | null;
  trend: { label: string; values: number[] }[] | null;
  service: { label: string; value: number; tone: Tone }[] | null;
  tat: { label: string; value: number; tone: Tone }[] | null;
  alerts: { label: string; value: number; tone: Tone }[];
  vehicles: { label: string; value: number; tone: Tone }[] | null;
}

export async function dashboardData(user: SessionUser, sp: SP): Promise<DashboardData> {
  const today = todayIST();
  const month = today.slice(0, 7);
  const stats: Stat[] = [];
  const data: DashboardData = { stats, claimMix: null, trend: null, service: null, tat: null, alerts: [], vehicles: null };

  if (canAccess(user, "vehicles")) {
    const { rows } = await loadScoped(user, "vehicles", sp);
    const stock = rows.filter((v) => v.status === "STOCK");
    const soldMonth = rows.filter((v) => v.status === "SOLD" && v.registrationDate.startsWith(month)).length;
    const expiring = rows.filter((v) => v.status === "SOLD" && ["Expiring Soon", "Expired"].includes(insuranceStatus(v, today))).length;
    stats.push({ label: "Vehicles in stock", value: count(stock.length), tone: "blue", href: "/vehicles?status=STOCK", sub: `${soldMonth} retail sold this month` });
    if (canAccess(user, "vehicleInsurance")) stats.push({ label: "Insurance follow-up", value: count(expiring), tone: "orange", href: "/vehicles/insurance?insurance=Expiring+Soon", sub: "expiring or expired" });
    data.vehicles = [
      { label: "Stock", value: stock.length, tone: "blue" },
      { label: "Retail sold", value: rows.filter((v) => v.status === "SOLD").length, tone: "green" },
      { label: "Other dealer sold", value: rows.filter((v) => v.status === "OTHER DEALER SOLD").length, tone: "purple" },
    ];
  }

  if (canAccess(user, "warranty") || canAccess(user, "fsc")) {
    const { rows } = await loadScoped(user, "claims", sp);
    const visible = rows.filter((c) => canAccess(user, c.claimType === "Warranty" ? "warranty" : "fsc"));
    const pending = visible.reduce((s, c) => s + claimPending(c.claimValue, c.creditValue, c.rejectionValue), 0);
    const open = visible.filter((c) => claimPending(c.claimValue, c.creditValue, c.rejectionValue) > 0 && c.status !== "Rejected").length;
    stats.push({ label: "Warranty + FSC pending", value: moneyShort(pending), tone: "orange", href: `/claims/${canAccess(user, "warranty") ? "warranty" : "fsc"}?status=Pending`, sub: `${open} open claims` });
    stats.push({ label: "Credited (claims)", value: moneyShort(visible.reduce((s, c) => s + c.creditValue, 0)), tone: "green", sub: `of ${moneyShort(visible.reduce((s, c) => s + c.claimValue, 0))} claimed` });
    data.claimMix = CLAIM_STATUSES.map((s) => ({ label: s, value: visible.filter((c) => c.status === s).length, tone: STATUS_TONE[s] ?? "gray" }));
    data.trend = lastMonths(6, today).map((m) => {
      const inMonth = visible.filter((c) => c.invoiceDate.startsWith(m));
      return { label: `${MONTHS[Number(m.slice(5)) - 1]} ${m.slice(2, 4)}`, values: [inMonth.reduce((s, c) => s + c.claimValue, 0), inMonth.reduce((s, c) => s + c.creditValue, 0)] };
    });
  }

  if (canAccess(user, "otherClaims")) {
    const dept = otherClaimDepartmentFilter(user);
    const { rows } = await loadScoped(user, "otherClaims", sp);
    const visible = dept ? rows.filter((c) => c.claimDepartment === dept) : rows;
    const views = visible.map((c) => otherClaimView(c, today));
    stats.push({ label: "Other claims pending", value: moneyShort(views.reduce((s, v) => s + v.pendingValue, 0)), tone: "purple", href: "/other-claims?status=Processing", sub: `${views.filter((v) => v.claimStatus === "Pending").length} not sent yet` });
  }

  if (canAccess(user, "accident")) {
    const { rows } = await loadScoped(user, "accidentClaims", sp);
    const open = rows.filter((a) => a.status !== "Claim Closed");
    stats.push({ label: "Accident claims open", value: count(open.length), tone: "red", href: "/accident-claims", sub: `insurance pending ${moneyShort(open.reduce((s, a) => s + accidentAmounts(a).insurancePending, 0))}` });
  }

  if (canAccess(user, "tat")) {
    const { rows } = await loadScoped(user, "tat", sp);
    const now = nowISTLocal();
    const active = rows.filter((t) => TAT_ACTIVE_STATUSES.includes(t.status));
    const breached = active.filter((t) => tatState(t, now).breached).length;
    const done = rows.filter((t) => !TAT_ACTIVE_STATUSES.includes(t.status));
    stats.push({ label: "TAT active jobs", value: count(active.length), tone: breached ? "red" : "teal", href: "/tat?status=Active", sub: `${breached} breached` });
    data.tat = [
      { label: "Active within TAT", value: active.length - breached, tone: "teal" },
      { label: "Active breached", value: breached, tone: "red" },
      { label: "Done within TAT", value: done.filter((t) => !tatState(t, now).breached).length, tone: "green" },
      { label: "Done after TAT", value: done.filter((t) => tatState(t, now).breached).length, tone: "orange" },
    ];
  }

  if (canAccess(user, "serviceTracker")) {
    const { rows } = await loadScoped(user, "serviceEntries", sp);
    const st = rows.map((e) => serviceStatus(e, today));
    const by = (s: string) => st.filter((x) => x === s).length;
    stats.push({ label: "Services due", value: count(by("Due")), tone: "orange", href: "/service-tracker?status=Due", sub: `${by("Appointment Missed / Service Not Done")} missed` });
    data.service = [
      { label: "Due", value: by("Due"), tone: "orange" },
      { label: "Appointment booked", value: by("Appointment Booked"), tone: "blue" },
      { label: "Missed / not done", value: by("Appointment Missed / Service Not Done"), tone: "red" },
      { label: "Upcoming", value: by("Upcoming"), tone: "gray" },
      { label: "Completed", value: by("Completed"), tone: "green" },
    ];
  }

  if (canAccess(user, "creditBills")) {
    const { rows } = await loadScoped(user, "creditBills", sp);
    const views = rows.map((b) => creditBillView(b, today));
    stats.push({ label: "Credit bills due", value: moneyShort(views.reduce((s, v) => s + v.dueAmount, 0)), tone: "orange", href: "/credit-bills?status=Pending", sub: `${views.filter((v) => v.status !== "Credited").length} bills open` });
  }

  if (canAccess(user, "motorChassis")) {
    const { rows } = await loadScoped(user, "motorChassis", sp);
    stats.push({ label: "Motor / chassis open", value: count(rows.filter((m) => !REPLACEMENT_DONE_STATUSES.includes(m.status)).length), tone: "purple", href: "/motor-chassis" });
  }

  if (canAccess(user, "complaints")) {
    const pending = await pendingComplaints(user, sp);
    stats.push({ label: "Customer complaints", value: count(pending.length), tone: pending.length ? "red" : "green", href: "/complaints", sub: `${pending.filter((c) => c.status === "Open").length} new, not started` });
  }

  if (canAccess(user, "alerts")) {
    const alerts = await collectAlerts(user, sp);
    const overdue = alerts.filter((a) => a.state === "Overdue").length;
    stats.unshift({ label: "Follow-ups", value: count(alerts.length), tone: overdue ? "red" : "blue", href: "/alerts", sub: `${overdue} overdue` });
    const byModule = new Map<string, number>();
    for (const a of alerts) byModule.set(a.module, (byModule.get(a.module) ?? 0) + 1);
    data.alerts = [...byModule.entries()].sort((a, b) => b[1] - a[1]).map(([label, value]) => ({ label, value, tone: "orange" as Tone }));
  }
  return data;
}
