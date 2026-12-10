"use server";

import { normalizeFrame } from "@/lib/format";
import { canAccess } from "@/lib/permissions";
import { getSessionUser } from "@/server/auth/dal";
import { userCanSee } from "@/server/scope";
import { getStore } from "@/server/store";
import { splitId } from "@/server/store/paths";

/** Customer and vehicle details found for a frame number (keys are mapped to form fields by each form). */
export interface VehicleLookup {
  found: boolean;
  message: string;
  values?: Partial<Record<LookupKey, string>>;
}

/** Everything a lookup can fill (frame lookup + dealer code lookup). */
export type LookupKey = VehicleLookupKey | "dealerName" | "dealerCity";

export type VehicleLookupKey = "registrationNo" | "customerName" | "mobile" | "customerType" | "modelDescription" | "engineNo" | "chassisNo" | "insuranceCompany" | "policyNo" | "insuranceExpiryDate";

/**
 * Frame number -> vehicle and customer details, for the Job Card, Accident
 * and Motor & Chassis forms. Looks in Vehicle Master first, then Service
 * Tracker, within the dealer of the chosen branch, and returns only records
 * the user may see (a branch login sees only its own branch).
 */
export async function lookupVehicleByFrame(frameInput: string, branchInput: string): Promise<VehicleLookup> {
  const user = await getSessionUser();
  if (!user || !(["jobCards", "accident", "motorChassis"] as const).some((m) => canAccess(user, m))) return { found: false, message: "" };
  const frame = normalizeFrame(String(frameInput ?? "")).slice(0, 30);
  if (frame.length < 5 || !/^[A-Z0-9]+$/.test(frame)) return { found: false, message: "" };
  const branchId = user.role === "BRANCH" ? user.branchId ?? "" : String(branchInput ?? "");
  const dealerId = user.role === "SUPER_ADMIN" ? (splitId(branchId)?.length === 2 ? splitId(branchId)![0] : "") : user.dealerId ?? "";
  if (!dealerId) return { found: false, message: "Select the branch first to find the vehicle." };

  const store = getStore();
  const prefer = <T extends { branchId: string }>(rows: T[]) => rows.find((r) => r.branchId === branchId) ?? rows[0];
  const vehicles = (await store.list("vehicles", { dealerId, chassisNo: frame })).filter((v) => userCanSee(user, v));
  const v = prefer(vehicles);
  if (v) {
    return {
      found: true,
      message: `Filled from Vehicle Master${v.customerName ? `: ${v.customerName}` : ""}${v.registrationNo ? ` · ${v.registrationNo}` : ""}${v.status === "STOCK" ? " (vehicle still in stock)" : ""}.`,
      values: {
        registrationNo: v.registrationNo ?? "",
        customerName: v.customerName,
        mobile: v.mobileNo,
        customerType: v.customerType,
        modelDescription: v.modelDescription,
        engineNo: v.engineNo,
        chassisNo: v.chassisNo,
        insuranceCompany: v.insuranceCompany,
        policyNo: v.insurancePolicyNo ?? "",
        insuranceExpiryDate: v.insuranceExpiryDate,
      },
    };
  }
  const services = (await store.list("serviceVehicles", { dealerId, frameNo: frame })).filter((s) => userCanSee(user, s));
  const s = prefer(services);
  if (s) {
    return {
      found: true,
      message: `Filled from Service Tracker${s.customerName ? `: ${s.customerName}` : ""}.`,
      values: {
        registrationNo: s.registrationNo ?? "",
        customerName: s.customerName,
        mobile: s.mobileNumber,
        customerType: s.customerType,
        modelDescription: s.partDesc,
        engineNo: s.engNo,
        chassisNo: s.frameNo,
      },
    };
  }
  return { found: false, message: "No vehicle with this frame number in Vehicle Master or Service Tracker. Enter the details." };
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
