import "server-only";
import { nowISTLocal } from "@/lib/dates";
import type { FormSection } from "@/lib/forms";
import type { SessionUser } from "@/lib/permissions";
import { DEFAULT_TAT_LIMIT_HOURS, durationLabel, TAT_ACTIVE_STATUSES, TAT_STATUSES, tatState } from "@/lib/rules";
import type { Column, Row, Stat } from "@/lib/table";
import { dateFilter, loadScoped, matches, type SP } from "@/server/common";
import { nameMaps } from "@/server/scope";

export const DELAY_REASONS = ["Waiting for parts", "Customer approval pending", "Technician unavailable", "Insurance approval", "Major repair", "Other"] as const;

const OTHER_REASON = { field: "delayReason", in: ["Other"] };

/** Frame number lookup -> TAT fields (job card no. = the vehicle's open job card in this dealer). */
export const TAT_AUTOFILL = {
  field: "frameNo",
  map: { registrationNo: "registrationNo", customerName: "customerName", mobile: "customerNumber", customerType: "customerType", jobCardNo: "jobCardNo" },
};

export const tatSections: FormSection[] = [
  {
    title: "Vehicle & customer",
    fields: [
      { name: "jobCardNo", label: "Job card no.", required: true, uppercase: true, maxLength: 30 },
      { name: "registrationNo", label: "Registration no.", required: true, uppercase: true, maxLength: 20 },
      { name: "frameNo", label: "Frame no.", uppercase: true, maxLength: 30 },
      { name: "customerName", label: "Customer name", required: true, maxLength: 120 },
      { name: "customerNumber", label: "Customer mobile", type: "mobile", required: true },
      { name: "customerType", label: "Customer type", type: "select", dynamic: true, dependsOn: "branchId", required: true },
    ],
  },
  {
    title: "Work time",
    fields: [
      { name: "vehicleInDatetime", label: "Vehicle in (date & time)", type: "datetime", required: true },
      { name: "startDatetime", label: "Work start (date & time)", type: "datetime", required: true, hint: "TAT is measured from work start." },
      { name: "stopDatetime", label: "Work stop (date & time)", type: "datetime", hint: "When work stopped. TAT = work start to work stop." },
      { name: "tatLimitHours", label: "TAT limit (hours)", type: "number", required: true, min: 1, max: 720 },
    ],
  },
  {
    title: "Status & delivery",
    fields: [
      { name: "status", label: "Status", type: "select", options: TAT_STATUSES, required: true },
      { name: "resolvedDatetime", label: "Resolved (date & time)", type: "datetime", showIf: { field: "status", in: ["Resolved", "Closed"] }, requiredIf: { field: "status", in: ["Resolved", "Closed"] } },
      { name: "deliveryDatetime", label: "Delivered (date & time)", type: "datetime", requiredIf: { field: "status", in: ["Closed"] } },
      { name: "delayReason", label: "Delay reason", type: "select", options: DELAY_REASONS, hint: "Required when the TAT limit is crossed." },
      { name: "delayReasonOther", label: "Other delay reason", maxLength: 200, showIf: OTHER_REASON, requiredIf: OTHER_REASON },
      { name: "remark", label: "Remark", type: "textarea", maxLength: 1000 },
    ],
  },
];

/** "Other" shows the reason typed by the user. */
export const delayReasonLabel = (t: { delayReason: string; delayReasonOther?: string }) => (t.delayReason === "Other" && t.delayReasonOther ? `Other: ${t.delayReasonOther}` : t.delayReason);

/** List and Excel export in working order: vehicle, times, result, status. */
export const tatColumns: Column[] = [
  { key: "jobCardNo", label: "Job card no.", type: "mono", link: true },
  { key: "registrationNo", label: "Registration no." },
  { key: "frameNo", label: "Frame no.", exportOnly: true },
  { key: "customerName", label: "Customer name" },
  { key: "customerNumber", label: "Mobile no.", exportOnly: true },
  { key: "customerType", label: "Customer type", exportOnly: true },
  { key: "vehicleInDatetime", label: "Vehicle in", type: "datetime", exportOnly: true },
  { key: "startDatetime", label: "Work start", type: "datetime" },
  { key: "stopDatetime", label: "Work stop", type: "datetime" },
  { key: "tatLimitHours", label: "Limit (h)", type: "number" },
  { key: "elapsed", label: "TAT time" },
  { key: "elapsedHours", label: "TAT hours", type: "number", exportOnly: true },
  { key: "tat", label: "TAT", type: "badge" },
  { key: "status", label: "Status", type: "badge" },
  { key: "delayReason", label: "Delay reason" },
  { key: "resolvedDatetime", label: "Resolved", type: "datetime", exportOnly: true },
  { key: "deliveryDatetime", label: "Delivered", type: "datetime", exportOnly: true },
  { key: "totalVehicleTime", label: "Total vehicle time", exportOnly: true },
  { key: "remark", label: "Remark", exportOnly: true },
  { key: "branch", label: "Branch" },
  { key: "dealer", label: "Dealer", exportOnly: true },
];

export async function listTat(user: SessionUser, sp: SP): Promise<{ rows: Row[]; stats: Stat[] }> {
  const [{ rows: all }, names] = await Promise.all([loadScoped(user, "tat", sp), nameMaps()]);
  const now = nowISTLocal();
  const withState = all.map((t) => ({ t, s: tatState(t, now) }));
  const list = withState
    .filter(({ t }) => !sp.status || (sp.status === "Active" ? TAT_ACTIVE_STATUSES.includes(t.status) : t.status === sp.status))
    .filter(({ s }) => !sp.tat || (sp.tat === "Breached") === s.breached)
    .filter(({ t }) => dateFilter(sp, t.vehicleInDatetime.slice(0, 10)))
    .filter(({ t }) => matches(sp.q, t.jobCardNo, t.registrationNo, t.frameNo, t.customerName, t.customerNumber))
    .sort((a, b) => b.t.vehicleInDatetime.localeCompare(a.t.vehicleInDatetime));
  const rows: Row[] = list.map(({ t, s }) => ({
    id: t.id,
    href: `/tat/${t.id}`,
    jobCardNo: t.jobCardNo,
    registrationNo: t.registrationNo,
    frameNo: t.frameNo,
    customerName: t.customerName,
    customerNumber: t.customerNumber,
    customerType: t.customerType,
    vehicleInDatetime: t.vehicleInDatetime,
    startDatetime: t.startDatetime,
    resolvedDatetime: t.resolvedDatetime,
    deliveryDatetime: t.deliveryDatetime,
    stopDatetime: t.stopDatetime ?? "",
    tatLimitHours: t.tatLimitHours,
    elapsed: s.elapsedLabel,
    elapsedHours: Math.round((s.elapsedMs / 3_600_000) * 100) / 100,
    tat: s.breached ? "Breached" : "Within TAT",
    status: t.status,
    delayReason: delayReasonLabel(t),
    totalVehicleTime: s.totalVehicleTimeLabel,
    remark: t.remark,
    branch: names.branch.get(t.branchId) ?? "—",
    dealer: names.dealer.get(t.dealerId) ?? "—",
  }));
  const active = withState.filter(({ t }) => TAT_ACTIVE_STATUSES.includes(t.status));
  const done = withState.filter(({ t }) => !TAT_ACTIVE_STATUSES.includes(t.status));
  const avg = done.length ? done.reduce((s, x) => s + x.s.elapsedMs, 0) / done.length : 0;
  const stats: Stat[] = [
    { label: "Active jobs", value: String(active.length), tone: "blue", href: "/tat?status=Active" },
    { label: "Breached (active)", value: String(active.filter((x) => x.s.breached).length), tone: "red", href: "/tat?status=Active&tat=Breached" },
    { label: "Parts on the way", value: String(active.filter((x) => x.t.status === "Parts On The Way").length), tone: "orange", href: "/tat?status=Parts+On+The+Way" },
    { label: "Resolved / closed", value: String(done.length), tone: "green", sub: `${done.filter((x) => !x.s.breached).length} within TAT` },
    { label: "Average TAT", value: durationLabel(avg), tone: "purple", sub: "resolved jobs" },
  ];
  return { rows, stats };
}

export { DEFAULT_TAT_LIMIT_HOURS };
