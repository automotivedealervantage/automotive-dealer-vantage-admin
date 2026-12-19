import type { WarrantyLetter as Letter } from "@/lib/types";

export type LetterView = Pick<Letter, "letterNo" | "letterDate" | "subject" | "recipientName" | "recipientAddress" | "sender" | "customerName" | "mobile" | "registrationNo" | "frameNo" | "model">;

const dmy = (ymd: string) => (ymd ? ymd.split("-").reverse().join("-") : "");

/** Vendor warranty letter on the dealer's letterhead (TVS logo, dealer details below it). No DMS branding. */
export function WarrantyLetter({ l }: { l: LetterView }) {
  const s = l.sender;
  const rows: [string, string][] = [
    ["Customer Name", l.customerName],
    ["Mobile No.", l.mobile],
    ["Registration No.", l.registrationNo],
    ["Frame / Chassis No.", l.frameNo],
    ["Vehicle Model", l.model],
  ];
  return (
    <div className="wl">
      <header className="wl-head">
        <div className="wl-dealer">
          {/* eslint-disable-next-line @next/next/no-img-element -- the exact supplied logo, printed as is */}
          <img src="/brand/tvs-logo.png" alt="TVS" className="wl-logo" />
          <b>{s.name}</b>
          {s.address && <div>{s.address}</div>}
          {s.phone && <div>PH: {s.phone}</div>}
          {s.gstin && <div>GSTIN: {s.gstin}</div>}
          {s.email && <div>E-MAIL: {s.email}</div>}
        </div>
      </header>
      <div className="wl-meta">
        <span>
          Letter No.: <b>{l.letterNo}</b>
        </span>
        <span>
          Date: <b>{dmy(l.letterDate)}</b>
        </span>
      </div>
      <div className="wl-to">
        <div>To,</div>
        <b>{l.recipientName}</b>
        {l.recipientAddress && <div className="wl-pre">{l.recipientAddress}</div>}
      </div>
      <p className="wl-subject">
        Subject: <b>{l.subject}</b>
      </p>
      <p>Dear Sir/Madam,</p>
      <p>We request you to kindly inspect the below-mentioned vehicle and process the warranty claim as per your applicable warranty policy and terms.</p>
      <table className="wl-table">
        <thead>
          <tr>
            <th colSpan={2}>Customer Details and Vehicle Details</th>
          </tr>
        </thead>
        <tbody>
          {rows.map(([k, v]) => (
            <tr key={k}>
              <td>{k}</td>
              <td>{v || "—"}</td>
            </tr>
          ))}
        </tbody>
      </table>
      <p>We request you to process the warranty claim at the earliest as per your warranty policy.</p>
      <p>Thanking you,</p>
      <div className="wl-sign">
        <b>Authorised Signatory</b>
        <div>(Service Manager)</div>
      </div>
    </div>
  );
}
