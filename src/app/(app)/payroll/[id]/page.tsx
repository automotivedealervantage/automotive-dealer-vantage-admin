import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { RejectForm } from "@/components/attendance/RejectForm";
import { DataTable } from "@/components/DataTable";
import { slipEmployeeRows, SlipFooter, slipRows } from "@/components/payroll/SlipView";
import { ButtonLink, Card, Details, Notice, PageHeader } from "@/components/ui";
import { monthName } from "@/lib/attendance";
import { money } from "@/lib/format";
import { requireModule } from "@/server/auth/dal";
import { reopenSalaryAction, saveSlipPaymentAction } from "@/server/modules/payroll.actions";
import { EntityForm } from "@/components/EntityForm";
import { SALARY_PAYMENT_MODES } from "@/lib/types";
import { todayIST } from "@/lib/dates";
import { userCanSee } from "@/server/scope";
import { getStore } from "@/server/store";

export const metadata: Metadata = { title: "Salary slip" };

export default async function SalarySlipPage({ params }: { params: Promise<{ id: string }> }) {
  const user = await requireModule("payroll");
  const { id } = await params;
  const slip = await getStore().get("salarySlips", id);
  if (!slip || !userCanSee(user, slip)) notFound();
  const final = slip.status === "Final";
  return (
    <>
      <PageHeader
        title={`Salary slip – ${slip.employeeName} (${slip.employeeCode}), ${monthName(slip.month)}`}
        description={final ? "Final: a locked snapshot. Reopen it (with a reason) to change it." : `Reopened by ${slip.reopenedBy}: ${slip.reopenReason}. Finalise it again from Salary / Payroll.`}
        back={{ href: `/payroll?branch=${slip.branchId}&dealer=${slip.dealerId}&month=${slip.month}`, label: "Salary / Payroll" }}
        actions={
          final ? (
            <ButtonLink href={`/payroll/${slip.id}/pdf`} icon="download" variant="primary">
              Salary slip PDF
            </ButtonLink>
          ) : undefined
        }
      />
      {!final && <Notice kind="warn">This slip is reopened and not visible to the employee until it is finalised again.</Notice>}
      <Card title="Employee">
        <Details items={slipEmployeeRows(slip).map(([label, value]) => ({ label, value }))} />
      </Card>
      <Card title="Attendance and salary">
        <Details items={[...slipRows(slip).map(([label, value]) => ({ label, value })), { label: "Net salary", value: money(slip.netSalary) }]} />
        <p className="muted" style={{ fontSize: 12.5, marginBottom: 0 }}>
          <SlipFooter s={slip} />
        </p>
      </Card>
      {final && (
        <Card
          title="Payment"
          description={
            slip.paymentStatus === "Paid"
              ? `Paid on ${slip.paidOn} by ${slip.paymentMode}${slip.paymentRef ? ` (${slip.paymentRef})` : ""}. Recorded by ${slip.paidBy}.`
              : "Not paid yet. Record the payment when the salary is paid."
          }
        >
          <EntityForm
            sections={[
              {
                title: "Salary payment",
                fields: [
                  { name: "paymentStatus", label: "Payment status", type: "select", options: ["Paid", "Unpaid"], required: true },
                  { name: "paidOn", label: "Paid on", type: "date", notFuture: true, showIf: { field: "paymentStatus", in: ["Paid"] }, requiredIf: { field: "paymentStatus", in: ["Paid"] } },
                  { name: "paymentMode", label: "Payment mode", type: "select", options: SALARY_PAYMENT_MODES, showIf: { field: "paymentStatus", in: ["Paid"] }, requiredIf: { field: "paymentStatus", in: ["Paid"] } },
                  { name: "paymentRef", label: "Reference (UTR / cheque no.)", maxLength: 80, showIf: { field: "paymentStatus", in: ["Paid"] } },
                ],
              },
            ]}
            defaults={{ paymentStatus: "Paid", paidOn: slip.paidOn || todayIST(), paymentMode: slip.paymentMode || "Bank transfer", paymentRef: slip.paymentRef ?? "" }}
            action={saveSlipPaymentAction.bind(null, slip.id)}
            submitLabel="Save payment"
          />
        </Card>
      )}
      {final && (
        <Card title="Reopen slip" description="Only to correct a mistake. The finalised figures are kept in the history below, and the change is recorded in the audit log.">
          <RejectForm action={reopenSalaryAction.bind(null, slip.id)} label="Reopen slip" reasonLabel="Reason for reopening (required)" />
        </Card>
      )}
      {slip.history?.length > 0 && (
        <Card title="Earlier versions" flush>
          <DataTable
            columns={[
              { key: "finalizedAt", label: "Finalised", type: "timestamp" },
              { key: "finalizedBy", label: "By" },
              { key: "netSalary", label: "Net salary", type: "money" },
              { key: "deductionDays", label: "Deduction days", type: "number" },
              { key: "reopenedAt", label: "Reopened", type: "timestamp" },
              { key: "reopenedBy", label: "Reopened by" },
              { key: "reopenReason", label: "Reason", wrap: true },
              { key: "payment", label: "Payment of that version", wrap: true },
            ]}
            rows={[...slip.history].reverse().map((h, i) => ({ id: String(i), ...h }))}
          />
        </Card>
      )}
    </>
  );
}
