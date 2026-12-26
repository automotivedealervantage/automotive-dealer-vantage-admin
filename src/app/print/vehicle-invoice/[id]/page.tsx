import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { PrintToolbar } from "@/components/wpr/PrintToolbar";
import { money } from "@/lib/format";
import { amountsOf, BILLING_STEPS, rupeesInWords } from "@/lib/vehicleBilling";
import { requireModule } from "@/server/auth/dal";
import { readSP } from "@/server/common";
import { ensureVisible } from "@/server/scope";
import { getStore } from "@/server/store";

export const metadata: Metadata = { title: "Vehicle invoice (PDF)" };

const dmy = (ymd?: string) => (ymd ? ymd.split("-").reverse().join("-") : "");

/** Invoice of one billing step, laid out like the dealer's Tax Invoice sample. Amounts come from the saved bill. */
export default async function VehicleInvoicePrint({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const user = await requireModule("vehicleBilling");
  const { id } = await params;
  const sp = await readSP(searchParams);
  const s = ensureVisible(user, await getStore().get("vehicleSales", id));
  const step = Number(sp.step) as 1 | 2 | 3;
  const a = [1, 2, 3].includes(step) ? amountsOf(s, step) : undefined;
  if (!a || s.step < step) notFound();
  const p = s.seller;
  const igst = a.igst > 0;
  const balance = Math.max(0, a.price - a.received);
  return (
    <div className="print-page print-portrait">
      <PrintToolbar backHref={`/vehicle-billing/${s.id}`} backLabel="Back to billing" paper="Paper A4, portrait." />
      {s.status === "Cancelled" && <p className="inv-cancelled">CANCELLED</p>}
      <div className="inv">
        <h1 className="inv-title">{BILLING_STEPS[step - 1].doc}</h1>
        <table className="inv-grid">
          <tbody>
            <tr>
              <td rowSpan={5} className="inv-seller">
                <b className="inv-seller-name">{p.legalName}</b>
                {p.regdAddress && <div>Regd Address : {p.regdAddress}</div>}
                <div className="inv-gap">Showroom Address : {p.showroomAddress}</div>
                {p.phone && <div>Phone no.: {p.phone}</div>}
                {p.email && <div>Email: {p.email}</div>}
                <div>GSTIN: {p.gstin}</div>
                <div>State: {p.state}</div>
                {p.landline && <div>Landline No: {p.landline}</div>}
              </td>
              <td>
                Invoice No.
                <b>{s.invoiceNo}</b>
              </td>
              <td>
                Date
                <b>{dmy(s.invoiceDate)}</b>
              </td>
            </tr>
            <tr>
              <td>
                Place of supply
                <b>{s.state}</b>
              </td>
              <td>
                Engine No/ Motor No.
                <b>{s.engineNo}</b>
              </td>
            </tr>
            <tr>
              <td>
                Chassis No.
                <b>{s.chassisNo}</b>
              </td>
              <td>
                Hypothecation
                <b>{s.financierName}</b>
              </td>
            </tr>
            <tr>
              <td>
                BATTERY NO.
                <b>{s.batteryNo}</b>
              </td>
              <td>
                COLOUR
                <b>{s.colour}</b>
              </td>
            </tr>
            <tr>
              <td>
                BODY TYPE
                <b>{s.bodyType}</b>
              </td>
              <td>
                {step === 3 && s.registrationNo && (
                  <>
                    Registration No.
                    <b>{s.registrationNo}</b>
                  </>
                )}
              </td>
            </tr>
          </tbody>
        </table>
        <div className="inv-billto">
          <div>Bill To</div>
          <b>
            {s.customerName}
            {s.relationName ? ` / ${s.relationName}` : ""}
          </b>
          <div className="inv-pre">{s.address}</div>
          <div>MOBILE NO- {s.mobile}</div>
          {s.dob && <div>DOB-{dmy(s.dob)}</div>}
          {s.pinCode && <div>PIN-{s.pinCode}</div>}
          <div>State: {s.state}</div>
          {s.aadhaar && <div>Aadhaar Card No.: {s.aadhaar.replace(/(\d{4})(?=\d)/g, "$1 ")}</div>}
          {s.pan && <div>PAN Card No.: {s.pan}</div>}
        </div>
        <table className="inv-table">
          <thead>
            <tr>
              <th>#</th>
              <th>DESCRIPTION</th>
              <th>HSN/ SAC</th>
              <th className="num">QUANTITY</th>
              <th className="num">PRICE/ UNIT</th>
              <th className="num">GST</th>
              <th className="num">AMOUNT</th>
            </tr>
          </thead>
          <tbody>
            <tr>
              <td>1</td>
              <td>
                <b>{s.modelDescription}</b>
              </td>
              <td>{s.hsn}</td>
              <td className="num">1</td>
              <td className="num">{money(a.taxable)}</td>
              <td className="num">
                {money(a.tax)} ({a.gstRate}%)
              </td>
              <td className="num">{money(a.price)}</td>
            </tr>
            <tr className="inv-total">
              <td></td>
              <td>Total</td>
              <td></td>
              <td className="num">1</td>
              <td></td>
              <td className="num">{money(a.tax)}</td>
              <td className="num">{money(a.price)}</td>
            </tr>
          </tbody>
        </table>
        <table className="inv-grid inv-sum">
          <tbody>
            <tr>
              <td rowSpan={5} className="inv-words">
                Invoice Amount in Words
                <b>{rupeesInWords(a.price)}</b>
              </td>
              <td colSpan={2}>
                <b>Amounts</b>
              </td>
            </tr>
            <tr>
              <td>Sub Total</td>
              <td className="num">{money(a.price)}</td>
            </tr>
            <tr>
              <td>
                <b>Total</b>
              </td>
              <td className="num">
                <b>{money(a.price)}</b>
              </td>
            </tr>
            <tr>
              <td>Received</td>
              <td className="num">{money(a.received)}</td>
            </tr>
            <tr>
              <td>Balance</td>
              <td className="num">{money(balance)}</td>
            </tr>
          </tbody>
        </table>
        <table className="inv-table inv-tax">
          <thead>
            <tr>
              <th rowSpan={2}>HSN/ SAC</th>
              <th rowSpan={2} className="num">
                Taxable amount
              </th>
              {igst ? (
                <th colSpan={2}>IGST</th>
              ) : (
                <>
                  <th colSpan={2}>CGST</th>
                  <th colSpan={2}>SGST</th>
                </>
              )}
              <th rowSpan={2} className="num">
                Total Tax Amount
              </th>
            </tr>
            <tr>
              <th>Rate</th>
              <th className="num">Amount</th>
              {!igst && (
                <>
                  <th>Rate</th>
                  <th className="num">Amount</th>
                </>
              )}
            </tr>
          </thead>
          <tbody>
            {[false, true].map((total) => (
              <tr key={String(total)} className={total ? "inv-total" : undefined}>
                <td>{total ? "Total" : s.hsn}</td>
                <td className="num">{money(a.taxable)}</td>
                {igst ? (
                  <>
                    <td>{total ? "" : `${a.gstRate}%`}</td>
                    <td className="num">{money(a.igst)}</td>
                  </>
                ) : (
                  <>
                    <td>{total ? "" : `${a.gstRate / 2}%`}</td>
                    <td className="num">{money(a.cgst)}</td>
                    <td>{total ? "" : `${a.gstRate / 2}%`}</td>
                    <td className="num">{money(a.sgst)}</td>
                  </>
                )}
                <td className="num">{money(a.tax)}</td>
              </tr>
            ))}
          </tbody>
        </table>
        <table className="inv-grid inv-foot">
          <tbody>
            <tr>
              <td>
                <b>Terms and conditions</b>
                <div className="inv-pre">{p.terms}</div>
              </td>
              <td className="inv-sign">
                <div>For : {p.legalName}</div>
                <b>Authorized Signatory</b>
              </td>
            </tr>
          </tbody>
        </table>
      </div>
    </div>
  );
}
