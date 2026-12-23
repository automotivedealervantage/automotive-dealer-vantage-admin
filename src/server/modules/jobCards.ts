import "server-only";
import { todayIST } from "@/lib/dates";
import type { FormSection } from "@/lib/forms";
import type { SessionUser } from "@/lib/permissions";
import { ACTIONS_COLUMN, type Column, type Row, type Stat } from "@/lib/table";
import type { JobCard } from "@/lib/types";
import { fyOf, INFLOW_CATEGORIES, inflowCategory, isFy, JOB_TYPES, monthLabel, nextJobCardNo, resolveMonth } from "@/lib/wpr";
import { dateFilter, loadScoped, matches, type SP } from "@/server/common";
import { nameMaps } from "@/server/scope";
import { getStore } from "@/server/store";
import { wprSettings } from "@/server/wpr/settings";

const ACCIDENT = { field: "jobType", in: ["Accident"] };

/**
 * Job card form. Vehicle & customer come first: typing the frame number fills
 * them from Vehicle Master. The status is automatic (see jobCardStatus) and
 * the number is automatic after a branch's first job card.
 */
export const jobCardSections = (mode: "create" | "edit"): FormSection[] => [
  {
    title: "Vehicle & customer",
    fields: [
      { name: "frameNo", label: "Frame no.", uppercase: true, maxLength: 30, hint: "Type the frame number: customer and vehicle details fill in from Vehicle Master." },
      { name: "registrationNo", label: "Registration no.", uppercase: true, maxLength: 15, placeholder: "MH12AB1234", requiredIf: ACCIDENT },
      { name: "modelDescription", label: "Model", maxLength: 120 },
      { name: "customerName", label: "Customer name", maxLength: 120, requiredIf: ACCIDENT },
      { name: "customerMobile", label: "Customer mobile", type: "mobile", requiredIf: ACCIDENT },
    ],
  },
  {
    title: "Job card",
    fields: [
      {
        name: "jobCardNo",
        label: "Job card no.",
        uppercase: true,
        maxLength: 30,
        readOnly: mode === "edit",
        hint: mode === "edit" ? "The job card number cannot be changed." : undefined,
      },
      { name: "jobCardDate", label: "Job card date", type: "date", required: true, notFuture: true, hint: "Decides the report month." },
      { name: "jobType", label: "Job type", type: "select", options: JOB_TYPES, required: true },
      { name: "serviceAdvisorId", label: "Service advisor", type: "select", dynamic: true, dependsOn: "branchId", hint: "From Employees (designation Service Advisor)." },
      { name: "technicianId", label: "Technician", type: "select", dynamic: true, dependsOn: "branchId", hint: "Assigning a technician makes the job card Allocated." },
      { name: "remarks", label: "Remarks", type: "textarea", maxLength: 500, wide: true },
    ],
  },
  {
    title: "Accident: policy details",
    fields: [
      { name: "customerType", label: "Customer type", type: "select", dynamic: true, dependsOn: "branchId", showIf: ACCIDENT, requiredIf: ACCIDENT },
      { name: "insuranceCompany", label: "Insurance company", maxLength: 120, showIf: ACCIDENT, requiredIf: ACCIDENT },
      { name: "policyNo", label: "Policy no.", uppercase: true, maxLength: 60, showIf: ACCIDENT },
      { name: "insuranceExpiryDate", label: "Policy expiry date", type: "date", showIf: ACCIDENT },
    ],
  },
  ...(mode === "edit"
    ? [
        {
          title: "Work progress (status updates automatically)",
          fields: [
            // Hidden (client, 23 Dec 2026): only the status is entered.
            // { name: "invoiceNo", label: "Invoice no.", uppercase: true, maxLength: 40 },
            // { name: "invoiceDate", label: "Invoice date", type: "date" as const, notFuture: true },
            // { name: "invoiceValue", label: "Invoice value (₹)", type: "money" as const, hint: "0 if nothing was charged." },
            { name: "workStatus", label: "Job status", type: "select" as const, options: ["Job Complete", "Closed"], hint: "Closed = the vehicle is delivered. Assign the technician first." },
            { name: "cancelReason", label: "Cancel reason", type: "textarea" as const, maxLength: 300, hint: "Fill only to cancel this job card." },
          ],
        },
      ]
    : []),
];

/** The status choice of the form for a saved job card. */
export const workStatusOf = (j: Pick<JobCard, "closedDate" | "jobCompletedDate">) => (j.closedDate ? "Closed" : j.jobCompletedDate ? "Job Complete" : "");

/** Frame number lookup -> job card fields. */
export const JOB_CARD_AUTOFILL = {
  field: "frameNo",
  map: {
    registrationNo: "registrationNo",
    modelDescription: "modelDescription",
    customerName: "customerName",
    mobile: "customerMobile",
    customerType: "customerType",
    insuranceCompany: "insuranceCompany",
    policyNo: "policyNo",
    insuranceExpiryDate: "insuranceExpiryDate",
  },
};

/** Settings document holding a branch's last job card number. */
export const jobCardSeriesId = (branchId: string) => `jobCardSeries_${branchId}`;

/** Next automatic job card number per branch (branches without a series are absent). */
export async function jobCardSeries(): Promise<Map<string, string>> {
  const all = await getStore().list("settings");
  const out = new Map<string, string>();
  for (const s of all) {
    if (!s.id.startsWith("jobCardSeries_") || !s.lastJobCardNo) continue;
    const next = nextJobCardNo(s.lastJobCardNo);
    if (next) out.set(s.id.slice("jobCardSeries_".length), next);
  }
  return out;
}

/** Same order as the TVS DMS job card list, so staff find the columns where they expect them. */
export const jobCardColumns: Column[] = [
  { key: "jobCardNo", label: "Job card no.", type: "mono", link: true },
  { key: "jobCardDate", label: "Job card date", type: "date" },
  { key: "customerName", label: "Customer name" },
  { key: "registrationNo", label: "Registration no." },
  { key: "frameNo", label: "Frame no." },
  { key: "status", label: "Status", type: "badge" },
  { key: "modelDescription", label: "Model" },
  { key: "jobType", label: "Job type" },
  { key: "customerMobile", label: "Mobile no." },
  { key: "serviceAdvisor", label: "Service advisor" },
  { key: "technician", label: "Technician" },
  { key: "branch", label: "Branch" },
  ACTIONS_COLUMN,
  { key: "category", label: "Inflow category", exportOnly: true },
  { key: "counted", label: "Counted in inflow", exportOnly: true },
  { key: "dealer", label: "Dealer", exportOnly: true },
  { key: "month", label: "Report month", exportOnly: true },
  // Hidden (client, 23 Dec 2026): the job card shows only its status.
  // { key: "jobCompletedDate", label: "Job complete", type: "date", exportOnly: true },
  // { key: "invoiceNo", label: "Invoice no.", exportOnly: true },
  // { key: "invoiceDate", label: "Invoice date", type: "date", exportOnly: true },
  // { key: "invoiceValue", label: "Invoice value", type: "money", exportOnly: true },
  // { key: "closedDate", label: "Closed / delivered", type: "date", exportOnly: true },
  { key: "insuranceCompany", label: "Insurance company", exportOnly: true },
  { key: "policyNo", label: "Policy no.", exportOnly: true },
  { key: "source", label: "Source", exportOnly: true },
  { key: "remarks", label: "Remarks", exportOnly: true },
];

/** A Closed job card is final; only Super Admin can still correct it. */
export function jobCardEditable(user: SessionUser, j: { status: string }): boolean {
  return j.status !== "Closed" || user.role === "SUPER_ADMIN";
}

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
    .filter((j) => matches(sp.q, j.jobCardNo, j.registrationNo, j.frameNo, j.customerName, j.customerMobile, j.serviceAdvisor, j.technician))
    .sort((a, b) => b.jobCardDate.localeCompare(a.jobCardDate) || b.jobCardNo.localeCompare(a.jobCardNo));
  const rows: Row[] = list.map((j) => ({
    id: j.id,
    href: `/job-cards/${j.id}`,
    editHref: jobCardEditable(user, j) ? `/job-cards/${j.id}/edit` : undefined,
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
    technician: j.technician ?? "",
    modelDescription: j.modelDescription ?? "",
    jobCompletedDate: j.jobCompletedDate ?? "",
    invoiceNo: j.invoiceNo ?? "",
    invoiceDate: j.invoiceDate ?? "",
    invoiceValue: j.invoiceValue ?? null,
    closedDate: j.closedDate ?? "",
    insuranceCompany: j.insuranceCompany ?? "",
    policyNo: j.policyNo ?? "",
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
