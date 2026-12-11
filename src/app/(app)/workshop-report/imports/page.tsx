import type { Metadata } from "next";
import { DataTable } from "@/components/DataTable";
import { SectionTabs } from "@/components/SectionTabs";
import { ButtonLink, Card, PageHeader, Tabs } from "@/components/ui";
import { ImportForm } from "@/components/wpr/ImportForm";
import { canAccess } from "@/lib/permissions";
import type { Column, Row } from "@/lib/table";
import { monthLabel } from "@/lib/wpr";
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
  const recordLabel = spec.key === "jobCards" ? "job cards" : "invoices";

  return (
    <>
      <PageHeader
        title="Workshop imports"
        description="Import the DMS export files for the Workshop Performance Report. Every file is checked first; nothing is saved until you import it."
        actions={
          <ButtonLink href={`/api/wpr-template/${spec.slug}`} icon="download">
            {spec.templateName ? "Excel template" : "Heading template"}
          </ButtonLink>
        }
      />
      <Tabs items={allowed.map((s) => ({ key: s.slug, href: `/workshop-report/imports?source=${s.slug}`, label: s.short }))} active={spec.slug} />
      <SectionTabs
        tabs={[
          {
            key: "import",
            label: "Import file",
            content: (
      <div className="import-layout">
        <div className="stack">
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
