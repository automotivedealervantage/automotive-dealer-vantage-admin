import type { Metadata } from "next";
import { ListLayout } from "@/components/ListLayout";
import { requireModule } from "@/server/auth/dal";
import { formScope, readSP } from "@/server/common";
import { listNotices, noticeColumns } from "@/server/modules/warrantyRejections";

export const metadata: Metadata = { title: "Warranty rejection letters" };

export default async function RejectionLettersPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const user = await requireModule("warrantyRejections");
  const sp = await readSP(searchParams);
  const [rows, scope] = await Promise.all([listNotices(user, sp), formScope(user)]);
  return (
    <ListLayout
      title="Warranty rejection letters"
      description="Every letter issued, exactly as it was issued. Open one to see, print or download it again."
      path="/warranty-rejections/letters"
      sp={sp}
      newHref="/warranty-rejections"
      newLabel="Generate letters"
      scopeMode={scope.mode}
      scope={scope.options}
      search="Letter no., customer, mobile, registration, frame"
      date="Letter date"
      selects={[{ name: "status", label: "Status", options: ["Issued", "Replaced", "Cancelled"] }]}
      columns={noticeColumns}
      rows={rows}
      emptyText="No letters issued yet."
    />
  );
}
