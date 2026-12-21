import "server-only";
import { readFile } from "node:fs/promises";
import path from "node:path";
import { degrees, PDFDocument, rgb, StandardFonts, type PDFFont, type PDFPage } from "pdf-lib";
import type { RejectionLetter } from "@/lib/types";
import { REJECTION_NOTE, REJECTION_SUBJECT } from "@/lib/warrantyRejection";
import { plain, wrap } from "@/server/payroll/slipPdf";

const NAVY = rgb(0.114, 0.122, 0.431);
const INK = rgb(0.07, 0.07, 0.09);
const RULE = rgb(0.62, 0.68, 0.8);
const BAND = rgb(0.75, 0.86, 0.98);
const GREEN = rgb(0.85, 0.96, 0.85);
const RED = rgb(1, 0.87, 0.87);
const CREAM = rgb(1, 0.95, 0.87);
const WHITE = rgb(1, 1, 1);

const W = 595.28;
const H = 841.89;
const M = 40;
const CW = W - 2 * M;

const dmy = (ymd: string) => (ymd ? ymd.split("-").reverse().join("/") : "-");
const km = (n: number) => (n ? n.toLocaleString("en-IN") : "-");

export type RejectionView = Omit<RejectionLetter, "id" | "createdAt" | "updatedAt" | "dealerId" | "branchId">;

/** Vehicle Warranty Rejection Notices, each starting on its own page. No DMS branding. */
export async function rejectionPdf(letters: RejectionView[], opts: { print?: boolean } = {}): Promise<Uint8Array> {
  const doc = await PDFDocument.create();
  doc.setTitle(letters.length === 1 ? `Vehicle Warranty Rejection Notice ${letters[0].letterNo}` : "Vehicle Warranty Rejection Notices");
  doc.setAuthor(plain(letters[0]?.sender.name ?? ""));
  doc.setCreator("");
  doc.setProducer("");
  const font = await doc.embedFont(StandardFonts.Helvetica);
  const bold = await doc.embedFont(StandardFonts.HelveticaBold);
  const logo = await doc.embedPng(await readFile(path.join(process.cwd(), "public", "brand", "tvs-logo.png")));
  if (opts.print) doc.addJavaScript("print", "this.print(true);");

  for (const l of letters) {
    let page: PDFPage = doc.addPage([W, H]);
    let y = H - 30;
    const mark = l.status === "Issued" ? "" : l.status === "Draft" ? "PREVIEW - NOT ISSUED" : l.status.toUpperCase();
    const stamp = () => {
      if (!mark) return;
      const size = mark.length > 12 ? 44 : 70;
      const w = bold.widthOfTextAtSize(mark, size);
      page.drawText(mark, { x: W / 2 - (w / 2) * 0.707, y: H / 2 - (w / 2) * 0.707, size, font: bold, color: rgb(0.8, 0.2, 0.2), opacity: 0.16, rotate: degrees(45) });
    };
    stamp();
    const need = (h: number) => {
      if (y - h >= 24) return;
      page = doc.addPage([W, H]);
      y = H - 40;
      stamp();
    };
    const text = (s: string, x: number, yy: number, f: PDFFont = font, size = 9.5, color = INK) => page.drawText(plain(s), { x, y: yy, size, font: f, color });
    const center = (s: string, x: number, w: number, yy: number, f: PDFFont, size: number, color = INK) => text(s, x + (w - f.widthOfTextAtSize(plain(s), size)) / 2, yy, f, size, color);
    const para = (s: string, f = font, size = 10, gap = 6) => {
      for (const line of wrap(plain(s), f, size, CW)) {
        need(size + 4);
        text(line, M, y - size, f, size);
        y -= size + 3.5;
      }
      y -= gap;
    };
    const band = (s: string) => {
      page.drawRectangle({ x: M, y: y - 18, width: CW, height: 18, color: BAND });
      text(s, M + 8, y - 13, bold, 10.5, NAVY);
    };

    // letterhead: logo and dealer details together, top right
    const hw = 215;
    const hx = W - M - hw;
    const lw = 130;
    const lh = (lw * logo.height) / logo.width;
    page.drawImage(logo, { x: hx, y: y - lh, width: lw, height: lh });
    y -= lh + 15;
    const s = l.sender;
    for (const line of wrap(plain(s.name), bold, 12, hw)) {
      text(line, hx, y, bold, 12, NAVY);
      y -= 13;
    }
    for (const line of [s.address, s.phone && `Phone: ${s.phone}`, s.email && `Email: ${s.email}`, s.gstin && `GSTIN: ${s.gstin}`].filter(Boolean).flatMap((t) => wrap(plain(t.replace(/\s+/g, " ")), font, 8.5, hw))) {
      text(line, hx, y, font, 8.5);
      y -= 11;
    }
    page.drawLine({ start: { x: M, y }, end: { x: W - M, y }, thickness: 1.4, color: NAVY });
    y -= 15;

    text(`Letter Ref. No.: ${l.letterNo}`, M, y, bold);
    const date = `Date: ${dmy(l.letterDate)}`;
    text(date, W - M - bold.widthOfTextAtSize(date, 9.5), y, bold);
    y -= 16;
    text("To,", M, y);
    y -= 13;
    text(l.customerName, M, y, bold, 10.5);
    y -= 12;
    for (const line of l.address ? wrap(plain(l.address.replace(/\s+/g, " ")), font, 9.5, 280) : []) {
      text(line, M, y);
      y -= 12;
    }
    if (l.mobile) {
      text(`Mobile: ${l.mobile}`, M, y);
      y -= 12;
    }
    y -= 2;
    page.drawRectangle({ x: M, y: y - 21, width: CW, height: 21, color: BAND });
    center("VEHICLE WARRANTY REJECTION NOTICE", M, CW, y - 15, bold, 13, NAVY);
    y -= 36;
    center(`Subject: ${REJECTION_SUBJECT}`, M, CW, y, bold, 9.5);
    y -= 10;
    para("Dear Customer,", font, 10, 1);
    para("As per the service records in our system, your vehicle has not been serviced as per the prescribed schedule. Details are given below:");

    // customer & vehicle
    band("Customer & Vehicle Details");
    y -= 18;
    const cols = [92, 170, 98, CW - 360];
    const info: [string, string, string, string][] = [
      ["Customer Name", l.customerName, "Registration No.", l.registrationNo],
      ["Mobile Number", l.mobile, "Frame / Chassis No.", l.frameNo],
      ["Address", l.address.replace(/\s+/g, " "), "Engine / Motor No.", l.engineNo],
      ["Vehicle Model", l.model, "Sale / Delivery Date", dmy(l.saleDate)],
    ];
    for (const row of info) {
      const cells = row.map((v, i) => wrap(plain(v || "-"), i % 2 ? font : bold, 8.5, cols[i] - 10));
      const h = Math.max(...cells.map((c) => c.length)) * 10.5 + 6;
      let x = M;
      cells.forEach((c, i) => {
        page.drawRectangle({ x, y: y - h, width: cols[i], height: h, borderColor: RULE, borderWidth: 0.6 });
        c.forEach((t, k) => text(t, x + 5, y - 11.5 - k * 10.5, i % 2 ? font : bold, 8.5));
        x += cols[i];
      });
      y -= h;
    }
    y -= 10;

    // service history
    const SV = [28, 112, 60, 48, 62, 48, 40, 68, CW - 466];
    const HEAD = ["S. No.", "Service Description", "Due Date", "Due KM", "Actual Date", "Actual KM", "Delay Days", "Status", "Follow-up Count"];
    const head = () => {
      let x = M;
      HEAD.forEach((t, i) => {
        page.drawRectangle({ x, y: y - 25, width: SV[i], height: 25, borderColor: RULE, borderWidth: 0.6, color: rgb(0.93, 0.96, 1) });
        const lines = wrap(t, bold, 8, SV[i] - 5);
        lines.forEach((line, k) => center(line, x, SV[i], y - (lines.length === 1 ? 15.5 : 11) - k * 9.5, bold, 8, NAVY));
        x += SV[i];
      });
      y -= 25;
    };
    need(80);
    band("Service History (as per System Records)");
    const due = `Total Due Services: ${l.overdueCount}`;
    const dw = bold.widthOfTextAtSize(due, 9.5) + 14;
    page.drawRectangle({ x: W - M - dw, y: y - 18, width: dw, height: 18, color: RED });
    text(due, W - M - dw + 7, y - 12.5, bold, 9.5, rgb(0.7, 0.08, 0.08));
    y -= 18;
    head();
    l.services.forEach((r, n) => {
      if (y - 15 < 30) {
        need(H);
        head();
      }
      const open = r.status === "Overdue" || r.status === "Due";
      const na = r.status === "Record Not Available" ? "Not available" : "";
      const cells = [
        String(n + 1),
        r.service,
        dmy(r.dueDate),
        km(r.dueKm),
        r.actualDate ? dmy(r.actualDate) : r.status === "Overdue" ? "Not availed" : "-",
        km(r.actualKm),
        r.delayDays ? String(r.delayDays) : "-",
        na || r.status,
        r.followUps ? String(r.followUps).padStart(2, "0") : "-",
      ];
      let x = M;
      cells.forEach((t, i) => {
        const tint = i !== 7 ? WHITE : r.status === "Completed" ? GREEN : r.status === "Overdue" ? RED : open ? CREAM : WHITE;
        page.drawRectangle({ x, y: y - 15, width: SV[i], height: 15, borderColor: RULE, borderWidth: 0.6, ...(mark && tint === WHITE ? {} : { color: tint }) });
        if (i === 1) text(t, x + 5, y - 10.5, font, 8.5);
        else center(t, x, SV[i], y - 10.5, i === 8 && r.followUps ? bold : font, 8.5);
        x += SV[i];
      });
      y -= 15;
    });
    y -= 10;

    for (const p of l.decisionText.replaceAll("{count}", String(l.overdueCount)).split(/\n+/).filter((t) => t.trim())) para(p);
    para("For any clarification, please contact our Service Department.", font, 10, 3);
    para("Thank you for your understanding.", font, 10, 4);

    // signature, contact, note: always together
    const note = wrap(plain(`Note: ${REJECTION_NOTE}`), font, 8, CW - 16);
    need(92 + note.length * 10 + 22);
    text("Yours sincerely,", M, y - 10);
    const sign = wrap(plain(`For ${s.name}`), bold, 10, 210);
    sign.slice(0, 2).forEach((t, k) => text(t, M, y - 24 - k * 12, bold, 10));
    text("Authorised Signatory", M, y - 76);
    text("Service Department", M, y - 88);
    const cw = 268;
    const cx = W - M - cw;
    page.drawRectangle({ x: cx, y: y - 62, width: cw, height: 56, borderColor: RULE, borderWidth: 0.8 });
    page.drawRectangle({ x: cx, y: y - 25, width: cw, height: 19, color: BAND });
    center("For Service & Warranty Related Queries, Please Contact:", cx, cw, y - 19, bold, 9, NAVY);
    text(`Contact Person: ${l.contactName}`, cx + 10, y - 40, bold, 9);
    text(`Mobile Number: ${l.contactMobile}`, cx + 10, y - 54, bold, 9);
    y -= 98;
    page.drawLine({ start: { x: M, y }, end: { x: W - M, y }, thickness: 1, color: NAVY });
    y -= 6;
    page.drawRectangle({ x: M, y: y - note.length * 10 - 8, width: CW, height: note.length * 10 + 8, color: CREAM });
    note.forEach((t, k) => text(t, M + 8, y - 11 - k * 10, font, 8));
  }
  return doc.save();
}
