import "server-only";
import { todayIST } from "@/lib/dates";
import { isRegNo, normalizeFrame, normalizeRegNo } from "@/lib/format";
import type { SessionUser } from "@/lib/permissions";
import { ACCIDENT_STATUSES, autoClaimStatus, serviceDueDates, serviceType, validateAccidentShares } from "@/lib/rules";
import { EMPLOYEE_DEPARTMENTS, EMPLOYEE_DESIGNATIONS, type Branch, type Claim, type ClaimType, type Dealer, type ServiceVehicle, type Vehicle } from "@/lib/types";
import type { UploadKey, UploadRowResult } from "@/lib/uploads";
import { auditDocket, deliveredPatch, docketErrors, EMPTY_DOCKET, FIRST_DOCKET, firstDocket } from "@/server/modules/courierDockets";
import { canSeeSalary, employeeSerial, freeEmployeeCode, reserveEmployeeId, takenEmployeeCodes } from "@/server/modules/employees";
import { serviceBranches, STOCK_LOCATIONS, syncServiceTracker } from "@/server/modules/vehicles";
import { getStore, type DataStore } from "@/server/store";
import { amount, code, date, mobile, required, RowError, text, type Cell, type SheetRow } from "./excel";

export interface UploadContext {
  user: SessionUser;
  dealer: Dealer;
  /** null for dealer-wide uploads (RTO) */
  branch: Branch | null;
}

type Processor = (rows: SheetRow[], ctx: UploadContext) => Promise<UploadRowResult[]>;

const ok = (row: number, ref: string, status: UploadRowResult["status"], message: string): UploadRowResult => ({ row, ref: ref || "—", status, message });

function failMessage(err: unknown): string {
  if (err instanceof RowError) return err.message;
  console.error(err);
  return "This row could not be saved. Please try again.";
}

/** Rows of all-or-nothing uploads are saved in chunks (Firestore allows 500 writes per transaction). */
async function inChunks<T>(items: T[], size: number, fn: (chunk: T[], tx: DataStore) => Promise<void>): Promise<void> {
  for (let i = 0; i < items.length; i += size) {
    const chunk = items.slice(i, i + size);
    await getStore().transaction((tx) => fn(chunk, tx));
  }
}

// ---------------------------------------------------------------------------
// PDI: create STOCK vehicles; duplicates skipped (never overwritten)
// ---------------------------------------------------------------------------

function stockLocation(value: string): string {
  const known = STOCK_LOCATIONS.find((l) => l.toLowerCase() === value.toLowerCase());
  return known ?? value;
}

const pdi: Processor = async (rows, { dealer, branch }) => {
  const store = getStore();
  // every dealer's vehicles (numbers only): a vehicle can be in one dealer's DMS only
  const [everywhere, dealers] = await Promise.all([store.list("vehicles", undefined, { fields: ["chassisNo", "engineNo"] }), store.list("dealers")]);
  const existing = everywhere.filter((v) => v.dealerId === dealer.id);
  const chassisTaken = new Set(existing.map((v) => normalizeFrame(v.chassisNo)));
  const engineTaken = new Set(existing.map((v) => normalizeFrame(v.engineNo)).filter(Boolean));
  const dealerName = new Map(dealers.map((d) => [d.id, `${d.name} (${d.code})${d.city ? `, ${d.city}` : ""}`]));
  const elsewhereChassis = new Map<string, string>();
  const elsewhereEngine = new Map<string, string>();
  for (const v of everywhere) {
    if (v.dealerId === dealer.id) continue;
    if (v.chassisNo) elsewhereChassis.set(normalizeFrame(v.chassisNo), v.dealerId);
    if (v.engineNo) elsewhereEngine.set(normalizeFrame(v.engineNo), v.dealerId);
  }
  const seen = new Set<string>();
  const results: UploadRowResult[] = [];

  for (const r of rows) {
    const chassisNo = code(r.get("chassisNo"), 30);
    try {
      required(chassisNo, "Chassis Number");
      if (seen.has(chassisNo)) {
        results.push(ok(r.row, chassisNo, "Skipped", "Same chassis number appears earlier in this file."));
        continue;
      }
      const tvsmInvoiceNo = required(code(r.get("tvsmInvoiceNo")), "TVSM Invoice Number");
      const modelDescription = required(text(r.get("modelDescription"), 120), "Model / Part Description");
      const location = required(text(r.get("stockLocation"), 60), "Stock Location");
      const purchaseRaw = text(r.get("purchaseType")).toUpperCase();
      const purchaseType = purchaseRaw === "TVSM" ? "TVSM" : purchaseRaw === "DEALER" ? "DEALER" : null;
      if (!purchaseType) throw new RowError("Purchase Type must be TVSM or Dealer.");
      const purchaseDealerName = purchaseType === "DEALER" ? required(text(r.get("purchaseDealerName"), 120), "Purchase Dealer Name (Purchase Type is Dealer)") : "";
      const purchaseDealerCode = purchaseType === "DEALER" ? code(r.get("purchaseDealerCode"), 30) : "";
      const purchaseDealerCity = purchaseType === "DEALER" ? text(r.get("purchaseDealerCity"), 80) : "";
      const billingDate = date(r.get("billingDate"), "Billing Date", { required: true, notFuture: true });
      const engineNo = code(r.get("engineNo"), 30);
      seen.add(chassisNo);

      if (chassisTaken.has(chassisNo)) {
        results.push(ok(r.row, chassisNo, "Skipped", "Chassis number already exists in this dealer's vehicles; not added again."));
        continue;
      }
      if (engineNo && engineTaken.has(engineNo)) {
        results.push(ok(r.row, chassisNo, "Skipped", `Engine number ${engineNo} already exists in this dealer's vehicles.`));
        continue;
      }
      const otherDealer = elsewhereChassis.get(chassisNo) ?? (engineNo ? elsewhereEngine.get(engineNo) : undefined);
      if (otherDealer) {
        results.push(ok(r.row, chassisNo, "Skipped", `Already in the DMS of another dealer: ${dealerName.get(otherDealer) ?? "another dealer"}. Not added.`));
        continue;
      }
      await getStore().create("vehicles", {
        dealerId: dealer.id,
        branchId: branch!.id,
        chassisNo,
        engineNo,
        batterySlNo: code(r.get("batterySlNo")),
        tvsmInvoiceNo,
        billingDate,
        modelDescription,
        stockLocation: stockLocation(location),
        purchaseType,
        purchaseDealerName,
        purchaseDealerCode,
        purchaseDealerCity,
        status: "STOCK",
        remark: "",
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
      });
      chassisTaken.add(chassisNo);
      if (engineNo) engineTaken.add(engineNo);
      results.push(ok(r.row, chassisNo, "Added", "Saved as STOCK."));
    } catch (err) {
      results.push(ok(r.row, chassisNo, "Failed", failMessage(err)));
    }
  }
  return results;
};

// ---------------------------------------------------------------------------
// RTO: existing vehicle -> SOLD + Service Tracker (services 1-6)
// ---------------------------------------------------------------------------

const rto: Processor = async (rows, { user, dealer }) => {
  const store = getStore();
  const [vehicles, customerTypes, workshops] = await Promise.all([store.list("vehicles", { dealerId: dealer.id }), store.list("customerTypes", { dealerId: dealer.id }), serviceBranches(dealer.id)]);
  const visible = user.role === "BRANCH" ? vehicles.filter((v) => v.branchId === user.branchId) : vehicles;
  const byChassis = new Map<string, Vehicle>(visible.map((v) => [normalizeFrame(v.chassisNo), v]));
  const regTaken = new Set(vehicles.map((v) => v.registrationNo ?? "").filter(Boolean));
  const seen = new Set<string>();
  const results: UploadRowResult[] = [];

  for (const r of rows) {
    const chassisNo = code(r.get("chassisNo"), 30);
    try {
      required(chassisNo, "Chassis Number");
      if (seen.has(chassisNo)) throw new RowError("Same chassis number appears earlier in this file.");
      seen.add(chassisNo);
      const customerName = required(text(r.get("customerName"), 120), "Customer Name");
      const mobileNo = mobile(r.get("mobileNo"), "Mobile Number", { required: true });
      const salesBranchName = required(text(r.get("salesBranchName"), 120), "Sales Branch");
      const serviceBranchRaw = text(r.get("serviceBranch"), 120);
      const serviceBranch = workshops.filter((b) => [b.name, b.code].some((x) => x.trim().toLowerCase() === serviceBranchRaw.toLowerCase()));
      if (serviceBranchRaw && !serviceBranch.length) throw new RowError(`Service Branch "${serviceBranchRaw}" is not an active service branch of this dealer.`);
      if (serviceBranch.length > 1) throw new RowError(`More than one branch is named "${serviceBranchRaw}"; enter the branch code.`);
      const registrationDate = date(r.get("registrationDate"), "Registration Date", { required: true, notFuture: true });
      const customerTypeRaw = text(r.get("customerType"), 60);
      const insuranceCompany = text(r.get("insuranceCompany"), 120);
      const insurancePolicyNo = code(r.get("insurancePolicyNo"), 60);
      const insuranceExpiryDate = date(r.get("insuranceExpiryDate"), "Insurance Expiry Date");
      const registrationNo = normalizeRegNo(text(r.get("registrationNo"), 20));
      if (registrationNo && !isRegNo(registrationNo)) throw new RowError(`Registration No "${registrationNo}" is not a valid vehicle number (e.g. MH12AB1234).`);
      if (registrationNo && regTaken.has(registrationNo)) throw new RowError(`Registration No ${registrationNo} is already used for another vehicle.`);

      const vehicle = byChassis.get(chassisNo);
      if (!vehicle) throw new RowError("Chassis number not found in Vehicle Master. Add the PDI entry first.");
      if (vehicle.status === "OTHER DEALER SOLD") {
        results.push(ok(r.row, chassisNo, "Skipped", "Sold to another dealer; not processed as a retail RTO."));
        continue;
      }
      if (vehicle.status === "SOLD") {
        results.push(ok(r.row, chassisNo, "Skipped", "Vehicle is already SOLD; not updated again."));
        continue;
      }
      if (vehicle.billingDate && registrationDate < vehicle.billingDate) throw new RowError("Registration Date cannot be before the TVSM billing date.");
      let customerType = "";
      if (customerTypeRaw) {
        const match = customerTypes.find((c) => c.active && c.branchId === vehicle.branchId && c.name.toLowerCase() === customerTypeRaw.toLowerCase());
        if (!match) throw new RowError(`Customer Type "${customerTypeRaw}" is not set up for this vehicle's branch.`);
        customerType = match.name;
      }

      await store.transaction(async (tx) => {
        const current = await tx.get("vehicles", vehicle.id);
        if (!current || current.status !== "STOCK") throw new RowError("Vehicle is no longer in STOCK.");
        const updated = await tx.update("vehicles", vehicle.id, {
          status: "SOLD",
          customerName,
          mobileNo,
          customerType,
          registrationDate,
          registrationNo,
          salesBranchName,
          ...(serviceBranch[0] ? { serviceBranchId: serviceBranch[0].id } : {}),
          insuranceCompany,
          insurancePolicyNo,
          insuranceExpiryDate,
        });
        await syncServiceTracker(tx, updated);
      });
      vehicle.status = "SOLD";
      if (registrationNo) regTaken.add(registrationNo);
      results.push(ok(r.row, chassisNo, "Updated", `RTO saved: vehicle SOLD and added to Service Tracker${serviceBranch[0] ? ` of ${serviceBranch[0].name}` : ""}.`));
    } catch (err) {
      results.push(ok(r.row, chassisNo, "Failed", failMessage(err)));
    }
  }
  return results;
};

// ---------------------------------------------------------------------------
// Warranty / FSC claims (Super Admin; all-or-nothing)
// ---------------------------------------------------------------------------

/** Blank keeps the stored value (null = not entered); otherwise the amount. */
function optionalAmount(value: Cell, label: string, current: number | null | undefined): number | null {
  if (value === null || String(value).trim() === "") return current ?? null;
  return amount(value, label);
}

function claimProcessor(type: ClaimType): Processor {
  return async (rows, { user, dealer, branch }) => {
    const existing = await getStore().list("claims", { dealerId: dealer.id, branchId: branch!.id, claimType: type });
    const byRef = new Map(existing.map((c) => [c.invoiceNo.trim().toUpperCase(), c]));
    const seen = new Set<string>();
    const results: UploadRowResult[] = [];
    const prepared: { row: number; ref: string; existing?: Claim; data: Omit<Claim, "id" | "createdAt" | "updatedAt"> }[] = [];

    for (const r of rows) {
      const ref = text(r.get("invoiceNo"), 40).toUpperCase();
      try {
        required(ref, "Ref No");
        if (seen.has(ref)) throw new RowError(`Ref No ${ref} appears more than once in this file.`);
        seen.add(ref);
        const invoiceDate = date(r.get("invoiceDate"), "Date", { required: true, notFuture: true });
        const claimValue = amount(r.get("claimValue"), "Claim Value", { required: true });
        const creditValue = amount(r.get("creditValue"), "Credit Value");
        const current = byRef.get(ref);
        if (current && type === "Warranty") throw new RowError(`Ref No ${ref} already exists for this branch.`);
        const rejectionValue = current?.rejectionValue ?? 0;
        // blank cells keep the saved courier details; a saved delivery date is corrected only on the docket (with a reason)
        const before = current ? firstDocket(current) : EMPTY_DOCKET;
        const fileDelivery = date(r.get("deliveryDate"), "Delivery Date", { notFuture: true });
        const docket = {
          ...before,
          lrNo: code(r.get("lrNo")) || before.lrNo,
          lrDate: date(r.get("lrDate"), "LR Date", { notFuture: true }) || before.lrDate,
          courierName: text(r.get("courierName"), 80) || before.courierName,
          deliveryDate: before.deliveryDate || fileDelivery,
        };
        const wrong = docketErrors(before, docket, (current?.extraDockets ?? []).map((d) => d.lrNo), "");
        if (wrong.deliveryDate) throw new RowError(wrong.deliveryDate);
        if (docket.lrNo && wrong.lrNo) throw new RowError(wrong.lrNo);
        const keptDelivery = !!before.deliveryDate && !!fileDelivery && fileDelivery !== before.deliveryDate;
        const notes = [text(r.get("excelClaimType"), 80) && `Excel claim type: ${text(r.get("excelClaimType"), 80)}`, text(r.get("excelStatus"), 60) && `Excel status: ${text(r.get("excelStatus"), 60)}`]
          .filter(Boolean)
          .join("; ");
        prepared.push({
          row: r.row,
          ref,
          existing: current,
          data: {
            dealerId: dealer.id,
            branchId: branch!.id,
            claimType: type,
            invoiceNo: ref,
            invoiceDate,
            sapRsoNo: code(r.get("sapRsoNo")),
            ...docket,
            ...deliveredPatch(before, docket, user),
            claimValue,
            deliveryStatus: docket.deliveryDate ? "Delivered" : "On The Way",
            creditDate: date(r.get("creditDate"), "Credit Date", { notFuture: true }),
            creditValue,
            rejectionValue,
            status: autoClaimStatus(claimValue, creditValue, rejectionValue),
            holdReason: "",
            ...(type === "FSC"
              ? {
                  partsAmount: optionalAmount(r.get("partsAmount"), "Parts Amount", current?.partsAmount),
                  labourAmount: optionalAmount(r.get("labourAmount"), "Labour Amount", current?.labourAmount),
                }
              : {}),
            remarks: current ? (notes ? `${current.remarks ? `${current.remarks}\n` : ""}${notes}` : current.remarks) : notes,
          },
        });
        results.push(ok(r.row, ref, current ? "Updated" : "Added", current ? `Existing claim updated.${keptDelivery ? " Its saved delivery date was kept; correct it on the docket." : ""}` : `Saved as ${autoClaimStatus(claimValue, creditValue, rejectionValue)}.`));
      } catch (err) {
        results.push(ok(r.row, ref, "Failed", failMessage(err)));
      }
    }

    if (results.some((x) => x.status === "Failed")) return blockAll(results);

    await inChunks(prepared, 200, async (chunk, tx) => {
      for (const p of chunk) {
        if (p.existing) {
          await tx.update("claims", p.existing.id, p.data);
          await auditDocket(user, p.existing, FIRST_DOCKET, firstDocket(p.existing), firstDocket(p.data), "", tx);
        } else {
          const clash = await tx.list("claims", { dealerId: dealer.id, branchId: branch!.id, claimType: type, invoiceNo: p.ref });
          if (clash.length) throw new RowError(`Ref No ${p.ref} was added by someone else meanwhile. Upload again.`);
          const made = await tx.create("claims", p.data);
          await auditDocket(user, made, FIRST_DOCKET, EMPTY_DOCKET, firstDocket(p.data), "", tx);
        }
      }
    });
    return results;
  };
}

/** All-or-nothing: when any row failed, nothing is saved and valid rows are reported as not saved. */
function blockAll(results: UploadRowResult[]): UploadRowResult[] {
  return results.map((x) => (x.status === "Failed" ? x : { ...x, status: "Skipped", message: "Not saved: fix the failed rows and upload the file again." }));
}

// ---------------------------------------------------------------------------
// Accident claims (Super Admin; all-or-nothing)
// ---------------------------------------------------------------------------

const accident: Processor = async (rows, { dealer, branch }) => {
  const existing = await getStore().list("accidentClaims", { dealerId: dealer.id, branchId: branch!.id });
  const taken = new Set(existing.map((a) => a.claimNo.trim().toUpperCase()));
  const seen = new Set<string>();
  const results: UploadRowResult[] = [];
  const prepared: Parameters<DataStore["create"]>[1][] = [];
  const today = todayIST();

  for (const r of rows) {
    const claimNo = text(r.get("claimNo"), 40).toUpperCase();
    try {
      required(claimNo, "Claim ID");
      if (seen.has(claimNo)) throw new RowError(`Claim ID ${claimNo} appears more than once in this file.`);
      seen.add(claimNo);
      if (taken.has(claimNo)) throw new RowError(`Claim ID ${claimNo} already exists for this branch.`);
      const statusRaw = text(r.get("status"), 60) || "Claim Intimated";
      const status = ACCIDENT_STATUSES.find((s) => s.toLowerCase() === statusRaw.toLowerCase());
      if (!status) throw new RowError(`Invalid Claim Status "${statusRaw}". Use one of: ${ACCIDENT_STATUSES.join(", ")}.`);
      const intimationDate = date(r.get("intimationDate"), "Intimation Date", { notFuture: true });
      const finalBillAmount = amount(r.get("finalBillAmount"), "Final Bill Amount");
      const hasShares = text(r.get("insuranceShareAmount")) !== "" || text(r.get("customerShareAmount")) !== "";
      const insuranceShareAmount = hasShares ? amount(r.get("insuranceShareAmount"), "Insurance Share") : finalBillAmount;
      const customerShareAmount = hasShares ? amount(r.get("customerShareAmount"), "Customer Share") : 0;
      const shareError = validateAccidentShares({ finalBillAmount, insuranceShareAmount, customerShareAmount });
      if (shareError) throw new RowError(shareError);
      prepared.push({
        dealerId: dealer.id,
        branchId: branch!.id,
        claimNo,
        registrationNo: code(r.get("registrationNo"), 20),
        frameNo: code(r.get("frameNo"), 30),
        jobCardNo: code(r.get("jobCardNo"), 30),
        vehicleInDate: date(r.get("vehicleInDate"), "Vehicle In Date", { notFuture: true }) || intimationDate || today,
        customerName: text(r.get("customerName"), 120),
        customerMobile: mobile(r.get("customerMobile"), "Customer Mobile"),
        customerType: text(r.get("customerType"), 60),
        insuranceCompany: text(r.get("insuranceCompany"), 120),
        policyNo: text(r.get("policyNo"), 60),
        insuranceClaimNo: text(r.get("insuranceClaimNo"), 60),
        intimationDate,
        surveyorName: text(r.get("surveyorName"), 120),
        surveyorMobile: mobile(r.get("surveyorMobile"), "Surveyor Mobile"),
        surveyDate: date(r.get("surveyDate"), "Survey Date", { notFuture: true }),
        status,
        estimateAmount: amount(r.get("estimateAmount"), "Estimate Amount"),
        finalBillNo: "",
        finalBillDate: "",
        finalBillAmount,
        gstAmount: 0,
        insuranceShareAmount,
        customerShareAmount,
        insurancePayAmount: amount(r.get("insurancePayAmount"), "Insurance Pay Amount"),
        customerPayAmount: amount(r.get("customerPayAmount"), "Customer Pay Amount"),
        deliveryDate: date(r.get("deliveryDate"), "Delivery Date", { notFuture: true }),
        remarks: text(r.get("remarks"), 1000),
      } as never);
      results.push(ok(r.row, claimNo, "Added", `Saved as ${status}.`));
    } catch (err) {
      results.push(ok(r.row, claimNo, "Failed", failMessage(err)));
    }
  }

  if (results.some((x) => x.status === "Failed")) return blockAll(results);
  await inChunks(prepared, 200, async (chunk, tx) => {
    for (const data of chunk) await tx.create("accidentClaims", data as never);
  });
  return results;
};

// ---------------------------------------------------------------------------
// Service Tracker import: create or update by frame no (per branch)
// ---------------------------------------------------------------------------

async function createServices(tx: DataStore, sv: ServiceVehicle): Promise<void> {
  for (let n = 1; n <= 6; n++) {
    await tx.create("serviceEntries", {
      dealerId: sv.dealerId,
      branchId: sv.branchId,
      vehicleId: sv.id,
      serviceNo: n,
      ...serviceDueDates(sv.saleDate, n),
      serviceType: serviceType(n),
      appointmentDate: "",
      completedDate: "",
      billAmount: 0,
      paymentStatus: "Pending",
      serviceInvoiceNo: "",
      serviceCenter: "",
      advisorName: "",
      remarks: "",
    });
  }
}

const service: Processor = async (rows, { dealer, branch }) => {
  const store = getStore();
  const existing = await store.list("serviceVehicles", { dealerId: dealer.id, branchId: branch!.id });
  const byFrame = new Map(existing.map((v) => [normalizeFrame(v.frameNo), v]));
  const seen = new Set<string>();
  const results: UploadRowResult[] = [];

  for (const r of rows) {
    const frameNo = code(r.get("frameNo"), 30);
    try {
      required(frameNo, "Frame No");
      if (seen.has(frameNo)) throw new RowError("Duplicate Frame No in this file.");
      seen.add(frameNo);
      const saleDate = date(r.get("saleDate"), "Sale Date", { required: true, notFuture: true });
      const data = {
        tvsmBillingDate: date(r.get("tvsmBillingDate"), "TVSM Billing Date", { notFuture: true }),
        tvsmInvoiceNo: code(r.get("tvsmInvoiceNo")),
        partDesc: text(r.get("partDesc"), 120),
        saleDate,
        customerName: text(r.get("customerName"), 120),
        mobileNumber: mobile(r.get("mobileNumber"), "Mobile Number"),
        frameNo,
        engNo: code(r.get("engNo"), 30),
      };
      if (data.tvsmBillingDate && saleDate < data.tvsmBillingDate) throw new RowError("Sale Date cannot be before the TVSM Billing Date.");
      const current = byFrame.get(frameNo);
      if (current?.sourceVehicleId) {
        results.push(ok(r.row, frameNo, "Skipped", "Linked to Vehicle Master (RTO); update it from the vehicle instead."));
        continue;
      }
      await store.transaction(async (tx) => {
        if (current) {
          await tx.update("serviceVehicles", current.id, data);
          if (current.saleDate !== saleDate) {
            for (const e of await tx.list("serviceEntries", { vehicleId: current.id })) {
              if (!e.completedDate) await tx.update("serviceEntries", e.id, serviceDueDates(saleDate, e.serviceNo));
            }
          }
        } else {
          const sv = await tx.create("serviceVehicles", {
            dealerId: dealer.id,
            branchId: branch!.id,
            ...data,
            customerType: "",
            purchaseType: "",
            purchaseDealerName: "",
            assignedCre: "",
            sourceVehicleId: "",
          });
          await createServices(tx, sv);
          byFrame.set(frameNo, sv);
        }
      });
      results.push(ok(r.row, frameNo, current ? "Updated" : "Added", current ? "Vehicle details updated." : "Added with services 1-6."));
    } catch (err) {
      results.push(ok(r.row, frameNo, "Failed", failMessage(err)));
    }
  }
  return results;
};

// ---------------------------------------------------------------------------
// Employees: new employees, codes in series per branch; duplicates skipped
// ---------------------------------------------------------------------------

const employees: Processor = async (rows, { user, dealer, branch }) => {
  const existing = await getStore().list("employees", { branchId: branch!.id });
  const taken = await takenEmployeeCodes();
  // salaries are imported only by users who may see them
  const withSalary = canSeeSalary(user);
  const mobiles = new Set(existing.map((e) => e.mobile).filter(Boolean));
  const names = new Set(existing.map((e) => `${e.name.toLowerCase()}|${e.designation}`));
  let serial = existing.reduce((m, e) => Math.max(m, employeeSerial(e)), 0);
  const results: UploadRowResult[] = [];
  for (const r of rows) {
    const name = text(r.get("name"), 80).replace(/\s+/g, " ");
    try {
      required(name, "Name");
      const mob = mobile(r.get("mobile"), "Mobile", { required: true });
      const deptRaw = text(r.get("department")).toLowerCase();
      const department = EMPLOYEE_DEPARTMENTS.find((d) => d.toLowerCase() === deptRaw);
      if (!department) throw new RowError("Department must be Sales, Service or Finance.");
      const desRaw = text(r.get("designation")).toLowerCase();
      const designation = desRaw ? EMPLOYEE_DESIGNATIONS.find((d) => d.toLowerCase() === desRaw) : "Other";
      if (!designation) throw new RowError(`Designation must be one of: ${EMPLOYEE_DESIGNATIONS.join(", ")}.`);
      const salaryCell = r.get("salary");
      const salary = !withSalary || salaryCell === null || salaryCell === undefined || String(salaryCell).trim() === "" ? null : amount(salaryCell, "Salary");
      const joiningDate = date(r.get("joiningDate"), "Date of joining");
      if (mobiles.has(mob)) {
        results.push(ok(r.row, name, "Skipped", `Mobile ${mob} is already an employee of this branch.`));
        continue;
      }
      if (names.has(`${name.toLowerCase()}|${designation}`)) {
        results.push(ok(r.row, name, "Skipped", `A ${designation.toLowerCase()} named ${name} already exists in this branch.`));
        continue;
      }
      const { code, serial: next } = await getStore().transaction(async (tx) => {
        const free = await freeEmployeeCode(tx, name, serial + 1, taken);
        const e = await tx.create("employees", { dealerId: dealer.id, branchId: branch!.id, name, mobile: mob, department, designation, salary, joiningDate, active: true, employeeCode: free.code, codeSerial: free.serial });
        await reserveEmployeeId(tx, e);
        return free;
      });
      serial = next;
      taken.add(code);
      mobiles.add(mob);
      names.add(`${name.toLowerCase()}|${designation}`);
      results.push(ok(r.row, name, "Added", `Employee ID ${code}.`));
    } catch (err) {
      results.push(ok(r.row, name, "Failed", failMessage(err)));
    }
  }
  return results;
};

export const PROCESSORS: Record<UploadKey, Processor> = { employees, pdi, rto, warranty: claimProcessor("Warranty"), fsc: claimProcessor("FSC"), accident, service };
