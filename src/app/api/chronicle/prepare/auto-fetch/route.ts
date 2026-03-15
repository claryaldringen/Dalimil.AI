import { createHash } from "crypto";
import { auth } from "@/infrastructure/auth/auth";
import { getContainer } from "@/container";
import {
  resolveSections,
  mapItemsToSections,
} from "@/infrastructure/ai/prompts/chronicle-draft";
import { fetchWikipediaEvents } from "@/application/use-cases/fetch-wikipedia-events";
import { fetchWeather } from "@/application/use-cases/fetch-weather";
import { fetchElectionResults } from "@/application/use-cases/fetch-election-results";
import { fetchPopulationBulk } from "@/application/use-cases/fetch-population";
import { NextResponse } from "next/server";

export const dynamic = "force-dynamic";

/**
 * Step-based auto-fetch endpoint.
 *
 * The client calls this endpoint multiple times with different `step` values.
 * This avoids streaming/buffering issues and gives the client full control
 * over progress display.
 *
 * Steps:
 *   "init"     — check what data exists, return list of missing fetchers
 *   "wikipedia" / "weather" / "elections" / "budget" / "population" — fetch one data source
 *   "finalize" — recompute section coverage, return result
 */
export async function POST(request: Request) {
  const session = await auth();
  if (!session?.user?.municipalityId) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const container = getContainer();
  const municipalityId = session.user.municipalityId;

  const municipality =
    await container.municipalityRepository.findById(municipalityId);
  if (!municipality) {
    return NextResponse.json(
      { error: "Municipality not found" },
      { status: 404 },
    );
  }

  let body;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json(
      { error: "Invalid request body" },
      { status: 400 },
    );
  }

  const { year, step, preparationId } = body as {
    year: number;
    step: string;
    preparationId?: string;
  };

  // ── INIT: check existing data, create preparation ───────────────────
  if (step === "init") {
    const allItems =
      await container.knowledgeItemRepository.findByMunicipality(
        municipalityId,
      );
    const yearItems = allItems.filter((i) => {
      if (!i.date) return true;
      return Math.abs(i.date.getFullYear() - year) <= 2;
    });

    // Check data completeness — items must exist AND have meaningful content
    const hasWeather = yearItems.some(
      (i) =>
        (i.category === "pocasi" || i.tags?.includes("pocasi")) &&
        (i.content?.length ?? 0) > 20,
    );

    const budgetItems = yearItems.filter(
      (i) => i.category === "finance" || i.tags?.includes("rozpocet"),
    );
    const hasBudget =
      budgetItems.length > 0 &&
      budgetItems.some((i) => {
        // Check metadata has non-zero values, or content is non-trivial
        const meta = i.metadata as Record<string, unknown> | null;
        if (meta?.totalRevenue && Number(meta.totalRevenue) > 0) return true;
        return (i.content?.length ?? 0) > 50;
      });

    const hasElections = yearItems.some(
      (i) =>
        (i.category === "volby" || i.tags?.includes("volby")) &&
        (i.content?.length ?? 0) > 20,
    );

    const hasWikipedia = yearItems.some(
      (i) => i.tags?.includes("wikipedie") && (i.content?.length ?? 0) > 20,
    );

    const hasPopulation = yearItems.some(
      (i) => i.category === "population" && (i.content?.length ?? 0) > 20,
    );

    const hasMunipolis = yearItems.some(
      (i) => i.tags?.includes("munipolis") && (i.content?.length ?? 0) > 10,
    );

    // Delete stale/empty items that would block re-fetch
    const staleIds = budgetItems
      .filter((i) => {
        const meta = i.metadata as Record<string, unknown> | null;
        return (
          !meta?.totalRevenue ||
          Number(meta.totalRevenue) === 0 ||
          (i.content?.length ?? 0) < 50
        );
      })
      .map((i) => i.id);

    for (const id of staleIds) {
      await container.knowledgeItemRepository.delete(id);
    }

    const missing: string[] = [];
    if (!hasWikipedia) missing.push("wikipedia");
    if (!hasWeather) missing.push("weather");
    if (!hasElections) missing.push("elections");
    if (!hasBudget && municipality.ico) missing.push("budget");
    if (!hasPopulation && municipality.cisObce) missing.push("population");
    if (!hasMunipolis && municipality.munipolisSlug) missing.push("munipolis");

    const prep = await container.chroniclePreparationRepository.create({
      municipalityId,
      year,
      userId: session.user.id,
      sectionCoverage: null,
      chatHistory: null,
      curatedData: null,
      status: "in_progress",
    });

    console.log("[auto-fetch init]", {
      ico: municipality.ico,
      hasBudget,
      hasWeather,
      hasElections,
      hasWikipedia,
      hasPopulation,
      hasMunipolis,
      staleDeleted: staleIds.length,
      missing,
    });
    return NextResponse.json({ preparationId: prep.id, missing });
  }

  // ── FETCH STEPS ─────────────────────────────────────────────────────

  if (step === "wikipedia") {
    try {
      const result = await fetchWikipediaEvents(
        {
          municipalitySourceRepository: container.municipalitySourceRepository,
          knowledgeItemRepository: container.knowledgeItemRepository,
          userRepository: container.userRepository,
          municipalityRepository: container.municipalityRepository,
        },
        municipalityId,
        year,
      );
      return NextResponse.json({ ok: true, created: result.totalCreated });
    } catch (e) {
      return NextResponse.json({
        ok: false,
        error: e instanceof Error ? e.message : String(e),
      });
    }
  }

  if (step === "weather") {
    try {
      const result = await fetchWeather(
        {
          municipalityRepository: container.municipalityRepository,
          municipalitySourceRepository: container.municipalitySourceRepository,
          knowledgeItemRepository: container.knowledgeItemRepository,
          userRepository: container.userRepository,
          chmuService: container.chmuService,
        },
        municipalityId,
        year,
      );
      return NextResponse.json({ ok: true, created: result.created });
    } catch (e) {
      return NextResponse.json({
        ok: false,
        error: e instanceof Error ? e.message : String(e),
      });
    }
  }

  if (step === "elections") {
    try {
      const result = await fetchElectionResults(
        {
          municipalitySourceRepository: container.municipalitySourceRepository,
          knowledgeItemRepository: container.knowledgeItemRepository,
          userRepository: container.userRepository,
          municipalityRepository: container.municipalityRepository,
        },
        municipalityId,
        year,
      );
      return NextResponse.json({ ok: true, created: result.totalCreated });
    } catch (e) {
      return NextResponse.json({
        ok: false,
        error: e instanceof Error ? e.message : String(e),
      });
    }
  }

  if (step === "budget") {
    try {
      // Download ZIP once and save budget data for ALL registered municipalities
      const allMunicipalities =
        await container.municipalityRepository.findAll();
      const eligible = allMunicipalities.filter((m) => m.ico);
      const icos = eligible.map((m) => m.ico!);

      if (icos.length === 0) {
        return NextResponse.json({ ok: true, skipped: true });
      }

      const budgets = await container.budgetService.fetchBudgetsForIcos(
        icos,
        year,
      );

      const fmt = (n: number) =>
        new Intl.NumberFormat("cs-CZ", {
          maximumFractionDigits: 0,
        }).format(n);

      let totalCreated = 0;

      for (const m of eligible) {
        const budget = budgets.get(m.ico!);
        if (
          !budget ||
          (budget.totalRevenue === 0 && budget.totalExpenditure === 0)
        )
          continue;

        // Check if already exists
        const existingItems =
          await container.knowledgeItemRepository.findByMunicipality(m.id, {
            category: "finance",
            type: "statistic",
          });
        const hasGoodBudget = existingItems.some((i) => {
          const meta = i.metadata as Record<string, unknown> | null;
          return meta?.totalRevenue && Number(meta.totalRevenue) > 0;
        });
        if (hasGoodBudget) continue;

        const users = await container.userRepository.findByMunicipality(m.id);
        const createdBy = users[0]?.id ?? session.user.id;

        await container.knowledgeItemRepository.createMany([
          {
            municipalityId: m.id,
            title: `Rozpočet obce ${year} — souhrn`,
            content: [
              `Celkové příjmy: ${fmt(budget.totalRevenue)} Kč`,
              `Celkové výdaje: ${fmt(budget.totalExpenditure)} Kč`,
              `Saldo: ${fmt(budget.balance)} Kč`,
              "",
              "Hlavní příjmy:",
              ...budget.revenue
                .filter((r) => r.skutecnost !== 0)
                .sort((a, b) => Math.abs(b.skutecnost) - Math.abs(a.skutecnost))
                .slice(0, 10)
                .map((r) => `  ${r.nazev}: ${fmt(r.skutecnost)} Kč`),
              "",
              "Hlavní výdaje:",
              ...budget.expenditure
                .filter((r) => r.skutecnost !== 0)
                .sort((a, b) => Math.abs(b.skutecnost) - Math.abs(a.skutecnost))
                .slice(0, 10)
                .map((r) => `  ${r.nazev}: ${fmt(r.skutecnost)} Kč`),
            ].join("\n"),
            type: "statistic" as const,
            category: "finance",
            sourceType: "api" as const,
            sourceId: null,
            sourceUrl: `https://monitor.statnipokladna.gov.cz/ucetni-jednotka/${m.ico}/rozpocet/souhrnny?rad=t&obdobi=${String(year).slice(2)}12`,
            contentHash: createHash("sha256")
              .update(`budget:${m.ico}:${year}`)
              .digest("hex"),
            date: new Date(`${year}-12-31`),
            dateEnd: null,
            confidence: 1.0,
            verified: true,
            relevance: 0.9,
            tags: ["rozpocet", "monitor-sp"],
            metadata: {
              totalRevenue: budget.totalRevenue,
              totalExpenditure: budget.totalExpenditure,
              balance: budget.balance,
            },
            createdBy,
          },
        ]);

        totalCreated++;
      }

      return NextResponse.json({ ok: true, created: totalCreated });
    } catch (e) {
      return NextResponse.json({
        ok: false,
        error: e instanceof Error ? e.message : String(e),
      });
    }
  }

  if (step === "population") {
    try {
      // Download CSV once and save population data for ALL registered municipalities
      const result = await fetchPopulationBulk(
        {
          municipalityRepository: container.municipalityRepository,
          municipalitySourceRepository: container.municipalitySourceRepository,
          knowledgeItemRepository: container.knowledgeItemRepository,
          userRepository: container.userRepository,
          populationService: container.populationService,
        },
        year,
      );
      return NextResponse.json({ ok: true, created: result.totalCreated });
    } catch (e) {
      return NextResponse.json({
        ok: false,
        error: e instanceof Error ? e.message : String(e),
      });
    }
  }

  if (step === "munipolis") {
    try {
      const { fetchMunipolis } =
        await import("@/application/use-cases/fetch-munipolis");
      const result = await fetchMunipolis(
        {
          municipalityRepository: container.municipalityRepository,
          municipalitySourceRepository: container.municipalitySourceRepository,
          knowledgeItemRepository: container.knowledgeItemRepository,
          userRepository: container.userRepository,
          munipolisService: container.munipolisService,
        },
        municipalityId,
      );
      return NextResponse.json({ ok: true, created: result.totalCreated });
    } catch (e) {
      return NextResponse.json({
        ok: false,
        error: e instanceof Error ? e.message : String(e),
      });
    }
  }

  // ── FINALIZE: recompute coverage ────────────────────────────────────

  if (step === "finalize") {
    const allItems =
      await container.knowledgeItemRepository.findByMunicipality(
        municipalityId,
      );
    const yearItems = allItems.filter((i) => {
      if (!i.date) return true;
      return Math.abs(i.date.getFullYear() - year) <= 2;
    });

    const styleReference = municipality.chronicleStyleText ?? undefined;
    const sections = resolveSections(styleReference);
    const sectionMap = mapItemsToSections(yearItems, sections);

    const coverageSections = sections.map((s) => {
      // Count items in section + all its children
      let itemCount = (sectionMap.get(s.id) ?? []).length;
      if (s.children?.length) {
        for (const child of s.children) {
          itemCount += (sectionMap.get(child.id) ?? []).length;
        }
      }
      let status: "complete" | "partial" | "empty";
      if (itemCount > 3) status = "complete";
      else if (itemCount >= 1) status = "partial";
      else status = "empty";
      return { id: s.id, name: s.name, status, itemCount };
    });

    if (preparationId) {
      await container.chroniclePreparationRepository.update(preparationId, {
        sectionCoverage: { sections: coverageSections },
      });
    }

    return NextResponse.json({ coverage: coverageSections });
  }

  return NextResponse.json({ error: "Unknown step" }, { status: 400 });
}
