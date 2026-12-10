import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { AttendanceSettingsForm } from "@/components/attendance/AttendanceSettingsForm";
import { DataTable } from "@/components/DataTable";
import { SectionTabs } from "@/components/SectionTabs";
import { Card, PageHeader } from "@/components/ui";
import { attendanceSettingsOf, weekdayNames, weeklyOffRuleOn } from "@/lib/attendance";
import { todayIST } from "@/lib/dates";
import { requireModule } from "@/server/auth/dal";
import { saveAttendanceSettingsAction } from "@/server/modules/attendanceSettings.actions";
import { userCanSee } from "@/server/scope";
import { getStore } from "@/server/store";

export const metadata: Metadata = { title: "Branch attendance settings" };

export default async function BranchAttendanceSettingsPage({ params }: { params: Promise<{ branchId: string }> }) {
  const user = await requireModule("attendanceSettings");
  const { branchId } = await params;
  const branch = await getStore().get("branches", branchId);
  if (!branch || !userCanSee(user, { dealerId: branch.dealerId, branchId: branch.id })) notFound();
  const s = attendanceSettingsOf(branch);
  const today = todayIST();
  const rule = weeklyOffRuleOn(s.weeklyOff, today);
  return (
    <>
      <PageHeader
        title={`${branch.name} – attendance settings`}
        description={`Branch ID ${branch.code}. Weekly off today: ${rule ? weekdayNames(rule.days) : "not set"}.`}
        back={{ href: "/attendance/settings", label: "Weekly Off & GPS" }}
      />
      <SectionTabs
        tabs={[
          {
            key: "settings",
            label: "Settings",
            content: (
              <Card>
                <AttendanceSettingsForm
                  action={saveAttendanceSettingsAction.bind(null, branch.id)}
                  defaults={{
                    weeklyOff: rule?.days ?? [],
                    effectiveFrom: today,
                    geofenceEnabled: s.geofenceEnabled,
                    latitude: s.latitude === null ? "" : String(s.latitude),
                    longitude: s.longitude === null ? "" : String(s.longitude),
                    radiusM: String(s.radiusM),
                    maxAccuracyM: String(s.maxAccuracyM),
                    outsidePolicy: s.outsidePolicy,
                    qrEnabled: s.qrEnabled,
                    branchCanManage: s.branchCanManage,
                    branchCanSeeSalary: s.branchCanSeeSalary,
                    shiftStart: s.shiftStart ?? "",
                    shiftEnd: s.shiftEnd ?? "",
                    graceMin: String(s.graceMin ?? 10),
                  }}
                />
              </Card>
            ),
          },
          {
            key: "weeklyoff",
            label: "Weekly-off rules",
            count: s.weeklyOff.length,
            content: (
              <Card flush description="Each rule applies from its date until the next one. Payroll uses the rule in force on each date.">
                <DataTable
                  columns={[
                    { key: "effectiveFrom", label: "Effective from", type: "date" },
                    { key: "days", label: "Weekly off" },
                    { key: "by", label: "Set by" },
                    { key: "at", label: "Saved", type: "timestamp" },
                  ]}
                  rows={[...s.weeklyOff].reverse().map((r, i) => ({ id: String(i), effectiveFrom: r.effectiveFrom, days: weekdayNames(r.days), by: r.by, at: r.at }))}
                  emptyText="No weekly off set yet: every day counts as a working day."
                />
              </Card>
            ),
          },
          {
            key: "history",
            label: "Change history",
            count: s.history.length,
            content: (
              <Card flush>
                <DataTable
                  columns={[
                    { key: "at", label: "When", type: "timestamp" },
                    { key: "by", label: "By" },
                    { key: "summary", label: "Change", wrap: true },
                  ]}
                  rows={[...s.history].reverse().map((h, i) => ({ id: String(i), ...h }))}
                  emptyText="No changes yet."
                />
              </Card>
            ),
          },
        ]}
      />
    </>
  );
}
