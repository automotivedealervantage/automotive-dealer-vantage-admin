import type { Metadata } from "next";
import { EntityForm } from "@/components/EntityForm";
import { Card, PageHeader } from "@/components/ui";
import { todayIST } from "@/lib/dates";
import { requireModule } from "@/server/auth/dal";
import { formScope } from "@/server/common";
import { jobCardSections } from "@/server/modules/jobCards";
import { createJobCardAction } from "@/server/modules/jobCards.actions";

export const metadata: Metadata = { title: "New job card" };

export default async function NewJobCardPage() {
  const user = await requireModule("jobCards");
  const scope = await formScope(user);
  return (
    <>
      <PageHeader title="New job card" back={{ href: "/job-cards", label: "Job Cards" }} description="Vehicle inflow entry. The job type decides the report category." />
      <Card>
        <EntityForm
          sections={jobCardSections("create")}
          scope={scope}
          defaults={{ jobCardDate: todayIST(), status: "Open" }}
          action={createJobCardAction}
          submitLabel="Save job card"
          cancelHref="/job-cards"
        />
      </Card>
    </>
  );
}
