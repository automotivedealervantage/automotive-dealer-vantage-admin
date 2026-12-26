import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { ModuleAccessForm } from "@/components/ModuleAccessForm";
import { ButtonLink, PageHeader } from "@/components/ui";
import { ALL_FEATURES } from "@/lib/permissions";
import { requireModule } from "@/server/auth/dal";
import { saveModuleAccessAction } from "@/server/modules/admin.actions";
import { getStore } from "@/server/store";

export const metadata: Metadata = { title: "Module Access" };

export default async function DealerAccessPage({ params }: { params: Promise<{ id: string }> }) {
  await requireModule("adminSetup");
  const dealer = await getStore().get("dealers", (await params).id);
  if (!dealer) notFound();
  const saved = ALL_FEATURES.map((x) => x.feature.key).filter((k) => dealer.modulesOff?.includes(k));
  return (
    <>
      <PageHeader
        title={dealer.name}
        description="Applies to every login of this dealer and its branches, from the next page they open. Sales, Service and Admin logins still see only the modules of their department. Nothing is deleted: switch a module on again and its records are back."
        back={{ href: "/admin/access", label: "Module Access" }}
        actions={
          <ButtonLink href={`/admin/dealers/${dealer.id}`} icon="building">
            Dealer account
          </ButtonLink>
        }
      />
      <ModuleAccessForm action={saveModuleAccessAction.bind(null, dealer.id)} saved={saved} />
    </>
  );
}
