import { NextResponse, type NextRequest } from "next/server";
import { jwtVerify } from "jose";

/**
 * Optimistic gate: only public pages are reachable without a valid signed
 * session cookie. Full checks (account still active, module permission,
 * dealer/branch scope) run again in every page, action and export.
 */

const PUBLIC_PATHS = ["/login", "/forgot-password", "/auth/signout"];
const SESSION_COOKIE = "adv_session";

async function hasValidSession(token: string | undefined): Promise<boolean> {
  const secret = process.env.SESSION_SECRET ?? "";
  if (!token || secret.length < 32) return false;
  try {
    await jwtVerify(token, new TextEncoder().encode(secret), { algorithms: ["HS256"], issuer: "adv-dms", audience: "adv-dms" });
    return true;
  } catch {
    return false;
  }
}

export async function proxy(request: NextRequest) {
  const { pathname } = request.nextUrl;
  const isPublic = PUBLIC_PATHS.some((p) => pathname === p || pathname.startsWith(`${p}/`));
  const valid = await hasValidSession(request.cookies.get(SESSION_COOKIE)?.value);

  if (!valid && !isPublic) {
    const url = request.nextUrl.clone();
    url.pathname = "/login";
    url.search = "";
    const res = NextResponse.redirect(url);
    if (request.cookies.has(SESSION_COOKIE)) res.cookies.delete(SESSION_COOKIE);
    return res;
  }
  if (valid && pathname === "/login") {
    const url = request.nextUrl.clone();
    url.pathname = "/dashboard";
    url.search = "";
    return NextResponse.redirect(url);
  }
  return NextResponse.next();
}

export const config = {
  matcher: ["/((?!_next/static|_next/image|favicon.ico|icon.png|apple-icon.png|brand/).*)"],
};
