import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { PrintToolbar } from "@/components/wpr/PrintToolbar";
import { isCng } from "@/lib/vehicleBilling";
import { requireModule } from "@/server/auth/dal";
import { ensureVisible } from "@/server/scope";
import { getStore } from "@/server/store";

export const metadata: Metadata = { title: "Form 21 (PDF)" };

const dmy = (ymd?: string) => (ymd ? ymd.split("-").reverse().join("-") : "");

/** Form 21 Sale Certificate in the order of the dealer's Word sample, from the saved Form 21 of a billing. */
export default async function Form21Print({ params }: { params: Promise<{ id: string }> }) {
  const user = await requireModule("vehicleBilling");
  const { id } = await params;
  const s = ensureVisible(user, await getStore().get("vehicleSales", id));
  const f = s.form21;
  if (!f) notFound();
  const x = f.specs;
  const row = (label: string, value?: string) => (
    <tr>
      <td>{label}</td>
      <td>{value || ""}</td>
    </tr>
  );
  return (
    <div className="print-page print-portrait">
      <PrintToolbar backHref={`/vehicle-billing/${s.id}`} backLabel="Back to billing" paper="Paper A4, portrait." />
      {s.status === "Cancelled" && <p className="inv-cancelled">CANCELLED</p>}
      <div className="f21">
        <header>
          <h1>FORM 21</h1>
          <p>[ Refer Rule 47 [a] and [d] ]</p>
          <h2>SALE CERTIFICATE</h2>
          <p className="f21-note">To be issued by manufacturer or dealer or officer of Defence Department [in case of military auctioned vehicles] for presentation along with the application for registration of a motor vehicle.</p>
        </header>
        <p>
          Certified that <b>{s.modelDescription}</b> has been delivered by us to <b>{s.customerName}</b> on <b>{dmy(f.deliveryDate)}</b>.
        </p>
        <table className="f21-table">
          <tbody>
            {row("Name of the buyer", s.customerName)}
            {row("Son/wife/daughter of", s.relationName)}
            <tr>
              <td>Address [permanent]</td>
              <td className="inv-pre">{[s.address, s.pinCode].filter(Boolean).join(" - ")}</td>
            </tr>
            <tr>
              <td>[Temporary]</td>
              <td className="inv-pre">{f.tempSame === "Yes" ? "SAME AS ABOVE" : f.tempAddress}</td>
            </tr>
            {row("Mobile Number", s.mobile)}
          </tbody>
        </table>
        <p>
          The vehicle is held under agreement of hire-purchase/lease/hypothecation with : <b>{s.financierName}</b>
        </p>
        <p>The detail of the vehicle is given below.</p>
        <table className="f21-table">
          <tbody>
            {row("Class of vehicle", x.vehicleClass)}
            {row("Maker's Name", x.makerName)}
            {row("Chassis No", s.chassisNo)}
            {row("Engine No. or motor number in case of Battery Operated Vehicle", s.engineNo)}
            {row("Horse power or cubic capacity", x.power)}
            {row("Fuel used", x.fuel)}
            {row("Number of cylinders", x.cylinders)}
            {row("Month and year of manufacture", f.mfgMonthYear)}
            {row("Seating capacity [including driver]", x.seating)}
            {row("Unladen weight", x.unladenWeight)}
            <tr>
              <td colSpan={2}>Maximum axle weight and number and description of tyres [in case of transport vehicle]{x.tyres ? `: ${x.tyres}` : ""}</td>
            </tr>
            {row("[a] Front axle", x.frontAxle)}
            {row("[b] Rear axle", x.rearAxle)}
            {row("[c] Any other axle", x.otherAxle)}
            {row("[d] Tandem axle", x.tandemAxle)}
            {row("Colour or colours of the body", s.colour)}
            {row("Gross vehicle weight", x.grossWeight)}
            {row("Type of body", x.form21Body)}
            {isCng(`${x.fuel} ${s.modelDescription}`) && (
              <>
                {row("CYL capacity", x.cylCapacity)}
                {row("CNG Kit No.", f.cngKitNo)}
                {row("CNG CYL No.", f.cngCylinderNo)}
              </>
            )}
          </tbody>
        </table>
        <div className="f21-sign">
          <div>For : {s.seller.legalName}</div>
          <div>Signature of the manufacturer or dealer</div>
          <div>or officer of Defence Department</div>
        </div>
      </div>
    </div>
  );
}
