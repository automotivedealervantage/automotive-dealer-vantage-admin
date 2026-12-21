import { DataTable } from "@/components/DataTable";
import { ButtonLink, Card } from "@/components/ui";
import type { Column } from "@/lib/table";
import { docketId, docketsOf, sourceOf, type ClaimRecord } from "@/server/modules/courierDockets";

const columns: Column[] = [
  { key: "lrNo", label: "Docket / LR no.", link: true },
  { key: "courierName", label: "Courier company" },
  { key: "lrDate", label: "Dispatch date", type: "date" },
  { key: "destination", label: "Destination" },
  { key: "status", label: "Status", type: "badge" },
  { key: "days", label: "Days", type: "days" },
  { key: "deliveryDate", label: "Delivery date", type: "date" },
];

/** Courier dockets of one claim (the same records as Courier Docket Tracking). */
export function ClaimDockets({ claim }: { claim: ClaimRecord }) {
  const list = docketsOf(claim);
  return (
    <Card
      title={`Courier dockets (${list.length})`}
      flush
      actions={
        <ButtonLink href={`/courier-dockets/new?claim=${encodeURIComponent(docketId(sourceOf(claim), claim.id, ""))}`} icon="plus">
          Add dispatch
        </ButtonLink>
      }
    >
      <DataTable
        columns={columns}
        rows={list.map((d) => ({ id: d.id, href: `/courier-dockets/${d.id}`, lrNo: d.lrNo || "No number", courierName: d.courierName, lrDate: d.lrDate, destination: d.destination, status: d.status, days: d.days, deliveryDate: d.deliveryDate }))}
        emptyTitle="No courier docket yet"
        emptyText="Enter the courier details in the claim, or add a dispatch here."
      />
    </Card>
  );
}
