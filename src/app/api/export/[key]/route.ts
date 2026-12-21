import ExcelJS from "exceljs";
import { NextResponse, type NextRequest } from "next/server";
import { isValidDate, isValidDateTime, todayIST } from "@/lib/dates";
import { canAccess } from "@/lib/permissions";
import type { Column } from "@/lib/table";
import { getSessionUser } from "@/server/auth/dal";
import { audit } from "@/server/audit";
import type { SP } from "@/server/common";
import { EXPORTS } from "@/server/exports";

export const dynamic = "force-dynamic";

const MAX_ROWS = 50_000;

function cellValue(col: Column, value: unknown): string | number | Date | null {
  if (value === null || value === undefined || value === "") return null;
  switch (col.type) {
    case "money":
    case "number":
    case "days":
      return Number(value);
    case "date":
      return isValidDate(String(value).slice(0, 10)) ? new Date(`${String(value).slice(0, 10)}T00:00:00Z`) : String(value);
    case "datetime":
      return isValidDateTime(String(value).slice(0, 16)) ? new Date(`${String(value).slice(0, 16)}:00Z`) : String(value);
    case "timestamp": {
      // stored in UTC; show in IST
      const t = Date.parse(String(value));
      return Number.isNaN(t) ? String(value) : new Date(t + 330 * 60_000);
    }
    default:
      return String(value);
  }
}

export async function GET(request: NextRequest, { params }: { params: Promise<{ key: string }> }) {
  const { key } = await params;
  const user = await getSessionUser();
  if (!user) return NextResponse.json({ error: "Not logged in" }, { status: 401 });
  const def = Object.prototype.hasOwnProperty.call(EXPORTS, key) ? EXPORTS[key] : undefined;
  if (!def) return NextResponse.json({ error: "Unknown export" }, { status: 404 });
  if (!canAccess(user, def.module)) return NextResponse.json({ error: "You do not have access to this export" }, { status: 403 });

  const sp: SP = {};
  request.nextUrl.searchParams.forEach((v, k) => {
    if (v.length <= 200) sp[k] = v.trim();
  });
  const rows = (await def.rows(user, sp)).slice(0, MAX_ROWS);
  const columns = (typeof def.columns === "function" ? def.columns(user, sp) : def.columns).filter((c) => !c.screenOnly);

  const wb = new ExcelJS.Workbook();
  wb.creator = "ADV DMS";
  wb.created = new Date();
  const ws = wb.addWorksheet(def.title.slice(0, 31), { views: [{ state: "frozen", ySplit: 1 }] });
  ws.columns = columns.map((c) => ({
    header: c.label,
    key: c.key,
    width: Math.min(45, Math.max(12, c.label.length + 4, c.type === "datetime" || c.type === "timestamp" ? 20 : 0, c.wrap ? 40 : 0)),
    style:
      c.type === "money"
        ? { numFmt: "#,##0.00" }
        : c.type === "date"
          ? { numFmt: "dd-mmm-yyyy" }
          : c.type === "datetime" || c.type === "timestamp"
            ? { numFmt: "dd-mmm-yyyy hh:mm" }
            : {},
  }));
  for (const r of rows) {
    ws.addRow(Object.fromEntries(columns.map((c) => [c.key, cellValue(c, r[c.key])])));
  }
  const header = ws.getRow(1);
  header.font = { bold: true, color: { argb: "FFFFFFFF" } };
  header.fill = { type: "pattern", pattern: "solid", fgColor: { argb: "FF0B2545" } };
  header.alignment = { horizontal: "center", vertical: "middle" };
  ws.autoFilter = { from: { row: 1, column: 1 }, to: { row: 1, column: columns.length } };

  const totals = columns.filter((c) => c.total);
  if (totals.length && rows.length) {
    const last = rows.length + 1;
    const totalRow = ws.addRow(
      Object.fromEntries(
        columns.map((c, i) => {
          if (c.total) {
            const letter = ws.getColumn(i + 1).letter;
            return [c.key, { formula: `SUBTOTAL(9,${letter}2:${letter}${last})` }];
          }
          return [c.key, i === 0 ? "Total" : null];
        }),
      ),
    );
    totalRow.font = { bold: true };
  }

  // every data cell centred (client rule for all sheets); long text columns also wrap
  ws.eachRow((row, n) => {
    if (n === 1) return;
    row.eachCell({ includeEmpty: true }, (cell, col) => {
      cell.alignment = { horizontal: "center", vertical: "middle", wrapText: !!columns[col - 1]?.wrap };
    });
  });

  if (def.info) {
    const sheet = wb.addWorksheet("Report info");
    sheet.columns = [{ width: 22 }, { width: 60 }];
    sheet.addRows(await def.info(user, sp));
  }

  const buffer = await wb.xlsx.writeBuffer();
  await audit(user, "export", def.title, key, `Exported ${rows.length} row(s) of ${def.title}`);
  const filename = `ADV-${key}-${todayIST()}.xlsx`;
  return new NextResponse(new Uint8Array(buffer as ArrayBuffer), {
    headers: {
      "Content-Type": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
      "Content-Disposition": `attachment; filename="${filename}"`,
      "Cache-Control": "no-store",
    },
  });
}
