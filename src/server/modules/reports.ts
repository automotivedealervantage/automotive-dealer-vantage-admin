import "server-only";
import { todayIST } from "@/lib/dates";
import { canAccess, type SessionUser } from "@/lib/permissions";
import type { Column, Row } from "@/lib/table";
import type { SP } from "@/server/common";
import { listAccidents } from "./accident";
import { listClaims } from "./claims";
import { listCreditBills, listMotorChassis } from "./finance";
import { listOtherClaims } from "./otherClaims";
import { listDue } from "./service";
import { listTat } from "./tat";
import { listVehicles } from "./vehicles";

export interface ReportSection {
  key: string;
  title: string;
  description: string;
  exportKey: string;
  href: string;
  columns: Column[];
  rows: Row[];
}

/** Groups list rows by branch: count + sums of the given numeric fields + counts by a status field. */
function byBranch(rows: Row[], sums: string[], countBy?: { key: string; values: string[] }): Row[] {
  const groups = new Map<string, Row>();
  for (const r of rows) {
    const branch = String(r.branch ?? "—");
    const dealer = String(r.dealer ?? "");
    const id = `${dealer}|${branch}`;
    const g = groups.get(id) ?? { id, branch, dealer, records: 0, ...Object.fromEntries(sums.map((s) => [s, 0])), ...Object.fromEntries((countBy?.values ?? []).map((v) => [`c_${v}`, 0])) };
    g.records = Number(g.records) + 1;
    for (const s of sums) g[s] = Number(g[s]) + (Number(r[s]) || 0);
    if (countBy) {
      const v = String(r[countBy.key] ?? "");
      if (countBy.values.includes(v)) g[`c_${v}`] = Number(g[`c_${v}`]) + 1;
    }
    groups.set(id, g);
  }
  return [...groups.values()].sort((a, b) => String(a.dealer).localeCompare(String(b.dealer)) || String(a.branch).localeCompare(String(b.branch)));
}

const base: Column[] = [
  { key: "branch", label: "Branch" },
  { key: "dealer", label: "Dealer" },
  { key: "records", label: "Records", type: "number", total: true },
];
const money = (key: string, label: string): Column => ({ key, label, type: "money", total: true });
const num = (key: string, label: string): Column => ({ key, label, type: "number", total: true });

export async function buildReports(user: SessionUser, sp: SP): Promise<ReportSection[]> {
  const out: ReportSection[] = [];
  for (const [slug, type, module] of [
    ["warranty", "Warranty", "warranty"],
    ["fsc", "FSC", "fsc"],
  ] as const) {
    if (!canAccess(user, module)) continue;
    const { rows } = await listClaims(user, type, slug, sp);
    out.push({
      key: slug,
      title: `${type} claims`,
      description: "Claim value, credit, rejection and pending by branch.",
      exportKey: `claims-${slug}`,
      href: `/claims/${slug}`,
      columns: [...base, money("claimValue", "Claim value"), money("creditValue", "Credit"), money("rejectionValue", "Rejection"), money("pendingValue", "Pending"), num("c_Hold", "On hold")],
      rows: byBranch(rows, ["claimValue", "creditValue", "rejectionValue", "pendingValue"], { key: "status", values: ["Hold"] }),
    });
  }
  if (canAccess(user, "reportOtherClaims") && canAccess(user, "otherClaims")) {
    const { rows } = await listOtherClaims(user, sp);
    out.push({
      key: "other",
      title: "Other claims",
      description: "Other (promotion / activity) claims by branch, with status counts.",
      exportKey: "other-claims",
      href: "/other-claims",
      columns: [...base, money("claimValue", "Claim value"), money("creditValue", "Credit"), money("pendingValue", "Pending"), money("extraCreditValue", "Extra credit"), num("c_Pending", "Not sent"), num("c_Processing", "Processing"), num("c_Credited", "Credited")],
      rows: byBranch(rows, ["claimValue", "creditValue", "pendingValue", "extraCreditValue"], { key: "claimStatus", values: ["Pending", "Processing", "Credited"] }),
    });
  }
  if (canAccess(user, "accident")) {
    const { rows } = await listAccidents(user, sp);
    out.push({
      key: "accident",
      title: "Accident claims",
      description: "Final bill and pending amounts by branch.",
      exportKey: "accident-claims",
      href: "/accident-claims",
      columns: [...base, money("finalBillAmount", "Final bill"), money("insurancePayAmount", "Ins. received"), money("insurancePending", "Ins. pending"), money("customerPending", "Cust. pending"), num("c_Claim Closed", "Closed")],
      rows: byBranch(rows, ["finalBillAmount", "insurancePayAmount", "insurancePending", "customerPending"], { key: "status", values: ["Claim Closed"] }),
    });
  }
  if (canAccess(user, "tat")) {
    const { rows } = await listTat(user, sp);
    out.push({
      key: "tat",
      title: "TAT",
      description: "Jobs and TAT breaches by branch.",
      exportKey: "tat",
      href: "/tat",
      columns: [...base, num("c_Breached", "Breached"), num("c_Within TAT", "Within TAT"), num("elapsedHours", "Total hours")],
      rows: byBranch(rows, ["elapsedHours"], { key: "tat", values: ["Breached", "Within TAT"] }),
    });
  }
  if (canAccess(user, "serviceTracker")) {
    const { rows } = await listDue(user, { ...sp, status: sp.status });
    out.push({
      key: "service",
      title: "Service follow-up",
      description: "Services needing action (due or missed) by branch.",
      exportKey: "service-due",
      href: "/service-tracker",
      columns: [...base, num("c_Due", "Due"), num("c_Appointment Booked", "Booked"), num("c_Appointment Missed / Service Not Done", "Missed")],
      rows: byBranch(rows, [], { key: "status", values: ["Due", "Appointment Booked", "Appointment Missed / Service Not Done"] }),
    });
  }
  if (canAccess(user, "creditBills")) {
    const { rows } = await listCreditBills(user, sp);
    out.push({
      key: "credit",
      title: "Credit bills",
      description: "Billed, received and due by branch.",
      exportKey: "credit-bills",
      href: "/credit-bills",
      columns: [...base, money("billAmount", "Billed"), money("cashAmount", "Cash"), money("upiAmount", "UPI"), money("dueAmount", "Due")],
      rows: byBranch(rows, ["billAmount", "cashAmount", "upiAmount", "dueAmount"]),
    });
  }
  if (canAccess(user, "motorChassis")) {
    const { rows } = await listMotorChassis(user, sp);
    out.push({
      key: "motor",
      title: "Motor & chassis",
      description: "Replacement cases by branch.",
      exportKey: "motor-chassis",
      href: "/motor-chassis",
      columns: [...base, num("c_Motor", "Motor"), num("c_Chassis", "Chassis")],
      rows: byBranch(rows, [], { key: "replacementType", values: ["Motor", "Chassis"] }),
    });
  }
  if (canAccess(user, "vehicles")) {
    const { rows } = await listVehicles(user, sp, "all", todayIST());
    out.push({
      key: "vehicles",
      title: "Vehicles",
      description: "Vehicle Master by branch and status (billing date filter).",
      exportKey: "vehicles",
      href: "/vehicles",
      columns: [...base, num("c_STOCK", "Stock"), num("c_SOLD", "Retail sold"), num("c_OTHER DEALER SOLD", "Other dealer")],
      rows: byBranch(rows, [], { key: "status", values: ["STOCK", "SOLD", "OTHER DEALER SOLD"] }),
    });
  }
  return out;
}
