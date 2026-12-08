/** Where a signed-out visitor signs in, coming back to where they were going. */
export function loginUrlFor(pathname: string, search: string): string {
  if (pathname === "/") return "/login";
  return `/login?callbackUrl=${encodeURIComponent(pathname + search)}`;
}

/** A callback within the app only; anything else goes home. */
export function safeCallbackUrl(url: string | null | undefined): string {
  if (!url || !url.startsWith("/") || url.startsWith("//")) return "/";
  if (url.startsWith("/\\")) return "/";
  return url;
}

/** The invitation token when the sign-in comes back to one. */
export function inviteTokenOf(url: string | null | undefined): string | null {
  return url?.match(/^\/invite\/([^/?#]+)$/)?.[1] ?? null;
}
