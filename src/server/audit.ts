import "server-only";
import type { SessionUser } from "@/lib/permissions";
import type { AuditLog } from "@/lib/types";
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

/**
 * Newest audit entries of a scope, read folder by folder with a limit (never the
 * whole log): no dealer = everything, dealer = the dealer and its branches.
 */
export async function latestAudit(scope: { dealerId: string | null; branchId: string | null }, opts: { limit: number; from?: string; to?: string }): Promise<AuditLog[]> {
  const store = getStore();
  let folders: { dealerId: string; branchId: string }[];
  if (scope.dealerId && scope.branchId) folders = [{ dealerId: scope.dealerId, branchId: scope.branchId }];
  else {
    const [dealers, branches] = await Promise.all([store.list("dealers"), store.list("branches")]);
    folders = [
      ...(scope.dealerId ? [] : [{ dealerId: "", branchId: "" }]),
      ...dealers.filter((d) => !scope.dealerId || d.id === scope.dealerId).map((d) => ({ dealerId: d.id, branchId: "" })),
      ...branches.filter((b) => !scope.dealerId || b.dealerId === scope.dealerId).map((b) => ({ dealerId: b.dealerId, branchId: b.id })),
    ];
  }
  const lists = await Promise.all(folders.map((f) => store.latest("auditLogs", f, opts)));
  return lists.flat().sort((a, b) => b.createdAt.localeCompare(a.createdAt));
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
