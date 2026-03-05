"use client";

import { useRef, useState } from "react";
import { toast } from "sonner";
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
  const [streamedText, setStreamedText] = useState("");
  const entryIdRef = useRef<string | null>(null);

  const handleGenerate = async () => {
    setGenerating(true);
    setStreamedText("");

    try {
      const res = await fetch("/api/chronicle/generate", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          year: data.year,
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

      const reader = res.body?.getReader();
      if (!reader) throw new Error("Stream not available");

      const decoder = new TextDecoder();
      let fullText = "";
      let buffer = "";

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
              text?: string;
              done?: boolean;
            };
            if (event.entryId) {
              entryIdRef.current = event.entryId;
            }
            if (event.text) {
              fullText += event.text;
              setStreamedText(fullText);
            }
            if (event.done && entryIdRef.current) {
              onGenerated(fullText, entryIdRef.current);
            }
          } catch {
            // Skip malformed events
          }
        }
      }
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Generování selhalo");
      setGenerating(false);
    }
  };

  return (
    <div className="space-y-6">
      <div>
        <h2 className="text-lg font-semibold">Generování záznamu</h2>
        <p className="text-muted-foreground text-sm">
          AI vygeneruje kronikářský záznam z {data.selectedItemIds.length}{" "}
          vybraných položek za rok {data.year}.
        </p>
      </div>

      {streamedText ? (
        <div className="max-h-[500px] overflow-y-auto rounded-lg border p-4">
          <div className="prose prose-sm max-w-none whitespace-pre-wrap">
            {streamedText}
            {generating && (
              <span className="text-muted-foreground animate-pulse">|</span>
            )}
          </div>
        </div>
      ) : (
        <div className="flex flex-col items-center justify-center rounded-lg border border-dashed p-12">
          {generating ? (
            <div className="flex flex-col items-center gap-3">
              <Loader2 className="h-8 w-8 animate-spin" />
              <p className="text-muted-foreground text-sm">
                Generuji kronikářský záznam...
              </p>
              <p className="text-muted-foreground text-xs">
                Text se začne zobrazovat za okamžik.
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
        </div>
      )}

      <div className="flex justify-between">
        <Button variant="outline" onClick={onBack} disabled={generating}>
          Zpět
        </Button>
      </div>
    </div>
  );
}
