import type { Metadata } from "next";
import Link from "@/components/AppLink";
import { EntityForm } from "@/components/EntityForm";
import { Card, Details, Notice, PageHeader } from "@/components/ui";
import { FORM21_SPEC_FIELDS } from "@/lib/types";
import { isCng } from "@/lib/vehicleBilling";
import { requireModule } from "@/server/auth/dal";
import { billingMasters, form21Sections, modelFor } from "@/server/modules/vehicleBilling";
import { saveForm21Action } from "@/server/modules/vehicleBilling.actions";
import { ensureVisible } from "@/server/scope";
import { getStore } from "@/server/store";

export const metadata: Metadata = { title: "Form 21" };

/** Form 21 (Sale Certificate) from the RTO step: only what differs per vehicle is asked. */
export default async function Form21Page({ params }: { params: Promise<{ id: string }> }) {
  const user = await requireModule("vehicleBilling");
  const { id } = await params;
  const s = ensureVisible(user, await getStore().get("vehicleSales", id));
  const model = modelFor(await billingMasters(s.dealerId, "Model"), s.modelDescription);
  const cng = isCng(`${model?.fuel} ${s.modelDescription}`);
  const missing = FORM21_SPEC_FIELDS.filter(([k]) => !["otherAxle", "tandemAxle", "cylinders", "tyres", "form21Body"].includes(k) && (k !== "cylCapacity" || cng) && !model?.[k]).map(([, l]) => l);
  const f = s.form21;
  return (
    <>
      <PageHeader title={`Form 21 · ${s.chassisNo}`} description="Sale certificate made from the RTO step (Rule 47 (a) and (d))." back={{ href: `/vehicle-billing/${s.id}`, label: s.invoiceNo }} />
      <div className="stack">
        {s.status === "Cancelled" ? (
          <Notice kind="warn">This billing is cancelled.</Notice>
        ) : (
          <>
            {missing.length > 0 && (
              <Notice kind="warn">
                Missing in the model master ({s.modelDescription}): <b>{missing.join(", ")}</b>. They print blank until filled in{" "}
                <Link href={model ? `/vehicle-billing/masters/edit?dealer=${s.dealerId}&kind=Model&id=${model.id}` : "/vehicle-billing/masters?tab=Model"}>Billing Masters → Model & price</Link>.
              </Notice>
            )}
            <Card title="From the billing and Vehicle Master">
              <Details
                items={[
                  { label: "Name of buyer", value: s.customerName },
                  { label: "Permanent address", value: [s.address, s.pinCode].filter(Boolean).join(" - ") },
                  { label: "Mobile", value: s.mobile },
                  { label: "Hypothecation with", value: s.financierName },
                  { label: "Model", value: s.modelDescription },
                  { label: "Chassis no.", value: s.chassisNo },
                  { label: "Engine / motor no.", value: s.engineNo },
                  { label: "Colour", value: s.colour },
                  ...FORM21_SPEC_FIELDS.filter(([k]) => !["otherAxle", "tandemAxle", "form21Body"].includes(k) && (k !== "cylCapacity" || cng)).map(([k, l]) => ({ label: l, value: model?.[k] ?? "" })),
                ]}
              />
            </Card>
            <Card title={f ? "Correct Form 21" : "Create Form 21"}>
              <EntityForm
                sections={form21Sections(model, f?.specs.form21Body)}
                defaults={{
                  deliveryDate: f?.deliveryDate ?? s.invoiceDate,
                  mfgMonthYear: f?.mfgMonthYear ?? "",
                  relationName: s.relationName,
                  tempSame: f ? f.tempSame : "Yes",
                  tempAddress: f?.tempAddress ?? "",
                  form21Body: (f?.specs ?? model)?.form21Body ?? "",
                  otherAxle: (f?.specs ?? model)?.otherAxle ?? "",
                  tandemAxle: (f?.specs ?? model)?.tandemAxle ?? "",
                  cngKitNo: f?.cngKitNo ?? "",
                  cngCylinderNo: f?.cngCylinderNo ?? "",
                }}
                action={saveForm21Action.bind(null, s.id)}
                submitLabel={f ? "Save correction" : "Save Form 21"}
                cancelHref={`/vehicle-billing/${s.id}`}
              />
            </Card>
          </>
        )}
      </div>
    </>
  );
}
