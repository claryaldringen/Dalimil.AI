// @vitest-environment node
import { describe, it, expect } from "vitest";
import { createReadStream } from "node:fs";
import { join } from "node:path";
import { Readable } from "node:stream";
import { parseAmount, readFinm201Rows } from "../finm201";

/** Račice's rows of Monitor's FINM201 for 2024, with the file's header. */
const racice2024 = () =>
  createReadStream(join(__dirname, "fixtures", "finm201-racice-2024.csv"));

/** The header Monitor's extracts had until about 2020. */
const OLD_HEADER =
  "ZC_VYKAZ:ZC_VYKAZ;ZC_VTAB:ZC_VTAB;0FISCPER:0FISCPER;ZC_UCJED:ZC_UCJED;ZC_ICO:ZC_ICO;ZC_KRAJ:ZC_KRAJ;ZC_NUTS:ZC_NUTS;0CI_TYPE:0CI_TYPE;0FUNC_AREA:0FUNC_AREA;ZCMMT_ITM:ZCMMT_ITM;ZU_ROZSCH:ZU_ROZSCH;ZU_ROZPZM:ZU_ROZPZM;ZU_ROZKZ:ZU_ROZKZ";

describe("readFinm201Rows", () => {
  it("reads each row's odvětví, budget item and its approved, adjusted and actual amount", async () => {
    const rows = await readFinm201Rows(racice2024(), ["16981901"]);

    const racice = rows.get("16981901") ?? [];
    expect(racice).toHaveLength(190);
    expect(racice[0]).toEqual({
      paragraf: "0000",
      polozka: "1111",
      approved: 611436,
      adjusted: 611436,
      amount: 659232.11,
    });
    expect(racice).toContainEqual({
      paragraf: "2141",
      polozka: "6122",
      approved: 0,
      adjusted: 441150,
      amount: 441150,
    });
  });

  it("keeps only the rows of the IČOs asked for, under the IČO as asked", async () => {
    const csv = [
      OLD_HEADER,
      "051;000100;2010012;1000002186;0075082314;CZ02;CZ02;2;0000;1211;0.00 ;0.00 ;100.00 ",
      "051;000100;2010012;1000002187;0075082315;CZ02;CZ02;2;0000;1211;0.00 ;0.00 ;200.00 ",
    ].join("\n");

    const rows = await readFinm201Rows(Readable.from([csv]), ["75082314"]);

    expect([...rows.keys()]).toEqual(["75082314"]);
    expect(rows.get("75082314")).toEqual([
      {
        paragraf: "0000",
        polozka: "1211",
        approved: 0,
        adjusted: 0,
        amount: 100,
      },
    ]);
  });

  it("reads a negative amount Monitor writes with a trailing minus", async () => {
    const csv = [
      OLD_HEADER,
      "051;000200;2024012;1000017768;00064581;CZ010;CZ0100;3;6171;5182;50000.00 ;3016740.00-;215016.16-",
    ].join("\n");

    const rows = await readFinm201Rows(Readable.from([csv]), ["00064581"]);

    expect(rows.get("00064581")?.[0]).toMatchObject({
      approved: 50000,
      adjusted: -3016740,
      amount: -215016.16,
    });
  });

  it("fails when the file lacks a column it needs, instead of finding nothing", async () => {
    const csv = [
      OLD_HEADER.replace("0FUNC_AREA:0FUNC_AREA", "0FUNC:0FUNC")
        .replace("ZU_ROZPZM:ZU_ROZPZM", "ZU_ROZUP:ZU_ROZUP")
        .replace("ZU_ROZKZ:ZU_ROZKZ", "ZU_SKUT:ZU_SKUT"),
      "051;000100;2010012;1000002186;0075082314;CZ02;CZ02;2;0000;1211;0.00 ;0.00 ;100.00 ",
    ].join("\n");

    await expect(
      readFinm201Rows(Readable.from([csv]), ["75082314"]),
    ).rejects.toThrow(/without columns 0FUNC_AREA, ZU_ROZKZ$/);
  });

  it("reads the rows without the approved and adjusted budget when the file lacks them", async () => {
    const csv = [
      OLD_HEADER.replace("ZU_ROZSCH:ZU_ROZSCH", "X:X").replace(
        "ZU_ROZPZM:ZU_ROZPZM",
        "Y:Y",
      ),
      "051;000100;2010012;1000002186;0075082314;CZ02;CZ02;2;0000;1211;5.00 ;6.00 ;100.00 ",
    ].join("\n");

    const rows = await readFinm201Rows(Readable.from([csv]), ["75082314"]);

    expect(rows.get("75082314")).toStrictEqual([
      { paragraf: "0000", polozka: "1211", amount: 100 },
    ]);
  });

  it("stops reading the file when it fails, so that its zip can be closed", async () => {
    // A zip entry still being read: it ends only when it is read whole, and
    // lets its file go a while after it is destroyed.
    let first = true;
    const entry = new Readable({
      read() {
        this.push(
          first
            ? `${OLD_HEADER.replace("ZU_ROZKZ:ZU_ROZKZ", "X:X")}\n`
            : "051;000100;2010012;1;0075082314;CZ02;CZ02;2;0000;1211;0.00 ;0.00 ;1.00 \n",
        );
        first = false;
      },
      destroy(error, callback) {
        setTimeout(() => callback(error), 20);
      },
    });

    // Closed – not only destroyed – by the time the read fails: the zip is
    // closed right after that.
    const closedWhenFailed = await readFinm201Rows(entry, ["75082314"]).then(
      () => null,
      (e: Error) => ({ message: e.message, closed: entry.closed }),
    );
    expect(closedWhenFailed).toEqual({
      message: expect.stringMatching(/ZU_ROZKZ/),
      closed: true,
    });
  });

  it("fails when the file breaks off while it is read", async () => {
    const broken = new Readable({ read() {} });
    broken.push(`${OLD_HEADER}\n`);
    setTimeout(() => broken.destroy(new Error("invalid zip data")), 10);

    await expect(readFinm201Rows(broken, ["00064581"])).rejects.toThrow(
      "invalid zip data",
    );
  });
});

describe("parseAmount", () => {
  it("reads Monitor's amounts, a trailing minus included", () => {
    expect(parseAmount("1883773.45 ")).toBe(1883773.45);
    expect(parseAmount("1720.79-")).toBe(-1720.79);
    expect(parseAmount("-1720.79")).toBe(-1720.79);
    expect(parseAmount("1 234 567,89")).toBe(1234567.89);
    expect(parseAmount("")).toBe(0);
  });
});
