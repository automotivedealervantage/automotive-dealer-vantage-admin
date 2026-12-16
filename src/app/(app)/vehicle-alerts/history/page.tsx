import type { Metadata } from "next";
import Link from "@/components/AppLink";
import { Badge, ButtonLink, Card, Empty, PageHeader } from "@/components/ui";
import { VehicleAlertTimeline } from "@/components/VehicleAlertTimeline";
import { normalizeFrame } from "@/lib/format";
import { dueState } from "@/lib/vehicleAlerts";
import { requireModule } from "@/server/auth/dal";
import { readSP } from "@/server/common";
import { alertHistory } from "@/server/modules/vehicleAlerts";
import { AlertTabs } from "../tabs";

export const metadata: Metadata = { title: "Customer / vehicle alert history" };

export default async function AlertHistoryPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const user = await requireModule("vehicleAlerts");
  const sp = await readSP(searchParams);
  // one search box: a Customer ID (CUS-...) or a Frame No.
  const typed = normalizeFrame(sp.q);
  const customerId = sp.customer || (typed.startsWith("CUS-") ? typed : "");
  const frameNo = customerId ? "" : normalizeFrame(sp.frame) || typed;
  const vehicles = customerId ? await alertHistory(user, { customerId }) : frameNo ? await alertHistory(user, { frameNo }) : [];
  return (
    <>
      <PageHeader title="Customer / Vehicle History" description="Every alert of a Frame No., or of all vehicles of a Customer ID, with reasons, changes, reminders, resolution and closure." back={{ href: "/vehicle-alerts", label: "Customer Vehicle Alerts" }} />
      <AlertTabs user={user} active="history" />
      <div className="stack">
        <Card>
          <form action="/vehicle-alerts/history" style={{ display: "flex", gap: 10, flexWrap: "wrap", alignItems: "flex-end" }}>
            <div className="field" style={{ flex: "1 1 260px" }}>
              <label htmlFor="q">Frame No. or Customer ID</label>
              <input key={customerId || frameNo} id="q" name="q" className="input" defaultValue={customerId || frameNo} maxLength={40} required />
            </div>
            <button type="submit" className="btn btn-primary">
              Show history
            </button>
          </form>
        </Card>
        {(customerId || frameNo) && !vehicles.length && (
          <Card
            actions={
              frameNo && (
                <ButtonLink href={`/vehicle-alerts/new?frame=${encodeURIComponent(frameNo)}`} icon="plus" variant="primary">
                  Create alert
                </ButtonLink>
              )
            }
            title={customerId || frameNo}
          >
            <Empty title="No alerts found">No alert in your dealer / branch has this number.</Empty>
          </Card>
        )}
        {vehicles.map((v) => (
          <Card
            key={v.frameNo}
            title={`${v.frameNo}${v.registrationNo ? ` · ${v.registrationNo}` : ""}`}
            description={
              <>
                {v.model} ·{" "}
                {v.customers.map((c, i) => (
                  <span key={c.id}>
                    {i > 0 && ", "}
                    {c.name} (<Link href={`/vehicle-alerts/history?customer=${c.id}`}>{c.id}</Link>)
                  </span>
                ))}
              </>
            }
            actions={
              <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
                {customerId && (
                  <ButtonLink href={`/vehicle-alerts/history?frame=${encodeURIComponent(v.frameNo)}`} size="sm">
                    Vehicle history
                  </ButtonLink>
                )}
                <ButtonLink href={`/vehicle-alerts/new?frame=${encodeURIComponent(v.frameNo)}`} icon="plus" size="sm">
                  Create alert
                </ButtonLink>
              </div>
            }
          >
            <div className="stack">
              {v.alerts.map(({ alert: a, events }) => (
                <section key={a.id}>
                  <h3 style={{ fontSize: 15, margin: "0 0 10px" }}>
                    <Link href={`/vehicle-alerts/${a.id}`}>{a.alertNo}</Link> · {a.issue} <Badge value={a.status} tone={a.status === "Active" ? "orange" : a.status === "Resolved" ? "green" : "gray"} />{" "}
                    {dueState(a) === "Overdue" && <Badge value="Overdue" />}
                  </h3>
                  <VehicleAlertTimeline events={events} />
                </section>
              ))}
            </div>
          </Card>
        ))}
      </div>
    </>
  );
}
