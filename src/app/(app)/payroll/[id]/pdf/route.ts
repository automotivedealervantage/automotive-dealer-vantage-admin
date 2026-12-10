import { canAccess } from "@/lib/permissions";
import { getSessionUser } from "@/server/auth/dal";
import { pdfResponse, salarySlipPdf } from "@/server/payroll/slipPdf";
import { userCanSee } from "@/server/scope";
import { getStore } from "@/server/store";

/** Final salary slip as PDF for payroll users (scope-checked, never cached). */
export async function GET(_req: Request, { params }: { params: Promise<{ id: string }> }) {
  const noStore = { "Cache-Control": "private, no-store" };
  const user = await getSessionUser();
  if (!user) return new Response("Not logged in", { status: 401, headers: noStore });
  if (!canAccess(user, "payroll")) return new Response("No access", { status: 403, headers: noStore });
  const { id } = await params;
  const slip = await getStore().get("salarySlips", id);
  if (!slip || !userCanSee(user, slip) || slip.status !== "Final") return new Response("Not found", { status: 404, headers: noStore });
  return pdfResponse(await salarySlipPdf(slip), `Salary-slip-${slip.employeeCode}-${slip.month}.pdf`);
}
