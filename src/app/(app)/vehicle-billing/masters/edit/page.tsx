import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { EntityForm } from "@/components/EntityForm";
import { Card, PageHeader } from "@/components/ui";
import { formatTimestamp } from "@/lib/dates";
import { valuesFrom } from "@/lib/forms";
import type { BillingMasterKind } from "@/lib/types";
import { BODY_TYPES } from "@/lib/vehicleBilling";
import { requireModule } from "@/server/auth/dal";
import { readSP } from "@/server/common";
import { billingDealerId, billingMasters, canEditMasters, modelSections, nameMasterSections } from "@/server/modules/vehicleBilling";
import { saveBillingMasterAction } from "@/server/modules/vehicleBilling.actions";

export const metadata: Metadata = { title: "Billing master" };

const TITLES: Record<BillingMasterKind, string> = { Model: "model", Financier: "financier", Insurance: "insurance company" };

export default async function BillingMasterEditPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const user = await requireModule("vehicles");
  const sp = await readSP(searchParams);
  const kind = sp.kind as BillingMasterKind;
  const dealerId = billingDealerId(user, sp.dealer);
  if (!TITLES[kind] || !dealerId || !canEditMasters(user)) notFound();
  const record = sp.id ? (await billingMasters(dealerId, kind)).find((m) => m.id === sp.id) : undefined;
  if (sp.id && !record) notFound();
  const sections = kind === "Model" ? modelSections : nameMasterSections(kind);
  const back = `/vehicle-billing/masters?${user.role === "SUPER_ADMIN" ? `dealer=${dealerId}&` : ""}tab=${kind}`;
  return (
    <>
      <PageHeader title={`${record ? "Edit" : "Add"} ${TITLES[kind]}`} back={{ href: back, label: "Billing Masters" }} />
      <div className="stack">
        <Card>
          <EntityForm
            sections={sections}
            defaults={record ? { ...valuesFrom(sections, record), active: record.active ? "Active" : "Inactive" } : { active: "Active", ...(kind === "Model" ? { makerName: "TVS MOTOR COMPANY LIMITED" } : {}) }}
            action={saveBillingMasterAction.bind(null, dealerId, kind, record?.id ?? "")}
            dynamicOptions={{ form21Body: BODY_TYPES.map((b) => ({ value: b, label: b })) }}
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
