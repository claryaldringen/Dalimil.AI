"use client";

import { useCallback, useEffect, useState } from "react";
import { Button } from "@/components/ui/button";

/** A material as the page gets it (dates as ISO strings). */
export interface MaterialItem {
  id: string;
  title: string;
  content: string | null;
  date: string | null;
  sourceType: string;
  sourceUrl: string | null;
  tags?: string[];
  metadata?: Record<string, unknown> | null;
}

export interface MaterialFilters {
  year: number | null;
  q: string;
}

/** A date as Czech people write it ("3. 2. 2025"). */
export function czechDate(iso: string | null | undefined): string {
  return iso ? new Date(iso).toLocaleDateString("cs-CZ") : "";
}

async function fetchMaterials(
  url: string,
): Promise<{ items: MaterialItem[]; total: number }> {
  const res = await fetch(url);
  if (!res.ok) throw new Error(String(res.status));
  const body = (await res.json()) as { items?: MaterialItem[]; total?: number };
  const items = body.items ?? [];
  return { items, total: body.total ?? items.length };
}

/** The municipality's materials of some source types, filtered. */
export function useMaterials(
  municipalityId: string,
  sourceTypes: string[],
  { year, q }: MaterialFilters,
) {
  const [items, setItems] = useState<MaterialItem[] | null>(null);
  const [total, setTotal] = useState(0);
  const [error, setError] = useState<string | null>(null);

  const params = new URLSearchParams({ sourceTypes: sourceTypes.join(",") });
  if (year) params.set("year", String(year));
  if (q) params.set("q", q);
  const url = `/api/municipalities/${municipalityId}/knowledge-items?${params}`;

  useEffect(() => {
    let current = true;
    fetchMaterials(url)
      .then((loaded) => {
        if (!current) return;
        setItems(loaded.items);
        setTotal(loaded.total);
        setError(null);
      })
      .catch(() => current && setError("Podklady se nepodařilo načíst."));
    return () => {
      current = false;
    };
  }, [url]);

  /** Loads the list again (e.g. while the website is being read). */
  const reload = useCallback(async () => {
    try {
      const loaded = await fetchMaterials(url);
      setItems(loaded.items);
      setTotal(loaded.total);
    } catch {
      // The list stays as it was; the next reload tries again.
    }
  }, [url]);

  return { items, setItems, total, error, reload };
}

/** "Zobrazeno 200 z 1 234" when the list was cut. */
export function ShownOf({ shown, total }: { shown: number; total: number }) {
  if (total <= shown) return null;
  return (
    <p className="text-muted-foreground text-xs">
      Zobrazeno {shown} z {total.toLocaleString("cs-CZ")} – upřesněte hledání
      nebo rok.
    </p>
  );
}

/** "Smazat" that asks in place: "Opravdu smazat?" with Smazat / Nechat. */
export function DeleteInPlace({
  name,
  detail,
  onDelete,
}: {
  /** What is deleted, for the button's accessible name. */
  name: string;
  /** What goes with it, said in the question. */
  detail?: string;
  /** Resolves to an error message, or null when deleted. */
  onDelete: () => Promise<string | null>;
}) {
  const [asking, setAsking] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  if (!asking) {
    return (
      <Button
        variant="ghost"
        size="sm"
        aria-label={`Smazat: ${name}`}
        onClick={() => setAsking(true)}
      >
        Smazat
      </Button>
    );
  }
  return (
    <div className="flex flex-wrap items-center gap-2 text-sm">
      <span className="font-medium">Opravdu smazat?</span>
      {detail && <span className="text-muted-foreground">{detail}</span>}
      <Button
        variant="destructive"
        size="sm"
        disabled={busy}
        onClick={async () => {
          setBusy(true);
          const failed = await onDelete();
          setBusy(false);
          if (failed) setError(failed);
          else setAsking(false);
        }}
      >
        Smazat
      </Button>
      <Button
        variant="ghost"
        size="sm"
        disabled={busy}
        onClick={() => {
          setAsking(false);
          setError(null);
        }}
      >
        Nechat
      </Button>
      {error && (
        <p role="alert" className="text-destructive w-full text-xs">
          {error}
        </p>
      )}
    </div>
  );
}

/** Sends a request and answers an error message, or null when it went. */
export async function send(
  url: string,
  init: RequestInit,
  fallback: string,
): Promise<string | null> {
  try {
    const res = await fetch(url, init);
    if (res.ok) return null;
    const body = (await res.json().catch(() => ({}))) as { error?: string };
    return body.error ?? fallback;
  } catch {
    return fallback;
  }
}
