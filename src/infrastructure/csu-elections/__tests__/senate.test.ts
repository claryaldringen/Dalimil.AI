import { deflateRawSync } from "node:zlib";
import { describe, expect, it } from "vitest";
import { buildSenateUrls } from "../election-types";
import {
  combineSenate,
  firstZipEntry,
  parseSenateDistrict,
  parseSenateStations,
} from "../senate-results";

/** A ZIP archive of one deflated file, as the election office packs them. */
function zipOf(name: string, content: string): Buffer {
  const data = deflateRawSync(Buffer.from(content));
  const local = Buffer.alloc(30 + name.length);
  local.writeUInt32LE(0x04034b50, 0);
  local.writeUInt16LE(8, 8);
  local.writeUInt16LE(name.length, 26);
  local.write(name, 30);
  const central = Buffer.alloc(46 + name.length);
  central.writeUInt32LE(0x02014b50, 0);
  central.writeUInt16LE(8, 10);
  central.writeUInt32LE(data.length, 20);
  central.writeUInt16LE(name.length, 28);
  central.writeUInt32LE(0, 42);
  central.write(name, 46);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0);
  end.writeUInt32LE(local.length + data.length, 16);
  return Buffer.concat([local, data, central, end]);
}

const row = (
  obec: number,
  round: number,
  voters: number,
  envelopes: number,
  valid: number,
  votes: number[],
) => `<SE_T5_ROW>
  <OBEC>${obec}</OBEC>
  <OBVOD>65</OBVOD>
  <KOLO>${round}</KOLO>
  <VOL_SEZNAM>${voters}</VOL_SEZNAM>
  <VYD_OBALKY>${envelopes}</VYD_OBALKY>
  <PL_HL_CELK>${valid}</PL_HL_CELK>
  ${votes.map((v, i) => `<HLASY_0${i + 1}>${v}</HLASY_0${i + 1}>`).join("")}
 </SE_T5_ROW>`;

const STATIONS = `<SE_T5>
 ${row(541168, 1, 1000, 300, 290, [20, 100, 170, 0])}
 ${row(541168, 1, 500, 200, 190, [10, 80, 100, 0])}
 ${row(541168, 2, 1000, 200, 200, [0, 70, 130, 0])}
 ${row(541168, 2, 500, 100, 100, [0, 30, 70, 0])}
 ${row(5411680, 1, 9, 9, 9, [9, 0, 0, 0])}
</SE_T5>`;

const RESULTS = `<VYSLEDKY>
<OBVOD CISLO="62" NAZEV="Prostějov"><KANDIDAT PORADOVE_CISLO="1" JMENO="Jiný" PRIJMENI="Člověk" HLASY_1KOLO="1" HLASY_PROC_1KOLO="100.00" ZVOLEN_1KOLO="ZVOLEN"/></OBVOD>
<OBVOD CISLO="65" NAZEV="Šumperk">
<KANDIDAT PORADOVE_CISLO="1" JMENO="Vladimír" PRIJMENI="Hošek" HLASY_1KOLO="1831" HLASY_PROC_1KOLO="7.36" ZVOLEN_1KOLO="NEZVOLEN"/>
<KANDIDAT PORADOVE_CISLO="2" JMENO="Miroslav" PRIJMENI="Adámek" HLASY_1KOLO="11991" HLASY_PROC_1KOLO="48.24" ZVOLEN_1KOLO="2.KOLO" HLASY_2KOLO="8274" HLASY_PROC_2KOLO="45.74" ZVOLEN_2KOLO="NEZVOLEN"/>
<KANDIDAT PORADOVE_CISLO="3" JMENO="Stanislav" PRIJMENI="Balík" HLASY_1KOLO="11032" HLASY_PROC_1KOLO="44.38" ZVOLEN_1KOLO="2.KOLO" HLASY_2KOLO="9812" HLASY_PROC_2KOLO="54.25" ZVOLEN_2KOLO="ZVOLEN"/>
<UCAST KOLO="1" UCAST_PROC="27.40"/>
<UCAST KOLO="2" UCAST_PROC="19.22"/>
</OBVOD>
</VYSLEDKY>`;

describe("firstZipEntry", () => {
  it("unpacks the archive's one file", () => {
    expect(firstZipEntry(zipOf("set5.xml", STATIONS)).toString("utf8")).toBe(
      STATIONS,
    );
  });

  it("refuses what is not an archive", () => {
    expect(() => firstZipEntry(Buffer.from("<html>"))).toThrow();
  });
});

describe("parseSenateStations", () => {
  it("sums the municipality's polling stations by round", () => {
    const votes = parseSenateStations(STATIONS, "541168")!;
    expect(votes.districtNumber).toBe(65);
    expect(votes.rounds.map((r) => r.round)).toEqual([1, 2]);
    expect(votes.rounds[0]).toMatchObject({
      registeredVoters: 1500,
      envelopesIssued: 500,
      validVotes: 480,
    });
    expect(votes.rounds[0].votes.get(3)).toBe(270);
    expect(votes.rounds[1].votes.get(2)).toBe(100);
  });

  it("is null for a municipality whose district did not vote", () => {
    expect(parseSenateStations(STATIONS, "596337")).toBeNull();
  });
});

describe("combineSenate", () => {
  it("names the candidates and sets the municipality against its district", () => {
    const result = combineSenate(
      parseSenateStations(STATIONS, "541168")!,
      parseSenateDistrict(RESULTS, 65),
    );
    expect(result).toMatchObject({
      districtNumber: 65,
      districtName: "Šumperk",
      elected: "Stanislav Balík",
    });
    const [first, second] = result.rounds;
    expect(first.candidates.map((c) => c.name)).toEqual([
      "Stanislav Balík",
      "Miroslav Adámek",
      "Vladimír Hošek",
    ]);
    expect(first.candidates[0].percentage).toBeCloseTo(56.25);
    expect(first.turnoutPercent).toBeCloseTo(33.33, 1);
    expect(first.district).toMatchObject({
      name: "Šumperk",
      turnoutPercent: 27.4,
    });
    expect(first.district?.percentages["Stanislav Balík"]).toBe(44.38);
    // Only the two who went on to the second round are in it.
    expect(second.candidates.map((c) => c.name)).toEqual([
      "Stanislav Balík",
      "Miroslav Adámek",
    ]);
  });

  it("still gives the votes when the district's results are missing", () => {
    const result = combineSenate(
      parseSenateStations(STATIONS, "541168")!,
      parseSenateDistrict(RESULTS, 99),
    );
    expect(result.elected).toBeNull();
    expect(result.rounds[0].candidates[0]).toMatchObject({
      name: "Kandidát č. 3",
      votes: 270,
    });
    expect(result.rounds[0].district).toBeUndefined();
  });
});

describe("buildSenateUrls", () => {
  it("knows the regular elections and none in between", () => {
    expect(buildSenateUrls(2022)).toEqual({
      stations:
        "https://www.volby.cz/opendata/se2022/SE2022_data_20221001_k2_xml.zip",
      results: "https://www.volby.cz/pls/senat/vysledky?datum_voleb=20220923",
    });
    expect(buildSenateUrls(2024)?.results).toBe(
      "https://www.volby.cz/appdata/senat/20240920/odata/vysledky.xml",
    );
    expect(buildSenateUrls(2023)).toBeNull();
  });
});
