import type { Metadata } from "next";
import { ListLayout } from "@/components/ListLayout";
import { canDelete } from "@/lib/permissions";
import { TAT_STATUSES } from "@/lib/rules";
import { requireModule } from "@/server/auth/dal";
import { formScope, readSP } from "@/server/common";
import { listTat, tatColumns } from "@/server/modules/tat";
import { deleteTatAction } from "@/server/modules/tat.actions";

export const metadata: Metadata = { title: "TAT Management" };

export default async function TatPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const user = await requireModule("tat");
  const sp = await readSP(searchParams);
  const [{ rows, stats }, scope] = await Promise.all([listTat(user, sp), formScope(user)]);
  return (
    <ListLayout
      title="TAT Management"
      description="Workshop turnaround time per job card. Time runs from work start until resolved; a job is Breached when it passes its TAT limit (default 3 hours)."
      path="/tat"
      sp={sp}
      exportKey="tat"
      newHref="/tat/new"
      newLabel="New TAT entry"
      stats={stats}
      scopeMode={scope.mode}
      scope={scope.options}
      search="Job card, reg. no., frame, customer"
      date="Vehicle in date"
      selects={[
        { name: "status", label: "Status", options: ["Active", ...TAT_STATUSES] },
        { name: "tat", label: "TAT", options: ["Breached", "Within TAT"] },
      ]}
      columns={tatColumns}
      rows={rows}
      deleteAction={canDelete(user) ? deleteTatAction : undefined}
      deleteLabel="TAT records"
    />
  );
}
