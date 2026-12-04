"use server";

import { redirect } from "next/navigation";
import type { ActionState } from "@/lib/action-state";
import { normalizeCode } from "@/lib/format";
import type { DepartmentPasswords } from "@/lib/types";
import { assertSuperAdmin } from "@/server/auth/dal";
import { hashPassword, passwordProblem } from "@/server/auth/password";
import { audit, changedFields } from "@/server/audit";
import { deleteRecords, guarded, parseForm, RuleError, writeScope } from "@/server/common";
import { getStore } from "@/server/store";
import { branchSections, customerTypeSections, dealerSections } from "./admin";

const CODE_RE = /^[A-Z0-9][A-Z0-9-]{1,29}$/;

async function codeTaken(code: string, exceptId?: string): Promise<boolean> {
  const store = getStore();
  const [dealers, branches] = await Promise.all([store.list("dealers"), store.list("branches")]);
  return [...dealers, ...branches].some((r) => r.id !== exceptId && normalizeCode(r.code) === code);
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
    if (await codeTaken(v.code)) return { error: "Please correct the highlighted fields.", fieldErrors: { code: "This ID is already used by a dealer or branch." } };
    const pw = await passwordsFrom(v);
    if ("state" in pw) return pw.state;
    if (!pw.changed.length) return { error: "Set at least one department password so the dealer can log in." };
    const dealer = await getStore().create("dealers", { code: v.code, name: v.name, mobile: v.mobile, active: true, passwords: pw.passwords });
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
    const pw = await passwordsFrom(v, dealer.passwords);
    if ("state" in pw) return pw.state;
    const patch = { name: v.name, mobile: v.mobile, active: v.active === "Active", passwords: pw.passwords };
    await store.update("dealers", id, patch);
    const summary = [changedFields(dealer, { name: patch.name, mobile: patch.mobile, active: patch.active }), pw.changed.length ? `Password changed: ${pw.changed.join(", ")}` : ""].filter(Boolean).join("; ");
    await audit(user, "update", "dealer", id, `${dealer.code}: ${summary}`, { dealerId: id, branchId: "" });
    return { ok: true, message: patch.active ? "Dealer saved." : "Dealer saved. It is inactive: its users can no longer log in." };
  });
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
    if (await codeTaken(v.code)) return { error: "Please correct the highlighted fields.", fieldErrors: { code: "This ID is already used by a dealer or branch." } };
    const pw = await passwordsFrom(v);
    if ("state" in pw) return pw.state;
    if (!pw.changed.length) return { error: "Set at least one department password so the branch can log in." };
    const branch = await store.create("branches", { dealerId: dealer.id, code: v.code, name: v.name, mobile: v.mobile, active: true, passwords: pw.passwords });
    id = branch.id;
    await audit(user, "create", "branch", branch.id, `Created branch ${v.code} (${v.name}) under ${dealer.code}`, { dealerId: dealer.id, branchId: branch.id });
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
    const pw = await passwordsFrom(v, branch.passwords);
    if ("state" in pw) return pw.state;
    const patch = { name: v.name, mobile: v.mobile, active: v.active === "Active", passwords: pw.passwords };
    await store.update("branches", id, patch);
    const summary = [changedFields(branch, { name: patch.name, mobile: patch.mobile, active: patch.active }), pw.changed.length ? `Password changed: ${pw.changed.join(", ")}` : ""].filter(Boolean).join("; ");
    await audit(user, "update", "branch", id, `${branch.code}: ${summary}`, { dealerId: branch.dealerId, branchId: id });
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
