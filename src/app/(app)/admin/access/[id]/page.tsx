import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { DataTable } from "@/components/DataTable";
import { ModuleAccessForm } from "@/components/ModuleAccessForm";
import { ButtonLink, Card, PageHeader } from "@/components/ui";
import { ALL_FEATURES } from "@/lib/permissions";
import { requireModule } from "@/server/auth/dal";
import { branchAccessColumns, branchAccessRows } from "@/server/modules/admin";
import { saveModuleAccessAction } from "@/server/modules/admin.actions";
import { getStore } from "@/server/store";

export const metadata: Metadata = { title: "Module Access" };

export default async function DealerAccessPage({ params }: { params: Promise<{ id: string }> }) {
  await requireModule("adminSetup");
  const store = getStore();
  const dealer = await store.get("dealers", (await params).id);
  if (!dealer) notFound();
  const branches = (await store.list("branches", { dealerId: dealer.id })).sort((a, b) => a.name.localeCompare(b.name));
  const keys = ALL_FEATURES.map((x) => x.feature.key);
  const notes: Record<string, string> = {};
  for (const k of keys) {
    const names = branches.filter((b) => b.modulesOff?.includes(k)).map((b) => b.name);
    if (names.length) notes[k] = `Off at ${names.join(", ")}`;
  }
  return (
    <>
      <PageHeader
        title={dealer.name}
        description="First set what the whole dealer can use. Then open a branch to switch off more for that branch only. Nothing is deleted: switch a module on again and its records are back."
        back={{ href: "/admin/access", label: "Module Access" }}
        actions={
          <ButtonLink href={`/admin/dealers/${dealer.id}`} icon="building">
            Dealer account
          </ButtonLink>
        }
      />
      <Card title="Branches" description="Open a branch to manage its own access." flush>
        <DataTable columns={branchAccessColumns} rows={branchAccessRows(dealer, branches)} emptyText="This dealer has no branches yet." />
      </Card>
      <h2 className="access-title">Whole dealer</h2>
      <p className="access-lead">Applies to the dealer login and to every branch. What is off here is off at all branches. Sales, Service and Admin logins still see only the modules of their department.</p>
      <ModuleAccessForm action={saveModuleAccessAction.bind(null, dealer.id, null)} saved={keys.filter((k) => dealer.modulesOff?.includes(k))} notes={notes} />
    </>
  );
}
