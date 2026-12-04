import type { Metadata } from "next";
import { notFound, redirect } from "next/navigation";
import { UploadForm } from "@/components/UploadForm";
import { ButtonLink, Card, PageHeader } from "@/components/ui";
import { uploadSpec } from "@/lib/uploads";
import { requireUser } from "@/server/auth/dal";
import { formScope } from "@/server/common";
import { canUpload } from "@/server/uploads/access";
import { uploadAction } from "@/server/uploads/actions";

export const metadata: Metadata = { title: "Bulk upload" };

export default async function UploadPage({ params }: { params: Promise<{ key: string }> }) {
  const { key } = await params;
  const spec = uploadSpec(key);
  if (!spec) notFound();
  const user = await requireUser();
  if (!canUpload(user, spec)) redirect("/forbidden");
  const scope = await formScope(user);

  return (
    <>
      <PageHeader
        title={spec.title}
        description={spec.description}
        back={{ href: spec.backHref, label: spec.backLabel }}
        actions={
          <ButtonLink href={`/api/upload-template/${spec.key}`} icon="download">
            Download template
          </ButtonLink>
        }
      />
      <div className="stack">
        <UploadForm action={uploadAction.bind(null, spec.key)} scopeMode={scope.mode} scope={scope.options} dealerOnly={spec.scope === "dealer"} />
        <Card title="Columns" description={`Headings are matched ignoring case, spaces and punctuation. Sheet: "${spec.sheetName}" (or the first sheet).`} flush>
          <div className="table-wrap">
            <table className="table">
              <thead>
                <tr>
                  <th>Column</th>
                  <th>Required</th>
                  <th>Format / rule</th>
                </tr>
              </thead>
              <tbody>
                {spec.columns.map((c) => (
                  <tr key={c.key}>
                    <td>
                      <b>{c.label}</b>
                      {c.aliases?.length ? <div className="text-mute" style={{ fontSize: 12 }}>also: {c.aliases.join(", ")}</div> : null}
                    </td>
                    <td>{c.required ? "Yes" : ""}</td>
                    <td>{c.format ?? "Text"}</td>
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
