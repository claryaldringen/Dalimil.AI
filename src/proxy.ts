import { auth } from "@/infrastructure/auth/auth";
import { NextResponse } from "next/server";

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

  // Protected routes. A user without a municipality sets it up with Dalimil
  // on "/"; the pages that need one redirect there themselves.
  if (!isLoggedIn) {
    return NextResponse.redirect(new URL("/login", req.url));
  }

  return NextResponse.next();
});

export const config = {
  matcher: ["/((?!api|_next/static|_next/image|favicon.ico|public).*)"],
};
