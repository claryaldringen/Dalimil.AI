import { describe, expect, it } from "vitest";
import { parseMunicipalCouncil } from "../csu-elections-client";
import { buildMunicipalElectionUrl } from "../election-types";

const COUNCIL = `<?xml version="1.0" encoding="utf-8"?>
<VYSLEDKY_OBEC xmlns="http://www.volby.cz/kv/">
<OBEC KODZASTUP="578282" NAZEVZAST="Kunčina" OZNAC_TYPU="OBEC" VOLENO_ZASTUP="11" POCET_OBVODU="1" JE_SPOCTENO="true">
<VYSLEDEK>
<UCAST OKRSKY_CELKEM="2" OKRSKY_ZPRAC="2" ZAPSANI_VOLICI="1097" VYDANE_OBALKY="541" UCAST_PROC="49.32" ODEVZDANE_OBALKY="536" PLATNE_HLASY="4891"/>
<VOLEBNI_STRANA POR_STR_HLAS_LIST="2" VSTRANA="47" NAZEV_STRANY="Komunistická strana Čech a Moravy" HLASY="1018" HLASY_PROC="20.81" KANDIDATU_POCET="11" ZASTUPITELE_POCET="2" ZASTUPITELE_PROC="18.18">
<ZASTUPITEL PORADOVE_CISLO="1" JMENO="Jan" PRIJMENI="Starý" TITULPRED="" TITULZA="" HLASY="140" HLASY_PROC="13.75"/>
<ZASTUPITEL PORADOVE_CISLO="3" JMENO="Eva" PRIJMENI="Malá" TITULPRED="" TITULZA="" HLASY="120" HLASY_PROC="11.79"/>
</VOLEBNI_STRANA>
<VOLEBNI_STRANA POR_STR_HLAS_LIST="1" VSTRANA="90" NAZEV_STRANY="Sdružení nezávislých kandidátů" HLASY="3873" HLASY_PROC="79.19" KANDIDATU_POCET="11" ZASTUPITELE_POCET="9" ZASTUPITELE_PROC="81.82">
<ZASTUPITEL PORADOVE_CISLO="1" JMENO="Miroslav" PRIJMENI="Kubín" TITULPRED="Bc." TITULZA="" HLASY="480" HLASY_PROC="12.39"/>
</VOLEBNI_STRANA>
</VYSLEDEK>
</OBEC>
</VYSLEDKY_OBEC>`;

describe("municipal election", () => {
  it("reads the council's seats, the turnout and the lists by their votes", () => {
    expect(parseMunicipalCouncil(COUNCIL)).toEqual({
      seats: 11,
      registeredVoters: 1097,
      envelopesIssued: 541,
      turnoutPercent: 49.32,
      parties: [
        {
          name: "Sdružení nezávislých kandidátů",
          votes: 3873,
          percentage: 79.19,
          candidates: 11,
          seats: 9,
          elected: [{ name: "Miroslav Kubín", votes: 480 }],
        },
        {
          name: "Komunistická strana Čech a Moravy",
          votes: 1018,
          percentage: 20.81,
          candidates: 11,
          seats: 2,
          elected: [
            { name: "Jan Starý", votes: 140 },
            { name: "Eva Malá", votes: 120 },
          ],
        },
      ],
    });
  });

  it("has no result where the office says the municipality did not vote", () => {
    expect(
      parseMunicipalCouncil(
        `<VYSLEDKY_OBEC><CHYBA>V aktuálních volbách se v obci nevolí</CHYBA></VYSLEDKY_OBEC>`,
      ),
    ).toBeNull();
  });

  it("asks the office for the election's day, which it requires", () => {
    expect(buildMunicipalElectionUrl(2022, "578282")).toBe(
      "https://www.volby.cz/pls/kv2022/vysledky_obec?datumvoleb=20220923&cislo_obce=578282",
    );
    expect(buildMunicipalElectionUrl(2023, "578282")).toBeNull();
    expect(buildMunicipalElectionUrl(2026, "578282")).toBe(
      "https://www.volby.cz/appdata/kv2026/20261009/odata/zastup/vysledky_obec_578282.xml",
    );
  });
});
