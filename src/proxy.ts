import { auth } from "@/infrastructure/auth/auth";
import { NextResponse } from "next/server";
import { loginUrlFor } from "@/lib/sign-in-redirect";

export default auth((req) => {
  const { pathname, searchParams } = req.nextUrl;
  const isLoggedIn = !!req.auth;

  // Public routes. A session whose user was deleted is sent to
  // /login?expired=1 and must be able to sign in again there.
  if (pathname.startsWith("/login") || pathname.startsWith("/register")) {
    if (isLoggedIn && !searchParams.has("expired")) {
      return NextResponse.redirect(new URL("/", req.url));
    }
    return NextResponse.next();
  }

  // Protected routes. A signed-out visitor signs in and comes back (e.g. to
  // an invitation, where they can also register with it).
  if (!isLoggedIn) {
    return NextResponse.redirect(
      new URL(loginUrlFor(pathname, req.nextUrl.search), req.url),
    );
  }

  return NextResponse.next();
});

export const config = {
  matcher: ["/((?!api|_next/static|_next/image|favicon.ico|public).*)"],
};
