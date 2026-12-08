import type { Metadata } from "next";
import { EntityForm } from "@/components/EntityForm";
import { Badge, Card, Details, PageHeader, SavedNotice } from "@/components/ui";
import { valuesFrom } from "@/lib/forms";
import { inflowCategory, monthLabel } from "@/lib/wpr";
import { requireModule } from "@/server/auth/dal";
import { readSP } from "@/server/common";
import { jobCardSections } from "@/server/modules/jobCards";
import { updateJobCardAction } from "@/server/modules/jobCards.actions";
import { ensureVisible, nameMaps } from "@/server/scope";
import { getStore } from "@/server/store";
import { wprSettings } from "@/server/wpr/settings";

export const metadata: Metadata = { title: "Job card" };

export default async function JobCardPage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const user = await requireModule("jobCards");
  const { id } = await params;
  const sp = await readSP(searchParams);
  const j = ensureVisible(user, await getStore().get("jobCards", id));
  const [names, settings] = await Promise.all([nameMaps(), wprSettings()]);
  const counted = settings.countedStatuses.includes(j.status);
  const sections = jobCardSections("edit");
  return (
    <>
      <PageHeader
        title={`Job card ${j.jobCardNo}`}
        description={
          <>
            <Badge value={j.status} /> <Badge value={inflowCategory(j.jobType) ?? "Not mapped"} /> · {names.branch.get(j.branchId)} ({names.dealer.get(j.dealerId)})
          </>
        }
        back={{ href: "/job-cards", label: "Job Cards" }}
      />
      <SavedNotice sp={sp} text="Job card saved." />
      <div className="stack">
        <Card title="Vehicle inflow">
          <Details
            items={[
              { label: "Report month", value: monthLabel(j.month, true) },
              { label: "Category", value: inflowCategory(j.jobType) ?? "Not mapped" },
              { label: "Counted in inflow", value: counted ? "Yes" : `No (status ${j.status})` },
              { label: "Source", value: j.source === "Upload" ? "File import" : "Entered manually" },
              { label: "Created", value: j.createdAt, type: "timestamp" },
              { label: "Last updated", value: j.updatedAt, type: "timestamp" },
            ]}
          />
        </Card>
        <Card title="Update job card">
          <EntityForm sections={sections} defaults={{ ...valuesFrom(sections, j), branchId: j.branchId }} action={updateJobCardAction.bind(null, j.id)} submitLabel="Save job card" />
        </Card>
      </div>
    </>
  );
}
