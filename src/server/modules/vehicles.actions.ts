"use server";

import { redirect } from "next/navigation";
import type { ActionState } from "@/lib/action-state";
import { todayIST } from "@/lib/dates";
import { isRegNo, normalizeFrame, normalizeRegNo } from "@/lib/format";
import type { FormValues } from "@/lib/forms";
import type { Vehicle } from "@/lib/types";
import { alertGate } from "@/server/alertGate";
import { assertModule, assertSuperAdmin } from "@/server/auth/dal";
import { audit, changedFields } from "@/server/audit";
import { assertCustomerType, deleteRecords, fail, getOwned, guarded, parseForm, RuleError, writeScope } from "@/server/common";
import { getStore } from "@/server/store";
import { activeSaleOf } from "./vehicleBilling";
import { otherDealerVehiclePopup } from "./vehicleChecks";
import { assertServiceBranch, insuranceSections, pdiSections, rtoSections, syncServiceTracker, transferSections } from "./vehicles";

async function duplicateCheck(dealerId: string, v: FormValues, exceptId?: string): Promise<Record<string, string>> {
  const list = await getStore().list("vehicles", { dealerId });
  const errors: Record<string, string> = {};
  const chassis = normalizeFrame(v.chassisNo);
  const engine = normalizeFrame(v.engineNo);
  if (list.some((x) => x.id !== exceptId && normalizeFrame(x.chassisNo) === chassis)) errors.chassisNo = "This chassis number already exists for this dealer.";
  if (list.some((x) => x.id !== exceptId && normalizeFrame(x.engineNo) === engine)) errors.engineNo = "This engine number already exists for this dealer.";
  return errors;
}

/** A vehicle in Vehicle Billing is sold through its billing (step 3), or the billing is cancelled first. */
async function noBillingInProgress(vehicleId: string) {
  const s = await activeSaleOf(vehicleId);
  if (s?.status === "In Progress") throw new RuleError(`Vehicle Billing ${s.invoiceNo} is in progress for this vehicle. Finish it at step 3 (Tax Invoice) or cancel it first.`);
}

function pdiData(v: FormValues) {
  return {
    chassisNo: normalizeFrame(v.chassisNo),
    engineNo: normalizeFrame(v.engineNo),
    batterySlNo: v.batterySlNo,
    tvsmInvoiceNo: v.tvsmInvoiceNo,
    billingDate: v.billingDate,
    modelDescription: v.modelDescription,
    stockLocation: v.stockLocation,
    purchaseType: v.purchaseType as Vehicle["purchaseType"],
    purchaseDealerName: v.purchaseType === "DEALER" ? v.purchaseDealerName : "",
    purchaseDealerCode: v.purchaseType === "DEALER" ? v.purchaseDealerCode : "",
    purchaseDealerCity: v.purchaseType === "DEALER" ? v.purchaseDealerCity : "",
    remark: v.remark,
  };
}

export async function createVehicleAction(_prev: ActionState, formData: FormData): Promise<ActionState> {
  let id = "";
  const result = await guarded(async () => {
    const user = await assertModule("vehicles");
    const parsed = parseForm(pdiSections, formData);
    if ("state" in parsed) return parsed.state;
    const { dealer, branch } = await writeScope(user, formData);
    // central Sales model: new vehicles (PDI) only at the dealer's central Sales branch
    if (dealer.salesModelActive && dealer.centralSalesBranchId && branch.id !== dealer.centralSalesBranchId)
      throw new RuleError("PDI entry is done at this dealer's central Sales branch. Select that branch.");
    const dup = await duplicateCheck(dealer.id, parsed.values);
    if (Object.keys(dup).length) return fail(dup);
    const popup = await otherDealerVehiclePopup(dealer.id, parsed.values.chassisNo, parsed.values.engineNo);
    if (popup) return { error: popup.message, popup };
    const gate = await alertGate(user, formData, { dealerId: dealer.id, refs: [{ frameNo: parsed.values.chassisNo }], module: "Vehicle Master (PDI)", action: "New Entry" });
    if (gate.block) return { alertGate: gate.block };
    const vehicle = await gate.commit(() => getStore().create("vehicles", {
      dealerId: dealer.id,
      branchId: branch.id,
      ...pdiData(parsed.values),
      status: "STOCK",
      customerName: "",
      mobileNo: "",
      registrationDate: "",
      registrationNo: "",
      salesBranchName: "",
      customerType: "",
      insuranceCompany: "",
      insurancePolicyNo: "",
      insuranceExpiryDate: "",
      insuranceHistory: [],
      receivingDealerCode: "",
      receivingDealerName: "",
      receivingDealerLocation: "",
      dealerSaleDate: "",
    }), (r) => ({ id: r.id, href: `/vehicles/${r.id}` }));
    id = vehicle.id;
    await audit(user, "create", "vehicle", vehicle.id, `PDI entry ${vehicle.chassisNo} (${vehicle.modelDescription})`, { dealerId: dealer.id, branchId: branch.id });
    return { ok: true };
  });
  if (result.ok && id) redirect(`/vehicles/${id}?saved=1`);
  return result;
}

export async function updateVehicleAction(id: string, _prev: ActionState, formData: FormData): Promise<ActionState> {
  return guarded(async () => {
    const user = await assertModule("vehicles");
    const vehicle = await getOwned(user, "vehicles", id);
    if (vehicle.status !== "STOCK" && user.role !== "SUPER_ADMIN") throw new RuleError("Stock details of a sold vehicle can only be corrected by Super Admin.");
    const parsed = parseForm(pdiSections, formData);
    if ("state" in parsed) return parsed.state;
    const dup = await duplicateCheck(vehicle.dealerId, parsed.values, vehicle.id);
    if (Object.keys(dup).length) return fail(dup);
    const popup = await otherDealerVehiclePopup(vehicle.dealerId, parsed.values.chassisNo, parsed.values.engineNo, vehicle.id);
    if (popup) return { error: popup.message, popup };
    const data = pdiData(parsed.values);
    if (vehicle.registrationDate && data.billingDate > vehicle.registrationDate) return fail({ billingDate: "Billing date cannot be after the registration date." });
    const gate = await alertGate(user, formData, { dealerId: vehicle.dealerId, refs: [{ frameNo: vehicle.chassisNo }, { frameNo: data.chassisNo }], module: "Vehicle Master", action: "Edit" });
    if (gate.block) return { alertGate: gate.block };
    await gate.commit(() => getStore().transaction(async (tx) => {
      const updated = await tx.update("vehicles", id, data);
      if (updated.status === "SOLD") await syncServiceTracker(tx, updated);
      await audit(user, "update", "vehicle", id, `${vehicle.chassisNo}: ${changedFields(vehicle, data)}`, { dealerId: vehicle.dealerId, branchId: vehicle.branchId }, tx);
    }), () => ({ id, href: `/vehicles/${id}` }));
    return { ok: true, message: "Vehicle details saved." };
  });
}

export async function rtoUpdateAction(id: string, _prev: ActionState, formData: FormData): Promise<ActionState> {
  const result = await guarded(async () => {
    const user = await assertModule("vehicles");
    const vehicle = await getOwned(user, "vehicles", id);
    if (vehicle.status === "OTHER DEALER SOLD") throw new RuleError("This vehicle was sold to another dealer. Reset the other dealer sale first.");
    await noBillingInProgress(id);
    const parsed = parseForm(rtoSections, formData);
    if ("state" in parsed) return parsed.state;
    const v = parsed.values;
    const errors: Record<string, string> = {};
    const registrationNo = normalizeRegNo(v.registrationNo);
    if (!isRegNo(registrationNo)) errors.registrationNo = "Enter a valid registration number, e.g. MH12AB1234.";
    else {
      const same = await getStore().list("vehicles", { dealerId: vehicle.dealerId, registrationNo }, { fields: ["chassisNo"] });
      const other = same.find((x) => x.id !== vehicle.id);
      if (other) errors.registrationNo = `Registration number already used for chassis ${other.chassisNo}.`;
    }
    if (vehicle.billingDate && v.registrationDate < vehicle.billingDate) errors.registrationDate = "Registration date cannot be before the TVSM billing date.";
    if (v.insuranceCompany && !v.insuranceExpiryDate) errors.insuranceExpiryDate = "Enter the insurance expiry date.";
    if (v.insuranceCompany && !v.insurancePolicyNo) errors.insurancePolicyNo = "Enter the insurance policy number.";
    if (!v.insuranceCompany && (v.insuranceExpiryDate || v.insurancePolicyNo)) errors.insuranceCompany = "Enter the insurance company.";
    if (Object.keys(errors).length) return fail(errors);
    await assertCustomerType(vehicle.branchId, v.customerType);
    const serviceBranch = await assertServiceBranch(vehicle, v.serviceBranchId);

    const gate = await alertGate(user, formData, { dealerId: vehicle.dealerId, refs: [{ frameNo: vehicle.chassisNo }], module: "RTO update", action: vehicle.status === "SOLD" ? "Edit" : "New Entry" });
    if (gate.block) return { alertGate: gate.block };
    let link: "created" | "updated" = "created";
    await gate.commit(() => getStore().transaction(async (tx) => {
      const updated = await tx.update("vehicles", id, {
        status: "SOLD",
        customerName: v.customerName,
        mobileNo: v.mobileNo,
        customerType: v.customerType,
        registrationDate: v.registrationDate,
        registrationNo,
        salesBranchName: v.salesBranchName,
        serviceBranchId: serviceBranch.id,
        insuranceCompany: v.insuranceCompany,
        insurancePolicyNo: v.insurancePolicyNo,
        insuranceExpiryDate: v.insuranceExpiryDate,
      });
      link = await syncServiceTracker(tx, updated);
      await audit(
        user,
        "update",
        "vehicle RTO",
        id,
        `RTO ${vehicle.status === "SOLD" ? "updated" : "entered"} for ${vehicle.chassisNo}: ${v.customerName}, ${registrationNo} reg. ${v.registrationDate}; Service Tracker of ${serviceBranch.name} ${link}`,
        { dealerId: vehicle.dealerId, branchId: vehicle.branchId },
        tx,
      );
    }), () => ({ id, href: `/vehicles/${id}` }));
    return { ok: true };
  });
  if (result.ok) redirect(`/vehicles/${id}?saved=rto`);
  return result;
}

export async function transferAction(id: string, _prev: ActionState, formData: FormData): Promise<ActionState> {
  const result = await guarded(async () => {
    const user = await assertModule("otherDealerSale");
    const vehicle = await getOwned(user, "vehicles", id);
    if (vehicle.status !== "STOCK") throw new RuleError("Only a vehicle in STOCK can be sold to another dealer.");
    await noBillingInProgress(id);
    const parsed = parseForm(transferSections, formData);
    if ("state" in parsed) return parsed.state;
    const v = parsed.values;
    if (vehicle.billingDate && v.dealerSaleDate < vehicle.billingDate) return fail({ dealerSaleDate: "Dealer sale date cannot be before the TVSM billing date." });
    const gate = await alertGate(user, formData, { dealerId: vehicle.dealerId, refs: [{ frameNo: vehicle.chassisNo }], module: "Other Dealer Sale", action: "New Entry" });
    if (gate.block) return { alertGate: gate.block };
    await gate.commit(() => getStore().update("vehicles", id, {
      status: "OTHER DEALER SOLD",
      receivingDealerCode: v.receivingDealerCode,
      receivingDealerName: v.receivingDealerName,
      receivingDealerLocation: v.receivingDealerLocation,
      dealerSaleDate: v.dealerSaleDate,
      remark: v.remark || vehicle.remark,
    }), () => ({ id, href: `/vehicles/${id}` }));
    await audit(user, "update", "other dealer sale", id, `${vehicle.chassisNo} sold to ${v.receivingDealerName} [${v.receivingDealerCode}] (${v.receivingDealerLocation}) on ${v.dealerSaleDate}`, { dealerId: vehicle.dealerId, branchId: vehicle.branchId });
    return { ok: true };
  });
  if (result.ok) redirect(`/vehicles/${id}?saved=transfer`);
  return result;
}

/** Super Admin: deleting an other-dealer sale returns the vehicle to STOCK (client rule). */
export async function resetTransfersAction(ids: string[]): Promise<ActionState> {
  return guarded(async () => {
    const user = await assertSuperAdmin();
    let n = 0;
    await getStore().transaction(async (tx) => {
      for (const id of ids.slice(0, 500)) {
        const v = await tx.get("vehicles", id);
        if (!v || v.status !== "OTHER DEALER SOLD") continue;
        await tx.update("vehicles", id, { status: "STOCK", receivingDealerCode: "", receivingDealerName: "", receivingDealerLocation: "", dealerSaleDate: "" });
        await audit(user, "delete", "other dealer sale", id, `Other dealer sale of ${v.chassisNo} to ${v.receivingDealerName} deleted; vehicle back to STOCK`, { dealerId: v.dealerId, branchId: v.branchId }, tx);
        n++;
      }
    });
    return { ok: true, message: `${n} other dealer sale(s) deleted. Vehicles are back in STOCK.` };
  });
}

export async function renewInsuranceAction(id: string, _prev: ActionState, formData: FormData): Promise<ActionState> {
  const result = await guarded(async () => {
    const user = await assertModule("vehicleInsurance");
    const vehicle = await getOwned(user, "vehicles", id);
    if (vehicle.status !== "SOLD") throw new RuleError("Insurance can be renewed only for retail sold vehicles.");
    const parsed = parseForm(insuranceSections, formData);
    if ("state" in parsed) return parsed.state;
    const v = parsed.values;
    if (vehicle.insuranceExpiryDate && v.insuranceExpiryDate <= vehicle.insuranceExpiryDate) {
      return fail({ insuranceExpiryDate: "The new expiry date must be after the current expiry date." });
    }
    const history = vehicle.insuranceCompany || vehicle.insuranceExpiryDate
      ? [...vehicle.insuranceHistory, { company: vehicle.insuranceCompany, policyNo: vehicle.insurancePolicyNo ?? "", expiryDate: vehicle.insuranceExpiryDate, savedAt: new Date().toISOString(), savedBy: user.username }]
      : vehicle.insuranceHistory;
    const gate = await alertGate(user, formData, { dealerId: vehicle.dealerId, refs: [{ frameNo: vehicle.chassisNo }], module: "Vehicle Insurance", action: "Edit" });
    if (gate.block) return { alertGate: gate.block };
    await gate.commit(
      () => getStore().update("vehicles", id, { insuranceCompany: v.insuranceCompany, insurancePolicyNo: v.insurancePolicyNo, insuranceExpiryDate: v.insuranceExpiryDate, insuranceHistory: history }),
      () => ({ id, href: `/vehicles/${id}` }),
    );
    await audit(user, "update", "vehicle insurance", id, `${vehicle.chassisNo}: ${vehicle.insuranceCompany || "—"} ${vehicle.insuranceExpiryDate || ""} → ${v.insuranceCompany} ${v.insuranceExpiryDate} (renewed ${todayIST()})`, { dealerId: vehicle.dealerId, branchId: vehicle.branchId });
    return { ok: true };
  });
  if (result.ok) redirect(`/vehicles/${id}?saved=insurance`);
  return result;
}

export async function deleteVehiclesAction(ids: string[]): Promise<ActionState> {
  return deleteRecords("vehicles", ids, "vehicle", (v) => v.chassisNo, async (v, tx) => {
    for (const s of await tx.list("vehicleSales", { vehicleId: v.id })) await tx.remove("vehicleSales", s.id);
    // remove the linked Service Tracker vehicle with its services and calls
    for (const sv of await tx.list("serviceVehicles", { sourceVehicleId: v.id })) {
      for (const e of await tx.list("serviceEntries", { vehicleId: sv.id })) await tx.remove("serviceEntries", e.id);
      for (const c of await tx.list("serviceCalls", { vehicleId: sv.id })) await tx.remove("serviceCalls", c.id);
      await tx.remove("serviceVehicles", sv.id);
    }
  });
}
