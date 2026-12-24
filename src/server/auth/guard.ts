import "server-only";
import { getStore } from "@/server/store";

/** Limit on password guesses, used by every login and by "change password". */
export const MAX_ATTEMPTS = 4;
export const LOCK_MINUTES = 15;

/**
 * Counts one try BEFORE the password is checked, in a transaction, so many requests sent at
 * the same moment cannot get more than MAX_ATTEMPTS guesses. The last allowed try also starts
 * the lock; a right password lifts it with clearGuard(). Null = locked, do not check the password.
 */
export async function takeAttempt(key: string): Promise<{ attempts: number; locked: boolean } | null> {
  return getStore().transaction(async (tx) => {
    const guard = await tx.get("loginGuards", key);
    if (guard?.lockedUntil && Date.parse(guard.lockedUntil) > Date.now()) return null;
    const attempts = (guard?.failedAttempts ?? 0) + 1;
    const locked = attempts >= MAX_ATTEMPTS;
    const patch = { failedAttempts: locked ? 0 : attempts, lockedUntil: locked ? new Date(Date.now() + LOCK_MINUTES * 60_000).toISOString() : null };
    if (guard) await tx.update("loginGuards", key, patch);
    else await tx.create("loginGuards", { id: key, ...patch });
    return { attempts, locked };
  });
}

export async function clearGuard(key: string): Promise<void> {
  const guard = await getStore().get("loginGuards", key);
  if (guard) await getStore().update("loginGuards", key, { failedAttempts: 0, lockedUntil: null });
}
