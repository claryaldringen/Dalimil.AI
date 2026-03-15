"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { toast } from "sonner";
import Markdown from "react-markdown";
import remarkGfm from "remark-gfm";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { ProgressBar } from "@/components/ui/progress-bar";
import { useAnimatedProgress } from "@/hooks/use-animated-progress";
import { Loader2, Sparkles, X } from "lucide-react";
import type { ChronicleWizardData, UvodSubsection } from "../chronicle-wizard";

interface ResolvedSection {
  id: string;
  name: string;
  description: string;
  children?: ResolvedSection[];
}

const UVOD_SUBSECTION_LABELS: Record<UvodSubsection, string> = {
  world: "Světové události",
  national: "Republikové události",
  regional: "Krajské události",
  elections: "Volby",
};

export const GENERATION_SESSION_KEY = "dalimil-generating-entry";
const GENERATION_TIMEOUT_MS = 10 * 60 * 1000; // 10 minutes (multi-attempt generation can be slow)

interface GenerateStepProps {
  data: ChronicleWizardData;
  onGenerated: (content: string, entryId: string) => void;
  onBack: () => void;
}

export function GenerateStep({ data, onGenerated, onBack }: GenerateStepProps) {
  const [generating, setGenerating] = useState(false);
  const [resuming, setResuming] = useState(false);
  const [generatedText, setGeneratedText] = useState("");
  const [currentSection, setCurrentSection] = useState<string | null>(null);
  const [totalSteps, setTotalSteps] = useState(0);
  const [completedSteps, setCompletedSteps] = useState(0);
  const [sections, setSections] = useState<ResolvedSection[]>([]);
  const [sectionsLoading, setSectionsLoading] = useState(true);
  const [selectedSectionIds, setSelectedSectionIds] = useState<Set<string>>(
    new Set(),
  );
  const [selectedUvodSubs, setSelectedUvodSubs] = useState<Set<UvodSubsection>>(
    () => new Set(data.availableUvodSubsections),
  );
  const [warnings, setWarnings] = useState<
    { section: string; warning: string }[]
  >([]);
  const entryIdRef = useRef<string | null>(null);
  const abortRef = useRef<AbortController | null>(null);

  // Collect all unique section IDs (including children) from a section list
  const collectAllIds = (secs: ResolvedSection[]): string[] => {
    const ids = new Set<string>();
    const walk = (list: ResolvedSection[]) => {
      for (const s of list) {
        ids.add(s.id);
        if (s.children?.length) walk(s.children);
      }
    };
    walk(secs);
    return [...ids];
  };

  // Fetch resolved sections (from style profile or defaults)
  useEffect(() => {
    fetch("/api/chronicle/sections")
      .then((res) => res.json())
      .then((data: ResolvedSection[]) => {
        setSections(data);
        setSelectedSectionIds(new Set(collectAllIds(data)));
      })
      .catch(() => {
        // Fallback handled by API returning defaults
      })
      .finally(() => setSectionsLoading(false));
  }, []);

  // Resume after refresh: poll entry until content appears
  useEffect(() => {
    const savedEntryId = sessionStorage.getItem(GENERATION_SESSION_KEY);
    if (!savedEntryId) return;

    setResuming(true);
    const startTime = Date.now();

    const poll = async () => {
      if (Date.now() - startTime > GENERATION_TIMEOUT_MS) {
        sessionStorage.removeItem(GENERATION_SESSION_KEY);
        setResuming(false);
        toast.error("Generování vypršelo. Zkuste to znovu.");
        return;
      }

      try {
        const res = await fetch(`/api/chronicle/entries/${savedEntryId}`);
        if (!res.ok) {
          sessionStorage.removeItem(GENERATION_SESSION_KEY);
          setResuming(false);
          return;
        }
        const { entry } = (await res.json()) as {
          entry: {
            id: string;
            content: string | null;
            generatingStatus: "generating" | "failed" | null;
          };
        };
        if (entry.generatingStatus === "failed") {
          sessionStorage.removeItem(GENERATION_SESSION_KEY);
          setResuming(false);
          toast.error("Generování selhalo. Zkuste to znovu.");
          return;
        }
        if (entry.generatingStatus === null && entry.content) {
          sessionStorage.removeItem(GENERATION_SESSION_KEY);
          setResuming(false);
          onGenerated(entry.content, entry.id);
        }
        // generatingStatus === "generating" → keep polling
      } catch {
        // Keep polling
      }
    };

    poll(); // check immediately
    const interval = setInterval(poll, 3000);
    return () => clearInterval(interval);
    // Run only on mount
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const targetProgress = generating
    ? totalSteps > 0
      ? Math.max(Math.round((completedSteps / totalSteps) * 95), 2)
      : 2
    : 0;
  const animatedProgress = useAnimatedProgress(targetProgress, generating);

  // Find a section by ID (including children)
  const findSection = (id: string): ResolvedSection | undefined => {
    const walk = (list: ResolvedSection[]): ResolvedSection | undefined => {
      for (const s of list) {
        if (s.id === id) return s;
        if (s.children?.length) {
          const found = walk(s.children);
          if (found) return found;
        }
      }
      return undefined;
    };
    return walk(sections);
  };

  const toggleSection = (id: string) => {
    setSelectedSectionIds((prev) => {
      const next = new Set(prev);
      const section = findSection(id);

      if (next.has(id)) {
        // Uncheck: also uncheck all children
        next.delete(id);
        if (section?.children?.length) {
          for (const cid of collectAllIds(section.children)) {
            next.delete(cid);
          }
        }
      } else {
        // Check: also check all children
        next.add(id);
        if (section?.children?.length) {
          for (const cid of collectAllIds(section.children)) {
            next.add(cid);
          }
        }
      }
      return next;
    });
  };

  const toggleUvodSub = (sub: UvodSubsection) => {
    setSelectedUvodSubs((prev) => {
      const next = new Set(prev);
      if (next.has(sub)) {
        next.delete(sub);
      } else {
        next.add(sub);
      }
      return next;
    });
  };

  const allIds = collectAllIds(sections);

  // Count sections that will actually be generated:
  // - Top-level sections without children (leaf) → count if selected
  // - Top-level sections with children (containers) → don't count, count their children instead
  // - Direct children of containers → count if selected (regardless of their own children)
  const selectedGeneratableCount = (() => {
    let count = 0;
    for (const s of sections) {
      if (s.children?.length) {
        // Container — count selected children
        for (const child of s.children) {
          if (selectedSectionIds.has(child.id)) count++;
        }
      } else {
        // Leaf top-level — count if selected
        if (selectedSectionIds.has(s.id)) count++;
      }
    }
    return count;
  })();

  const toggleAll = () => {
    if (selectedSectionIds.size === allIds.length) {
      setSelectedSectionIds(new Set());
    } else {
      setSelectedSectionIds(new Set(allIds));
    }
  };

  const handleGenerate = useCallback(async () => {
    if (selectedGeneratableCount === 0) {
      toast.error("Vyberte alespoň jednu sekci");
      return;
    }

    const abortController = new AbortController();
    abortRef.current = abortController;

    setGenerating(true);
    setGeneratedText("");
    setTotalSteps(0);
    setCompletedSteps(0);
    setCurrentSection(null);
    setWarnings([]);

    try {
      // For preparation flow, use section IDs selected in the year-selection step;
      // for direct flow, use the local checkbox state.
      const sectionIds =
        data.preparationId && data.selectedSectionIds
          ? data.selectedSectionIds
          : selectedSectionIds.size === allIds.length
            ? undefined
            : Array.from(selectedSectionIds);

      const activeSectionSet =
        data.preparationId && data.selectedSectionIds
          ? new Set(data.selectedSectionIds)
          : selectedSectionIds;

      const uvodSubsections =
        activeSectionSet.has("uvod") && selectedUvodSubs.size > 0
          ? Array.from(selectedUvodSubs)
          : undefined;

      // When preparationId is available, send it instead of knowledgeItemIds —
      // the server will load items from the preparation.
      const requestBody = data.preparationId
        ? {
            year: data.year,
            preparationId: data.preparationId,
            instructions: data.instructions || undefined,
            chronicleEntryId: data.entryId || undefined,
            sectionIds,
            uvodSubsections,
          }
        : {
            year: data.year,
            knowledgeItemIds: data.selectedItemIds,
            instructions: data.instructions || undefined,
            chronicleEntryId: data.entryId || undefined,
            sectionIds,
            uvodSubsections,
          };
      console.log("[generate] Request:", requestBody);

      const res = await fetch("/api/chronicle/generate", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(requestBody),
        signal: abortController.signal,
      });

      if (!res.ok) {
        const err = await res.json().catch(() => null);
        throw new Error(
          (err as { error?: string } | null)?.error || "Generování selhalo",
        );
      }

      const reader = res.body?.getReader();
      if (!reader) throw new Error("Stream not available");

      const decoder = new TextDecoder();
      let fullText = "";
      let buffer = "";
      let stepsCompleted = 0;

      while (true) {
        const { done, value } = await reader.read();
        if (done) break;

        buffer += decoder.decode(value, { stream: true });
        const lines = buffer.split("\n");
        buffer = lines.pop() ?? "";

        for (const line of lines) {
          if (!line.startsWith("data: ")) continue;
          const jsonStr = line.slice(6);
          try {
            const event = JSON.parse(jsonStr) as {
              entryId?: string;
              totalSteps?: number;
              text?: string;
              done?: boolean;
              error?: string;
              sectionStart?: string;
              itemCount?: number;
              debug?: {
                title: string;
                type: string;
                category: string;
                tags: string[];
              }[];
              prompt?: string;
              curatingSection?: string;
              warnings?: { section: string; warning: string }[];
              attemptGraded?: {
                section: string;
                attempt: number;
                totalAttempts: number;
                grade: number;
                issues: string[];
              };
              cacheDebug?: Record<string, unknown>;
            };
            if (event.cacheDebug) {
              console.log("[generate] CACHE DEBUG:", event.cacheDebug);
            }
            if (event.error) {
              throw new Error(event.error);
            }
            if (event.entryId) {
              entryIdRef.current = event.entryId;
              // Persist so we can resume after refresh
              sessionStorage.setItem(GENERATION_SESSION_KEY, event.entryId);
            }
            if (event.totalSteps) {
              setTotalSteps(event.totalSteps);
            }
            if (event.curatingSection) {
              stepsCompleted++;
              setCompletedSteps(stepsCompleted);
              setCurrentSection(event.curatingSection);
            }
            if (event.warnings) {
              setWarnings(event.warnings);
            }
            if (event.attemptGraded) {
              const { section, attempt, totalAttempts, grade, issues } =
                event.attemptGraded;
              const gradeLabel =
                [
                  "",
                  "Výborně",
                  "Velmi dobře",
                  "Dobře",
                  "Dostatečně",
                  "Nedostatečně",
                ][grade] ?? "?";
              console.log(
                `[generate] ${section} — pokus ${attempt}/${totalAttempts}: známka ${grade} (${gradeLabel})`,
                issues.length > 0 ? issues : "",
              );
              setCurrentSection(
                `${section} — pokus ${attempt}/${totalAttempts}: ${gradeLabel} (${grade})`,
              );
              // If early stop (grade 1), skip remaining attempt steps
              if (grade === 1 && attempt < totalAttempts) {
                const skipped = (totalAttempts - attempt) * 2; // generate + validate per skipped attempt
                setTotalSteps((prev) => prev - skipped);
              }
            }
            if (event.prompt) {
              console.log(`[generate] PROMPT:\n${event.prompt}`);
            }
            if (event.sectionStart) {
              console.log(
                `[generate] Section: "${event.sectionStart}" (${event.itemCount ?? 0} items)`,
              );
              if (event.debug?.length) {
                console.table(event.debug);
              }
              stepsCompleted++;
              setCompletedSteps(stepsCompleted);
              setCurrentSection(event.sectionStart);
            }
            if (event.text) {
              fullText += event.text;
              // Collect text but don't display during generation
            }
            if (event.done && entryIdRef.current) {
              // Guard against race: if user cancelled, don't advance
              if (abortRef.current?.signal.aborted) break;
              sessionStorage.removeItem(GENERATION_SESSION_KEY);
              setGenerating(false);
              setGeneratedText(fullText);
              onGenerated(fullText, entryIdRef.current);
            }
          } catch (parseErr) {
            console.warn("[generate] Failed to parse SSE event:", parseErr);
          }
        }
      }
    } catch (err) {
      if (err instanceof DOMException && err.name === "AbortError") {
        // User cancelled — clean up entry status
        const eid = entryIdRef.current;
        if (eid) {
          fetch(`/api/chronicle/entries/${eid}`, {
            method: "PATCH",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ generatingStatus: null }),
          }).catch(() => {});
        }
        sessionStorage.removeItem(GENERATION_SESSION_KEY);
        setGenerating(false);
        toast.info("Generování zrušeno");
        return;
      }
      sessionStorage.removeItem(GENERATION_SESSION_KEY);
      toast.error(err instanceof Error ? err.message : "Generování selhalo");
      setGenerating(false);
    } finally {
      abortRef.current = null;
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [
    data.preparationId,
    data.year,
    data.selectedItemIds,
    data.instructions,
    data.entryId,
    selectedSectionIds,
    selectedUvodSubs,
    selectedGeneratableCount,
    allIds.length,
  ]);

  const handleCancel = () => {
    abortRef.current?.abort();
  };

  const isDone = generatedText.length > 0;

  // Auto-start generation in preparation flow — sections were already selected
  // in the year-selection step, so skip the section selection UI.
  const autoStartedRef = useRef(false);
  useEffect(() => {
    if (
      !sectionsLoading &&
      data.preparationId &&
      data.selectedSectionIds &&
      data.selectedSectionIds.length > 0 &&
      !generating &&
      !resuming &&
      !isDone &&
      !autoStartedRef.current
    ) {
      autoStartedRef.current = true;
      handleGenerate();
    }
  }, [
    sectionsLoading,
    data.preparationId,
    data.selectedSectionIds,
    generating,
    resuming,
    isDone,
    handleGenerate,
  ]);

  // In preparation flow, sections were already selected in the year-selection step
  const isPreparationFlow = !!(
    data.preparationId && data.selectedSectionIds?.length
  );
  const showSectionSelection =
    !generating &&
    !resuming &&
    !isDone &&
    !sectionsLoading &&
    !isPreparationFlow;

  return (
    <div className="space-y-6">
      <div>
        <h2 className="text-lg font-semibold">Generování záznamu</h2>
        {!resuming && (
          <p className="text-muted-foreground text-sm">
            {data.preparationId
              ? `AI vygeneruje kronikářský záznam za rok ${data.year} na základě přípravy.`
              : `AI vygeneruje kronikářský záznam z ${data.selectedItemIds.length} vybraných položek za rok ${data.year}.`}
          </p>
        )}
      </div>

      {/* Loading sections */}
      {sectionsLoading && !resuming && (
        <div className="text-muted-foreground flex items-center gap-2 text-sm">
          <Loader2 className="h-4 w-4 animate-spin" />
          {isPreparationFlow ? "Zahajuji generování…" : "Načítám sekce…"}
        </div>
      )}

      {/* Preparation flow: fallback if auto-start didn't fire */}
      {isPreparationFlow &&
        !generating &&
        !resuming &&
        !isDone &&
        !sectionsLoading && (
          <div className="flex flex-col items-center gap-3 py-4">
            <p className="text-muted-foreground text-sm">
              Vybrané sekce: {data.selectedSectionIds!.length}
            </p>
            <Button onClick={handleGenerate} size="lg">
              <Sparkles className="mr-2 h-4 w-4" />
              Generovat
            </Button>
          </div>
        )}

      {/* Section selection — only before generating */}
      {showSectionSelection && (
        <div className="space-y-3">
          <div className="flex items-center justify-between">
            <h3 className="text-sm font-medium">Sekce ke generování</h3>
            <Button
              variant="ghost"
              size="sm"
              onClick={toggleAll}
              className="text-xs"
            >
              {selectedSectionIds.size === allIds.length
                ? "Odznačit vše"
                : "Vybrat vše"}
            </Button>
          </div>
          <div className="grid gap-2">
            {sections.map((section) => (
              <div key={section.id}>
                <label className="hover:bg-muted/50 flex items-start gap-3 rounded-md border p-3 transition-colors">
                  <Checkbox
                    checked={selectedSectionIds.has(section.id)}
                    onCheckedChange={() => toggleSection(section.id)}
                    className="mt-0.5"
                  />
                  <div className="min-w-0">
                    <span className="text-sm font-medium">{section.name}</span>
                    <p className="text-muted-foreground text-xs">
                      {section.description}
                    </p>
                  </div>
                </label>
                {/* Úvod sub-section checkboxes */}
                {section.id === "uvod" &&
                  selectedSectionIds.has("uvod") &&
                  data.availableUvodSubsections.length > 0 && (
                    <div className="mt-1 ml-10 grid gap-1">
                      {data.availableUvodSubsections.map((sub) => (
                        <label
                          key={sub}
                          className="hover:bg-muted/50 flex items-center gap-2 rounded px-2 py-1 transition-colors"
                        >
                          <Checkbox
                            checked={selectedUvodSubs.has(sub)}
                            onCheckedChange={() => toggleUvodSub(sub)}
                          />
                          <span className="text-sm">
                            {UVOD_SUBSECTION_LABELS[sub]}
                          </span>
                        </label>
                      ))}
                    </div>
                  )}
                {/* Children subsections (skip for Úvod — has its own subsection system) */}
                {section.id !== "uvod" &&
                  section.children &&
                  section.children.length > 0 &&
                  selectedSectionIds.has(section.id) && (
                    <div className="mt-1 ml-10 grid gap-1">
                      {section.children.map((child) => (
                        <label
                          key={child.id}
                          className="hover:bg-muted/50 flex items-center gap-2 rounded px-2 py-1 transition-colors"
                        >
                          <Checkbox
                            checked={selectedSectionIds.has(child.id)}
                            onCheckedChange={() => toggleSection(child.id)}
                          />
                          <div className="min-w-0">
                            <span className="text-sm">{child.name}</span>
                            {child.description && (
                              <p className="text-muted-foreground text-xs">
                                {child.description}
                              </p>
                            )}
                          </div>
                        </label>
                      ))}
                    </div>
                  )}
              </div>
            ))}
          </div>
        </div>
      )}

      {/* Progress bar during generation */}
      {generating && (
        <div className="rounded-lg border p-6">
          <ProgressBar
            value={animatedProgress}
            label={currentSection ? currentSection : "Připravuji generování…"}
            sublabel={
              totalSteps > 0
                ? `Krok ${Math.min(completedSteps + 1, totalSteps)} z ${totalSteps}`
                : undefined
            }
            active
          />
          <div className="mt-4 flex justify-center">
            <Button variant="outline" size="sm" onClick={handleCancel}>
              <X className="mr-1 h-3.5 w-3.5" />
              Zrušit generování
            </Button>
          </div>
        </div>
      )}

      {/* Curator warnings */}
      {warnings.length > 0 && !generating && (
        <div className="space-y-2">
          {warnings.map((w, i) => (
            <div
              key={i}
              className="rounded-md border border-yellow-200 bg-yellow-50 p-3 text-sm text-yellow-800 dark:border-yellow-900 dark:bg-yellow-950 dark:text-yellow-200"
            >
              <span className="font-medium">{w.section}:</span> {w.warning}
            </div>
          ))}
        </div>
      )}

      {/* Waiting for generation after page refresh */}
      {resuming && (
        <div className="flex flex-col items-center justify-center rounded-lg border border-dashed p-12">
          <div className="flex flex-col items-center gap-3">
            <Loader2 className="h-8 w-8 animate-spin" />
            <p className="text-muted-foreground text-sm">
              Generování probíhá na pozadí…
            </p>
            <p className="text-muted-foreground text-xs">
              Stránka se automaticky aktualizuje po dokončení.
            </p>
          </div>
        </div>
      )}

      {/* Generated markdown after completion */}
      {isDone && !generating && (
        <div className="max-h-[500px] overflow-y-auto rounded-lg border p-4">
          <div className="prose prose-sm max-w-none">
            <Markdown remarkPlugins={[remarkGfm]}>{generatedText}</Markdown>
          </div>
        </div>
      )}

      {/* Generate button */}
      {showSectionSelection && (
        <div className="flex justify-center">
          <Button
            onClick={handleGenerate}
            size="lg"
            disabled={selectedGeneratableCount === 0}
          >
            <Sparkles className="mr-2 h-4 w-4" />
            Generovat{" "}
            {selectedSectionIds.size === allIds.length
              ? "celý záznam"
              : `${selectedGeneratableCount} ${selectedGeneratableCount === 1 ? "sekci" : selectedGeneratableCount < 5 ? "sekce" : "sekcí"}`}
          </Button>
        </div>
      )}

      <div className="flex justify-between">
        <Button
          variant="outline"
          onClick={onBack}
          disabled={generating || resuming}
        >
          Zpět
        </Button>
      </div>
    </div>
  );
}
