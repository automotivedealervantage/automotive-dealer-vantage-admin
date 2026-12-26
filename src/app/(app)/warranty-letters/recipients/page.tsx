import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { DataTable } from "@/components/DataTable";
import { EntityForm } from "@/components/EntityForm";
import { ButtonLink, Card, PageHeader, SavedNotice } from "@/components/ui";
import type { Column } from "@/lib/table";
import { requireModule } from "@/server/auth/dal";
import { readSP } from "@/server/common";
import { billingDealerId } from "@/server/modules/vehicleBilling";
import { recipientSections, warrantyRecipients } from "@/server/modules/warrantyLetters";
import { saveRecipientAction } from "@/server/modules/warrantyLetters.actions";
import { getStore } from "@/server/store";
import { DealerPicker } from "../../vehicle-billing/masters/DealerPicker";

export const metadata: Metadata = { title: "Warranty letter recipients" };

const columns: Column[] = [
  { key: "name", label: "Recipient", link: true },
  { key: "address", label: "Address" },
  { key: "status", label: "Status", type: "badge" },
];

/** The dealer's short list of vendors / recipients of warranty letters (add or change; no approval). */
export default async function RecipientsPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const user = await requireModule("warrantyLetters");
  const sp = await readSP(searchParams);
  const dealerId = billingDealerId(user, sp.dealer);
  const header = <PageHeader title="Warranty letter recipients" description="Vendors the letters are addressed to. Changes apply to new letters only; old letters keep the details they were made with." back={{ href: "/warranty-letters", label: "Warranty Letters" }} />;
  if (!dealerId) {
    const dealers = (await getStore().list("dealers")).sort((a, b) => a.name.localeCompare(b.name));
    return (
      <>
        {header}
        <DealerPicker dealers={dealers} value="" path="/warranty-letters/recipients" />
      </>
    );
  }
  const list = await warrantyRecipients(dealerId);
  const editing = sp.id ? list.find((r) => r.id === sp.id) : undefined;
  if (sp.id && !editing) notFound();
  const base = `/warranty-letters/recipients?dealer=${dealerId}`;
  return (
    <>
      {header}
      <SavedNotice sp={sp} />
      <div className="stack">
        <Card title={editing ? `Edit ${editing.name}` : "Add recipient"} actions={editing && <ButtonLink href={base}>Add new instead</ButtonLink>}>
          <EntityForm
            key={editing?.id ?? "new"}
            sections={recipientSections}
            defaults={editing ? { name: editing.name, address: editing.address, active: editing.active ? "Active" : "Inactive" } : { active: "Active" }}
            action={saveRecipientAction.bind(null, dealerId, editing?.id ?? "")}
            submitLabel={editing ? "Save changes" : "Add recipient"}
          />
        </Card>
        <Card title={`Recipients (${list.length})`} flush>
          <DataTable
            columns={columns}
            rows={list.map((r) => ({ id: r.id, href: `${base}&id=${r.id}`, name: r.name, address: r.address, status: r.active ? "Active" : "Inactive" }))}
            emptyTitle="No recipients yet"
            emptyText="Add the tyre and battery vendors letters are sent to."
          />
        </Card>
      </div>
    </>
  );
}
