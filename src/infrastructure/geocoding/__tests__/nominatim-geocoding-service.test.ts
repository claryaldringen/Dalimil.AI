import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { NominatimGeocodingService } from "../nominatim-geocoding-service";

// Address shapes below are real Nominatim answers for Czech places.
function respond(address: Record<string, string>, status = 200) {
  return vi.fn(
    async () =>
      new Response(JSON.stringify({ address }), {
        status,
        headers: { "Content-Type": "application/json" },
      }),
  );
}

let clock = Date.UTC(2026, 0, 1);

describe("NominatimGeocodingService", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    // Each test starts well after the previous one's rate-limit slot.
    clock += 60_000;
    vi.setSystemTime(clock);
  });
  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  it("names the municipality, not the larger town around it", async () => {
    vi.stubGlobal(
      "fetch",
      respond({
        village: "Strměchy",
        town: "Pelhřimov",
        district: "okres Pelhřimov",
        region: "Kraj Vysočina",
      }),
    );
    const place = await new NominatimGeocodingService().findPlace(49.43, 15.3);
    expect(place).toEqual({
      municipalityName: "Strměchy",
      partName: null,
      district: "Pelhřimov",
      region: "Kraj Vysočina",
      alternativeNames: ["Pelhřimov"],
    });
  });

  it("keeps the part of a municipality separately", async () => {
    vi.stubGlobal(
      "fetch",
      respond({
        suburb: "Vnitřní Město",
        borough: "Plzeň 3",
        city: "Plzeň",
        district: "okres Plzeň-město",
        state: "Plzeňský kraj",
      }),
    );
    const place = await new NominatimGeocodingService().findPlace(49.74, 13.37);
    expect(place).toMatchObject({
      municipalityName: "Plzeň",
      partName: "Vnitřní Město",
      district: "Plzeň-město",
      region: "Plzeňský kraj",
    });
  });

  it("treats a hamlet as a part of the village it belongs to", async () => {
    vi.stubGlobal(
      "fetch",
      respond({
        hamlet: "Zahrádka",
        village: "Kaliště",
        district: "okres Pelhřimov",
      }),
    );
    const place = await new NominatimGeocodingService().findPlace(49.4, 15.2);
    expect(place).toMatchObject({
      municipalityName: "Kaliště",
      partName: "Zahrádka",
    });
  });

  it("asks politely: identifying User-Agent and Czech names", async () => {
    const fetchMock = respond({ village: "Kaliště" });
    vi.stubGlobal("fetch", fetchMock);
    await new NominatimGeocodingService().findPlace(49.4, 15.2);

    const [url, init] = fetchMock.mock.calls[0] as unknown as [
      string,
      RequestInit,
    ];
    expect(url).toContain("https://nominatim.openstreetmap.org/reverse?");
    expect(url).toContain("format=jsonv2");
    expect(url).toContain("accept-language=cs");
    expect((init.headers as Record<string, string>)["User-Agent"]).toBe(
      "Dalimil.AI/1.0 (+https://dalimilai.cz)",
    );
  });

  it("gives null on an HTTP error", async () => {
    vi.stubGlobal("fetch", respond({}, 500));
    expect(
      await new NominatimGeocodingService().findPlace(49.4, 15.2),
    ).toBeNull();
  });

  it("gives null when the place has no municipality", async () => {
    vi.stubGlobal("fetch", respond({ district: "okres Pelhřimov" }));
    expect(
      await new NominatimGeocodingService().findPlace(49.4, 15.2),
    ).toBeNull();
  });

  it("keeps calls at least one second apart", async () => {
    const started: number[] = [];
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => {
        started.push(Date.now());
        return new Response(JSON.stringify({ address: { village: "A" } }));
      }),
    );
    const service = new NominatimGeocodingService();
    const both = Promise.all([
      service.findPlace(49.4, 15.2),
      service.findPlace(49.5, 15.3),
    ]);
    await vi.advanceTimersByTimeAsync(2500);
    await both;

    expect(started).toHaveLength(2);
    expect(started[1] - started[0]).toBeGreaterThanOrEqual(1000);
  });
});
