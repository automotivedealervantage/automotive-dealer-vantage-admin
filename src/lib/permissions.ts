/**
 * Role & department permission matrix, matching the client's DMS:
 *
 *  - SUPER_ADMIN: everything, across all dealers and branches. Only role that
 *    manages dealers/branches/customer types, deletes records, and answers
 *    support tickets.
 *  - DEALER (all own branches) and BRANCH (own branch only) log in under a
 *    department:
 *      SALES   -> Dashboard, Vehicle Master group, Other Claims (Sales dept
 *                 only), Other Claim report, Support, Alerts, Email follow-up
 *      SERVICE -> everything except the Vehicle Master group and admin setup
 *      ADMIN   -> Sales + Service modules + Smart Management (no admin setup)
 *
 * Employee attendance & salary (ADMIN department, the dealer's / branch's
 * management login):
 *   - attendance          register, today's dashboard (dealer + branch ADMIN)
 *   - attendanceManage    manual entry, corrections, approvals, employee app
 *                         passwords (dealer ADMIN; branch ADMIN only when the
 *                         branch is allowed in its attendance settings)
 *   - payroll             salaries, payroll, salary slips (dealer ADMIN; branch
 *                         ADMIN only when allowed: salary visibility is separate)
 *   - attendanceSettings  weekly off, GPS / QR, branch permissions (dealer ADMIN)
 *   - attendanceQr        branch QR screen for punching (any dealer / branch login)
 *
 * EMPLOYEE MANAGER (department EMPLOYEE_MANAGER): an employee created as
 * manager (New employee page) by the dealer Admin / Super Admin, logged in for one of the branches
 * assigned to them (session scoped like a branch login). Own dashboard, employees, team
 * attendance, corrections / approvals, and payroll when that manager has the
 * payroll permission. Nothing else of the DMS.
 *
 * EMPLOYEE MANAGEMENT (employee self-service) never gets a DMS session: the
 * employee app (/staff) has its own session and shows only the employee's own data.
 *
 * This file is pure so both the server (enforcement) and the sidebar
 * (visibility) use the same rules. Server checks are the source of truth.
 */

import { roleAllowedHere } from "./app";
import type { Department, Role } from "./types";

export interface SessionUser {
  uid: string;
  role: Role;
  department: Department | null;
  dealerId: string | null;
  branchId: string | null;
  username: string;
  displayName: string;
  dealerName: string | null;
  branchName: string | null;
  /**
   * Branch logins only: what the branch's attendance settings allow. Read
   * fresh from the branch record on every request (never from the cookie).
   */
  grants?: { manageAttendance: boolean; salary: boolean };
  /**
   * Branch login of a multi-branch dealer that is not its central Sales branch:
   * Sales / PDI / RTO / Vehicle Master are closed (read fresh on every request).
   */
  serviceOnly?: boolean;
  /** EMPLOYEE MANAGER logins: the manager's own employee record */
  managerEmployeeId?: string;
  /** EMPLOYEE MANAGER logins: employee login version when the session was issued (password change ends it) */
  sv?: number;
  /** Other logins: mark of the password the session was made with (only in the cookie; a password change ends the session) */
  pw?: string;
  /** EMPLOYEE MANAGER logins: still on the temporary password (read fresh, never from the cookie) */
  mustChange?: boolean;
}

export type ModuleKey =
  | "dashboard"
  | "vehicles"
  | "warranty"
  | "fsc"
  | "otherClaims"
  | "courierDockets"
  | "accident"
  | "tat"
  | "serviceTracker"
  | "creditBills"
  | "motorChassis"
  | "support"
  | "alerts"
  | "vehicleAlerts"
  | "complaints"
  | "emailFollowups"
  | "reports"
  | "reportOtherClaims"
  | "jobCards"
  | "psf"
  | "employees"
  | "workshopReport"
  | "attendance"
  | "attendanceManage"
  | "payroll"
  | "attendanceSettings"
  | "attendanceQr"
  | "smartManagement"
  | "adminSetup"
  | "auditLog";

const SALES_MODULES: ModuleKey[] = [
  "dashboard",
  "vehicles",
  "otherClaims",
  "courierDockets",
  "reportOtherClaims",
  "support",
  "alerts",
  "vehicleAlerts",
  "complaints",
  "emailFollowups",
];

const SERVICE_MODULES: ModuleKey[] = [
  "dashboard",
  "jobCards",
  "psf",
  "employees",
  "workshopReport",
  "warranty",
  "fsc",
  "otherClaims",
  "courierDockets",
  "accident",
  "tat",
  "serviceTracker",
  "creditBills",
  "motorChassis",
  "support",
  "alerts",
  "vehicleAlerts",
  "complaints",
  "emailFollowups",
  "reports",
  "reportOtherClaims",
];

const ADMIN_MODULES: ModuleKey[] = Array.from(new Set<ModuleKey>([...SALES_MODULES, ...SERVICE_MODULES, "smartManagement"]));

const MANAGER_MODULES: ModuleKey[] = ["dashboard", "employees", "attendance", "attendanceManage", "attendanceQr"];

export function canAccess(user: SessionUser | null, module: ModuleKey): boolean {
  if (!user || !roleAllowedHere(user.role)) return false;
  if (user.role === "SUPER_ADMIN") return true;
  if (module === "adminSetup" || module === "auditLog") return false;
  if (user.department === "EMPLOYEE_MANAGER") {
    // a manager session is always one branch, with the permissions given to that manager
    // and nothing opens (exports and files too) until the temporary password is changed
    if (user.role !== "BRANCH" || !user.managerEmployeeId || user.mustChange) return false;
    if (module === "payroll") return !!user.grants?.salary;
    return MANAGER_MODULES.includes(module);
  }
  if (module === "attendanceQr") return true;
  if (module === "attendance" || module === "attendanceManage" || module === "payroll" || module === "attendanceSettings") {
    if (user.department !== "ADMIN") return false;
    if (user.role === "DEALER") return true;
    if (module === "attendance") return true;
    if (module === "attendanceManage") return !!user.grants?.manageAttendance;
    if (module === "payroll") return !!user.grants?.salary;
    return false;
  }
  // central Sales model: Vehicle Master (PDI, sales, RTO, other dealer sale) only at the central branch
  if (user.serviceOnly && module === "vehicles") return false;
  switch (user.department) {
    case "SALES":
      return SALES_MODULES.includes(module);
    case "SERVICE":
      return SERVICE_MODULES.includes(module);
    case "ADMIN":
      return ADMIN_MODULES.includes(module);
    default:
      return false;
  }
}

/**
 * Who may set the location of a branch: Super Admin and the dealer's Admin
 * login. The branch's own Admin login may set it once, while it is missing;
 * moving it later would let a branch move its own attendance check.
 */
export function canSetBranchLocation(user: SessionUser, alreadySet: boolean): boolean {
  return canAccess(user, "attendanceSettings") || (!alreadySet && canAccess(user, "attendance") && user.role === "BRANCH" && user.department === "ADMIN");
}

export const isSuperAdmin = (u: SessionUser | null) => u?.role === "SUPER_ADMIN";

/** Bulk/record deletion is Super Admin only (client rule). */
export const canDelete = isSuperAdmin;

/** Original claim business fields (invoice no., dates, value) are editable by Super Admin only after creation. */
export const canEditClaimCore = isSuperAdmin;

/** Dealers and branches raise tickets; Super Admin responds and changes status. */
export const canRaiseTicket = (u: SessionUser | null) => u?.role === "DEALER" || u?.role === "BRANCH";
export const canRespondTicket = isSuperAdmin;

/** Other Claims visible to a department: Sales -> Sales only, Service -> Service only, others -> all. */
export function otherClaimDepartmentFilter(user: SessionUser): "Sales" | "Service" | null {
  if (user.role === "SUPER_ADMIN") return null;
  if (user.department === "SALES") return "Sales";
  if (user.department === "SERVICE") return "Service";
  return null;
}

/** Who may give an employee the EMPLOYEE MANAGER role: Super Admin and the dealer's Admin login. */
export const canGrantManager = (u: SessionUser | null) => !!u && (u.role === "SUPER_ADMIN" || (u.role === "DEALER" && u.department === "ADMIN"));

export function roleLabel(user: SessionUser): string {
  if (user.role === "SUPER_ADMIN") return "Super Admin";
  if (user.department === "EMPLOYEE_MANAGER") return `Employee Manager · ${user.branchName ?? ""}`;
  const dept = user.department ? ` · ${user.department.charAt(0)}${user.department.slice(1).toLowerCase()}` : "";
  return `${user.role === "DEALER" ? "Dealer" : "Branch"}${dept}`;
}

// ---------------------------------------------------------------------------
// Navigation (sidebar), filtered with canAccess
// ---------------------------------------------------------------------------

export interface NavItem {
  href: string;
  label: string;
  module: ModuleKey;
  icon: string;
  /** useless for one branch */
  notBranch?: boolean;
}

/** Category colour in the Quick Menu (TVS-style tiles); see .menu-cat-* in globals.css. */
export type NavTone = "indigo" | "orange" | "amber" | "teal" | "green" | "violet" | "slate" | "rose" | "blue";

export interface NavGroup {
  title: string;
  /** short name on the category tile */
  short: string;
  icon: string;
  tone: NavTone;
  items: NavItem[];
}

export const NAV: NavGroup[] = [
  {
    title: "Overview",
    short: "Overview",
    icon: "dashboard",
    tone: "indigo",
    items: [
      { href: "/dashboard", label: "Dashboard", module: "dashboard", icon: "dashboard" },
      { href: "/alerts", label: "Follow-up & Alerts", module: "alerts", icon: "bell" },
      { href: "/vehicle-alerts", label: "Customer Vehicle Alerts", module: "vehicleAlerts", icon: "alert" },
      { href: "/complaints", label: "Customer Complaints", module: "complaints", icon: "chat" },
    ],
  },
  {
    title: "Smart Management",
    short: "Smart",
    icon: "chart",
    tone: "green",
    items: [
      { href: "/smart", label: "Owner Dashboard", module: "smartManagement", icon: "dashboard" },
      { href: "/smart/compare", label: "Branch Comparison", module: "smartManagement", icon: "swap", notBranch: true },
      { href: "/smart/reports", label: "MIS Reports", module: "smartManagement", icon: "list" },
    ],
  },
  {
    title: "Vehicles & Sales",
    short: "Sales",
    icon: "car",
    tone: "orange",
    items: [
      { href: "/vehicles", label: "Vehicle Master", module: "vehicles", icon: "car" },
      { href: "/vehicles/stock", label: "Stock Vehicles", module: "vehicles", icon: "layers" },
      { href: "/vehicle-billing", label: "Vehicle Billing", module: "vehicles", icon: "rupee" },
      { href: "/vehicle-billing/masters", label: "Billing Masters", module: "vehicles", icon: "gear" },
      { href: "/vehicles/sold", label: "Sold Vehicles", module: "vehicles", icon: "tag" },
      { href: "/vehicles/other-dealer-sales", label: "Other Dealer Sale", module: "vehicles", icon: "swap" },
      { href: "/vehicles/insurance", label: "Vehicle Insurance", module: "vehicles", icon: "shield" },
    ],
  },
  {
    title: "Claims",
    short: "Claims",
    icon: "shield",
    tone: "amber",
    items: [
      { href: "/claims/warranty", label: "Warranty Claim", module: "warranty", icon: "shield" },
      { href: "/claims/fsc", label: "FSC Claim", module: "fsc", icon: "ticket" },
      { href: "/other-claims", label: "Other Claim", module: "otherClaims", icon: "file" },
      { href: "/courier-dockets", label: "Courier Docket Tracking", module: "courierDockets", icon: "send" },
      { href: "/accident-claims", label: "Accident Claim", module: "accident", icon: "alert" },
      { href: "/warranty-letters", label: "Warranty Letters", module: "warranty", icon: "mail" },
      { href: "/warranty-rejections", label: "Warranty Rejection", module: "warranty", icon: "alert" },
    ],
  },
  {
    title: "Workshop & Service",
    short: "Service",
    icon: "wrench",
    tone: "teal",
    items: [
      { href: "/job-cards", label: "Job Cards / Inflow", module: "jobCards", icon: "clipboard" },
      { href: "/service-inflow", label: "Inflow vs Delivered", module: "jobCards", icon: "chart" },
      { href: "/service-history", label: "Vehicle Service History", module: "jobCards", icon: "history" },
      { href: "/psf", label: "PSF / NPS", module: "psf", icon: "phone" },
      { href: "/tat", label: "TAT Management", module: "tat", icon: "clock" },
      { href: "/service-tracker", label: "Service Tracker", module: "serviceTracker", icon: "wrench" },
      { href: "/motor-chassis", label: "Motor & Chassis", module: "motorChassis", icon: "gear" },
      { href: "/employees", label: "Employees", module: "employees", icon: "user" },
    ],
  },
  {
    title: "Attendance & Salary",
    short: "Attendance",
    icon: "calendar",
    tone: "green",
    items: [
      { href: "/attendance", label: "Attendance Dashboard", module: "attendance", icon: "calendar" },
      { href: "/attendance/register", label: "Attendance Register", module: "attendance", icon: "list" },
      { href: "/attendance/approvals", label: "Manual Approval", module: "attendanceManage", icon: "check" },
      { href: "/payroll", label: "Salary / Payroll", module: "payroll", icon: "rupee" },
      { href: "/payroll/entries", label: "Advance & Incentive", module: "payroll", icon: "plus" },
      { href: "/payroll/schemes", label: "Incentive Schemes", module: "payroll", icon: "chart", notBranch: true },
      { href: "/attendance/settings", label: "Weekly Off & GPS", module: "attendanceSettings", icon: "gear" },
      { href: "/attendance/qr", label: "Branch QR Screen", module: "attendanceQr", icon: "grid" },
    ],
  },
  {
    title: "Workshop Performance",
    short: "Performance",
    icon: "chart",
    tone: "violet",
    items: [
      { href: "/workshop-report", label: "Performance Report", module: "workshopReport", icon: "chart" },
      { href: "/workshop-report/imports", label: "Invoice Imports", module: "workshopReport", icon: "upload" },
      { href: "/workshop-report/monthly", label: "Monthly Values", module: "workshopReport", icon: "calendar" },
    ],
  },
  {
    title: "Finance",
    short: "Accounts",
    icon: "rupee",
    tone: "slate",
    items: [{ href: "/credit-bills", label: "Credit Bills", module: "creditBills", icon: "rupee" }],
  },
  {
    title: "Reports & Support",
    short: "Reports",
    icon: "list",
    tone: "rose",
    items: [
      { href: "/reports", label: "Reports", module: "reportOtherClaims", icon: "chart" },
      { href: "/support", label: "Support", module: "support", icon: "help" },
      { href: "/email-followups", label: "Email Follow-up", module: "emailFollowups", icon: "mail" },
    ],
  },
  {
    title: "Administration",
    short: "Admin",
    icon: "gear",
    tone: "blue",
    items: [
      { href: "/admin/dealers", label: "Dealers", module: "adminSetup", icon: "building" },
      { href: "/admin/branches", label: "Branches", module: "adminSetup", icon: "pin" },
      { href: "/admin/customer-types", label: "Customer Types", module: "adminSetup", icon: "users" },
      { href: "/admin/complaint-masters", label: "Complaint Groups & Types", module: "adminSetup", icon: "chat" },
      { href: "/email-followups/sender", label: "Dealer Email Configuration", module: "adminSetup", icon: "mail" },
      { href: "/admin/audit-log", label: "Audit Log", module: "auditLog", icon: "list" },
    ],
  },
];

/** Menu of an EMPLOYEE MANAGER: only employee work, grouped the way a manager uses it. */
const MANAGER_NAV: NavGroup[] = [
  {
    title: "Overview",
    short: "Overview",
    icon: "dashboard",
    tone: "indigo",
    items: [{ href: "/dashboard", label: "Dashboard", module: "dashboard", icon: "dashboard" }],
  },
  {
    title: "Employees",
    short: "Employees",
    icon: "users",
    tone: "teal",
    items: [
      { href: "/employees", label: "Employees", module: "employees", icon: "users" },
      { href: "/employees/new", label: "New Employee", module: "employees", icon: "plus" },
    ],
  },
  {
    title: "Attendance",
    short: "Attendance",
    icon: "calendar",
    tone: "green",
    items: [
      { href: "/attendance", label: "Today's Attendance", module: "attendance", icon: "calendar" },
      { href: "/attendance/register", label: "Attendance Register", module: "attendance", icon: "list" },
      { href: "/attendance/new", label: "Manual Attendance", module: "attendanceManage", icon: "edit" },
      { href: "/attendance/approvals", label: "Approvals", module: "attendanceManage", icon: "check" },
      { href: "/attendance/qr", label: "Branch QR Screen", module: "attendanceQr", icon: "grid" },
    ],
  },
  {
    title: "Salary",
    short: "Salary",
    icon: "rupee",
    tone: "violet",
    items: [
      { href: "/payroll", label: "Salary / Payroll", module: "payroll", icon: "rupee" },
      { href: "/payroll/entries", label: "Advance & Incentive", module: "payroll", icon: "plus" },
    ],
  },
];

export function navFor(user: SessionUser): NavGroup[] {
  return (user.department === "EMPLOYEE_MANAGER" ? MANAGER_NAV : NAV).map((g) => ({ ...g, items: g.items.filter((i) => canAccess(user, i.module) && !(i.notBranch && user.role === "BRANCH")) })).filter((g) => g.items.length > 0);
}

/** Module(s) an audit entry belongs to, so activity feeds never leak another department's work. */
const AUDIT_ENTITY_MODULES: Record<string, ModuleKey[]> = {
  vehicle: ["vehicles"],
  "vehicle insurance": ["vehicles"],
  "other dealer sale": ["vehicles"],
  "vehicle billing": ["vehicles"],
  "vehicle billing master": ["vehicles"],
  "warranty claim": ["warranty"],
  "warranty letter": ["warranty"],
  "warranty letter recipient": ["warranty"],
  "fsc claim": ["fsc"],
  claim: ["warranty", "fsc"],
  "other claim": ["otherClaims"],
  "warranty courier docket": ["warranty"],
  "fsc courier docket": ["fsc"],
  "other courier docket": ["otherClaims"],
  "courier company": ["courierDockets"],
  "accident claim": ["accident"],
  tat: ["tat"],
  "job card": ["jobCards"],
  psf: ["psf"],
  employee: ["employees"],
  "employee login": ["attendanceManage"],
  attendance: ["attendance"],
  "attendance settings": ["attendanceSettings"],
  "salary slip": ["payroll"],
  "salary entry": ["payroll"],
  "incentive scheme": ["payroll"],
  "workshop invoice import": ["workshopReport"],
  "counter invoice import": ["workshopReport"],
  "job card import": ["jobCards"],
  "workshop monthly values": ["workshopReport"],
  "service vehicle": ["serviceTracker"],
  service: ["serviceTracker"],
  "service call": ["serviceTracker"],
  "credit bill": ["creditBills"],
  "credit payment": ["creditBills"],
  "motor/chassis case": ["motorChassis"],
  "support ticket": ["support"],
  "customer vehicle alert": ["vehicleAlerts"],
  "customer complaint": ["complaints"],
  "central complaint": ["adminSetup"],
  "complaint master": ["adminSetup"],
  "claim follow-up": ["emailFollowups"],
  "email settings": ["emailFollowups"],
  "follow-up email": ["emailFollowups"],
  "email sender": ["adminSetup"],
  "vehicle lookup": ["adminSetup"],
  "vehicle lookup conflict": ["adminSetup"],
  "sales model": ["adminSetup"],
  "service tracker sync": ["adminSetup"],
};

/** Whether a user may see an audit entry in an activity feed (scope is checked separately). */
export function canSeeAuditEntry(user: SessionUser, entry: { action: string; entity: string; actor: string }): boolean {
  if (isSuperAdmin(user)) return true;
  if (entry.action === "password" || entry.action === "login" || entry.action === "logout") return entry.actor === user.username;
  if (entry.action === "export") return false;
  const modules = AUDIT_ENTITY_MODULES[entry.entity.toLowerCase()];
  return !!modules && modules.some((m) => canAccess(user, m));
}
