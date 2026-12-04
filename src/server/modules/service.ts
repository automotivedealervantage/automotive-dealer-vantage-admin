import "server-only";
import { todayIST } from "@/lib/dates";
import type { FormSection } from "@/lib/forms";
import type { SessionUser } from "@/lib/permissions";
import { CALL_STATUSES, CUSTOMER_RESPONSES, SERVICE_PAYMENT_STATUSES, SERVICE_STATUSES, serviceLabel, serviceStatus } from "@/lib/rules";
import type { Column, Row, Stat } from "@/lib/table";
import type { ServiceCall, ServiceEntry } from "@/lib/types";
import { dateFilter, loadScoped, matches, type SP } from "@/server/common";
import { nameMaps } from "@/server/scope";

export const serviceVehicleSections: FormSection[] = [
  {
    title: "Vehicle",
    fields: [
      { name: "frameNo", label: "Frame / chassis no.", required: true, uppercase: true, maxLength: 30 },
      { name: "engNo", label: "Engine no.", uppercase: true, maxLength: 30 },
      { name: "partDesc", label: "Model description", required: true, maxLength: 120 },
      { name: "tvsmInvoiceNo", label: "TVSM invoice no.", uppercase: true, maxLength: 40 },
      { name: "tvsmBillingDate", label: "TVSM billing date", type: "date", notFuture: true },
      { name: "purchaseType", label: "Purchase type", type: "select", options: ["TVSM", "DEALER"] },
      { name: "purchaseDealerName", label: "Purchase dealer", maxLength: 120, showIf: { field: "purchaseType", in: ["DEALER"] } },
    ],
  },
  {
    title: "Customer & sale",
    fields: [
      { name: "customerName", label: "Customer name", required: true, maxLength: 120 },
      { name: "mobileNumber", label: "Customer mobile", type: "mobile", required: true },
      { name: "customerType", label: "Customer type", type: "select", dynamic: true, dependsOn: "branchId", required: true },
      { name: "saleDate", label: "Sale date", type: "date", required: true, notFuture: true, hint: "Services 1-6 are scheduled from this date." },
      { name: "assignedCre", label: "Assigned CRE", maxLength: 80 },
    ],
  },
];

export const serviceEntrySections: FormSection[] = [
  {
    title: "Appointment",
    fields: [{ name: "appointmentDate", label: "Appointment date", type: "date", hint: "Leave blank if no appointment is booked." }],
  },
  {
    title: "Service done",
    fields: [
      { name: "completedDate", label: "Service completed date", type: "date", notFuture: true },
      { name: "serviceInvoiceNo", label: "Service invoice / job card no.", uppercase: true, maxLength: 40 },
      { name: "serviceCenter", label: "Service center", maxLength: 120 },
      { name: "advisorName", label: "Service advisor", maxLength: 80 },
      { name: "billAmount", label: "Bill amount (₹)", type: "money" },
      { name: "paymentStatus", label: "Payment status", type: "select", options: SERVICE_PAYMENT_STATUSES, required: true },
      { name: "remarks", label: "Remarks", type: "textarea", maxLength: 1000 },
    ],
  },
];

export function callSections(services: ServiceEntry[]): FormSection[] {
  return [
    {
      title: "Follow-up call",
      fields: [
        {
          name: "serviceId",
          label: "For service",
          type: "select",
          required: true,
          options: services.map((s) => ({ value: s.id, label: serviceLabel(s.serviceNo) })),
        },
        { name: "callDate", label: "Call date", type: "date", required: true, notFuture: true },
        { name: "callStatus", label: "Call status", type: "select", options: CALL_STATUSES, required: true },
        { name: "customerResponse", label: "Customer response", type: "select", options: CUSTOMER_RESPONSES, showIf: { field: "callStatus", in: ["Connected"] }, requiredIf: { field: "callStatus", in: ["Connected"] } },
        { name: "nextFollowUpDate", label: "Next follow-up date", type: "date" },
        { name: "callRemarks", label: "Call remarks", type: "textarea", maxLength: 1000 },
      ],
    },
  ];
}

export const dueColumns: Column[] = [
  { key: "frameNo", label: "Frame no.", type: "mono", link: true },
  { key: "customerName", label: "Customer" },
  { key: "mobileNumber", label: "Mobile" },
  { key: "partDesc", label: "Model" },
  { key: "service", label: "Service" },
  { key: "dueStartDate", label: "Due from", type: "date" },
  { key: "dueEndDate", label: "Due to", type: "date" },
  { key: "status", label: "Status", type: "badge" },
  { key: "appointmentDate", label: "Appointment", type: "date" },
  { key: "lastCall", label: "Last call" },
  { key: "nextFollowUp", label: "Next follow-up", type: "date" },
  { key: "assignedCre", label: "CRE" },
  { key: "branch", label: "Branch" },
  { key: "dealer", label: "Dealer", exportOnly: true },
  { key: "saleDate", label: "Sale date", type: "date", exportOnly: true },
  { key: "serviceType", label: "Free / paid", exportOnly: true },
  { key: "completedDate", label: "Completed", type: "date", exportOnly: true },
  { key: "billAmount", label: "Bill amount", type: "money", exportOnly: true },
  { key: "paymentStatus", label: "Payment", exportOnly: true },
  { key: "serviceInvoiceNo", label: "Service invoice", exportOnly: true },
];

export const vehicleListColumns: Column[] = [
  { key: "frameNo", label: "Frame no.", type: "mono", link: true },
  { key: "customerName", label: "Customer" },
  { key: "mobileNumber", label: "Mobile" },
  { key: "partDesc", label: "Model" },
  { key: "saleDate", label: "Sale date", type: "date" },
  { key: "completed", label: "Services done", type: "number" },
  { key: "nextService", label: "Next service" },
  { key: "nextStatus", label: "Status", type: "badge" },
  { key: "assignedCre", label: "CRE" },
  { key: "branch", label: "Branch" },
  { key: "dealer", label: "Dealer", exportOnly: true },
  { key: "engNo", label: "Engine no.", exportOnly: true },
  { key: "customerType", label: "Customer type", exportOnly: true },
];

function latestCall(calls: ServiceCall[]): ServiceCall | undefined {
  return [...calls].sort((a, b) => b.callDate.localeCompare(a.callDate) || b.createdAt.localeCompare(a.createdAt))[0];
}

export async function loadServiceData(user: SessionUser, sp: SP) {
  const [v, e, c, names] = await Promise.all([loadScoped(user, "serviceVehicles", sp), loadScoped(user, "serviceEntries", sp), loadScoped(user, "serviceCalls", sp), nameMaps()]);
  const entriesBy = new Map<string, ServiceEntry[]>();
  for (const x of e.rows) entriesBy.set(x.vehicleId, [...(entriesBy.get(x.vehicleId) ?? []), x]);
  const callsBy = new Map<string, ServiceCall[]>();
  for (const x of c.rows) callsBy.set(x.serviceId, [...(callsBy.get(x.serviceId) ?? []), x]);
  return { vehicles: v.rows, entries: e.rows, calls: c.rows, entriesBy, callsBy, names };
}

/** One row per scheduled service (the CRE's due list). Default: services that need action. */
export async function listDue(user: SessionUser, sp: SP): Promise<{ rows: Row[]; stats: Stat[] }> {
  const today = todayIST();
  const { vehicles, entries, callsBy, names } = await loadServiceData(user, sp);
  const vehicleById = new Map(vehicles.map((v) => [v.id, v]));
  const statusFilter = sp.status ?? "";
  const withStatus = entries.map((e) => ({ e, status: serviceStatus(e, today), v: vehicleById.get(e.vehicleId) })).filter((x) => x.v);

  const list = withStatus
    .filter(({ status }) => (statusFilter ? status === statusFilter : status !== "Completed" && status !== "Upcoming"))
    .filter(({ e }) => !sp.service || String(e.serviceNo) === sp.service)
    .filter(({ e }) => dateFilter(sp, e.dueStartDate))
    .filter(({ v }) => matches(sp.q, v!.frameNo, v!.engNo, v!.customerName, v!.mobileNumber, v!.partDesc, v!.assignedCre))
    .sort((a, b) => a.e.dueStartDate.localeCompare(b.e.dueStartDate));

  const rows: Row[] = list.map(({ e, status, v }) => {
    const call = latestCall(callsBy.get(e.id) ?? []);
    return {
      id: e.id,
      href: `/service-tracker/${v!.id}`,
      frameNo: v!.frameNo,
      customerName: v!.customerName,
      mobileNumber: v!.mobileNumber,
      partDesc: v!.partDesc,
      saleDate: v!.saleDate,
      service: serviceLabel(e.serviceNo),
      serviceType: e.serviceType,
      dueStartDate: e.dueStartDate,
      dueEndDate: e.dueEndDate,
      status,
      appointmentDate: e.appointmentDate,
      completedDate: e.completedDate,
      billAmount: e.billAmount,
      paymentStatus: e.paymentStatus,
      serviceInvoiceNo: e.serviceInvoiceNo,
      lastCall: call ? `${call.callStatus}${call.customerResponse ? ` · ${call.customerResponse}` : ""}` : "",
      nextFollowUp: call?.nextFollowUpDate ?? "",
      assignedCre: v!.assignedCre,
      branch: names.branch.get(e.branchId) ?? "—",
      dealer: names.dealer.get(e.dealerId) ?? "—",
    };
  });

  const count = (s: string) => withStatus.filter((x) => x.status === s).length;
  const followToday = [...callsBy.values()].flat().filter((c) => c.nextFollowUpDate && c.nextFollowUpDate <= today);
  const stats: Stat[] = [
    { label: "Vehicles tracked", value: String(vehicles.length), tone: "blue", href: "/service-tracker?view=vehicles" },
    { label: "Due now", value: String(count("Due")), tone: "orange", href: "/service-tracker?status=Due" },
    { label: "Appointments booked", value: String(count("Appointment Booked")), tone: "teal", href: "/service-tracker?status=Appointment+Booked" },
    { label: "Missed / not done", value: String(count("Appointment Missed / Service Not Done")), tone: "red", href: "/service-tracker?status=Appointment+Missed+%2F+Service+Not+Done" },
    { label: "Completed services", value: String(count("Completed")), tone: "green", href: "/service-tracker?status=Completed" },
    { label: "Follow-ups due", value: String(new Set(followToday.map((c) => c.serviceId)).size), tone: "purple", sub: "next follow-up today or earlier" },
  ];
  return { rows, stats };
}

export async function listServiceVehicles(user: SessionUser, sp: SP): Promise<Row[]> {
  const today = todayIST();
  const { vehicles, entriesBy, names } = await loadServiceData(user, sp);
  return vehicles
    .filter((v) => dateFilter(sp, v.saleDate))
    .filter((v) => matches(sp.q, v.frameNo, v.engNo, v.customerName, v.mobileNumber, v.partDesc, v.assignedCre))
    .sort((a, b) => b.saleDate.localeCompare(a.saleDate))
    .map((v) => {
      const entries = (entriesBy.get(v.id) ?? []).sort((a, b) => a.serviceNo - b.serviceNo);
      const next = entries.find((e) => !e.completedDate);
      return {
        id: v.id,
        href: `/service-tracker/${v.id}`,
        frameNo: v.frameNo,
        engNo: v.engNo,
        customerName: v.customerName,
        mobileNumber: v.mobileNumber,
        customerType: v.customerType,
        partDesc: v.partDesc,
        saleDate: v.saleDate,
        completed: entries.filter((e) => e.completedDate).length,
        nextService: next ? serviceLabel(next.serviceNo) : "All done",
        nextStatus: next ? serviceStatus(next, today) : "Completed",
        assignedCre: v.assignedCre,
        branch: names.branch.get(v.branchId) ?? "—",
        dealer: names.dealer.get(v.dealerId) ?? "—",
      };
    });
}

export { SERVICE_STATUSES };
