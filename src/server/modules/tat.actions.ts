"use server";

import { masterVehicleId } from "./vehicleChecks";
import { redirect } from "next/navigation";
import type { ActionState } from "@/lib/action-state";
import { nowISTLocal } from "@/lib/dates";
import { num, type FormValues } from "@/lib/forms";
import { tatState } from "@/lib/rules";
import type { TatStatus } from "@/lib/types";
import { alertGate } from "@/server/alertGate";
import { assertModule } from "@/server/auth/dal";
import { audit, changedFields } from "@/server/audit";
import { assertCustomerType, deleteRecords, fail, getOwned, guarded, parseForm, writeScope } from "@/server/common";
import { getStore } from "@/server/store";
import { tatSections } from "./tat";

function data(v: FormValues) {
  const status = v.status as TatStatus;
  return {
    registrationNo: v.registrationNo,
    frameNo: v.frameNo,
    jobCardNo: v.jobCardNo,
    customerName: v.customerName,
    customerNumber: v.customerNumber,
    customerType: v.customerType,
    vehicleInDatetime: v.vehicleInDatetime,
    startDatetime: v.startDatetime,
    tatLimitHours: num(v.tatLimitHours),
    delayReason: v.delayReason,
    delayReasonOther: v.delayReason === "Other" ? (v.delayReasonOther ?? "").trim() : "",
    stopDatetime: v.stopDatetime,
    remark: v.remark,
    status,
    resolvedDatetime: status === "Resolved" || status === "Closed" ? v.resolvedDatetime : "",
    deliveryDatetime: v.deliveryDatetime,
  };
}

function checks(d: ReturnType<typeof data>): Record<string, string> {
  const e: Record<string, string> = {};
  const now = nowISTLocal();
  for (const [k, label] of [
    ["vehicleInDatetime", "Vehicle in"],
    ["startDatetime", "Work start"],
    ["stopDatetime", "Work stop"],
    ["resolvedDatetime", "Resolved"],
    ["deliveryDatetime", "Delivered"],
  ] as const) {
    if (d[k] && d[k] > now) e[k] = `${label} time cannot be in the future.`;
  }
  if (d.startDatetime && d.startDatetime < d.vehicleInDatetime) e.startDatetime = "Work start cannot be before vehicle in.";
  if (d.stopDatetime && d.stopDatetime < d.startDatetime) e.stopDatetime = "Work stop cannot be before work start.";
  if (d.resolvedDatetime && d.resolvedDatetime < d.startDatetime) e.resolvedDatetime = "Resolved time cannot be before work start.";
  if (d.deliveryDatetime && d.deliveryDatetime < d.vehicleInDatetime) e.deliveryDatetime = "Delivery cannot be before vehicle in.";
  if (d.deliveryDatetime && d.resolvedDatetime && d.deliveryDatetime < d.resolvedDatetime) e.deliveryDatetime = "Delivery cannot be before the resolved time.";
  if (d.deliveryDatetime && (d.status === "Pending" || d.status === "Parts On The Way")) e.status = "A delivered vehicle must be Resolved or Closed.";
  if (!e.resolvedDatetime && !d.delayReason && tatState(d, now).breached && (d.status === "Resolved" || d.status === "Closed")) {
    e.delayReason = "Select the delay reason: the TAT limit was crossed.";
  }
  return e;
}

export async function createTatAction(_prev: ActionState, formData: FormData): Promise<ActionState> {
  let id = "";
  const result = await guarded(async () => {
    const user = await assertModule("tat");
    const parsed = parseForm(tatSections, formData);
    if ("state" in parsed) return parsed.state;
    const d = data(parsed.values);
    const e = checks(d);
    if (Object.keys(e).length) return fail(e);
    const { dealer, branch } = await writeScope(user, formData);
    await assertCustomerType(branch.id, d.customerType);
    // sent from a job card: link both, one TAT entry per job card
    const jobCardId = String(formData.get("jobCardId") ?? "");
    if (jobCardId) {
      const jc = await getOwned(user, "jobCards", jobCardId);
      if (jc.branchId !== branch.id) return { error: "The job card belongs to another branch." };
      const existing = await getStore().list("tat", { dealerId: dealer.id, branchId: branch.id, jobCardId });
      if (existing.length) return { error: `Job card ${jc.jobCardNo} is already in TAT Management.` };
    }
    const vehicleLink = await masterVehicleId(d.frameNo, dealer.id, branch.id);
    const gate = await alertGate(user, formData, { dealerId: dealer.id, refs: [d], module: "TAT", action: "New Entry" });
    if (gate.block) return { alertGate: gate.block };
    const t = await gate.commit(
      () => getStore().create("tat", { dealerId: dealer.id, branchId: branch.id, ...d, ...(jobCardId ? { jobCardId } : {}), masterVehicleId: vehicleLink }),
      (r) => ({ id: r.id, href: `/tat/${r.id}` }),
    );
    id = t.id;
    await audit(user, "create", "TAT", t.id, `Job card ${d.jobCardNo} (${d.registrationNo}), limit ${d.tatLimitHours}h`, { dealerId: dealer.id, branchId: branch.id });
    return { ok: true };
  });
  if (result.ok && id) redirect(`/tat/${id}?saved=1`);
  return result;
}

export async function updateTatAction(id: string, _prev: ActionState, formData: FormData): Promise<ActionState> {
  return guarded(async () => {
    const user = await assertModule("tat");
    const t = await getOwned(user, "tat", id);
    const parsed = parseForm(tatSections, formData);
    if ("state" in parsed) return parsed.state;
    const d = data(parsed.values);
    const e = checks(d);
    if (Object.keys(e).length) return fail(e);
    if (d.customerType !== t.customerType) await assertCustomerType(t.branchId, d.customerType);
    const relink = d.frameNo !== t.frameNo || !t.masterVehicleId ? { masterVehicleId: await masterVehicleId(d.frameNo, t.dealerId, t.branchId) } : {};
    const gate = await alertGate(user, formData, { dealerId: t.dealerId, refs: [t, d], module: "TAT", action: "Edit" });
    if (gate.block) return { alertGate: gate.block };
    await gate.commit(() => getStore().update("tat", id, { ...d, ...relink }), () => ({ id, href: `/tat/${id}` }));
    await audit(user, d.status !== t.status ? "status" : "update", "TAT", id, `${t.jobCardNo}: ${changedFields(t, d)}`, { dealerId: t.dealerId, branchId: t.branchId });
    return { ok: true, message: "TAT record saved." };
  });
}

export async function deleteTatAction(ids: string[]): Promise<ActionState> {
  return deleteRecords("tat", ids, "TAT", (t) => `${t.jobCardNo} (${t.registrationNo})`);
}
