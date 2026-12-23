import "server-only";
import { PDFDocument, rgb, StandardFonts, type PDFFont, type PDFPage } from "pdf-lib";
import { monthName } from "@/lib/attendance";
import { formatDate, formatTimestamp } from "@/lib/dates";
import type { SalarySlip } from "@/lib/types";

/** Standard PDF fonts cannot print the rupee sign; "Rs." is used instead. */
const rs = (n: number) => `Rs. ${n.toLocaleString("en-IN", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
export const plain = (s: string) => s.replace(/[^\x20-\x7E]/g, (c) => (c === "–" || c === "—" ? "-" : c === "₹" ? "Rs." : c === "·" ? "-" : "")).trim();

const NAVY = rgb(0.055, 0.118, 0.2);
const INK = rgb(0.09, 0.13, 0.18);
const MUTE = rgb(0.42, 0.46, 0.53);
const LINE = rgb(0.85, 0.87, 0.9);
const GREEN = rgb(0.08, 0.5, 0.24);
const GREEN_BG = rgb(0.91, 0.965, 0.93);

/**
 * Simple monthly salary slip (A4). Only fixed salary, attendance counts,
 * deduction, weekly off work, incentive, advance and net salary: no Basic / HRA / PF / ESI / TDS or other heads.
 * Built on the server from the finalised snapshot.
 */
export async function salarySlipPdf(slip: SalarySlip): Promise<Uint8Array> {
  const doc = await PDFDocument.create();
  doc.setTitle(`Salary slip ${slip.employeeCode} ${slip.month}`);
  doc.setAuthor("Automotive Dealer Vantage DMS");
  doc.setCreator("ADV DMS");
  const page = doc.addPage([595.28, 841.89]);
  const font = await doc.embedFont(StandardFonts.Helvetica);
  const bold = await doc.embedFont(StandardFonts.HelveticaBold);
  const W = page.getWidth();
  const M = 48;
  let y = 841.89 - M;

  const text = (p: PDFPage, s: string, x: number, yy: number, f: PDFFont, size: number, color = INK) => p.drawText(plain(s), { x, y: yy, size, font: f, color });
  const right = (s: string, xr: number, yy: number, f: PDFFont, size: number, color = INK) => text(page, s, xr - f.widthOfTextAtSize(plain(s), size), yy, f, size, color);

  // header band
  page.drawRectangle({ x: 0, y: y - 54, width: W, height: 54 + M, color: NAVY });
  text(page, "AUTOMOTIVE DEALER VANTAGE", M, y - 6, bold, 10, rgb(0.75, 0.82, 0.92));
  text(page, "Salary Slip", M, y - 30, bold, 22, rgb(1, 1, 1));
  right(monthName(slip.month), W - M, y - 30, bold, 14, rgb(1, 1, 1));
  y -= 86;

  text(page, `${slip.dealerName} - ${slip.branchName}`, M, y, bold, 12);
  y -= 26;

  const section = (title: string) => {
    text(page, title.toUpperCase(), M, y, bold, 9.5, MUTE);
    y -= 8;
    page.drawLine({ start: { x: M, y }, end: { x: W - M, y }, thickness: 0.8, color: LINE });
    y -= 16;
  };
  const pair = (label: string, value: string, x: number, colW: number) => {
    text(page, label, x, y, font, 10, MUTE);
    right(value || "-", x + colW, y, bold, 10.5);
  };

  section("Employee details");
  const colW = (W - 2 * M - 30) / 2;
  const left = [
    ["Employee name", slip.employeeName],
    ["Employee ID", slip.employeeCode],
    ["Mobile number", slip.mobile],
    ["Designation", slip.designation],
  ];
  const rightCol = [
    ["Department", slip.department],
    ["Dealer", slip.dealerName],
    ["Branch", slip.branchName],
    ["Salary month", monthName(slip.month)],
  ];
  for (let i = 0; i < left.length; i++) {
    pair(left[i][0], left[i][1], M, colW);
    pair(rightCol[i][0], rightCol[i][1], M + colW + 30, colW);
    y -= 18;
  }
  y -= 14;

  section("Attendance and salary summary");
  const rows: [string, string][] = [
    ["Monthly fixed salary", rs(slip.monthlySalary)],
    ["Calendar days", String(slip.calendarDays)],
    ["Weekly off days", String(slip.weeklyOffDays)],
    ["Actual working days", String(slip.workingDays)],
    ["Present days", String(slip.presentDays)],
    ["Leave days", String(slip.leaveDays)],
    ["Half days", String(slip.halfDays)],
    ["Absent days", String(slip.absentDays)],
    ...(slip.notJoinedDays ? ([["Working days before joining", String(slip.notJoinedDays)]] as [string, string][]) : []),
    ...(slip.markedOffDays ? ([["Extra weekly off (paid)", String(slip.markedOffDays)]] as [string, string][]) : []),
    ["Deduction days", String(slip.deductionDays)],
    ["Per day salary", `Rs. ${slip.perDaySalary.toFixed(4)}`],
    ["Total deduction", rs(slip.deductionAmount)],
    ...(slip.weeklyOffPay ? ([[`Weekly off worked (${slip.weeklyOffWorkedDays} day)`, `+ ${rs(slip.weeklyOffPay)}`]] as [string, string][]) : []),
    ...(slip.incentiveAmount ? ([["Incentive", `+ ${rs(slip.incentiveAmount)}`]] as [string, string][]) : []),
    ...(slip.advanceAmount ? ([["Advance taken", `- ${rs(slip.advanceAmount)}`]] as [string, string][]) : []),
  ];
  const below = rows.length > 15 ? 10 : 13; // the longest slip still fits one page
  for (const [label, value] of rows) {
    text(page, label, M, y, font, 11);
    right(value, W - M, y, bold, 11);
    y -= 7;
    page.drawLine({ start: { x: M, y }, end: { x: W - M, y }, thickness: 0.5, color: LINE });
    y -= below;
  }
  y -= 10;
  page.drawRectangle({ x: M, y: y - 12, width: W - 2 * M, height: 32, color: GREEN_BG });
  text(page, "Net salary", M + 12, y, bold, 14, GREEN);
  right(rs(slip.netSalary), W - M - 12, y, bold, 14, GREEN);
  y -= 46;

  const notes = [
    `Actual working days = calendar days - weekly off days. Per day salary = monthly salary / actual working days.`,
    `Deduction days = leave + absent + half days x 0.5${slip.notJoinedDays ? " + working days before joining" : ""}. Weekly off is paid. Net salary = monthly salary - total deduction + weekly off work + incentive - advance.`,
    ...(slip.incentives?.length ? [`Incentive: ${slip.incentives.map((x) => `${x.label} ${rs(x.amount)}`).join(", ")}.`] : []),
    ...(slip.advances?.length ? [`Advance: ${slip.advances.map((x) => `${x.label} ${rs(x.amount)}`).join(", ")}.`] : []),
    `Weekly off dates: ${slip.weeklyOffDates.length ? slip.weeklyOffDates.map((d) => formatDate(d).slice(0, 6)).join(", ") : "none"}.`,
    `Finalised ${formatTimestamp(slip.finalizedAt)} IST by ${slip.finalizedBy}. Formula ${slip.formulaVersion}. Computer-generated slip; no signature required.`,
  ];
  for (const n of notes) {
    for (const line of wrap(plain(n), font, 8.5, W - 2 * M)) {
      text(page, line, M, y, font, 8.5, MUTE);
      y -= 12;
    }
    y -= 2;
  }
  return doc.save();
}

export function wrap(s: string, font: PDFFont, size: number, width: number): string[] {
  const words = s.split(" ");
  const lines: string[] = [];
  let line = "";
  for (const w of words) {
    const next = line ? `${line} ${w}` : w;
    if (font.widthOfTextAtSize(next, size) > width && line) {
      lines.push(line);
      line = w;
    } else line = next;
  }
  if (line) lines.push(line);
  return lines;
}

export function pdfResponse(bytes: Uint8Array, filename: string): Response {
  return new Response(new Uint8Array(bytes), {
    headers: {
      "Content-Type": "application/pdf",
      "Content-Disposition": `inline; filename="${filename.replace(/[^A-Za-z0-9._-]/g, "_")}"`,
      // employee salary data: never stored by the browser, a proxy or the service worker
      "Cache-Control": "private, no-store, max-age=0",
      Pragma: "no-cache",
    },
  });
}
