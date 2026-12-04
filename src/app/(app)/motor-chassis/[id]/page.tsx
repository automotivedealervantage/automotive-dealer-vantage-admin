import type { Metadata } from "next";
import { EntityForm } from "@/components/EntityForm";
import { Badge, Card, Details, PageHeader, SavedNotice } from "@/components/ui";
import { todayIST } from "@/lib/dates";
import { valuesFrom } from "@/lib/forms";
import { motorChassisPendingDays } from "@/lib/rules";
import { requireModule } from "@/server/auth/dal";
import { customerTypeOptions, readSP } from "@/server/common";
import { motorChassisSections } from "@/server/modules/finance";
import { updateMotorChassisAction } from "@/server/modules/finance.actions";
import { ensureVisible, nameMaps } from "@/server/scope";
import { getStore } from "@/server/store";

export const metadata: Metadata = { title: "Replacement case" };

export default async function MotorChassisCasePage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const user = await requireModule("motorChassis");
  const { id } = await params;
  const sp = await readSP(searchParams);
  const c = ensureVisible(user, await getStore().get("motorChassis", id));
  const [names, customerTypes] = await Promise.all([nameMaps(), customerTypeOptions(user)]);
  const sections = motorChassisSections(c.replacementType);
  return (
    <>
      <PageHeader
        title={`${c.replacementType} replacement · ${c.frameNo}`}
        description={
          <>
            <Badge value={c.status} /> · {c.customerName} · {names.branch.get(c.branchId)} ({names.dealer.get(c.dealerId)})
          </>
        }
        back={{ href: "/motor-chassis", label: "Motor & Chassis" }}
      />
      <SavedNotice sp={sp} text="Case created." />
      <div className="stack">
        <Card title="Progress">
          <Details
            items={[
              { label: "Complaint date", value: c.complaintDate, type: "date" },
              { label: "Days", value: String(motorChassisPendingDays(c, todayIST())) },
              { label: "Company mail", value: c.companyMailDate, type: "date" },
              { label: "Part received", value: c.partReceivedDate, type: "date" },
              { label: "Replaced on", value: c.replacementCompletedDate, type: "date" },
              { label: "Delivered on", value: c.vehicleDeliveryDate, type: "date" },
              ...(c.replacementType === "Motor" ? [{ label: "Float motor", value: c.temporaryMotor === "Yes" ? `${c.temporaryMotorNo} (from ${c.temporaryMotorSourceVehicleFrame || "—"})` : "No" }] : []),
            ]}
          />
        </Card>
        <Card title="Update case">
          <EntityForm sections={sections} dynamicOptions={{ customerType: customerTypes }} defaults={{ ...valuesFrom(sections, c), branchId: c.branchId }} action={updateMotorChassisAction.bind(null, c.id)} submitLabel="Save case" />
        </Card>
      </div>
    </>
  );
}
