import { NextResponse } from "next/server";
import type { NextRequest } from "next/server";

/** RNX-345: the page the email-change mail links to. */
const CONFIRM_EMAIL_PATH = "/settings/confirm-email";

/**
 * Middleware to protect authenticated routes.
 * Checks for the Better Auth session cookie (the only session, RNX-49).
 * Redirects to /login if it is not present.
 */
export function proxy(request: NextRequest) {
  const { pathname } = request.nextUrl;

  // Check for the session cookie
  // In production with secure cookies, Better Auth prefixes names with __Secure-
  const sessionToken =
    request.cookies.get("better-auth.session_token")?.value ||
    request.cookies.get("__Secure-better-auth.session_token")?.value;

  const isAuthenticated = !!sessionToken;

  if (!isAuthenticated) {
    const loginUrl = new URL("/login", request.url);
    // RNX-345: the email-change confirm page keeps its query string (the mail's token), so the user lands back on it
    // after signing in; every other page keeps the path only.
    loginUrl.searchParams.set("redirect", pathname === CONFIRM_EMAIL_PATH ? `${pathname}${request.nextUrl.search}` : pathname);
    return NextResponse.redirect(loginUrl);
  }

  return NextResponse.next();
}

export const config = {
  matcher: [
    "/agents/:path*",
    "/top-up/:path*",
    "/profile/:path*",
    "/settings/:path*",
    "/knowledge/:path*",
    "/memory/:path*",
    "/onboarding/:path*",
  ],
};
