import type {
  AresService,
  AresSearchResult,
} from "@/domain/services/ares-service";

interface AresEkonomickySubjekt {
  ico: string;
  obchodniJmeno: string;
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
          pravniForma: ["801"],
          start: 0,
          pocet: 10,
        }),
      },
    );

    if (!response.ok) return [];

    const data = (await response.json()) as AresResponse;

    return (data.ekonomickeSubjekty ?? []).map((s: AresEkonomickySubjekt) => ({
      ico: s.ico,
      name: s.obchodniJmeno,
      region: s.sidlo?.nazevKraje ?? null,
      district: s.sidlo?.nazevOkresu ?? null,
      address: s.sidlo?.textovaAdresa ?? null,
    }));
  }
}
