import "server-only";
import { todayIST } from "@/lib/dates";
import type { ModuleKey, SessionUser } from "@/lib/permissions";
import type { Column, Row } from "@/lib/table";
import type { SP } from "./common";
import { kpiColumns, kpiRecords, reportInfo, reportRows, SMART_REPORTS } from "./smart/reports";
import { listAccidents, accidentColumns } from "./modules/accident";
import { auditColumns, branchColumns, dealerColumns, listAudit, listBranches, listDealers } from "./modules/admin";
import { alertColumns, listAlerts } from "./modules/alerts";
import { CLAIM_KINDS, claimColumns, listClaims } from "./modules/claims";
import { complaintColumns, complaintEmployeeColumns, complaintRatingColumns, complaintReport, listComplaints } from "./modules/complaints";
import { deliveredColumns, docketEmailColumns, listDockets, onTheWayColumns } from "./modules/courierDockets";
import { emailLogColumns, listEmailLogs } from "./modules/email";
import { listPsf, psfColumns } from "./modules/psf";
import { jobCardColumns, listJobCards } from "./modules/jobCards";
import { buildInflowReport, inflowDetailColumns, inflowSummaryColumns, inflowSummaryExportRows } from "./modules/serviceInflow";
import { creditBillColumns, listCreditBills, listMotorChassis, motorChassisColumns } from "./modules/finance";
import { listOtherClaims, otherClaimColumns } from "./modules/otherClaims";
import { callListColumns, dueColumns, listCalls, listDue, listServiceVehicles, vehicleListColumns } from "./modules/service";
import { listTickets, ticketColumns } from "./modules/support";
import { listTat, tatColumns } from "./modules/tat";
import { alertColumns as vehicleAlertColumns, listVehicleAlerts } from "./modules/vehicleAlerts";
import { employeeColumnsFor, listEmployees } from "./modules/employees";
import { payrollColumns, payrollView } from "./modules/payroll";
import { dayRegister, employeeMonth, employeeMonthColumns, monthColumns, monthParam, monthRegister, registerColumns, sheetColumns, sheetExportRows } from "./modules/attendance";
import { insuranceColumns, listVehicles, soldColumns, stockColumns, transferColumns, vehicleColumns } from "./modules/vehicles";

export interface ExportDef {
  module: ModuleKey;
  title: string;
  /** fixed columns, or per user (e.g. salary only for payroll users) */
  columns: Column[] | ((user: SessionUser, sp: SP) => Column[]);
  rows: (user: SessionUser, sp: SP) => Promise<Row[]>;
  /** period, scope and who made it, on a second sheet */
  info?: (user: SessionUser, sp: SP) => Promise<[string, string][]>;
}

/** Every Excel export. Each uses the same list function (scope + filters) as its screen. */
export const EXPORTS: Record<string, ExportDef> = {
  dealers: { module: "adminSetup", title: "Dealers", columns: dealerColumns, rows: (_u, sp) => listDealers(sp) },
  branches: { module: "adminSetup", title: "Branches", columns: branchColumns, rows: (_u, sp) => listBranches(sp) },
  audit: { module: "auditLog", title: "Audit log", columns: auditColumns, rows: (_u, sp) => listAudit(sp) },
  vehicles: { module: "vehicles", title: "Vehicle Master", columns: vehicleColumns, rows: async (u, sp) => (await listVehicles(u, sp, "all", todayIST())).rows },
  "vehicles-stock": { module: "vehicleStock", title: "Stock vehicles", columns: stockColumns, rows: async (u, sp) => (await listVehicles(u, sp, "stock", todayIST())).rows },
  "vehicles-sold": { module: "soldVehicles", title: "Sold vehicles", columns: soldColumns, rows: async (u, sp) => (await listVehicles(u, sp, "sold", todayIST())).rows },
  "vehicles-transfer": { module: "otherDealerSale", title: "Other dealer sales", columns: transferColumns, rows: async (u, sp) => (await listVehicles(u, sp, "transfer", todayIST())).rows },
  "vehicles-insurance": { module: "vehicleInsurance", title: "Vehicle insurance", columns: insuranceColumns, rows: async (u, sp) => (await listVehicles(u, sp, "insurance", todayIST())).rows },
  "claims-warranty": { module: "warranty", title: "Warranty claims", columns: claimColumns, rows: async (u, sp) => (await listClaims(u, CLAIM_KINDS.warranty.type, "warranty", sp)).rows },
  "claims-fsc": { module: "fsc", title: "FSC claims", columns: claimColumns, rows: async (u, sp) => (await listClaims(u, CLAIM_KINDS.fsc.type, "fsc", sp)).rows },
  "other-claims": { module: "otherClaims", title: "Other claims", columns: otherClaimColumns, rows: async (u, sp) => (await listOtherClaims(u, sp)).rows },
  "dockets-way": { module: "courierDockets", title: "Courier dockets On The Way", columns: onTheWayColumns, rows: async (u, sp) => (await listDockets(u, { ...sp, view: "way" })).rows },
  "dockets-delivered": { module: "courierDockets", title: "Courier dockets Delivered", columns: deliveredColumns, rows: async (u, sp) => (await listDockets(u, { ...sp, view: "delivered" })).rows },
  "dockets-emails": { module: "courierDockets", title: "Courier docket emails", columns: docketEmailColumns, rows: async (u, sp) => (await listDockets(u, { ...sp, view: "emails" })).rows },
  "accident-claims": { module: "accident", title: "Accident claims", columns: accidentColumns, rows: async (u, sp) => (await listAccidents(u, sp)).rows },
  employees: { module: "employees", title: "Employees", columns: employeeColumnsFor, rows: async (u, sp) => (await listEmployees(u, sp)).rows },
  "job-cards": { module: "jobCards", title: "Job cards", columns: jobCardColumns, rows: async (u, sp) => (await listJobCards(u, sp)).rows },
  "service-inflow": { module: "serviceInflow", title: "Service inflow vehicles", columns: inflowDetailColumns, rows: async (u, sp) => (await buildInflowReport(u, sp)).details },
  "service-inflow-summary": { module: "serviceInflow", title: "Service inflow summary", columns: inflowSummaryColumns, rows: async (u, sp) => inflowSummaryExportRows(await buildInflowReport(u, sp)) },
  "attendance-day": { module: "attendance", title: "Attendance register", columns: registerColumns, rows: async (u, sp) => (await dayRegister(u, sp)).rows },
  "attendance-month": { module: "attendance", title: "Attendance month summary", columns: monthColumns, rows: async (u, sp) => (await monthRegister(u, sp)).rows },
  "attendance-employee": { module: "attendance", title: "Employee attendance", columns: employeeMonthColumns, rows: async (u, sp) => (await employeeMonth(u, sp.employee ?? "", monthParam(sp), sp))?.rows ?? [] },
  "attendance-sheet": { module: "attendance", title: "Attendance month sheet", columns: sheetColumns, rows: sheetExportRows },
  payroll: { module: "payroll", title: "Payroll", columns: payrollColumns, rows: async (u, sp) => (await payrollView(u, sp)).rows },
  tat: { module: "tat", title: "TAT", columns: tatColumns, rows: async (u, sp) => (await listTat(u, sp)).rows },
  "service-due": { module: "serviceTracker", title: "Service due list", columns: dueColumns, rows: async (u, sp) => (await listDue(u, sp)).rows },
  "service-vehicles": { module: "serviceTracker", title: "Service vehicles", columns: vehicleListColumns, rows: (u, sp) => listServiceVehicles(u, sp) },
  "service-calls": { module: "serviceTracker", title: "Service Tracker calls", columns: callListColumns, rows: (u, sp) => listCalls(u, sp) },
  "credit-bills": { module: "creditBills", title: "Credit bills", columns: creditBillColumns, rows: async (u, sp) => (await listCreditBills(u, sp)).rows },
  "motor-chassis": { module: "motorChassis", title: "Motor and chassis", columns: motorChassisColumns, rows: async (u, sp) => (await listMotorChassis(u, sp)).rows },
  support: { module: "support", title: "Support tickets", columns: ticketColumns, rows: async (u, sp) => (await listTickets(u, sp)).rows },
  alerts: { module: "alerts", title: "Follow-ups", columns: alertColumns, rows: async (u, sp) => (await listAlerts(u, sp)).rows },
  "vehicle-alerts-active": { module: "vehicleAlerts", title: "Active vehicle alerts", columns: vehicleAlertColumns.active, rows: async (u, sp) => (await listVehicleAlerts(u, { ...sp, view: "active" })).rows },
  "vehicle-alerts-resolved": { module: "vehicleAlerts", title: "Resolved vehicle alerts", columns: vehicleAlertColumns.resolved, rows: async (u, sp) => (await listVehicleAlerts(u, { ...sp, view: "resolved" })).rows },
  "vehicle-alerts-closed": { module: "vehicleAlerts", title: "Closed vehicle alerts", columns: vehicleAlertColumns.closed, rows: async (u, sp) => (await listVehicleAlerts(u, { ...sp, view: "closed" })).rows },
  complaints: { module: "complaints", title: "Customer complaints", columns: complaintColumns, rows: async (u, sp) => (await listComplaints(u, sp)).rows },
  "complaint-employees": { module: "complaints", title: "Employee rating report", columns: complaintEmployeeColumns, rows: async (u, sp) => (await complaintReport(u, sp)).employees },
  "complaint-ratings": { module: "complaints", title: "Customer ratings", columns: complaintRatingColumns, rows: async (u, sp) => (await complaintReport(u, sp)).rated },
  "email-logs": { module: "emailFollowups", title: "Follow-up emails", columns: emailLogColumns, rows: (u, sp) => listEmailLogs(u, sp) },
  ...Object.fromEntries(SMART_REPORTS.map((r): [string, ExportDef] => [`smart-${r.key}`, { module: "smartReports", title: r.title, columns: r.columns, rows: (u, sp) => reportRows(u, r.key, sp), info: reportInfo }])),
  "smart-kpi": { module: "smartManagement", title: "KPI records", columns: (u, sp) => kpiColumns(u, sp.kpi), rows: async (u, sp) => (await kpiRecords(u, sp.kpi ?? "", sp))?.rows ?? [], info: reportInfo },
  psf: { module: "psf", title: "PSF NPS", columns: psfColumns, rows: async (u, sp) => (await listPsf(u, sp)).rows },
};
