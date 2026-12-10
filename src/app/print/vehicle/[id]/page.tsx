import type { Metadata } from "next";
import { PrintToolbar } from "@/components/wpr/PrintToolbar";
import { formatDate, formatTimestamp, nowISTLocal, todayIST } from "@/lib/dates";
import { insuranceStatus } from "@/lib/rules";
import { requireModule } from "@/server/auth/dal";
import { ensureVisible, nameMaps } from "@/server/scope";
import { getStore } from "@/server/store";

export const metadata: Metadata = { title: "Vehicle details (PDF)" };

type Item = [label: string, value: string | undefined | null];

function Section({ title, items }: { title: string; items: Item[] }) {
  return (
    <section className="doc-section print-section">
      <h2>{title}</h2>
      <dl className="doc-grid">
        {items.map(([label, value]) => (
          <div key={label}>
            <dt>{label}</dt>
            <dd>{value || "—"}</dd>
          </div>
        ))}
      </dl>
    </section>
  );
}

/**
 * One vehicle's full details as a printable page (Save as PDF), laid out like
 * the TVS "Frame Number Details" report: vehicle, customer, sale, purchase,
 * insurance.
 */
export default async function VehiclePrint({ params }: { params: Promise<{ id: string }> }) {
  const user = await requireModule("vehicles");
  const { id } = await params;
  const store = getStore();
  const v = ensureVisible(user, await store.get("vehicles", id));
  const [names, dealer] = await Promise.all([nameMaps(), store.get("dealers", v.dealerId)]);
  const sold = v.status === "SOLD";
  const transferred = v.status === "OTHER DEALER SOLD";
  return (
    <div className="print-page print-portrait">
      <PrintToolbar backHref={`/vehicles/${v.id}`} backLabel="Back to vehicle" paper="Paper A4, portrait." />
      <header className="print-head">
        <div>
          <p className="print-kicker">
            {dealer?.code ? `${dealer.code} - ` : ""}
            {names.dealer.get(v.dealerId)}
            {dealer?.city ? `, ${dealer.city}` : ""}
          </p>
          <h1>Frame Number Details</h1>
          <p>
            {v.chassisNo} · {v.modelDescription} · {v.status}
          </p>
        </div>
        <dl>
          <dt>Branch</dt>
          <dd>{names.branch.get(v.branchId)}</dd>
          <dt>Generated</dt>
          <dd>{formatTimestamp(nowISTLocal())} IST</dd>
          <dt>By</dt>
          <dd>{user.username}</dd>
        </dl>
      </header>

      <Section
        title="Vehicle"
        items={[
          ["Frame no.", v.chassisNo],
          ["Engine no.", v.engineNo],
          ["Vehicle model", v.modelDescription],
          ["Battery serial no.", v.batterySlNo],
          ["Registration no.", v.registrationNo],
          ["Stock location", v.stockLocation],
          ["Status", v.status],
          ["Branch", names.branch.get(v.branchId)],
        ]}
      />
      {sold && (
        <Section
          title="Customer details"
          items={[
            ["Customer name", v.customerName],
            ["Mobile no.", v.mobileNo],
            ["Customer type", v.customerType],
          ]}
        />
      )}
      {sold && (
        <Section
          title="Sale & registration"
          items={[
            ["Registration date (sale)", formatDate(v.registrationDate)],
            ["Registration no.", v.registrationNo],
            ["Sales branch", v.salesBranchName],
          ]}
        />
      )}
      {transferred && (
        <Section
          title="Other dealer sale"
          items={[
            ["Dealer code", v.receivingDealerCode],
            ["Receiving dealer", v.receivingDealerName],
            ["Location", v.receivingDealerLocation],
            ["Dealer sale date", formatDate(v.dealerSaleDate)],
          ]}
        />
      )}
      <Section
        title="Purchase details"
        items={[
          ["Purchase type", v.purchaseType],
          ["TVSM invoice no.", v.tvsmInvoiceNo],
          ["TVSM billing date", formatDate(v.billingDate)],
          ...(v.purchaseType === "DEALER"
            ? ([
                ["Purchase dealer code", v.purchaseDealerCode],
                ["Purchase dealer", v.purchaseDealerName],
                ["Purchase dealer city", v.purchaseDealerCity],
              ] as Item[])
            : []),
        ]}
      />
      {sold && (
        <Section
          title="Insurance"
          items={[
            ["Insurance company", v.insuranceCompany],
            ["Policy no.", v.insurancePolicyNo],
            ["Expiry date", formatDate(v.insuranceExpiryDate)],
            ["Insurance status", insuranceStatus(v, todayIST())],
          ]}
        />
      )}
      {v.insuranceHistory.length > 0 && (
        <section className="doc-section print-section">
          <h2>Insurance history</h2>
          <div className="table-wrap">
            <table className="table">
              <thead>
                <tr>
                  <th>Company</th>
                  <th>Policy no.</th>
                  <th>Expiry date</th>
                  <th>Replaced on</th>
                </tr>
              </thead>
              <tbody>
                {[...v.insuranceHistory].reverse().map((h, i) => (
                  <tr key={i}>
                    <td>{h.company || "—"}</td>
                    <td>{h.policyNo || "—"}</td>
                    <td>{formatDate(h.expiryDate)}</td>
                    <td>{formatTimestamp(h.savedAt)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>
      )}
      {v.remark && <Section title="Remark" items={[["Remark", v.remark]]} />}
    </div>
  );
}
