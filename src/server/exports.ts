import "server-only";
import { todayIST } from "@/lib/dates";
import type { ModuleKey, SessionUser } from "@/lib/permissions";
import type { Column, Row } from "@/lib/table";
import type { SP } from "./common";
import { listAccidents, accidentColumns } from "./modules/accident";
import { auditColumns, branchColumns, dealerColumns, listAudit, listBranches, listDealers } from "./modules/admin";
import { alertColumns, listAlerts } from "./modules/alerts";
import { CLAIM_KINDS, claimColumns, listClaims } from "./modules/claims";
import { emailLogColumns, listEmailLogs } from "./modules/email";
import { jobCardColumns, listJobCards } from "./modules/jobCards";
import { creditBillColumns, listCreditBills, listMotorChassis, motorChassisColumns } from "./modules/finance";
import { listOtherClaims, otherClaimColumns } from "./modules/otherClaims";
import { dueColumns, listDue, listServiceVehicles, vehicleListColumns } from "./modules/service";
import { listTickets, ticketColumns } from "./modules/support";
import { listTat, tatColumns } from "./modules/tat";
import { employeeColumns, listEmployees } from "./modules/employees";
import { insuranceColumns, listVehicles, soldColumns, stockColumns, transferColumns, vehicleColumns } from "./modules/vehicles";

export interface ExportDef {
  module: ModuleKey;
  title: string;
  columns: Column[];
  rows: (user: SessionUser, sp: SP) => Promise<Row[]>;
}

/** Every Excel export. Each uses the same list function (scope + filters) as its screen. */
export const EXPORTS: Record<string, ExportDef> = {
  dealers: { module: "adminSetup", title: "Dealers", columns: dealerColumns, rows: (_u, sp) => listDealers(sp) },
  branches: { module: "adminSetup", title: "Branches", columns: branchColumns, rows: (_u, sp) => listBranches(sp) },
  audit: { module: "auditLog", title: "Audit log", columns: auditColumns, rows: (_u, sp) => listAudit(sp) },
  vehicles: { module: "vehicles", title: "Vehicle Master", columns: vehicleColumns, rows: async (u, sp) => (await listVehicles(u, sp, "all", todayIST())).rows },
  "vehicles-stock": { module: "vehicles", title: "Stock vehicles", columns: stockColumns, rows: async (u, sp) => (await listVehicles(u, sp, "stock", todayIST())).rows },
  "vehicles-sold": { module: "vehicles", title: "Sold vehicles", columns: soldColumns, rows: async (u, sp) => (await listVehicles(u, sp, "sold", todayIST())).rows },
  "vehicles-transfer": { module: "vehicles", title: "Other dealer sales", columns: transferColumns, rows: async (u, sp) => (await listVehicles(u, sp, "transfer", todayIST())).rows },
  "vehicles-insurance": { module: "vehicles", title: "Vehicle insurance", columns: insuranceColumns, rows: async (u, sp) => (await listVehicles(u, sp, "insurance", todayIST())).rows },
  "claims-warranty": { module: "warranty", title: "Warranty claims", columns: claimColumns, rows: async (u, sp) => (await listClaims(u, CLAIM_KINDS.warranty.type, "warranty", sp)).rows },
  "claims-fsc": { module: "fsc", title: "FSC claims", columns: claimColumns, rows: async (u, sp) => (await listClaims(u, CLAIM_KINDS.fsc.type, "fsc", sp)).rows },
  "other-claims": { module: "otherClaims", title: "Other claims", columns: otherClaimColumns, rows: async (u, sp) => (await listOtherClaims(u, sp)).rows },
  "accident-claims": { module: "accident", title: "Accident claims", columns: accidentColumns, rows: async (u, sp) => (await listAccidents(u, sp)).rows },
  employees: { module: "employees", title: "Employees", columns: employeeColumns, rows: async (u, sp) => (await listEmployees(u, sp)).rows },
  "job-cards": { module: "jobCards", title: "Job cards", columns: jobCardColumns, rows: async (u, sp) => (await listJobCards(u, sp)).rows },
  tat: { module: "tat", title: "TAT", columns: tatColumns, rows: async (u, sp) => (await listTat(u, sp)).rows },
  "service-due": { module: "serviceTracker", title: "Service due list", columns: dueColumns, rows: async (u, sp) => (await listDue(u, sp)).rows },
  "service-vehicles": { module: "serviceTracker", title: "Service vehicles", columns: vehicleListColumns, rows: (u, sp) => listServiceVehicles(u, sp) },
  "credit-bills": { module: "creditBills", title: "Credit bills", columns: creditBillColumns, rows: async (u, sp) => (await listCreditBills(u, sp)).rows },
  "motor-chassis": { module: "motorChassis", title: "Motor and chassis", columns: motorChassisColumns, rows: async (u, sp) => (await listMotorChassis(u, sp)).rows },
  support: { module: "support", title: "Support tickets", columns: ticketColumns, rows: async (u, sp) => (await listTickets(u, sp)).rows },
  alerts: { module: "alerts", title: "Follow-ups", columns: alertColumns, rows: async (u, sp) => (await listAlerts(u, sp)).rows },
  "email-logs": { module: "emailFollowups", title: "Claim follow-up emails", columns: emailLogColumns, rows: (u, sp) => listEmailLogs(u, sp) },
};
