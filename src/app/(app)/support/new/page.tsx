import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { EntityForm } from "@/components/EntityForm";
import { Card, PageHeader } from "@/components/ui";
import { canRaiseTicket } from "@/lib/permissions";
import { requireModule } from "@/server/auth/dal";
import { formScope } from "@/server/common";
import { ticketSections } from "@/server/modules/support";
import { createTicketAction } from "@/server/modules/support.actions";

export const metadata: Metadata = { title: "Raise ticket" };

export default async function NewTicketPage() {
  const user = await requireModule("support");
  if (!canRaiseTicket(user)) redirect("/support");
  const scope = await formScope(user);
  return (
    <>
      <PageHeader title="Raise support ticket" back={{ href: "/support", label: "Support" }} description="Super Admin is notified in the Support list. After you raise the ticket you can choose, drag or paste screenshots on its Attachments tab." />
      <Card>
        <EntityForm sections={ticketSections} scope={scope} defaults={{ priority: "Medium" }} action={createTicketAction} submitLabel="Raise ticket" cancelHref="/support" />
      </Card>
    </>
  );
}
