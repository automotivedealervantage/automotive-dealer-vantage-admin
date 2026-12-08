import "server-only";
import { cookies } from "next/headers";
import { jwtVerify, SignJWT } from "jose";
import { roleAllowedHere, SESSION_AUDIENCE, SESSION_COOKIE } from "@/lib/app";
import type { SessionUser } from "@/lib/permissions";

export { SESSION_COOKIE };

function secretKey(): Uint8Array {
  const secret = process.env.SESSION_SECRET ?? "";
  if (secret.length < 32) {
    throw new Error("SESSION_SECRET must be set to a random value of at least 32 characters.");
  }
  return new TextEncoder().encode(secret);
}

function sessionHours(): number {
  const h = Number(process.env.SESSION_HOURS ?? 12);
  return Number.isFinite(h) && h > 0 && h <= 72 ? h : 12;
}

export async function signSession(user: SessionUser): Promise<{ token: string; expires: Date }> {
  const expires = new Date(Date.now() + sessionHours() * 3_600_000);
  const token = await new SignJWT({ user })
    .setProtectedHeader({ alg: "HS256" })
    .setIssuedAt()
    .setExpirationTime(expires)
    .setIssuer(SESSION_AUDIENCE)
    .setAudience(SESSION_AUDIENCE)
    .sign(secretKey());
  return { token, expires };
}

export async function readSessionToken(token: string | undefined): Promise<(SessionUser & { iat: number }) | null> {
  if (!token) return null;
  try {
    const { payload } = await jwtVerify(token, secretKey(), {
      algorithms: ["HS256"],
      issuer: SESSION_AUDIENCE,
      audience: SESSION_AUDIENCE,
    });
    const user = payload.user as SessionUser | undefined;
    if (!user || !user.uid || !roleAllowedHere(user.role)) return null;
    return { ...user, iat: payload.iat ?? 0 };
  } catch {
    return null;
  }
}

export async function createSession(user: SessionUser): Promise<void> {
  const { token, expires } = await signSession(user);
  const store = await cookies();
  store.set(SESSION_COOKIE, token, {
    httpOnly: true,
    secure: process.env.NODE_ENV === "production",
    sameSite: "lax",
    path: "/",
    expires,
  });
}

export async function deleteSession(): Promise<void> {
  const store = await cookies();
  store.delete(SESSION_COOKIE);
}
