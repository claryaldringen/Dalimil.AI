import { describe, it, expect } from "vitest";
import type { UsageReportRow } from "@/domain/repositories/ai-usage-repository";
import { purchase } from "@/application/billing/__tests__/fake-billing";
import {
  paymentOf,
  usageReportText,
  type ReportChronicle,
} from "../usage-report";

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

const chronicles = new Map<string, ReportChronicle>([
  [
    "e1",
    {
      title: "Kronika Testov – 2025",
      year: 2025,
      municipalityId: "m1",
      payment: "paid",
    },
  ],
  [
    "e2",
    {
      title: "Kronika Lhota – 2024",
      year: 2024,
      municipalityId: "m2",
      payment: "grandfathered",
    },
  ],
  [
    "e4",
    {
      title: "Kronika Testov – 2024",
      year: 2024,
      municipalityId: "m1",
      payment: "unpaid",
    },
  ],
]);
const names = new Map([
  ["m1", "Testov"],
  ["m2", "Lhota"],
]);

describe("usageReportText", () => {
  it("gives each chronicle's cost by purpose and whether it is paid, the calls of no chronicle, and median and maximum of the written ones", () => {
    const text = usageReportText(
      [
        row("e1", "m1", "write", 12000, 4),
        row("e1", "m1", "chat", 2050, 10),
        row("e1", null, "chat", 50, 1),
        row("e2", "m2", "review", 3000, 2),
        row("e2", "m2", "write", 1000, 1),
        // Abandoned before writing: not in the median.
        row("e4", "m1", "chat", 500, 6),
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
        "Chronicle               Year  Municipality  Payment        Purpose  Calls      Kč",
        "----------------------  ----  ------------  -------------  -------  -----  ------",
        "Kronika Testov – 2025   2025  Testov        paid           chat        11   21.00",
        "                                                           write        4  120.00",
        "                                                           total       15  141.00",
        "Kronika Lhota – 2024    2024  Lhota         grandfathered  write        1   10.00",
        "                                                           review       2   30.00",
        "                                                           total        3   40.00",
        "Kronika Testov – 2024   2024  Testov        unpaid         chat         6    5.00",
        "                                                           total        6    5.00",
        "(deleted chronicle e3)        Testov                       plan         1    1.00",
        "                                                           total        1    1.00",
        "",
        "No chronicle",
        "",
        "Municipality  Purpose  Calls     Kč",
        "------------  -------  -----  -----",
        "(none)        other        1   0.10",
        "Testov        website     30   9.90",
        "total                     31  10.00",
        "",
        "Chronicles: 4. Over the 2 written ones (with a write call): median 90.50 Kč, maximum 141.00 Kč",
      ].join("\n"),
    );
  });

  it("gives no median before any chronicle was written", () => {
    const text = usageReportText(
      [row("e4", "m1", "chat", 500, 6)],
      chronicles,
      names,
      null,
    );
    expect(text.split("\n").at(-1)).toBe(
      "Chronicles: 1. None written yet (no write call): no median or maximum.",
    );
  });

  it("says when nothing was recorded", () => {
    expect(usageReportText([], chronicles, names, null)).toBe(
      "No model calls recorded (all time).",
    );
  });
});

describe("paymentOf", () => {
  const entry = { grandfathered: false };

  it("tells a grandfathered chronicle from a paid and an unpaid one", () => {
    expect(paymentOf({ grandfathered: true }, [])).toBe("grandfathered");
    expect(paymentOf(entry, [purchase()])).toBe("paid");
    expect(paymentOf(entry, [])).toBe("unpaid");
  });

  it("counts payments as production does", () => {
    for (const status of [
      "pending",
      "expired",
      "cancelled",
      "refunded",
    ] as const) {
      expect(paymentOf(entry, [purchase({ status })])).toBe("unpaid");
    }
    // A test payment never pays for a chronicle in production.
    expect(paymentOf(entry, [purchase({ test: true })])).toBe("unpaid");
  });
});
