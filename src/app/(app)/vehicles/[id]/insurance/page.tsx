import type { Metadata } from "next";
import { EntityForm } from "@/components/EntityForm";
import { Card, Details, Notice, PageHeader } from "@/components/ui";
import { todayIST } from "@/lib/dates";
import { insuranceStatus } from "@/lib/rules";
import { requireModule } from "@/server/auth/dal";
import { insuranceSections } from "@/server/modules/vehicles";
import { renewInsuranceAction } from "@/server/modules/vehicles.actions";
import { ensureVisible } from "@/server/scope";
import { getStore } from "@/server/store";

export const metadata: Metadata = { title: "Renew insurance" };

export default async function InsurancePage({ params }: { params: Promise<{ id: string }> }) {
  const user = await requireModule("vehicleInsurance");
  const { id } = await params;
  const v = ensureVisible(user, await getStore().get("vehicles", id));
  return (
    <>
      <PageHeader title="Renew insurance" back={{ href: `/vehicles/${v.id}`, label: v.chassisNo }} />
      <div className="stack">
        <Card title="Current policy">
          <Details
            items={[
              { label: "Customer", value: v.customerName },
              { label: "Mobile", value: v.mobileNo },
              { label: "Company", value: v.insuranceCompany },
              { label: "Expiry date", value: v.insuranceExpiryDate, type: "date" },
              { label: "Status", value: insuranceStatus(v, todayIST()), type: "badge" },
              { label: "Previous renewals", value: String(v.insuranceHistory.length) },
            ]}
          />
        </Card>
        {v.status !== "SOLD" ? (
          <Notice kind="warn">Insurance is tracked only for retail sold vehicles.</Notice>
        ) : (
          <Card title="New policy">
            <EntityForm sections={insuranceSections} defaults={{ insuranceCompany: v.insuranceCompany }} action={renewInsuranceAction.bind(null, v.id)} submitLabel="Save renewal" cancelHref={`/vehicles/${v.id}`} />
          </Card>
        )}
      </div>
    </>
  );
}
