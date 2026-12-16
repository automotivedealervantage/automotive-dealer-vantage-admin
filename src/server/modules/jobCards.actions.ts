"use server";

import { redirect } from "next/navigation";
import type { ActionState } from "@/lib/action-state";
import { isRegNo, normalizeFrame, normalizeRegNo } from "@/lib/format";
import type { FormValues } from "@/lib/forms";
import { canAccess, type SessionUser } from "@/lib/permissions";
import { nextAccidentNumber } from "@/lib/rules";
import type { JobCard } from "@/lib/types";
import { fyOf, jobCardStatus, monthOf, nextJobCardNo } from "@/lib/wpr";
import { alertGate } from "@/server/alertGate";
import { assertModule, assertSuperAdmin } from "@/server/auth/dal";
import { audit, changedFields } from "@/server/audit";
import { assertCustomerType, deleteRecords, fail, getOwned, guarded, parseForm, RuleError, writeScope } from "@/server/common";
import { getStore, type DataStore } from "@/server/store";
import { branchRecordId } from "@/server/store/paths";
import { pickEmployee } from "./employees";
import { jobCardEditable, jobCardSections, jobCardSeriesId } from "./jobCards";
import { psfIdFor, syncPsf } from "./psf";
import { syncServiceTracker } from "./serviceSync";
import { freeServiceError, freeServicesDone, jobCardsAnywhere, masterVehicleId, openJobCardPopup } from "./vehicleChecks";

/**
 * One open job card per vehicle in the whole DMS (any dealer), and a free
 * service only once and in order. Returns a pop-up / field error, or null.
 */
async function vehicleRules(user: SessionUser, d: { frameNo: string; registrationNo: string; jobType: string }, check: { open: boolean; freeService: boolean }, exceptId?: string): Promise<ActionState | null> {
  if (!check.open && !check.freeService) return null;
  const cards = await jobCardsAnywhere(d.frameNo, d.registrationNo);
  if (!cards.length) return null;
  if (check.open) {
    const popup = await openJobCardPopup(user, cards, exceptId);
    if (popup) return { error: popup.message, popup };
  }
  if (check.freeService) {
    const err = freeServiceError(d.jobType, freeServicesDone(cards, exceptId));
    if (err) return fail({ jobType: err });
  }
  return null;
}

const NUMBER_RE = /^[A-Z0-9/_.-]+$/;

/** Vehicle, customer and accident fields of the form. */
function details(v: FormValues) {
  const accident = v.jobType === "Accident";
  return {
    jobCardDate: v.jobCardDate,
    fy: fyOf(v.jobCardDate),
    month: monthOf(v.jobCardDate),
    jobType: v.jobType,
    registrationNo: normalizeRegNo(v.registrationNo),
    frameNo: normalizeFrame(v.frameNo),
    modelDescription: v.modelDescription,
    customerName: v.customerName,
    customerMobile: v.customerMobile,
    remarks: v.remarks,
    customerType: accident ? v.customerType : "",
    insuranceCompany: accident ? v.insuranceCompany : "",
    policyNo: accident ? v.policyNo : "",
    insuranceExpiryDate: accident ? v.insuranceExpiryDate : "",
  };
}

function detailErrors(d: ReturnType<typeof details>): Record<string, string> {
  const e: Record<string, string> = {};
  if (d.registrationNo && !isRegNo(d.registrationNo)) e.registrationNo = "Enter a valid registration number, e.g. MH12AB1234.";
  return e;
}

/** Service advisor and technician come from Employees of the job card's branch. */
async function staff(v: FormValues, branchId: string, current?: JobCard) {
  const errors: Record<string, string> = {};
  const advisor = await pickEmployee(v.serviceAdvisorId, branchId, "Service Advisor", current?.serviceAdvisorId);
  const tech = await pickEmployee(v.technicianId, branchId, "Technician", current?.technicianId);
  if (advisor === "invalid") errors.serviceAdvisorId = "Select an active service advisor of this branch (Employees).";
  if (tech === "invalid") errors.technicianId = "Select an active technician of this branch (Employees).";
  const keepAdvisor = !v.serviceAdvisorId && current && !current.serviceAdvisorId ? current.serviceAdvisor : "";
  return {
    errors,
    data: {
      serviceAdvisorId: advisor && advisor !== "invalid" ? advisor.id : "",
      serviceAdvisor: advisor && advisor !== "invalid" ? advisor.name : keepAdvisor, // imported job cards keep the advisor name from the file
      technicianId: tech && tech !== "invalid" ? tech.id : "",
      technician: tech && tech !== "invalid" ? tech.name : "",
    },
  };
}

/** Work progress, checked in order: technician -> job complete -> invoice -> closed. */
function progress(v: FormValues, jobCardDate: string, technician: string) {
  const p = {
    jobCompletedDate: v.jobCompletedDate ?? "",
    invoiceNo: v.invoiceNo ?? "",
    invoiceDate: v.invoiceDate ?? "",
    closedDate: v.closedDate ?? "",
    cancelReason: (v.cancelReason ?? "").trim(),
  };
  const e: Record<string, string> = {};
  const notBefore = (k: keyof typeof p, base: string, what: string) => {
    if (p[k] && base && p[k] < base) e[k] = `Cannot be before the ${what}.`;
  };
  if (p.jobCompletedDate && !technician) e.jobCompletedDate = "Assign a technician before completing the job.";
  if (p.invoiceNo && !p.invoiceDate) e.invoiceDate = "Enter the invoice date.";
  if (p.invoiceDate && !p.invoiceNo) e.invoiceNo = "Enter the invoice number.";
  if (p.invoiceNo && !NUMBER_RE.test(p.invoiceNo)) e.invoiceNo = "Use letters, digits and / - _ . only.";
  if ((p.invoiceNo || p.invoiceDate) && !p.jobCompletedDate) e.jobCompletedDate = "Enter the job complete date before invoicing.";
  if (p.closedDate && !(p.invoiceNo && p.invoiceDate)) e.closedDate = "Invoice the job card before closing it.";
  notBefore("jobCompletedDate", jobCardDate, "job card date");
  notBefore("invoiceDate", p.jobCompletedDate || jobCardDate, "job complete date");
  notBefore("closedDate", p.invoiceDate || jobCardDate, "invoice date");
  if (p.cancelReason && p.invoiceNo) e.cancelReason = "An invoiced job card cannot be cancelled.";
  if (p.cancelReason && p.cancelReason.length < 5) e.cancelReason = "Give the reason (at least 5 characters).";
  return { progress: p, errors: e };
}

/** Accident job card -> accident claim in Accident Claim (same branch), linked both ways. */
async function createAccidentClaim(tx: DataStore, user: SessionUser, j: JobCard): Promise<string> {
  const existing = await tx.list("accidentClaims", { dealerId: j.dealerId, branchId: j.branchId });
  const claimNo = nextAccidentNumber(existing.map((a) => a.claimNo));
  const claim = await tx.create("accidentClaims", {
    dealerId: j.dealerId,
    branchId: j.branchId,
    claimNo,
    registrationNo: j.registrationNo,
    frameNo: j.frameNo,
    jobCardNo: j.jobCardNo,
    jobCardId: j.id,
    customerName: j.customerName,
    customerMobile: j.customerMobile,
    customerType: j.customerType ?? "",
    vehicleInDate: j.jobCardDate,
    insuranceCompany: j.insuranceCompany ?? "",
    policyNo: j.policyNo ?? "",
    insuranceClaimNo: "",
    intimationDate: "",
    surveyorName: "",
    surveyorMobile: "",
    surveyDate: "",
    status: "Claim Intimated",
    estimateAmount: 0,
    finalBillNo: "",
    finalBillDate: "",
    finalBillAmount: 0,
    gstAmount: 0,
    insuranceShareAmount: 0,
    customerShareAmount: 0,
    insurancePayAmount: 0,
    customerPayAmount: 0,
    deliveryDate: "",
    remarks: `Created from job card ${j.jobCardNo}.`,
  });
  await audit(user, "create", "accident claim", claim.id, `${claimNo} for ${j.registrationNo} (${j.customerName}) from job card ${j.jobCardNo}`, { dealerId: j.dealerId, branchId: j.branchId }, tx);
  return claim.id;
}

type Numbered = { ok: true; jobCardNo: string; id: string } | { ok: false; error: string };

/**
 * Job card number: the branch's first job card is numbered by the user; after
 * that every number is the next in the series (skipping numbers already used,
 * e.g. by an import). Super Admin may enter a number to start a new series.
 */
async function assignNumber(tx: DataStore, user: SessionUser, branchId: string, typed: string): Promise<Numbered> {
  const series = await tx.get("settings", jobCardSeriesId(branchId));
  const last = series?.lastJobCardNo ?? "";
  if (typed) {
    if (last && user.role !== "SUPER_ADMIN") return { ok: false, error: `Job card numbers are automatic in this branch (next: ${nextJobCardNo(last)}). Leave the number empty.` };
    if (!NUMBER_RE.test(typed)) return { ok: false, error: "Use letters, digits and / - _ . only." };
    if (!/\d$/.test(typed)) return { ok: false, error: "The number must end in digits, so the next ones can follow it (e.g. JC/26-27/0001)." };
    const id = branchRecordId(branchId, "jc", typed);
    if (await tx.get("jobCards", id)) return { ok: false, error: `Job card ${typed} already exists in this branch.` };
    return { ok: true, jobCardNo: typed, id };
  }
  if (!last) return { ok: false, error: "Enter the first job card number of this branch. Later job cards are numbered automatically from it." };
  let candidate = nextJobCardNo(last);
  for (let i = 0; candidate && i < 200; i++) {
    const id = branchRecordId(branchId, "jc", candidate);
    if (!(await tx.get("jobCards", id))) return { ok: true, jobCardNo: candidate, id };
    candidate = nextJobCardNo(candidate);
  }
  return { ok: false, error: "Could not find a free job card number. Ask Super Admin to start a new series." };
}

export async function createJobCardAction(_prev: ActionState, formData: FormData): Promise<ActionState> {
  let id = "";
  let accident = false;
  const result = await guarded(async () => {
    const user = await assertModule("jobCards");
    const parsed = parseForm(jobCardSections("create"), formData);
    if ("state" in parsed) return parsed.state;
    const v = parsed.values;
    const { dealer, branch } = await writeScope(user, formData);
    const d = details(v);
    const people = await staff(v, branch.id);
    const errors = { ...detailErrors(d), ...people.errors };
    if (Object.keys(errors).length) return fail(errors);
    if (d.jobType === "Accident") await assertCustomerType(branch.id, d.customerType);
    const blocked = await vehicleRules(user, d, { open: true, freeService: true });
    if (blocked) return blocked;
    const status = jobCardStatus(people.data);
    const makeClaim = d.jobType === "Accident" && canAccess(user, "accident");
    const vehicleLink = await masterVehicleId(d.frameNo, dealer.id, branch.id);

    const gate = await alertGate(user, formData, { dealerId: dealer.id, refs: [d], module: "Job Card", action: "New Entry" });
    if (gate.block) return { alertGate: gate.block };
    const outcome = await gate.commit(() => getStore().transaction(async (tx) => {
      const n = await assignNumber(tx, user, branch.id, v.jobCardNo);
      if (!n.ok) return n;
      const record = await tx.create("jobCards", { id: n.id, dealerId: dealer.id, branchId: branch.id, jobCardNo: n.jobCardNo, ...d, ...people.data, status, masterVehicleId: vehicleLink, source: "Manual", batchId: "" });
      if (makeClaim) await tx.update("jobCards", record.id, { accidentClaimId: await createAccidentClaim(tx, user, record) });
      await syncPsf(tx, record, user.username);
      const seriesId = jobCardSeriesId(branch.id);
      if (await tx.get("settings", seriesId)) await tx.update("settings", seriesId, { lastJobCardNo: n.jobCardNo, updatedBy: user.username });
      else await tx.create("settings", { id: seriesId, lastJobCardNo: n.jobCardNo, updatedBy: user.username });
      await audit(user, "create", "job card", record.id, `Job card ${n.jobCardNo} (${d.jobType}, ${d.jobCardDate}), ${status}`, { dealerId: dealer.id, branchId: branch.id }, tx);
      return n;
    }), (n) => (n.ok ? { id: n.id, href: `/job-cards/${n.id}` } : null));
    if (!outcome.ok) return fail({ jobCardNo: outcome.error });
    id = outcome.id;
    accident = makeClaim;
    return { ok: true };
  });
  if (result.ok && id) redirect(`/job-cards/${id}?saved=${accident ? "acc" : "1"}`);
  return result;
}

export async function updateJobCardAction(id: string, _prev: ActionState, formData: FormData): Promise<ActionState> {
  let saved = "";
  const result = await guarded(async () => {
    const user = await assertModule("jobCards");
    const j = await getOwned(user, "jobCards", id);
    if (!jobCardEditable(user, j)) return { error: "This job card is Closed and can no longer be changed." };
    const parsed = parseForm(jobCardSections("edit"), formData);
    if ("state" in parsed) return parsed.state;
    const v = parsed.values;
    const d = details(v);
    const people = await staff(v, j.branchId, j);
    const work = progress(v, d.jobCardDate, people.data.technician);
    const errors = { ...detailErrors(d), ...people.errors, ...work.errors };
    if (Object.keys(errors).length) return fail(errors);
    if (d.jobType === "Accident" && d.customerType !== j.customerType) await assertCustomerType(j.branchId, d.customerType);
    let status = jobCardStatus({ ...people.data, ...work.progress });
    // an imported job card keeps its DMS status until work is entered here
    if (j.source === "Upload" && status === "Unallocated") status = j.status;
    if (status !== "Cancelled") {
      const vehicleChanged = d.frameNo !== normalizeFrame(j.frameNo) || d.registrationNo !== normalizeRegNo(j.registrationNo);
      const blocked = await vehicleRules(user, d, { open: vehicleChanged || j.status === "Cancelled", freeService: vehicleChanged || d.jobType !== j.jobType }, j.id);
      if (blocked) return blocked;
    }
    const patch = { ...d, ...people.data, ...work.progress, status, ...(d.frameNo !== j.frameNo || !j.masterVehicleId ? { masterVehicleId: await masterVehicleId(d.frameNo, j.dealerId, j.branchId) } : {}) };
    const makeClaim = d.jobType === "Accident" && !j.accidentClaimId && canAccess(user, "accident");
    const gate = await alertGate(user, formData, { dealerId: j.dealerId, refs: [j, d], module: "Job Card", action: "Edit" });
    if (gate.block) return { alertGate: gate.block };
    await gate.commit(() => getStore().transaction(async (tx) => {
      const updated = await tx.update("jobCards", id, patch);
      if (makeClaim) await tx.update("jobCards", id, { accidentClaimId: await createAccidentClaim(tx, user, updated) });
      // finally Closed Free / Paid Service job card: its one PSF is created (or kept in step) in the same save
      await syncPsf(tx, updated, user.username);
      // matching scheduled service of the vehicle's original Service Tracker (any dealer)
      const st = await syncServiceTracker(tx, updated, user.username);
      if (st.result === "conflict" || st.result === "no-tracker") await audit(user, "status", "service tracker sync", id, st.detail, { dealerId: j.dealerId, branchId: j.branchId }, tx);
      await audit(user, status !== j.status ? "status" : "update", "job card", id, `${j.jobCardNo}: ${changedFields(j, patch)}`, { dealerId: j.dealerId, branchId: j.branchId }, tx);
    }), () => ({ id, href: `/job-cards/${id}` }));
    saved = makeClaim ? "acc" : "1";
    return { ok: true };
  });
  if (result.ok && saved) redirect(`/job-cards/${id}?saved=${saved}`);
  return result;
}

/**
 * Super Admin: reopen a Closed job card. It goes back to Job Complete; the
 * closed date and invoice it had are cleared and kept in its reopen history.
 */
export async function reopenJobCardAction(id: string, _prev: ActionState, formData: FormData): Promise<ActionState> {
  return guarded(async () => {
    const user = await assertSuperAdmin();
    const j = await getOwned(user, "jobCards", id);
    if (j.status !== "Closed") throw new RuleError("Only a Closed job card can be reopened.");
    const reason = String(formData.get("reason") ?? "").trim().slice(0, 500);
    if (reason.length < 5) return { error: "Give the reason for reopening (at least 5 characters).", fieldErrors: { reason: "Required" } };
    const blocked = await vehicleRules(user, { frameNo: j.frameNo, registrationNo: j.registrationNo, jobType: j.jobType }, { open: true, freeService: false }, j.id);
    if (blocked) throw new RuleError(`Cannot reopen: ${blocked.error}`);
    const entry = { at: new Date().toISOString(), by: user.username, reason, closedDate: j.closedDate ?? "", invoiceNo: j.invoiceNo ?? "", invoiceDate: j.invoiceDate ?? "" };
    const gate = await alertGate(user, formData, { dealerId: j.dealerId, refs: [j], module: "Job Card reopen", action: "Edit" });
    if (gate.block) return { alertGate: gate.block };
    await gate.commit(() => getStore().transaction(async (tx) => {
      const reopened = await tx.update("jobCards", id, { status: "Job Complete", closedDate: "", invoiceNo: "", invoiceDate: "", reopenHistory: [...(j.reopenHistory ?? []), entry] });
      // its PSF (if any) is kept with the feedback, set aside until the job card is closed again
      await syncPsf(tx, reopened, user.username);
      await audit(
        user,
        "status",
        "job card",
        id,
        `${j.jobCardNo} reopened: Closed → Job Complete (was closed ${entry.closedDate || "—"}, invoice ${entry.invoiceNo || "—"} ${entry.invoiceDate}). Reason: ${reason}`,
        { dealerId: j.dealerId, branchId: j.branchId },
        tx,
      );
    }), () => ({ id, href: `/job-cards/${id}` }));
    return { ok: true, message: "Job card reopened. Status: Job Complete." };
  });
}

export async function deleteJobCardsAction(ids: string[]): Promise<ActionState> {
  return deleteRecords("jobCards", ids, "job card", (j) => `${j.jobCardNo} (${j.jobType}, ${j.jobCardDate})`, async (j, tx) => {
    // the PSF and its feedback are kept, set aside
    const p = await tx.get("psf", psfIdFor(j));
    if (p?.active) await tx.update("psf", p.id, { active: false, inactiveReason: "Job card deleted", history: [...p.history, { at: new Date().toISOString(), by: "system", changes: ["PSF set aside: job card deleted. Feedback is kept."] }].slice(-100) });
  });
}
