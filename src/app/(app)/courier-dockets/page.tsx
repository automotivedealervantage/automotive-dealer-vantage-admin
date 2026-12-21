import type { Metadata } from "next";
import { ListLayout } from "@/components/ListLayout";
import { ButtonLink, Tabs } from "@/components/ui";
import { canAccess } from "@/lib/permissions";
import { requireModule } from "@/server/auth/dal";
import { formScope, readSP } from "@/server/common";
import { deliveredColumns, docketEmailColumns, docketListView, DOCKET_SOURCES, listDockets, onTheWayColumns } from "@/server/modules/courierDockets";

export const metadata: Metadata = { title: "Courier Docket Tracking" };

export default async function CourierDocketsPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const user = await requireModule("courierDockets");
  const sp = await readSP(searchParams);
  const view = docketListView(sp);
  const [{ rows, stats, courierNames }, scope] = await Promise.all([listDockets(user, sp), formScope(user)]);
  return (
    <ListLayout
      title="Courier Docket Tracking"
      description="Every courier docket of Warranty, FSC and Other claims. A docket is On The Way until its delivery date is saved."
      path="/courier-dockets"
      sp={sp}
      exportKey={`dockets-${view}`}
      extraActions={
        <ButtonLink href={`/courier-dockets/couriers${user.role === "SUPER_ADMIN" && sp.dealer ? `?dealer=${sp.dealer}` : ""}`} icon="gear">
          Courier companies
        </ButtonLink>
      }
      stats={stats}
      before={
        <Tabs
          active={view}
          items={[
            { key: "way", href: "/courier-dockets", label: "On The Way" },
            { key: "delivered", href: "/courier-dockets?view=delivered", label: "Delivered History" },
            { key: "emails", href: "/courier-dockets?view=emails", label: "Email follow-up report" },
          ]}
        />
      }
      hiddenFilters={view === "way" ? undefined : { view }}
      scopeMode={scope.mode}
      scope={scope.options}
      search="Claim no., docket no., courier, destination"
      date={view === "emails" ? "Email date" : view === "delivered" ? "Date" : "Dispatch date"}
      selects={[
        {
          name: "source",
          label: "Source module",
          options: Object.entries(DOCKET_SOURCES)
            .filter(([, s]) => canAccess(user, s.module))
            .map(([value, s]) => ({ value, label: s.label })),
        },
        { name: "courier", label: "Courier company", options: courierNames },
        ...(view === "delivered" ? [{ name: "dateBy", label: "Dates are", options: [{ value: "delivery", label: "Delivery date" }], allLabel: "Dispatch date" }] : []),
      ]}
      columns={view === "emails" ? docketEmailColumns : view === "delivered" ? deliveredColumns : onTheWayColumns}
      rows={rows}
      emptyText={view === "emails" ? "No follow-up email was sent for these dockets." : view === "delivered" ? "No delivered dockets for these filters." : "Dockets appear here when courier details are saved in a claim."}
    />
  );
}
