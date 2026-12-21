"use server";

import { redirect } from "next/navigation";
import type { ActionState } from "@/lib/action-state";
import { nowISTLocal } from "@/lib/dates";
import { normalizeFrame } from "@/lib/format";
import { num, type FormValues } from "@/lib/forms";
import { LAST_SERVICE, serviceDueDates, serviceLabel } from "@/lib/rules";
import { alertGate } from "@/server/alertGate";
import { assertModule } from "@/server/auth/dal";
import { audit, changedFields } from "@/server/audit";
import { assertCustomerType, deleteRecords, fail, getOwned, guarded, parseForm, RuleError, writeScope } from "@/server/common";
import { getStore } from "@/server/store";
import { pickEmployee } from "./employees";
import { callSections, serviceEntrySections, serviceVehicleSections } from "./service";
import { createServiceEntry, scheduleNextService } from "./serviceSync";

function vehicleData(v: FormValues) {
  return {
    frameNo: normalizeFrame(v.frameNo),
    engNo: normalizeFrame(v.engNo),
    partDesc: v.partDesc,
    tvsmInvoiceNo: v.tvsmInvoiceNo,
    tvsmBillingDate: v.tvsmBillingDate,
    purchaseType: v.purchaseType,
    purchaseDealerName: v.purchaseType === "DEALER" ? v.purchaseDealerName : "",
    customerName: v.customerName,
    mobileNumber: v.mobileNumber,
    customerType: v.customerType,
    saleDate: v.saleDate,
  };
}

/** Manual entry for vehicles sold before the DMS (RTO update adds new sales automatically). */
export async function createServiceVehicleAction(_prev: ActionState, formData: FormData): Promise<ActionState> {
  let id = "";
  const result = await guarded(async () => {
    const user = await assertModule("serviceTracker");
    const parsed = parseForm(serviceVehicleSections, formData);
    if ("state" in parsed) return parsed.state;
    const d = vehicleData(parsed.values);
    if (d.tvsmBillingDate && d.saleDate < d.tvsmBillingDate) return fail({ saleDate: "Sale date cannot be before the TVSM billing date." });
    const { dealer, branch } = await writeScope(user, formData);
    await assertCustomerType(branch.id, d.customerType);
    const existing = await getStore().list("serviceVehicles", { dealerId: dealer.id });
    if (existing.some((x) => normalizeFrame(x.frameNo) === d.frameNo)) return fail({ frameNo: "This frame number is already in Service Tracker." });
    const gate = await alertGate(user, formData, { dealerId: dealer.id, refs: [d], module: "Service Tracker", action: "New Entry" });
    if (gate.block) return { alertGate: gate.block };
    await gate.commit(() => getStore().transaction(async (tx) => {
      // the CRE is set from the first follow-up call
      const sv = await tx.create("serviceVehicles", { dealerId: dealer.id, branchId: branch.id, ...d, assignedCre: "", assignedCreId: "", sourceVehicleId: "" });
      id = sv.id;
      for (let n = 1; n <= 6; n++) await createServiceEntry(tx, sv, n);
      await audit(user, "create", "service vehicle", sv.id, `${d.frameNo} (${d.customerName}) added with services 1-6`, { dealerId: dealer.id, branchId: branch.id }, tx);
    }), () => ({ id, href: `/service-tracker/${id}` }));
    return { ok: true };
  });
  if (result.ok && id) redirect(`/service-tracker/${id}?saved=1`);
  return result;
}

export async function updateServiceVehicleAction(id: string, _prev: ActionState, formData: FormData): Promise<ActionState> {
  return guarded(async () => {
    const user = await assertModule("serviceTracker");
    const sv = await getOwned(user, "serviceVehicles", id);
    const parsed = parseForm(serviceVehicleSections, formData);
    if ("state" in parsed) return parsed.state;
    const d = vehicleData(parsed.values);
    if (sv.sourceVehicleId) {
      // vehicle and sale details come from Vehicle Master / RTO and are edited there
      Object.assign(d, {
        frameNo: sv.frameNo,
        engNo: sv.engNo,
        partDesc: sv.partDesc,
        tvsmInvoiceNo: sv.tvsmInvoiceNo,
        tvsmBillingDate: sv.tvsmBillingDate,
        purchaseType: sv.purchaseType,
        purchaseDealerName: sv.purchaseDealerName,
        saleDate: sv.saleDate,
      });
    } else {
      const existing = await getStore().list("serviceVehicles", { dealerId: sv.dealerId });
      if (existing.some((x) => x.id !== id && normalizeFrame(x.frameNo) === d.frameNo)) return fail({ frameNo: "This frame number is already in Service Tracker." });
    }
    if (d.customerType !== sv.customerType) await assertCustomerType(sv.branchId, d.customerType);
    const gate = await alertGate(user, formData, { dealerId: sv.dealerId, refs: [sv, d], module: "Service Tracker", action: "Edit" });
    if (gate.block) return { alertGate: gate.block };
    await gate.commit(() => getStore().transaction(async (tx) => {
      await tx.update("serviceVehicles", id, d);
      if (d.saleDate !== sv.saleDate) {
        for (const e of await tx.list("serviceEntries", { vehicleId: id })) {
          if (!e.completedDate) await tx.update("serviceEntries", e.id, serviceDueDates(d.saleDate, e.serviceNo));
        }
      }
      await audit(user, "update", "service vehicle", id, `${sv.frameNo}: ${changedFields(sv, d)}`, { dealerId: sv.dealerId, branchId: sv.branchId }, tx);
    }), () => ({ id, href: `/service-tracker/${id}` }));
    return { ok: true, message: "Vehicle details saved." };
  });
}

export async function updateServiceEntryAction(entryId: string, _prev: ActionState, formData: FormData): Promise<ActionState> {
  let vehicleId = "";
  const result = await guarded(async () => {
    const user = await assertModule("serviceTracker");
    const entry = await getOwned(user, "serviceEntries", entryId);
    const sv = await getOwned(user, "serviceVehicles", entry.vehicleId);
    vehicleId = sv.id;
    const parsed = parseForm(serviceEntrySections, formData);
    if ("state" in parsed) return parsed.state;
    const v = parsed.values;
    const e: Record<string, string> = {};
    if (v.appointmentDate && v.appointmentDate < sv.saleDate) e.appointmentDate = "Appointment cannot be before the sale date.";
    if (v.completedDate && v.completedDate < sv.saleDate) e.completedDate = "Service date cannot be before the sale date.";
    if (!v.completedDate && (num(v.billAmount) > 0 || v.serviceInvoiceNo)) e.completedDate = "Enter the completed date for a billed service.";
    if (v.completedDate && entry.serviceType === "Paid" && num(v.billAmount) <= 0) e.billAmount = "Enter the bill amount for a paid service.";
    if (v.completedDate && !v.serviceInvoiceNo) e.serviceInvoiceNo = "Enter the service invoice / job card number.";
    const correcting = !!entry.completedDate && (v.completedDate !== entry.completedDate || v.serviceInvoiceNo !== entry.serviceInvoiceNo);
    if (correcting && !v.updateReason?.trim()) e.updateReason = "Give the reason for correcting a completed service.";
    if (Object.keys(e).length) return fail(e);
    const patch = {
      appointmentDate: v.appointmentDate,
      completedDate: v.completedDate,
      serviceInvoiceNo: v.serviceInvoiceNo,
      serviceCenter: v.serviceCenter,
      advisorName: v.advisorName,
      billAmount: num(v.billAmount),
      serviceKm: num(v.serviceKm),
      paymentStatus: v.paymentStatus,
      remarks: v.remarks,
    };
    const completionChanged = v.completedDate !== entry.completedDate;
    const gate = await alertGate(user, formData, { dealerId: sv.dealerId, refs: [sv], module: "Service Tracker service", action: "Edit" });
    if (gate.block) return { alertGate: gate.block };
    await gate.commit(() => getStore().transaction(async (tx) => {
      await tx.update("serviceEntries", entryId, { ...patch, ...(completionChanged ? { updateSource: "Manual Update" as const, completedByJobCardId: v.completedDate ? entry.completedByJobCardId ?? "" : "" } : {}) });
      if (completionChanged || correcting) {
        // Service Update History: a manual completion / correction never removes the earlier events
        const entries = await scheduleNextService(tx, sv, await tx.list("serviceEntries", { vehicleId: sv.id }));
        const next = entries.filter((x) => x.id !== entryId && !x.completedDate).sort((a, b) => a.serviceNo - b.serviceNo)[0];
        await tx.create("serviceUpdates", {
          dealerId: sv.dealerId,
          branchId: sv.branchId,
          vehicleId: sv.id,
          serviceId: entryId,
          serviceNo: entry.serviceNo,
          serviceName: serviceLabel(entry.serviceNo),
          status: entry.completedDate ? "Corrected" : "Completed",
          serviceDate: v.completedDate,
          sourceJobCardId: "",
          sourceJobCardNo: v.serviceInvoiceNo,
          updateSource: "Manual Update",
          servicingDealerId: "",
          servicingDealerCode: "",
          servicingDealerName: "",
          servicingBranchId: "",
          servicingBranchName: v.serviceCenter,
          updatedBy: user.username,
          nextDueService: v.completedDate ? (next ? serviceLabel(next.serviceNo) : "No further service scheduled") : serviceLabel(entry.serviceNo),
          remarks: [`Completed date: ${entry.completedDate || "—"} → ${v.completedDate || "—"}`, entry.serviceInvoiceNo !== v.serviceInvoiceNo ? `Invoice / job card: ${entry.serviceInvoiceNo || "—"} → ${v.serviceInvoiceNo || "—"}` : "", v.updateReason ? `Reason: ${v.updateReason}` : ""].filter(Boolean).join("; "),
        });
      }
    }), () => ({ id: entryId, href: `/service-tracker/${sv.id}/services/${entryId}` }));
    await audit(user, "update", "service", entryId, `${sv.frameNo} ${serviceLabel(entry.serviceNo)}: ${changedFields(entry, patch)}`, { dealerId: sv.dealerId, branchId: sv.branchId });
    return { ok: true };
  });
  if (result.ok && vehicleId) redirect(`/service-tracker/${vehicleId}?saved=service`);
  return result;
}

export async function addCallAction(vehicleId: string, _prev: ActionState, formData: FormData): Promise<ActionState> {
  return guarded(async () => {
    const user = await assertModule("serviceTracker");
    const sv = await getOwned(user, "serviceVehicles", vehicleId);
    const services = await getStore().list("serviceEntries", { vehicleId: sv.id });
    const parsed = parseForm(callSections(services), formData);
    if ("state" in parsed) return parsed.state;
    const v = parsed.values;
    const service = services.find((s) => s.id === v.serviceId);
    if (!service) return fail({ serviceId: "Select a service of this vehicle." });
    if (v.nextFollowUpDate && v.nextFollowUpDate < v.callDate) return fail({ nextFollowUpDate: "Next follow-up cannot be before the call date." });
    const appointmentDate = v.callStatus === "Connected" ? v.appointmentDate ?? "" : "";
    if (appointmentDate && appointmentDate < v.callDate) return fail({ appointmentDate: "Appointment cannot be before the call date." });
    if (appointmentDate && service.completedDate) return fail({ appointmentDate: `${serviceLabel(service.serviceNo)} is already done; choose the service the appointment is for.` });
    const cre = await pickEmployee(v.creId, sv.branchId, "CRE", sv.assignedCreId);
    if (cre === "invalid") return fail({ creId: "Choose an active CRE of this branch." });
    // the CRE picked on a call becomes the customer's CRE (default of the next call); none picked = keep the current one
    const callCre = cre ? { assignedCre: cre.name, assignedCreId: cre.id } : { assignedCre: sv.assignedCre, assignedCreId: sv.assignedCreId ?? "" };
    const creChanged = !!cre && cre.id !== sv.assignedCreId;
    const gate = await alertGate(user, formData, { dealerId: sv.dealerId, refs: [sv], module: "Service Tracker call", action: "New Entry" });
    if (gate.block) return { alertGate: gate.block };
    const call = await gate.commit(() => getStore().transaction(async (tx) => {
      if (creChanged) await tx.update("serviceVehicles", sv.id, callCre);
      // the appointment given on the call is the service's appointment
      if (appointmentDate) await tx.update("serviceEntries", service.id, { appointmentDate });
      return tx.create("serviceCalls", {
      dealerId: sv.dealerId,
      branchId: sv.branchId,
      serviceId: service.id,
      vehicleId: sv.id,
      callDate: v.callDate,
      callTime: v.callTime || nowISTLocal().slice(11, 16),
      mode: v.mode,
      contactPerson: v.contactPerson,
      contactMobile: v.contactMobile,
      callStatus: v.callStatus,
      customerResponse: v.customerResponse,
      nextFollowUpDate: v.nextFollowUpDate,
      appointmentDate,
      callRemarks: v.callRemarks,
      ...callCre,
      calledBy: user.username,
      });
    }), (r) => ({ id: r.id, href: `/service-tracker/${sv.id}` }));
    const creNote = creChanged ? `; CRE ${sv.assignedCre || "none"} → ${callCre.assignedCre}` : "";
    const apptNote = appointmentDate ? `; appointment ${appointmentDate}${service.appointmentDate && service.appointmentDate !== appointmentDate ? ` (was ${service.appointmentDate})` : ""}` : "";
    await audit(user, "create", "service call", call.id, `${sv.frameNo} ${serviceLabel(service.serviceNo)}: ${v.callStatus}${v.customerResponse ? ` / ${v.customerResponse}` : ""}${apptNote}${creNote}`, { dealerId: sv.dealerId, branchId: sv.branchId });
    const done = ["Call logged.", appointmentDate ? `Appointment saved on ${serviceLabel(service.serviceNo)}.` : "", creChanged ? `${callCre.assignedCre} is now the CRE of this customer.` : ""];
    return { ok: true, message: done.filter(Boolean).join(" ") };
  });
}

export async function addNextServiceAction(vehicleId: string, formData: FormData): Promise<ActionState> {
  return guarded(async () => {
    const user = await assertModule("serviceTracker");
    const sv = await getOwned(user, "serviceVehicles", vehicleId);
    const gate = await alertGate(user, formData, { dealerId: sv.dealerId, refs: [sv], module: "Service Tracker service", action: "New Entry" });
    if (gate.block) return { alertGate: gate.block };
    let added = 0;
    await gate.commit(() => getStore().transaction(async (tx) => {
      const entries = await tx.list("serviceEntries", { vehicleId: sv.id });
      const last = Math.max(0, ...entries.map((e) => e.serviceNo));
      if (last >= LAST_SERVICE) throw new RuleError(`A vehicle can have at most ${LAST_SERVICE} scheduled services.`);
      await createServiceEntry(tx, sv, last + 1);
      added = last + 1;
      await audit(user, "create", "service", sv.id, `${sv.frameNo}: added ${serviceLabel(added)}`, { dealerId: sv.dealerId, branchId: sv.branchId }, tx);
    }), () => ({ id: sv.id, href: `/service-tracker/${sv.id}` }));
    return { ok: true, message: `${serviceLabel(added)} added.` };
  });
}

export async function deleteServiceVehiclesAction(ids: string[]): Promise<ActionState> {
  return deleteRecords("serviceVehicles", ids, "service vehicle", (v) => `${v.frameNo} (${v.customerName})`, async (v, tx) => {
    for (const e of await tx.list("serviceEntries", { vehicleId: v.id })) await tx.remove("serviceEntries", e.id);
    for (const c of await tx.list("serviceCalls", { vehicleId: v.id })) await tx.remove("serviceCalls", c.id);
  });
}
