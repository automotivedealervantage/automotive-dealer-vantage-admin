import "server-only";
import type { ActionState } from "@/lib/action-state";
import { nowISTLocal } from "@/lib/dates";
import type { SessionUser } from "@/lib/permissions";
import { serviceLabel } from "@/lib/rules";
import { alertGate } from "@/server/alertGate";
import { audit } from "@/server/audit";
import { fail, getOwned, parseForm } from "@/server/common";
import { getStore } from "@/server/store";
import { pickEmployee } from "./employees";
import { callSections } from "./service";

/** Logs a follow-up call (DMS and employee app). */
export async function logCall(user: SessionUser, vehicleId: string, formData: FormData): Promise<ActionState> {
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
}
