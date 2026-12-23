import type { Metadata } from "next";
import { EntityForm } from "@/components/EntityForm";
import { Card, PageHeader } from "@/components/ui";
import { todayIST } from "@/lib/dates";
import type { FieldDef } from "@/lib/forms";
import { requireModule } from "@/server/auth/dal";
import { customerTypeOptions, formScope } from "@/server/common";
import { employeeOptions } from "@/server/modules/employees";
import { jobCardCheckAction } from "@/server/modules/vehicleChecks.actions";
import { JOB_CARD_AUTOFILL, jobCardSections, jobCardSeries } from "@/server/modules/jobCards";
import { createJobCardAction } from "@/server/modules/jobCards.actions";

export const metadata: Metadata = { title: "New job card" };

export default async function NewJobCardPage() {
  const user = await requireModule("jobCards");
  const [scope, customerTypes, advisors, technicians, series] = await Promise.all([
    formScope(user),
    customerTypeOptions(user),
    employeeOptions(user, "Service Advisor"),
    employeeOptions(user, "Technician"),
    jobCardSeries(),
  ]);
  // job card number: typed for a branch's first job card, automatic after that
  const numberField: Record<string, Partial<FieldDef>> = {
    "*": {
      required: true,
      placeholder: "e.g. JC/26-27/0001",
      hint: "First job card of this branch: enter its number. Later job cards are numbered automatically from it.",
    },
  };
  for (const [branchId, next] of series) {
    numberField[branchId] =
      user.role === "SUPER_ADMIN"
        ? { placeholder: `Automatic: ${next}`, hint: `Leave empty for the next number (${next}). Enter a number only to start a new series.` }
        : { readOnly: true, placeholder: `Automatic: ${next}`, hint: "Numbered automatically when you save (next in this branch's series)." };
  }
  return (
    <>
      <PageHeader
        title="New job card"
        back={{ href: "/job-cards", label: "Job Cards" }}
        description="Vehicle inflow entry. Scan the number plate, or type the registration or frame number: the customer and vehicle details fill in. Job type Accident also opens a claim in Accident Claim."
      />
      <Card>
        <EntityForm
          sections={jobCardSections("create")}
          scope={scope}
          dynamicOptions={{ customerType: customerTypes, serviceAdvisorId: advisors, technicianId: technicians }}
          defaults={{ jobCardDate: todayIST() }}
          autofill={JOB_CARD_AUTOFILL}
          plateScan
          check={{ fields: ["frameNo", "registrationNo"], action: jobCardCheckAction.bind(null, "") }}
          branchFields={{ jobCardNo: numberField }}
          calc="jobCard"
          action={createJobCardAction}
          submitLabel="Save job card"
          cancelHref="/job-cards"
        />
      </Card>
    </>
  );
}
