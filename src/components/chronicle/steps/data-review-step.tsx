"use client";

import { useEffect, useState, useCallback, useMemo } from "react";
import { toast } from "sonner";
import Link from "next/link";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Loader2, Search, Upload, X } from "lucide-react";

const currentYear = new Date().getFullYear();
const YEAR_OPTIONS = Array.from(
  { length: currentYear - 1999 },
  (_, i) => currentYear - i,
);

const PAGE_SIZE = 20;
const ALL_VALUE = "__all__";

import type { UvodSubsection } from "../chronicle-wizard";

interface KnowledgeItem {
  id: string;
  title: string;
  content: string | null;
  type: string;
  category: string | null;
  date: string | null;
  sourceType: string;
  confidence: number;
  tags: string[];
}

interface DataReviewStepProps {
  year: number;
  onConfirm: (
    selectedIds: string[],
    instructions: string,
    year: number,
    availableUvodSubsections: UvodSubsection[],
  ) => void;
}

export function DataReviewStep({ year, onConfirm }: DataReviewStepProps) {
  const [selectedYear, setSelectedYear] = useState(year);
  const [items, setItems] = useState<KnowledgeItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set());
  const [instructions, setInstructions] = useState("");
  const [includeUndated, setIncludeUndated] = useState(true);

  // Filters
  const [searchQuery, setSearchQuery] = useState("");
  const [categoryFilter, setCategoryFilter] = useState(ALL_VALUE);
  const [typeFilter, setTypeFilter] = useState(ALL_VALUE);
  const [visibleCount, setVisibleCount] = useState(PAGE_SIZE);

  const fetchItems = useCallback(async () => {
    setLoading(true);
    try {
      const url = includeUndated
        ? `/api/knowledge-items?year=${selectedYear}&includeUndated=true`
        : `/api/knowledge-items?year=${selectedYear}`;
      const res = await fetch(url);
      if (!res.ok) {
        const errorData = await res.json().catch(() => null);
        throw new Error(
          (errorData as { error?: string } | null)?.error ??
            `Server odpověděl stavem ${res.status}`,
        );
      }
      const data = await res.json();
      const fetched = data.items ?? [];
      setItems(fetched);
      setSelectedIds(new Set(fetched.map((i: KnowledgeItem) => i.id)));
      // Reset filters on new fetch
      setSearchQuery("");
      setCategoryFilter(ALL_VALUE);
      setTypeFilter(ALL_VALUE);
      setVisibleCount(PAGE_SIZE);
    } catch (err) {
      toast.error(
        err instanceof Error ? err.message : "Nepodařilo se načíst data",
      );
    } finally {
      setLoading(false);
    }
  }, [selectedYear, includeUndated]);

  useEffect(() => {
    fetchItems();
  }, [fetchItems]);

  // Derive unique categories and types for filter options
  const { categories, types } = useMemo(() => {
    const cats = new Set<string>();
    const typs = new Set<string>();
    for (const item of items) {
      if (item.category) cats.add(item.category);
      typs.add(item.type);
    }
    return {
      categories: [...cats].sort(),
      types: [...typs].sort(),
    };
  }, [items]);

  // Filter items
  const filteredItems = useMemo(() => {
    const query = searchQuery.toLowerCase().trim();
    return items.filter((item) => {
      if (categoryFilter !== ALL_VALUE && item.category !== categoryFilter)
        return false;
      if (typeFilter !== ALL_VALUE && item.type !== typeFilter) return false;
      if (query) {
        const haystack =
          `${item.title} ${item.content ?? ""} ${item.category ?? ""} ${item.tags?.join(" ") ?? ""}`.toLowerCase();
        if (!haystack.includes(query)) return false;
      }
      return true;
    });
  }, [items, searchQuery, categoryFilter, typeFilter]);

  // Reset visible count when filters change
  useEffect(() => {
    setVisibleCount(PAGE_SIZE);
  }, [searchQuery, categoryFilter, typeFilter]);

  const visibleItems = filteredItems.slice(0, visibleCount);
  const hasMore = visibleCount < filteredItems.length;
  const hasActiveFilters =
    searchQuery !== "" ||
    categoryFilter !== ALL_VALUE ||
    typeFilter !== ALL_VALUE;

  const toggleItem = (id: string) => {
    setSelectedIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) {
        next.delete(id);
      } else {
        next.add(id);
      }
      return next;
    });
  };

  // Toggle all filtered items
  const allFilteredSelected =
    filteredItems.length > 0 &&
    filteredItems.every((i) => selectedIds.has(i.id));
  const toggleFiltered = () => {
    setSelectedIds((prev) => {
      const next = new Set(prev);
      if (allFilteredSelected) {
        for (const item of filteredItems) next.delete(item.id);
      } else {
        for (const item of filteredItems) next.add(item.id);
      }
      return next;
    });
  };

  const clearFilters = () => {
    setSearchQuery("");
    setCategoryFilter(ALL_VALUE);
    setTypeFilter(ALL_VALUE);
  };

  if (loading) {
    return (
      <div className="flex items-center justify-center py-12">
        <Loader2 className="h-6 w-6 animate-spin" />
        <span className="ml-2">Načítám data...</span>
      </div>
    );
  }

  return (
    <div className="space-y-6">
      <div>
        <h2 className="text-lg font-semibold">Podklady pro kroniku</h2>
        <p className="text-muted-foreground text-sm">
          Vyberte rok a položky, které chcete zahrnout do kroniky.
        </p>
      </div>

      {/* Year selector */}
      <div className="flex items-end gap-3">
        <div className="space-y-2">
          <Label>Rok</Label>
          <Select
            value={String(selectedYear)}
            onValueChange={(v) => setSelectedYear(Number(v))}
          >
            <SelectTrigger className="w-28">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {YEAR_OPTIONS.map((y) => (
                <SelectItem key={y} value={String(y)}>
                  {y}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>
        <p className="text-muted-foreground pb-2 text-sm">
          {items.length > 0
            ? `Nalezeno ${items.length} položek`
            : "Žádné položky"}
        </p>
        <div className="flex items-center gap-2 pb-2">
          <Checkbox
            id="includeUndated"
            checked={includeUndated}
            onCheckedChange={(v) => setIncludeUndated(!!v)}
          />
          <Label htmlFor="includeUndated" className="text-sm font-normal">
            Včetně dokumentů bez data
          </Label>
        </div>
      </div>

      {items.length === 0 ? (
        <div className="rounded-lg border border-dashed p-8 text-center">
          <p className="text-muted-foreground">
            Za rok {selectedYear} nebyly nalezeny žádné položky.
          </p>
          <p className="text-muted-foreground mt-1 text-sm">
            Nejdříve nahrajte dokumenty do znalostní báze.
          </p>
          <div className="mt-4">
            <Link href="/events">
              <Button variant="outline" size="sm">
                <Upload className="mr-2 h-4 w-4" />
                Přejít do znalostní báze
              </Button>
            </Link>
          </div>
        </div>
      ) : (
        <>
          {/* Search and filters */}
          <div className="flex flex-wrap items-end gap-3">
            <div className="relative min-w-[200px] flex-1">
              <Search className="text-muted-foreground absolute top-2.5 left-2.5 h-4 w-4" />
              <Input
                placeholder="Hledat v položkách…"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                className="pl-9"
              />
            </div>
            {categories.length > 1 && (
              <Select value={categoryFilter} onValueChange={setCategoryFilter}>
                <SelectTrigger className="w-40">
                  <SelectValue placeholder="Kategorie" />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value={ALL_VALUE}>Všechny kategorie</SelectItem>
                  {categories.map((cat) => (
                    <SelectItem key={cat} value={cat}>
                      {cat}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            )}
            {types.length > 1 && (
              <Select value={typeFilter} onValueChange={setTypeFilter}>
                <SelectTrigger className="w-40">
                  <SelectValue placeholder="Typ" />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value={ALL_VALUE}>Všechny typy</SelectItem>
                  {types.map((t) => (
                    <SelectItem key={t} value={t}>
                      {t}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            )}
            {hasActiveFilters && (
              <Button variant="ghost" size="sm" onClick={clearFilters}>
                <X className="mr-1 h-3 w-3" />
                Zrušit filtry
              </Button>
            )}
          </div>

          {/* Selection header */}
          <div className="flex items-center gap-2">
            <Checkbox
              checked={allFilteredSelected}
              onCheckedChange={toggleFiltered}
            />
            <span className="text-sm">
              {hasActiveFilters
                ? `Zobrazeno ${filteredItems.length} z ${items.length} · vybráno ${selectedIds.size}`
                : `Vybráno ${selectedIds.size} z ${items.length}`}
            </span>
          </div>

          {/* Item list */}
          <div className="max-h-96 space-y-2 overflow-y-auto">
            {visibleItems.length === 0 ? (
              <p className="text-muted-foreground py-4 text-center text-sm">
                Žádné položky neodpovídají filtrům.
              </p>
            ) : (
              visibleItems.map((item) => (
                <div
                  key={item.id}
                  className="flex items-start gap-3 rounded-md border p-3"
                >
                  <Checkbox
                    checked={selectedIds.has(item.id)}
                    onCheckedChange={() => toggleItem(item.id)}
                    className="mt-0.5"
                  />
                  <div className="flex-1">
                    <div className="flex items-center gap-2">
                      <span className="text-sm font-medium">{item.title}</span>
                      <Badge variant="outline" className="text-xs">
                        {item.type}
                      </Badge>
                      {item.category && (
                        <Badge variant="secondary" className="text-xs">
                          {item.category}
                        </Badge>
                      )}
                    </div>
                    {item.content && (
                      <p className="text-muted-foreground mt-1 line-clamp-2 text-xs">
                        {item.content}
                      </p>
                    )}
                    {item.date && (
                      <p className="text-muted-foreground mt-1 text-xs">
                        {new Date(item.date).toLocaleDateString("cs-CZ")}
                      </p>
                    )}
                  </div>
                </div>
              ))
            )}
          </div>

          {/* Show more */}
          {hasMore && (
            <div className="flex justify-center">
              <Button
                variant="outline"
                size="sm"
                onClick={() => setVisibleCount((prev) => prev + PAGE_SIZE)}
              >
                Zobrazit další ({filteredItems.length - visibleCount} zbývá)
              </Button>
            </div>
          )}
        </>
      )}

      <div className="space-y-2">
        <Label htmlFor="instructions">Pokyny pro AI (nepovinné)</Label>
        <Input
          id="instructions"
          placeholder="např. Zaměř se na kulturní akce, piš formálněji..."
          value={instructions}
          onChange={(e) => setInstructions(e.target.value)}
        />
      </div>

      <div className="flex justify-end">
        <Button
          onClick={() => {
            // Detect which Úvod sub-sections have data
            const available: UvodSubsection[] = [];
            const hasCategory = (cat: string) =>
              items.some(
                (i) =>
                  selectedIds.has(i.id) &&
                  (i.category === cat || i.tags?.includes(cat)),
              );
            // World and national are always available (auto-fetched from Wikipedia)
            available.push("world", "national");
            if (hasCategory("regional") || hasCategory("kraj")) {
              available.push("regional");
            }
            if (hasCategory("volby")) {
              available.push("elections");
            }
            onConfirm(
              Array.from(selectedIds),
              instructions,
              selectedYear,
              available,
            );
          }}
          disabled={selectedIds.size === 0}
        >
          Generovat ({selectedIds.size} položek)
        </Button>
      </div>
    </div>
  );
}
