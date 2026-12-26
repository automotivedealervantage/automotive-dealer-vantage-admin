import type { Metadata } from "next";
import { RejectionServices } from "@/components/RejectionServices";
import { Card, Details, Notice, PageHeader } from "@/components/ui";
import { requireModule } from "@/server/auth/dal";
import { RuleError } from "@/server/common";
import { idList, noticeDraft } from "@/server/modules/warrantyRejections";
import { IssueForm } from "./IssueForm";

export const metadata: Metadata = { title: "Generate warranty rejection letters" };

/** Review before issue: one vehicle or a batch. Nothing is saved until the user confirms. */
export default async function IssuePage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const user = await requireModule("warrantyRejections");
  const ids = idList((await searchParams).ids);
  const drafts = (
    await Promise.all(
      ids.map((id) =>
        noticeDraft(user, id).catch((e: unknown) => {
          if (e instanceof RuleError) return null;
          throw e;
        }),
      ),
    )
  ).filter((d) => d !== null);
  const first = drafts[0]?.view;
  return (
    <>
      <PageHeader
        title={drafts.length === 1 ? "Generate letter" : `Generate ${drafts.length} letters`}
        description="Check the customer, the full service history and the wording. A letter gets its number and goes to the history only when you issue it."
        back={{ href: "/warranty-rejections", label: "Warranty Rejection" }}
      />
      {drafts.length < ids.length && <Notice kind="warn">{ids.length - drafts.length} selected vehicle(s) could not be opened with your login and were left out.</Notice>}
      {!first ? (
        <Notice kind="warn">Select vehicles in the Warranty Rejection list first.</Notice>
      ) : (
        <div className="stack">
          {/* new key after a reload with other records: old ticks and results never carry over */}
          <IssueForm
            key={ids.join()}
            items={drafts.map((d) => ({
              vehicleId: d.vehicleId,
              reviewed: d.reviewed,
              customerName: d.view.customerName,
              vehicleNo: d.view.registrationNo || d.view.frameNo,
              overdue: d.view.overdueCount,
              existing: d.existing?.letterNo ?? "",
              problem: d.problems.join(" "),
            }))}
          />
          {drafts.map((d) => (
            <details key={d.vehicleId} open={drafts.length === 1} className="card">
              <summary className="card-header" style={{ cursor: "pointer" }}>
                <b>
                  {d.view.customerName} · {d.view.registrationNo || d.view.frameNo} · {d.view.overdueCount} overdue
                </b>
                <span className="text-mute">Service history ▾</span>
              </summary>
              <div className="card-body">
                <Details
                  items={[
                    { label: "Customer", value: d.view.customerName },
                    { label: "Mobile", value: d.view.mobile },
                    { label: "Address", value: d.view.address },
                    { label: "Registration No.", value: d.view.registrationNo },
                    { label: "Frame / Chassis No.", value: d.view.frameNo },
                    { label: "Engine / Motor No.", value: d.view.engineNo },
                    { label: "Model", value: d.view.model },
                    { label: "Sale date", value: d.view.saleDate, type: "date" },
                  ]}
                />
              </div>
              <RejectionServices services={d.view.services} />
            </details>
          ))}
          <Card title="Wording and contact" description="From Settings. N is the number of overdue services of each vehicle.">
            <p>{first.decisionText.replaceAll("{count}", drafts.length === 1 ? String(first.overdueCount) : "N")}</p>
            <p>
              Contact: <b>{first.contactName || "not set"}</b> {first.contactMobile}
            </p>
          </Card>
        </div>
      )}
    </>
  );
}
