"use client";

import {
  createContext,
  useCallback,
  useContext,
  useMemo,
  useState,
} from "react";
import type { ChronicleListItem } from "@/application/use-cases/list-chronicles";

interface ChronicleListContextValue {
  chronicles: ChronicleListItem[];
  refresh: () => Promise<void>;
  sidebarOpen: boolean;
  setSidebarOpen: (open: boolean) => void;
}

const ChronicleListContext = createContext<ChronicleListContextValue | null>(
  null,
);

export function ChronicleListProvider({
  initialChronicles,
  children,
}: {
  initialChronicles: ChronicleListItem[];
  children: React.ReactNode;
}) {
  const [chronicles, setChronicles] = useState(initialChronicles);
  const [sidebarOpen, setSidebarOpen] = useState(false);

  const refresh = useCallback(async () => {
    try {
      const res = await fetch("/api/chronicle/entries");
      if (!res.ok) return;
      const data = (await res.json()) as { entries: ChronicleListItem[] };
      setChronicles(data.entries);
    } catch {
      // Keep the current list; the next refresh will try again.
    }
  }, []);

  const value = useMemo(
    () => ({ chronicles, refresh, sidebarOpen, setSidebarOpen }),
    [chronicles, refresh, sidebarOpen],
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
