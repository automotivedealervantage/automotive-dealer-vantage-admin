import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { cache } from "react";
import { PrintToolbar } from "@/components/wpr/PrintToolbar";
import { canSeeComplaint, stars } from "@/lib/complaints";
import { formatTimestamp, nowISTLocal } from "@/lib/dates";
import { requireModule } from "@/server/auth/dal";
import { complaintEvents } from "@/server/modules/complaints";
import { ensureVisible } from "@/server/scope";
import { getStore } from "@/server/store";

type Props = { params: Promise<{ id: string }> };

const load = cache(async (id: string) => {
  const user = await requireModule("complaints");
  const c = ensureVisible(user, await getStore().get("complaints", id));
  if (!canSeeComplaint(user, c)) notFound();
  return { user, c };
});

/** The title is the file name offered by "Save as PDF". */
export async function generateMetadata({ params }: Props): Promise<Metadata> {
  return { title: (await load((await params).id)).c.ticketNo };
}

const EVENT_TITLE: Record<string, string> = {
  Open: "Complaint received",
  "In Process": "Work started",
  "Public reply": "Reply to the customer",
  Reopened: "Customer: not resolved",
  Closed: "Closed by the customer",
};

function Section({ title, items }: { title: string; items: [label: string, value: string][] }) {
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

const TEXT = { whiteSpace: "pre-wrap", overflowWrap: "anywhere" } as const;

/**
 * One complaint ticket as a printable page (Save as PDF). It may be handed to
 * the customer, so internal remarks and assignments are left out.
 */
export default async function ComplaintPrint({ params }: Props) {
  const { user, c } = await load((await params).id);
  const events = (await complaintEvents(c)).filter((e) => e.visibility === "PUBLIC");
  return (
    <div className="print-page print-portrait">
      <PrintToolbar backHref={`/complaints/${c.id}`} backLabel="Back to complaint" paper="Paper A4, portrait. Internal remarks are not printed." />
      <header className="print-head">
        <div>
          <p className="print-kicker">
            {c.dealerName} · {c.branchName}
          </p>
          <h1>Customer Complaint {c.ticketNo}</h1>
          <p>
            {c.status} · {c.groupName} / {c.typeName}
          </p>
        </div>
        <dl>
          <dt>Received</dt>
          <dd>{formatTimestamp(c.createdAt)}</dd>
          <dt>Generated</dt>
          <dd>{formatTimestamp(nowISTLocal())} IST</dd>
          <dt>By</dt>
          <dd>{user.username}</dd>
        </dl>
      </header>

      <Section
        title="Customer & vehicle"
        items={[
          ["Customer", c.customerName],
          ["Mobile", c.customerMobile],
          ["Registration no.", c.registrationNo],
          ["Frame no.", c.frameNo],
          ["Model", c.model],
          ["Department", c.department],
        ]}
      />
      <section className="doc-section print-section">
        <h2>Complaint</h2>
        <p style={{ ...TEXT, fontWeight: 600 }}>{c.subject}</p>
        <p style={TEXT}>{c.description}</p>
        {c.attachments.length > 0 && <p style={TEXT}>Files sent: {c.attachments.map((a) => a.name).join(", ")}</p>}
      </section>
      {c.resolvedAt && (
        <Section
          title="Resolution"
          items={[
            ["Resolved by", c.resolvedByName],
            ["Resolved on", formatTimestamp(c.resolvedAt)],
            ["Customer rating", c.rating ? `${stars(c.rating)} ${c.rating}/5, ${c.satisfaction}` : "Not rated yet"],
            ["Closed on", c.closedAt ? formatTimestamp(c.closedAt) : ""],
          ]}
        />
      )}
      {c.resolutionRemarks && (
        <section className="doc-section print-section">
          <h2>What was done</h2>
          <p style={TEXT}>{c.resolutionRemarks}</p>
        </section>
      )}
      {c.feedback && (
        <section className="doc-section print-section">
          <h2>Customer feedback</h2>
          <p style={TEXT}>{c.feedback}</p>
        </section>
      )}
      <section className="print-section">
        <h2>Progress</h2>
        <div className="table-wrap">
          <table className="table">
            <thead>
              <tr>
                <th>Date</th>
                <th>Step</th>
                <th>Details</th>
              </tr>
            </thead>
            <tbody>
              {events.map((e) => (
                <tr key={e.id}>
                  <td>{formatTimestamp(e.createdAt)}</td>
                  <td>{EVENT_TITLE[e.type] ?? e.type}</td>
                  <td style={TEXT}>{e.text || "—"}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>
    </div>
  );
}
