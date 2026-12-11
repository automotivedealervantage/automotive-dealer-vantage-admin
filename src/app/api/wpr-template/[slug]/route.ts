import ExcelJS from "exceljs";
import { NextResponse, type NextRequest } from "next/server";
import { canAccess } from "@/lib/permissions";
import { importSpecBySlug, type ImportSpec } from "@/lib/wpr-import";
import { getSessionUser } from "@/server/auth/dal";

export const dynamic = "force-dynamic";

/** Columns kept as text, so Excel does not change a pasted date or reference. */
const TEXT_KEYS = new Set(["dealerCode", "branchCode", "invNo", "docNo", "invDate", "docDate", "jcNo", "customerId"]);

/** Blank sheet with the exact source headings of a workshop import (for checking an export). */
export async function GET(_request: NextRequest, { params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params;
  const user = await getSessionUser();
  if (!user) return NextResponse.json({ error: "Not logged in" }, { status: 401 });
  const spec = importSpecBySlug(slug);
  if (!spec) return NextResponse.json({ error: "Not found" }, { status: 404 });
  if (!canAccess(user, spec.key === "jobCards" ? "jobCards" : "workshopReport")) return NextResponse.json({ error: "Forbidden" }, { status: 403 });

  const wb = new ExcelJS.Workbook();
  wb.creator = "ADV DMS";
  const sheet = wb.addWorksheet(spec.templateName ? "Sheet1" : spec.short, { views: [{ state: "frozen", ySplit: 1 }] });
  sheet.columns = spec.columns.map((c) => ({ header: c.label, key: c.key, width: Math.max(12, c.label.length + 4), style: { alignment: { horizontal: "center", vertical: "middle" }, ...(spec.templateName && TEXT_KEYS.has(c.key) ? { numFmt: "@" } : {}) } }));
  sheet.getRow(1).font = { bold: true };
  // the DMS invoice templates hold only the headings, like the export itself
  if (!spec.templateName) addAbout(wb, spec);
  const buffer = await wb.xlsx.writeBuffer();
  return new NextResponse(new Uint8Array(buffer as ArrayBuffer), {
    headers: {
      "Content-Type": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
      "Content-Disposition": `attachment; filename="${spec.templateName ?? `ADV-${spec.slug}-headings`}.xlsx"`,
      "Cache-Control": "no-store",
    },
  });
}

function addAbout(wb: ExcelJS.Workbook, spec: ImportSpec) {
  const info = wb.addWorksheet("About");
  info.columns = [
    { header: "Heading", key: "label", width: 22 },
    { header: "Required", key: "required", width: 10 },
    { header: "Use", key: "note", width: 60 },
  ];
  info.getRow(1).font = { bold: true };
  for (const c of spec.columns) info.addRow({ label: c.label, required: c.required ? "Yes" : "", note: c.note ?? "" });
  info.addRow({});
  info.addRow({ label: "About", note: spec.description });
}
