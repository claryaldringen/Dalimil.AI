"use client";

import { useState } from "react";
import { Button } from "@/components/ui/button";
import { Loader2, Sparkles } from "lucide-react";
import type { ChronicleWizardData } from "../chronicle-wizard";

interface GenerateStepProps {
  data: ChronicleWizardData;
  onGenerated: (content: string, entryId: string) => void;
  onBack: () => void;
}

export function GenerateStep({ data, onGenerated, onBack }: GenerateStepProps) {
  const [generating, setGenerating] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const handleGenerate = async () => {
    setGenerating(true);
    setError(null);

    try {
      const res = await fetch("/api/chronicle/generate", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          year: data.year,
          period: data.period,
          knowledgeItemIds: data.selectedItemIds,
          instructions: data.instructions || undefined,
          chronicleEntryId: data.entryId || undefined,
        }),
      });

      if (!res.ok) {
        const err = await res.json().catch(() => null);
        throw new Error(
          (err as { error?: string } | null)?.error || "Generování selhalo",
        );
      }

      const result = await res.json();
      onGenerated(result.content, result.entryId);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Neznámá chyba");
    } finally {
      setGenerating(false);
    }
  };

  return (
    <div className="space-y-6">
      <div>
        <h2 className="text-lg font-semibold">Generování záznamu</h2>
        <p className="text-muted-foreground text-sm">
          AI vygeneruje kronikářský záznam z {data.selectedItemIds.length}{" "}
          vybraných položek za{" "}
          {data.period ? `${data.period} ${data.year}` : `rok ${data.year}`}.
        </p>
      </div>

      <div className="flex flex-col items-center justify-center rounded-lg border border-dashed p-12">
        {generating ? (
          <div className="flex flex-col items-center gap-3">
            <Loader2 className="h-8 w-8 animate-spin" />
            <p className="text-muted-foreground text-sm">
              Generuji kronikářský záznam...
            </p>
            <p className="text-muted-foreground text-xs">
              Toto může trvat několik sekund.
            </p>
          </div>
        ) : (
          <div className="flex flex-col items-center gap-3">
            <Sparkles className="text-muted-foreground h-8 w-8" />
            <p className="text-muted-foreground text-sm">
              Připraveno ke generování
            </p>
            <Button onClick={handleGenerate} size="lg">
              <Sparkles className="mr-2 h-4 w-4" />
              Generovat záznam
            </Button>
          </div>
        )}

        {error && <p className="text-destructive mt-4 text-sm">{error}</p>}
      </div>

      <div className="flex justify-between">
        <Button variant="outline" onClick={onBack} disabled={generating}>
          Zpět
        </Button>
      </div>
    </div>
  );
}
