import type {
  AresService,
  AresSearchResult,
} from "@/domain/services/ares-service";

/** Legal form code of a municipality (obec) in ARES. */
const MUNICIPALITY_LEGAL_FORM = "801";

interface AresEkonomickySubjekt {
  ico: string;
  obchodniJmeno: string;
  pravniForma?: string;
  sidlo?: {
    nazevObce?: string;
    nazevOkresu?: string;
    nazevKraje?: string;
    textovaAdresa?: string;
  };
}

interface AresResponse {
  pocetCelkem: number;
  ekonomickeSubjekty: AresEkonomickySubjekt[];
}

export class AresServiceImpl implements AresService {
  private readonly baseUrl =
    "https://ares.gov.cz/ekonomicke-subjekty-v-be/rest";

  async searchMunicipalities(query: string): Promise<AresSearchResult[]> {
    const trimmed = query.trim();
    if (trimmed.length < 2) return [];

    const response = await fetch(
      `${this.baseUrl}/ekonomicke-subjekty/vyhledat`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          obchodniJmeno: trimmed,
          pravniForma: [MUNICIPALITY_LEGAL_FORM],
          start: 0,
          pocet: 10,
        }),
      },
    );

    if (!response.ok) return [];

    const data = (await response.json()) as AresResponse;

    return (data.ekonomickeSubjekty ?? []).map(toResult);
  }

  async findMunicipalityByIco(ico: string): Promise<AresSearchResult | null> {
    if (!/^\d{8}$/.test(ico)) return null;
    const response = await fetch(`${this.baseUrl}/ekonomicke-subjekty/${ico}`);
    if (!response.ok) return null;
    const subject = (await response.json()) as AresEkonomickySubjekt;
    if (subject.pravniForma !== MUNICIPALITY_LEGAL_FORM) return null;
    return toResult(subject);
  }
}

function toResult(s: AresEkonomickySubjekt): AresSearchResult {
  return {
    ico: s.ico,
    name: s.obchodniJmeno,
    region: s.sidlo?.nazevKraje ?? null,
    district: s.sidlo?.nazevOkresu ?? null,
    address: s.sidlo?.textovaAdresa ?? null,
  };
}
