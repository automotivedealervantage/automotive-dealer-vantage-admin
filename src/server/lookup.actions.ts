"use server";

import { normalizeFrame } from "@/lib/format";
import { canAccess } from "@/lib/permissions";
import { getSessionUser } from "@/server/auth/dal";
import { getStore } from "@/server/store";
import { splitId } from "@/server/store/paths";
import { audit } from "@/server/audit";
import { isOpenJobCard, sourceVehicle } from "@/server/modules/vehicleChecks";
import { nameMaps, userCanSee } from "@/server/scope";

/** Customer and vehicle details found for a frame number (keys are mapped to form fields by each form). */
export interface VehicleLookup {
  found: boolean;
  message: string;
  values?: Partial<Record<LookupKey, string>>;
}

/** Everything a lookup can fill (frame lookup + dealer code lookup). */
export type LookupKey = VehicleLookupKey | "dealerName" | "dealerCity";

export type VehicleLookupKey =
  | "registrationNo"
  | "customerName"
  | "mobile"
  | "customerType"
  | "modelDescription"
  | "engineNo"
  | "chassisNo"
  | "insuranceCompany"
  | "policyNo"
  | "insuranceExpiryDate"
  | "jobCardNo";

const LOOKUP_MODULES = ["jobCards", "accident", "motorChassis", "tat"] as const;

/**
 * Global Vehicle Lookup: frame number -> vehicle details for the Job Card,
 * Accident, Motor & Chassis and TAT forms. Searches the Vehicle Master of every
 * dealer (own dealer first), then this dealer's Service Tracker. Each form maps
 * only the fields it has. Nothing is created or changed in the source record.
 * Customer type and the open job card come only from the user's own dealer.
 */
export async function lookupVehicleByFrame(frameInput: string, branchInput: string): Promise<VehicleLookup> {
  const user = await getSessionUser();
  if (!user || !LOOKUP_MODULES.some((m) => canAccess(user, m))) return { found: false, message: "" };
  const frame = normalizeFrame(String(frameInput ?? "")).slice(0, 30);
  if (frame.length < 5 || !/^[A-Z0-9]+$/.test(frame)) return { found: false, message: "" };
  const branchId = user.role === "BRANCH" ? user.branchId ?? "" : String(branchInput ?? "");
  const dealerId = user.role === "SUPER_ADMIN" ? (splitId(branchId)?.length === 2 ? splitId(branchId)![0] : "") : user.dealerId ?? "";
  if (!dealerId) return { found: false, message: "Select the branch first to find the vehicle." };

  const store = getStore();
  // open job card of this vehicle in the user's own scope (for TAT)
  const openCard = (await store.list("jobCards", { dealerId, frameNo: frame }))
    .filter((j) => userCanSee(user, j) && isOpenJobCard(j))
    .sort((a, b) => b.jobCardDate.localeCompare(a.jobCardDate))[0];
  const jobCardNo = openCard?.jobCardNo ?? "";

  const src = await sourceVehicle(frame, dealerId, branchId);
  if (src.conflict.length) {
    // never pick one of several records: flagged for Super Admin
    const n = await nameMaps();
    await audit(user, "status", "vehicle lookup conflict", frame, `Frame ${frame} is in the Vehicle Master of ${src.conflict.length} records: ${src.conflict.map((v) => `${n.dealerCode.get(v.dealerId) ?? "?"} / ${n.branch.get(v.branchId) ?? "?"} (${v.status})`).join("; ")}. Super Admin to resolve.`, {
      dealerId: user.dealerId ?? dealerId,
      branchId: user.branchId ?? "",
    });
    return { found: false, message: "This frame number is in the Vehicle Master of more than one dealer, so it was not filled. Super Admin has been notified. Enter the details by hand.", values: jobCardNo ? { jobCardNo } : undefined };
  }
  const v = src.vehicle;
  if (v) {
    let insuranceCompany = v.insuranceCompany;
    let policyNo = v.insurancePolicyNo ?? "";
    if (!insuranceCompany) {
      // insurance from this dealer's own latest accident case of the vehicle (insurer and policy only)
      const past = (await store.list("accidentClaims", { dealerId, frameNo: frame })).filter((a) => userCanSee(user, a)).sort((a, b) => b.createdAt.localeCompare(a.createdAt))[0];
      if (past) {
        insuranceCompany = past.insuranceCompany;
        policyNo = past.policyNo;
      }
    }
    const n = src.own ? null : await nameMaps();
    if (!src.own) await audit(user, "status", "vehicle lookup", v.id, `Frame ${frame}: details fetched from the Vehicle Master of dealer ${n!.dealerCode.get(v.dealerId) ?? "?"}`, { dealerId, branchId: user.branchId ?? branchId });
    return {
      found: true,
      message: src.own
        ? `Filled from Vehicle Master${v.registrationNo ? `: ${v.registrationNo}` : ""}${v.status === "STOCK" ? " (vehicle still in stock)" : ""}.`
        : `Filled from the Vehicle Master of dealer ${n!.dealerCode.get(v.dealerId) ?? "another dealer"}. Check the details before saving.`,
      values: {
        registrationNo: v.registrationNo ?? "",
        customerName: v.customerName,
        mobile: v.mobileNo,
        // customer types are set up per branch: only from the user's own dealer
        customerType: src.own ? v.customerType : "",
        modelDescription: v.modelDescription,
        engineNo: v.engineNo,
        chassisNo: v.chassisNo,
        insuranceCompany,
        policyNo,
        insuranceExpiryDate: v.insuranceExpiryDate,
        jobCardNo,
      },
    };
  }
  const prefer = <T extends { branchId: string }>(rows: T[]) => rows.find((r) => r.branchId === branchId) ?? rows[0];
  const services = (await store.list("serviceVehicles", { dealerId, frameNo: frame })).filter((s) => userCanSee(user, s));
  const s = prefer(services);
  if (s) {
    return {
      found: true,
      message: `Filled from Service Tracker${s.registrationNo ? `: ${s.registrationNo}` : ""}.`,
      values: {
        registrationNo: s.registrationNo ?? "",
        customerName: s.customerName,
        mobile: s.mobileNumber,
        customerType: s.customerType,
        modelDescription: s.partDesc,
        engineNo: s.engNo,
        chassisNo: s.frameNo,
        jobCardNo,
      },
    };
  }
  return { found: false, message: "Vehicle record not found in any Vehicle Master. Enter the details.", values: jobCardNo ? { jobCardNo } : undefined };
}

/**
 * Dealer code -> dealer name and city, for the purchase dealer (PDI) and the
 * receiving dealer (other dealer sale). Looks in the dealers set up in the
 * DMS, then in this dealer's own earlier vehicle entries with that code.
 * Returns only the name and city: never logins, mobiles or ids of another dealer.
 */
export async function lookupDealerByCode(codeInput: string, branchInput: string): Promise<VehicleLookup> {
  const user = await getSessionUser();
  if (!user || !canAccess(user, "vehicles")) return { found: false, message: "" };
  const code = String(codeInput ?? "")
    .trim()
    .toUpperCase()
    .slice(0, 30);
  if (code.length < 2 || !/^[A-Z0-9-]+$/.test(code)) return { found: false, message: "" };
  const store = getStore();

  const dealer = (await store.list("dealers")).find((d) => d.code.toUpperCase() === code);
  if (dealer) {
    return { found: true, message: `Dealer ${code}: ${dealer.name}${dealer.city ? `, ${dealer.city}` : ""}.`, values: { dealerName: dealer.name, dealerCity: dealer.city ?? "" } };
  }

  // the same code entered before on this dealer's own vehicles
  const branchId = user.role === "BRANCH" ? (user.branchId ?? "") : String(branchInput ?? "");
  const dealerId = user.role === "SUPER_ADMIN" ? (splitId(branchId)?.length === 2 ? splitId(branchId)![0] : "") : (user.dealerId ?? "");
  if (dealerId) {
    const [bought, sold] = await Promise.all([store.list("vehicles", { dealerId, purchaseDealerCode: code }), store.list("vehicles", { dealerId, receivingDealerCode: code })]);
    const seen = [
      ...bought.filter((v) => userCanSee(user, v)).map((v) => ({ name: v.purchaseDealerName, city: v.purchaseDealerCity ?? "", at: v.updatedAt })),
      ...sold.filter((v) => userCanSee(user, v)).map((v) => ({ name: v.receivingDealerName, city: v.receivingDealerLocation, at: v.updatedAt })),
    ]
      .filter((x) => x.name)
      .sort((a, b) => b.at.localeCompare(a.at));
    if (seen[0]) {
      return { found: true, message: `Filled from an earlier vehicle with dealer code ${code}.`, values: { dealerName: seen[0].name, dealerCity: seen[0].city } };
    }
  }
  return { found: false, message: `Dealer code ${code} is not set up in the DMS. Enter the dealer name and city.` };
}
