"use server";

import { redirect } from "next/navigation";
import type { ActionState } from "@/lib/action-state";
import type { FormValues } from "@/lib/forms";
import { fyOf, monthOf } from "@/lib/wpr";
import { assertModule } from "@/server/auth/dal";
import { audit, changedFields } from "@/server/audit";
import { deleteRecords, fail, getOwned, guarded, parseForm, writeScope } from "@/server/common";
import { getStore } from "@/server/store";
import { branchRecordId } from "@/server/store/paths";
import { jobCardSections } from "./jobCards";

function data(v: FormValues) {
  return {
    jobCardDate: v.jobCardDate,
    fy: fyOf(v.jobCardDate),
    month: monthOf(v.jobCardDate),
    jobType: v.jobType,
    status: v.status,
    registrationNo: v.registrationNo,
    frameNo: v.frameNo,
    customerName: v.customerName,
    customerMobile: v.customerMobile,
    serviceAdvisor: v.serviceAdvisor,
    remarks: v.remarks,
  };
}

export async function createJobCardAction(_prev: ActionState, formData: FormData): Promise<ActionState> {
  let id = "";
  const result = await guarded(async () => {
    const user = await assertModule("jobCards");
    const parsed = parseForm(jobCardSections("create"), formData);
    if ("state" in parsed) return parsed.state;
    const v = parsed.values;
    if (!/^[A-Z0-9/_.-]+$/.test(v.jobCardNo)) return fail({ jobCardNo: "Use letters, digits and / - _ . only." });
    const { dealer, branch } = await writeScope(user, formData);
    const recordId = branchRecordId(branch.id, "jc", v.jobCardNo);
    const created = await getStore().transaction(async (tx) => {
      if (await tx.get("jobCards", recordId)) return false;
      await tx.create("jobCards", { id: recordId, dealerId: dealer.id, branchId: branch.id, jobCardNo: v.jobCardNo, ...data(v), source: "Manual", batchId: "" });
      await audit(user, "create", "job card", recordId, `Job card ${v.jobCardNo} (${v.jobType}, ${v.jobCardDate})`, { dealerId: dealer.id, branchId: branch.id }, tx);
      return true;
    });
    if (!created) return fail({ jobCardNo: `Job card ${v.jobCardNo} already exists in this branch. Open it from the list to change it.` });
    id = recordId;
    return { ok: true };
  });
  if (result.ok && id) redirect(`/job-cards/${id}?saved=1`);
  return result;
}

export async function updateJobCardAction(id: string, _prev: ActionState, formData: FormData): Promise<ActionState> {
  return guarded(async () => {
    const user = await assertModule("jobCards");
    const j = await getOwned(user, "jobCards", id);
    const parsed = parseForm(jobCardSections("edit"), formData);
    if ("state" in parsed) return parsed.state;
    const d = data(parsed.values);
    await getStore().update("jobCards", id, d);
    await audit(user, d.status !== j.status ? "status" : "update", "job card", id, `${j.jobCardNo}: ${changedFields(j, d)}`, { dealerId: j.dealerId, branchId: j.branchId });
    return { ok: true, message: "Job card saved." };
  });
}

export async function deleteJobCardsAction(ids: string[]): Promise<ActionState> {
  return deleteRecords("jobCards", ids, "job card", (j) => `${j.jobCardNo} (${j.jobType}, ${j.jobCardDate})`);
}
