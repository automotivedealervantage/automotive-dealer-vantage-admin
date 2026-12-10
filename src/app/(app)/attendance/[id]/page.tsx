import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { ActionButton } from "@/components/ActionButton";
import { RejectForm } from "@/components/attendance/RejectForm";
import { DataTable } from "@/components/DataTable";
import { ButtonLink, Card, Details, Notice, PageHeader } from "@/components/ui";
import { attendanceState, formatMinutes, istTime, sourceLabel, verificationLabel } from "@/lib/attendance";
import { formatDate, todayIST } from "@/lib/dates";
import { canAccess } from "@/lib/permissions";
import type { GpsEvidence } from "@/lib/types";
import { requireModule } from "@/server/auth/dal";
import { readSP } from "@/server/common";
import { approveAttendanceAction, rejectAttendanceAction } from "@/server/modules/attendance.actions";
import { userCanSee } from "@/server/scope";
import { getStore } from "@/server/store";

export const metadata: Metadata = { title: "Attendance record" };

const ACTIONS: Record<string, string> = {
  punch_in: "Punch in (app)",
  punch_out: "Punch out (app)",
  manual_create: "Manual entry",
  correction_request: "Correction requested",
  approve: "Approved",
  reject: "Rejected",
};

function changes(before: Record<string, unknown> | null, after: Record<string, unknown> | null): string {
  if (!after) return "";
  if (!before)
    return Object.entries(after)
      .filter(([k, v]) => v && k !== "pendingChange" && k !== "reason")
      .map(([k, v]) => `${k}: ${String(v)}`)
      .join(" · ");
  const out: string[] = [];
  for (const k of Object.keys(after)) {
    if (k === "reason") continue;
    const a = JSON.stringify(before[k] ?? "");
    const b = JSON.stringify(after[k] ?? "");
    if (a === b) continue;
    if (k === "pendingChange") {
      const c = after[k] as { status?: string; punchIn?: string; punchOut?: string } | null;
      out.push(c ? `correction asked: ${c.status}${c.punchIn ? ` ${c.punchIn}` : ""}${c.punchOut ? `–${c.punchOut}` : ""}` : "correction closed");
      continue;
    }
    out.push(`${k}: ${String(before[k] || "—")} → ${String(after[k] || "—")}`);
  }
  return out.join(" · ");
}

function gpsItems(label: string, g: GpsEvidence | null) {
  if (!g) return [{ label, value: "—" }];
  return [
    { label, value: g.result },
    { label: `${label} – distance`, value: g.distanceM !== null ? `${g.distanceM} m` : "—" },
    { label: `${label} – accuracy`, value: g.accuracyM !== null ? `${g.accuracyM} m` : "—" },
    { label: `${label} – location`, value: g.lat !== null && g.lng !== null ? `${g.lat.toFixed(6)}, ${g.lng.toFixed(6)}` : "—" },
  ];
}

export default async function AttendanceRecordPage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const user = await requireModule("attendance");
  const { id } = await params;
  const sp = await readSP(searchParams);
  const store = getStore();
  const rec = await store.get("attendance", id);
  if (!rec || !userCanSee(user, rec)) notFound();
  const history = (await store.list("attendanceAudit", { branchId: rec.branchId, attendanceId: rec.id })).sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  const today = todayIST();
  const manage = canAccess(user, "attendanceManage");
  const waiting = rec.approval === "Pending";
  const c = rec.pendingChange;
  return (
    <>
      <PageHeader
        title={`${rec.employeeName} (${rec.employeeCode}) – ${formatDate(rec.date)}`}
        description={`${sourceLabel(rec)} · ${attendanceState(rec, { today, date: rec.date })}`}
        back={{ href: `/attendance/register?view=employee&employee=${rec.employeeId}&month=${rec.month}`, label: "Employee month" }}
        actions={
          manage && !c ? (
            <ButtonLink href={`/attendance/new?employee=${rec.employeeId}&date=${rec.date}`} icon="edit">
              Correct attendance
            </ButtonLink>
          ) : undefined
        }
      />
      {sp.saved && <Notice kind="success">{sp.saved}</Notice>}
      {c && (
        <Card title="Correction waiting for approval" description={`Asked by ${c.requestedBy} on ${formatDate(c.requestedAt.slice(0, 10))}.`}>
          <Details
            items={[
              { label: "New status", value: c.status },
              { label: "Punch in", value: c.punchIn || "—" },
              { label: "Punch out", value: c.punchOut || "—" },
              { label: "Reason", value: c.reason },
            ]}
          />
          {manage && (
            <div style={{ display: "grid", gap: 14, marginTop: 14 }}>
              <div>
                <ActionButton action={approveAttendanceAction.bind(null, rec.id)} label="Approve correction" icon="check" variant="success" />
              </div>
              <RejectForm action={rejectAttendanceAction.bind(null, rec.id)} label="Reject correction" />
            </div>
          )}
        </Card>
      )}
      {!c && rec.approval === "Pending" && (
        <Card
          title="Waiting for approval"
          description={rec.source === "MANUAL" ? "Manual entry: it counts in payroll once approved." : `App punch outside the branch rules: ${rec.reviewNote || "location not verified"}.`}
        >
          {manage ? (
            <div style={{ display: "grid", gap: 14 }}>
              <div>
                <ActionButton action={approveAttendanceAction.bind(null, rec.id)} label="Approve" icon="check" variant="success" />
              </div>
              <RejectForm action={rejectAttendanceAction.bind(null, rec.id)} />
            </div>
          ) : (
            <p className="muted">Waiting for a manager with attendance approval rights.</p>
          )}
        </Card>
      )}
      <Card title="Attendance">
        <Details
          items={[
            { label: "Employee ID", value: rec.employeeCode },
            { label: "Employee name", value: rec.employeeName },
            { label: "Department", value: rec.department || "—" },
            { label: "Date", value: rec.date, type: "date" },
            { label: "Attendance status", value: attendanceState(rec, { today, date: rec.date }), type: "badge" },
            { label: "Punch in", value: rec.punchInAt ? istTime(rec.punchInAt) : "—" },
            { label: "Punch out", value: rec.punchOutAt ? istTime(rec.punchOutAt) : "—" },
            { label: "Working hours", value: formatMinutes(rec.durationMin) },
            { label: "Source", value: sourceLabel(rec) + (rec.originalSource && rec.originalSource !== rec.source ? " (corrected app punch)" : "") },
            { label: "Verification", value: verificationLabel(rec) },
            { label: "Entered by", value: rec.enteredBy || "—" },
            { label: "Entered at", value: rec.enteredAt || "", type: "timestamp" },
            { label: waiting ? "Approval" : rec.approval === "Rejected" ? "Rejected by" : "Approved by", value: waiting ? "Pending" : rec.approvedBy || "—" },
            { label: rec.approval === "Rejected" ? "Rejected at" : "Approved at", value: rec.approvedAt || "", type: "timestamp" },
            { label: "Reason", value: rec.reason || "—" },
            { label: "Review note", value: rec.reviewNote || "—" },
            ...(rec.rejectReason ? [{ label: "Reject reason", value: rec.rejectReason }] : []),
          ]}
        />
      </Card>
      {(rec.gpsIn || rec.gpsOut || rec.qrIn !== null) && (
        <Card title="Punch verification" description="Location is read only at the moment of each punch.">
          <Details
            items={[
              ...gpsItems("GPS at punch in", rec.gpsIn),
              ...gpsItems("GPS at punch out", rec.gpsOut),
              { label: "Branch QR at punch in", value: rec.qrIn === null ? "Not required" : rec.qrIn ? "Scanned" : "No" },
              { label: "Branch QR at punch out", value: rec.qrOut === null || rec.qrOut === undefined ? (rec.punchOutAt ? "Not required" : "—") : rec.qrOut ? "Scanned" : "No" },
            ]}
          />
        </Card>
      )}
      <Card title="History" description="Every punch, entry, correction, approval and rejection, with the values before and after." flush>
        <DataTable
          columns={[
            { key: "at", label: "When", type: "timestamp" },
            { key: "action", label: "Action", type: "badge" },
            { key: "actor", label: "By" },
            { key: "change", label: "Change", wrap: true },
            { key: "reason", label: "Reason", wrap: true },
          ]}
          rows={history.map((h) => ({ id: h.id, at: h.createdAt, action: ACTIONS[h.action] ?? h.action, actor: h.actor, change: changes(h.before, h.after), reason: h.reason }))}
          emptyText="No history."
        />
      </Card>
    </>
  );
}
