import type { Metadata } from "next";
import { EntityForm } from "@/components/EntityForm";
import { Card, PageHeader } from "@/components/ui";
import { DELIVERY_CONFIRM } from "@/lib/courier";
import { todayIST } from "@/lib/dates";
import { requireModule } from "@/server/auth/dal";
import { formScope } from "@/server/common";
import { courierOptions } from "@/server/modules/courierDockets";
import { allowedDepartments, otherClaimSections } from "@/server/modules/otherClaims";
import { createOtherClaimAction } from "@/server/modules/otherClaims.actions";

export const metadata: Metadata = { title: "New other claim" };

export default async function NewOtherClaimPage() {
  const user = await requireModule("otherClaims");
  const [scope, courierNames] = await Promise.all([formScope(user), courierOptions(user)]);
  const depts = allowedDepartments(user);
  return (
    <>
      <PageHeader title="New other claim" back={{ href: "/other-claims", label: "Other Claim" }} />
      <Card>
        <EntityForm
          sections={otherClaimSections(user)}
          scope={scope}
          calc="otherClaim"
          defaults={{ claimDate: todayIST(), claimDepartment: depts.length === 1 ? depts[0] : "", activityClaim: "No", claimSent: "No" }}
          action={createOtherClaimAction}
          dynamicOptions={{ courierName: courierNames }}
          confirm={DELIVERY_CONFIRM}
          submitLabel="Create claim"
          cancelHref="/other-claims"
        />
      </Card>
    </>
  );
}
