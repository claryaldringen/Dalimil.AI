import type { LocationOutput } from "@/lib/setup-chat";

const ERROR_BY_CODE: Record<number, "denied" | "unavailable" | "timeout"> = {
  1: "denied",
  2: "unavailable",
  3: "timeout",
};

/** How long the browser may look for the position once it is allowed. */
const POSITION_TIMEOUT_MS = 10_000;

/**
 * Asks the browser for the user's location. Never rejects: a declined
 * permission, a missing API or no answer in time come back as `{ error }`.
 *
 * `timeoutMs` bounds the whole call, including the time the user spends on
 * the browser's permission prompt (some browsers never answer when the
 * prompt is dismissed). The search itself is limited to 10 s by the browser.
 */
export function getBrowserLocation(
  timeoutMs = 10_000,
): Promise<LocationOutput> {
  const geolocation =
    typeof navigator !== "undefined" ? navigator.geolocation : undefined;
  if (!geolocation) return Promise.resolve({ error: "unavailable" });

  return new Promise((resolve) => {
    let done = false;
    const finish = (result: LocationOutput) => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      resolve(result);
    };
    const timer = setTimeout(() => finish({ error: "timeout" }), timeoutMs);
    geolocation.getCurrentPosition(
      (position) =>
        finish({
          lat: position.coords.latitude,
          lon: position.coords.longitude,
          accuracy: Math.round(position.coords.accuracy),
        }),
      (error) => finish({ error: ERROR_BY_CODE[error.code] ?? "unavailable" }),
      {
        enableHighAccuracy: false,
        maximumAge: 600_000,
        timeout: Math.min(timeoutMs, POSITION_TIMEOUT_MS),
      },
    );
  });
}
