import type { Metadata } from "next";
import { DueServiceUpload } from "@/components/DueServiceUpload";
import { ButtonLink, Card, PageHeader } from "@/components/ui";
import { DUE_SERVICE_SPEC } from "@/lib/dueServiceUpload";
import { requireModule } from "@/server/auth/dal";
import { formScope } from "@/server/common";
import { dueServiceUpdateAction } from "@/server/uploads/dueService.actions";

export const metadata: Metadata = { title: DUE_SERVICE_SPEC.title };

export default async function BulkDueServicePage() {
  const user = await requireModule("serviceTracker");
  const scope = await formScope(user);
  return (
    <>
      <PageHeader
        title={DUE_SERVICE_SPEC.title}
        description={DUE_SERVICE_SPEC.description}
        back={{ href: DUE_SERVICE_SPEC.backHref, label: DUE_SERVICE_SPEC.backLabel }}
        actions={
          <ButtonLink href={`/api/upload-template/${DUE_SERVICE_SPEC.key}`} icon="download">
            Download template
          </ButtonLink>
        }
      />
      <div className="stack">
        <DueServiceUpload action={dueServiceUpdateAction} scopeMode={scope.mode} scope={scope.options} />
        <Card title="How rows are handled">
          <ul style={{ margin: 0, paddingLeft: 18, lineHeight: 1.7 }}>
            <li>
              <b>Updated:</b> the frame number and the Free / Paid Service match one due service that is not completed.
            </li>
            <li>
              <b>Skipped:</b> vehicle or service not found, already completed, repeated row, or more than one match (check it by hand).
            </li>
            <li>
              <b>Failed:</b> PDI, Accident, Running Repair or any other job type, a blank value, or a wrong date.
            </li>
            <li>Write the service number (4th Paid Service). &quot;Paid Service&quot; alone updates only when one paid service of the vehicle is still open.</li>
          </ul>
        </Card>
      </div>
    </>
  );
}
