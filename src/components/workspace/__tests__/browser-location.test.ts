import { describe, it, expect, vi, afterEach } from "vitest";
import { getBrowserLocation } from "../browser-location";

type Success = (p: {
  coords: { latitude: number; longitude: number; accuracy: number };
}) => void;
type Failure = (e: { code: number; message: string }) => void;

function mockGeolocation(
  impl: ((ok: Success, fail: Failure) => void) | undefined,
) {
  Object.defineProperty(navigator, "geolocation", {
    configurable: true,
    value: impl ? { getCurrentPosition: vi.fn(impl) } : undefined,
  });
}

describe("getBrowserLocation", () => {
  afterEach(() => {
    vi.useRealTimers();
    mockGeolocation(undefined);
  });

  it("returns the position with accuracy in whole meters", async () => {
    mockGeolocation((ok) =>
      ok({ coords: { latitude: 49.43, longitude: 15.3, accuracy: 23.7 } }),
    );
    expect(await getBrowserLocation()).toEqual({
      lat: 49.43,
      lon: 15.3,
      accuracy: 24,
    });
  });

  it("maps the permission error to denied", async () => {
    mockGeolocation((_ok, fail) => fail({ code: 1, message: "denied" }));
    expect(await getBrowserLocation()).toEqual({ error: "denied" });
  });

  it("maps the other errors", async () => {
    mockGeolocation((_ok, fail) => fail({ code: 2, message: "x" }));
    expect(await getBrowserLocation()).toEqual({ error: "unavailable" });
    mockGeolocation((_ok, fail) => fail({ code: 3, message: "x" }));
    expect(await getBrowserLocation()).toEqual({ error: "timeout" });
  });

  it("is unavailable without the geolocation API", async () => {
    mockGeolocation(undefined);
    expect(await getBrowserLocation()).toEqual({ error: "unavailable" });
  });

  it("gives up after 10 seconds when the browser never answers", async () => {
    vi.useFakeTimers();
    mockGeolocation(() => {});
    const result = getBrowserLocation();
    await vi.advanceTimersByTimeAsync(9_999);
    let settled = false;
    void result.then(() => (settled = true));
    await Promise.resolve();
    expect(settled).toBe(false);
    await vi.advanceTimersByTimeAsync(1);
    expect(await result).toEqual({ error: "timeout" });
  });
});
