import "server-only";
import type { SessionUser } from "@/lib/permissions";
import type { DataStore } from "@/server/store";
import { getStore } from "@/server/store";

/** Records who changed what and when (PRD: claims, financials, accident, users, vehicle RTO). */
export async function audit(
  user: SessionUser,
  action: "create" | "update" | "delete" | "login" | "logout" | "status" | "import" | "export" | "email" | "password",
  entity: string,
  entityId: string,
  summary: string,
  scope: { dealerId?: string | null; branchId?: string | null } = {},
  store: DataStore = getStore(),
): Promise<void> {
  await store.create("auditLogs", {
    actor: user.username,
    role: user.role === "SUPER_ADMIN" ? "SUPER_ADMIN" : `${user.role}${user.department ? `/${user.department}` : ""}`,
    dealerId: scope.dealerId ?? user.dealerId ?? "",
    branchId: scope.branchId ?? user.branchId ?? "",
    action,
    entity,
    entityId,
    summary: summary.slice(0, 500),
  });
}

/** Lists changed fields between two versions, for audit summaries. */
export function changedFields<T extends object>(before: T, after: Partial<T>, labels: Partial<Record<keyof T, string>> = {}): string {
  const changes: string[] = [];
  for (const key of Object.keys(after) as (keyof T)[]) {
    const a = before[key];
    const b = after[key];
    if (typeof b === "object" || typeof a === "object") continue;
    if (String(a ?? "") !== String(b ?? "")) {
      changes.push(`${labels[key] ?? String(key)}: ${String(a ?? "") || "—"} → ${String(b ?? "") || "—"}`);
    }
  }
  return changes.join("; ") || "No field changes";
}
