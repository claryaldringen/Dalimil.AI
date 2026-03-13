import { auth } from "@/infrastructure/auth/auth";
import { getContainer } from "@/container";
import {
  resolveSections,
  mapItemsToSections,
} from "@/infrastructure/ai/prompts/chronicle-draft";
import { fetchWikipediaEvents } from "@/application/use-cases/fetch-wikipedia-events";
import { fetchWeather } from "@/application/use-cases/fetch-weather";
import { fetchElectionResults } from "@/application/use-cases/fetch-election-results";

/**
 * SSE endpoint that runs all Phase 1 data-fetching tools server-side,
 * streaming progress events to the client.
 *
 * This avoids the need for AI model tool-calling support.
 *
 * Events:
 *   { step: string, status: "running" | "done" | "error", message?: string }
 *   { type: "coverage", sections: CoverageSection[] }
 *   { type: "complete", preparationId: string }
 */
export async function POST(request: Request) {
  const session = await auth();
  if (!session?.user?.municipalityId) {
    return new Response("Unauthorized", { status: 401 });
  }

  const container = getContainer();
  const municipalityId = session.user.municipalityId;

  const municipality =
    await container.municipalityRepository.findById(municipalityId);
  if (!municipality) {
    return new Response("Municipality not found", { status: 404 });
  }

  let body;
  try {
    body = await request.json();
  } catch {
    return new Response("Invalid request body", { status: 400 });
  }
  const { year } = body as { year: number };

  // Create preparation record
  const prep = await container.chroniclePreparationRepository.create({
    municipalityId,
    year,
    userId: session.user.id,
    sectionCoverage: null,
    chatHistory: null,
    status: "in_progress",
  });

  const encoder = new TextEncoder();
  const stream = new ReadableStream({
    async start(controller) {
      const send = (data: Record<string, unknown>) => {
        controller.enqueue(encoder.encode(`data: ${JSON.stringify(data)}\n\n`));
      };

      // --- fetchWikipediaEvents ---
      send({ step: "fetchWikipediaEvents", status: "running" });
      try {
        const result = await fetchWikipediaEvents(
          {
            municipalitySourceRepository:
              container.municipalitySourceRepository,
            knowledgeItemRepository: container.knowledgeItemRepository,
            userRepository: container.userRepository,
            municipalityRepository: container.municipalityRepository,
          },
          municipalityId,
          year,
        );
        send({
          step: "fetchWikipediaEvents",
          status: "done",
          created: result.totalCreated,
        });
      } catch (e) {
        send({
          step: "fetchWikipediaEvents",
          status: "error",
          message: e instanceof Error ? e.message : String(e),
        });
      }

      // --- fetchWeather ---
      send({ step: "fetchWeather", status: "running" });
      try {
        const result = await fetchWeather(
          {
            municipalityRepository: container.municipalityRepository,
            municipalitySourceRepository:
              container.municipalitySourceRepository,
            knowledgeItemRepository: container.knowledgeItemRepository,
            userRepository: container.userRepository,
            chmuService: container.chmuService,
          },
          municipalityId,
          year,
        );
        send({
          step: "fetchWeather",
          status: "done",
          created: result.created,
        });
      } catch (e) {
        send({
          step: "fetchWeather",
          status: "error",
          message: e instanceof Error ? e.message : String(e),
        });
      }

      // --- fetchElectionResults ---
      send({ step: "fetchElectionResults", status: "running" });
      try {
        const result = await fetchElectionResults(
          {
            municipalitySourceRepository:
              container.municipalitySourceRepository,
            knowledgeItemRepository: container.knowledgeItemRepository,
            userRepository: container.userRepository,
            municipalityRepository: container.municipalityRepository,
          },
          municipalityId,
          year,
        );
        send({
          step: "fetchElectionResults",
          status: "done",
          created: result.totalCreated,
        });
      } catch (e) {
        send({
          step: "fetchElectionResults",
          status: "error",
          message: e instanceof Error ? e.message : String(e),
        });
      }

      // --- fetchBudget ---
      send({ step: "fetchBudget", status: "running" });
      try {
        const budget = municipality.ico
          ? await container.budgetService.fetchMunicipalityBudget(
              municipality.ico,
              year,
            )
          : null;

        if (budget) {
          const fmt = (n: number) =>
            new Intl.NumberFormat("cs-CZ", {
              maximumFractionDigits: 0,
            }).format(n);

          const users =
            await container.userRepository.findByMunicipality(municipalityId);
          const createdBy = users[0]?.id ?? session.user.id;

          await container.knowledgeItemRepository.createMany([
            {
              municipalityId,
              title: `Rozpočet obce ${year} — souhrn`,
              content: [
                `Celkové příjmy: ${fmt(budget.totalRevenue)} Kč`,
                `Celkové výdaje: ${fmt(budget.totalExpenditure)} Kč`,
                `Saldo: ${fmt(budget.balance)} Kč`,
                "",
                "Hlavní příjmy:",
                ...budget.revenue
                  .filter((r) => r.skutecnost !== 0)
                  .sort(
                    (a, b) => Math.abs(b.skutecnost) - Math.abs(a.skutecnost),
                  )
                  .slice(0, 10)
                  .map((r) => `  ${r.nazev}: ${fmt(r.skutecnost)} Kč`),
                "",
                "Hlavní výdaje:",
                ...budget.expenditure
                  .filter((r) => r.skutecnost !== 0)
                  .sort(
                    (a, b) => Math.abs(b.skutecnost) - Math.abs(a.skutecnost),
                  )
                  .slice(0, 10)
                  .map((r) => `  ${r.nazev}: ${fmt(r.skutecnost)} Kč`),
              ].join("\n"),
              type: "statistic" as const,
              category: "finance",
              sourceType: "api" as const,
              sourceId: null,
              sourceUrl: `https://monitor.statnipokladna.gov.cz/ucetni-jednotka/${municipality.ico}/rozpocet/souhrnny?rad=t&obdobi=${String(year).slice(2)}12`,
              contentHash: null,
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

          send({
            step: "fetchBudget",
            status: "done",
            totalRevenue: budget.totalRevenue,
            totalExpenditure: budget.totalExpenditure,
          });
        } else {
          send({
            step: "fetchBudget",
            status: "done",
            message: "IČO not configured",
          });
        }
      } catch (e) {
        send({
          step: "fetchBudget",
          status: "error",
          message: e instanceof Error ? e.message : String(e),
        });
      }

      // --- analyzeCrawledData (compute coverage) ---
      send({ step: "analyzeCrawledData", status: "running" });
      try {
        const allItems =
          await container.knowledgeItemRepository.findByMunicipality(
            municipalityId,
          );
        const items = allItems.filter((i) => {
          if (!i.date) return true;
          return Math.abs(i.date.getFullYear() - year) <= 2;
        });

        const styleReference = municipality.chronicleStyleText ?? undefined;
        const sections = resolveSections(styleReference);
        const sectionMap = mapItemsToSections(items, sections);

        const coverageSections = sections.map((s) => {
          const sectionItems = sectionMap.get(s.id) ?? [];
          const itemCount = sectionItems.length;
          let status: "complete" | "partial" | "empty";
          if (itemCount > 3) status = "complete";
          else if (itemCount >= 1) status = "partial";
          else status = "empty";
          return { id: s.id, name: s.name, status, itemCount };
        });

        await container.chroniclePreparationRepository.update(prep.id, {
          sectionCoverage: { sections: coverageSections },
        });

        send({
          step: "analyzeCrawledData",
          status: "done",
        });
        send({
          type: "coverage",
          sections: coverageSections,
        });
      } catch (e) {
        send({
          step: "analyzeCrawledData",
          status: "error",
          message: e instanceof Error ? e.message : String(e),
        });
      }

      // --- Complete ---
      send({ type: "complete", preparationId: prep.id });
      controller.close();
    },
  });

  return new Response(stream, {
    headers: {
      "Content-Type": "text/event-stream",
      "Cache-Control": "no-cache",
      Connection: "keep-alive",
      "X-Preparation-Id": prep.id,
    },
  });
}
