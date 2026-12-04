"use server";

import { revalidatePath } from "next/cache";
import { unstable_rethrow } from "next/navigation";
import type { SessionUser } from "@/lib/permissions";
import { MAX_UPLOAD_BYTES, uploadSpec, type UploadSpec, type UploadState } from "@/lib/uploads";
import { assertCanUpload } from "./access";
import { audit } from "@/server/audit";
import { AccessError, getSessionUser } from "@/server/auth/dal";
import { ScopeError, resolveWriteScope } from "@/server/scope";
import { getStore } from "@/server/store";
import { readUploadSheet, RowError, UploadFileError } from "./excel";
import { PROCESSORS, type UploadContext } from "./processors";

async function uploadScope(user: SessionUser, spec: UploadSpec, formData: FormData): Promise<UploadContext> {
  const dealerId = String(formData.get("dealerId") ?? "");
  const branchId = String(formData.get("branchId") ?? "");
  if (spec.scope === "branch") {
    const { dealer, branch } = await resolveWriteScope(user, { dealerId, branchId });
    return { user, dealer, branch };
  }
  // Dealer-wide (RTO): vehicles are found by chassis in the dealer (a branch user only in their branch).
  const id = user.role === "SUPER_ADMIN" ? dealerId : user.dealerId ?? "";
  if (!id) throw new ScopeError("Select a dealer.");
  const dealer = await getStore().get("dealers", id);
  if (!dealer || !dealer.active) throw new ScopeError("Selected dealer is not active.");
  return { user, dealer, branch: null };
}

export async function uploadAction(key: string, _prev: UploadState, formData: FormData): Promise<UploadState> {
  const spec = uploadSpec(key);
  if (!spec) return { error: "Unknown upload." };
  const file = formData.get("file");
  const fileName = file instanceof File ? file.name : undefined;
  try {
    const user = assertCanUpload(await getSessionUser(), spec);
    if (!(file instanceof File) || !file.size) return { error: "Select the Excel (.xlsx) file to upload." };
    if (!/\.xlsx$/i.test(file.name)) return { error: "Only .xlsx Excel files are supported. Download the template and use it.", fileName };
    if (file.size > MAX_UPLOAD_BYTES) return { error: "The file can be at most 5 MB.", fileName };

    const ctx = await uploadScope(user, spec, formData);
    const rows = await readUploadSheet(await file.arrayBuffer(), spec);
    const results = await PROCESSORS[spec.key](rows, ctx);

    const count = (s: string) => results.filter((r) => r.status === s).length;
    const summary = { total: results.length, added: count("Added"), updated: count("Updated"), skipped: count("Skipped"), failed: count("Failed") };
    const saved = summary.added + summary.updated;
    const blocked = spec.allOrNothing && summary.failed > 0;

    await audit(
      user,
      "import",
      spec.title,
      spec.key,
      `${fileName ?? "file"}: ${summary.total} row(s); ${blocked ? "nothing saved (errors)" : `${summary.added} added, ${summary.updated} updated, ${summary.skipped} skipped, ${summary.failed} failed`}`,
      { dealerId: ctx.dealer.id, branchId: ctx.branch?.id ?? "" },
    );
    if (saved && !blocked) revalidatePath("/", "layout");

    if (blocked) {
      return { ok: false, error: `Upload stopped: ${summary.failed} row(s) have errors, so nothing was saved. Fix them and upload the file again.`, fileName, results, summary: { ...summary, added: 0, updated: 0 } };
    }
    const message = saved
      ? `${spec.title} complete: ${summary.added} added, ${summary.updated} updated, ${summary.skipped} skipped, ${summary.failed} failed.`
      : `Nothing was saved: ${summary.skipped} skipped, ${summary.failed} failed.`;
    return { ok: saved > 0, message: saved ? message : undefined, error: saved ? undefined : message, fileName, results, summary };
  } catch (e) {
    unstable_rethrow(e);
    if (e instanceof AccessError || e instanceof ScopeError || e instanceof UploadFileError || e instanceof RowError) return { error: e.message, fileName };
    console.error(e);
    return { error: "The upload could not be completed. Please try again.", fileName };
  }
}
