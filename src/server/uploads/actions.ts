"use server";

import { revalidatePath } from "next/cache";
import { unstable_rethrow } from "next/navigation";
import type { SessionUser } from "@/lib/permissions";
import { MAX_UPLOAD_BYTES, uploadSpec, type UploadSpec, type UploadState } from "@/lib/uploads";
import { assertCanUpload } from "./access";
import { alertGate } from "@/server/alertGate";
import { RuleError } from "@/server/common";
import { audit } from "@/server/audit";
import { AccessError, getSessionUser } from "@/server/auth/dal";
import { ScopeError, resolveWriteScope } from "@/server/scope";
import { getStore } from "@/server/store";
import { readUploadSheet, RowError, text, UploadFileError } from "./excel";
import { PROCESSORS, type UploadContext } from "./processors";
import { normalizeFrame } from "@/lib/format";

/** Uploads whose rows belong to a vehicle (claims and employees do not). */
const VEHICLE_UPLOADS = new Set<string>(["pdi", "rto", "accident", "service"]);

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
    // vehicles in the file with active alerts: one reason is needed before the upload is processed
    const refs = VEHICLE_UPLOADS.has(spec.key) ? rows.map((r) => ({ row: r.row, frameNo: normalizeFrame(text(r.get("chassisNo"), 60) || text(r.get("frameNo"), 60)), registrationNo: text(r.get("registrationNo"), 20) })) : [];
    const gate = await alertGate(user, formData, { dealerId: ctx.dealer.id, refs, module: `Bulk upload: ${spec.title}`, action: "New Entry" });
    if (gate.block) return { alertGate: gate.block, fileName };
    const results = await gate.commit(
      () => PROCESSORS[spec.key](rows, ctx),
      (all, frameNo) => {
        const inFile = new Set(refs.filter((r) => r.frameNo === frameNo).map((r) => r.row));
        const saved = all.find((r) => inFile.has(r.row) && (r.status === "Added" || r.status === "Updated"));
        return saved ? { id: `${fileName ?? "file"}, row ${saved.row}` } : null;
      },
    );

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
    if (e instanceof AccessError || e instanceof ScopeError || e instanceof UploadFileError || e instanceof RowError || e instanceof RuleError) return { error: e.message, fileName };
    console.error(e);
    return { error: "The upload could not be completed. Please try again.", fileName };
  }
}
