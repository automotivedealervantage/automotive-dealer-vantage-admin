import type { Metadata } from "next";
import { DataTable } from "@/components/DataTable";
import { SectionTabs } from "@/components/SectionTabs";
import { FilterBar } from "@/components/FilterBar";
import { ButtonLink, Card, Notice, PageHeader, Tabs } from "@/components/ui";
import { todayIST } from "@/lib/dates";
import { ImportForm } from "@/components/wpr/ImportForm";
import { canAccess } from "@/lib/permissions";
import type { Column, Row } from "@/lib/table";
import { monthLabel, monthOf, WORKSHOP_PARTS_MARGIN } from "@/lib/wpr";
import { IMPORT_SPECS, importSpecBySlug } from "@/lib/wpr-import";
import { requireUser } from "@/server/auth/dal";
import { formScope, loadScoped, readSP } from "@/server/common";
import { nameMaps } from "@/server/scope";
import { wprImportAction } from "@/server/wpr/import.actions";
import { redirect } from "next/navigation";

export const metadata: Metadata = { title: "Workshop imports" };

const batchColumns: Column[] = [
  { key: "createdAt", label: "Imported", type: "timestamp" },
  { key: "fileName", label: "File" },
  { key: "status", label: "Status", type: "badge" },
  { key: "months", label: "Months" },
  { key: "where", label: "Branch" },
  { key: "sourceRows", label: "Rows", type: "number" },
  { key: "records", label: "Records", type: "number" },
  { key: "inserted", label: "New", type: "number" },
  { key: "updated", label: "Updated", type: "number" },
  { key: "unchanged", label: "Same", type: "number" },
  { key: "rejected", label: "Rejected", type: "number" },
  { key: "uploadedBy", label: "By" },
];

const counterColumns: Column[] = [
  { key: "docNo", label: "Doc No" },
  { key: "docDate", label: "Doc Date", type: "date" },
  { key: "custName", label: "Customer Name" },
  { key: "partValue", label: "Part Value", type: "money", total: true },
  { key: "lineDisc", label: "Line Discount", type: "money", total: true },
  { key: "partsSale", label: "Taxable Amt (counter parts sale)", type: "money", total: true },
  { key: "profitParts", label: "Profit parts (28%)", type: "money", total: true },
  { key: "hDisc", label: "Header Disc", type: "money", total: true },
  { key: "roundOff", label: "Round Off", type: "money", total: true },
  { key: "netProfit", label: "Net profit contribution", type: "money", total: true },
  { key: "otherCharges", label: "Other Charges", type: "money", total: true },
  { key: "invoiceValue", label: "Invoice Value", type: "money", total: true },
  { key: "lines", label: "Lines", type: "number" },
  { key: "flags", label: "Flags", wrap: true },
  { key: "branch", label: "Branch" },
];

const invoiceColumns: Column[] = [
  { key: "invNo", label: "Inv No." },
  { key: "invDate", label: "Inv Date", type: "date" },
  { key: "jcNo", label: "JC No." },
  { key: "dealerRefNo", label: "Dealer Ref. No." },
  { key: "partsAmt", label: "Parts Amt (parts sale)", type: "money", total: true },
  { key: "profitParts", label: "Profit parts (28%)", type: "money", total: true },
  { key: "labourAmt", label: "Labour Amt", type: "money", total: true },
  { key: "headerDisc", label: "Header Discount", type: "money", total: true },
  { key: "netProfit", label: "Net profit", type: "money", total: true },
  { key: "rndOff", label: "Rnd Off", type: "money", total: true },
  { key: "invAmt", label: "Invoice Amt", type: "money", total: true },
  { key: "lines", label: "Lines", type: "number" },
  { key: "flags", label: "Flags", wrap: true },
  { key: "branch", label: "Branch" },
];

export default async function ImportsPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const user = await requireUser();
  const sp = await readSP(searchParams);
  const allowed = Object.values(IMPORT_SPECS).filter((s) => canAccess(user, s.key === "jobCards" ? "jobCards" : "workshopReport"));
  if (!allowed.length) redirect("/forbidden");
  const spec = allowed.find((s) => s.slug === sp.source) ?? importSpecBySlug(allowed.some((s) => s.key === "workshopInvoice") ? "job-card-invoices" : allowed[0].slug)!;

  const [scope, { rows: batches }, names] = await Promise.all([formScope(user), loadScoped(user, "importBatches"), nameMaps()]);
  const rows: Row[] = batches
    .filter((b) => b.source === spec.key)
    .sort((a, b) => b.createdAt.localeCompare(a.createdAt))
    .slice(0, 100)
    .map((b) => ({
      id: b.id,
      createdAt: b.createdAt,
      fileName: b.fileName,
      status: b.status,
      months: b.months.map((m) => monthLabel(m)).join(", "),
      where: b.branchIds.length === 1 ? names.branch.get(b.branchIds[0]) ?? "—" : `${b.branchIds.length} branches`,
      sourceRows: b.sourceRows,
      records: b.records,
      inserted: b.inserted,
      updated: b.updated,
      unchanged: b.unchanged,
      rejected: b.rejected,
      uploadedBy: b.uploadedBy,
    }));
  // invoice-wise view of the imported job card invoices (one month at a time)
  const invMonth = /^\d{4}-\d{2}$/.test(sp.month ?? "") ? sp.month! : monthOf(todayIST());
  const invoices =
    spec.key === "workshopInvoice"
      ? (await loadScoped(user, "workshopInvoices", sp, { month: invMonth })).rows
          .sort((a, b) => a.invDate.localeCompare(b.invDate) || a.invNo.localeCompare(b.invNo, "en-IN", { numeric: true }))
          .map((w) => ({
            id: w.id,
            invNo: w.invNo,
            invDate: w.invDate,
            jcNo: w.jcNo,
            dealerRefNo: w.dealerRefNo,
            partsAmt: w.partsAmt,
            profitParts: Math.round(w.partsAmt * WORKSHOP_PARTS_MARGIN * 100) / 100,
            labourAmt: w.labourAmt,
            headerDisc: w.headerDisc,
            netProfit: Math.round((Math.round(w.partsAmt * WORKSHOP_PARTS_MARGIN * 100) / 100 + w.labourAmt - w.headerDisc) * 100) / 100,
            rndOff: w.rndOff,
            invAmt: w.invAmt,
            lines: w.lineCount,
            flags: w.flags.join(" · "),
            branch: names.branch.get(w.branchId) ?? "—",
          }))
      : spec.key === "counterInvoice"
        ? (await loadScoped(user, "counterInvoices", sp, { month: invMonth })).rows
            .sort((a, b) => a.docDate.localeCompare(b.docDate) || a.docNo.localeCompare(b.docNo, "en-IN", { numeric: true }))
            .map((c) => {
              const profitParts = Math.round(c.partsSale * WORKSHOP_PARTS_MARGIN * 100) / 100;
              return {
                id: c.id,
                docNo: c.docNo,
                docDate: c.docDate,
                custName: c.custName,
                partValue: c.partValue ?? null,
                lineDisc: c.lineDisc,
                partsSale: c.partsSale,
                profitParts,
                hDisc: c.hDisc,
                roundOff: c.roundOff ?? 0,
                netProfit: Math.round((profitParts - c.hDisc - (c.roundOff ?? 0)) * 100) / 100,
                otherCharges: c.otherCharges,
                invoiceValue: c.invoiceValue,
                lines: c.lineCount,
                flags: c.flags.join(" · "),
                branch: names.branch.get(c.branchId) ?? "—",
              };
            })
        : null;
  const recordLabel = spec.key === "jobCards" ? "job cards" : "invoices";

  return (
    <>
      <PageHeader
        title="Workshop imports"
        description={`Import the DMS export files for the Workshop Performance Report. Every file is checked first; nothing is saved until you import it.${spec.reportCode ? ` This tab takes TVS DMS report ${spec.reportCode}.` : ""}`}
        actions={
          <ButtonLink href={`/api/wpr-template/${spec.slug}`} icon="download">
            {spec.templateName ? "Excel template" : "Heading template"}
          </ButtonLink>
        }
      />
      <Tabs items={allowed.map((s) => ({ key: s.slug, href: `/workshop-report/imports?source=${s.slug}`, label: s.short }))} active={spec.slug} />
      <SectionTabs
        initial={sp.tab}
        tabs={[
          {
            key: "import",
            label: "Import file",
            content: (
      <div className="import-layout">
        <div className="stack">
          {spec.reportCode && <Notice>In the TVS DMS, run report <b>{spec.reportCode}</b> ({spec.key === "counterInvoice" ? "Counter / Direct Parts Invoice" : "Job Card Invoice"}), export it to Excel and upload the file here as it is.</Notice>}
          <Card title={spec.title} description={spec.description}>
            <ImportForm
              key={spec.key}
              action={wprImportAction.bind(null, spec.key)}
              needsBranch={spec.scope === "branch"}
              scopeMode={scope.mode}
              scope={scope.options}
              referenceLabel={spec.reference}
              recordLabel={recordLabel}
            />
          </Card>
        </div>
        <Card title="Expected headings">
          <ul className="heading-list">
            {spec.columns.map((c) => (
              <li key={c.key}>
                <code>{c.label}</code>
                {c.required && <span className="req">required</span>}
                {c.note && <small>{c.note}</small>}
              </li>
            ))}
          </ul>
          {spec.scope === "mapped" && (
            <p className="field-hint">Each DEALER_ID / BRANCH_ID pair must be set on its branch by Super Admin (Branches → TVS dealer / branch ID).</p>
          )}
        </Card>
      </div>
            ),
          },
          invoices && {
            key: "invoices",
            label: "Invoices",
            count: invoices.length,
            content: (
          <Card title={`${spec.key === "counterInvoice" ? "Counter" : "Job card"} invoices, ${monthLabel(invMonth, true)}`} description="Every imported invoice with its source values. Totals reconcile with the Workshop Performance Report for the month." flush>
            <FilterBar action="/workshop-report/imports" sp={sp} scopeMode={scope.mode} scope={scope.options} hidden={{ source: spec.slug }} inputs={[{ name: "month", label: "Invoice month", type: "month", value: invMonth }]} />
            <DataTable columns={spec.key === "counterInvoice" ? counterColumns : invoiceColumns} rows={invoices} emptyTitle="No invoices" emptyText="No invoices imported for this month." initialPageSize={25} />
          </Card>
            ),
          },
          {
            key: "history",
            label: "Import history",
            count: rows.length,
            content: (
          <Card title="Import history" description="Every import is kept with its file fingerprint, counts and who imported it." flush>
            <DataTable columns={batchColumns} rows={rows} emptyTitle="No imports yet" emptyText="Imported files will be listed here." initialPageSize={10} />
          </Card>
            ),
          },
        ]}
      />
    </>
  );
}
