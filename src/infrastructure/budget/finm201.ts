import type { Readable } from "node:stream";
import { finished } from "node:stream/promises";
// Lazy import to avoid Turbopack native binding issues
const loadCsvParse = () => import("csv-parse").then((m) => m.parse);

/** A row of FINM201: one budget item (položka) under one odvětví (paragraf). */
export interface Finm201Row {
  /** Odvětví (paragraf), e.g. "3639"; "0000" for revenue without one. */
  paragraf: string;
  /** Budget item (položka), e.g. "1211"; its first digit is its třída. */
  polozka: string;
  /** The approved budget (schválený rozpočet) in CZK; none without its column. */
  approved?: number;
  /** The budget after the year's changes (rozpočet po změnách) in CZK; none without its column. */
  adjusted?: number;
  /** The actual amount from the start of the year (skutečnost) in CZK. */
  amount: number;
}

/**
 * The columns read, by their technical name: Monitor's header names a
 * column `"""Label"""TECH:NAME` (since about 2020) or `NAME:NAME`, and the
 * name after the colon has stayed the same since 2010.
 */
const COLUMNS = {
  ico: "ZC_ICO",
  paragraf: "0FUNC_AREA",
  polozka: "ZCMMT_ITM",
  amount: "ZU_ROZKZ",
} as const;
/** The budgeted amounts: without them a row has the actual amount only. */
const BUDGET_COLUMNS = {
  approved: "ZU_ROZSCH",
  adjusted: "ZU_ROZPZM",
} as const;

/**
 * Reads the FINM201 table of Monitor's FINM extract – the budget's revenue
 * and expenditure, one row per odvětví and budget item – keeping the rows
 * of the IČOs asked for, under the IČO as asked (Monitor pads it with
 * zeros to 8 or 10 digits).
 *
 * The CSV is semicolon-separated, UTF-8 (Windows-1250 in the oldest years;
 * only ASCII codes and amounts are read). Its columns: ZC_VYKAZ, ZC_VTAB
 * (000100 revenue, 000200 expenditure), 0FISCPER, ZC_UCJED, ZC_ICO,
 * ZC_KRAJ, ZC_NUTS, 0CI_TYPE, 0FUNC_AREA (paragraf), ZCMMT_ITM (položka),
 * ZU_ROZSCH (approved budget), ZU_ROZPZM (budget after changes), ZU_ROZKZ
 * (result from the start of the year) and, lately, ZC_FCOPY. Amounts look
 * like "1883773.45 ", a negative one "1720.79-". Without ZC_ICO,
 * 0FUNC_AREA, ZCMMT_ITM or ZU_ROZKZ the read fails; without ZU_ROZSCH or
 * ZU_ROZPZM the rows lack that amount.
 */
export async function readFinm201Rows(
  csv: Readable,
  icos: Iterable<string>,
): Promise<Map<string, Finm201Row[]>> {
  const asked = new Map<string, string>();
  for (const ico of icos) asked.set(unpadded(ico), ico);

  const parse = await loadCsvParse();
  const rowsByIco = new Map<string, Finm201Row[]>();
  const budgeted = { approved: false, adjusted: false };
  const records = csv.pipe(
    parse({
      delimiter: ";",
      columns: (header: string[]) => {
        const names = header.map(technicalName);
        // A renamed column would read as no budget: an outage instead.
        const missing = Object.values(COLUMNS).filter(
          (c) => !names.includes(c),
        );
        if (missing.length > 0) {
          throw new Error(`FINM201 without columns ${missing.join(", ")}`);
        }
        budgeted.approved = names.includes(BUDGET_COLUMNS.approved);
        budgeted.adjusted = names.includes(BUDGET_COLUMNS.adjusted);
        return names;
      },
      skip_empty_lines: true,
      relax_column_count: true,
      quote: false,
    }),
  );
  // A pipe does not pass on its source's error: the read would never end.
  csv.once("error", (e) => records.destroy(e));

  try {
    for await (const record of records as AsyncIterable<
      Record<string, string | undefined>
    >) {
      const ico = asked.get(unpadded(record[COLUMNS.ico] ?? ""));
      if (!ico) continue;
      const polozka = (record[COLUMNS.polozka] ?? "").trim();
      if (polozka.length < 4) continue;

      let rows = rowsByIco.get(ico);
      if (!rows) {
        rows = [];
        rowsByIco.set(ico, rows);
      }
      rows.push({
        paragraf: (record[COLUMNS.paragraf] ?? "").trim(),
        polozka,
        ...(budgeted.approved && {
          approved: parseAmount(record[BUDGET_COLUMNS.approved] ?? ""),
        }),
        ...(budgeted.adjusted && {
          adjusted: parseAmount(record[BUDGET_COLUMNS.adjusted] ?? ""),
        }),
        amount: parseAmount(record[COLUMNS.amount] ?? ""),
      });
    }
    return rowsByIco;
  } finally {
    // A failed parse leaves its source unread: a zip entry still being
    // read keeps its zip from closing (and its file open). The entry's
    // inner streams are let go once it has closed.
    if (!csv.closed) {
      csv.destroy();
      await finished(csv).catch(() => {});
    }
  }
}

/** A header cell's technical name: what follows its last colon. */
function technicalName(header: string): string {
  return header.slice(header.lastIndexOf(":") + 1).trim();
}

function unpadded(ico: string): string {
  return ico.trim().replace(/^0+/, "");
}

/**
 * An amount as Monitor writes it ("1883773.45 ", "1720.79-"), or in the
 * Czech way ("1 234 567,89").
 */
export function parseAmount(value: string): number {
  const trimmed = value.replace(/\s/g, "");
  const negative = trimmed.startsWith("-") || trimmed.endsWith("-");
  const num = parseFloat(trimmed.replace(",", ".").replace(/[^0-9.]/g, ""));
  if (isNaN(num)) return 0;
  return negative ? -num : num;
}
