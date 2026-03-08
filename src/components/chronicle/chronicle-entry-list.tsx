"use client";

import { useCallback, useEffect, useState } from "react";
import { toast } from "sonner";
import Link from "next/link";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { BookOpen, Trash2 } from "lucide-react";

interface ChronicleEntry {
  id: string;
  title: string;
  year: number;
  period: string | null;
  status: "draft" | "review" | "approved" | "published";
  createdAt: string;
}

const STATUS_LABELS: Record<string, string> = {
  draft: "Koncept",
  review: "K revizi",
  approved: "Schváleno",
  published: "Publikováno",
};

const STATUS_VARIANTS: Record<
  string,
  "default" | "secondary" | "outline" | "destructive"
> = {
  draft: "secondary",
  review: "default",
  approved: "outline",
  published: "outline",
};

export function ChronicleEntryList() {
  const [entries, setEntries] = useState<ChronicleEntry[]>([]);
  const [loading, setLoading] = useState(true);

  const fetchEntries = useCallback(async () => {
    try {
      const res = await fetch("/api/chronicle/entries");
      if (!res.ok) throw new Error("Failed to fetch");
      const data = await res.json();
      setEntries(data.entries ?? []);
    } catch {
      toast.error("Nepodařilo se načíst záznamy kroniky");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    fetchEntries();
  }, [fetchEntries]);

  const handleDelete = async (e: React.MouseEvent, entry: ChronicleEntry) => {
    e.preventDefault();
    e.stopPropagation();
    if (!confirm(`Opravdu smazat "${entry.title}"?`)) return;

    try {
      const res = await fetch(`/api/chronicle/entries/${entry.id}`, {
        method: "DELETE",
      });
      if (!res.ok) throw new Error("Failed to delete");
      toast.success("Záznam smazán");
      setEntries((prev) => prev.filter((item) => item.id !== entry.id));
    } catch {
      toast.error("Nepodařilo se smazat záznam");
    }
  };

  if (loading) return null;

  if (entries.length === 0) {
    return (
      <Card>
        <CardHeader>
          <CardTitle className="flex items-center gap-2">
            <BookOpen className="h-5 w-5" />
            Zatím žádné záznamy
          </CardTitle>
        </CardHeader>
        <CardContent>
          <p className="text-muted-foreground">
            Vytvořte první záznam v kronice kliknutím na tlačítko &quot;Nový
            záznam&quot;.
          </p>
        </CardContent>
      </Card>
    );
  }

  return (
    <div className="space-y-3">
      {entries.map((entry) => (
        <Link key={entry.id} href={`/chronicle/${entry.id}`}>
          <Card className="hover:bg-muted/50 transition-colors">
            <CardContent className="flex items-center justify-between p-4">
              <div>
                <p className="font-medium">{entry.title}</p>
                <p className="text-muted-foreground text-sm">
                  {entry.year}
                  {entry.period && ` · ${entry.period}`}
                  {" · "}
                  {new Date(entry.createdAt).toLocaleDateString("cs-CZ")}
                </p>
              </div>
              <div className="flex items-center gap-2">
                <Badge variant={STATUS_VARIANTS[entry.status] ?? "secondary"}>
                  {STATUS_LABELS[entry.status] ?? entry.status}
                </Badge>
                {entry.status === "draft" && (
                  <Button
                    variant="ghost"
                    size="icon"
                    className="text-muted-foreground hover:text-destructive h-8 w-8"
                    onClick={(e) => handleDelete(e, entry)}
                  >
                    <Trash2 className="h-4 w-4" />
                  </Button>
                )}
              </div>
            </CardContent>
          </Card>
        </Link>
      ))}
    </div>
  );
}
