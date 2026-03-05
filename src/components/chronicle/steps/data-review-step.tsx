"use client";

import { useEffect, useState, useCallback } from "react";
import Link from "next/link";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Loader2, Upload } from "lucide-react";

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
  onConfirm: (
    selectedIds: string[],
    instructions: string,
    year: number,
  ) => void;
}

export function DataReviewStep({ year, onConfirm }: DataReviewStepProps) {
  const [selectedYear, setSelectedYear] = useState(year);
  const [items, setItems] = useState<KnowledgeItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set());
  const [instructions, setInstructions] = useState("");

  const fetchItems = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await fetch(`/api/knowledge-items?year=${selectedYear}`);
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
    } catch (err) {
      console.error("Failed to fetch knowledge items for review:", err);
      setError(
        err instanceof Error ? err.message : "Nepodařilo se načíst data",
      );
    } finally {
      setLoading(false);
    }
  }, [selectedYear]);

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

  if (error) {
    return (
      <div className="space-y-6">
        <div className="rounded-lg border border-dashed p-8 text-center">
          <p className="text-destructive">{error}</p>
        </div>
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
          <Label htmlFor="year">Rok</Label>
          <Input
            id="year"
            type="number"
            min={1900}
            max={new Date().getFullYear()}
            value={selectedYear}
            onChange={(e) => setSelectedYear(Number(e.target.value))}
            className="w-28"
          />
        </div>
        <p className="text-muted-foreground pb-2 text-sm">
          {items.length > 0
            ? `Nalezeno ${items.length} položek`
            : "Žádné položky"}
        </p>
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

      <div className="flex justify-end">
        <Button
          onClick={() =>
            onConfirm(Array.from(selectedIds), instructions, selectedYear)
          }
          disabled={selectedIds.size === 0}
        >
          Generovat ({selectedIds.size} položek)
        </Button>
      </div>
    </div>
  );
}
