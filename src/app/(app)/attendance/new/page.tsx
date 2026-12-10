import type { Metadata } from "next";
import { ManualAttendanceForm } from "@/components/attendance/ManualAttendanceForm";
import { Card, PageHeader } from "@/components/ui";
import { attendanceState, istHHMM } from "@/lib/attendance";
import { isValidDate, todayIST } from "@/lib/dates";
import { requireModule } from "@/server/auth/dal";
import { loadScoped, readSP } from "@/server/common";
import { attendanceRecordId } from "@/server/modules/attendance";
import { saveManualAttendanceAction } from "@/server/modules/attendance.actions";
import { nameMaps, userCanSee } from "@/server/scope";
import { getStore } from "@/server/store";

export const metadata: Metadata = { title: "Manual attendance" };

export default async function ManualAttendancePage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const user = await requireModule("attendanceManage");
  const sp = await readSP(searchParams);
  const today = todayIST();
  const [{ rows: employees }, names] = await Promise.all([loadScoped(user, "employees", {}), nameMaps()]);
  const choices = employees
    .filter((e) => e.active && e.employeeCode)
    .sort((a, b) => a.employeeCode.localeCompare(b.employeeCode, "en-IN", { numeric: true }))
    .map((e) => ({
      id: e.id,
      code: e.employeeCode,
      name: e.name,
      dealer: names.dealer.get(e.dealerId) ?? "—",
      branch: names.branch.get(e.branchId) ?? "—",
      designation: e.designation,
      department: e.department ?? "",
      joiningDate: e.joiningDate ?? "",
    }));
  const employee = sp.employee ? employees.find((e) => e.id === sp.employee) : undefined;
  const date = isValidDate(sp.date ?? "") && sp.date! <= today ? sp.date! : today;
  const existing = employee ? await getStore().get("attendance", attendanceRecordId(employee.branchId, employee.id, date)) : null;
  const rec = existing && userCanSee(user, existing) ? existing : null;
  return (
    <>
      <PageHeader
        title={rec ? "Correct attendance" : "Manual attendance"}
        description="For a missed punch, leave, absence or a correction. A reason is required, the entry is labelled MANUAL, and it counts only once approved. Every change keeps a before / after history."
        back={{ href: "/attendance", label: "Attendance" }}
      />
      <Card>
        <ManualAttendanceForm
          action={saveManualAttendanceAction}
          employees={choices}
          today={today}
          lockEmployee={!!rec}
          existingNote={
            rec
              ? `${rec.employeeName} already has attendance on this date (${attendanceState(rec, { today, date })}, ${rec.source === "MANUAL" ? "manual" : "employee app"}). Your entry is saved as a correction: the record changes only when the correction is approved, and the earlier values stay in the history.`
              : undefined
          }
          defaults={{
            employeeId: employee?.id ?? "",
            date,
            status: rec?.status ?? (rec?.punchInAt ? "Present" : ""),
            punchIn: rec?.punchInAt ? istHHMM(rec.punchInAt) : "",
            punchOut: rec?.punchOutAt ? istHHMM(rec.punchOutAt) : "",
          }}
        />
      </Card>
    </>
  );
}
