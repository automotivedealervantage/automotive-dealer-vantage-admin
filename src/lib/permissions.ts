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
  /** Modules / features Super Admin switched off for this dealer (read fresh on every request, never from the cookie) */
  off?: string[];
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
  | "auditLog"
  | FeatureKey;

/** Parts of a module that can be switched off alone; a login needs the module itself to use them. */
type FeatureKey =
  | "vehicleStock"
  | "vehicleBilling"
  | "soldVehicles"
  | "otherDealerSale"
  | "vehicleInsurance"
  | "warrantyLetters"
  | "warrantyRejections"
  | "serviceInflow"
  | "serviceHistory"
  | "smartCompare"
  | "smartReports"
  | "payrollEntries"
  | "incentiveSchemes"
  | "employeeApp";

/** The module whose login rules (Sales / Service / Admin) a feature follows. */
const MODULE_OF: Record<Exclude<FeatureKey, "employeeApp">, ModuleKey> = {
  vehicleStock: "vehicles",
  vehicleBilling: "vehicles",
  soldVehicles: "vehicles",
  otherDealerSale: "vehicles",
  vehicleInsurance: "vehicles",
  warrantyLetters: "warranty",
  warrantyRejections: "warranty",
  serviceInflow: "jobCards",
  serviceHistory: "jobCards",
  smartCompare: "smartManagement",
  smartReports: "smartManagement",
  payrollEntries: "payroll",
  incentiveSchemes: "payroll",
};

export interface Feature {
  key: ModuleKey;
  label: string;
  hint?: string;
  /** off together with this one */
  parts?: Feature[];
}

/**
 * What Super Admin can switch on or off for a dealer (admin app, Module Access). The dealer
 * keeps only the list of what is OFF, so a new module is on until it is switched off.
 * The dashboard and My account cannot be switched off.
 */
export const FEATURES: { title: string; items: Feature[] }[] = [
  {
    title: "Overview",
    items: [
      { key: "alerts", label: "Follow-up & Alerts" },
      { key: "vehicleAlerts", label: "Customer Vehicle Alerts", hint: "Also the alert pop-up when a job card or claim is saved" },
      { key: "complaints", label: "Customer Complaints", hint: "Off: customers cannot choose it on the website complaint form" },
    ],
  },
  {
    title: "Vehicles & Sales",
    items: [
      {
        key: "vehicles",
        label: "Vehicle Master",
        hint: "Vehicle entry, PDI, RTO update and bulk uploads",
        parts: [
          { key: "vehicleStock", label: "Stock Vehicles" },
          { key: "vehicleBilling", label: "Vehicle Billing", hint: "Billing, Form 21, tax invoice and Billing Masters" },
          { key: "soldVehicles", label: "Sold Vehicles" },
          { key: "otherDealerSale", label: "Other Dealer Sale" },
          { key: "vehicleInsurance", label: "Vehicle Insurance" },
        ],
      },
    ],
  },
  {
    title: "Claims",
    items: [
      {
        key: "warranty",
        label: "Warranty Claim",
        parts: [
          { key: "warrantyLetters", label: "Warranty Letters" },
          { key: "warrantyRejections", label: "Warranty Rejection" },
        ],
      },
      { key: "fsc", label: "FSC Claim" },
      { key: "otherClaims", label: "Other Claim" },
      { key: "accident", label: "Accident Claim" },
      { key: "courierDockets", label: "Courier Docket Tracking" },
    ],
  },
  {
    title: "Workshop & Service",
    items: [
      {
        key: "jobCards",
        label: "Job Cards / Inflow",
        parts: [
          { key: "serviceInflow", label: "Inflow vs Delivered" },
          { key: "serviceHistory", label: "Vehicle Service History" },
        ],
      },
      { key: "psf", label: "PSF / NPS" },
      { key: "tat", label: "TAT Management" },
      { key: "serviceTracker", label: "Service Tracker" },
      { key: "motorChassis", label: "Motor & Chassis" },
      { key: "workshopReport", label: "Workshop Performance", hint: "Report, invoice imports and monthly values" },
    ],
  },
  {
    title: "Employees, Attendance & Salary",
    items: [
      { key: "employees", label: "Employees" },
      {
        key: "attendance",
        label: "Attendance",
        parts: [
          { key: "attendanceManage", label: "Manual attendance, approvals and employee logins" },
          { key: "attendanceSettings", label: "Weekly Off & GPS settings" },
          { key: "attendanceQr", label: "Branch QR Screen" },
          { key: "employeeApp", label: "Employee app", hint: "Punch, tasks and salary slip on the employee's phone" },
          {
            key: "payroll",
            label: "Salary / Payroll",
            parts: [
              { key: "payrollEntries", label: "Advance & Incentive" },
              { key: "incentiveSchemes", label: "Incentive Schemes" },
            ],
          },
        ],
      },
    ],
  },
  {
    title: "Management, Finance & Support",
    items: [
      {
        key: "smartManagement",
        label: "Smart Management",
        hint: "Owner Dashboard",
        parts: [
          { key: "smartCompare", label: "Branch Comparison" },
          { key: "smartReports", label: "MIS Reports" },
        ],
      },
      { key: "creditBills", label: "Credit Bills" },
      { key: "reportOtherClaims", label: "Reports" },
      { key: "emailFollowups", label: "Email Follow-up" },
      { key: "support", label: "Support tickets" },
    ],
  },
];

/** Every switch, with the switches above it. */
export const ALL_FEATURES: { feature: Feature; above: ModuleKey[] }[] = (function walk(list: Feature[], above: ModuleKey[]): { feature: Feature; above: ModuleKey[] }[] {
  return list.flatMap((feature) => [{ feature, above }, ...walk(feature.parts ?? [], [...above, feature.key])]);
})(
  FEATURES.flatMap((g) => g.items),
  [],
);

const ABOVE = new Map(ALL_FEATURES.map(({ feature, above }) => [feature.key, above]));

/** Whether a dealer has this module or feature: neither it nor a switch above it is off. */
export function featureOn(off: string[] | undefined, key: ModuleKey): boolean {
  return !off?.length || ![key, ...(ABOVE.get(key) ?? [])].some((k) => off.includes(k));
}

/** What is off for one branch: what is off for its dealer, plus its own. A branch can only have less than its dealer. */
export function branchOff(dealer: { modulesOff?: string[] }, branch: { modulesOff?: string[] }): string[] {
  return [...(dealer.modulesOff ?? []), ...(branch.modulesOff ?? [])];
}

/** What is off for the dealer's own login: what is off for the whole dealer, plus what every active branch has off. */
export function dealerLoginOff(dealer: { modulesOff?: string[] }, activeBranches: { modulesOff?: string[] }[]): string[] {
  const everywhere = activeBranches.length ? ALL_FEATURES.map((x) => x.feature.key).filter((k) => activeBranches.every((b) => !featureOn(b.modulesOff, k))) : [];
  return [...(dealer.modulesOff ?? []), ...everywhere];
}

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

export function canAccess(user: SessionUser | null, key: ModuleKey): boolean {
  if (!user || !roleAllowedHere(user.role)) return false;
  if (user.role === "SUPER_ADMIN") return true;
  // switched off for this dealer or branch by Super Admin
  if (!featureOn(user.off, key)) return false;
  return loginAllows(user, (MODULE_OF as Partial<Record<ModuleKey, ModuleKey>>)[key] ?? key);
}

/** The role and department rules of a dealer / branch login. */
function loginAllows(user: SessionUser, module: ModuleKey): boolean {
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
      { href: "/smart/compare", label: "Branch Comparison", module: "smartCompare", icon: "swap", notBranch: true },
      { href: "/smart/reports", label: "MIS Reports", module: "smartReports", icon: "list" },
    ],
  },
  {
    title: "Vehicles & Sales",
    short: "Sales",
    icon: "car",
    tone: "orange",
    items: [
      { href: "/vehicles", label: "Vehicle Master", module: "vehicles", icon: "car" },
      { href: "/vehicles/stock", label: "Stock Vehicles", module: "vehicleStock", icon: "layers" },
      { href: "/vehicle-billing", label: "Vehicle Billing", module: "vehicleBilling", icon: "rupee" },
      { href: "/vehicle-billing/masters", label: "Billing Masters", module: "vehicleBilling", icon: "gear" },
      { href: "/vehicles/sold", label: "Sold Vehicles", module: "soldVehicles", icon: "tag" },
      { href: "/vehicles/other-dealer-sales", label: "Other Dealer Sale", module: "otherDealerSale", icon: "swap" },
      { href: "/vehicles/insurance", label: "Vehicle Insurance", module: "vehicleInsurance", icon: "shield" },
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
      { href: "/warranty-letters", label: "Warranty Letters", module: "warrantyLetters", icon: "mail" },
      { href: "/warranty-rejections", label: "Warranty Rejection", module: "warrantyRejections", icon: "alert" },
    ],
  },
  {
    title: "Workshop & Service",
    short: "Service",
    icon: "wrench",
    tone: "teal",
    items: [
      { href: "/job-cards", label: "Job Cards / Inflow", module: "jobCards", icon: "clipboard" },
      { href: "/service-inflow", label: "Inflow vs Delivered", module: "serviceInflow", icon: "chart" },
      { href: "/service-history", label: "Vehicle Service History", module: "serviceHistory", icon: "history" },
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
      { href: "/payroll/entries", label: "Advance & Incentive", module: "payrollEntries", icon: "plus" },
      { href: "/payroll/schemes", label: "Incentive Schemes", module: "incentiveSchemes", icon: "chart", notBranch: true },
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
      { href: "/admin/access", label: "Module Access", module: "adminSetup", icon: "lock" },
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
      { href: "/payroll/entries", label: "Advance & Incentive", module: "payrollEntries", icon: "plus" },
    ],
  },
];

/** The menu entries as one text, to see whether an open page still shows the right menu. */
export const navKey = (nav: NavGroup[]) => nav.flatMap((g) => g.items.map((i) => i.href)).join(",");

export function navFor(user: SessionUser): NavGroup[] {
  return (user.department === "EMPLOYEE_MANAGER" ? MANAGER_NAV : NAV).map((g) => ({ ...g, items: g.items.filter((i) => canAccess(user, i.module) && !(i.notBranch && user.role === "BRANCH")) })).filter((g) => g.items.length > 0);
}

/** Module(s) an audit entry belongs to, so activity feeds never leak another department's work. */
const AUDIT_ENTITY_MODULES: Record<string, ModuleKey[]> = {
  vehicle: ["vehicles"],
  "vehicle insurance": ["vehicleInsurance"],
  "other dealer sale": ["otherDealerSale"],
  "vehicle billing": ["vehicleBilling"],
  "vehicle billing master": ["vehicleBilling"],
  "warranty claim": ["warranty"],
  "warranty letter": ["warrantyLetters"],
  "warranty letter recipient": ["warrantyLetters"],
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
  "salary entry": ["payrollEntries"],
  "incentive scheme": ["incentiveSchemes"],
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
  "module access": ["adminSetup"],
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
