"use server";

import { createHash, randomBytes } from "node:crypto";
import { revalidatePath } from "next/cache";
import { unstable_rethrow } from "next/navigation";
import { todayIST } from "@/lib/dates";
import { DUE_SERVICE_SPEC, summarize, type DueServiceRow, type DueServiceState } from "@/lib/dueServiceUpload";
import type { SessionUser } from "@/lib/permissions";
import { MAX_UPLOAD_BYTES } from "@/lib/uploads";
import { alertGate } from "@/server/alertGate";
import { audit } from "@/server/audit";
import { AccessError, assertModule } from "@/server/auth/dal";
import { RuleError } from "@/server/common";
import { ScopeError } from "@/server/scope";
import { getStore } from "@/server/store";
import { isQuotaError, QUOTA_MESSAGE } from "@/server/store/quota";
import { applyDueServices, dueServiceReport, outcomeLines, planDueServices } from "./dueService";
import { readUploadSheet, UploadFileError } from "./excel";

/** Where vehicles are looked up: a branch login's own branch, else every branch of the dealer. */
async function uploadScope(user: SessionUser, formData: FormData): Promise<{ dealerId: string; branchId: string | null }> {
  const id = user.role === "SUPER_ADMIN" ? String(formData.get("dealerId") ?? "") : (user.dealerId ?? "");
  if (!id) throw new ScopeError("Select a dealer.");
  const dealer = await getStore().get("dealers", id);
  if (!dealer || !dealer.active) throw new ScopeError("Selected dealer is not active.");
  if (user.role !== "BRANCH") return { dealerId: id, branchId: null };
  if (!user.branchId) throw new ScopeError("Your login has no branch.");
  return { dealerId: id, branchId: user.branchId };
}

/**
 * step "preview": checks the file and changes nothing.
 * step "confirm": checks the same file again and saves the rows that match.
 */
export async function dueServiceUpdateAction(formData: FormData): Promise<DueServiceState> {
  const file = formData.get("file");
  const fileName = file instanceof File ? file.name.slice(0, 120) : undefined;
  const confirm = formData.get("step") === "confirm";
  try {
    const user = await assertModule("serviceTracker");
    if (!(file instanceof File) || !file.size || !fileName) return { error: "Select the Excel (.xlsx) file." };
    if (!/\.xlsx$/i.test(file.name)) return { error: "Only .xlsx Excel files are supported.", fileName };
    if (file.size > MAX_UPLOAD_BYTES) return { error: `The file can be at most ${MAX_UPLOAD_BYTES / 1024 / 1024} MB.`, fileName };
    const scope = await uploadScope(user, formData);
    const buffer = await file.arrayBuffer();
    // the hash covers the dealer too: the confirmation is for exactly what was previewed
    const fileHash = createHash("sha256").update(Buffer.from(buffer)).update(scope.dealerId).digest("hex");
    if (confirm && formData.get("fileHash") !== fileHash) return { error: "The file or dealer changed after the preview. Check the file again before updating.", fileName };

    const planned = await planDueServices(user, scope, await readUploadSheet(buffer, DUE_SERVICE_SPEC));
    const clean = (): DueServiceRow[] => planned.map((r) => ({ ...r, match: undefined }));
    const today = todayIST();
    if (!confirm) {
      const rows = clean();
      return { phase: "preview", fileName, fileHash, rows, summary: summarize(rows), report: { name: `due-service-preview-${today}.xlsx`, data: await dueServiceReport(rows, true) } };
    }

    const batchId = `BDS-${today.replace(/-/g, "")}-${randomBytes(3).toString("hex").toUpperCase()}`;
    const gate = await alertGate(user, formData, { dealerId: scope.dealerId, refs: planned.filter((r) => r.match), module: "Bulk Due Service Update", action: "Edit" });
    if (gate.block) return { alertGate: gate.block, fileName };
    await gate.commit(
      () => applyDueServices(user, planned, { fileName, batchId }),
      (_r, frameNo) => {
        const done = planned.find((r) => r.match && r.frameNo === frameNo && r.status === "Updated");
        return done ? { id: done.match!.entryId, href: `/service-tracker/${done.match!.vehicle.id}` } : null;
      },
    );
    const rows = clean();
    const summary = summarize(rows);
    const where = { dealerId: scope.dealerId, branchId: scope.branchId ?? "" };
    try {
      await audit(user, "import", DUE_SERVICE_SPEC.title, batchId, `${fileName}: ${summary.total} row(s); ${summary.updated} updated, ${summary.skipped} skipped, ${summary.failed} failed`, where);
      for (const line of outcomeLines(rows)) await audit(user, "import", DUE_SERVICE_SPEC.title, batchId, line, where);
    } catch (e) {
      // the services are already saved, each with its own history entry: still show the result
      console.error(e);
    }
    if (summary.updated) revalidatePath("/", "layout");
    return { phase: "done", fileName, batchId, rows, summary, report: { name: `due-service-result-${batchId}.xlsx`, data: await dueServiceReport(rows, false) } };
  } catch (e) {
    unstable_rethrow(e);
    if (e instanceof UploadFileError) return { error: e.message, missing: e.missing, fileName };
    if (e instanceof AccessError || e instanceof ScopeError || e instanceof RuleError) return { error: e.message, fileName };
    console.error(e);
    if (isQuotaError(e)) return { error: QUOTA_MESSAGE, fileName };
    return { error: confirm ? "The update stopped. Check the file again: services already updated will show as completed." : "The file could not be checked. Please try again.", fileName };
  }
}
