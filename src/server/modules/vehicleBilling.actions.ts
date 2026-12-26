"use server";

import { redirect } from "next/navigation";
import type { ActionState } from "@/lib/action-state";
import { todayIST } from "@/lib/dates";
import { digits, isRegNo, money, normalizeRegNo } from "@/lib/format";
import type { FormValues } from "@/lib/forms";
import type { BillingMaster, Form21SpecKey, Form21Specs } from "@/lib/types";
import { FORM21_SPEC_FIELDS } from "@/lib/types";
import { missingProfile, splitGst, stateCode } from "@/lib/vehicleBilling";
import { fyOf } from "@/lib/wpr";
import { alertGate } from "@/server/alertGate";
import { assertModule } from "@/server/auth/dal";
import { audit } from "@/server/audit";
import { assertCustomerType, fail, getOwned, guarded, parseForm, RuleError } from "@/server/common";
import { getStore } from "@/server/store";
import {
  activeSaleOf,
  assertMastersEditable,
  billingMasters,
  billingProfile,
  commonForm21,
  FORM21_MODELS_ID,
  form21Models,
  form21ModelSections,
  form21Sections,
  modelFor,
  modelKey,
  modelSections,
  modifySections,
  nameMasterSections,
  profileId,
  profileSections,
  step1Sections,
  step2Sections,
  step3Sections,
} from "./vehicleBilling";
import { assertServiceBranch, currentServiceBranch, syncServiceTracker } from "./vehicles";

const at = () => new Date().toISOString();
const PAN_RE = /^[A-Z]{5}\d{4}[A-Z]$/;

// ---------- masters ----------

export async function saveBillingProfileAction(dealerId: string, _prev: ActionState, formData: FormData): Promise<ActionState> {
  return guarded(async () => {
    const user = await assertModule("vehicleBilling");
    assertMastersEditable(user, dealerId);
    if (!(await getStore().get("dealers", dealerId))) throw new RuleError("Dealer not found.");
    const parsed = parseForm(profileSections, formData);
    if ("state" in parsed) return parsed.state;
    const v = parsed.values;
    if (!/^\d{2}[A-Z]{5}\d{4}[A-Z][A-Z0-9]Z[A-Z0-9]$/.test(v.gstin)) return fail({ gstin: "Enter a valid 15-character GSTIN." });
    if (v.gstin.slice(0, 2) !== stateCode(v.state)) return fail({ state: `GSTIN ${v.gstin} belongs to state code ${v.gstin.slice(0, 2)}.` });
    const billingProfile = { legalName: v.legalName, regdAddress: v.regdAddress, showroomAddress: v.showroomAddress, phone: v.phone, email: v.email, gstin: v.gstin, state: v.state, landline: v.landline, terms: v.terms };
    const store = getStore();
    const id = profileId(dealerId);
    if (await store.get("settings", id)) await store.update("settings", id, { billingProfile });
    else await store.create("settings", { id, billingProfile });
    await audit(user, "update", "vehicle billing master", id, `Invoice seller details saved: ${v.legalName}, GSTIN ${v.gstin}`, { dealerId });
    return { ok: true, message: "Seller details saved." };
  });
}

/** A Form 21 value equal to the common list is stored blank, so a later correction there reaches this dealer. */
function modelData(v: FormValues, common: Form21Specs) {
  const specs = Object.fromEntries(FORM21_SPEC_FIELDS.map(([k]) => [k, v[k] === common[k] ? "" : v[k] ?? ""])) as Record<Form21SpecKey, string>;
  return { name: modelKey(v.name), price: Number(v.price), gstRate: Number(v.gstRate), hsn: v.hsn, bodyType: v.bodyType, active: v.active === "Active", ...specs };
}

/** Creates or changes a model, financier or insurance company of a dealer. Price changes are kept in the model's history. */
export async function saveBillingMasterAction(dealerId: string, kind: BillingMaster["kind"], id: string, _prev: ActionState, formData: FormData): Promise<ActionState> {
  const result = await guarded(async () => {
    const user = await assertModule("vehicleBilling");
    assertMastersEditable(user, dealerId);
    const parsed = parseForm(kind === "Model" ? modelSections : nameMasterSections(kind), formData);
    if ("state" in parsed) return parsed.state;
    const v = parsed.values;
    const data: Partial<ReturnType<typeof modelData>> & { name: string; active: boolean } = kind === "Model" ? modelData(v, commonForm21(await form21Models(), v.name)) : { name: v.name, active: v.active === "Active" };
    const store = getStore();
    const list = await billingMasters(dealerId, kind);
    if (list.some((m) => m.id !== id && modelKey(m.name) === modelKey(data.name))) return fail({ name: `${data.name} is already in this master.` });
    const label = kind === "Model" ? "model" : kind === "Financier" ? "financier" : "insurance company";
    if (id) {
      const old = list.find((m) => m.id === id);
      if (!old) throw new RuleError("Record not found.");
      const changes: string[] = [];
      if (kind === "Model") {
        if (old.price !== data.price) changes.push(`Price: ${money(old.price ?? 0)} → ${money(data.price ?? 0)}`);
        if (old.gstRate !== data.gstRate) changes.push(`GST: ${old.gstRate}% → ${data.gstRate}%`);
        if (old.hsn !== data.hsn) changes.push(`HSN: ${old.hsn} → ${data.hsn}`);
      }
      if (old.name !== data.name) changes.push(`Name: ${old.name} → ${data.name}`);
      if (old.active !== data.active) changes.push(data.active ? "Made active" : "Made inactive");
      const history = changes.length ? [...(old.history ?? []), { at: at(), by: user.username, changes }] : old.history ?? [];
      await store.update("billingMasters", id, { ...data, history });
      await audit(user, "update", "vehicle billing master", id, `${label} ${data.name} changed${changes.length ? `: ${changes.join("; ")}` : ""} (bills already made keep their amounts)`, { dealerId });
    } else {
      const made = await store.create("billingMasters", { dealerId, branchId: "", kind, ...data, history: [{ at: at(), by: user.username, changes: [kind === "Model" ? `Added at ${money(data.price ?? 0)}` : "Added"] }] });
      await audit(user, "create", "vehicle billing master", made.id, `${label} ${data.name} added`, { dealerId });
    }
    return { ok: true };
  });
  if (result.ok) redirect(`/vehicle-billing/masters?dealer=${dealerId}&tab=${kind}&saved=1`);
  return result;
}

/** Super Admin: Form 21 details of a model for all dealers. `oldName` is empty for a new model. Form 21s already made keep their values. */
export async function saveForm21ModelAction(oldName: string, _prev: ActionState, formData: FormData): Promise<ActionState> {
  const result = await guarded(async () => {
    const user = await assertModule("vehicleBilling");
    if (user.role !== "SUPER_ADMIN") throw new RuleError("Only the Super Admin can change the common Form 21 list.");
    const parsed = parseForm(form21ModelSections, formData);
    if ("state" in parsed) return parsed.state;
    const v = parsed.values;
    const name = modelKey(v.name);
    const specs = Object.fromEntries(FORM21_SPEC_FIELDS.map(([k]) => [k, v[k] ?? ""])) as Form21Specs;
    return getStore().transaction(async (tx) => {
      if (name !== oldName && (await form21Models(tx)).some((m) => m.name === name)) return fail({ name: `${name} is already in this list.` });
      const saved = await tx.get("settings", FORM21_MODELS_ID);
      const list = [...(saved?.form21Models ?? []).filter((m) => m.name !== oldName), { name, specs }];
      if (saved) await tx.update("settings", FORM21_MODELS_ID, { form21Models: list });
      else await tx.create("settings", { id: FORM21_MODELS_ID, form21Models: list });
      await audit(user, oldName ? "update" : "create", "vehicle billing master", FORM21_MODELS_ID, `Common Form 21 details of ${name} saved for all dealers`, {}, tx);
      return { ok: true };
    });
  });
  if (result.ok) redirect("/vehicle-billing/masters?saved=1");
  return result;
}

// ---------- the three steps ----------

/** The sale's dealer details, model and lists, checked for a billing step. */
async function context(dealerId: string, modelDescription: string) {
  const [profile, masters] = await Promise.all([billingProfile(dealerId), billingMasters(dealerId)]);
  const missing = missingProfile(profile);
  if (missing.length) throw new RuleError(`Fill the seller details in Billing Masters first (${missing.join(", ")}).`);
  const model = modelFor(masters, modelDescription);
  if (!model) throw new RuleError(`Model "${modelDescription}" is not in the Billing Masters (Model & price). Add it with its price, GST and HSN first.`);
  return { profile, masters, model };
}

const activeName = (masters: BillingMaster[], kind: BillingMaster["kind"], name: string) => masters.some((m) => m.kind === kind && m.active && m.name === name);

/** Step 1 (RTO): starts the sale of a STOCK vehicle, or changes step 1 while the sale is not invoiced. */
export async function saveStep1Action(vehicleId: string, saleId: string, _prev: ActionState, formData: FormData): Promise<ActionState> {
  let savedId = saleId;
  const result = await guarded(async () => {
    const user = await assertModule("vehicleBilling");
    const vehicle = await getOwned(user, "vehicles", vehicleId);
    if (!saleId) {
      const current = await activeSaleOf(vehicle.id);
      if (current) throw new RuleError(`This vehicle already has billing ${current.invoiceNo}. Open it from Vehicle Billing.`);
      if (vehicle.status !== "STOCK") throw new RuleError("Only a vehicle in STOCK can be billed.");
    }
    const parsed = parseForm(step1Sections, formData);
    if ("state" in parsed) return parsed.state;
    const v = parsed.values;
    const errors: Record<string, string> = {};
    const aadhaar = digits(v.aadhaar);
    if (v.aadhaar && aadhaar.length !== 12) errors.aadhaar = "Aadhaar must have 12 digits.";
    if (v.pan && !PAN_RE.test(v.pan)) errors.pan = "Enter a valid PAN, e.g. ABCDE1234F.";
    if (v.pinCode && !/^\d{6}$/.test(v.pinCode)) errors.pinCode = "PIN code must have 6 digits.";
    if (vehicle.billingDate && v.invoiceDate < vehicle.billingDate) errors.invoiceDate = "Invoice date cannot be before the TVSM billing date.";
    const { profile, masters, model } = await context(vehicle.dealerId, vehicle.modelDescription);
    if (!activeName(masters, "Financier", v.financierName)) errors.financierName = "Choose a financier from the Financier master.";
    const fy = fyOf(v.invoiceDate);
    const store = getStore();
    const sameNo = (await store.list("vehicleSales", { dealerId: vehicle.dealerId, invoiceNo: v.invoiceNo })).find((s) => s.id !== saleId);
    if (sameNo) errors.invoiceNo = `Invoice no. ${v.invoiceNo} is already used (chassis ${sameNo.chassisNo}).`;
    if (Object.keys(errors).length) return fail(errors);
    await assertCustomerType(vehicle.branchId, v.customerType);

    const sameState = stateCode(v.state) === stateCode(profile.state);
    const gstRate = model.gstRate ?? 0;
    const details = {
      invoiceNo: v.invoiceNo,
      invoiceDate: v.invoiceDate,
      fy,
      colour: v.colour,
      customerName: v.customerName,
      relationName: v.relationName,
      address: v.address,
      state: v.state,
      pinCode: v.pinCode,
      mobile: v.mobile,
      dob: v.dob,
      aadhaar,
      pan: v.pan,
      customerType: v.customerType,
      financierName: v.financierName,
      rto: splitGst(Number(v.price), gstRate, sameState),
      seller: profile,
    };
    await store.transaction(async (tx) => {
      const current = await activeSaleOf(vehicle.id, tx);
      const fresh = await tx.get("vehicles", vehicle.id);
      if (!saleId) {
        if (current) throw new RuleError(`This vehicle already has billing ${current.invoiceNo}. Open it from Vehicle Billing.`);
        if (fresh?.status !== "STOCK") throw new RuleError("Only a vehicle in STOCK can be billed.");
        const made = await tx.create("vehicleSales", {
          dealerId: vehicle.dealerId,
          branchId: vehicle.branchId,
          vehicleId: vehicle.id,
          step: 1,
          status: "In Progress",
          chassisNo: vehicle.chassisNo,
          engineNo: vehicle.engineNo,
          batteryNo: vehicle.batterySlNo,
          modelDescription: vehicle.modelDescription,
          bodyType: model.bodyType ?? "",
          hsn: model.hsn ?? "",
          ...details,
          history: [{ at: at(), by: user.username, changes: [`Step 1 (RTO) saved: ${v.customerName}, ${v.financierName}, ${money(details.rto.price)}`] }],
        });
        savedId = made.id;
        await audit(user, "create", "vehicle billing", made.id, `Billing ${v.invoiceNo} started for ${vehicle.chassisNo}: ${v.customerName}, RTO ${money(details.rto.price)}`, { dealerId: vehicle.dealerId, branchId: vehicle.branchId }, tx);
        return;
      }
      if (!current || current.id !== saleId) throw new RuleError("This billing is cancelled or not found.");
      if (current.status !== "In Progress") throw new RuleError("This vehicle is already invoiced; step 1 can no longer be changed.");
      // a change of step 1 must be confirmed again at step 2; its price stays, its GST follows the customer's state
      const finance = current.finance ? { ...current.finance, ...splitGst(current.finance.price, gstRate, sameState) } : undefined;
      await tx.update("vehicleSales", saleId, {
        ...details,
        ...(finance ? { finance } : {}),
        step: 1,
        history: [...current.history, { at: at(), by: user.username, changes: [`Step 1 (RTO) changed: ${v.customerName}, ${v.financierName}, ${money(details.rto.price)}${current.step > 1 ? "; step 2 to be confirmed again" : ""}`] }],
      });
      await audit(user, "update", "vehicle billing", saleId, `Billing ${v.invoiceNo} step 1 changed (${vehicle.chassisNo})`, { dealerId: vehicle.dealerId, branchId: vehicle.branchId }, tx);
    });
    return { ok: true };
  });
  if (result.ok) redirect(`/vehicle-billing/${savedId}?saved=1`);
  return result;
}

async function openSale(saleId: string) {
  const user = await assertModule("vehicleBilling");
  const sale = await getOwned(user, "vehicleSales", saleId);
  if (sale.status === "Cancelled") throw new RuleError("This billing is cancelled.");
  if (sale.status === "Invoiced") throw new RuleError("This vehicle is already invoiced.");
  return { user, sale };
}

/** Step 2 (Finance & Insurance): price and confirmation of the step 1 details. */
export async function saveStep2Action(saleId: string, _prev: ActionState, formData: FormData): Promise<ActionState> {
  const result = await guarded(async () => {
    const { user } = await openSale(saleId);
    const parsed = parseForm(step2Sections, formData);
    if ("state" in parsed) return parsed.state;
    const price = Number(parsed.values.price);
    const store = getStore();
    await store.transaction(async (tx) => {
      const s = await tx.get("vehicleSales", saleId);
      if (!s || s.status !== "In Progress") throw new RuleError("This billing can no longer be changed.");
      const finance = { ...splitGst(price, s.rto.gstRate, s.rto.igst === 0), confirmedBy: user.username, confirmedAt: at() };
      await tx.update("vehicleSales", saleId, {
        step: 2,
        finance,
        history: [...s.history, { at: at(), by: user.username, changes: [`Step 2 (Finance & Insurance) saved: ${money(price)}; customer and financier ${s.financierName} confirmed`] }],
      });
      await audit(user, "update", "vehicle billing", saleId, `Billing ${s.invoiceNo} step 2: ${money(price)} (${s.chassisNo})`, { dealerId: s.dealerId, branchId: s.branchId }, tx);
    });
    return { ok: true };
  });
  if (result.ok) redirect(`/vehicle-billing/${saleId}?saved=2`);
  return result;
}

/**
 * Step 3 (Tax Invoice): registration and insurance are required. In one transaction the
 * invoice is saved, the Vehicle Master gets the customer, RTO and insurance details and
 * becomes SOLD, and the existing Service Tracker flow runs (exactly as an RTO update).
 */
export async function saveStep3Action(saleId: string, _prev: ActionState, formData: FormData): Promise<ActionState> {
  const result = await guarded(async () => {
    const { user, sale } = await openSale(saleId);
    if (sale.step < 2) throw new RuleError("Save step 2 (Finance & Insurance) first.");
    const parsed = parseForm(step3Sections, formData);
    if ("state" in parsed) return parsed.state;
    const v = parsed.values;
    const store = getStore();
    const vehicle = await getOwned(user, "vehicles", sale.vehicleId);
    const errors: Record<string, string> = {};
    const registrationNo = normalizeRegNo(v.registrationNo);
    if (!isRegNo(registrationNo)) errors.registrationNo = "Enter a valid registration number, e.g. DL1LAB1234.";
    else {
      const same = (await store.list("vehicles", { dealerId: vehicle.dealerId, registrationNo }, { fields: ["chassisNo"] })).find((x) => x.id !== vehicle.id);
      if (same) errors.registrationNo = `Registration number already used for chassis ${same.chassisNo}.`;
    }
    if (v.registrationDate < sale.invoiceDate) errors.registrationDate = "Registration date cannot be before the invoice date.";
    if (v.insuranceExpiryDate <= v.insuranceDate) errors.insuranceExpiryDate = "Expiry date must be after the insurance date.";
    const price = Number(v.price);
    const received = Number(v.received || 0);
    if (received > price) errors.received = "Received cannot be more than the invoice price.";
    const masters = await billingMasters(sale.dealerId, "Insurance");
    if (!activeName(masters, "Insurance", v.insuranceCompany)) errors.insuranceCompany = "Choose an insurance company from the Insurance master.";
    if (Object.keys(errors).length) return fail(errors);
    const profile = await billingProfile(sale.dealerId);
    if (missingProfile(profile).length) throw new RuleError("Fill the seller details in Billing Masters first.");
    const branch = await store.get("branches", sale.branchId);
    const serviceBranch = await assertServiceBranch(vehicle, v.serviceBranchId);

    const gate = await alertGate(user, formData, { dealerId: vehicle.dealerId, refs: [{ frameNo: vehicle.chassisNo }], module: "Vehicle Billing", action: "New Entry" });
    if (gate.block) return { alertGate: gate.block };
    let link = "";
    await gate.commit(
      () =>
        store.transaction(async (tx) => {
          const s = await tx.get("vehicleSales", saleId);
          if (!s || s.status !== "In Progress" || s.step < 2) throw new RuleError("This billing was changed meanwhile; open it again.");
          const fresh = await tx.get("vehicles", vehicle.id);
          if (fresh?.status !== "STOCK") throw new RuleError(`The vehicle is ${fresh?.status ?? "missing"} in the Vehicle Master; it can no longer be invoiced.`);
          const invoice = splitGst(price, s.rto.gstRate, s.rto.igst === 0, received);
          await tx.update("vehicleSales", saleId, {
            step: 3,
            status: "Invoiced",
            invoice,
            registrationNo,
            registrationDate: v.registrationDate,
            insuranceCompany: v.insuranceCompany,
            insurancePolicyNo: v.insurancePolicyNo,
            insuranceDate: v.insuranceDate,
            insuranceExpiryDate: v.insuranceExpiryDate,
            seller: profile,
            history: [...s.history, { at: at(), by: user.username, changes: [`Step 3 (Tax Invoice) saved: ${money(price)}, ${registrationNo}, ${v.insuranceCompany}; vehicle marked SOLD, service branch ${serviceBranch.name}`] }],
          });
          const updated = await tx.update("vehicles", vehicle.id, {
            status: "SOLD",
            customerName: s.customerName,
            mobileNo: s.mobile,
            customerType: s.customerType,
            registrationDate: v.registrationDate,
            registrationNo,
            salesBranchName: fresh.salesBranchName || branch?.name || "",
            serviceBranchId: serviceBranch.id,
            insuranceCompany: v.insuranceCompany,
            insurancePolicyNo: v.insurancePolicyNo,
            insuranceExpiryDate: v.insuranceExpiryDate,
          });
          link = await syncServiceTracker(tx, updated);
          await audit(
            user,
            "update",
            "vehicle billing",
            saleId,
            `Tax invoice ${s.invoiceNo} for ${s.chassisNo}: ${s.customerName}, ${money(price)}, ${registrationNo} reg. ${v.registrationDate}; vehicle SOLD, Service Tracker of ${serviceBranch.name} ${link}`,
            { dealerId: s.dealerId, branchId: s.branchId },
            tx,
          );
        }),
      () => ({ id: saleId, href: `/vehicle-billing/${saleId}` }),
    );
    return { ok: true };
  });
  if (result.ok) redirect(`/vehicle-billing/${saleId}?saved=3`);
  return result;
}

/**
 * Changes a bill after its Tax Invoice. GST rate and seller details stay as invoiced. Only the
 * fields changed here go to the Vehicle Master, so a later RTO / insurance update there is kept.
 */
export async function modifyInvoicedSaleAction(saleId: string, _prev: ActionState, formData: FormData): Promise<ActionState> {
  const result = await guarded(async () => {
    const user = await assertModule("vehicleBilling");
    const sale = await getOwned(user, "vehicleSales", saleId);
    if (sale.status !== "Invoiced") throw new RuleError("Only an invoiced bill is modified here.");
    const vehicle = await getOwned(user, "vehicles", sale.vehicleId);
    const parsed = parseForm(modifySections, formData);
    if ("state" in parsed) return parsed.state;
    const v = parsed.values;
    const store = getStore();
    const errors: Record<string, string> = {};
    const aadhaar = digits(v.aadhaar);
    if (v.aadhaar && aadhaar.length !== 12) errors.aadhaar = "Aadhaar must have 12 digits.";
    if (v.pan && !PAN_RE.test(v.pan)) errors.pan = "Enter a valid PAN, e.g. ABCDE1234F.";
    if (v.pinCode && !/^\d{6}$/.test(v.pinCode)) errors.pinCode = "PIN code must have 6 digits.";
    if (vehicle.billingDate && v.invoiceDate < vehicle.billingDate) errors.invoiceDate = "Invoice date cannot be before the TVSM billing date.";
    else if (sale.form21 && v.invoiceDate > sale.form21.deliveryDate) errors.invoiceDate = "Invoice date cannot be after the Form 21 delivery date; correct Form 21 first.";
    const sameNo = (await store.list("vehicleSales", { dealerId: sale.dealerId, invoiceNo: v.invoiceNo })).find((s) => s.id !== saleId);
    if (sameNo) errors.invoiceNo = `Invoice no. ${v.invoiceNo} is already used (chassis ${sameNo.chassisNo}).`;
    const registrationNo = normalizeRegNo(v.registrationNo);
    if (!isRegNo(registrationNo)) errors.registrationNo = "Enter a valid registration number, e.g. DL1LAB1234.";
    else if (registrationNo !== sale.registrationNo) {
      const same = (await store.list("vehicles", { dealerId: vehicle.dealerId, registrationNo }, { fields: ["chassisNo"] })).find((x) => x.id !== vehicle.id);
      if (same) errors.registrationNo = `Registration number already used for chassis ${same.chassisNo}.`;
    }
    if (v.registrationDate < v.invoiceDate) errors.registrationDate = "Registration date cannot be before the invoice date.";
    if (v.insuranceExpiryDate <= v.insuranceDate) errors.insuranceExpiryDate = "Expiry date must be after the insurance date.";
    const received = Number(v.received || 0);
    if (received > Number(v.price)) errors.received = "Received cannot be more than the invoice price.";
    const masters = await billingMasters(sale.dealerId);
    if (v.financierName !== sale.financierName && !activeName(masters, "Financier", v.financierName)) errors.financierName = "Choose a financier from the Financier master.";
    if (v.insuranceCompany !== sale.insuranceCompany && !activeName(masters, "Insurance", v.insuranceCompany)) errors.insuranceCompany = "Choose an insurance company from the Insurance master.";
    if (Object.keys(errors).length) return fail(errors);
    if (v.customerType !== sale.customerType) await assertCustomerType(sale.branchId, v.customerType);
    const serviceBranch = await assertServiceBranch(vehicle, v.serviceBranchId);
    const oldServiceBranch = (await store.get("branches", currentServiceBranch(vehicle)))?.name ?? "";

    const gate = await alertGate(user, formData, { dealerId: vehicle.dealerId, refs: [{ frameNo: vehicle.chassisNo }], module: "Vehicle Billing", action: "Edit" });
    if (gate.block) return { alertGate: gate.block };
    await gate.commit(
      () =>
        store.transaction(async (tx) => {
          const s = await tx.get("vehicleSales", saleId);
          if (!s || s.status !== "Invoiced" || !s.finance || !s.invoice) throw new RuleError("This billing was changed meanwhile; open it again.");
          const fresh = await tx.get("vehicles", s.vehicleId);
          if (fresh?.status !== "SOLD") throw new RuleError(`The vehicle is ${fresh?.status ?? "missing"} in the Vehicle Master; this bill can no longer be modified.`);
          const text = {
            invoiceNo: v.invoiceNo,
            invoiceDate: v.invoiceDate,
            customerName: v.customerName,
            relationName: v.relationName,
            address: v.address,
            pinCode: v.pinCode,
            state: v.state,
            mobile: v.mobile,
            dob: v.dob,
            aadhaar,
            pan: v.pan,
            customerType: v.customerType,
            colour: v.colour,
            financierName: v.financierName,
            registrationNo,
            registrationDate: v.registrationDate,
            insuranceCompany: v.insuranceCompany,
            insurancePolicyNo: v.insurancePolicyNo,
            insuranceDate: v.insuranceDate,
            insuranceExpiryDate: v.insuranceExpiryDate,
          };
          const changed = (k: keyof typeof text) => (s[k] ?? "") !== text[k];
          const labels = new Map(modifySections.flatMap((x) => x.fields).map((f) => [f.name, f.label]));
          const changes = (Object.keys(text) as (keyof typeof text)[])
            .filter(changed)
            // identity numbers are not written into the history
            .map((k) => (k === "aadhaar" || k === "pan" ? `${labels.get(k)} changed` : `${labels.get(k)}: ${s[k] || "blank"} → ${text[k] || "blank"}`));
          const amount = (label: string, from: number, to: number) => from !== to && changes.push(`${label}: ${money(from)} → ${money(to)}`);
          amount("RTO price", s.rto.price, Number(v.rtoPrice));
          amount("Finance price", s.finance.price, Number(v.financePrice));
          amount("Invoice price", s.invoice.price, Number(v.price));
          amount("Received", s.invoice.received, received);
          const moved = currentServiceBranch(fresh) !== serviceBranch.id;
          if (moved) changes.push(`Service branch: ${oldServiceBranch} → ${serviceBranch.name}`);
          if (!changes.length) throw new RuleError("Nothing was changed.");
          const sameState = stateCode(v.state) === stateCode(s.seller.state);
          await tx.update("vehicleSales", saleId, {
            ...text,
            fy: fyOf(v.invoiceDate),
            rto: splitGst(Number(v.rtoPrice), s.rto.gstRate, sameState),
            finance: { ...s.finance, ...splitGst(Number(v.financePrice), s.finance.gstRate, sameState) },
            invoice: splitGst(Number(v.price), s.invoice.gstRate, sameState, received),
            history: [...s.history, { at: at(), by: user.username, changes: [`Bill modified (${v.reason})`, ...changes] }],
          });
          const patch = {
            ...(moved ? { serviceBranchId: serviceBranch.id } : {}),
            ...(changed("customerName") ? { customerName: text.customerName } : {}),
            ...(changed("mobile") ? { mobileNo: text.mobile } : {}),
            ...(changed("customerType") ? { customerType: text.customerType } : {}),
            ...(changed("registrationNo") ? { registrationNo } : {}),
            ...(changed("registrationDate") ? { registrationDate: text.registrationDate } : {}),
            ...(changed("insuranceCompany") ? { insuranceCompany: text.insuranceCompany } : {}),
            ...(changed("insurancePolicyNo") ? { insurancePolicyNo: text.insurancePolicyNo } : {}),
            ...(changed("insuranceExpiryDate") ? { insuranceExpiryDate: text.insuranceExpiryDate } : {}),
          };
          if (Object.keys(patch).length) await syncServiceTracker(tx, await tx.update("vehicles", s.vehicleId, patch));
          await audit(user, "update", "vehicle billing", saleId, `Invoiced bill ${s.invoiceNo} of ${s.chassisNo} modified (${v.reason}): ${changes.join("; ")}`, { dealerId: s.dealerId, branchId: s.branchId }, tx);
        }),
      () => ({ id: saleId, href: `/vehicle-billing/${saleId}` }),
    );
    return { ok: true };
  });
  if (result.ok) redirect(`/vehicle-billing/${saleId}?saved=modified`);
  return result;
}

/** Form 21 from the RTO step: details are saved with the sale (history kept) and printed. */
export async function saveForm21Action(saleId: string, _prev: ActionState, formData: FormData): Promise<ActionState> {
  const result = await guarded(async () => {
    const user = await assertModule("vehicleBilling");
    const sale = await getOwned(user, "vehicleSales", saleId);
    if (sale.status === "Cancelled") throw new RuleError("This billing is cancelled.");
    const model = modelFor(await billingMasters(sale.dealerId, "Model"), sale.modelDescription);
    const parsed = parseForm(form21Sections(model, sale.form21?.specs.form21Body), formData);
    if ("state" in parsed) return parsed.state;
    const v = parsed.values;
    if (!/^(0?[1-9]|1[0-2])\/\d{4}$/.test(v.mfgMonthYear)) return fail({ mfgMonthYear: "Enter month/year, e.g. 9/2026." });
    if (v.deliveryDate < sale.invoiceDate) return fail({ deliveryDate: "Delivery date cannot be before the invoice date." });
    const specs = { ...Object.fromEntries(FORM21_SPEC_FIELDS.map(([k]) => [k, model?.[k] ?? ""])), form21Body: v.form21Body, otherAxle: v.otherAxle, tandemAxle: v.tandemAxle };
    const store = getStore();
    await store.transaction(async (tx) => {
      const s = await tx.get("vehicleSales", saleId);
      if (!s) throw new RuleError("Billing not found.");
      const again = !!s.form21;
      await tx.update("vehicleSales", saleId, {
        relationName: v.relationName,
        form21: { deliveryDate: v.deliveryDate, tempSame: v.tempSame, tempAddress: v.tempSame === "Yes" ? "" : v.tempAddress, mfgMonthYear: v.mfgMonthYear, cngKitNo: v.cngKitNo ?? "", cngCylinderNo: v.cngCylinderNo ?? "", savedAt: at(), savedBy: user.username, specs },
        history: [...s.history, { at: at(), by: user.username, changes: [again ? "Form 21 corrected and made again" : "Form 21 made"] }],
      });
      await audit(user, again ? "update" : "create", "vehicle billing", saleId, `Form 21 ${again ? "corrected" : "made"} for ${s.chassisNo} (${s.invoiceNo})`, { dealerId: s.dealerId, branchId: s.branchId }, tx);
    });
    return { ok: true };
  });
  if (result.ok) redirect(`/vehicle-billing/${saleId}?saved=form21`);
  return result;
}

/** Cancels a billing that is not invoiced yet (its invoice number is not used again). */
export async function cancelSaleAction(saleId: string): Promise<ActionState> {
  return guarded(async () => {
    const { user, sale } = await openSale(saleId);
    const store = getStore();
    await store.transaction(async (tx) => {
      const s = await tx.get("vehicleSales", saleId);
      if (!s || s.status !== "In Progress") throw new RuleError("Only a billing that is not invoiced can be cancelled.");
      await tx.update("vehicleSales", saleId, { status: "Cancelled", cancelReason: `Cancelled by ${user.username} on ${todayIST()}`, history: [...s.history, { at: at(), by: user.username, changes: ["Billing cancelled; vehicle stays in STOCK"] }] });
      await audit(user, "status", "vehicle billing", saleId, `Billing ${s.invoiceNo} of ${s.chassisNo} cancelled`, { dealerId: s.dealerId, branchId: s.branchId }, tx);
    });
    return { ok: true, message: `Billing ${sale.invoiceNo} cancelled. The vehicle stays in STOCK.` };
  });
}

