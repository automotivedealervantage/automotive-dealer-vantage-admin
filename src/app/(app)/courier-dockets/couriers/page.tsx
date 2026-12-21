import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { DataTable } from "@/components/DataTable";
import { EntityForm } from "@/components/EntityForm";
import { ButtonLink, Card, PageHeader, SavedNotice } from "@/components/ui";
import type { Column } from "@/lib/table";
import { requireModule } from "@/server/auth/dal";
import { readSP } from "@/server/common";
import { couriers, courierSections } from "@/server/modules/courierDockets";
import { saveCourierAction } from "@/server/modules/courierDockets.actions";
import { billingDealerId } from "@/server/modules/vehicleBilling";
import { getStore } from "@/server/store";
import { DealerPicker } from "../../vehicle-billing/masters/DealerPicker";

export const metadata: Metadata = { title: "Courier companies" };

const columns: Column[] = [
  { key: "name", label: "Courier company", link: true },
  { key: "email", label: "Email for follow-up", wrap: true },
  { key: "status", label: "Status", type: "badge" },
];

/** The dealer's courier companies, offered on claims, with the email for delivery follow-ups. */
export default async function CouriersPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const user = await requireModule("courierDockets");
  const sp = await readSP(searchParams);
  const dealerId = billingDealerId(user, sp.dealer);
  const header = <PageHeader title="Courier companies" description="Offered while typing the courier on a claim. The email is filled in when a docket is followed up." back={{ href: "/courier-dockets", label: "Courier Docket Tracking" }} />;
  if (!dealerId) {
    const dealers = (await getStore().list("dealers")).sort((a, b) => a.name.localeCompare(b.name));
    return (
      <>
        {header}
        <DealerPicker dealers={dealers} value="" path="/courier-dockets/couriers" />
      </>
    );
  }
  const list = await couriers(dealerId);
  const editing = sp.id ? list.find((c) => c.id === sp.id) : undefined;
  if (sp.id && !editing) notFound();
  const base = `/courier-dockets/couriers?dealer=${dealerId}`;
  return (
    <>
      {header}
      <SavedNotice sp={sp} />
      <div className="stack">
        <Card title={editing ? `Edit ${editing.name}` : "Add courier company"} actions={editing && <ButtonLink href={base}>Add new instead</ButtonLink>}>
          <EntityForm
            key={editing?.id ?? "new"}
            sections={courierSections}
            defaults={editing ? { name: editing.name, email: editing.email, active: editing.active ? "Active" : "Inactive" } : { active: "Active" }}
            action={saveCourierAction.bind(null, dealerId, editing?.id ?? "")}
            submitLabel={editing ? "Save changes" : "Add courier"}
          />
        </Card>
        <Card title={`Courier companies (${list.length})`} flush>
          <DataTable columns={columns} rows={list.map((c) => ({ id: c.id, href: `${base}&id=${c.id}`, name: c.name, email: c.email, status: c.active ? "Active" : "Inactive" }))} emptyTitle="No courier companies yet" emptyText="Add the couriers claim papers are sent with." />
        </Card>
      </div>
    </>
  );
}
