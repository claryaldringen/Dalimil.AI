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

interface ChronicleListContextValue {
  chronicles: ChronicleListItem[];
  municipalities: MunicipalityListItem[];
  /** Reloads the chronicles and the municipalities. */
  refresh: () => Promise<void>;
  sidebarOpen: boolean;
  setSidebarOpen: (open: boolean) => void;
}

const ChronicleListContext = createContext<ChronicleListContextValue | null>(
  null,
);

async function load<T>(url: string, key: string): Promise<T | null> {
  try {
    const res = await fetch(url);
    if (!res.ok) return null;
    return ((await res.json()) as Record<string, T>)[key] ?? null;
  } catch {
    // Keep the current list; the next refresh will try again.
    return null;
  }
}

export function ChronicleListProvider({
  initialChronicles,
  initialMunicipalities = [],
  children,
}: {
  initialChronicles: ChronicleListItem[];
  initialMunicipalities?: MunicipalityListItem[];
  children: React.ReactNode;
}) {
  const [chronicles, setChronicles] = useState(initialChronicles);
  const [municipalities, setMunicipalities] = useState(initialMunicipalities);
  const [sidebarOpen, setSidebarOpen] = useState(false);

  const refresh = useCallback(async () => {
    const [entries, list] = await Promise.all([
      load<ChronicleListItem[]>("/api/chronicle/entries", "entries"),
      load<MunicipalityListItem[]>("/api/municipalities", "municipalities"),
    ]);
    if (entries) setChronicles(entries);
    if (list) setMunicipalities(list);
  }, []);

  const value = useMemo(
    () => ({
      chronicles,
      municipalities,
      refresh,
      sidebarOpen,
      setSidebarOpen,
    }),
    [chronicles, municipalities, refresh, sidebarOpen],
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
