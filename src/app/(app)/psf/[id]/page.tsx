import type { Metadata } from "next";
import Link from "@/components/AppLink";
import { EntityForm } from "@/components/EntityForm";
import { Badge, Card, Details, Notice, PageHeader } from "@/components/ui";
import { formatTimestamp } from "@/lib/dates";
import { canAccess } from "@/lib/permissions";
import { requireModule } from "@/server/auth/dal";
import { employeeOptions } from "@/server/modules/employees";
import { psfFeedbackSections } from "@/server/modules/psf";
import { updatePsfAction } from "@/server/modules/psf.actions";
import { ensureVisible, nameMaps } from "@/server/scope";
import { getStore } from "@/server/store";

export const metadata: Metadata = { title: "PSF" };

export default async function PsfDetailPage({ params }: { params: Promise<{ id: string }> }) {
  const user = await requireModule("psf");
  const { id } = await params;
  const [p, names, cres] = await Promise.all([getStore().get("psf", id), nameMaps(), employeeOptions(user, "CRE")]);
  const psf = ensureVisible(user, p);
  // CREs of this PSF's branch; the saved one stays listed even if made inactive since
  const creOptions = cres.filter((o) => o.group === psf.branchId);
  if (psf.creId && !creOptions.some((o) => o.value === psf.creId)) creOptions.unshift({ value: psf.creId, label: `${psf.creName} (inactive)` });
  const jobCardLink = canAccess(user, "jobCards") ? <Link href={`/job-cards/${psf.jobCardId}`}>{psf.jobCardNo}</Link> : psf.jobCardNo;
  return (
    <>
      <PageHeader title={psf.psfNo} description={<><Badge value={psf.status} /> {psf.npsCategory ? <Badge value={psf.npsCategory} /> : <Badge value="Not rated" />}</>} back={{ href: "/psf", label: "PSF / NPS" }} />
      {!psf.active && <Notice kind="warn">This PSF is set aside: {psf.inactiveReason}. Its feedback is kept; it is not counted in the month views or NPS until the job card is finally Closed again.</Notice>}
      <div className="stack">
        <Card title="Customer follow-up" description="Rating 0-6 = Detractor, 7-8 = Passive, 9-10 = Promoter (worked out automatically). Only rated PSF count in NPS.">
          <EntityForm
            key={psf.updatedAt} // after saving, the form shows the saved values (e.g. the satisfaction set from the rating)
            sections={psfFeedbackSections}
            defaults={{ rating: psf.rating === null ? "" : String(psf.rating), complaint: psf.complaint, dealerVoice: psf.dealerVoice, creId: psf.creId ?? "", satisfaction: psf.satisfaction ?? "", status: psf.status }}
            dynamicOptions={{ creId: creOptions }}
            action={updatePsfAction.bind(null, psf.id)}
            submitLabel="Save feedback"
          />
        </Card>
        <Card title="Job card details" description="Copied from the job card when it was closed; edit the job card itself to change them.">
          <Details
            items={[
              { label: "Job Card No.", value: jobCardLink },
              { label: "Job Card Date", value: psf.jobCardDate, type: "date" },
              { label: "Closed Date", value: psf.closedDate, type: "date" },
              { label: "Customer Name", value: psf.customerName },
              { label: "Mobile Number", value: psf.customerMobile },
              { label: "Registration No.", value: psf.registrationNo },
              { label: "Frame No.", value: psf.frameNo },
              { label: "Model", value: psf.model },
              { label: "Job Type", value: psf.jobType },
              { label: "Technician Name", value: psf.technician },
              { label: "Service Adviser Name", value: psf.serviceAdvisor },
              { label: "Assigned CRE", value: psf.creName || "Not assigned" },
              { label: "Dealer", value: names.dealer.get(psf.dealerId) },
              { label: "Branch", value: names.branch.get(psf.branchId) },
              { label: "NPS Category", value: psf.npsCategory || "Not rated" },
              { label: "Customer Satisfaction", value: psf.satisfaction || "Not set" },
              { label: "Created", value: `${formatTimestamp(psf.createdAt)} by ${psf.createdBy}` },
              { label: "Last updated", value: `${formatTimestamp(psf.updatedAt)} by ${psf.updatedBy}` },
            ]}
          />
        </Card>
        <Card title="History" description="Every change to the rating, feedback and status." flush>
          <div className="table-wrap">
            <table className="table">
              <thead>
                <tr>
                  <th>When</th>
                  <th>By</th>
                  <th>Changes</th>
                </tr>
              </thead>
              <tbody>
                {[...psf.history].reverse().map((h, i) => (
                  <tr key={`${h.at}-${i}`}>
                    <td>{formatTimestamp(h.at)}</td>
                    <td>{h.by}</td>
                    <td>{h.changes.join("; ")}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </Card>
      </div>
    </>
  );
}
