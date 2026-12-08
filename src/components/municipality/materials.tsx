"use client";

import { useEffect, useState } from "react";
import { Search } from "lucide-react";
import { Input } from "@/components/ui/input";
import { cn } from "@/lib/utils";
import { MaterialsFacts } from "./materials-facts";
import { MaterialsFiles } from "./materials-files";
import { MaterialsPublic } from "./materials-public";
import { MaterialsWebsite } from "./materials-website";
import { MunicipalitySection } from "./municipality-section";

const TABS = [
  { id: "files", label: "Soubory a odkazy" },
  { id: "facts", label: "Fakta" },
  { id: "public", label: "Veřejná data" },
  { id: "website", label: "Web obce" },
] as const;
type Tab = (typeof TABS)[number]["id"];

/** How long typing settles before the search runs. */
const SEARCH_DELAY_MS = 300;

/**
 * The municipality's materials in four tabs by where they came from. The
 * search and the year apply to every tab.
 */
export function Materials({
  municipalityId,
  years,
  defaultYear,
}: {
  municipalityId: string;
  /** Years to offer in the filter, newest first. */
  years: number[];
  /** The year public data is shown for when no year is chosen. */
  defaultYear: number;
}) {
  const [tab, setTab] = useState<Tab>("files");
  const [year, setYear] = useState<number | null>(null);
  const [typed, setTyped] = useState("");
  const [q, setQ] = useState("");

  useEffect(() => {
    const timer = setTimeout(() => setQ(typed.trim()), SEARCH_DELAY_MS);
    return () => clearTimeout(timer);
  }, [typed]);

  const filters = { year, q };

  return (
    <MunicipalitySection id="materials" title="Podklady">
      <div className="mb-3 flex flex-wrap gap-2">
        <div className="relative min-w-48 flex-1">
          <Search
            className="text-muted-foreground absolute top-2.5 left-2.5 size-4"
            aria-hidden
          />
          <Input
            aria-label="Hledat v podkladech"
            placeholder="Hledat v podkladech"
            value={typed}
            onChange={(e) => setTyped(e.target.value)}
            className="pl-9"
          />
        </div>
        <select
          aria-label="Rok"
          value={year ?? ""}
          onChange={(e) =>
            setYear(e.target.value ? Number(e.target.value) : null)
          }
          className="border-input bg-background h-9 rounded-md border px-3 text-sm"
        >
          <option value="">Všechny roky</option>
          {years.map((y) => (
            <option key={y} value={y}>
              {y}
            </option>
          ))}
        </select>
      </div>

      <div
        role="tablist"
        aria-label="Druhy podkladů"
        className="mb-3 flex flex-wrap gap-1 border-b"
      >
        {TABS.map((t) => (
          <button
            key={t.id}
            type="button"
            role="tab"
            id={`materials-tab-${t.id}`}
            aria-selected={tab === t.id}
            aria-controls={`materials-panel-${t.id}`}
            onClick={() => setTab(t.id)}
            className={cn(
              "-mb-px border-b-2 px-3 py-1.5 text-sm",
              tab === t.id
                ? "border-primary text-foreground font-medium"
                : "text-muted-foreground hover:text-foreground border-transparent",
            )}
          >
            {t.label}
          </button>
        ))}
      </div>

      <div
        role="tabpanel"
        id={`materials-panel-${tab}`}
        aria-labelledby={`materials-tab-${tab}`}
      >
        {tab === "files" && (
          <MaterialsFiles municipalityId={municipalityId} filters={filters} />
        )}
        {tab === "facts" && (
          <MaterialsFacts municipalityId={municipalityId} filters={filters} />
        )}
        {tab === "public" && (
          <MaterialsPublic
            key={year ?? defaultYear}
            municipalityId={municipalityId}
            year={year ?? defaultYear}
          />
        )}
        {tab === "website" && (
          <MaterialsWebsite municipalityId={municipalityId} filters={filters} />
        )}
      </div>
    </MunicipalitySection>
  );
}
