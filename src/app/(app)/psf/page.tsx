import type { Metadata } from "next";
import { queryString } from "@/components/FilterBar";
import { ListLayout } from "@/components/ListLayout";
import { ButtonLink, Notice, Tabs } from "@/components/ui";
import { monthLabel } from "@/lib/wpr";
import { requireModule } from "@/server/auth/dal";
import { formScope, readSP } from "@/server/common";
import { listPsf, psfColumns, psfFilterOptions, psfMonths } from "@/server/modules/psf";

export const metadata: Metadata = { title: "PSF / NPS" };

/** Post Service Follow-up: Current Month and Previous Month (by job card Closed date) and all history. */
export default async function PsfPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const user = await requireModule("psf");
  const sp = await readSP(searchParams);
  const [list, scope] = await Promise.all([listPsf(user, sp), formScope(user)]);
  const months = psfMonths();
  const keep = { dealer: sp.dealer, branch: sp.branch };
  const { options } = list;
  return (
    <ListLayout
      title="PSF / NPS"
      description="Post Service Follow-up of finally Closed Free and Paid Service job cards. Call the customer, record the 0-10 rating, any complaint and the Dealer Voice, then close the PSF. Months follow the job card Closed date."
      path="/psf"
      sp={sp}
      exportKey="psf"
      extraActions={
        <ButtonLink href={`/print/psf${queryString(sp)}`} icon="printer">
          PDF
        </ButtonLink>
      }
      stats={list.stats}
      before={
        <>
          <Tabs
            active={list.view}
            items={[
              { key: "current", href: `/psf${queryString({ ...keep, view: "current" })}`, label: `Current Month PSF (${monthLabel(months.current, true)})` },
              { key: "previous", href: `/psf${queryString({ ...keep, view: "previous" })}`, label: `Previous Month PSF (${monthLabel(months.previous, true)})` },
              { key: "all", href: `/psf${queryString({ ...keep, view: "all" })}`, label: "All PSF / history" },
            ]}
          />
          {list.view === "all" && <Notice kind="info">All PSF records, including older months. Use Closed month or the Closed date range to look up a period; set-aside PSF (job card reopened or deleted) are listed here with a note.</Notice>}
        </>
      }
      scopeMode={scope.mode}
      scope={scope.options}
      search="PSF no., job card no., customer, mobile, reg. no., CRE"
      date={list.view === "all" ? "Closed date" : undefined}
      selects={[
        ...(list.view === "all"
          ? [
              {
                name: "month",
                label: "Closed month",
                options: Array.from({ length: 24 }, (_, i) => {
                  const d = new Date(Date.UTC(Number(months.current.slice(0, 4)), Number(months.current.slice(5, 7)) - 1 - i, 1));
                  const m = d.toISOString().slice(0, 7);
                  return { value: m, label: monthLabel(m, true) };
                }),
                allLabel: "All months",
              },
            ]
          : []),
        { name: "status", label: "PSF Status", options: psfFilterOptions.statuses },
        { name: "category", label: "NPS Category", options: psfFilterOptions.categories },
        { name: "satisfaction", label: "Customer Satisfaction", options: psfFilterOptions.satisfaction },
        { name: "jobType", label: "Job Type", options: options.jobTypes },
        { name: "model", label: "Model", options: options.models },
        { name: "technician", label: "Technician", options: options.technicians },
        { name: "adviser", label: "Service Adviser", options: options.advisers },
        { name: "cre", label: "CRE", options: options.cres },
      ]}
      hiddenFilters={{ view: list.view }}
      columns={psfColumns}
      rows={list.rows}
      emptyText={list.view === "all" ? "No PSF records yet." : "No PSF for this month yet. A PSF is made when a Free or Paid Service job card is finally Closed."}
    />
  );
}
