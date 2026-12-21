import type { Metadata } from "next";
import { DataTable } from "@/components/DataTable";
import { FilterBar } from "@/components/FilterBar";
import { Card, PageHeader } from "@/components/ui";
import { canAccess } from "@/lib/permissions";
import { requireModule } from "@/server/auth/dal";
import { formScope, readSP } from "@/server/common";
import { approvalColumns, pendingApprovals } from "@/server/modules/attendance";
import { approveManyAttendanceAction } from "@/server/modules/attendance.actions";

export const metadata: Metadata = { title: "Manual Approval" };

export default async function AttendanceApprovalsPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const user = await requireModule("attendance");
  const sp = await readSP(searchParams);
  const [rows, scope] = await Promise.all([pendingApprovals(user, sp), formScope(user)]);
  const manage = canAccess(user, "attendanceManage");
  return (
    <>
      <PageHeader
        title="Manual Attendance Approval"
        description="App punches with their selfies, manual entries and corrections. Check that the selfie is the right employee, then approve the selected rows, or open a row to see the details, the location check and the history, and to reject with a reason."
      />
      {scope.mode !== "branch" && <FilterBar action="/attendance/approvals" sp={sp} scopeMode={scope.mode} scope={scope.options} />}
      <Card flush>
        <DataTable
          columns={approvalColumns}
          rows={rows}
          bulkActions={manage ? [{ label: "Approve selected", action: approveManyAttendanceAction, icon: "check", variant: "success", confirm: "Approve {n} selected attendance request(s)?" }] : []}
          emptyText="Nothing is waiting for approval."
          initialPageSize={50}
        />
      </Card>
    </>
  );
}
