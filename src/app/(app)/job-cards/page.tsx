import type { Metadata } from "next";
import Link from "@/components/AppLink";
import { ListLayout } from "@/components/ListLayout";
import { ButtonLink, Notice } from "@/components/ui";
import { canDelete } from "@/lib/permissions";
import { fyLabel, fyOptions, INFLOW_CATEGORIES, JOB_CARD_STATUSES, MONTH_FILTER_OPTIONS } from "@/lib/wpr";
import { todayIST } from "@/lib/dates";
import { requireModule } from "@/server/auth/dal";
import { formScope, readSP } from "@/server/common";
import { jobCardColumns, listJobCards } from "@/server/modules/jobCards";
import { deleteJobCardsAction } from "@/server/modules/jobCards.actions";

export const metadata: Metadata = { title: "Job Cards / Vehicle Inflow" };

export default async function JobCardsPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const user = await requireModule("jobCards");
  const sp = await readSP(searchParams);
  const [{ rows, stats, fy, countedStatuses, isDefaultRule }, scope] = await Promise.all([listJobCards(user, sp), formScope(user)]);
  return (
    <ListLayout
      title="Job Cards / Vehicle Inflow"
      description={`${fyLabel(fy)}. Each job card is counted once, in the month of its job card date, under the category of its job type.`}
      path="/job-cards"
      sp={sp}
      exportKey="job-cards"
      newHref="/job-cards/new"
      newLabel="New job card"
      extraActions={
        <ButtonLink href="/workshop-report/imports?source=job-cards" icon="upload">
          Import job cards
        </ButtonLink>
      }
      stats={stats}
      scopeMode={scope.mode}
      scope={scope.options}
      search="Job card, reg. no., frame, customer, advisor"
      date="Job card date"
      selects={[
        { name: "fy", label: "Financial year", options: fyOptions(todayIST()).map((f) => ({ value: f, label: fyLabel(f) })), allLabel: "Current FY" },
        { name: "month", label: "Month", options: MONTH_FILTER_OPTIONS, allLabel: "All months" },
        { name: "category", label: "Inflow category", options: [...INFLOW_CATEGORIES] },
        { name: "status", label: "Status", options: JOB_CARD_STATUSES },
      ]}
      before={
        <Notice kind={isDefaultRule ? "warn" : "info"}>
          Counted in vehicle inflow: <strong>{countedStatuses.join(", ")}</strong>.{" "}
          {isDefaultRule ? "This is the default rule until the owner confirms it" : "Rule set by Super Admin"}
          {user.role === "SUPER_ADMIN" ? (
            <>
              {" "}
              (<Link href="/workshop-report/settings">change</Link>).
            </>
          ) : (
            "."
          )}
        </Notice>
      }
      columns={jobCardColumns}
      rows={rows}
      deleteAction={canDelete(user) ? deleteJobCardsAction : undefined}
      deleteLabel="job cards"
      emptyText="No job cards for these filters. Add one, or import the job card file."
    />
  );
}
