import { NextResponse, type NextRequest } from "next/server";
import { SESSION_COOKIE } from "@/server/auth/session";

/** Clears an expired / no-longer-valid session cookie and returns to the login page. */
export function GET(request: NextRequest) {
  const reason = request.nextUrl.searchParams.get("reason") === "expired" ? "?expired=1" : "";
  const res = NextResponse.redirect(new URL(`/login${reason}`, request.url));
  res.cookies.delete(SESSION_COOKIE);
  return res;
}
