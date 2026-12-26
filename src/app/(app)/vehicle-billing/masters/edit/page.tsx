import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { EntityForm } from "@/components/EntityForm";
import { Card, PageHeader } from "@/components/ui";
import { formatTimestamp } from "@/lib/dates";
import { valuesFrom } from "@/lib/forms";
import type { BillingMasterKind } from "@/lib/types";
import { BODY_TYPES, EXCEL_MODELS } from "@/lib/vehicleBilling";
import { requireModule } from "@/server/auth/dal";
import { readSP } from "@/server/common";
import { billingDealerId, billingMasters, canEditMasters, form21Models, form21ModelSections, modelSections, nameMasterSections } from "@/server/modules/vehicleBilling";
import { saveBillingMasterAction, saveForm21ModelAction } from "@/server/modules/vehicleBilling.actions";

export const metadata: Metadata = { title: "Billing master" };

const TITLES: Record<BillingMasterKind, string> = { Model: "model", Financier: "financier", Insurance: "insurance company" };

export default async function BillingMasterEditPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const user = await requireModule("vehicleBilling");
  const sp = await readSP(searchParams);
  const bodyTypes = BODY_TYPES.map((b) => ({ value: b, label: b }));
  if (sp.kind === "Form21") {
    if (user.role !== "SUPER_ADMIN") notFound();
    const model = sp.model ? (await form21Models()).find((m) => m.name === sp.model) : undefined;
    if (sp.model && !model) notFound();
    // an Excel model comes back under its own name, so it is not renamed
    const fixed = !!model && (EXCEL_MODELS as readonly string[]).includes(model.name);
    const [{ fields }] = form21ModelSections;
    return (
      <>
        <PageHeader title={`${model ? "Edit" : "Add"} Form 21 details`} description="Used by all dealers. Form 21s already made keep their values." back={{ href: "/vehicle-billing/masters", label: "Billing Masters" }} />
        <Card>
          <EntityForm
            sections={[{ fields: fields.map((f) => (f.name === "name" ? { ...f, readOnly: fixed } : f)) }]}
            defaults={model ? { name: model.name, ...model.specs } : { makerName: "TVS MOTOR COMPANY LIMITED" }}
            dynamicOptions={{ form21Body: bodyTypes }}
            action={saveForm21ModelAction.bind(null, model?.name ?? "")}
            submitLabel="Save for all dealers"
            cancelHref="/vehicle-billing/masters"
          />
        </Card>
      </>
    );
  }
  const kind = sp.kind as BillingMasterKind;
  const dealerId = billingDealerId(user, sp.dealer);
  if (!TITLES[kind] || !dealerId || !canEditMasters(user)) notFound();
  const record = sp.id ? (await billingMasters(dealerId, kind)).find((m) => m.id === sp.id) : undefined;
  if (sp.id && !record) notFound();
  const common = kind === "Model" ? await form21Models() : [];
  const sections = kind === "Model" ? modelSections : nameMasterSections(kind);
  const back = `/vehicle-billing/masters?${user.role === "SUPER_ADMIN" ? `dealer=${dealerId}&` : ""}tab=${kind}`;
  return (
    <>
      <PageHeader title={`${record ? "Edit" : "Add"} ${TITLES[kind]}`} back={{ href: back, label: "Billing Masters" }} />
      <div className="stack">
        <Card>
          <EntityForm
            sections={sections}
            defaults={record ? { ...valuesFrom(sections, record), active: record.active ? "Active" : "Inactive" } : { active: "Active" }}
            action={saveBillingMasterAction.bind(null, dealerId, kind, record?.id ?? "")}
            dynamicOptions={{ form21Body: bodyTypes, name: common.map((m) => ({ value: m.name, label: m.name })) }}
            presets={{ field: "name", values: Object.fromEntries(common.map((m) => [m.name, m.specs])) }}
            submitLabel="Save"
            cancelHref={back}
          />
        </Card>
        {record?.history?.length ? (
          <Card title="Change history" flush>
            <div className="table-wrap">
              <table className="table">
                <thead>
                  <tr>
                    <th>When</th>
                    <th>By</th>
                    <th>Changes</th>
                  </tr>
                </thead>
                <tbody>
                  {[...record.history].reverse().map((h, i) => (
                    <tr key={i}>
                      <td>{formatTimestamp(h.at)}</td>
                      <td>{h.by}</td>
                      <td>{h.changes.join("; ")}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </Card>
        ) : null}
      </div>
    </>
  );
}
