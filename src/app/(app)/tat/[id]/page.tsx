import type { Metadata } from "next";
import { EntityForm } from "@/components/EntityForm";
import { Badge, Card, Details, PageHeader, SavedNotice } from "@/components/ui";
import { nowISTLocal } from "@/lib/dates";
import { valuesFrom } from "@/lib/forms";
import { tatState } from "@/lib/rules";
import { requireModule } from "@/server/auth/dal";
import { customerTypeOptions, readSP } from "@/server/common";
import { tatSections } from "@/server/modules/tat";
import { updateTatAction } from "@/server/modules/tat.actions";
import { ensureVisible, nameMaps } from "@/server/scope";
import { getStore } from "@/server/store";

export const metadata: Metadata = { title: "TAT" };

export default async function TatRecordPage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const user = await requireModule("tat");
  const { id } = await params;
  const sp = await readSP(searchParams);
  const t = ensureVisible(user, await getStore().get("tat", id));
  const [names, customerTypes] = await Promise.all([nameMaps(), customerTypeOptions(user)]);
  const s = tatState(t, nowISTLocal());
  return (
    <>
      <PageHeader
        title={`Job card ${t.jobCardNo}`}
        description={
          <>
            <Badge value={t.status} /> <Badge value={s.breached ? "Breached" : "Within TAT"} /> · {t.registrationNo} · {names.branch.get(t.branchId)} ({names.dealer.get(t.dealerId)})
          </>
        }
        back={{ href: "/tat", label: "TAT Management" }}
      />
      <SavedNotice sp={sp} text="TAT entry created. The clock is running from work start." />
      <div className="stack">
        <Card title="Turnaround">
          <Details
            items={[
              { label: "Work start", value: t.startDatetime, type: "datetime" },
              { label: "TAT limit", value: `${t.tatLimitHours} hours` },
              { label: "Elapsed", value: s.elapsedLabel },
              { label: "TAT", value: s.breached ? "Breached" : "Within TAT", type: "badge" },
              { label: "Resolved", value: t.resolvedDatetime, type: "datetime" },
              { label: "Delivered", value: t.deliveryDatetime, type: "datetime" },
              { label: "Total vehicle time", value: s.totalVehicleTimeLabel },
              { label: "Last updated", value: t.updatedAt, type: "timestamp" },
            ]}
          />
        </Card>
        <Card title="Update TAT">
          <EntityForm
            sections={tatSections}
            dynamicOptions={{ customerType: customerTypes }}
            defaults={{ ...valuesFrom(tatSections, t), branchId: t.branchId }}
            action={updateTatAction.bind(null, t.id)}
            submitLabel="Save TAT"
          />
        </Card>
      </div>
    </>
  );
}
