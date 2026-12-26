import type { Metadata } from "next";
import { DataTable } from "@/components/DataTable";
import { Card, PageHeader } from "@/components/ui";
import { requireModule } from "@/server/auth/dal";
import { accessColumns, listAccess } from "@/server/modules/admin";

export const metadata: Metadata = { title: "Module Access" };

export default async function ModuleAccessPage() {
  await requireModule("adminSetup");
  return (
    <>
      <PageHeader title="Module Access" description="Which modules and features each dealer and branch can use. Open a dealer to switch them on or off for the whole dealer, or for one of its branches. Everything starts switched on." />
      <Card flush>
        <DataTable columns={accessColumns} rows={await listAccess()} emptyText="Add the first dealer to start." />
      </Card>
    </>
  );
}
