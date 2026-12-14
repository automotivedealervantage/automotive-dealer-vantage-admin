import type { Metadata } from "next";
import Link from "@/components/AppLink";
import { EntityForm } from "@/components/EntityForm";
import { Card, Notice, PageHeader } from "@/components/ui";
import { nowISTLocal, todayIST } from "@/lib/dates";
import type { FormValues } from "@/lib/forms";
import { canAccess } from "@/lib/permissions";
import { requireModule } from "@/server/auth/dal";
import { customerTypeOptions, formScope, readSP } from "@/server/common";
import { DEFAULT_TAT_LIMIT_HOURS, TAT_AUTOFILL, tatSections } from "@/server/modules/tat";
import { createTatAction } from "@/server/modules/tat.actions";
import { ensureVisible } from "@/server/scope";
import { getStore } from "@/server/store";

export const metadata: Metadata = { title: "New TAT entry" };

export default async function NewTatPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const user = await requireModule("tat");
  const sp = await readSP(searchParams);
  const [scope, customerTypes] = await Promise.all([formScope(user), customerTypeOptions(user)]);
  const now = nowISTLocal();
  let defaults: FormValues = { vehicleInDatetime: now, startDatetime: now, tatLimitHours: String(DEFAULT_TAT_LIMIT_HOURS), status: "Pending" };
  let hidden: Record<string, string> | undefined;
  let from: { id: string; no: string; tatId?: string } | null = null;

  // "Send to TAT" from a job card: its vehicle and customer details come along
  if (sp.jobCard && canAccess(user, "jobCards")) {
    const store = getStore();
    const j = ensureVisible(user, await store.get("jobCards", sp.jobCard));
    const existing = await store.list("tat", { dealerId: j.dealerId, branchId: j.branchId, jobCardId: j.id });
    from = { id: j.id, no: j.jobCardNo, tatId: existing[0]?.id };
    hidden = { jobCardId: j.id };
    defaults = {
      ...defaults,
      dealerId: j.dealerId,
      branchId: j.branchId,
      jobCardNo: j.jobCardNo,
      registrationNo: j.registrationNo,
      frameNo: j.frameNo,
      customerName: j.customerName,
      customerNumber: j.customerMobile,
      customerType: j.customerType ?? "",
      vehicleInDatetime: j.jobCardDate === todayIST() ? now : `${j.jobCardDate}T10:00`,
    };
  }

  return (
    <>
      <PageHeader title="New TAT entry" back={{ href: "/tat", label: "TAT Management" }} description="All times are India Standard Time." />
      {from && (
        <Notice kind={from.tatId ? "warn" : "info"}>
          {from.tatId ? (
            <>
              Job card {from.no} is already in TAT Management: <Link href={`/tat/${from.tatId}`}>open its TAT entry</Link>.
            </>
          ) : (
            <>
              Sent from job card <Link href={`/job-cards/${from.id}`}>{from.no}</Link>. Check the times and start the TAT.
            </>
          )}
        </Notice>
      )}
      <Card>
        <EntityForm
          sections={tatSections}
          scope={scope}
          dynamicOptions={{ customerType: customerTypes }}
          defaults={defaults}
          hidden={hidden}
          action={createTatAction}
          submitLabel="Start TAT"
          autofill={TAT_AUTOFILL}
          cancelHref={from ? `/job-cards/${from.id}` : "/tat"}
        />
      </Card>
    </>
  );
}
