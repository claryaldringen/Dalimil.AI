import { describe, it, expect } from "vitest";
import type { UsageReportRow } from "@/domain/repositories/ai-usage-repository";
import { usageReportText } from "../usage-report";

const row = (
  chronicleEntryId: string | null,
  municipalityId: string | null,
  purpose: UsageReportRow["purpose"],
  costHaler: number,
  calls = 1,
): UsageReportRow => ({
  chronicleEntryId,
  municipalityId,
  purpose,
  calls,
  costHaler,
});

const chronicles = new Map([
  ["e1", { title: "Kronika Testov – 2025", year: 2025, municipalityId: "m1" }],
  ["e2", { title: "Kronika Lhota – 2024", year: 2024, municipalityId: "m2" }],
]);
const names = new Map([
  ["m1", "Testov"],
  ["m2", "Lhota"],
]);

describe("usageReportText", () => {
  it("gives each chronicle's cost by purpose, the calls of no chronicle, and median and maximum", () => {
    const text = usageReportText(
      [
        row("e1", "m1", "write", 12000, 4),
        row("e1", "m1", "chat", 2050, 10),
        row("e1", null, "chat", 50, 1),
        row("e2", "m2", "review", 3000, 2),
        row("e3", "m1", "plan", 100),
        row(null, "m1", "website", 990, 30),
        row(null, null, "other", 10),
      ],
      chronicles,
      names,
      new Date("2026-12-01T00:00:00"),
    );
    expect(text).toBe(
      [
        "Model cost of chronicles (since 2026-12-01), Kč",
        "",
        "Chronicle               Year  Municipality  Purpose  Calls      Kč",
        "----------------------  ----  ------------  -------  -----  ------",
        "Kronika Testov – 2025   2025  Testov        chat        11   21.00",
        "                                            write        4  120.00",
        "                                            total       15  141.00",
        "Kronika Lhota – 2024    2024  Lhota         review       2   30.00",
        "                                            total        2   30.00",
        "(deleted chronicle e3)        Testov        plan         1    1.00",
        "                                            total        1    1.00",
        "",
        "No chronicle",
        "",
        "Municipality  Purpose  Calls     Kč",
        "------------  -------  -----  -----",
        "(none)        other        1   0.10",
        "Testov        website     30   9.90",
        "total                     31  10.00",
        "",
        "Chronicles: 3, median 30.00 Kč, maximum 141.00 Kč",
      ].join("\n"),
    );
  });

  it("says when nothing was recorded", () => {
    expect(usageReportText([], chronicles, names, null)).toBe(
      "No model calls recorded (all time).",
    );
  });
});
