import type { Metadata } from "next";
import Link from "next/link";
import { EntityForm } from "@/components/EntityForm";
import { Badge, Card, Details, Notice, PageHeader, SavedNotice } from "@/components/ui";
import { valuesFrom } from "@/lib/forms";
import { canAccess } from "@/lib/permissions";
import { inflowCategory, monthLabel } from "@/lib/wpr";
import { requireModule } from "@/server/auth/dal";
import { customerTypeOptions, readSP } from "@/server/common";
import { employeeOptions } from "@/server/modules/employees";
import { JOB_CARD_AUTOFILL, jobCardSections } from "@/server/modules/jobCards";
import { updateJobCardAction } from "@/server/modules/jobCards.actions";
import { ensureVisible, nameMaps } from "@/server/scope";
import { getStore } from "@/server/store";
import { wprSettings } from "@/server/wpr/settings";

export const metadata: Metadata = { title: "Job card" };

export default async function JobCardPage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const user = await requireModule("jobCards");
  const { id } = await params;
  const sp = await readSP(searchParams);
  const store = getStore();
  const j = ensureVisible(user, await store.get("jobCards", id));
  const showClaim = !!j.accidentClaimId && canAccess(user, "accident");
  const [names, settings, customerTypes, advisors, technicians, claim] = await Promise.all([
    nameMaps(),
    wprSettings(),
    customerTypeOptions(user),
    employeeOptions(user, "Service Advisor"),
    employeeOptions(user, "Technician"),
    showClaim ? store.get("accidentClaims", j.accidentClaimId!) : Promise.resolve(null),
  ]);
  const counted = settings.countedStatuses.includes(j.status);
  const sections = jobCardSections("edit");
  // an employee who has left still shows on the job cards they worked on
  const keep = (opts: typeof advisors, empId: string | undefined, name: string | undefined) =>
    empId && !opts.some((o) => o.value === empId) ? [...opts, { value: empId, label: `${name} (inactive)`, group: j.branchId }] : opts;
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
      {sp.saved === "acc" ? (
        <Notice kind="success">
          Job card saved. Accident claim {claim ? <Link href={`/accident-claims/${claim.id}`}>{claim.claimNo}</Link> : ""} was created in Accident Claim with the vehicle, customer and policy details.
        </Notice>
      ) : (
        <SavedNotice sp={sp} text="Job card saved." />
      )}
      <div className="stack">
        <Card title="Vehicle inflow">
          <Details
            items={[
              { label: "Status", value: j.status, type: "badge" },
              { label: "Report month", value: monthLabel(j.month, true) },
              { label: "Category", value: inflowCategory(j.jobType) ?? "Not mapped" },
              { label: "Counted in inflow", value: counted ? "Yes" : `No (status ${j.status})` },
              { label: "Service advisor", value: j.serviceAdvisor },
              { label: "Technician", value: j.technician ?? "" },
              { label: "Source", value: j.source === "Upload" ? "File import" : "Entered manually" },
              { label: "Last updated", value: j.updatedAt, type: "timestamp" },
            ]}
          />
          {claim && (
            <p style={{ marginTop: 12 }}>
              Accident claim: <Link href={`/accident-claims/${claim.id}`}>{claim.claimNo}</Link> · <Badge value={claim.status} />
            </p>
          )}
        </Card>
        <Card title="Update job card" description="The status follows the work entered: technician → job complete → invoice → closed.">
          <EntityForm
            sections={sections}
            defaults={{ ...valuesFrom(sections, j), branchId: j.branchId }}
            dynamicOptions={{
              customerType: customerTypes,
              serviceAdvisorId: keep(advisors, j.serviceAdvisorId, j.serviceAdvisor),
              technicianId: keep(technicians, j.technicianId, j.technician),
            }}
            autofill={JOB_CARD_AUTOFILL}
            calc="jobCard"
            action={updateJobCardAction.bind(null, j.id)}
            submitLabel="Save job card"
          />
        </Card>
      </div>
    </>
  );
}
