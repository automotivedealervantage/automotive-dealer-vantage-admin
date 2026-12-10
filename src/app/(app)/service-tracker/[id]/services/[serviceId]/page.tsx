import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { EntityForm } from "@/components/EntityForm";
import { SectionTabs } from "@/components/SectionTabs";
import { Card, Details, PageHeader } from "@/components/ui";
import { todayIST } from "@/lib/dates";
import { valuesFrom } from "@/lib/forms";
import { serviceLabel, serviceStatus } from "@/lib/rules";
import { requireModule } from "@/server/auth/dal";
import { serviceEntrySections } from "@/server/modules/service";
import { updateServiceEntryAction } from "@/server/modules/service.actions";
import { ensureVisible } from "@/server/scope";
import { getStore } from "@/server/store";

export const metadata: Metadata = { title: "Update service" };

export default async function ServiceEntryPage({ params }: { params: Promise<{ id: string; serviceId: string }> }) {
  const user = await requireModule("serviceTracker");
  const { id, serviceId } = await params;
  const store = getStore();
  const sv = ensureVisible(user, await store.get("serviceVehicles", id));
  const entry = ensureVisible(user, await store.get("serviceEntries", serviceId));
  if (entry.vehicleId !== sv.id) notFound();
  return (
    <>
      <PageHeader title={`${serviceLabel(entry.serviceNo)} · ${sv.frameNo}`} back={{ href: `/service-tracker/${sv.id}`, label: sv.customerName }} />
      <SectionTabs
        tabs={[
          {
            key: "schedule",
            label: "Schedule",
            content: (
              <>
                <Card title="Schedule">
                  <Details
                    items={[
                      { label: "Customer", value: sv.customerName },
                      { label: "Mobile", value: sv.mobileNumber },
                      { label: "Sale date", value: sv.saleDate, type: "date" },
                      { label: "Due from", value: entry.dueStartDate, type: "date" },
                      { label: "Due to", value: entry.dueEndDate, type: "date" },
                      { label: "Type", value: entry.serviceType },
                      { label: "Status", value: serviceStatus(entry, todayIST()), type: "badge" },
                    ]}
                  />
                </Card>
              </>
            ),
          },
          {
            key: "update",
            label: "Update service",
            content: (
              <>
                <Card title="Update service">
                  <EntityForm
                    sections={serviceEntrySections}
                    defaults={{ ...valuesFrom(serviceEntrySections, entry), paymentStatus: entry.paymentStatus || (entry.serviceType === "Free" ? "Not Applicable" : "Pending") }}
                    action={updateServiceEntryAction.bind(null, entry.id)}
                    submitLabel="Save service"
                    cancelHref={`/service-tracker/${sv.id}`}
                  />
                </Card>
              </>
            ),
          },
        ]}
      />
    </>
  );
}
