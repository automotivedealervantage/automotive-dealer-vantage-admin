import "server-only";
import { todayIST } from "@/lib/dates";
import type { FormSection } from "@/lib/forms";
import type { SessionUser } from "@/lib/permissions";
import type { Column, Row, Stat } from "@/lib/table";
import { fyOf, INFLOW_CATEGORIES, inflowCategory, isFy, JOB_CARD_STATUSES, JOB_TYPES, monthLabel, resolveMonth } from "@/lib/wpr";
import { dateFilter, loadScoped, matches, type SP } from "@/server/common";
import { nameMaps } from "@/server/scope";
import { wprSettings } from "@/server/wpr/settings";

export const jobCardSections = (mode: "create" | "edit"): FormSection[] => [
  {
    title: "Job card",
    fields: [
      {
        name: "jobCardNo",
        label: "Job card no.",
        required: true,
        uppercase: true,
        maxLength: 30,
        readOnly: mode === "edit",
        hint: mode === "edit" ? "The job card number cannot be changed." : "Unique in the branch: each job card is counted once.",
      },
      { name: "jobCardDate", label: "Job card date", type: "date", required: true, notFuture: true, hint: "Decides the report month." },
      { name: "jobType", label: "Job type", type: "select", options: JOB_TYPES, required: true },
      { name: "status", label: "Status", type: "select", options: JOB_CARD_STATUSES, required: true },
      { name: "serviceAdvisor", label: "Service advisor", maxLength: 80 },
    ],
  },
  {
    title: "Vehicle & customer",
    fields: [
      { name: "registrationNo", label: "Registration no.", uppercase: true, maxLength: 20 },
      { name: "frameNo", label: "Frame no.", uppercase: true, maxLength: 30 },
      { name: "customerName", label: "Customer name", maxLength: 120 },
      { name: "customerMobile", label: "Customer mobile", type: "mobile" },
      { name: "remarks", label: "Remarks", type: "textarea", maxLength: 500, wide: true },
    ],
  },
];

export const jobCardColumns: Column[] = [
  { key: "jobCardNo", label: "Job card", type: "mono", link: true },
  { key: "jobCardDate", label: "Date", type: "date" },
  { key: "jobType", label: "Job type" },
  { key: "category", label: "Inflow category", type: "badge" },
  { key: "status", label: "Status", type: "badge" },
  { key: "counted", label: "Counted" },
  { key: "registrationNo", label: "Reg. no." },
  { key: "customerName", label: "Customer" },
  { key: "branch", label: "Branch" },
  { key: "dealer", label: "Dealer", exportOnly: true },
  { key: "month", label: "Report month", exportOnly: true },
  { key: "frameNo", label: "Frame no.", exportOnly: true },
  { key: "customerMobile", label: "Mobile", exportOnly: true },
  { key: "serviceAdvisor", label: "Service advisor", exportOnly: true },
  { key: "source", label: "Source", exportOnly: true },
  { key: "remarks", label: "Remarks", exportOnly: true },
];

/** FY selected in the URL, else the current FY. */
export function selectedFy(sp: SP): string {
  return isFy(sp.fy) ? sp.fy : fyOf(todayIST());
}

export async function listJobCards(user: SessionUser, sp: SP): Promise<{ rows: Row[]; stats: Stat[]; fy: string; countedStatuses: string[]; isDefaultRule: boolean }> {
  const fy = selectedFy(sp);
  const [{ rows: all }, names, settings] = await Promise.all([loadScoped(user, "jobCards", sp, { fy }), nameMaps(), wprSettings()]);
  const counted = new Set(settings.countedStatuses);
  const month = resolveMonth(fy, sp.month);
  const list = all
    .filter((j) => !sp.month || j.month === month)
    .filter((j) => !sp.category || inflowCategory(j.jobType) === sp.category)
    .filter((j) => !sp.status || j.status === sp.status)
    .filter((j) => dateFilter(sp, j.jobCardDate))
    .filter((j) => matches(sp.q, j.jobCardNo, j.registrationNo, j.frameNo, j.customerName, j.customerMobile, j.serviceAdvisor))
    .sort((a, b) => b.jobCardDate.localeCompare(a.jobCardDate) || b.jobCardNo.localeCompare(a.jobCardNo));
  const rows: Row[] = list.map((j) => ({
    id: j.id,
    href: `/job-cards/${j.id}`,
    jobCardNo: j.jobCardNo,
    jobCardDate: j.jobCardDate,
    month: monthLabel(j.month, true),
    jobType: j.jobType,
    category: inflowCategory(j.jobType) ?? "Not mapped",
    status: j.status,
    counted: counted.has(j.status) ? "Yes" : "No",
    registrationNo: j.registrationNo,
    frameNo: j.frameNo,
    customerName: j.customerName,
    customerMobile: j.customerMobile,
    serviceAdvisor: j.serviceAdvisor,
    source: j.source,
    remarks: j.remarks,
    branch: names.branch.get(j.branchId) ?? "—",
    dealer: names.dealer.get(j.dealerId) ?? "—",
  }));
  const countedRows = list.filter((j) => counted.has(j.status));
  const per = (c: string) => countedRows.filter((j) => inflowCategory(j.jobType) === c).length;
  const stats: Stat[] = [
    { label: "Vehicle inflow", value: countedRows.length.toLocaleString("en-IN"), tone: "blue", sub: `${list.length - countedRows.length} not counted (status)` },
    ...INFLOW_CATEGORIES.map((c, i) => ({
      label: c,
      value: per(c).toLocaleString("en-IN"),
      tone: (["green", "orange", "teal", "purple", "red"] as const)[i],
    })),
  ];
  return { rows, stats, fy, countedStatuses: settings.countedStatuses, isDefaultRule: settings.isDefault };
}
