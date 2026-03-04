"use client";

import { useEffect, useState } from "react";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogFooter,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import {
  KNOWLEDGE_ITEM_TYPES,
  KNOWLEDGE_ITEM_TYPE_LABELS,
} from "@/domain/value-objects/knowledge-item-type";

interface KnowledgeItemDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  item?: {
    id: string;
    title: string;
    content: string | null;
    type: string;
    category: string | null;
    date: string | null;
    dateEnd: string | null;
  } | null;
  onSuccess?: () => void;
}

export function KnowledgeItemDialog({
  open,
  onOpenChange,
  item,
  onSuccess,
}: KnowledgeItemDialogProps) {
  const isEdit = !!item;

  const [title, setTitle] = useState("");
  const [type, setType] = useState<string>("event");
  const [category, setCategory] = useState("");
  const [date, setDate] = useState("");
  const [dateEnd, setDateEnd] = useState("");
  const [content, setContent] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  // Initialize fields from item prop in edit mode
  useEffect(() => {
    if (item) {
      setTitle(item.title);
      setType(item.type);
      setCategory(item.category ?? "");
      setDate(item.date ?? "");
      setDateEnd(item.dateEnd ?? "");
      setContent(item.content ?? "");
    }
  }, [item]);

  // Reset fields when dialog closes
  useEffect(() => {
    if (!open) {
      setTitle("");
      setType("event");
      setCategory("");
      setDate("");
      setDateEnd("");
      setContent("");
      setError(null);
    }
  }, [open]);

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    setSaving(true);

    const body: Record<string, unknown> = {
      title,
      type,
      category: category || undefined,
      date: date || undefined,
      dateEnd: dateEnd || undefined,
      content: content || undefined,
    };

    try {
      const url = isEdit
        ? `/api/knowledge-items/${item.id}`
        : "/api/knowledge-items";
      const method = isEdit ? "PATCH" : "POST";

      const res = await fetch(url, {
        method,
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
      });

      if (!res.ok) {
        const data = await res.json().catch(() => null);
        throw new Error(
          (data as { error?: string } | null)?.error ??
            "Nepodařilo se uložit záznam",
        );
      }

      onSuccess?.();
      onOpenChange(false);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Neznámá chyba");
    } finally {
      setSaving(false);
    }
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{isEdit ? "Upravit záznam" : "Nový záznam"}</DialogTitle>
        </DialogHeader>

        <form onSubmit={handleSubmit} className="grid gap-4">
          <div className="grid gap-2">
            <Label htmlFor="ki-title">Název</Label>
            <Input
              id="ki-title"
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              required
            />
          </div>

          <div className="grid gap-2">
            <Label htmlFor="ki-type">Typ</Label>
            <Select value={type} onValueChange={setType}>
              <SelectTrigger id="ki-type" className="w-full">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {KNOWLEDGE_ITEM_TYPES.map((t) => (
                  <SelectItem key={t} value={t}>
                    {KNOWLEDGE_ITEM_TYPE_LABELS[t]}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>

          <div className="grid gap-2">
            <Label htmlFor="ki-category">Kategorie</Label>
            <Input
              id="ki-category"
              value={category}
              onChange={(e) => setCategory(e.target.value)}
            />
          </div>

          <div className="grid grid-cols-2 gap-4">
            <div className="grid gap-2">
              <Label htmlFor="ki-date">Datum</Label>
              <Input
                id="ki-date"
                type="date"
                value={date}
                onChange={(e) => setDate(e.target.value)}
              />
            </div>
            <div className="grid gap-2">
              <Label htmlFor="ki-date-end">Datum do</Label>
              <Input
                id="ki-date-end"
                type="date"
                value={dateEnd}
                onChange={(e) => setDateEnd(e.target.value)}
              />
            </div>
          </div>

          <div className="grid gap-2">
            <Label htmlFor="ki-content">Obsah</Label>
            <Textarea
              id="ki-content"
              rows={5}
              value={content}
              onChange={(e) => setContent(e.target.value)}
            />
          </div>

          {error && <p className="text-destructive text-sm">{error}</p>}

          <DialogFooter>
            <Button
              type="button"
              variant="outline"
              onClick={() => onOpenChange(false)}
            >
              Zrušit
            </Button>
            <Button type="submit" disabled={saving}>
              {isEdit ? "Uložit" : "Vytvořit"}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
