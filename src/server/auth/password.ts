import "server-only";
import bcrypt from "bcryptjs";

const ROUNDS = 11;

export function hashPassword(plain: string): Promise<string> {
  return bcrypt.hash(plain, ROUNDS);
}

let dummyHash: string | null = null;

export async function verifyPassword(plain: string, hash: string | null | undefined): Promise<boolean> {
  if (!hash) {
    // Spend comparable time so missing accounts are not distinguishable by timing.
    dummyHash ??= await bcrypt.hash("timing-equalizer", ROUNDS);
    await bcrypt.compare(plain, dummyHash);
    return false;
  }
  return bcrypt.compare(plain, hash);
}

/** At least 8 characters with a letter and a number. */
export function passwordProblem(plain: string): string | null {
  if (plain.length < 8) return "Password must be at least 8 characters.";
  if (plain.length > 128) return "Password is too long.";
  if (!/[A-Za-z]/.test(plain) || !/\d/.test(plain)) return "Password must contain letters and numbers.";
  return null;
}
