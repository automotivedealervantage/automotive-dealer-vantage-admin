import "server-only";
import type { FormSection } from "@/lib/forms";
import type { SessionUser } from "@/lib/permissions";
import { TICKET_CATEGORIES, TICKET_PRIORITIES } from "@/lib/rules";
import type { Column, Row, Stat } from "@/lib/table";
import { dateFilter, loadScoped, matches, type SP } from "@/server/common";
import { nameMaps } from "@/server/scope";

export const ticketSections: FormSection[] = [
  {
    title: "Issue",
    fields: [
      { name: "issueCategory", label: "Category", type: "select", options: TICKET_CATEGORIES, required: true },
      { name: "priority", label: "Priority", type: "select", options: TICKET_PRIORITIES, required: true },
      { name: "subject", label: "Subject", required: true, maxLength: 150, wide: true },
      { name: "description", label: "Describe the issue", type: "textarea", required: true, maxLength: 3000 },
    ],
  },
  {
    title: "Contact",
    fields: [
      { name: "contactPersonName", label: "Contact person", required: true, maxLength: 120 },
      { name: "contactMobile", label: "Contact mobile", type: "mobile", required: true },
      { name: "ccEmails", label: "CC emails", type: "emails", maxLength: 500, hint: "Optional, separated by commas." },
    ],
  },
];

export const responseSections: FormSection[] = [
  {
    title: "Super Admin response",
    fields: [
      // only the dealer / branch that raised the ticket closes it
      { name: "status", label: "Status", type: "select", options: ["Open", "In Progress", "Resolved"], required: true, hint: "Closing is done by the dealer / branch once they confirm the fix." },
      { name: "superAdminResponse", label: "Response to dealer / branch", type: "textarea", maxLength: 3000 },
      { name: "resolutionDetails", label: "Resolution details", type: "textarea", maxLength: 3000, requiredIf: { field: "status", in: ["Resolved"] } },
    ],
  },
];

export const commentSections: FormSection[] = [{ fields: [{ name: "message", label: "Add a message", type: "textarea", required: true, maxLength: 3000 }] }];

export const ticketColumns: Column[] = [
  { key: "ticketNo", label: "Ticket", type: "mono", link: true },
  { key: "createdAt", label: "Raised", type: "timestamp" },
  { key: "subject", label: "Subject", wrap: true },
  { key: "issueCategory", label: "Category" },
  { key: "priority", label: "Priority", type: "badge" },
  { key: "status", label: "Status", type: "badge" },
  { key: "hours", label: "Time taken (hrs)", type: "number" },
  { key: "raisedBy", label: "Raised by" },
  { key: "branch", label: "Branch" },
  { key: "dealer", label: "Dealer", exportOnly: true },
  { key: "department", label: "Department", exportOnly: true },
  { key: "contactPersonName", label: "Contact", exportOnly: true },
  { key: "contactMobile", label: "Mobile", exportOnly: true },
  { key: "description", label: "Description", exportOnly: true },
  { key: "superAdminResponse", label: "Response", exportOnly: true },
  { key: "resolutionDetails", label: "Resolution", exportOnly: true },
  { key: "resolvedAt", label: "Resolved at", type: "timestamp", exportOnly: true },
  { key: "closedAt", label: "Closed at", type: "timestamp", exportOnly: true },
  { key: "hoursNote", label: "Time note", exportOnly: true },
];

/**
 * Hours from creation to closing (closed tickets), or open so far (others).
 * Older tickets closed before closedAt was kept use their resolved time.
 */
export function ticketHours(t: { createdAt: string; status: string; closedAt?: string; resolvedAt: string }, now = Date.now()): { hours: number; closed: boolean } {
  const closed = t.status === "Closed";
  const end = closed ? Date.parse(t.closedAt || t.resolvedAt || "") || now : now;
  return { hours: Math.max(0, Math.round(((end - Date.parse(t.createdAt)) / 3_600_000) * 10) / 10), closed };
}

export async function listTickets(user: SessionUser, sp: SP): Promise<{ rows: Row[]; stats: Stat[] }> {
  const [{ rows: all }, names] = await Promise.all([loadScoped(user, "supportTickets", sp), nameMaps()]);
  const list = all
    .filter((t) => !sp.status || t.status === sp.status)
    .filter((t) => !sp.priority || t.priority === sp.priority)
    .filter((t) => !sp.category || t.issueCategory === sp.category)
    .filter((t) => dateFilter(sp, t.createdAt.slice(0, 10)))
    .filter((t) => matches(sp.q, t.ticketNo, t.subject, t.description, t.raisedBy, t.contactPersonName))
    .sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  const rows: Row[] = list.map((t) => ({
    id: t.id,
    href: `/support/${t.id}`,
    ticketNo: t.ticketNo,
    createdAt: t.createdAt,
    subject: t.subject,
    issueCategory: t.issueCategory,
    priority: t.priority,
    status: t.status,
    raisedBy: `${t.raisedBy} (${t.raisedByRole})`,
    department: t.department,
    contactPersonName: t.contactPersonName,
    contactMobile: t.contactMobile,
    description: t.description,
    superAdminResponse: t.superAdminResponse,
    resolutionDetails: t.resolutionDetails,
    resolvedAt: t.resolvedAt,
    closedAt: t.closedAt ?? "",
    hours: ticketHours(t).hours,
    hoursNote: ticketHours(t).closed ? "Created to closed" : "Open so far",
    branch: names.branch.get(t.branchId) ?? "—",
    dealer: names.dealer.get(t.dealerId) ?? "—",
  }));
  const by = (s: string) => all.filter((t) => t.status === s).length;
  const stats: Stat[] = [
    { label: "Open", value: String(by("Open")), tone: "orange", href: "/support?status=Open" },
    { label: "In progress", value: String(by("In Progress")), tone: "blue", href: "/support?status=In+Progress" },
    { label: "Resolved", value: String(by("Resolved")), tone: "green", href: "/support?status=Resolved" },
    { label: "Closed", value: String(by("Closed")), tone: "gray", href: "/support?status=Closed" },
    { label: "High / critical open", value: String(all.filter((t) => (t.priority === "High" || t.priority === "Critical") && (t.status === "Open" || t.status === "In Progress")).length), tone: "red" },
  ];
  return { rows, stats };
}
