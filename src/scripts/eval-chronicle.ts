/**
 * Writes a chronicle with no user in the loop, to compare it with the
 * chronicle the municipality really published for that year:
 *
 *   SIMULATE_MODELS=1 npx tsx --env-file=.env.local src/scripts/eval-chronicle.ts \
 *     --ico 00579637 --year 2023 --website https://trzek.cz \
 *     --exclude kronik --out ../../.eval/runs/trzek-2023 [--stage all]
 *
 * Stages (each can be run alone, in this order): setup (the municipality from
 * ARES, its context, codes and stations), crawl (the website), documents (the
 * year's documents on the website), write (default chapters, then the writer).
 * It does what Dalimil's tools do, without Dalimil and without questions: the
 * result is what the app knows on its own. `--stage read` (not a part of
 * "all") only reads the chronicle that is there as a whole once more.
 *
 * `--exclude` keeps the published chronicle itself out of the writer's
 * sources: website documents whose address or label contains one of the
 * comma-separated words are not read, and website extracts from such pages
 * are deleted.
 */
import { mkdirSync, writeFileSync } from "fs";
import { join, resolve } from "path";
import { getContainer } from "@/container";
import { addMunicipalityForUser } from "@/application/use-cases/add-municipality-for-user";
import { createChronicle } from "@/application/use-cases/create-chronicle";
import { discoverMunicipalityContext } from "@/application/use-cases/discover-municipality-context";
import { executeCrawl } from "@/application/use-cases/execute-crawl";
import { startCrawl } from "@/application/use-cases/start-crawl";
import {
  findYearDocuments,
  readWebsiteDocument,
} from "@/application/use-cases/website-documents";
import { templateChapters } from "@/application/chronicle/template";
import {
  applyWholeReadFixes,
  readWholeChronicle,
} from "@/application/chronicle/read-whole-chronicle";
import { writeChronicle } from "@/application/chronicle/write-chronicle";
import {
  loadChroniclePublicData,
  loadWritingContext,
} from "@/application/chronicle/writing-context";
import { withoutEmptyChapters } from "@/lib/chapter-text";
import {
  researchYear,
  RESEARCH_TAG,
} from "@/application/chronicle/research-year";
import { applyOutline, listChapters } from "@/lib/chronicle-outline";
import { mapConcurrent } from "@/lib/concurrent";
import { withUsageScope } from "@/lib/usage-scope";

const EVAL_USER = "eval@dalimil.local";
const STAGES = ["setup", "crawl", "documents", "research", "write"] as const;
type Stage = (typeof STAGES)[number];

function arg(name: string): string | undefined {
  const i = process.argv.indexOf(`--${name}`);
  return i === -1 ? undefined : process.argv[i + 1];
}

function required(name: string): string {
  const value = arg(name);
  if (!value) throw new Error(`--${name} is required`);
  return value;
}

const normalize = (text: string) =>
  text.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase();

async function main() {
  const ico = required("ico");
  const year = Number(required("year"));
  const website = arg("website") ?? null;
  const out = resolve(required("out"));
  const exclude = (arg("exclude") ?? "")
    .split(",")
    .map((w) => normalize(w.trim()))
    .filter(Boolean);
  const maxDocuments = Number(arg("max-documents") ?? 40);
  const maxPages = Number(arg("max-pages") ?? 200);
  const stageArg = arg("stage") ?? "all";
  const stages: Stage[] =
    stageArg === "all" ? [...STAGES] : [stageArg as Stage];
  const excluded = (text: string) =>
    exclude.some((word) => normalize(decodeURIComponent(text)).includes(word));

  mkdirSync(out, { recursive: true });
  const log: Record<string, unknown> = {};
  const save = (name: string, data: unknown) => {
    log[name] = data;
    writeFileSync(join(out, `${name}.json`), JSON.stringify(data, null, 2));
    console.log(`[eval] ${name}:`, JSON.stringify(data).slice(0, 600));
  };

  const c = getContainer();
  const user =
    (await c.userRepository.findByEmail(EVAL_USER)) ??
    (await c.userRepository.create({
      email: EVAL_USER,
      name: "Eval",
      hashedPassword: null,
      onboardingCompleted: true,
    }));

  const record = await c.aresService.findMunicipalityByIco(ico);
  if (!record) throw new Error(`ARES has no municipality with IČO ${ico}`);
  const { municipalityId } = await addMunicipalityForUser(c, user.id, record);

  // Nobody writes here: the model calls are the municipality's, and the
  // chronicle's where the script works on it – as the app would count them.
  const usage = <T>(chronicleEntryId: string | null, fn: () => Promise<T>) =>
    withUsageScope({ userId: null, municipalityId, chronicleEntryId }, fn);

  if (stages.includes("setup")) {
    if (website) {
      await c.municipalityRepository.update(municipalityId, {
        websiteUrl: website,
      });
    }
    await usage(null, () => discoverMunicipalityContext(c, municipalityId));
    const m = await c.municipalityRepository.findById(municipalityId);
    save("setup", {
      municipalityId,
      name: m?.name,
      district: m?.district,
      cisObce: m?.cisObce,
      nutsOkres: m?.nutsOkres,
      websiteUrl: m?.websiteUrl,
      contextChars: JSON.stringify(m?.context ?? "").length,
      sources: (
        await c.municipalitySourceRepository.findByMunicipality(municipalityId)
      ).map((s) => ({ type: s.adapterId, config: s.config })),
    });
  }

  if (stages.includes("crawl")) {
    // --fresh: a run starts from the website alone, not an earlier run's
    // extracts.
    if (process.argv.includes("--fresh")) {
      const old = await c.knowledgeItemRepository.findByMunicipality(
        municipalityId,
        { sourceType: "crawl" },
      );
      await c.knowledgeItemRepository.deleteMany(
        municipalityId,
        old.map((i) => i.id),
      );
    }
    const job = await startCrawl(c, municipalityId, user.id, "onboarding", {
      maxDepth: 3,
      maxPages,
    });
    await usage(null, () => executeCrawl(c, job.id));
    const done =
      await c.crawlJobRepository.findLatestByMunicipality(municipalityId);
    const items = await c.knowledgeItemRepository.findByMunicipality(
      municipalityId,
      { sourceType: "crawl" },
    );
    const leaked = items.filter((i) => i.sourceUrl && excluded(i.sourceUrl));
    if (leaked.length > 0) {
      await c.knowledgeItemRepository.deleteMany(
        municipalityId,
        leaked.map((i) => i.id),
      );
    }
    save("crawl", {
      status: done?.status,
      pages: done?.pagesCrawled,
      items: items.length - leaked.length,
      removedAsReference: [...new Set(leaked.map((i) => i.sourceUrl))],
    });
  }

  const chronicleOfYear = async () =>
    (await c.chronicleEntryRepository.findByMunicipality(municipalityId)).find(
      (e) => e.year === year,
    ) ?? (await createChronicle(c, { municipalityId, userId: user.id, year }));

  if (stages.includes("documents")) {
    // In the app the year's documents are read from the chronicle's chat.
    const entry = await chronicleOfYear();
    const { documents } = await findYearDocuments(c, municipalityId, year);
    const skipped = documents.filter(
      (d) => excluded(d.url) || excluded(d.label),
    );
    const toRead = documents
      .filter((d) => !skipped.includes(d))
      .slice(0, maxDocuments);
    // The app remembers what it read and does not read it twice; this script
    // reads again, so what an earlier run took from a document goes first.
    const earlier = (
      await c.knowledgeItemRepository.findByMunicipality(municipalityId, {
        sourceType: "crawl",
      })
    ).filter((i) => i.metadata?.fileName);
    const read = await mapConcurrent(
      toRead,
      async (d) => {
        const old = earlier.filter((i) => i.sourceUrl === d.url);
        if (old.length > 0) {
          await c.knowledgeItemRepository.deleteMany(
            municipalityId,
            old.map((i) => i.id),
          );
        }
        const r = await usage(entry.id, () =>
          readWebsiteDocument(c, {
            municipalityId,
            userId: user.id,
            url: d.url,
            label: d.label,
            year,
            page: d.page,
          }),
        );
        return {
          label: d.label,
          url: d.url,
          ...(r.ok ? { items: r.items } : { error: r.error }),
        };
      },
      3,
    );
    save("documents", {
      found: documents.length,
      skippedAsReference: skipped.map((d) => d.url),
      notReadOverLimit: documents.length - skipped.length - toRead.length,
      read,
    });
  }

  if (stages.includes("research")) {
    const entry = await chronicleOfYear();
    // What an earlier run found goes: the stage shows what one research gives.
    const old = (
      await c.knowledgeItemRepository.findByMunicipality(municipalityId)
    ).filter(
      (item) => item.sourceType === "web" && item.tags.includes(RESEARCH_TAG),
    );
    await c.knowledgeItemRepository.deleteMany(
      municipalityId,
      old.map((item) => item.id),
    );
    const started = Date.now();
    const result = await usage(entry.id, () =>
      researchYear(c, {
        entryId: entry.id,
        municipalityId,
        userId: user.id,
        // The real chronicle must not leak in from another site either.
        exclude,
      }),
    );
    save("research", {
      minutes: Math.round((Date.now() - started) / 60000),
      ...result,
    });
  }

  if (stages.includes("write")) {
    const m = await c.municipalityRepository.findById(municipalityId);
    const entry = await chronicleOfYear();
    // `--chapters "A|B"` writes only those chapters again, into the
    // chronicle that is there (after a review that never got its answer).
    const chapters = arg("chapters")
      ?.split("|")
      .map((name) => name.trim())
      .filter(Boolean);
    if (!chapters) {
      await c.chronicleEntryRepository.update(entry.id, {
        content: applyOutline(
          "",
          templateChapters(m?.chronicleStyleText ?? null, m?.name),
        ).content,
      });
    }
    const started = Date.now();
    const result = await usage(entry.id, () =>
      writeChronicle(
        c,
        {
          entryId: entry.id,
          municipalityId,
          abortSignal: new AbortController().signal,
          ...(chapters ? { chapters } : {}),
        },
        () => {},
      ),
    );
    const written = await c.chronicleEntryRepository.findById(entry.id);
    // As an export gives it: without the chapters nothing was written in.
    writeFileSync(
      join(out, "chronicle.md"),
      withoutEmptyChapters(written?.content ?? ""),
    );
    save(chapters ? "rewrite" : "write", {
      entryId: entry.id,
      minutes: Math.round((Date.now() - started) / 60000),
      chars: written?.content?.length ?? 0,
      ...result,
    });
  }

  // Not a part of "all": reads the chronicle that is there once more, to try
  // the whole-chronicle read without writing the chapters again.
  if (stageArg === "read") {
    const entry = (
      await c.chronicleEntryRepository.findByMunicipality(municipalityId)
    ).find((e) => e.year === year);
    if (!entry) throw new Error("No chronicle to read – run the write stage");
    const signal = new AbortController().signal;
    const publicData = await loadChroniclePublicData(c, {
      entryId: entry.id,
      municipalityId,
      abortSignal: signal,
    });
    const ctx = await loadWritingContext(
      c,
      entry.id,
      municipalityId,
      publicData,
    );
    const before = ctx.entry.content ?? "";
    const chapters = listChapters(before).map((ch) => ch.heading);
    let after = before;
    const fixes = await usage(entry.id, () =>
      readWholeChronicle(c, {
        prefix: ctx.prefix,
        chronicleText: before,
        chapters,
        save: async (found) => {
          const { text, applied } = applyWholeReadFixes(
            before,
            found,
            chapters,
          );
          after = text;
          await c.chronicleEntryRepository.update(entry.id, { content: text });
          save("read-found", found);
          return applied;
        },
      }),
    );
    writeFileSync(join(out, "chronicle.md"), after);
    save("read", { before: before.length, chars: after.length, fixes });
  }
}

// A usage row is written after its call: the last ones would be lost.
const exit = async (code: number) => {
  await getContainer().usageRecorded();
  process.exit(code);
};

main()
  .then(() => exit(0))
  .catch((e) => {
    console.error("[eval] failed:", e);
    return exit(1);
  });
