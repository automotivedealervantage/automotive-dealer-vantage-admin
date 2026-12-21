import "server-only";
import { isValidDate, todayIST, yearsAndDays } from "@/lib/dates";
import type { FormSection } from "@/lib/forms";
import type { SessionUser } from "@/lib/permissions";
import { CALL_STATUSES, CUSTOMER_RESPONSES, FOLLOW_UP_MODES, SERVICE_PAYMENT_STATUSES, SERVICE_STATUSES, serviceLabel, serviceStatus } from "@/lib/rules";
import type { Column, Row, Stat } from "@/lib/table";
import type { ServiceCall, ServiceEntry } from "@/lib/types";
import { dateFilter, loadScoped, matches, type SP } from "@/server/common";
import { nameMaps } from "@/server/scope";
import { catchUpSchedules } from "./serviceSync";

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
      { name: "serviceKm", label: "Odometer reading (KM)", type: "number", max: 999999, hint: "Leave blank if not known." },
      { name: "serviceCenter", label: "Service center", maxLength: 120 },
      { name: "advisorName", label: "Service advisor", maxLength: 80 },
      { name: "billAmount", label: "Bill amount (₹)", type: "money" },
      { name: "paymentStatus", label: "Payment status", type: "select", options: SERVICE_PAYMENT_STATUSES, required: true },
      { name: "remarks", label: "Remarks", type: "textarea", maxLength: 1000 },
      { name: "updateReason", label: "Reason for the change", type: "textarea", maxLength: 500, hint: "Needed when you change a service that is already completed (kept in the Service Update History)." },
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
        { name: "creId", label: "CRE", type: "select", dynamic: true, hint: "From Employees (designation CRE). Filled with this customer's CRE; a change here becomes the customer's CRE." },
        { name: "mode", label: "Follow-up mode", type: "select", options: FOLLOW_UP_MODES, required: true },
        { name: "callDate", label: "Call date", type: "date", required: true, notFuture: true },
        { name: "callTime", label: "Call time", type: "time", hint: "Empty = the time it is saved." },
        { name: "contactPerson", label: "Contact person", maxLength: 120 },
        { name: "contactMobile", label: "Contacted mobile number", type: "mobile" },
        { name: "callStatus", label: "Call status", type: "select", options: CALL_STATUSES, required: true },
        { name: "customerResponse", label: "Customer response", type: "select", options: CUSTOMER_RESPONSES, showIf: { field: "callStatus", in: ["Connected"] }, requiredIf: { field: "callStatus", in: ["Connected"] } },
        { name: "appointmentDate", label: "Appointment date", type: "date", showIf: { field: "callStatus", in: ["Connected"] }, hint: "If the customer gave an appointment: it is saved on this service (same as Services → Appointment)." },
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
  { key: "lastServiceDate", label: "Last service date", type: "date" },
  { key: "vehicleAge", label: "Vehicle age" },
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
  for (const x of await catchUpSchedules(user, v.rows, (id) => entriesBy.get(id) ?? [])) {
    e.rows.push(x);
    entriesBy.set(x.vehicleId, [...(entriesBy.get(x.vehicleId) ?? []), x]);
  }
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
    .filter(({ e }) => !sp.service || (sp.service === "7+" ? e.serviceNo >= 7 : String(e.serviceNo) === sp.service))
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
        lastServiceDate: entries.reduce((d, e) => (e.completedDate > d ? e.completedDate : d), ""),
        vehicleAge: yearsAndDays(v.saleDate, today),
        completed: entries.filter((e) => e.completedDate).length,
        nextService: next ? serviceLabel(next.serviceNo) : "All done",
        nextStatus: next ? serviceStatus(next, today) : "Completed",
        assignedCre: v.assignedCre,
        branch: names.branch.get(v.branchId) ?? "—",
        dealer: names.dealer.get(v.dealerId) ?? "—",
      };
    });
}

export const callListColumns: Column[] = [
  { key: "callDate", label: "Call date", type: "date" },
  { key: "frameNo", label: "Frame no.", type: "mono", link: true },
  { key: "customerName", label: "Customer" },
  { key: "mobileNumber", label: "Mobile" },
  { key: "service", label: "Service" },
  { key: "mode", label: "Mode" },
  { key: "callStatus", label: "Call status", type: "badge" },
  { key: "customerResponse", label: "Customer response" },
  { key: "appointmentDate", label: "Appointment", type: "date" },
  { key: "nextFollowUpDate", label: "Next follow-up", type: "date" },
  { key: "callRemarks", label: "Remarks" },
  { key: "assignedCre", label: "CRE" },
  { key: "calledBy", label: "Called by" },
  { key: "branch", label: "Branch" },
  { key: "dealer", label: "Dealer", exportOnly: true },
  { key: "partDesc", label: "Model", exportOnly: true },
];

/** Follow-up calls logged in Service Tracker; today's calls unless a date range is chosen. */
export async function listCalls(user: SessionUser, sp: SP): Promise<Row[]> {
  const today = todayIST();
  const range = sp.from || sp.to ? sp : { ...sp, from: today, to: today };
  const { vehicles, entries, calls, names } = await loadServiceData(user, sp);
  const vehicleById = new Map(vehicles.map((v) => [v.id, v]));
  const entryById = new Map(entries.map((e) => [e.id, e]));
  return calls
    .filter((c) => vehicleById.has(c.vehicleId) && dateFilter(range, c.callDate))
    .filter((c) => !sp.callStatus || c.callStatus === sp.callStatus)
    .map((c) => ({ c, v: vehicleById.get(c.vehicleId)! }))
    .filter(({ c, v }) => matches(sp.q, v.frameNo, v.customerName, v.mobileNumber, c.assignedCre, c.calledBy, c.callRemarks))
    .sort((a, b) => b.c.callDate.localeCompare(a.c.callDate) || b.c.createdAt.localeCompare(a.c.createdAt))
    .map(({ c, v }) => {
      const e = entryById.get(c.serviceId);
      return {
        id: c.id,
        href: `/service-tracker/${v.id}`,
        callDate: c.callDate,
        frameNo: v.frameNo,
        customerName: v.customerName,
        mobileNumber: v.mobileNumber,
        partDesc: v.partDesc,
        service: e ? serviceLabel(e.serviceNo) : "—",
        mode: c.mode || "Call",
        callStatus: c.callStatus,
        customerResponse: c.customerResponse,
        // the service's current appointment, also when it was booked or moved outside this call
        appointmentDate: e?.appointmentDate || c.appointmentDate || "",
        nextFollowUpDate: c.nextFollowUpDate,
        callRemarks: c.callRemarks,
        assignedCre: c.assignedCre || v.assignedCre,
        calledBy: c.calledBy,
        branch: names.branch.get(c.branchId) ?? "—",
        dealer: names.dealer.get(c.dealerId) ?? "—",
      };
    });
}

export { CALL_STATUSES, SERVICE_STATUSES };

// ---------------------------------------------------------------------------
// Overview panel (Service Tracker page + Dashboard)
// ---------------------------------------------------------------------------

/** Service-wise buckets: free 1-3, paid 1-3 (services 4-6), paid 4+ (service 7 onwards). */
export const SERVICE_BUCKETS = [
  { key: "1", label: "1st Service", tone: "blue" },
  { key: "2", label: "2nd Service", tone: "green" },
  { key: "3", label: "3rd Service", tone: "orange" },
  { key: "4", label: "Paid 1", tone: "purple" },
  { key: "5", label: "Paid 2", tone: "red" },
  { key: "6", label: "Paid 3", tone: "teal" },
  { key: "7+", label: "Paid 4+", tone: "gray" },
] as const;

const bucketOf = (serviceNo: number) => (serviceNo >= 7 ? "7+" : String(serviceNo));

export interface ServiceOverview {
  month: string;
  isCurrentMonth: boolean;
  totalVehicles: number;
  dueServices: number;
  /** of dueServices: still pending from earlier months (current month only) */
  carriedOver: number;
  todaysAppointments: number;
  appointmentsMissed: number;
  followUpsDueToday: number;
  todaysCalls: number;
  freeDue: number;
  paidDue: number;
  /** vehicles due per service bucket */
  byService: { key: string; label: string; tone: string; value: number }[];
  completed: number;
}

/** "YYYY-MM" from the query, else the current month. */
export function overviewMonth(value: string | undefined, today = todayIST()): string {
  return value && /^\d{4}-(0[1-9]|1[0-2])$/.test(value) ? value : today.slice(0, 7);
}

/**
 * Month view of Service Tracker:
 *  - due = services whose window starts in the month and are not completed
 *    (the current month also carries services still pending from earlier months);
 *  - completed = services completed in the month;
 *  - "today" tiles always use today's date.
 */
export async function serviceOverview(user: SessionUser, sp: SP, monthInput?: string): Promise<ServiceOverview> {
  const today = todayIST();
  const month = overviewMonth(monthInput, today);
  const isCurrentMonth = month === today.slice(0, 7);
  const scopeSp = { dealer: sp.dealer, branch: sp.branch };
  const { vehicles, entries, calls } = await loadServiceData(user, scopeSp);
  const vehicleIds = new Set(vehicles.map((v) => v.id));
  const live = entries.filter((e) => vehicleIds.has(e.vehicleId));

  const due = live.filter((e) => {
    if (e.completedDate || !isValidDate(e.dueStartDate)) return false;
    const m = e.dueStartDate.slice(0, 7);
    return m === month || (isCurrentMonth && m < month);
  });
  const carriedOver = isCurrentMonth ? due.filter((e) => e.dueStartDate.slice(0, 7) < month).length : 0;
  const completed = live.filter((e) => e.completedDate && e.completedDate.slice(0, 7) === month).length;

  const done = new Set(live.filter((e) => e.completedDate).map((e) => e.id));
  const latest = new Map<string, ServiceCall>();
  for (const c of calls) {
    const prev = latest.get(c.serviceId);
    if (!prev || c.callDate > prev.callDate || (c.callDate === prev.callDate && c.createdAt > prev.createdAt)) latest.set(c.serviceId, c);
  }
  const followUpsDueToday = [...latest.values()].filter((c) => c.nextFollowUpDate && c.nextFollowUpDate <= today && !done.has(c.serviceId) && vehicleIds.has(c.vehicleId)).length;

  const byService = SERVICE_BUCKETS.map((b) => ({
    ...b,
    value: new Set(due.filter((e) => bucketOf(e.serviceNo) === b.key).map((e) => e.vehicleId)).size,
  }));

  return {
    month,
    isCurrentMonth,
    totalVehicles: vehicles.length,
    dueServices: due.length,
    carriedOver,
    todaysAppointments: live.filter((e) => !e.completedDate && e.appointmentDate === today).length,
    appointmentsMissed: live.filter((e) => serviceStatus(e, today) === "Appointment Missed / Service Not Done" && e.appointmentDate.slice(0, 7) === month).length,
    followUpsDueToday,
    todaysCalls: calls.filter((c) => c.callDate === today && vehicleIds.has(c.vehicleId)).length,
    freeDue: due.filter((e) => e.serviceNo <= 3).length,
    paidDue: due.filter((e) => e.serviceNo >= 4).length,
    byService,
    completed,
  };
}
