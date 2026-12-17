"use server";

import type { ActionState } from "@/lib/action-state";
import { CENTRAL, CENTRAL_GROUP_ID, COMPLAINT_DEPARTMENTS } from "@/lib/complaints";
import type { ComplaintGroup } from "@/lib/types";
import { audit } from "@/server/audit";
import { assertSuperAdmin } from "@/server/auth/dal";
import { fail, guarded, RuleError } from "@/server/common";
import { getStore } from "@/server/store";
import { newKey } from "@/server/store/paths";
import { complaintMasters, MASTERS_ID } from "./complaints";

const text = (fd: FormData, k: string) => String(fd.get(k) ?? "").trim().replace(/\s+/g, " ");
const show = (m: { name: string; department: string; active: boolean }) => `${m.name} (${m.department}, ${m.active ? "active" : "disabled"})`;

/**
 * Adds or changes one global group (typeId null) or one type of a group
 * ("" = new). There is no delete: a value that is no longer needed is
 * disabled, and complaints keep the names they were created with.
 */
export async function saveComplaintMasterAction(groupId: string, typeId: string | null, _prev: ActionState, formData: FormData): Promise<ActionState> {
  return guarded(async () => {
    const user = await assertSuperAdmin();
    const name = text(formData, "name");
    const active = formData.get("active") !== "No";
    // Manpower Issue and its types are always handled by Super Admin
    const department = groupId === CENTRAL_GROUP_ID ? CENTRAL : text(formData, "department");
    if (!name || name.length > 60) return fail({ name: "Enter a name of at most 60 characters." });
    if (department !== CENTRAL && !(COMPLAINT_DEPARTMENTS as readonly string[]).includes(department)) return fail({ department: "Select the department." });
    if (department === CENTRAL && groupId !== CENTRAL_GROUP_ID) return fail({ department: "Select the department." });

    const store = getStore();
    let message = "";
    await store.transaction(async (tx) => {
      const groups: ComplaintGroup[] = structuredClone(await complaintMasters(tx));
      const group = groups.find((g) => g.id === groupId);
      if (groupId && !group) throw new RuleError("This group no longer exists. Reload the page.");
      if (!group && typeId !== null) throw new RuleError("Select the group first.");
      const siblings: { id: string; name: string; department: string; active: boolean }[] = typeId === null ? groups : group!.types;
      const id = typeId === null ? groupId : typeId;
      if (siblings.some((x) => x.id !== id && x.name.toLowerCase() === name.toLowerCase())) throw new RuleError(`"${name}" already exists.`);

      const current = id ? siblings.find((x) => x.id === id) : undefined;
      if (id && !current) throw new RuleError("This entry no longer exists. Reload the page.");
      const before = current ? show(current) : "";
      let saved = current;
      if (current) Object.assign(current, { name, department, active });
      else {
        saved = { id: newKey(), name, department, active };
        if (typeId === null) groups.push({ ...saved, types: [] });
        else group!.types.push(saved);
      }
      const row = await tx.get("settings", MASTERS_ID);
      if (row) await tx.update("settings", MASTERS_ID, { complaintGroups: groups });
      else await tx.create("settings", { id: MASTERS_ID, complaintGroups: groups });
      const what = typeId === null ? "Group" : `Type of ${group!.name}`;
      await audit(user, current ? "update" : "create", "complaint master", saved!.id, `${what}: ${before ? `${before} → ` : "added "}${show(saved!)}`, { dealerId: "", branchId: "" }, tx);
      message = `${name} saved. New complaints use it for every dealer and branch.`;
    });
    return { ok: true, message };
  });
}
