"use client";

import { useEffect, useRef, useState } from "react";
import { toast } from "sonner";
import Markdown from "react-markdown";
import remarkGfm from "remark-gfm";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { ProgressBar } from "@/components/ui/progress-bar";
import { useAnimatedProgress } from "@/hooks/use-animated-progress";
import { Loader2, Sparkles } from "lucide-react";
import { DEFAULT_CHRONICLE_SECTIONS } from "@/infrastructure/ai/prompts/chronicle-draft";
import type { ChronicleWizardData, UvodSubsection } from "../chronicle-wizard";

const UVOD_SUBSECTION_LABELS: Record<UvodSubsection, string> = {
  world: "Světové události",
  national: "Republikové události",
  regional: "Krajské události",
  elections: "Volby",
};

export const GENERATION_SESSION_KEY = "dalimil-generating-entry";
const GENERATION_TIMEOUT_MS = 5 * 60 * 1000; // 5 minutes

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
  const [selectedSectionIds, setSelectedSectionIds] = useState<Set<string>>(
    () => new Set(DEFAULT_CHRONICLE_SECTIONS.map((s) => s.id)),
  );
  const [selectedUvodSubs, setSelectedUvodSubs] = useState<Set<UvodSubsection>>(
    () => new Set(data.availableUvodSubsections),
  );
  const entryIdRef = useRef<string | null>(null);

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

  const toggleSection = (id: string) => {
    setSelectedSectionIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) {
        next.delete(id);
      } else {
        next.add(id);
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

  const toggleAll = () => {
    if (selectedSectionIds.size === DEFAULT_CHRONICLE_SECTIONS.length) {
      setSelectedSectionIds(new Set());
    } else {
      setSelectedSectionIds(
        new Set(DEFAULT_CHRONICLE_SECTIONS.map((s) => s.id)),
      );
    }
  };

  const handleGenerate = async () => {
    if (selectedSectionIds.size === 0) {
      toast.error("Vyberte alespoň jednu sekci");
      return;
    }

    setGenerating(true);
    setGeneratedText("");
    setTotalSteps(0);
    setCompletedSteps(0);
    setCurrentSection(null);

    try {
      const sectionIds =
        selectedSectionIds.size === DEFAULT_CHRONICLE_SECTIONS.length
          ? undefined
          : Array.from(selectedSectionIds);

      const uvodSubsections =
        selectedSectionIds.has("uvod") && selectedUvodSubs.size > 0
          ? Array.from(selectedUvodSubs)
          : undefined;

      const requestBody = {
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
            };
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
              sessionStorage.removeItem(GENERATION_SESSION_KEY);
              setGenerating(false);
              setGeneratedText(fullText);
              onGenerated(fullText, entryIdRef.current);
            }
          } catch {
            // Skip malformed events
          }
        }
      }
    } catch (err) {
      sessionStorage.removeItem(GENERATION_SESSION_KEY);
      toast.error(err instanceof Error ? err.message : "Generování selhalo");
      setGenerating(false);
    }
  };

  const isDone = generatedText.length > 0;
  const showSectionSelection = !generating && !resuming && !isDone;

  return (
    <div className="space-y-6">
      <div>
        <h2 className="text-lg font-semibold">Generování záznamu</h2>
        {!resuming && (
          <p className="text-muted-foreground text-sm">
            AI vygeneruje kronikářský záznam z {data.selectedItemIds.length}{" "}
            vybraných položek za rok {data.year}.
          </p>
        )}
      </div>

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
              {selectedSectionIds.size === DEFAULT_CHRONICLE_SECTIONS.length
                ? "Odznačit vše"
                : "Vybrat vše"}
            </Button>
          </div>
          <div className="grid gap-2">
            {DEFAULT_CHRONICLE_SECTIONS.map((section) => (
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
            label={
              currentSection
                ? `Generuji sekci: ${currentSection}`
                : "Připravuji generování…"
            }
            sublabel={
              totalSteps > 0
                ? `Krok ${Math.min(completedSteps + 1, totalSteps)} z ${totalSteps}`
                : undefined
            }
            active
          />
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
            disabled={selectedSectionIds.size === 0}
          >
            <Sparkles className="mr-2 h-4 w-4" />
            Generovat{" "}
            {selectedSectionIds.size === DEFAULT_CHRONICLE_SECTIONS.length
              ? "celý záznam"
              : `${selectedSectionIds.size} ${selectedSectionIds.size === 1 ? "sekci" : selectedSectionIds.size < 5 ? "sekce" : "sekcí"}`}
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
