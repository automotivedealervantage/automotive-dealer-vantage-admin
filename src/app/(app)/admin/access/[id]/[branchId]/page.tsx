import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { ModuleAccessForm } from "@/components/ModuleAccessForm";
import { ButtonLink, PageHeader } from "@/components/ui";
import { ALL_FEATURES } from "@/lib/permissions";
import { requireModule } from "@/server/auth/dal";
import { saveModuleAccessAction } from "@/server/modules/admin.actions";
import { getStore } from "@/server/store";

export const metadata: Metadata = { title: "Module Access" };

export default async function BranchAccessPage({ params }: { params: Promise<{ id: string; branchId: string }> }) {
  await requireModule("adminSetup");
  const { id, branchId } = await params;
  const [dealer, branch] = await Promise.all([getStore().get("dealers", id), getStore().get("branches", branchId)]);
  if (!dealer || !branch || branch.dealerId !== dealer.id) notFound();
  return (
    <>
      <PageHeader
        title={branch.name}
        description={`A branch of ${dealer.name}. Applies to this branch's logins, its Employee Managers and its employees' app. The dealer's own login loses a module only when it is off at every active branch.`}
        back={{ href: `/admin/access/${dealer.id}`, label: dealer.name }}
        actions={
          <ButtonLink href={`/admin/branches/${branch.id}`} icon="building">
            Branch account
          </ButtonLink>
        }
      />
      <ModuleAccessForm
        action={saveModuleAccessAction.bind(null, dealer.id, branch.id)}
        saved={ALL_FEATURES.map((x) => x.feature.key).filter((k) => branch.modulesOff?.includes(k))}
        dealerOff={dealer.modulesOff}
      />
    </>
  );
}
