import type { Metadata } from "next";
import { BranchQrScreen } from "@/components/attendance/BranchQrScreen";
import { FilterBar } from "@/components/FilterBar";
import { Card, Notice, PageHeader } from "@/components/ui";
import { requireModule } from "@/server/auth/dal";
import { formScope, readSP } from "@/server/common";
import { branchQrAction } from "@/server/modules/attendanceQr.actions";

export const metadata: Metadata = { title: "Branch QR Screen" };

export default async function BranchQrPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const user = await requireModule("attendanceQr");
  const sp = await readSP(searchParams);
  const scope = await formScope(user);
  const branchId = user.role === "BRANCH" ? (user.branchId ?? "") : (sp.branch ?? "");
  return (
    <>
      <PageHeader
        title="Branch QR Screen"
        description="Keep this page open on a screen at the branch when Branch QR is switched on. The code changes every 30 seconds and expires in about two minutes, so a photo of it cannot be used later."
      />
      {scope.mode !== "branch" && <FilterBar action="/attendance/qr" sp={sp} scopeMode={scope.mode} scope={scope.options} />}
      <Card>{branchId ? <BranchQrScreen load={branchQrAction.bind(null, branchId)} /> : <Notice>Select the dealer and branch above, then Apply.</Notice>}</Card>
    </>
  );
}
