import "server-only";
import type { FormSection } from "@/lib/forms";
import { ALL_FEATURES, branchOff, featureOn, type SessionUser } from "@/lib/permissions";
import type { Column, Row } from "@/lib/table";
import type { Branch, Dealer } from "@/lib/types";
import { latestAudit } from "@/server/audit";
import { loadScoped, matches, type SP } from "@/server/common";
import { nameMaps } from "@/server/scope";
import { getStore } from "@/server/store";

const PASSWORD_HINT_NEW = "Min. 8 characters with letters and numbers. Leave blank to block this department's login.";
const PASSWORD_HINT_EDIT = "Leave blank to keep the current password.";

function passwordSection(edit: boolean): FormSection {
  const hint = edit ? PASSWORD_HINT_EDIT : PASSWORD_HINT_NEW;
  return {
    title: "Department login passwords",
    fields: [
      { name: "salesPassword", label: "Sales password", type: "password", hint, maxLength: 128 },
      { name: "servicePassword", label: "Service password", type: "password", hint, maxLength: 128 },
      { name: "adminPassword", label: "Admin password", type: "password", hint, maxLength: 128 },
    ],
  };
}

export function dealerSections(edit: boolean): FormSection[] {
  return [
    {
      title: "Dealer details",
      fields: [
        { name: "code", label: "Dealer ID (login ID)", required: true, uppercase: true, maxLength: 30, readOnly: edit, hint: edit ? "Login ID cannot be changed." : "Letters, numbers and - only." },
        { name: "name", label: "Dealer name", required: true, maxLength: 120 },
        { name: "city", label: "City", required: true, maxLength: 80, hint: "Shown when another dealer types this Dealer ID as purchase / receiving dealer code." },
        { name: "mobile", label: "Registered mobile (for OTP reset)", type: "mobile", required: true },
        ...(edit ? [{ name: "active", label: "Status", type: "select" as const, options: ["Active", "Inactive"], required: true, hint: "Inactive dealers and all their branches cannot log in." }, { name: "inactiveReason", label: "Inactive reason", type: "textarea" as const, maxLength: 300, showIf: { field: "active", in: ["Inactive"] }, requiredIf: { field: "active", in: ["Inactive"] }, hint: "Shown to its users when they try to log in." }] : []),
      ],
    },
    passwordSection(edit),
  ];
}

export function branchSections(edit: boolean): FormSection[] {
  return [
    {
      title: "Branch details",
      fields: [
        { name: "code", label: "Branch ID (login ID)", required: true, uppercase: true, maxLength: 30, readOnly: edit, hint: edit ? "Login ID cannot be changed." : "Letters, numbers and - only." },
        { name: "name", label: "Branch name", required: true, maxLength: 120 },
        { name: "mobile", label: "Registered mobile (for OTP reset)", type: "mobile", required: true },
        ...(edit ? [{ name: "active", label: "Status", type: "select" as const, options: ["Active", "Inactive"], required: true }, { name: "inactiveReason", label: "Inactive reason", type: "textarea" as const, maxLength: 300, showIf: { field: "active", in: ["Inactive"] }, requiredIf: { field: "active", in: ["Inactive"] }, hint: "Shown to its users when they try to log in." }] : []),
      ],
    },
    {
      title: "Manufacturer DMS codes (workshop report)",
      fields: [
        { name: "sourceDealerId", label: "TVS DEALER_ID", uppercase: true, maxLength: 30, hint: "As in the Direct / Counter invoice export." },
        { name: "sourceBranchId", label: "TVS BRANCH_ID", uppercase: true, maxLength: 30, hint: "Counter invoice rows with this pair go to this branch." },
      ],
    },
    passwordSection(edit),
  ];
}

export const customerTypeSections: FormSection[] = [{ fields: [{ name: "name", label: "Customer type", required: true, maxLength: 60 }] }];

export const dealerColumns: Column[] = [
  { key: "code", label: "Dealer ID", type: "mono", link: true },
  { key: "name", label: "Dealer name" },
  { key: "city", label: "City" },
  { key: "mobile", label: "Mobile" },
  { key: "branches", label: "Branches", type: "number" },
  { key: "logins", label: "Department logins" },
  { key: "status", label: "Status", type: "badge" },
];

function loginsLabel(p: { sales?: string | null; service?: string | null; admin?: string | null } | undefined): string {
  if (!p) return "None";
  return [p.sales && "Sales", p.service && "Service", p.admin && "Admin"].filter(Boolean).join(", ") || "None";
}

/** Department passwords per dealer/branch id, from the `credentials` registry. */
async function passwordsByAccount() {
  const credentials = await getStore().list("credentials");
  return new Map(credentials.filter((c) => c.role !== "SUPER_ADMIN").map((c) => [c.accountId, c.passwords]));
}

export async function listDealers(sp: SP): Promise<Row[]> {
  const store = getStore();
  const [dealers, branches, passwords] = await Promise.all([store.list("dealers"), store.list("branches"), passwordsByAccount()]);
  return dealers
    .filter((d) => matches(sp.q, d.code, d.name, d.city, d.mobile))
    .filter((d) => !sp.status || (sp.status === "Active") === d.active)
    .sort((a, b) => a.name.localeCompare(b.name))
    .map((d) => ({
      id: d.id,
      href: `/admin/dealers/${d.id}`,
      code: d.code,
      name: d.name,
      city: d.city ?? "",
      mobile: d.mobile,
      branches: branches.filter((b) => b.dealerId === d.id).length,
      logins: loginsLabel(passwords.get(d.id)),
      status: d.active ? "Active" : "Inactive",
    }));
}

export const branchColumns: Column[] = [
  { key: "code", label: "Branch ID", type: "mono", link: true },
  { key: "name", label: "Branch name" },
  { key: "dealer", label: "Dealer" },
  { key: "mobile", label: "Mobile" },
  { key: "tvs", label: "TVS dealer / branch", type: "mono" },
  { key: "logins", label: "Department logins" },
  { key: "status", label: "Status", type: "badge" },
];

export async function listBranches(sp: SP): Promise<Row[]> {
  const store = getStore();
  const [dealers, branches, passwords] = await Promise.all([store.list("dealers"), store.list("branches"), passwordsByAccount()]);
  const dealerName = new Map(dealers.map((d) => [d.id, d.name]));
  return branches
    .filter((b) => !sp.dealer || b.dealerId === sp.dealer)
    .filter((b) => matches(sp.q, b.code, b.name, b.mobile, dealerName.get(b.dealerId)))
    .filter((b) => !sp.status || (sp.status === "Active") === b.active)
    .sort((a, b) => (dealerName.get(a.dealerId) ?? "").localeCompare(dealerName.get(b.dealerId) ?? "") || a.name.localeCompare(b.name))
    .map((b) => ({
      id: b.id,
      href: `/admin/branches/${b.id}`,
      code: b.code,
      name: b.name,
      dealer: dealerName.get(b.dealerId) ?? "—",
      tvs: b.sourceDealerId && b.sourceBranchId ? `${b.sourceDealerId} / ${b.sourceBranchId}` : "Not set",
      mobile: b.mobile,
      logins: loginsLabel(passwords.get(b.id)),
      status: b.active ? "Active" : "Inactive",
    }));
}

export const customerTypeColumns: Column[] = [
  { key: "name", label: "Customer type" },
  { key: "dealer", label: "Dealer" },
  { key: "branch", label: "Branch" },
  { key: "status", label: "Status", type: "badge" },
];

export async function listCustomerTypes(user: SessionUser, sp: SP): Promise<Row[]> {
  const { rows } = await loadScoped(user, "customerTypes", sp);
  const names = await nameMaps();
  return rows
    .filter((c) => matches(sp.q, c.name))
    .sort((a, b) => (names.branch.get(a.branchId) ?? "").localeCompare(names.branch.get(b.branchId) ?? "") || a.name.localeCompare(b.name))
    .map((c) => ({
      id: c.id,
      name: c.name,
      dealer: names.dealer.get(c.dealerId) ?? "—",
      branch: names.branch.get(c.branchId) ?? "—",
      status: c.active ? "Active" : "Inactive",
    }));
}

export const auditColumns: Column[] = [
  { key: "createdAt", label: "When", type: "timestamp" },
  { key: "actor", label: "User", type: "mono" },
  { key: "role", label: "Role" },
  { key: "action", label: "Action", type: "badge" },
  { key: "entity", label: "Record" },
  { key: "summary", label: "Details", wrap: true },
  { key: "dealer", label: "Dealer" },
  { key: "branch", label: "Branch" },
];

export const AUDIT_ACTIONS = ["create", "update", "delete", "status", "login", "logout", "password", "import", "export", "email"];

export async function listAudit(sp: SP): Promise<Row[]> {
  // newest entries per dealer / branch only (the full log is never read at once); choose dates to go further back
  const limit = sp.from || sp.to ? 1000 : 200;
  const [logs, names] = await Promise.all([latestAudit({ dealerId: sp.dealer || null, branchId: (sp.dealer && sp.branch) || null }, { limit, from: sp.from, to: sp.to }), nameMaps()]);
  return logs
    .filter((l) => !sp.dealer || l.dealerId === sp.dealer)
    .filter((l) => !sp.branch || l.branchId === sp.branch)
    .filter((l) => !sp.action || l.action === sp.action)
    .filter((l) => (!sp.from || l.createdAt.slice(0, 10) >= sp.from) && (!sp.to || l.createdAt.slice(0, 10) <= sp.to))
    .filter((l) => matches(sp.q, l.actor, l.entity, l.summary, l.entityId))
    .sort((a, b) => b.createdAt.localeCompare(a.createdAt))
    .slice(0, 5000)
    .map((l) => ({
      id: l.id,
      createdAt: l.createdAt,
      actor: l.actor,
      role: l.role,
      action: l.action,
      entity: l.entity,
      summary: l.summary,
      dealer: names.dealer.get(l.dealerId) ?? "",
      branch: names.branch.get(l.branchId) ?? "",
    }));
}

/**
 * Central Sales & branch-wise Service model of one dealer (Super Admin).
 * Built from the dealer's active branches; the same definition validates the save.
 */
export function salesModelSections(branches: { id: string; name: string; code: string }[]): FormSection[] {
  return [
    {
      title: "Sales",
      fields: [
        {
          name: "salesModel",
          label: "Login model",
          type: "select",
          required: true,
          options: [
            { value: "branch", label: "Each branch keeps its own Sales and Service logins (current)" },
            { value: "central", label: "Central Sales branch + Service-only workshop branches" },
          ],
          hint: "Central model: PDI, Sales, RTO, Vehicle Master and Other Dealer Sale only at the central branch. Logins are not deleted.",
        },
        {
          name: "centralSalesBranchId",
          label: "Central / primary Sales branch",
          type: "select",
          options: branches.map((b) => ({ value: b.id, label: `${b.name} (${b.code})` })),
          showIf: { field: "salesModel", in: ["central"] },
          requiredIf: { field: "salesModel", in: ["central"] },
        },
      ],
    },
    {
      title: "Service (workshops)",
      fields: branches.map((b) => ({
        name: `svc_${b.id}`,
        label: `${b.name} (${b.code}): Service login`,
        type: "select" as const,
        required: true,
        options: ["Enabled", "Disabled"],
        hint: "Disabled = no workshop at this branch; its Service login cannot sign in.",
      })),
    },
  ];
}

const accessTail: Column[] = [
  { key: "on", label: "Switched on" },
  { key: "off", label: "Switched off", wrap: true },
  { key: "status", label: "Status", type: "badge" },
];

export const accessColumns: Column[] = [
  { key: "name", label: "Dealer name", link: true },
  { key: "code", label: "Dealer ID", type: "mono" },
  { key: "branches", label: "Branches" },
  ...accessTail,
];

export const branchAccessColumns: Column[] = [
  { key: "name", label: "Branch name", link: true },
  { key: "code", label: "Branch ID", type: "mono" },
  ...accessTail.map((c) => (c.key === "off" ? { ...c, label: "Switched off for this branch only" } : c)),
];

const onLabel = (off?: string[]) => `${ALL_FEATURES.filter(({ feature }) => featureOn(off, feature.key)).length} of ${ALL_FEATURES.length}`;
const offLabel = (off?: string[]) =>
  ALL_FEATURES.filter(({ feature }) => off?.includes(feature.key))
    .map(({ feature }) => feature.label)
    .join(", ") || "None";

export async function listAccess(): Promise<Row[]> {
  const [dealers, branches] = await Promise.all([getStore().list("dealers"), getStore().list("branches")]);
  return dealers
    .sort((a, b) => a.name.localeCompare(b.name))
    .map((d) => {
      const own = branches.filter((b) => b.dealerId === d.id);
      const limited = own.filter((b) => b.modulesOff?.length).length;
      return {
        id: d.id,
        href: `/admin/access/${d.id}`,
        name: d.name,
        code: d.code,
        branches: limited ? `${own.length} (${limited} with own limits)` : String(own.length),
        on: onLabel(d.modulesOff),
        off: offLabel(d.modulesOff),
        status: d.active ? "Active" : "Inactive",
      };
    });
}

export function branchAccessRows(dealer: Dealer, branches: Branch[]): Row[] {
  return branches.map((b) => ({
    id: b.id,
    href: `/admin/access/${dealer.id}/${b.id}`,
    name: b.name,
    code: b.code,
    on: onLabel(branchOff(dealer, b)),
    off: offLabel(b.modulesOff),
    status: b.active ? "Active" : "Inactive",
  }));
}
