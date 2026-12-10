import type { Metadata } from "next";
import { DataTable } from "@/components/DataTable";
import { Card, PageHeader } from "@/components/ui";
import { attendanceSettingsOf } from "@/lib/attendance";
import type { Row } from "@/lib/table";
import { requireModule } from "@/server/auth/dal";
import { weeklyOffNow } from "@/server/modules/attendance";
import { scopeOptions } from "@/server/scope";
import { getStore } from "@/server/store";

export const metadata: Metadata = { title: "Weekly Off & GPS" };

export default async function AttendanceSettingsPage() {
  const user = await requireModule("attendanceSettings");
  const opts = await scopeOptions(user);
  const branches = await getStore().getMany(
    "branches",
    opts.branches.map((b) => b.id),
  );
  const dealer = new Map(opts.dealers.map((d) => [d.id, d.name]));
  const rows: Row[] = opts.branches.map((b) => {
    const s = attendanceSettingsOf(branches.get(b.id));
    return {
      id: b.id,
      href: `/attendance/settings/${b.id}`,
      branch: `${b.name} (${b.code})`,
      dealer: dealer.get(b.dealerId) ?? "—",
      weeklyOff: weeklyOffNow(s),
      gps: s.geofenceEnabled ? `On · ${s.radiusM} m` : "Off",
      qr: s.qrEnabled ? "On" : "Off",
      manage: s.branchCanManage ? "Yes" : "No",
      salary: s.branchCanSeeSalary ? "Yes" : "No",
      updatedAt: s.updatedAt,
    };
  });
  return (
    <>
      <PageHeader
        title="Weekly Off & GPS settings"
        description="Per branch: weekly-off days (paid, excluded from actual working days), GPS radius check at punch time, optional branch QR, and what the branch login may do."
      />
      <Card flush>
        <DataTable
          columns={[
            { key: "branch", label: "Branch", link: true },
            { key: "dealer", label: "Dealer" },
            { key: "weeklyOff", label: "Weekly off" },
            { key: "gps", label: "GPS check" },
            { key: "qr", label: "Branch QR" },
            { key: "manage", label: "Branch manual entry" },
            { key: "salary", label: "Branch sees salary" },
            { key: "updatedAt", label: "Updated", type: "timestamp" },
          ]}
          rows={rows}
          emptyText="No active branches."
        />
      </Card>
    </>
  );
}
