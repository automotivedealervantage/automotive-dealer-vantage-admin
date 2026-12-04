import type { Metadata } from "next";
import { EntityForm } from "@/components/EntityForm";
import { Card, PageHeader } from "@/components/ui";
import { requireModule } from "@/server/auth/dal";
import { dealerSections } from "@/server/modules/admin";
import { createDealerAction } from "@/server/modules/admin.actions";

export const metadata: Metadata = { title: "Add dealer" };

export default async function NewDealerPage() {
  await requireModule("adminSetup");
  return (
    <>
      <PageHeader title="Add dealer" back={{ href: "/admin/dealers", label: "Dealers" }} description="The Dealer ID is used to log in. Each department gets its own password." />
      <Card>
        <EntityForm sections={dealerSections(false)} action={createDealerAction} submitLabel="Create dealer" cancelHref="/admin/dealers" />
      </Card>
    </>
  );
}
