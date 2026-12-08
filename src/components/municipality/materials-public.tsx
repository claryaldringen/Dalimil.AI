"use client";

import { useEffect, useState } from "react";
import { Loader2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { czechPlural } from "@/lib/activity";
import { czechDate } from "./materials-shared";

interface SourceStatus {
  source: string;
  label: string;
  items: number;
  fetchedAt: string | null;
  needs?: string;
}

interface FetchResult {
  ok: boolean;
  created?: number;
  error?: string;
}

const itemCount = (n: number) =>
  czechPlural(n, "položka", "položky", "položek");

/** What one download brought, in a few words. */
function resultNote(result: FetchResult): string {
  if (!result.ok) return result.error ?? "Stažení se nepovedlo.";
  return result.created
    ? `Přibylo ${itemCount(result.created)}.`
    : "Nic nového.";
}

async function fetchStatus(url: string): Promise<SourceStatus[]> {
  const res = await fetch(url);
  if (!res.ok) throw new Error(String(res.status));
  return ((await res.json()) as { sources: SourceStatus[] }).sources;
}

/**
 * Public data of one year per source, each downloadable again. Keyed by the
 * year where it is used, so notes of another year do not stay.
 */
export function MaterialsPublic({
  municipalityId,
  year,
}: {
  municipalityId: string;
  year: number;
}) {
  const [sources, setSources] = useState<SourceStatus[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [notes, setNotes] = useState<Record<string, string>>({});

  const url = `/api/municipalities/${municipalityId}/public-data?year=${year}`;

  useEffect(() => {
    let current = true;
    fetchStatus(url)
      .then((loaded) => {
        if (!current) return;
        setSources(loaded);
        setError(null);
      })
      .catch(
        () => current && setError("Stav veřejných dat se nepodařilo načíst."),
      );
    return () => {
      current = false;
    };
  }, [url]);

  async function refetch(source: string) {
    setBusy(source);
    let note: string;
    try {
      const res = await fetch(
        `/api/municipalities/${municipalityId}/public-data`,
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ source, year }),
        },
      );
      const body = (await res.json()) as {
        result?: FetchResult;
        error?: string;
      };
      note = body.result
        ? resultNote(body.result)
        : (body.error ?? "Stažení se nepovedlo.");
    } catch {
      note = "Stažení se nepovedlo. Zkuste to znovu.";
    }
    setNotes((n) => ({ ...n, [source]: note }));
    setBusy(null);
    try {
      setSources(await fetchStatus(url));
    } catch {
      // The counts stay as they were.
    }
  }

  if (error) return <p className="text-destructive text-sm">{error}</p>;
  if (sources === null) {
    return <p className="text-muted-foreground text-sm">Načítám…</p>;
  }

  return (
    <div className="space-y-2">
      <p className="text-muted-foreground text-xs">
        Data za rok {year}. Dalimil je stahuje sám, když s kronikou začíná.
      </p>
      <ul aria-label="Veřejná data" className="divide-y">
        {sources.map((s) => (
          <li
            key={s.source}
            className="flex flex-wrap items-center justify-between gap-x-4 gap-y-1 py-2 text-sm"
          >
            <div className="min-w-0">
              <p>{s.label}</p>
              <p className="text-muted-foreground text-xs">
                {s.needs ??
                  (s.items > 0
                    ? `${itemCount(s.items)}, staženo ${czechDate(s.fetchedAt)}`
                    : "Zatím nic")}
                {notes[s.source] && (
                  <span role="status" className="text-foreground ml-2">
                    {notes[s.source]}
                  </span>
                )}
              </p>
            </div>
            {!s.needs && (
              <Button
                variant="outline"
                size="sm"
                disabled={busy !== null}
                aria-label={`${s.items > 0 ? "Stáhnout znovu" : "Stáhnout"}: ${s.label}`}
                onClick={() => refetch(s.source)}
              >
                {busy === s.source && <Loader2 className="animate-spin" />}
                {s.items > 0 ? "Stáhnout znovu" : "Stáhnout"}
              </Button>
            )}
          </li>
        ))}
      </ul>
    </div>
  );
}
