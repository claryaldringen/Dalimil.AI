/**
 * What the app's model calls cost, to set the price of a chronicle:
 *
 *   yarn usage:report [--since YYYY-MM-DD]
 *
 * Per chronicle (title, year, municipality, whether it is paid,
 * grandfathered or unpaid) its cost by purpose and in total, then the calls
 * of no chronicle by municipality and purpose, then the median and maximum
 * of the totals of the chronicles that were written (have a `write` call) –
 * one abandoned before writing would pull the median down. Paid counts as
 * in production: a test payment does not pay. Costs are the models' prices
 * without margin, in Kč. Reads DATABASE_URL from .env.local when it is not
 * set.
 */
import { readFileSync } from "fs";
import { resolve } from "path";
import type { ChronicleEntry, ChroniclePurchase } from "@/domain/entities";
import type { UsagePurpose } from "@/domain/entities/ai-usage";
import type { UsageReportRow } from "@/domain/repositories/ai-usage-repository";
import { halerToKc } from "@/lib/money";
import { purchaseCounts } from "@/application/billing/chronicle-access";

/** The order purposes are listed in: the conversation, then the work. */
const PURPOSES: UsagePurpose[] = [
  "setup-chat",
  "chat",
  "website",
  "document",
  "template",
  "research",
  "plan",
  "assign-topics",
  "write",
  "review",
  "read-whole",
  "other",
];

export type ReportPayment = "paid" | "grandfathered" | "unpaid";

export interface ReportChronicle {
  title: string;
  year: number;
  municipalityId: string;
  payment: ReportPayment;
}

/** Whether a chronicle is paid as production counts it: test payments do not. */
export function paymentOf(
  entry: Pick<ChronicleEntry, "grandfathered">,
  purchases: Pick<ChroniclePurchase, "status" | "test">[],
): ReportPayment {
  if (entry.grandfathered) return "grandfathered";
  return purchases.some((p) => purchaseCounts(p, "production"))
    ? "paid"
    : "unpaid";
}

/** Columns padded to their widest cell; numbers aligned right. */
function table(header: string[], rows: string[][], right: boolean[]): string {
  const widths = header.map((h, i) =>
    Math.max(h.length, ...rows.map((r) => r[i].length)),
  );
  const line = (cells: string[]) =>
    cells
      .map((cell, i) =>
        right[i] ? cell.padStart(widths[i]) : cell.padEnd(widths[i]),
      )
      .join("  ")
      .trimEnd();
  return [
    line(header),
    line(widths.map((w) => "-".repeat(w))),
    ...rows.map(line),
  ].join("\n");
}

const byPurpose = (a: UsageReportRow, b: UsageReportRow) =>
  PURPOSES.indexOf(a.purpose) - PURPOSES.indexOf(b.purpose);

const sum = (rows: UsageReportRow[], key: "calls" | "costHaler") =>
  rows.reduce((total, row) => total + row[key], 0);

/** The middle total, or the mean of the two middle ones; haléře. */
function median(sorted: number[]): number {
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 1
    ? sorted[mid]
    : Math.round((sorted[mid - 1] + sorted[mid]) / 2);
}

/** The report as plain text tables. */
export function usageReportText(
  rows: UsageReportRow[],
  chronicles: Map<string, ReportChronicle>,
  municipalityNames: Map<string, string>,
  since: Date | null,
): string {
  // The day as given: --since is local midnight.
  const day = (d: Date) =>
    [d.getFullYear(), d.getMonth() + 1, d.getDate()]
      .map((n) => String(n).padStart(2, "0"))
      .join("-");
  const scope = since ? `since ${day(since)}` : "all time";
  if (rows.length === 0) return `No model calls recorded (${scope}).`;

  const municipalityName = (id: string | null) =>
    id ? (municipalityNames.get(id) ?? `(municipality ${id})`) : "(none)";

  const perChronicle = new Map<string, UsageReportRow[]>();
  for (const row of rows) {
    if (!row.chronicleEntryId) continue;
    // The same chronicle can come with more municipalities (calls before
    // and after the municipality was known): one line per purpose.
    const list = perChronicle.get(row.chronicleEntryId) ?? [];
    const same = list.find((r) => r.purpose === row.purpose);
    if (same) {
      same.calls += row.calls;
      same.costHaler += row.costHaler;
    } else {
      list.push({ ...row });
    }
    perChronicle.set(row.chronicleEntryId, list);
  }
  const totals = [...perChronicle].map(([id, list]) => ({
    id,
    list: list.sort(byPurpose),
    costHaler: sum(list, "costHaler"),
    written: list.some((row) => row.purpose === "write"),
  }));
  totals.sort((a, b) => b.costHaler - a.costHaler);

  const out: string[] = [`Model cost of chronicles (${scope}), Kč`];
  if (totals.length > 0) {
    const lines: string[][] = [];
    for (const { id, list, costHaler } of totals) {
      const chronicle = chronicles.get(id);
      const name = [
        chronicle?.title ?? `(deleted chronicle ${id})`,
        chronicle ? String(chronicle.year) : "",
        municipalityName(chronicle?.municipalityId ?? list[0].municipalityId),
        chronicle?.payment ?? "",
      ];
      const blank = name.map(() => "");
      list.forEach((row, i) =>
        lines.push([
          ...(i === 0 ? name : blank),
          row.purpose,
          String(row.calls),
          halerToKc(row.costHaler),
        ]),
      );
      lines.push([
        ...blank,
        "total",
        String(sum(list, "calls")),
        halerToKc(costHaler),
      ]);
    }
    out.push(
      "",
      table(
        [
          "Chronicle",
          "Year",
          "Municipality",
          "Payment",
          "Purpose",
          "Calls",
          "Kč",
        ],
        lines,
        [false, false, false, false, false, true, true],
      ),
    );
  } else {
    out.push("", "No calls of any chronicle.");
  }

  const without = rows
    .filter((row) => !row.chronicleEntryId)
    .sort(
      (a, b) =>
        municipalityName(a.municipalityId).localeCompare(
          municipalityName(b.municipalityId),
          "cs",
        ) || byPurpose(a, b),
    );
  if (without.length > 0) {
    out.push(
      "",
      "No chronicle",
      "",
      table(
        ["Municipality", "Purpose", "Calls", "Kč"],
        [
          ...without.map((row) => [
            municipalityName(row.municipalityId),
            row.purpose,
            String(row.calls),
            halerToKc(row.costHaler),
          ]),
          [
            "total",
            "",
            String(sum(without, "calls")),
            halerToKc(sum(without, "costHaler")),
          ],
        ],
        [false, false, true, true],
      ),
    );
  }

  if (totals.length > 0) {
    const sorted = totals
      .filter((t) => t.written)
      .map((t) => t.costHaler)
      .sort((a, b) => a - b);
    out.push(
      "",
      sorted.length > 0
        ? `Chronicles: ${totals.length}. Over the ${sorted.length} written ones (with a write call): median ${halerToKc(median(sorted))} Kč, maximum ${halerToKc(sorted[sorted.length - 1])} Kč`
        : `Chronicles: ${totals.length}. None written yet (no write call): no median or maximum.`,
    );
  }
  return out.join("\n");
}

/** `--since YYYY-MM-DD` as local midnight; null without it. */
function parseSince(argv: string[]): Date | null {
  const i = argv.indexOf("--since");
  if (i === -1) return null;
  const value = argv[i + 1] ?? "";
  const date = /^\d{4}-\d{2}-\d{2}$/.test(value)
    ? new Date(`${value}T00:00:00`)
    : null;
  if (!date || Number.isNaN(date.getTime())) {
    throw new Error(`--since needs a date as YYYY-MM-DD, not "${value}"`);
  }
  return date;
}

function loadEnvLocal() {
  try {
    const content = readFileSync(resolve(process.cwd(), ".env.local"), "utf-8");
    for (const line of content.split("\n")) {
      const trimmed = line.trim();
      if (!trimmed || trimmed.startsWith("#")) continue;
      const eq = trimmed.indexOf("=");
      if (eq === -1) continue;
      const key = trimmed.slice(0, eq);
      const value = trimmed.slice(eq + 1).replace(/^["']|["']$/g, "");
      if (!process.env[key]) process.env[key] = value;
    }
  } catch {
    // No .env.local: DATABASE_URL must come from the environment.
  }
}

async function main() {
  const since = parseSince(process.argv);
  loadEnvLocal();
  // Loaded once DATABASE_URL is set: the database client reads it on import.
  const { getContainer } = await import("@/container");
  const c = getContainer();

  const rows = await c.aiUsageRepository.report(since);
  const chronicles = new Map<string, ReportChronicle>();
  const ids = [
    ...new Set(
      rows.flatMap((r) => (r.chronicleEntryId ? [r.chronicleEntryId] : [])),
    ),
  ];
  for (const entry of await Promise.all(
    ids.map((id) => c.chronicleEntryRepository.findById(id)),
  )) {
    if (!entry) continue;
    const purchases = await c.chroniclePurchaseRepository.listByChronicle(
      entry.id,
    );
    chronicles.set(entry.id, {
      ...entry,
      payment: paymentOf(entry, purchases),
    });
  }
  const municipalityIds = [
    ...new Set([
      ...rows.flatMap((r) => (r.municipalityId ? [r.municipalityId] : [])),
      ...[...chronicles.values()].map((e) => e.municipalityId),
    ]),
  ];
  const municipalities =
    await c.municipalityRepository.findByIds(municipalityIds);
  console.log(
    usageReportText(
      rows,
      chronicles,
      new Map(municipalities.map((m) => [m.id, m.name])),
      since,
    ),
  );
}

// Run as a script, not when a test imports the report.
if (process.argv[1]?.endsWith("usage-report.ts")) {
  main()
    .then(() => process.exit(0))
    .catch((e) => {
      // A failed query says why only in its cause (e.g. no ai_usage table).
      console.error(e instanceof Error ? e.message : e);
      if (e instanceof Error && e.cause instanceof Error) {
        console.error(e.cause.message);
      }
      process.exit(1);
    });
}
