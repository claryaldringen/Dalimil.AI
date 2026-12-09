"use client";

import {
  createContext,
  useCallback,
  useContext,
  useMemo,
  useState,
} from "react";
import type { ChronicleListItem } from "@/application/use-cases/list-chronicles";
import type { MunicipalityListItem } from "@/application/use-cases/list-municipalities";
import type { NewChronicleDraftItem } from "@/application/use-cases/new-chronicle-draft";

interface ChronicleListContextValue {
  chronicles: ChronicleListItem[];
  municipalities: MunicipalityListItem[];
  /** The new chronicle being set up ("Nová kronika"), if any. */
  draft: NewChronicleDraftItem | null;
  /** Reloads the chronicles, the municipalities and the new chronicle. */
  refresh: () => Promise<void>;
  sidebarOpen: boolean;
  setSidebarOpen: (open: boolean) => void;
}

const ChronicleListContext = createContext<ChronicleListContextValue | null>(
  null,
);

/** The value under `key`; undefined when the request failed. */
async function load<T>(url: string, key: string): Promise<T | undefined> {
  try {
    const res = await fetch(url);
    if (!res.ok) return undefined;
    return ((await res.json()) as Record<string, T>)[key];
  } catch {
    // Keep the current list; the next refresh will try again.
    return undefined;
  }
}

export function ChronicleListProvider({
  initialChronicles,
  initialMunicipalities = [],
  initialDraft = null,
  children,
}: {
  initialChronicles: ChronicleListItem[];
  initialMunicipalities?: MunicipalityListItem[];
  initialDraft?: NewChronicleDraftItem | null;
  children: React.ReactNode;
}) {
  const [chronicles, setChronicles] = useState(initialChronicles);
  const [municipalities, setMunicipalities] = useState(initialMunicipalities);
  const [draft, setDraft] = useState(initialDraft);
  const [sidebarOpen, setSidebarOpen] = useState(false);

  const refresh = useCallback(async () => {
    const [entries, list, current] = await Promise.all([
      load<ChronicleListItem[]>("/api/chronicle/entries", "entries"),
      load<MunicipalityListItem[]>("/api/municipalities", "municipalities"),
      load<NewChronicleDraftItem | null>("/api/setup/draft", "draft"),
    ]);
    if (entries) setChronicles(entries);
    if (list) setMunicipalities(list);
    if (current !== undefined) setDraft(current);
  }, []);

  const value = useMemo(
    () => ({
      chronicles,
      municipalities,
      draft,
      refresh,
      sidebarOpen,
      setSidebarOpen,
    }),
    [chronicles, municipalities, draft, refresh, sidebarOpen],
  );

  return (
    <ChronicleListContext.Provider value={value}>
      {children}
    </ChronicleListContext.Provider>
  );
}

export function useChronicleList(): ChronicleListContextValue {
  const ctx = useContext(ChronicleListContext);
  if (!ctx) {
    throw new Error(
      "useChronicleList must be used inside ChronicleListProvider",
    );
  }
  return ctx;
}
