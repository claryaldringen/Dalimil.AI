"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { toast } from "sonner";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Input } from "@/components/ui/input";
import { Button } from "@/components/ui/button";
import { CheckCircle, Search, Trash2, Database, X } from "lucide-react";
import type { KnowledgeItemType, KnowledgeSourceType } from "@/domain/entities";
import {
  KNOWLEDGE_ITEM_TYPES,
  KNOWLEDGE_ITEM_TYPE_LABELS,
  KNOWLEDGE_SOURCE_TYPES,
  KNOWLEDGE_SOURCE_TYPE_LABELS,
} from "@/domain/value-objects/knowledge-item-type";

const PAGE_SIZE = 20;

/** API response shape — dates come as ISO strings from JSON. */
interface KnowledgeItemResponse {
  id: string;
  municipalityId: string;
  title: string;
  content: string | null;
  type: KnowledgeItemType;
  category: string | null;
  sourceType: KnowledgeSourceType;
  sourceId: string | null;
  sourceUrl: string | null;
  contentHash: string | null;
  date: string | null;
  dateEnd: string | null;
  confidence: number;
  verified: boolean;
  relevance: number;
  tags: string[];
  metadata: Record<string, unknown>;
  createdBy: string;
  createdAt: string;
  updatedAt: string;
}

interface KnowledgeItemListProps {
  onEdit?: (item: KnowledgeItemResponse) => void;
  refreshKey?: number;
}

export function KnowledgeItemList({
  onEdit,
  refreshKey,
}: KnowledgeItemListProps) {
  const [items, setItems] = useState<KnowledgeItemResponse[]>([]);
  const [loading, setLoading] = useState(true);
  const [typeFilter, setTypeFilter] = useState<string>("all");
  const [sourceFilter, setSourceFilter] = useState<string>("all");
  const [searchQuery, setSearchQuery] = useState("");
  const [categoryFilter, setCategoryFilter] = useState("all");
  const [visibleCount, setVisibleCount] = useState(PAGE_SIZE);

  const fetchItems = useCallback(async () => {
    try {
      const params = new URLSearchParams();
      if (typeFilter !== "all") params.set("type", typeFilter);
      if (sourceFilter !== "all") params.set("sourceType", sourceFilter);

      const qs = params.toString();
      const res = await fetch(`/api/knowledge-items${qs ? `?${qs}` : ""}`);
      if (!res.ok) throw new Error("Failed to fetch");
      const data = await res.json();
      setItems(data.items ?? []);
    } catch {
      toast.error("Nepodařilo se načíst znalosti");
    } finally {
      setLoading(false);
    }
  }, [typeFilter, sourceFilter]);

  useEffect(() => {
    setLoading(true);
    fetchItems();
  }, [fetchItems, refreshKey]);

  // Derive unique categories from loaded items
  const categories = useMemo(() => {
    const cats = new Set<string>();
    for (const item of items) {
      if (item.category) cats.add(item.category);
    }
    return [...cats].sort();
  }, [items]);

  // Client-side filtering (search + category)
  const filteredItems = useMemo(() => {
    const query = searchQuery.toLowerCase().trim();
    return items.filter((item) => {
      if (categoryFilter !== "all" && item.category !== categoryFilter)
        return false;
      if (query) {
        const haystack =
          `${item.title} ${item.content ?? ""} ${item.category ?? ""} ${item.tags?.join(" ") ?? ""}`.toLowerCase();
        if (!haystack.includes(query)) return false;
      }
      return true;
    });
  }, [items, searchQuery, categoryFilter]);

  // Reset visible count when filters change
  useEffect(() => {
    setVisibleCount(PAGE_SIZE);
  }, [searchQuery, categoryFilter, typeFilter, sourceFilter]);

  const visibleItems = filteredItems.slice(0, visibleCount);
  const hasMore = visibleCount < filteredItems.length;
  const hasActiveFilters = searchQuery !== "" || categoryFilter !== "all";

  const handleDelete = async (id: string, e: React.MouseEvent) => {
    e.stopPropagation();
    if (!window.confirm("Opravdu chcete smazat tuto položku?")) return;
    try {
      await fetch(`/api/knowledge-items/${id}`, { method: "DELETE" });
      await fetchItems();
    } catch {
      toast.error("Nepodařilo se smazat položku");
    }
  };

  const clearFilters = () => {
    setSearchQuery("");
    setCategoryFilter("all");
    setTypeFilter("all");
    setSourceFilter("all");
  };

  if (loading) return null;

  return (
    <div className="space-y-4">
      {/* Search */}
      <div className="relative">
        <Search className="text-muted-foreground absolute top-3 left-3 h-4 w-4" />
        <Input
          placeholder="Hledat v položkách…"
          value={searchQuery}
          onChange={(e) => setSearchQuery(e.target.value)}
          className="pl-10"
        />
      </div>

      {/* Filter bar */}
      <div className="flex flex-wrap items-center gap-3">
        <Select value={typeFilter} onValueChange={setTypeFilter}>
          <SelectTrigger className="w-[200px]">
            <SelectValue placeholder="Všechny typy" />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="all">Všechny typy</SelectItem>
            {KNOWLEDGE_ITEM_TYPES.map((t) => (
              <SelectItem key={t} value={t}>
                {KNOWLEDGE_ITEM_TYPE_LABELS[t]}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>

        <Select value={sourceFilter} onValueChange={setSourceFilter}>
          <SelectTrigger className="w-[200px]">
            <SelectValue placeholder="Všechny zdroje" />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="all">Všechny zdroje</SelectItem>
            {KNOWLEDGE_SOURCE_TYPES.map((s) => (
              <SelectItem key={s} value={s}>
                {KNOWLEDGE_SOURCE_TYPE_LABELS[s]}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>

        {categories.length > 1 && (
          <Select value={categoryFilter} onValueChange={setCategoryFilter}>
            <SelectTrigger className="w-[200px]">
              <SelectValue placeholder="Všechny kategorie" />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="all">Všechny kategorie</SelectItem>
              {categories.map((cat) => (
                <SelectItem key={cat} value={cat}>
                  {cat}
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

        <span className="text-muted-foreground ml-auto text-sm">
          {filteredItems.length === items.length
            ? `${items.length} položek`
            : `${filteredItems.length} z ${items.length}`}
        </span>
      </div>

      {filteredItems.length === 0 ? (
        <Card>
          <CardHeader>
            <CardTitle className="flex items-center gap-2">
              <Database className="h-5 w-5" />
              {items.length === 0
                ? "Zatím žádné záznamy"
                : "Žádné položky neodpovídají filtrům"}
            </CardTitle>
          </CardHeader>
          <CardContent>
            <p className="text-muted-foreground">
              {items.length === 0
                ? 'Přidejte první znalost kliknutím na tlačítko "Přidat záznam".'
                : "Zkuste upravit vyhledávání nebo filtry."}
            </p>
          </CardContent>
        </Card>
      ) : (
        <div className="space-y-3">
          {visibleItems.map((item) => (
            <Card
              key={item.id}
              className="hover:bg-muted/50 cursor-pointer transition-colors"
              onClick={() => onEdit?.(item)}
            >
              <CardContent className="flex items-center justify-between p-4">
                <div className="min-w-0 flex-1">
                  <div className="flex items-center gap-2">
                    <p className="font-medium">{item.title}</p>
                    {item.verified && (
                      <CheckCircle className="h-4 w-4 shrink-0 text-green-600" />
                    )}
                  </div>

                  <div className="mt-1 flex items-center gap-2">
                    {item.date && (
                      <span className="text-muted-foreground text-sm">
                        {new Date(item.date).toLocaleDateString("cs-CZ")}
                      </span>
                    )}
                    <Badge variant="secondary">
                      {KNOWLEDGE_ITEM_TYPE_LABELS[item.type]}
                    </Badge>
                    <Badge variant="outline">
                      {KNOWLEDGE_SOURCE_TYPE_LABELS[item.sourceType]}
                    </Badge>
                    {item.category && (
                      <Badge variant="outline" className="text-xs">
                        {item.category}
                      </Badge>
                    )}
                  </div>

                  {item.content && (
                    <p className="text-muted-foreground mt-1 line-clamp-2 text-sm">
                      {item.content.slice(0, 150)}
                      {item.content.length > 150 ? "…" : ""}
                    </p>
                  )}
                </div>

                <Button
                  variant="ghost"
                  size="icon"
                  className="text-muted-foreground hover:text-destructive ml-2 shrink-0"
                  onClick={(e) => handleDelete(item.id, e)}
                >
                  <Trash2 className="h-4 w-4" />
                </Button>
              </CardContent>
            </Card>
          ))}
        </div>
      )}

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
    </div>
  );
}
