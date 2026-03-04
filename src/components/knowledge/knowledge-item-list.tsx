"use client";

import { useCallback, useEffect, useState } from "react";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Button } from "@/components/ui/button";
import { CheckCircle, Trash2, Database } from "lucide-react";
import type { KnowledgeItemType, KnowledgeSourceType } from "@/domain/entities";
import {
  KNOWLEDGE_ITEM_TYPES,
  KNOWLEDGE_ITEM_TYPE_LABELS,
  KNOWLEDGE_SOURCE_TYPES,
  KNOWLEDGE_SOURCE_TYPE_LABELS,
} from "@/domain/value-objects/knowledge-item-type";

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
    } catch (err) {
      console.error("Failed to fetch knowledge items:", err);
    } finally {
      setLoading(false);
    }
  }, [typeFilter, sourceFilter]);

  useEffect(() => {
    setLoading(true);
    fetchItems();
  }, [fetchItems, refreshKey]);

  const handleDelete = async (id: string, e: React.MouseEvent) => {
    e.stopPropagation();
    if (!window.confirm("Opravdu chcete smazat tuto položku?")) return;
    try {
      await fetch(`/api/knowledge-items/${id}`, { method: "DELETE" });
      await fetchItems();
    } catch (err) {
      console.error("Failed to delete knowledge item:", err);
    }
  };

  if (loading) return null;

  if (items.length === 0) {
    return (
      <div className="space-y-4">
        <FilterBar
          typeFilter={typeFilter}
          sourceFilter={sourceFilter}
          onTypeChange={setTypeFilter}
          onSourceChange={setSourceFilter}
        />
        <Card>
          <CardHeader>
            <CardTitle className="flex items-center gap-2">
              <Database className="h-5 w-5" />
              Zatím žádné záznamy
            </CardTitle>
          </CardHeader>
          <CardContent>
            <p className="text-muted-foreground">
              Přidejte první znalost kliknutím na tlačítko &quot;Přidat
              záznam&quot;.
            </p>
          </CardContent>
        </Card>
      </div>
    );
  }

  return (
    <div className="space-y-4">
      <FilterBar
        typeFilter={typeFilter}
        sourceFilter={sourceFilter}
        onTypeChange={setTypeFilter}
        onSourceChange={setSourceFilter}
      />

      <div className="space-y-3">
        {items.map((item) => (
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
    </div>
  );
}

function FilterBar({
  typeFilter,
  sourceFilter,
  onTypeChange,
  onSourceChange,
}: {
  typeFilter: string;
  sourceFilter: string;
  onTypeChange: (value: string) => void;
  onSourceChange: (value: string) => void;
}) {
  return (
    <div className="flex items-center gap-3">
      <Select value={typeFilter} onValueChange={onTypeChange}>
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

      <Select value={sourceFilter} onValueChange={onSourceChange}>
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
    </div>
  );
}
