"use client";

import { useState } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Badge } from "@/components/ui/badge";
import { ArrowLeft, Loader2, CheckCircle2 } from "lucide-react";
import type { WizardData } from "../onboarding-wizard";

interface SummaryStepProps {
  data: WizardData;
  onComplete: () => void | Promise<void>;
  onBack: () => void;
}

export function SummaryStep({ data, onComplete, onBack }: SummaryStepProps) {
  const news = data.scrapedData?.news ?? [];
  const [selectedNews, setSelectedNews] = useState<Set<number>>(
    () => new Set(news.map((_, i) => i)),
  );
  const [isSubmitting, setIsSubmitting] = useState(false);

  function toggleNews(index: number) {
    setSelectedNews((prev) => {
      const next = new Set(prev);
      if (next.has(index)) {
        next.delete(index);
      } else {
        next.add(index);
      }
      return next;
    });
  }

  async function handleSubmit() {
    if (!data.municipality) return;

    setIsSubmitting(true);

    try {
      const res = await fetch("/api/onboarding/complete", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          municipality: data.municipality,
          websiteUrl: data.websiteUrl,
          scrapedDescription: data.scrapedData?.description ?? null,
          contactEmail: data.scrapedData?.contactEmail ?? null,
          contactPhone: data.scrapedData?.contactPhone ?? null,
          selectedNews: news
            .filter((_, i) => selectedNews.has(i))
            .map((item) => ({
              title: item.title,
              description: item.description,
              date: item.date,
            })),
        }),
      });

      if (!res.ok) {
        const body = await res.json();
        toast.error(body.error ?? "Chyba při dokončení nastavení");
        return;
      }

      await onComplete();
    } catch {
      toast.error("Chyba při dokončení nastavení");
    } finally {
      setIsSubmitting(false);
    }
  }

  return (
    <div className="space-y-6">
      <div className="space-y-2">
        <h2 className="text-xl font-semibold">Shrnutí</h2>
        <p className="text-muted-foreground text-sm">
          Zkontrolujte údaje a vyberte aktuality k importu.
        </p>
      </div>

      {/* Municipality info */}
      {data.municipality && (
        <div className="space-y-2 rounded-lg border p-4">
          <div className="flex items-center justify-between">
            <p className="font-medium">{data.municipality.name}</p>
            <Badge variant="secondary">IČO {data.municipality.ico}</Badge>
          </div>
          {data.municipality.district && (
            <p className="text-muted-foreground text-sm">
              {data.municipality.district}
              {data.municipality.region ? `, ${data.municipality.region}` : ""}
            </p>
          )}
          {data.websiteUrl && (
            <p className="text-muted-foreground text-sm">{data.websiteUrl}</p>
          )}
          {data.scrapedData?.description && (
            <p className="text-muted-foreground text-sm">
              {data.scrapedData.description}
            </p>
          )}
        </div>
      )}

      {/* News selection */}
      {news.length > 0 && (
        <div className="space-y-3">
          <div className="flex items-center justify-between">
            <p className="text-sm font-medium">
              Aktuality k importu ({selectedNews.size}/{news.length})
            </p>
            <Button
              variant="ghost"
              size="sm"
              onClick={() => {
                if (selectedNews.size === news.length) {
                  setSelectedNews(new Set());
                } else {
                  setSelectedNews(new Set(news.map((_, i) => i)));
                }
              }}
            >
              {selectedNews.size === news.length
                ? "Odznačit vše"
                : "Vybrat vše"}
            </Button>
          </div>
          <div className="max-h-64 space-y-2 overflow-y-auto rounded-lg border p-3">
            {news.map((item, index) => (
              <label
                key={index}
                className="hover:bg-accent flex cursor-pointer items-start gap-3 rounded p-2"
              >
                <Checkbox
                  checked={selectedNews.has(index)}
                  onCheckedChange={() => toggleNews(index)}
                  className="mt-0.5"
                />
                <div className="min-w-0 flex-1">
                  <p className="text-sm leading-tight font-medium">
                    {item.title}
                  </p>
                  {item.description && (
                    <p className="text-muted-foreground mt-0.5 truncate text-xs">
                      {item.description}
                    </p>
                  )}
                </div>
              </label>
            ))}
          </div>
        </div>
      )}

      <div className="flex justify-between">
        <Button variant="ghost" onClick={onBack} disabled={isSubmitting}>
          <ArrowLeft className="mr-2 h-4 w-4" />
          Zpět
        </Button>
        <Button onClick={handleSubmit} disabled={isSubmitting}>
          {isSubmitting ? (
            <>
              <Loader2 className="mr-2 h-4 w-4 animate-spin" />
              Dokončuji...
            </>
          ) : (
            <>
              <CheckCircle2 className="mr-2 h-4 w-4" />
              Dokončit nastavení
            </>
          )}
        </Button>
      </div>
    </div>
  );
}
