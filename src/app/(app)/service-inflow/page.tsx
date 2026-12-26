import type { Metadata } from "next";
import Link from "@/components/AppLink";
import { AutoRefresh } from "@/components/AutoRefresh";
import { DataTable } from "@/components/DataTable";
import { FilterBar, queryString } from "@/components/FilterBar";
import { InflowSummary } from "@/components/InflowSummary";
import { ButtonLink, Card, Empty, Notice, PageHeader, Tabs } from "@/components/ui";
import type { ReactNode } from "react";
import { formatDate, formatTimestamp } from "@/lib/dates";
import { INFLOW_TYPES, METRIC_LABELS, type InflowMetric, type InflowType } from "@/lib/serviceInflow";
import { canAccess } from "@/lib/permissions";
import { requireModule } from "@/server/auth/dal";
import { formScope, readSP } from "@/server/common";
import { buildInflowReport, inflowDetailColumns } from "@/server/modules/serviceInflow";

export const metadata: Metadata = { title: "Service Inflow vs Delivered" };

/**
 * Card that opens on click. Summary and vehicle list share one `name`, so the
 * browser keeps only one of them open at a time.
 */
function Fold({ title, description, actions, open, id, children }: { title: string; description: ReactNode; actions: ReactNode; open: boolean; id?: string; children: ReactNode }) {
  return (
    <details className="card fold-card" name="inflow-sections" open={open} id={id}>
      <summary className="card-header">
        <span className="fold-chevron" aria-hidden="true" />
        <div style={{ flex: 1 }}>
          <h2>{title}</h2>
          <p>{description}</p>
        </div>
        {actions}
      </summary>
      {children}
    </details>
  );
}

export default async function ServiceInflowPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const user = await requireModule("serviceInflow");
  const sp = await readSP(searchParams);
  const [report, scope] = await Promise.all([buildInflowReport(user, sp), formScope(user)]);
  const f = report.filters;
  const base = { dealer: f.dealer, branch: f.branch, model: f.model, from: f.from, to: f.to };
  const pick = { m: f.metric, d: f.date, t: f.type };
  const href = (metric: InflowMetric, date?: string, type?: InflowType) => `/service-inflow${queryString({ ...base, m: metric, d: date, t: type })}#vehicles`;
  const tabHref = (tab?: InflowType) => `/service-inflow${queryString({ ...base, ...pick, tab })}#vehicles`;
  const exportQs = queryString({ ...base, ...pick, tab: f.tab });
  const pickedLabel = f.metric ? `${METRIC_LABELS[f.metric]} · ${f.date ? formatDate(f.date) : "whole range"} · ${f.type ?? "all service types"}` : null;

  return (
    <>
      <AutoRefresh seconds={300} />
      <PageHeader
        title="Service Inflow vs Delivered Details"
        description="Workshop inflow control from Job Cards / Inflow: vehicles reported, delivered (Closed) and still pending, by date and service type. Free Service, Paid Service and Running Repair only. Updates by itself every 5 minutes; reload for the latest."
        actions={
          <>
            {canAccess(user, "workshopReport") && (
              <ButtonLink href="/workshop-report" icon="chart">
                Workshop report
              </ButtonLink>
            )}
            {!report.problem && (
              <ButtonLink href={`/print/service-inflow${exportQs}`} icon="printer">
                Export to PDF
              </ButtonLink>
            )}
          </>
        }
      />
      <Card flush>
        <FilterBar action="/service-inflow" sp={{ ...base }} scopeMode={scope.mode} scope={scope.options} date="Date" selects={[{ name: "model", label: "Model", options: report.models, allLabel: "All models" }]} />
      </Card>
      {report.problem ? (
        <div style={{ marginTop: 16 }}>
          <Notice kind="info">{report.problem}</Notice>
        </div>
      ) : (
        <>
          <p className="fine-print" style={{ margin: "14px 2px 8px" }}>
            Click Summary or Vehicle list to open it.
          </p>
          <Fold
            open={false}
            title="Summary"
            description={`${formatDate(f.from)}${f.to !== f.from ? ` to ${formatDate(f.to)}` : ""} · Generated ${formatTimestamp(report.generatedAt)} IST · Click any figure to see its vehicles.`}
            actions={
              <ButtonLink href={`/api/export/service-inflow-summary${queryString(base)}`} icon="download" size="sm">
                Export summary (Excel)
              </ButtonLink>
            }
          >
            <InflowSummary rows={report.rows} total={report.total} href={href} picked={{ metric: f.metric, date: f.date, type: f.type }} />
          </Fold>
          <div style={{ marginTop: 16 }} />
          <Fold
            id="vehicles"
            open={!!(f.metric || f.tab)}
            title="Details – Vehicle list"
            description={
              pickedLabel ? (
                <>
                  Showing: {pickedLabel}. <Link href={`/service-inflow${queryString(base)}#vehicles`}>Show all vehicles</Link>
                </>
              ) : (
                "All vehicles in the workshop during the range (pending at the start or reported in it). Job age uses the report date; closed job cards use their closed date."
              )
            }
            actions={
              <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
                <ButtonLink href={`/api/export/service-inflow${exportQs}`} icon="download" size="sm">
                  Export to Excel
                </ButtonLink>
                <ButtonLink href={`/print/service-inflow${exportQs}`} icon="printer" size="sm">
                  Export to PDF
                </ButtonLink>
              </div>
            }
          >
            <div style={{ padding: "0 16px" }}>
              <Tabs
                active={f.tab ?? "all"}
                items={[{ key: "all", label: `All (${report.tabCounts.all})`, href: tabHref() }, ...INFLOW_TYPES.map((t) => ({ key: t, label: `${t} (${report.tabCounts[t]})`, href: tabHref(t) }))]}
              />
            </div>
            {report.details.length === 0 ? <Empty title="No vehicles">No job cards match this figure and these filters.</Empty> : <DataTable columns={inflowDetailColumns} rows={report.details} initialPageSize={25} />}
          </Fold>
          <p className="fine-print">
            Delivered = job card status Closed on its closed date. UnAllocated, Allocated, Suspended, Job Complete and Invoiced are pending. Pending at end of day = opening + new − delivered. Same day delivery % = same
            day in &amp; out ÷ new reported × 100 (0.00% when nothing was reported). Cancelled job cards appear in the vehicle list with their status but are not counted in the summary. PDI, Accident and other job types
            are not part of this report.
          </p>
        </>
      )}
    </>
  );
}
