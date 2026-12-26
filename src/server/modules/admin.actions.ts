"use server";

import { redirect } from "next/navigation";
import type { ActionState } from "@/lib/action-state";
import { defaultAttendanceSettings, parseLocation, withBranchLocation } from "@/lib/attendance";
import { normalizeCode } from "@/lib/format";
import { ALL_FEATURES } from "@/lib/permissions";
import type { DepartmentPasswords } from "@/lib/types";
import { assertSuperAdmin } from "@/server/auth/dal";
import { hashPassword, passwordProblem } from "@/server/auth/password";
import { audit, changedFields } from "@/server/audit";
import { deleteRecords, guarded, parseForm, RuleError, writeScope } from "@/server/common";
import { getStore } from "@/server/store";
import { actorName } from "./attendance";
import { branchSections, customerTypeSections, dealerSections, salesModelSections } from "./admin";

const CODE_RE = /^[A-Z0-9][A-Z0-9-]{1,29}$/;

const CODE_TAKEN = { error: "Please correct the highlighted fields.", fieldErrors: { code: "This ID is already used by another login." } };

/** Login IDs are unique across Super Admin, dealers and branches: one `credentials/{ID}` each. */
async function codeTaken(code: string): Promise<boolean> {
  return !!(await getStore().get("credentials", normalizeCode(code)));
}

/** The login credential of a dealer or branch (created with it, in the same transaction). */
async function credentialOf(code: string) {
  return getStore().get("credentials", normalizeCode(code));
}

/** Hashes the entered department passwords; blank keeps the current one. */
async function passwordsFrom(values: Record<string, string>, current: DepartmentPasswords = {}): Promise<{ passwords: DepartmentPasswords; changed: string[] } | { state: ActionState }> {
  const out: DepartmentPasswords = { ...current };
  const changed: string[] = [];
  const fieldErrors: Record<string, string> = {};
  for (const [field, key, label] of [
    ["salesPassword", "sales", "Sales"],
    ["servicePassword", "service", "Service"],
    ["adminPassword", "admin", "Admin"],
  ] as const) {
    const pw = values[field];
    if (!pw) continue;
    const problem = passwordProblem(pw);
    if (problem) fieldErrors[field] = problem;
    else {
      out[key] = await hashPassword(pw);
      changed.push(label);
    }
  }
  if (Object.keys(fieldErrors).length) return { state: { error: "Please correct the highlighted fields.", fieldErrors } };
  return { passwords: out, changed };
}

export async function createDealerAction(_prev: ActionState, formData: FormData): Promise<ActionState> {
  let id = "";
  const result = await guarded(async () => {
    const user = await assertSuperAdmin();
    const parsed = parseForm(dealerSections(false), formData);
    if ("state" in parsed) return parsed.state;
    const v = parsed.values;
    if (!CODE_RE.test(v.code)) return { error: "Please correct the highlighted fields.", fieldErrors: { code: "Use 2-30 letters, numbers or -." } };
    if (await codeTaken(v.code)) return CODE_TAKEN;
    const pw = await passwordsFrom(v);
    if ("state" in pw) return pw.state;
    if (!pw.changed.length) return { error: "Set at least one department password so the dealer can log in." };
    const loginId = normalizeCode(v.code);
    const dealer = await getStore().transaction(async (tx) => {
      if (await tx.get("credentials", loginId)) throw new RuleError("This ID is already used by another login.");
      const created = await tx.create("dealers", { code: loginId, name: v.name, city: v.city.trim(), mobile: v.mobile, active: true });
      await tx.create("credentials", { id: loginId, role: "DEALER", accountId: created.id, dealerId: created.id, branchId: "", passwords: pw.passwords, passwordHash: null });
      return created;
    });
    id = dealer.id;
    await audit(user, "create", "dealer", dealer.id, `Created dealer ${v.code} (${v.name}); logins: ${pw.changed.join(", ")}`, { dealerId: dealer.id, branchId: "" });
    return { ok: true };
  });
  if (result.ok && id) redirect(`/admin/dealers/${id}?saved=1`);
  return result;
}

export async function updateDealerAction(id: string, _prev: ActionState, formData: FormData): Promise<ActionState> {
  return guarded(async () => {
    const user = await assertSuperAdmin();
    const store = getStore();
    const dealer = await store.get("dealers", id);
    if (!dealer) return { error: "Dealer not found." };
    const parsed = parseForm(dealerSections(true), formData);
    if ("state" in parsed) return parsed.state;
    const v = parsed.values;
    const credential = await credentialOf(dealer.code);
    const pw = await passwordsFrom(v, credential?.passwords);
    if ("state" in pw) return pw.state;
    const patch = { name: v.name, city: v.city.trim(), mobile: v.mobile, active: v.active === "Active", inactiveReason: v.active === "Active" ? "" : v.inactiveReason };
    await store.transaction(async (tx) => {
      await tx.update("dealers", id, patch);
      if (credential) await tx.update("credentials", credential.id, { passwords: pw.passwords });
      else await tx.create("credentials", { id: normalizeCode(dealer.code), role: "DEALER", accountId: id, dealerId: id, branchId: "", passwords: pw.passwords, passwordHash: null });
    });
    const summary = [changedFields(dealer, { name: patch.name, city: patch.city, mobile: patch.mobile, active: patch.active, inactiveReason: patch.inactiveReason }), pw.changed.length ? `Password changed: ${pw.changed.join(", ")}` : ""].filter(Boolean).join("; ");
    await audit(user, "update", "dealer", id, `${dealer.code}: ${summary}`, { dealerId: id, branchId: "" });
    // activated again or password reset: the login lock of this ID is lifted
    if ((patch.active && !dealer.active) || pw.changed.length) await clearLoginLock("DEALER", dealer.code);
    return { ok: true, message: patch.active ? "Dealer saved." : "Dealer saved. It is inactive: its users can no longer log in." };
  });
}

const SOURCE_CODE_RE = /^[A-Z0-9_-]{1,30}$/;

/** TVS DEALER_ID / BRANCH_ID: both or neither, and one pair maps to one branch only. */
async function sourceCodes(v: Record<string, string>, branchId: string | null): Promise<{ sourceDealerId: string; sourceBranchId: string } | { state: ActionState }> {
  const sourceDealerId = (v.sourceDealerId ?? "").trim();
  const sourceBranchId = (v.sourceBranchId ?? "").trim();
  const bad = (fieldErrors: Record<string, string>) => ({ state: { error: "Please correct the highlighted fields.", fieldErrors } });
  if (!sourceDealerId && !sourceBranchId) return { sourceDealerId: "", sourceBranchId: "" };
  if (!sourceDealerId || !sourceBranchId) return bad({ [sourceDealerId ? "sourceBranchId" : "sourceDealerId"]: "Enter both TVS DEALER_ID and BRANCH_ID, or neither." });
  if (!SOURCE_CODE_RE.test(sourceDealerId)) return bad({ sourceDealerId: "Use letters, numbers, - or _." });
  if (!SOURCE_CODE_RE.test(sourceBranchId)) return bad({ sourceBranchId: "Use letters, numbers, - or _." });
  const clash = (await getStore().list("branches")).find((b) => b.id !== branchId && b.sourceDealerId === sourceDealerId && b.sourceBranchId === sourceBranchId);
  if (clash) return bad({ sourceBranchId: `This pair is already set on branch ${clash.code} (${clash.name}).` });
  return { sourceDealerId, sourceBranchId };
}

export async function createBranchAction(_prev: ActionState, formData: FormData): Promise<ActionState> {
  let id = "";
  const result = await guarded(async () => {
    const user = await assertSuperAdmin();
    const parsed = parseForm(branchSections(false), formData);
    if ("state" in parsed) return parsed.state;
    const v = parsed.values;
    const store = getStore();
    const dealerId = String(formData.get("dealerId") ?? "");
    const dealer = dealerId ? await store.get("dealers", dealerId) : null;
    if (!dealer) return { error: "Please correct the highlighted fields.", fieldErrors: { dealerId: "Select a dealer." } };
    if (!CODE_RE.test(v.code)) return { error: "Please correct the highlighted fields.", fieldErrors: { code: "Use 2-30 letters, numbers or -." } };
    if (await codeTaken(v.code)) return CODE_TAKEN;
    const at = parseLocation(formData.get("latitude"), formData.get("longitude"));
    if (at && "error" in at) return at;
    const codes = await sourceCodes(v, null);
    if ("state" in codes) return codes.state;
    const pw = await passwordsFrom(v);
    if ("state" in pw) return pw.state;
    if (!pw.changed.length) return { error: "Set at least one department password so the branch can log in." };
    const loginId = normalizeCode(v.code);
    const branch = await store.transaction(async (tx) => {
      if (await tx.get("credentials", loginId)) throw new RuleError("This ID is already used by another login.");
      const created = await tx.create("branches", { dealerId: dealer.id, code: loginId, name: v.name, mobile: v.mobile, active: true, ...codes, ...(at ? { attendance: withBranchLocation(defaultAttendanceSettings(), at, actorName(user)) } : {}) });
      await tx.create("credentials", { id: loginId, role: "BRANCH", accountId: created.id, dealerId: dealer.id, branchId: created.id, passwords: pw.passwords, passwordHash: null });
      return created;
    });
    id = branch.id;
    await audit(user, "create", "branch", branch.id, `Created branch ${v.code} (${v.name}) under ${dealer.code}${at ? `; location ${at.latitude}, ${at.longitude}` : ""}`, { dealerId: dealer.id, branchId: branch.id });
    return { ok: true };
  });
  if (result.ok && id) redirect(`/admin/branches/${id}?saved=1`);
  return result;
}

export async function updateBranchAction(id: string, _prev: ActionState, formData: FormData): Promise<ActionState> {
  return guarded(async () => {
    const user = await assertSuperAdmin();
    const store = getStore();
    const branch = await store.get("branches", id);
    if (!branch) return { error: "Branch not found." };
    const parsed = parseForm(branchSections(true), formData);
    if ("state" in parsed) return parsed.state;
    const v = parsed.values;
    const codes = await sourceCodes(v, id);
    if ("state" in codes) return codes.state;
    const credential = await credentialOf(branch.code);
    const pw = await passwordsFrom(v, credential?.passwords);
    if ("state" in pw) return pw.state;
    const patch = { name: v.name, mobile: v.mobile, active: v.active === "Active", inactiveReason: v.active === "Active" ? "" : v.inactiveReason, ...codes };
    await store.transaction(async (tx) => {
      await tx.update("branches", id, patch);
      if (credential) await tx.update("credentials", credential.id, { passwords: pw.passwords });
      else await tx.create("credentials", { id: normalizeCode(branch.code), role: "BRANCH", accountId: id, dealerId: branch.dealerId, branchId: id, passwords: pw.passwords, passwordHash: null });
    });
    const summary = [changedFields(branch, { name: patch.name, mobile: patch.mobile, active: patch.active, inactiveReason: patch.inactiveReason, sourceDealerId: patch.sourceDealerId, sourceBranchId: patch.sourceBranchId }), pw.changed.length ? `Password changed: ${pw.changed.join(", ")}` : ""].filter(Boolean).join("; ");
    await audit(user, "update", "branch", id, `${branch.code}: ${summary}`, { dealerId: branch.dealerId, branchId: id });
    if ((patch.active && !branch.active) || pw.changed.length) await clearLoginLock("BRANCH", branch.code);
    return { ok: true, message: "Branch saved." };
  });
}

export async function createCustomerTypeAction(_prev: ActionState, formData: FormData): Promise<ActionState> {
  return guarded(async () => {
    const user = await assertSuperAdmin();
    const parsed = parseForm(customerTypeSections, formData);
    if ("state" in parsed) return parsed.state;
    const { dealer, branch } = await writeScope(user, formData);
    const name = parsed.values.name;
    const existing = await getStore().list("customerTypes", { branchId: branch.id });
    if (existing.some((c) => c.name.toLowerCase() === name.toLowerCase())) throw new RuleError(`"${name}" already exists for ${branch.name}.`);
    const ct = await getStore().create("customerTypes", { dealerId: dealer.id, branchId: branch.id, name, active: true });
    await audit(user, "create", "customer type", ct.id, `Added customer type ${name} for ${branch.code}`, { dealerId: dealer.id, branchId: branch.id });
    return { ok: true, message: `Customer type "${name}" added for ${branch.name}.` };
  });
}

export async function toggleCustomerTypesAction(ids: string[]): Promise<ActionState> {
  return guarded(async () => {
    const user = await assertSuperAdmin();
    const store = getStore();
    let n = 0;
    for (const id of ids.slice(0, 500)) {
      const ct = await store.get("customerTypes", id);
      if (!ct) continue;
      await store.update("customerTypes", id, { active: !ct.active });
      await audit(user, "status", "customer type", id, `${ct.name}: ${ct.active ? "deactivated" : "activated"}`, { dealerId: ct.dealerId, branchId: ct.branchId });
      n++;
    }
    return { ok: true, message: `${n} customer type(s) updated.` };
  });
}

export async function deleteCustomerTypesAction(ids: string[]): Promise<ActionState> {
  return deleteRecords("customerTypes", ids, "customer type", (c) => c.name);
}

/* ---------- Dealer / branch status and delete (Super Admin) ---------- */

/** Collections holding a dealer's or branch's working data. While any exist, the account can only be made inactive. */
const DATA_COLLECTIONS = [
  ["vehicles", "vehicle"],
  ["claims", "warranty/FSC claim"],
  ["otherClaims", "other claim"],
  ["accidentClaims", "accident claim"],
  ["tat", "TAT job"],
  ["serviceVehicles", "service tracker vehicle"],
  ["creditBills", "credit bill"],
  ["motorChassis", "motor/chassis case"],
  ["supportTickets", "support ticket"],
  ["complaints", "customer complaint"],
  ["emailLogs", "email log"],
] as const;

/** e.g. ["3 vehicle(s)", "1 TAT job(s)"] for records linked to the dealer or branch. */
async function linkedData(field: "dealerId" | "branchId", id: string): Promise<string[]> {
  const store = getStore();
  const counts = await Promise.all(
    DATA_COLLECTIONS.map(async ([collection, label]) => {
      const rows = await store.list(collection, { [field]: id } as never);
      return rows.length ? `${rows.length} ${label}(s)` : "";
    }),
  );
  return counts.filter(Boolean);
}

function cleanIds(ids: string[]): string[] {
  return [...new Set((Array.isArray(ids) ? ids : []).filter((id) => typeof id === "string" && id.length > 0 && id.length < 80))].slice(0, 200);
}

function summary(done: number, what: string, blocked: string[]): ActionState {
  if (!blocked.length) return { ok: true, message: `${done} ${what}.` };
  const text = `${done ? `${done} ${what}. ` : ""}Not deleted: ${blocked.join(" ")}`;
  return done ? { ok: true, message: text } : { error: text };
}

export async function setDealersActiveAction(active: boolean, ids: string[]): Promise<ActionState> {
  return guarded(async () => {
    const user = await assertSuperAdmin();
    const store = getStore();
    let n = 0;
    for (const id of cleanIds(ids)) {
      const dealer = await store.get("dealers", id);
      if (!dealer || dealer.active === active) continue;
      await store.update("dealers", id, { active });
      await audit(user, "status", "dealer", id, `${dealer.code}: ${active ? "activated" : "deactivated"}`, { dealerId: id, branchId: "" });
      n++;
    }
    return { ok: true, message: `${n} dealer(s) ${active ? "activated" : "deactivated"}.${active ? "" : " Their users (and all their branches) can no longer log in."}` };
  });
}

export async function setBranchesActiveAction(active: boolean, ids: string[]): Promise<ActionState> {
  return guarded(async () => {
    const user = await assertSuperAdmin();
    const store = getStore();
    let n = 0;
    for (const id of cleanIds(ids)) {
      const branch = await store.get("branches", id);
      if (!branch || branch.active === active) continue;
      await store.update("branches", id, { active });
      await audit(user, "status", "branch", id, `${branch.code}: ${active ? "activated" : "deactivated"}`, { dealerId: branch.dealerId, branchId: id });
      n++;
    }
    return { ok: true, message: `${n} branch(es) ${active ? "activated" : "deactivated"}.${active ? "" : " Their users can no longer log in."}` };
  });
}

/** Deletes branches that have no working data yet (with their customer types). Others must be made inactive. */
export async function deleteBranchesAction(ids: string[]): Promise<ActionState> {
  return guarded(async () => {
    const user = await assertSuperAdmin();
    const store = getStore();
    const blocked: string[] = [];
    let done = 0;
    for (const id of cleanIds(ids)) {
      const branch = await store.get("branches", id);
      if (!branch) continue;
      const linked = await linkedData("branchId", id);
      if (linked.length) {
        blocked.push(`${branch.code} has ${linked.join(", ")}; make it Inactive instead.`);
        continue;
      }
      const [types, credential] = await Promise.all([store.list("customerTypes", { branchId: id }), credentialOf(branch.code)]);
      await store.transaction(async (tx) => {
        for (const t of types) await tx.remove("customerTypes", t.id);
        if (credential?.branchId === id) await tx.remove("credentials", credential.id);
        await tx.remove("branches", id);
        await audit(user, "delete", "branch", id, `Deleted branch ${branch.code} (${branch.name})`, { dealerId: branch.dealerId, branchId: id }, tx);
      });
      done++;
    }
    return summary(done, "branch(es) deleted", blocked);
  });
}

/** Deletes dealers that have no branches and no working data yet. Others must be made inactive. */
export async function deleteDealersAction(ids: string[]): Promise<ActionState> {
  return guarded(async () => {
    const user = await assertSuperAdmin();
    const store = getStore();
    const blocked: string[] = [];
    let done = 0;
    for (const id of cleanIds(ids)) {
      const dealer = await store.get("dealers", id);
      if (!dealer) continue;
      const branches = await store.list("branches", { dealerId: id });
      const linked = await linkedData("dealerId", id);
      if (branches.length || linked.length) {
        const parts = [branches.length ? `${branches.length} branch(es)` : "", ...linked].filter(Boolean);
        blocked.push(`${dealer.code} has ${parts.join(", ")}; delete empty branches first or make it Inactive.`);
        continue;
      }
      const [types, settings, credential] = await Promise.all([
        store.list("customerTypes", { dealerId: id }),
        store.list("emailSettings", { dealerId: id }),
        credentialOf(dealer.code),
      ]);
      await store.transaction(async (tx) => {
        for (const t of types) await tx.remove("customerTypes", t.id);
        for (const s of settings) await tx.remove("emailSettings", s.id);
        if (credential?.role === "DEALER" && credential.dealerId === id) await tx.remove("credentials", credential.id);
        await tx.remove("dealers", id);
        await audit(user, "delete", "dealer", id, `Deleted dealer ${dealer.code} (${dealer.name})`, { dealerId: id, branchId: "" }, tx);
      });
      done++;
    }
    return summary(done, "dealer(s) deleted", blocked);
  });
}

/** Lifts the "4 wrong attempts" lock of a login ID (same key as the login screen). */
async function clearLoginLock(loginType: "DEALER" | "BRANCH", code: string) {
  const store = getStore();
  const key = `${loginType}:${code.trim().toUpperCase()}`;
  if (await store.get("loginGuards", key)) await store.update("loginGuards", key, { failedAttempts: 0, lockedUntil: null });
}

/**
 * Super Admin: central Sales / branch-wise Service model of a dealer. Changes
 * permissions from the next request on; no login, vehicle, job card or history is
 * moved or deleted. Every change is audited with the old and new value.
 */
export async function saveSalesModelAction(dealerId: string, _prev: ActionState, formData: FormData): Promise<ActionState> {
  return guarded(async () => {
    const user = await assertSuperAdmin();
    const store = getStore();
    const dealer = await store.get("dealers", dealerId);
    if (!dealer) return { error: "Dealer not found." };
    const branches = (await store.list("branches", { dealerId })).filter((b) => b.active).sort((a, b) => a.name.localeCompare(b.name));
    const parsed = parseForm(salesModelSections(branches), formData);
    if ("state" in parsed) return parsed.state;
    const v = parsed.values;
    const central = v.salesModel === "central";
    if (central && branches.length < 2) return { error: "The central Sales model is for dealers with two or more active branches. A single-branch dealer keeps its Sales and Service logins." };
    const centralId = central ? v.centralSalesBranchId : "";
    if (central && !branches.some((b) => b.id === centralId)) return { error: "Please correct the highlighted fields.", fieldErrors: { centralSalesBranchId: "Select one of this dealer's active branches." } };
    const name = (id: string) => branches.find((b) => b.id === id)?.name ?? (id ? "(other)" : "none");
    const changes: string[] = [];
    if (!!dealer.salesModelActive !== central) changes.push(`Model: ${dealer.salesModelActive ? "central" : "per branch"} → ${central ? "central" : "per branch"}`);
    if ((dealer.salesModelActive ? dealer.centralSalesBranchId ?? "" : "") !== centralId) changes.push(`Central Sales branch: ${name(dealer.salesModelActive ? dealer.centralSalesBranchId ?? "" : "")} → ${name(centralId)}`);
    const serviceChanges = branches.filter((b) => (b.serviceEnabled !== false) !== (v[`svc_${b.id}`] === "Enabled"));
    for (const b of serviceChanges) changes.push(`${b.name} Service: ${b.serviceEnabled !== false ? "Enabled" : "Disabled"} → ${v[`svc_${b.id}`]}`);
    if (!changes.length) return { ok: true, message: "No changes." };
    const now = new Date().toISOString();
    await store.transaction(async (tx) => {
      await tx.update("dealers", dealerId, { salesModelActive: central, centralSalesBranchId: centralId, salesModelChangedBy: user.username, salesModelChangedAt: now });
      for (const b of serviceChanges) await tx.update("branches", b.id, { serviceEnabled: v[`svc_${b.id}`] === "Enabled" });
      await audit(user, "update", "sales model", dealerId, `${dealer.code}: ${changes.join("; ")}`, { dealerId, branchId: "" }, tx);
    });
    return { ok: true, message: central ? `Saved. Sales, PDI, RTO and Vehicle Master are now only at ${name(centralId)}; other branches are Service-only.` : "Saved. Each branch keeps its own Sales and Service logins." };
  });
}

/** Module Access: the switches of one dealer, or of one of its branches. Only what is off is kept, and only keys of FEATURES. */
export async function saveModuleAccessAction(dealerId: string, branchId: string | null, _prev: ActionState, formData: FormData): Promise<ActionState> {
  return guarded(async () => {
    const user = await assertSuperAdmin();
    const asked = formData.getAll("off");
    const features = ALL_FEATURES.map((x) => x.feature);
    const off = features.filter((f) => asked.includes(f.key));
    const changes = await getStore().transaction(async (tx) => {
      const target = branchId ? await tx.get("branches", branchId) : await tx.get("dealers", dealerId);
      if (!target || ("dealerId" in target && target.dealerId !== dealerId)) throw new RuleError(branchId ? "Branch not found." : "Dealer not found.");
      const changed = features.filter((f) => !!target.modulesOff?.includes(f.key) !== off.includes(f));
      if (!changed.length) return 0;
      await tx.update(branchId ? "branches" : "dealers", target.id, { modulesOff: off.map((f) => f.key) });
      await audit(user, "update", "module access", target.id, `${target.code}: ${changed.map((f) => `${f.label} ${off.includes(f) ? "OFF" : "ON"}`).join(", ")}`, { dealerId, branchId: branchId ?? "" }, tx);
      return changed.length;
    });
    return { ok: true, message: changes ? `Saved. It applies from the next page this ${branchId ? "branch" : "dealer"}'s users open.` : "No changes." };
  });
}
