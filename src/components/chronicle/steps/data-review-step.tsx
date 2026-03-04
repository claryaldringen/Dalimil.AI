"use client";

import { useEffect, useState, useCallback } from "react";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Loader2 } from "lucide-react";

interface KnowledgeItem {
  id: string;
  title: string;
  content: string | null;
  type: string;
  category: string | null;
  date: string | null;
  sourceType: string;
  confidence: number;
}

interface DataReviewStepProps {
  year: number;
  period: string | null;
  onConfirm: (selectedIds: string[], instructions: string) => void;
  onBack: () => void;
}

export function DataReviewStep({
  year,
  period,
  onConfirm,
  onBack,
}: DataReviewStepProps) {
  const [items, setItems] = useState<KnowledgeItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set());
  const [instructions, setInstructions] = useState("");

  const fetchItems = useCallback(async () => {
    try {
      const res = await fetch(`/api/knowledge-items?year=${year}`);
      if (!res.ok) throw new Error("Failed to fetch");
      const data = await res.json();
      const fetched = data.items ?? [];
      setItems(fetched);
      setSelectedIds(new Set(fetched.map((i: KnowledgeItem) => i.id)));
    } catch (err) {
      console.error("Failed to fetch knowledge items for review:", err);
    } finally {
      setLoading(false);
    }
  }, [year]);

  useEffect(() => {
    fetchItems();
  }, [fetchItems]);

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

  const toggleAll = () => {
    if (selectedIds.size === items.length) {
      setSelectedIds(new Set());
    } else {
      setSelectedIds(new Set(items.map((i) => i.id)));
    }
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
        <h2 className="text-lg font-semibold">Přehled dat</h2>
        <p className="text-muted-foreground text-sm">
          {period
            ? `Nalezeno ${items.length} položek za ${period} ${year}`
            : `Nalezeno ${items.length} položek za rok ${year}`}
          . Vyberte, které chcete zahrnout do kroniky.
        </p>
      </div>

      {items.length === 0 ? (
        <div className="rounded-lg border border-dashed p-8 text-center">
          <p className="text-muted-foreground">
            Za vybrané období nebyly nalezeny žádné položky. Zkuste nahrát
            dokumenty nebo spustit skenování webu.
          </p>
        </div>
      ) : (
        <>
          <div className="flex items-center gap-2">
            <Checkbox
              checked={selectedIds.size === items.length}
              onCheckedChange={toggleAll}
            />
            <span className="text-sm">
              Vybráno {selectedIds.size} z {items.length}
            </span>
          </div>

          <div className="max-h-96 space-y-2 overflow-y-auto">
            {items.map((item) => (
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
            ))}
          </div>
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

      <div className="flex justify-between">
        <Button variant="outline" onClick={onBack}>
          Zpět
        </Button>
        <Button
          onClick={() => onConfirm(Array.from(selectedIds), instructions)}
          disabled={selectedIds.size === 0}
        >
          Generovat ({selectedIds.size} položek)
        </Button>
      </div>
    </div>
  );
}
