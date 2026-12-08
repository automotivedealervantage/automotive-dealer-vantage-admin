import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { Card, Notice, PageHeader } from "@/components/ui";
import { SettingsForm } from "@/components/wpr/SettingsForm";
import { formatTimestamp } from "@/lib/dates";
import { JOB_CARD_STATUSES } from "@/lib/wpr";
import { requireUser } from "@/server/auth/dal";
import { wprSettings } from "@/server/wpr/settings";
import { saveWprSettingsAction } from "@/server/wpr/settings.actions";

export const metadata: Metadata = { title: "Workshop report settings" };

export default async function WprSettingsPage() {
  const user = await requireUser();
  if (user.role !== "SUPER_ADMIN") redirect("/forbidden");
  const s = await wprSettings();
  return (
    <>
      <PageHeader title="Workshop report settings" back={{ href: "/workshop-report", label: "Performance Report" }} description="Rules that need the owner's decision (specification section 14)." />
      <div className="stack">
        {s.isDefault ? (
          <Notice kind="warn">The default rule is in use (every status except Cancelled). Save the rule the owner confirms.</Notice>
        ) : (
          <Notice kind="info">
            Last changed {formatTimestamp(s.updatedAt)} by {s.updatedBy}.
          </Notice>
        )}
        <Card title="Vehicle inflow status rule" description="Only job cards with a ticked status are counted. Job cards are never deleted by this rule; it changes only what the report counts.">
          <SettingsForm action={saveWprSettingsAction} statuses={JOB_CARD_STATUSES} counted={s.countedStatuses} />
        </Card>
      </div>
    </>
  );
}
