import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { EntityForm } from "@/components/EntityForm";
import { Card, Notice, PageHeader } from "@/components/ui";
import type { FormSection } from "@/lib/forms";
import { canSetAlertReminders } from "@/lib/vehicleAlerts";
import { requireModule } from "@/server/auth/dal";
import { readSP } from "@/server/common";
import { reminderConfig } from "@/server/modules/vehicleAlerts";
import { saveAlertRemindersAction } from "@/server/modules/vehicleAlerts.actions";
import { getStore } from "@/server/store";
import { AlertTabs } from "../tabs";

export const metadata: Metadata = { title: "Alert reminder settings" };

const yesNo = (v: boolean) => (v ? "Yes" : "No");

function sections(employees: { value: string; label: string }[]): FormSection[] {
  return [
    {
      title: "Alerts with a target date",
      fields: [
        { name: "enabled", label: "Reminders", type: "select", options: ["Yes", "No"], required: true, hint: "No: no reminders and no escalation for this dealer." },
        { name: "daysBefore", label: "Remind the assigned employee (days before)", maxLength: 60, hint: "Whole days separated by commas, e.g. 3, 1, 0. 0 = on the target date." },
        { name: "escalateAfterDays", label: "Escalate after (days overdue)", type: "number", min: 1, max: 365, required: true },
        { name: "repeatEveryDays", label: "Repeat every (days)", type: "number", min: 0, max: 365, required: true, hint: "While the alert is overdue. 0 = only once." },
        { name: "escalateBranchAdmin", label: "Escalate to the Branch Admin login", type: "select", options: ["Yes", "No"], required: true },
        { name: "escalateDealerAdmin", label: "Escalate to the Dealer Admin login", type: "select", options: ["Yes", "No"], required: true },
        ...[1, 2, 3].map((n) => ({ name: `escalateEmployee${n}`, label: `Also escalate to employee ${n} (optional)`, type: "select" as const, options: employees })),
      ],
    },
  ];
}

export default async function AlertSettingsPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const user = await requireModule("vehicleAlerts");
  if (!canSetAlertReminders(user)) redirect("/forbidden");
  const sp = await readSP(searchParams);
  const store = getStore();
  const isSuper = user.role === "SUPER_ADMIN";
  const dealers = isSuper ? (await store.list("dealers")).filter((d) => d.active).sort((a, b) => a.name.localeCompare(b.name)) : [];
  const dealerId = isSuper ? (dealers.find((d) => d.id === sp.dealer)?.id ?? "") : (user.dealerId ?? "");
  const [cfg, employees] = dealerId ? await Promise.all([reminderConfig(dealerId), store.list("employees", { dealerId })]) : [null, []];
  return (
    <>
      <PageHeader title="Reminder settings" description="When reminders are sent for alerts with a target date, and who is told when one is overdue." back={{ href: "/vehicle-alerts", label: "Customer Vehicle Alerts" }} />
      <AlertTabs user={user} active="settings" />
      <div className="stack">
        {isSuper && (
          <Card>
            <form action="/vehicle-alerts/settings" style={{ display: "flex", gap: 10, flexWrap: "wrap", alignItems: "flex-end" }}>
              <div className="field" style={{ flex: "1 1 260px" }}>
                <label htmlFor="dealer">Dealer</label>
                <select key={dealerId} id="dealer" name="dealer" className="select" defaultValue={dealerId} required>
                  <option value="">Select…</option>
                  {dealers.map((d) => (
                    <option key={d.id} value={d.id}>
                      {d.name} ({d.code})
                    </option>
                  ))}
                </select>
              </div>
              <button type="submit" className="btn btn-primary">
                Show
              </button>
            </form>
          </Card>
        )}
        {cfg && (
          <Card title="Schedule and recipients">
            <Notice kind="info">Reminders are shown inside the DMS and the employee app, not by SMS, WhatsApp or email. The day&apos;s reminders are prepared when anyone of the dealer first opens the DMS or the employee app that day.</Notice>
            <div style={{ height: 14 }} />
            <EntityForm
              key={dealerId}
              sections={sections(
                employees
                  .filter((e) => e.active)
                  .sort((a, b) => a.name.localeCompare(b.name))
                  .map((e) => ({ value: e.id, label: `${e.name} (${e.employeeCode}, ${e.designation})` })),
              )}
              defaults={{
                enabled: yesNo(cfg.enabled),
                daysBefore: cfg.daysBefore.join(", "),
                escalateAfterDays: String(cfg.escalateAfterDays),
                repeatEveryDays: String(cfg.repeatEveryDays),
                escalateBranchAdmin: yesNo(cfg.escalateBranchAdmin),
                escalateDealerAdmin: yesNo(cfg.escalateDealerAdmin),
                ...Object.fromEntries([1, 2, 3].map((n) => [`escalateEmployee${n}`, cfg.escalateEmployeeIds[n - 1] ?? ""])),
              }}
              action={saveAlertRemindersAction.bind(null, dealerId)}
              submitLabel="Save settings"
            />
          </Card>
        )}
      </div>
    </>
  );
}
