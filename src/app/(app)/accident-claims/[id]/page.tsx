import type { Metadata } from "next";
import { Attachments } from "@/components/Attachments";
import Link from "@/components/AppLink";
import { EntityForm } from "@/components/EntityForm";
import { SectionTabs } from "@/components/SectionTabs";
import { Badge, Card, Details, PageHeader, SavedNotice } from "@/components/ui";
import { todayIST } from "@/lib/dates";
import { valuesFrom } from "@/lib/forms";
import { canAccess } from "@/lib/permissions";
import { accidentAmounts, accidentDueDays } from "@/lib/rules";
import { requireModule } from "@/server/auth/dal";
import { customerTypeOptions, readSP } from "@/server/common";
import { ACCIDENT_AUTOFILL, accidentSections } from "@/server/modules/accident";
import { updateAccidentAction } from "@/server/modules/accident.actions";
import { ensureVisible, nameMaps } from "@/server/scope";
import { cloudinaryReady } from "@/server/cloudinary";
import { getStore } from "@/server/store";

export const metadata: Metadata = { title: "Accident claim" };

export default async function AccidentPage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const user = await requireModule("accident");
  const { id } = await params;
  const sp = await readSP(searchParams);
  const a = ensureVisible(user, await getStore().get("accidentClaims", id));
  const [names, customerTypes] = await Promise.all([nameMaps(), customerTypeOptions(user)]);
  const amt = accidentAmounts(a);
  const sections = accidentSections("edit");
  return (
    <>
      <PageHeader
        title={`Accident claim ${a.claimNo}`}
        description={
          <>
            <Badge value={a.status} /> · {a.registrationNo} · {a.customerName} · {names.branch.get(a.branchId)} ({names.dealer.get(a.dealerId)})
          </>
        }
        back={{ href: "/accident-claims", label: "Accident Claim" }}
      />
      <SavedNotice sp={sp} text="Accident claim created." />
      <SectionTabs
        tabs={[
          {
            key: "amounts",
            label: "Amounts & status",
            content: (
              <>
                <Card title="Amounts">
                  <Details
                    items={[
                      { label: "Estimate", value: a.estimateAmount, type: "money" },
                      { label: "Final bill", value: a.finalBillAmount, type: "money" },
                      { label: "Insurance pending", value: amt.insurancePending, type: "money" },
                      { label: "Customer pending", value: amt.customerPending, type: "money" },
                      { label: "Insurance extra", value: amt.insuranceExtra, type: "money" },
                      { label: "Customer extra", value: amt.customerExtra, type: "money" },
                      { label: "Days since intimation", value: a.intimationDate ? String(accidentDueDays(a, todayIST())) : "" },
                      { label: "Last updated", value: a.updatedAt, type: "timestamp" },
                    ]}
                  />
                  {a.jobCardId && canAccess(user, "jobCards") && (
                    <p style={{ marginTop: 12 }}>
                      Created from job card <Link href={`/job-cards/${a.jobCardId}`}>{a.jobCardNo}</Link>.
                    </p>
                  )}
                </Card>
              </>
            ),
          },
          {
            key: "files",
            label: "Attachments",
            content: (
              <>
                <Card title="Attachments" description="Photos and documents. Stored privately; links open only for users who can see this record.">
                  <Attachments entity="accidentClaims" recordId={a.id} files={a.attachments ?? []} enabled={cloudinaryReady()} currentUser={user.username} isSuper={user.role === "SUPER_ADMIN"} />
                </Card>
              </>
            ),
          },
          {
            key: "update",
            label: "Update claim",
            content: (
              <>
                <Card title="Update accident claim">
                  <EntityForm
                    sections={sections}
                    calc="accident"
                    autofill={ACCIDENT_AUTOFILL}
                    dynamicOptions={{ customerType: customerTypes }}
                    defaults={{ ...valuesFrom(sections, a), branchId: a.branchId }}
                    action={updateAccidentAction.bind(null, a.id)}
                    submitLabel="Save accident claim"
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
