"use client";

import { useCallback, useEffect, useState } from "react";
import { Loader2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { czechPlural } from "@/lib/activity";
import { czechDate } from "./materials-shared";

interface PublicSource {
  source: string;
  label: string;
  applies: boolean;
  reason?: string;
}

interface CrawlStatus {
  websiteUrl: string | null;
  documents: number;
  job: {
    status: "pending" | "running" | "completed" | "failed";
    pagesCrawled: number;
    startedAt: string | null;
    completedAt: string | null;
    errorMessage: string | null;
  } | null;
}

/** How often the status looks at a reading in progress. */
const POLL_MS = 5_000;

const pages = (n: number) => czechPlural(n, "stránka", "stránky", "stránek");
const documents = (n: number) =>
  czechPlural(n, "dokument", "dokumenty", "dokumentů");

function websiteText({ websiteUrl, documents: read, job }: CrawlStatus) {
  if (!websiteUrl) {
    return "Obec nemá uložený web. Doplňte ho níže.";
  }
  if (!job) return "Web se zatím nečetl.";
  if (job.status === "pending" || job.status === "running") {
    return `Web se právě čte – zatím ${pages(job.pagesCrawled)}.`;
  }
  if (job.status === "failed") {
    return `Čtení webu se nepovedlo${job.errorMessage ? `: ${job.errorMessage}` : "."}`;
  }
  return `Přečteno: ${pages(job.pagesCrawled)} a ${documents(read ?? 0)}, naposledy ${czechDate(job.completedAt ?? job.startedAt)}.`;
}

async function fetchCrawlStatus(url: string): Promise<CrawlStatus> {
  const res = await fetch(url);
  if (!res.ok) throw new Error(String(res.status));
  return (await res.json()) as CrawlStatus;
}

/** Which public sources Dalimil reads for the year, and why not one of them. */
export function PublicSources({
  municipalityId,
  year,
}: {
  municipalityId: string;
  year: number;
}) {
  const [sources, setSources] = useState<PublicSource[] | null>(null);
  const [error, setError] = useState(false);

  useEffect(() => {
    let current = true;
    fetch(`/api/municipalities/${municipalityId}/public-data?year=${year}`)
      .then(async (res) => {
        const body = (await res.json()) as { sources?: PublicSource[] };
        if (!res.ok || !Array.isArray(body.sources)) throw new Error();
        if (current) setSources(body.sources);
      })
      .catch(() => current && setError(true));
    return () => {
      current = false;
    };
  }, [municipalityId, year]);

  return (
    <div className="space-y-2">
      <p className="text-sm font-medium">Veřejná data pro psaní</p>
      <p className="text-muted-foreground text-xs">
        Za rok {year}. Dalimil je načte, když kroniku píše; neukládají se.
      </p>
      {error ? (
        <p className="text-destructive text-sm">
          Přehled veřejných dat se nepodařilo načíst.
        </p>
      ) : sources === null ? (
        <p className="text-muted-foreground text-sm">Načítám…</p>
      ) : (
        <ul aria-label="Veřejná data pro psaní" className="space-y-1 text-sm">
          {sources.map((s) => (
            <li
              key={s.source}
              className={s.applies ? undefined : "text-muted-foreground"}
            >
              {s.applies ? s.label : `${s.label} – ${s.reason}`}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

/** What the reading of the municipality's website brought, and a new reading. */
export function WebsiteStatus({ municipalityId }: { municipalityId: string }) {
  const [status, setStatus] = useState<CrawlStatus | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loadFailed, setLoadFailed] = useState(false);
  const reading =
    status?.job?.status === "pending" || status?.job?.status === "running";

  const url = `/api/municipalities/${municipalityId}/crawl`;
  const load = useCallback(async () => {
    try {
      setStatus(await fetchCrawlStatus(url));
      setLoadFailed(false);
    } catch {
      setLoadFailed(true);
    }
  }, [url]);

  useEffect(() => {
    let current = true;
    fetchCrawlStatus(url)
      .then((loaded) => current && setStatus(loaded))
      .catch(() => current && setLoadFailed(true));
    return () => {
      current = false;
    };
  }, [url]);

  useEffect(() => {
    if (!reading) return;
    const timer = setInterval(() => void load(), POLL_MS);
    return () => clearInterval(timer);
  }, [reading, load]);

  return (
    <div className="space-y-2">
      <p className="text-sm font-medium">Web obce</p>
      {loadFailed && !status && (
        <p className="text-destructive text-sm">
          Stav webu se nepodařilo načíst.
        </p>
      )}
      {status && (
        <div className="flex flex-wrap items-center justify-between gap-2 text-sm">
          <p role="status" className="flex items-center gap-1.5">
            {reading && (
              <Loader2 className="size-3.5 animate-spin" aria-hidden />
            )}
            {websiteText(status)}
          </p>
          {status.websiteUrl && (
            <Button
              variant="outline"
              size="sm"
              disabled={reading}
              onClick={async () => {
                setError(null);
                try {
                  const res = await fetch(url, { method: "POST" });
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
    </div>
  );
}
