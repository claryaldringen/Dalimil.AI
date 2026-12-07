import { describe, it, expect, vi, afterEach } from "vitest";
import { AresServiceImpl } from "../ares-service-impl";

function respond(body: unknown, status = 200) {
  return vi.fn(
    async () =>
      new Response(JSON.stringify(body), {
        status,
        headers: { "Content-Type": "application/json" },
      }),
  );
}

describe("AresServiceImpl.findMunicipalityByIco", () => {
  afterEach(() => vi.unstubAllGlobals());

  it("maps a municipality record", async () => {
    const fetchMock = respond({
      ico: "00248363",
      obchodniJmeno: "Obec Kaliště",
      pravniForma: "801",
      sidlo: {
        nazevObce: "Kaliště",
        nazevOkresu: "Pelhřimov",
        nazevKraje: "Kraj Vysočina",
        textovaAdresa: "Kaliště 1, 39301 Kaliště",
      },
    });
    vi.stubGlobal("fetch", fetchMock);

    const result = await new AresServiceImpl().findMunicipalityByIco(
      "00248363",
    );

    expect(result).toEqual({
      ico: "00248363",
      name: "Obec Kaliště",
      region: "Kraj Vysočina",
      district: "Pelhřimov",
      address: "Kaliště 1, 39301 Kaliště",
    });
    expect((fetchMock.mock.calls[0] as unknown as [string])[0]).toBe(
      "https://ares.gov.cz/ekonomicke-subjekty-v-be/rest/ekonomicke-subjekty/00248363",
    );
  });

  it("gives null for an unknown IČO", async () => {
    vi.stubGlobal("fetch", respond({ kod: "NENALEZENO" }, 404));
    expect(
      await new AresServiceImpl().findMunicipalityByIco("12345678"),
    ).toBeNull();
  });

  it("gives null for a subject that is not a municipality", async () => {
    vi.stubGlobal(
      "fetch",
      respond({
        ico: "12345678",
        obchodniJmeno: "Firma s.r.o.",
        pravniForma: "112",
      }),
    );
    expect(
      await new AresServiceImpl().findMunicipalityByIco("12345678"),
    ).toBeNull();
  });

  it("does not call ARES with something that is not an IČO", async () => {
    const fetchMock = respond({});
    vi.stubGlobal("fetch", fetchMock);
    expect(
      await new AresServiceImpl().findMunicipalityByIco("../vyhledat"),
    ).toBeNull();
    expect(fetchMock).not.toHaveBeenCalled();
  });
});
