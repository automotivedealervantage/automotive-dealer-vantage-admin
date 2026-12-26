import type { Metadata } from "next";
import { Card, Notice, PageHeader } from "@/components/ui";
import { formatDate } from "@/lib/dates";
import { normalizeFrame } from "@/lib/format";
import { requireModule } from "@/server/auth/dal";
import { audit } from "@/server/audit";
import { readSP } from "@/server/common";
import { serviceLabel } from "@/lib/rules";
import { completedTrackerServices, isOpenJobCard, jobCardsAnywhere, sourceVehicle } from "@/server/modules/vehicleChecks";
import { getStore } from "@/server/store";

export const metadata: Metadata = { title: "Vehicle Service History" };

/**
 * Global Vehicle Service History: every finally Closed job card of a vehicle,
 * at any dealer, by frame number. Read-only and privacy-safe: no customer name,
 * mobile, invoice or claim details, and no link into another dealer's job card.
 */
export default async function ServiceHistoryPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const user = await requireModule("serviceHistory");
  const sp = await readSP(searchParams);
  const frame = normalizeFrame(sp.frame ?? "").slice(0, 30);
  const valid = frame.length >= 5 && /^[A-Z0-9]+$/.test(frame);
  const store = getStore();
  const [cards, dealers, branches, src, tracker] = valid
    ? await Promise.all([jobCardsAnywhere(frame, ""), store.list("dealers"), store.list("branches"), sourceVehicle(frame, user.dealerId ?? ""), completedTrackerServices(frame)])
    : [[], [], [], null, []];
  const dealer = new Map(dealers.map((d) => [d.id, d]));
  const branch = new Map(branches.map((b) => [b.id, b]));
  const mine = cards.filter((j) => normalizeFrame(j.frameNo) === frame);
  const closed = mine.filter((j) => j.status === "Closed").sort((a, b) => (b.closedDate || b.jobCardDate).localeCompare(a.closedDate || a.jobCardDate));
  const open = mine.filter(isOpenJobCard);
  // services completed without a closed job card in the DMS (Bulk Due Service Update, data import, manual update)
  const shown = new Set(closed.map((j) => j.id));
  const rows = [
    ...closed.map((j) => ({ key: j.id, dealerId: j.dealerId, branchId: j.branchId, jobCardNo: j.jobCardNo, date: j.jobCardDate, jobType: j.jobType, technician: j.technician, adviser: j.serviceAdvisor, source: "Job Card", closedDate: j.closedDate ?? "", sort: j.closedDate || j.jobCardDate })),
    ...tracker
      .filter((e) => !e.completedByJobCardId || !shown.has(e.completedByJobCardId))
      .map((e) => ({ key: e.id, dealerId: e.dealerId, branchId: e.branchId, jobCardNo: e.serviceInvoiceNo, date: e.completedDate, jobType: serviceLabel(e.serviceNo), technician: "", adviser: e.advisorName, source: `Service Tracker (${e.updateSource ?? "Manual Update"})`, closedDate: e.completedDate, sort: e.completedDate })),
  ].sort((a, b) => b.sort.localeCompare(a.sort));
  if (valid) await audit(user, "status", "vehicle lookup", frame, `Service history viewed for frame ${frame} (${closed.length} closed job card(s), ${rows.length - closed.length} Service Tracker service(s))`, { dealerId: user.dealerId ?? "", branchId: user.branchId ?? "" });
  return (
    <>
      <PageHeader
        title="Vehicle Service History"
        description="Every finally Closed job card of a vehicle at any dealer, and services completed in its Service Tracker (import, bulk update, manual), by frame number. Read-only: customer name and mobile are never shown, and other dealers' job cards cannot be opened or changed."
      />
      <Card>
        <form method="get" action="/service-history" className="filters" role="search" style={{ display: "flex", gap: 8, alignItems: "flex-end", flexWrap: "wrap" }}>
          <div className="field" style={{ flex: "1 1 280px" }}>
            <label htmlFor="frame">Frame / chassis no.</label>
            <input id="frame" name="frame" className="input" defaultValue={sp.frame ?? ""} maxLength={30} placeholder="e.g. MD626DG11P1A00001" style={{ textTransform: "uppercase" }} />
          </div>
          <button type="submit" className="btn btn-primary">
            Show history
          </button>
        </form>
      </Card>
      {sp.frame && !valid && <Notice kind="error">Enter a valid frame number (letters and digits, at least 5).</Notice>}
      {valid && (
        <>
          {src?.vehicle ? (
            <Notice kind="info">
              Vehicle {frame}
              {src.vehicle.modelDescription ? ` · ${src.vehicle.modelDescription}` : ""} · Vehicle Master of dealer {dealer.get(src.vehicle.dealerId)?.code ?? "—"}
            </Notice>
          ) : src?.conflict.length ? (
            <Notice kind="warn">This frame number is in the Vehicle Master of more than one dealer. Super Admin will resolve it.</Notice>
          ) : (
            <Notice kind="info">This frame number is not in any Vehicle Master. Job cards entered with it are still listed below.</Notice>
          )}
          {open.length > 0 && (
            <Notice kind="warn">
              Open job card: {open.map((j) => `${j.jobCardNo} at ${dealer.get(j.dealerId)?.code ?? "—"} / ${branch.get(j.branchId)?.name ?? "—"} (${j.status})`).join("; ")}. A new job card for this vehicle can be opened only after it is Closed.
            </Notice>
          )}
          <Card title={`Service history (${rows.length})`} description="Closed job cards and Service Tracker completed services, newest first." flush>
            <div className="table-wrap">
              <table className="table">
                <thead>
                  <tr>
                    <th>Dealer Code</th>
                    <th>Dealer</th>
                    <th>Branch</th>
                    <th>Job Card / Invoice No.</th>
                    <th>Job Card / Service Date</th>
                    <th>Job Type</th>
                    <th>Technician</th>
                    <th>Service Adviser</th>
                    <th>Source</th>
                    <th>Status</th>
                    <th>Closed Date</th>
                  </tr>
                </thead>
                <tbody>
                  {rows.length === 0 && (
                    <tr>
                      <td colSpan={11}>
                        <div className="empty">
                          <strong>No service history</strong>No dealer has a finally Closed job card or a completed Service Tracker service for this frame number yet.
                        </div>
                      </td>
                    </tr>
                  )}
                  {rows.map((j) => (
                    <tr key={j.key}>
                      <td className="mono">{dealer.get(j.dealerId)?.code ?? "—"}</td>
                      <td>{dealer.get(j.dealerId)?.name ?? "—"}</td>
                      <td>{branch.get(j.branchId)?.name ?? "—"}</td>
                      <td className="mono">{j.jobCardNo || "—"}</td>
                      <td>{formatDate(j.date)}</td>
                      <td>{j.jobType}</td>
                      <td>{j.technician || "—"}</td>
                      <td>{j.adviser || "—"}</td>
                      <td>{j.source}</td>
                      <td>
                        <span className="badge tone-gray">{j.source === "Job Card" ? "Closed" : "Completed"}</span>
                      </td>
                      <td>{j.closedDate ? formatDate(j.closedDate) : "—"}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </Card>
        </>
      )}
    </>
  );
}
