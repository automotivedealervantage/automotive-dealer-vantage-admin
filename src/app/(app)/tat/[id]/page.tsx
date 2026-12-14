import type { Metadata } from "next";
import Link from "@/components/AppLink";
import { EntityForm } from "@/components/EntityForm";
import { SectionTabs } from "@/components/SectionTabs";
import { Badge, Card, Details, PageHeader, SavedNotice } from "@/components/ui";
import { nowISTLocal } from "@/lib/dates";
import { valuesFrom } from "@/lib/forms";
import { canAccess } from "@/lib/permissions";
import { tatState } from "@/lib/rules";
import { requireModule } from "@/server/auth/dal";
import { customerTypeOptions, readSP } from "@/server/common";
import { delayReasonLabel, TAT_AUTOFILL, tatSections } from "@/server/modules/tat";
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
  const jobCardLink = t.jobCardId && canAccess(user, "jobCards") ? `/job-cards/${t.jobCardId}` : "";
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
      <SavedNotice sp={sp} text="TAT entry saved. The clock runs from work start until work stop." />
      <SectionTabs
        tabs={[
          {
            key: "turnaround",
            label: "Turnaround",
            content: (
              <Card title="Turnaround">
                <Details
                  items={[
                    { label: "Vehicle in", value: t.vehicleInDatetime, type: "datetime" },
                    { label: "Work start", value: t.startDatetime, type: "datetime" },
                    { label: "Work stop", value: t.stopDatetime ?? "", type: "datetime" },
                    { label: "TAT limit", value: `${t.tatLimitHours} hours` },
                    { label: "TAT time", value: s.elapsedLabel },
                    { label: "TAT", value: s.breached ? "Breached" : "Within TAT", type: "badge" },
                    { label: "Delay reason", value: delayReasonLabel(t) },
                    { label: "Resolved", value: t.resolvedDatetime, type: "datetime" },
                    { label: "Delivered", value: t.deliveryDatetime, type: "datetime" },
                    { label: "Total vehicle time", value: s.totalVehicleTimeLabel },
                    { label: "Last updated", value: t.updatedAt, type: "timestamp" },
                  ]}
                />
              </Card>
            ),
          },
          {
            key: "vehicle",
            label: "Vehicle & customer",
            content: (
              <Card title="Vehicle & customer">
                <Details
                  items={[
                    { label: "Job card no.", value: jobCardLink ? <Link href={jobCardLink}>{t.jobCardNo}</Link> : t.jobCardNo },
                    { label: "Registration no.", value: t.registrationNo },
                    { label: "Frame no.", value: t.frameNo },
                    { label: "Customer name", value: t.customerName },
                    { label: "Mobile no.", value: t.customerNumber },
                    { label: "Customer type", value: t.customerType },
                  ]}
                />
              </Card>
            ),
          },
          {
            key: "update",
            label: "Update TAT",
            content: (
              <Card>
                <EntityForm
                  sections={tatSections}
                  dynamicOptions={{ customerType: customerTypes }}
                  defaults={{ ...valuesFrom(tatSections, t), branchId: t.branchId }}
                  action={updateTatAction.bind(null, t.id)}
                  submitLabel="Save TAT"
                  autofill={TAT_AUTOFILL}
                />
              </Card>
            ),
          },
        ]}
      />
    </>
  );
}
