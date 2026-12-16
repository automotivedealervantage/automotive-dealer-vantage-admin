import ExcelJS from "exceljs";
import { NextResponse, type NextRequest } from "next/server";
import { DUE_SERVICE_SPEC } from "@/lib/dueServiceUpload";
import { uploadSpec } from "@/lib/uploads";
import { getSessionUser } from "@/server/auth/dal";
import { canUpload } from "@/server/uploads/access";

export const dynamic = "force-dynamic";

/** Blank upload template: the exact headings on the upload sheet, plus an instructions sheet. */
export async function GET(_request: NextRequest, { params }: { params: Promise<{ key: string }> }) {
  const { key } = await params;
  const user = await getSessionUser();
  if (!user) return NextResponse.json({ error: "Not logged in" }, { status: 401 });
  const spec = key === DUE_SERVICE_SPEC.key ? DUE_SERVICE_SPEC : uploadSpec(key);
  if (!spec) return NextResponse.json({ error: "Not found" }, { status: 404 });
  if (!canUpload(user, spec)) return NextResponse.json({ error: "Forbidden" }, { status: 403 });

  const wb = new ExcelJS.Workbook();
  wb.creator = "ADV DMS";
  const sheet = wb.addWorksheet(spec.sheetName, { views: [{ state: "frozen", ySplit: 1 }] });
  sheet.columns = spec.columns.map((c) => ({ header: c.label, key: c.key, width: Math.max(14, c.label.length + 4), style: { alignment: { horizontal: "center", vertical: "middle" } } }));
  const head = sheet.getRow(1);
  head.font = { bold: true, color: { argb: "FFFFFFFF" } };
  head.fill = { type: "pattern", pattern: "solid", fgColor: { argb: "FF1D4ED8" } };
  spec.columns.forEach((c, i) => {
    if (c.format?.startsWith("Date")) sheet.getColumn(i + 1).numFmt = "dd-mm-yyyy";
  });

  const info = wb.addWorksheet("Instructions");
  info.columns = [
    { header: "Column", key: "label", width: 28 },
    { header: "Required", key: "required", width: 12 },
    { header: "Format / rule", key: "format", width: 70 },
    { header: "Also accepted headings", key: "aliases", width: 50 },
  ];
  info.getRow(1).font = { bold: true };
  for (const c of spec.columns) {
    info.addRow({ label: c.label, required: c.required ? "Yes" : "", format: c.format ?? "Text", aliases: (c.aliases ?? []).join(", ") });
  }
  info.addRow({});
  info.addRow({ label: "About this upload", format: spec.description });
  info.addRow({ label: "Limits", format: "Fill the first sheet from row 2. Maximum 2,000 rows and 4 MB per file. Only .xlsx files." });

  const buffer = await wb.xlsx.writeBuffer();
  return new NextResponse(new Uint8Array(buffer as ArrayBuffer), {
    headers: {
      "Content-Type": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
      "Content-Disposition": `attachment; filename="ADV-${spec.key}-upload-template.xlsx"`,
      "Cache-Control": "no-store",
    },
  });
}
