"use client";

import { useState, useEffect } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { ArrowLeft, ArrowRight, Loader2 } from "lucide-react";
import type { ScrapedMunicipalityData } from "@/domain/services/website-discovery-service";

interface ScrapingStepProps {
  websiteUrl: string | null;
  onComplete: (data: ScrapedMunicipalityData | null) => void;
  onBack: () => void;
}

export function ScrapingStep({
  websiteUrl,
  onComplete,
  onBack,
}: ScrapingStepProps) {
  const [isLoading, setIsLoading] = useState(false);
  const [data, setData] = useState<ScrapedMunicipalityData | null>(null);
  useEffect(() => {
    if (!websiteUrl) {
      // No website, skip scraping
      onComplete(null);
      return;
    }

    let cancelled = false;
    setIsLoading(true);

    fetch("/api/onboarding/scrape-website", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ websiteUrl }),
    })
      .then((res) => res.json())
      .then((result) => {
        if (cancelled) return;
        setData(result.data ?? null);
      })
      .catch(() => {
        if (!cancelled) toast.error("Nepodařilo se stáhnout data z webu");
      })
      .finally(() => {
        if (!cancelled) setIsLoading(false);
      });

    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [websiteUrl]);

  if (isLoading) {
    return (
      <div className="space-y-6">
        <div className="space-y-2">
          <h2 className="text-xl font-semibold">Stahování dat</h2>
          <p className="text-muted-foreground flex items-center gap-2 text-sm">
            <Loader2 className="h-4 w-4 animate-spin" />
            Stahujeme informace z webu vaší obce...
          </p>
        </div>
        <div className="space-y-3">
          <Skeleton className="h-6 w-1/3" />
          <Skeleton className="h-4 w-full" />
          <Skeleton className="h-4 w-2/3" />
          <Skeleton className="mt-4 h-6 w-1/4" />
          <Skeleton className="h-4 w-full" />
          <Skeleton className="h-4 w-full" />
        </div>
      </div>
    );
  }

  return (
    <div className="space-y-6">
      <div className="space-y-2">
        <h2 className="text-xl font-semibold">Stažená data</h2>
        <p className="text-muted-foreground text-sm">
          {data
            ? "Zde jsou informace, které jsme nalezli na webu vaší obce."
            : "Nepodařilo se najít žádné informace."}
        </p>
      </div>

      {data && (
        <div className="space-y-4 rounded-lg border p-4">
          {data.description && (
            <div>
              <p className="text-sm font-medium">Popis</p>
              <p className="text-muted-foreground text-sm">
                {data.description}
              </p>
            </div>
          )}
          {data.contactEmail && (
            <div>
              <p className="text-sm font-medium">Email</p>
              <p className="text-muted-foreground text-sm">
                {data.contactEmail}
              </p>
            </div>
          )}
          {data.contactPhone && (
            <div>
              <p className="text-sm font-medium">Telefon</p>
              <p className="text-muted-foreground text-sm">
                {data.contactPhone}
              </p>
            </div>
          )}
          {data.news.length > 0 && (
            <div>
              <p className="text-sm font-medium">
                Nalezené aktuality ({data.news.length})
              </p>
              <ul className="mt-1 space-y-1">
                {data.news.slice(0, 5).map((item, i) => (
                  <li key={i} className="text-muted-foreground text-sm">
                    {item.title}
                  </li>
                ))}
                {data.news.length > 5 && (
                  <li className="text-muted-foreground text-sm">
                    ...a dalších {data.news.length - 5}
                  </li>
                )}
              </ul>
            </div>
          )}
        </div>
      )}

      <div className="flex justify-between">
        <Button variant="ghost" onClick={onBack}>
          <ArrowLeft className="mr-2 h-4 w-4" />
          Zpět
        </Button>
        <Button onClick={() => onComplete(data)}>
          Pokračovat
          <ArrowRight className="ml-2 h-4 w-4" />
        </Button>
      </div>
    </div>
  );
}
