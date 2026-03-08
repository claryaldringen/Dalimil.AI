import { auth } from "@/infrastructure/auth/auth";
import { NextResponse } from "next/server";

export default auth((req) => {
  const { pathname } = req.nextUrl;
  const isLoggedIn = !!req.auth;

  // Public routes
  if (pathname.startsWith("/login") || pathname.startsWith("/register")) {
    if (isLoggedIn) {
      const onboardingCompleted = req.auth?.user?.onboardingCompleted ?? false;
      const target = onboardingCompleted ? "/chronicle" : "/onboarding";
      return NextResponse.redirect(new URL(target, req.url));
    }
    return NextResponse.next();
  }

  // Protected routes
  if (!isLoggedIn) {
    return NextResponse.redirect(new URL("/login", req.url));
  }

  const onboardingCompleted = req.auth?.user?.onboardingCompleted ?? false;

  // Onboarding route: redirect away if already completed
  if (pathname.startsWith("/onboarding")) {
    if (onboardingCompleted) {
      return NextResponse.redirect(new URL("/chronicle", req.url));
    }
    return NextResponse.next();
  }

  // All other protected routes: redirect to onboarding if not completed
  if (!onboardingCompleted) {
    return NextResponse.redirect(new URL("/onboarding", req.url));
  }

  return NextResponse.next();
});

export const config = {
  matcher: ["/((?!api|_next/static|_next/image|favicon.ico|public).*)"],
};
