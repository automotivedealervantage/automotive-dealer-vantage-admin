"use server";

import { revalidatePath } from "next/cache";
import { unstable_rethrow } from "next/navigation";
import { normalizeFrame } from "@/lib/format";
import type { ImportSource } from "@/lib/types";
import { IMPORT_SPECS, WPR_MAX_BYTES, type ImportState } from "@/lib/wpr-import";
import { alertGate } from "@/server/alertGate";
import { AccessError, assertModule } from "@/server/auth/dal";
import { RuleError } from "@/server/common";
import { resolveWriteScope, ScopeError } from "@/server/scope";
import { getStore } from "@/server/store";
import { RowError, UploadFileError } from "@/server/uploads/excel";
import { commitImport, fileHash, parseImport, planImport, previewState } from "./importer";
import { HeadingError } from "./sheet";

/**
 * One action for both steps of an import:
 *  - intent "check":  read + validate + classify, nothing saved (preview)
 *  - intent "import": the same file again; saved only if it is byte-for-byte
 *    the checked file and, when existing records change, the user confirmed.
 */
export async function wprImportAction(source: ImportSource, _prev: ImportState, formData: FormData): Promise<ImportState> {
  const spec = IMPORT_SPECS[source];
  if (!spec) return { error: "Unknown import." };
  const file = formData.get("file");
  const fileName = file instanceof File ? file.name : "";
  const intent = formData.get("intent") === "import" ? "import" : "check";
  try {
    const user = await assertModule(source === "jobCards" ? "jobCards" : "workshopReport");
    if (!(file instanceof File) || !file.size) return { error: "Select the file to import." };
    if (!/\.(xlsx|xls|csv)$/i.test(file.name)) {
      return { error: "Use the Excel file downloaded from the DMS (.xls), an Excel workbook (.xlsx) or a CSV file.", fileName };
    }
    if (file.size > WPR_MAX_BYTES) return { error: "The file can be at most 4 MB. Split it by month, or save it as .xlsx (smaller than CSV).", fileName };

    const store = getStore();
    let branch = null;
    if (spec.scope === "branch") {
      branch = (await resolveWriteScope(user, { dealerId: String(formData.get("dealerId") ?? ""), branchId: String(formData.get("branchId") ?? "") })).branch;
    }
    const branches = branch ? (source !== "jobCards" ? await store.list("branches", { dealerId: branch.dealerId }) : []) : await store.list("branches", user.role === "SUPER_ADMIN" ? {} : { dealerId: user.dealerId ?? "" });
    const buffer = await file.arrayBuffer();
    const hash = fileHash(buffer);
    const parsed = await parseImport(source, buffer, file.name, { user, branch, branches });
    const plan = await planImport(parsed);
    const allBranches = branch ? [branch] : branches;
    const names = new Map(allBranches.map((b) => [b.id, b.name]));
    const preview = previewState(plan, names, file.name, hash);

    const earlier = (await store.list("importBatches", { fileHash: hash, ...(user.role === "SUPER_ADMIN" ? {} : { dealerId: user.dealerId ?? "" }) }))
      .filter((b) => b.status === "Complete" && b.source === source)
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt))[0];
    if (earlier) preview.previousImport = { at: earlier.createdAt, by: earlier.uploadedBy };

    if (!parsed.records.length) {
      return { ...preview, error: "No valid rows to import. Fix the rows listed below and check the file again." };
    }
    if (intent === "check") {
      return {
        ...preview,
        message: `File checked: ${parsed.records.length} ${source === "jobCards" ? "job cards" : "invoices"} ready. Nothing has been saved yet.`,
      };
    }

    // ---- import ----
    if (String(formData.get("checkedHash") ?? "") !== hash) {
      return { ...preview, error: "This file is different from the one that was checked. Review the new check result, then import." };
    }
    const c = preview.counts!;
    const needsConfirm = c.update > 0 || !!earlier;
    if (needsConfirm && formData.get("confirmReplace") !== "yes") {
      return { ...preview, error: "Tick the confirmation: this import updates records that already exist." };
    }
    if (c.insert + c.update === 0) {
      return { ...preview, stage: "done", ok: true, message: "Every record in this file is already saved with the same values. Nothing to change." };
    }
    // job cards of vehicles with active alerts: one reason is needed before the import is saved
    const vehicles = source === "jobCards" ? plan.parsed.records.filter((r) => plan.actions.get(r.id) !== "Unchanged").map((r) => ({ id: r.id, frameNo: String(r.data.frameNo ?? ""), registrationNo: String(r.data.registrationNo ?? "") })) : [];
    const gate = await alertGate(user, formData, { dealerId: branch?.dealerId ?? "", refs: vehicles, module: "Job Card import", action: "New Entry" });
    if (gate.block) return { ...preview, alertGate: gate.block };
    const result = await gate.commit(
      () => commitImport(plan, user, file.name, hash),
      (_r, frameNo) => {
        const jc = vehicles.find((x) => normalizeFrame(x.frameNo) === frameNo);
        return jc ? { id: jc.id, href: `/job-cards/${jc.id}` } : { id: file.name };
      },
    );
    revalidatePath("/", "layout");
    return {
      ...preview,
      stage: "done",
      ok: true,
      batchId: result.batchId,
      message: `Import complete: ${result.inserted} new, ${result.updated} updated, ${result.unchanged} unchanged${c.rejectedRows ? `, ${c.rejectedRows} rejected row(s) not imported` : ""}.`,
    };
  } catch (e) {
    unstable_rethrow(e);
    if (e instanceof HeadingError) return { error: e.message, missing: e.missing, headerRow: e.headerRow, fileName };
    if (e instanceof AccessError || e instanceof ScopeError || e instanceof UploadFileError || e instanceof RowError || e instanceof RuleError) return { error: e.message, fileName };
    console.error(e);
    return { error: "The import could not be completed. Nothing partial is counted twice: check the import history and try again.", fileName };
  }
}
