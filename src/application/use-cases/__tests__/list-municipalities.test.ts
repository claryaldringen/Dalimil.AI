import { describe, it, expect } from "vitest";
import type { Municipality } from "@/domain/entities";
import { listMunicipalities } from "../list-municipalities";

describe("listMunicipalities", () => {
  it("lists the user's municipalities by name in Czech order", async () => {
    const list = await listMunicipalities(
      {
        municipalityMemberRepository: {
          findMunicipalityIds: async () => ["m1", "m2", "m3"],
        },
        municipalityRepository: {
          findByIds: async () =>
            [
              { id: "m1", name: "Žďár", district: "Žďár nad Sázavou" },
              { id: "m2", name: "Chotěboř", district: null },
              { id: "m3", name: "Habry", district: "Havlíčkův Brod" },
            ] as Municipality[],
        },
      },
      "u1",
    );
    // "Ch" sorts after "H" in Czech.
    expect(list).toEqual([
      { id: "m3", name: "Habry", district: "Havlíčkův Brod" },
      { id: "m2", name: "Chotěboř", district: null },
      { id: "m1", name: "Žďár", district: "Žďár nad Sázavou" },
    ]);
  });
});
