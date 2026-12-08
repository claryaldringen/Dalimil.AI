"use client";

import { useCallback, useEffect, useState } from "react";
import { Loader2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { czechPlural } from "@/lib/activity";
import {
  ShownOf,
  czechDate,
  useMaterials,
  type MaterialFilters,
} from "./materials-shared";

interface CrawlStatus {
  websiteUrl: string | null;
  job: {
    status: "pending" | "running" | "completed" | "failed";
    pagesCrawled: number;
    startedAt: string | null;
    completedAt: string | null;
    errorMessage: string | null;
  } | null;
}

/** How often the tab looks at a reading in progress. */
const POLL_MS = 5_000;

const pages = (n: number) => czechPlural(n, "stránka", "stránky", "stránek");

function statusText({ websiteUrl, job }: CrawlStatus): string {
  if (!websiteUrl) {
    return "Obec nemá uložený web. Doplňte ho v údajích o obci níže.";
  }
  if (!job) return "Web se zatím nečetl.";
  if (job.status === "pending" || job.status === "running") {
    return `Web se právě čte – zatím ${pages(job.pagesCrawled)}.`;
  }
  if (job.status === "failed") {
    return `Čtení webu se nepovedlo${job.errorMessage ? `: ${job.errorMessage}` : "."}`;
  }
  return `Přečteno ${pages(job.pagesCrawled)}, naposledy ${czechDate(job.completedAt ?? job.startedAt)}.`;
}

async function fetchCrawlStatus(url: string): Promise<CrawlStatus> {
  const res = await fetch(url);
  if (!res.ok) throw new Error(String(res.status));
  return (await res.json()) as CrawlStatus;
}

/** The reading of the municipality's website and what it brought. */
export function MaterialsWebsite({
  municipalityId,
  filters,
}: {
  municipalityId: string;
  filters: MaterialFilters;
}) {
  const [status, setStatus] = useState<CrawlStatus | null>(null);
  const [error, setError] = useState<string | null>(null);
  const items = useMaterials(municipalityId, ["crawl"], filters);
  const reading =
    status?.job?.status === "pending" || status?.job?.status === "running";

  const statusUrl = `/api/municipalities/${municipalityId}/crawl`;
  const load = useCallback(async () => {
    try {
      setStatus(await fetchCrawlStatus(statusUrl));
    } catch {
      // The next look tries again.
    }
  }, [statusUrl]);

  useEffect(() => {
    let current = true;
    fetchCrawlStatus(statusUrl)
      .then((loaded) => current && setStatus(loaded))
      .catch(() => {});
    return () => {
      current = false;
    };
  }, [statusUrl]);

  const { reload } = items;
  useEffect(() => {
    if (!reading) return;
    const timer = setInterval(() => {
      void load();
      void reload();
    }, POLL_MS);
    return () => clearInterval(timer);
  }, [reading, load, reload]);

  return (
    <div className="space-y-3">
      {status && (
        <div className="flex flex-wrap items-center justify-between gap-2 text-sm">
          <p role="status" className="flex items-center gap-1.5">
            {reading && (
              <Loader2 className="size-3.5 animate-spin" aria-hidden />
            )}
            {statusText(status)}
          </p>
          {status.websiteUrl && (
            <Button
              variant="outline"
              size="sm"
              disabled={reading}
              onClick={async () => {
                setError(null);
                try {
                  const res = await fetch(
                    `/api/municipalities/${municipalityId}/crawl`,
                    { method: "POST" },
                  );
                  if (!res.ok) throw new Error(String(res.status));
                  await load();
                } catch {
                  setError("Čtení webu se nepodařilo spustit.");
                }
              }}
            >
              Načíst znovu
            </Button>
          )}
        </div>
      )}
      {error && (
        <p role="alert" className="text-destructive text-xs">
          {error}
        </p>
      )}
      {items.items === null ? (
        <p className="text-muted-foreground text-sm">Načítám…</p>
      ) : items.items.length === 0 ? (
        <p className="text-muted-foreground text-sm">
          {filters.q || filters.year
            ? "Nic neodpovídá hledání."
            : "Z webu zatím nejsou žádné podklady."}
        </p>
      ) : (
        <ul aria-label="Podklady z webu obce" className="divide-y">
          {items.items.map((item) => (
            <li key={item.id} className="py-2 text-sm">
              <p>
                {item.sourceUrl ? (
                  <a
                    href={item.sourceUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="font-medium underline-offset-2 hover:underline"
                  >
                    {item.title}
                  </a>
                ) : (
                  <span className="font-medium">{item.title}</span>
                )}
                {item.date && (
                  <span className="text-muted-foreground ml-2 text-xs">
                    {czechDate(item.date)}
                  </span>
                )}
              </p>
              {item.content && (
                <p className="text-muted-foreground line-clamp-2">
                  {item.content}
                </p>
              )}
            </li>
          ))}
        </ul>
      )}
      {items.items && (
        <ShownOf shown={items.items.length} total={items.total} />
      )}
    </div>
  );
}
