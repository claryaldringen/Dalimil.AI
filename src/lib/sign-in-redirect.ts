/** Where a signed-out visitor signs in, coming back to where they were going. */
export function loginUrlFor(pathname: string, search: string): string {
  if (pathname === "/") return "/login";
  return `/login?callbackUrl=${encodeURIComponent(pathname + search)}`;
}

/** Any origin: only whether the callback stays on it matters. */
const APP_ORIGIN = "http://app.invalid";

/**
 * A callback within the app only; anything else goes home. The URL is parsed
 * as the browser would (it drops tabs and newlines and reads "\\" as "/"),
 * so "/\t/evil.example" cannot turn into "//evil.example".
 */
export function safeCallbackUrl(url: string | null | undefined): string {
  if (!url || !url.startsWith("/")) return "/";
  let parsed: URL;
  try {
    parsed = new URL(url, APP_ORIGIN);
  } catch {
    return "/";
  }
  if (parsed.origin !== APP_ORIGIN) return "/";
  return parsed.pathname + parsed.search + parsed.hash;
}

/** The invitation token when the sign-in comes back to one. */
export function inviteTokenOf(url: string | null | undefined): string | null {
  return url?.match(/^\/invite\/([^/?#]+)$/)?.[1] ?? null;
}
