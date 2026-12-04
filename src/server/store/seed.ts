import "server-only";
import { randomBytes, randomUUID } from "node:crypto";
import { mkdir, writeFile } from "node:fs/promises";
import path from "node:path";
import { addDays, nowISTLocal, todayIST } from "@/lib/dates";
import { round2 } from "@/lib/format";
import { autoClaimStatus, serviceDueDates, serviceType } from "@/lib/rules";
import type { DepartmentPasswords } from "@/lib/types";
import { hashPassword } from "@/server/auth/password";
import { localDataDir } from "./local";
import type { DataStore } from "./types";

/**
 * Fills an empty LOCAL store with FAKE demo data so every screen can be
 * tested. No real client data is used. Login passwords are random and are
 * written to .data/DEMO_LOGINS.md (git-ignored) - never to the repository.
 */

function makeRng(seed: number) {
  let s = seed >>> 0;
  return () => {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = s;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function demoPassword(): string {
  // letters + digits, satisfies the password policy
  return `Demo-${randomBytes(6).toString("base64url")}-${Math.floor(10 + Math.random() * 89)}`;
}

const FIRST = ["Aarav", "Vivaan", "Ishaan", "Rohan", "Kabir", "Anaya", "Diya", "Meera", "Sana", "Arjun", "Neha", "Kunal", "Pooja", "Rahul", "Simran", "Vikram"];
const LAST = ["Sharma", "Verma", "Gupta", "Singh", "Mehta", "Iyer", "Khan", "Patel", "Joshi", "Nair"];
const MODELS = ["iQube Electric S", "iQube ST", "Jupiter 125 Disc", "Ntorq 125 Race", "Raider 125", "Apache RTR 160 4V", "XL100 Heavy Duty", "Radeon 110"];
const INSURERS = ["Demo General Insurance", "Sample Assurance Co.", "Example Motor Insurance"];
const COMPLAINTS = ["Motor noise", "No power", "Chassis crack", "Frame alignment", "Controller fault"];
const OTHER_CLAIM_TYPES = ["Sales Promotion", "Exchange Bonus", "Service Camp", "Display Support", "Activity Claim"];
const DELAY_REASONS = ["Waiting for parts", "Customer approval pending", "Technician unavailable", "Insurance approval"];

export async function seedDemoData(store: DataStore): Promise<void> {
  const rnd = makeRng(20261204);
  const pick = <T,>(arr: readonly T[]): T => arr[Math.floor(rnd() * arr.length)];
  const int = (min: number, max: number) => Math.floor(min + rnd() * (max - min + 1));
  const today = todayIST();
  const fakeMobile = () => `90000${String(int(10000, 99999))}`;
  const name = () => `${pick(FIRST)} ${pick(LAST)}`;

  // Optional fixed demo passwords (e.g. for a Vercel preview where the local
  // file cannot be read). Otherwise random ones are generated.
  const superAdminPassword = process.env.DEMO_SUPERADMIN_PASSWORD || demoPassword();
  const dealerPassword = process.env.DEMO_USER_PASSWORD || demoPassword();

  await store.create("superAdmins", {
    username: "SUPERADMIN",
    passwordHash: await hashPassword(superAdminPassword),
    mobile: "9000000001",
    active: true,
  });

  const deptHash = await hashPassword(dealerPassword);
  const passwords: DepartmentPasswords = { sales: deptHash, service: deptHash, admin: deptHash };

  const dealerDefs = [
    { code: "DEMO01", name: "Demo Motors Pvt Ltd", branches: [["DEMO01-HQ", "Demo Motors - Main Road"], ["DEMO01-CC", "Demo Motors - City Centre"]] },
    { code: "SAMPLE02", name: "Sample Auto Agency", branches: [["SAMPLE02-HQ", "Sample Auto - Highway"]] },
  ] as const;

  const branchIds: { dealerId: string; branchId: string; branchName: string }[] = [];

  for (const d of dealerDefs) {
    const dealer = await store.create("dealers", { code: d.code, name: d.name, mobile: "9000000002", active: true, passwords });
    for (const [code, bname] of d.branches) {
      const branch = await store.create("branches", { dealerId: dealer.id, code, name: bname, mobile: "9000000003", active: true, passwords });
      branchIds.push({ dealerId: dealer.id, branchId: branch.id, branchName: bname });
    }
  }

  let chassisSeq = 1000;
  let claimTicket = 0;

  for (const { dealerId, branchId, branchName } of branchIds) {
    const scope = { dealerId, branchId };

    for (const t of ["Retail", "Fleet", "Corporate", "Government", "Insurance"]) {
      await store.create("customerTypes", { ...scope, name: t, active: true });
    }

    // ---------------- Vehicles: stock, retail sold, other dealer -------------
    for (let i = 0; i < 12; i++) {
      chassisSeq++;
      const billingDate = addDays(today, -int(5, 260));
      const kind = i < 5 ? "STOCK" : i < 10 ? "SOLD" : "OTHER";
      const regDate = addDays(billingDate, int(3, 20));
      const customerName = kind === "SOLD" ? name() : "";
      const mobileNo = kind === "SOLD" ? fakeMobile() : "";
      const insuranceExpiry = kind === "SOLD" ? addDays(regDate, 365 + int(-400, 30)) : "";
      const vehicle = await store.create("vehicles", {
        ...scope,
        chassisNo: `MDDEMO${String(chassisSeq).padStart(11, "0")}`,
        engineNo: `ENGDEMO${chassisSeq}`,
        batterySlNo: `BATDEMO${chassisSeq}`,
        tvsmInvoiceNo: `INVDEMO${chassisSeq}`,
        billingDate,
        modelDescription: pick(MODELS),
        stockLocation: pick(["Showroom", "Godown", "Display"]),
        purchaseType: i % 4 === 0 ? "DEALER" : "TVSM",
        purchaseDealerName: i % 4 === 0 ? "Example Distributor" : "",
        status: kind === "STOCK" ? "STOCK" : kind === "SOLD" ? "SOLD" : "OTHER DEALER SOLD",
        remark: "",
        customerName,
        mobileNo,
        registrationDate: kind === "SOLD" ? regDate : "",
        salesBranchName: kind === "SOLD" ? branchName : "",
        customerType: kind === "SOLD" ? "Retail" : "",
        insuranceCompany: kind === "SOLD" && i !== 9 ? pick(INSURERS) : "",
        insuranceExpiryDate: kind === "SOLD" && i !== 9 ? insuranceExpiry : "",
        insuranceHistory: [],
        receivingDealerName: kind === "OTHER" ? "Example Sub-Dealer" : "",
        receivingDealerLocation: kind === "OTHER" ? "Demo Town" : "",
        dealerSaleDate: kind === "OTHER" ? regDate : "",
      });

      if (kind === "SOLD" && regDate <= today) {
        const sv = await store.create("serviceVehicles", {
          ...scope,
          tvsmBillingDate: billingDate,
          tvsmInvoiceNo: vehicle.tvsmInvoiceNo,
          partDesc: vehicle.modelDescription,
          saleDate: regDate,
          customerName,
          mobileNumber: mobileNo,
          frameNo: vehicle.chassisNo,
          engNo: vehicle.engineNo,
          customerType: "Retail",
          purchaseType: vehicle.purchaseType,
          purchaseDealerName: vehicle.purchaseDealerName,
          assignedCre: pick(["CRE Demo 1", "CRE Demo 2", ""]),
          sourceVehicleId: vehicle.id,
        });
        for (let n = 1; n <= 6; n++) {
          const due = serviceDueDates(regDate, n);
          const done = due.dueEndDate < addDays(today, -10) && rnd() > 0.25;
          const appt = !done && due.dueStartDate <= addDays(today, 7) && rnd() > 0.5 ? addDays(today, int(-3, 5)) : "";
          await store.create("serviceEntries", {
            ...scope,
            vehicleId: sv.id,
            serviceNo: n,
            ...due,
            serviceType: serviceType(n),
            appointmentDate: appt,
            completedDate: done ? addDays(due.dueStartDate, int(0, 5)) : "",
            billAmount: done && n > 3 ? int(400, 1800) : 0,
            paymentStatus: done ? (n > 3 ? "Paid" : "Not Applicable") : "Pending",
            serviceInvoiceNo: done ? `JC-DEMO-${int(1000, 9999)}` : "",
            serviceCenter: done ? branchName : "",
            advisorName: done ? "Advisor Demo" : "",
            remarks: "",
          });
        }
      }
    }

    // ---------------- Warranty & FSC claims ----------------------------------
    for (const type of ["Warranty", "FSC"] as const) {
      for (let n = 1; n <= 9; n++) {
        const claimValue = round2(int(800, 18000) + rnd());
        const roll = rnd();
        const creditValue = roll < 0.35 ? claimValue : roll < 0.55 ? round2(claimValue * 0.6) : 0;
        const rejectionValue = roll < 0.35 && n % 3 === 0 ? 0 : roll >= 0.85 ? round2(claimValue * 0.2) : 0;
        const invoiceDate = addDays(today, -int(3, 120));
        const delivered = rnd() > 0.3;
        let status = autoClaimStatus(claimValue, creditValue, rejectionValue);
        if (status === "Pending" && n === 7) status = "Hold";
        await store.create("claims", {
          ...scope,
          claimType: type,
          invoiceNo: `${type === "Warranty" ? "HOS" : "FSC"}-${String(n).padStart(2, "0")}`,
          invoiceDate,
          sapRsoNo: `RSO${int(100000, 999999)}`,
          lrNo: `LR${int(10000, 99999)}`,
          lrDate: addDays(invoiceDate, 1),
          courierName: pick(["Demo Courier", "Sample Logistics"]),
          claimValue,
          deliveryStatus: delivered ? "Delivered" : "On The Way",
          deliveryDate: delivered ? addDays(invoiceDate, int(2, 6)) : "",
          creditDate: creditValue > 0 ? addDays(invoiceDate, int(10, 40)) : "",
          creditValue,
          rejectionValue,
          status,
          holdReason: status === "Hold" ? "Awaiting part return" : "",
          remarks: "",
        });
      }
    }

    // ---------------- Other claims -------------------------------------------
    for (let n = 1; n <= 6; n++) {
      const claimValue = int(2000, 30000);
      const sent = rnd() > 0.3;
      const credited = sent && rnd() > 0.5;
      const claimDate = addDays(today, -int(5, 150));
      await store.create("otherClaims", {
        ...scope,
        claimDate,
        documentsNo: `DOC-DEMO-${int(100, 999)}`,
        claimType: pick(OTHER_CLAIM_TYPES),
        claimDescription: "Demo claim description",
        claimDepartment: n % 2 ? "Sales" : "Service",
        activityClaim: n % 3 === 0 ? "Yes" : "No",
        claimSent: sent ? "Yes" : "No",
        claimSentDate: sent ? addDays(claimDate, int(1, 10)) : "",
        claimValue,
        creditValue: credited ? claimValue : 0,
        creditDate: credited ? addDays(claimDate, int(15, 40)) : "",
        rejectionValue: 0,
        remarks: "",
      });
    }

    // ---------------- Accident claims ----------------------------------------
    for (let n = 1; n <= 5; n++) {
      const finalBill = n <= 3 ? int(8000, 30000) : 0;
      const customerShare = finalBill ? int(500, 2500) : 0;
      const insuranceShare = finalBill ? finalBill - customerShare : 0;
      const intimation = addDays(today, -int(4, 60));
      const statusIdx = Math.min(n * 2, 9);
      await store.create("accidentClaims", {
        ...scope,
        claimNo: `ACC${String(n).padStart(2, "0")}`,
        registrationNo: `DL00DM${int(1000, 9999)}`,
        frameNo: `MDDEMO${String(++chassisSeq).padStart(11, "0")}`,
        jobCardNo: `JC${int(100, 999)}`,
        customerName: name(),
        customerMobile: fakeMobile(),
        customerType: "Retail",
        vehicleInDate: addDays(intimation, -1),
        insuranceCompany: pick(INSURERS),
        policyNo: `POL-DEMO-${int(10000, 99999)}`,
        insuranceClaimNo: `MOTDEMO${int(100000, 999999)}`,
        intimationDate: intimation,
        surveyorName: n > 1 ? "Surveyor Demo" : "",
        surveyorMobile: n > 1 ? fakeMobile() : "",
        surveyDate: n > 1 ? addDays(intimation, 2) : "",
        status: ["Claim Intimated", "Survey Pending", "Survey Done", "Repair/Pending", "Final Bill", "Insurance Payment Pending", "Payment Received", "Vehicle Ready", "Delivered", "Claim Closed"][statusIdx],
        estimateAmount: finalBill ? finalBill + 1500 : int(5000, 20000),
        finalBillNo: finalBill ? `FB-${int(100, 999)}` : "",
        finalBillDate: finalBill ? addDays(intimation, 10) : "",
        finalBillAmount: finalBill,
        gstAmount: finalBill ? round2(finalBill * 0.18) : 0,
        insuranceShareAmount: insuranceShare,
        customerShareAmount: customerShare,
        insurancePayAmount: n === 1 ? insuranceShare : 0,
        customerPayAmount: n <= 2 ? customerShare : 0,
        deliveryDate: n === 1 ? addDays(intimation, 14) : "",
        remarks: "",
      });
    }

    // ---------------- TAT ------------------------------------------------------
    const now = nowISTLocal();
    for (let n = 1; n <= 5; n++) {
      const hoursAgo = [1, 2, 5, 26, 50][n - 1];
      const start = nowISTLocal(new Date(Date.now() - hoursAgo * 3_600_000));
      const resolved = n >= 4;
      await store.create("tat", {
        ...scope,
        registrationNo: `DL00TT${int(1000, 9999)}`,
        frameNo: "",
        jobCardNo: `JC${int(100, 999)}`,
        customerName: name(),
        customerNumber: fakeMobile(),
        customerType: "Retail",
        vehicleInDatetime: start,
        startDatetime: start,
        tatLimitHours: 3,
        delayReason: hoursAgo > 3 ? pick(DELAY_REASONS) : "",
        remark: "",
        status: resolved ? (n === 5 ? "Closed" : "Resolved") : n === 3 ? "Parts On The Way" : "Pending",
        resolvedDatetime: resolved ? nowISTLocal(new Date(Date.now() - (hoursAgo - 4) * 3_600_000)) : "",
        deliveryDatetime: n === 5 ? now : "",
      });
    }

    // ---------------- Credit bills ---------------------------------------------
    for (let n = 1; n <= 5; n++) {
      const billAmount = int(1500, 15000);
      const invoiceDate = addDays(today, -int(2, 90));
      const paid = n === 1 ? billAmount : n === 2 ? Math.round(billAmount / 2) : 0;
      await store.create("creditBills", {
        ...scope,
        invoiceDate,
        invoiceNo: `CB${int(10000, 99999)}`,
        customerName: name(),
        customerType: pick(["Fleet", "Corporate", "Government"]),
        billType: pick(["Running Repair", "Major Work", "Accidental"]),
        billAmount,
        payments: paid
          ? [{ id: randomUUID(), date: addDays(invoiceDate, 7), amount: paid, mode: n === 1 ? "UPI" : "Cash", recordedBy: "seed", recordedAt: new Date().toISOString() }]
          : [],
        remarks: "",
      });
    }

    // ---------------- Motor & chassis --------------------------------------------
    for (let n = 1; n <= 3; n++) {
      const type = n === 2 ? "Chassis" : "Motor";
      await store.create("motorChassis", {
        ...scope,
        replacementType: type,
        customerName: name(),
        mobileNumber: fakeMobile(),
        customerType: "Retail",
        vehicleRegistrationNo: `DL00MC${int(1000, 9999)}`,
        frameNo: `MDDEMO${String(++chassisSeq).padStart(11, "0")}`,
        motorNo: type === "Motor" ? `MTRDEMO${int(1000, 9999)}` : "",
        chassisNo: type === "Chassis" ? `CHSDEMO${int(1000, 9999)}` : "",
        complaintDate: addDays(today, -int(5, 40)),
        complaintReason: pick(COMPLAINTS),
        companyMailDate: addDays(today, -int(1, 4)),
        companyMailReference: `REF-DEMO-${int(100, 999)}`,
        status: type === "Motor" ? (n === 1 ? "Float Motor Fitted" : "Motor Pending") : "Chassis Pending",
        temporaryMotor: n === 1 ? "Yes" : "No",
        temporaryMotorNo: n === 1 ? `FLOAT-${int(100, 999)}` : "",
        temporaryMotorSourceVehicleFrame: "",
        temporaryMotorFittedDate: n === 1 ? addDays(today, -3) : "",
        partReceivedDate: "",
        replacementCompletedDate: "",
        vehicleDeliveryDate: "",
        remarks: "",
      });
    }

    // ---------------- Support tickets ------------------------------------------
    for (let n = 1; n <= 2; n++) {
      claimTicket++;
      const status = n === 1 ? "Open" : "In Progress";
      const ticket = await store.create("supportTickets", {
        ...scope,
        ticketNo: `SUP-${String(claimTicket).padStart(6, "0")}`,
        raisedBy: "DEMO USER",
        raisedByRole: "BRANCH",
        department: "SERVICE",
        issueCategory: n === 1 ? "Dashboard / Reports" : "Warranty / FSC",
        subject: n === 1 ? "Report total does not match" : "Cannot find old FSC claim",
        description: "Demo ticket created for testing the support workflow.",
        priority: n === 1 ? "Medium" : "High",
        ccEmails: "",
        contactPersonName: "Demo Contact",
        contactMobile: fakeMobile(),
        status,
        superAdminResponse: n === 2 ? "Checking the records, will update shortly." : "",
        resolutionDetails: "",
        resolvedAt: "",
        emailStatus: "Not configured",
      });
      await store.create("ticketActivity", {
        ticketId: ticket.id,
        dealerId,
        branchId,
        actionType: "Ticket Created",
        message: "Support ticket was created.",
        oldValue: "",
        newValue: ticket.ticketNo,
        actorUsername: "DEMO USER",
        actorRole: "BRANCH",
      });
    }
  }

  for (const d of await store.list("dealers")) {
    await store.create("emailSettings", { dealerId: d.id, toEmails: "claims@example.com", ccEmails: "" });
  }

  // Write demo logins to a git-ignored local file (never committed).
  const dir = localDataDir();
  await mkdir(dir, { recursive: true });
  const lines = [
    "# Demo logins (LOCAL DEMO DATA ONLY - do not share, not committed)",
    "",
    `Generated: ${new Date().toISOString()}`,
    "",
    "| Login as | ID | Department | Password |",
    "|---|---|---|---|",
    `| Super Admin | SUPERADMIN | - | ${superAdminPassword} |`,
    ...dealerDefs.map((d) => `| Dealer | ${d.code} | Sales / Service / Admin | ${dealerPassword} |`),
    ...dealerDefs.flatMap((d) => d.branches.map(([code]) => `| Branch | ${code} | Sales / Service / Admin | ${dealerPassword} |`)),
    "",
    "Run `npm run reset-demo` and restart to regenerate demo data and passwords.",
  ];
  await writeFile(path.join(dir, "DEMO_LOGINS.md"), lines.join("\n"), "utf8");
}
