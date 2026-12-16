import { describe, expect, it } from "vitest";
import {
  parsePresidentialCandidates,
  parsePresidentialRound,
} from "../csu-elections-client";

const CANDIDATES = `<?xml version="1.0" encoding="utf-8"?>
<VYSLEDKY xmlns="http://www.volby.cz/prezident/"><CR>
<KANDIDAT PORADOVE_CISLO="4" JMENO="Petr" PRIJMENI="Pavel" TITULPRED="Ing." TITULZA="M.A."/>
<KANDIDAT PORADOVE_CISLO="7" JMENO="Andrej" PRIJMENI="Babiš" TITULPRED="Ing." TITULZA=""/>
</CR></VYSLEDKY>`;

const REGION = `<?xml version="1.0" encoding="utf-8"?>
<VYSLEDKY_KRAJ xmlns="http://www.volby.cz/prezident/" KOLO="2">
<KRAJ NUTS_KRAJ="CZ053" NAZ_KRAJ="Pardubický kraj">
<OKRES NUTS_OKRES="CZ0533" NAZ_OKRES="Svitavy">
<OBEC CIS_OBEC="572616" NAZ_OBEC="Tržek" TYP_OBEC="OBEC_BEZ_MCMO">
<HODN_KAND PORADOVE_CISLO="7" HLASY="35"/>
<HODN_KAND PORADOVE_CISLO="4" HLASY="56"/>
<UCAST KOLO="2" ZAPSANI_VOLICI="130" VYDANE_OBALKY="95" UCAST_PROC="73.08" ODEVZDANE_OBALKY="95" PLATNE_HLASY="91" PLATNE_HLASY_PROC="95.79"/>
</OBEC>
<OBEC CIS_OBEC="572624" NAZ_OBEC="Útěchov" TYP_OBEC="OBEC_BEZ_MCMO">
<HODN_KAND PORADOVE_CISLO="4" HLASY="85"/>
<UCAST KOLO="2" ZAPSANI_VOLICI="244" VYDANE_OBALKY="176" UCAST_PROC="72.13" PLATNE_HLASY="176"/>
</OBEC>
</OKRES></KRAJ></VYSLEDKY_KRAJ>`;

describe("presidential election", () => {
  const names = parsePresidentialCandidates(CANDIDATES);

  it("reads the candidates' names by their ballot number", () => {
    expect(names.get(4)).toBe("Petr Pavel");
    expect(names.get(7)).toBe("Andrej Babiš");
  });

  it("reads the municipality's round out of the region's results", () => {
    expect(parsePresidentialRound(REGION, "572616", 2, names)).toEqual({
      round: 2,
      registeredVoters: 130,
      envelopesIssued: 95,
      turnoutPercent: 73.08,
      validVotes: 91,
      candidates: [
        { name: "Petr Pavel", votes: 56, percentage: (56 / 91) * 100 },
        { name: "Andrej Babiš", votes: 35, percentage: (35 / 91) * 100 },
      ],
    });
  });

  it("reads a municipality with a single candidate row", () => {
    expect(
      parsePresidentialRound(REGION, "572624", 2, names)?.candidates,
    ).toEqual([
      { name: "Petr Pavel", votes: 85, percentage: (85 / 176) * 100 },
    ]);
  });

  it("gives nothing for a municipality the region does not list", () => {
    expect(parsePresidentialRound(REGION, "999999", 2, names)).toBeNull();
  });
});
