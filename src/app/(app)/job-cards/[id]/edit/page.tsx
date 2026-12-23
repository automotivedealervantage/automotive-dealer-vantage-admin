import type { Metadata } from "next";
import Link from "@/components/AppLink";
import { EntityForm } from "@/components/EntityForm";
import { Badge, Card, Notice, PageHeader } from "@/components/ui";
import { valuesFrom } from "@/lib/forms";
import { requireModule } from "@/server/auth/dal";
import { customerTypeOptions } from "@/server/common";
import { employeeOptions } from "@/server/modules/employees";
import { jobCardCheckAction } from "@/server/modules/vehicleChecks.actions";
import { JOB_CARD_AUTOFILL, jobCardEditable, jobCardSections, workStatusOf } from "@/server/modules/jobCards";
import { updateJobCardAction } from "@/server/modules/jobCards.actions";
import { ensureVisible, nameMaps } from "@/server/scope";
import { getStore } from "@/server/store";

export const metadata: Metadata = { title: "Modify job card" };

export default async function EditJobCardPage({ params }: { params: Promise<{ id: string }> }) {
  const user = await requireModule("jobCards");
  const { id } = await params;
  const j = ensureVisible(user, await getStore().get("jobCards", id));
  const header = (
    <PageHeader
      title={`Modify job card ${j.jobCardNo}`}
      description={
        <>
          <Badge value={j.status} /> · The status follows the work entered: technician → job complete → invoice → closed (vehicle delivered).
        </>
      }
      back={{ href: `/job-cards/${j.id}`, label: `Job card ${j.jobCardNo}` }}
    />
  );
  if (!jobCardEditable(user, j)) {
    return (
      <>
        {header}
        <Notice kind="warn">
          This job card is Closed and can no longer be changed. <Link href={`/job-cards/${j.id}`}>View it</Link>.
        </Notice>
      </>
    );
  }
  const [names, customerTypes, advisors, technicians] = await Promise.all([nameMaps(), customerTypeOptions(user), employeeOptions(user, "Service Advisor"), employeeOptions(user, "Technician")]);
  const sections = jobCardSections("edit");
  // an employee who has left still shows on the job cards they worked on
  const keep = (opts: typeof advisors, empId: string | undefined, name: string | undefined) =>
    empId && !opts.some((o) => o.value === empId) ? [...opts, { value: empId, label: `${name} (inactive)`, group: j.branchId }] : opts;
  return (
    <>
      {header}
      {j.status === "Closed" && <Notice kind="warn">Closed job card: only Super Admin can correct it.</Notice>}
      <Card title={`${names.branch.get(j.branchId) ?? ""} (${names.dealer.get(j.dealerId) ?? ""})`}>
        <EntityForm
          sections={sections}
          defaults={{ ...valuesFrom(sections, j), workStatus: workStatusOf(j), branchId: j.branchId }}
          dynamicOptions={{
            customerType: customerTypes,
            serviceAdvisorId: keep(advisors, j.serviceAdvisorId, j.serviceAdvisor),
            technicianId: keep(technicians, j.technicianId, j.technician),
          }}
          autofill={JOB_CARD_AUTOFILL}
          check={{ fields: ["frameNo", "registrationNo"], action: jobCardCheckAction.bind(null, j.id) }}
          calc="jobCard"
          action={updateJobCardAction.bind(null, j.id)}
          submitLabel="Save job card"
          cancelHref={`/job-cards/${j.id}`}
        />
      </Card>
    </>
  );
}
