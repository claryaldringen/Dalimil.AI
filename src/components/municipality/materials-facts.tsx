"use client";

import { useState } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import {
  DeleteInPlace,
  ShownOf,
  czechDate,
  send,
  useMaterials,
  type MaterialFilters,
  type MaterialItem,
} from "./materials-shared";
import { hostOf } from "@/lib/activity";

/** The row as fields "Název", "Text" and "Datum", saved in place. */
function FactEditor({
  municipalityId,
  fact,
  onSaved,
  onCancel,
}: {
  municipalityId: string;
  fact: MaterialItem;
  onSaved: (fact: MaterialItem) => void;
  onCancel: () => void;
}) {
  const [title, setTitle] = useState(fact.title);
  const [content, setContent] = useState(fact.content ?? "");
  const [date, setDate] = useState(fact.date?.slice(0, 10) ?? "");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const id = `fact-${fact.id}`;

  return (
    <form
      className="space-y-3 py-2"
      onSubmit={async (e) => {
        e.preventDefault();
        setSaving(true);
        setError(null);
        try {
          const res = await fetch(
            `/api/municipalities/${municipalityId}/knowledge-items/${fact.id}`,
            {
              method: "PATCH",
              headers: { "Content-Type": "application/json" },
              body: JSON.stringify({ title, content, date: date || null }),
            },
          );
          const body = (await res.json()) as {
            item?: MaterialItem;
            error?: string;
          };
          if (!res.ok || !body.item) {
            setError(body.error ?? "Fakt se nepodařilo uložit.");
            return;
          }
          onSaved(body.item);
        } catch {
          setError("Fakt se nepodařilo uložit. Zkuste to znovu.");
        } finally {
          setSaving(false);
        }
      }}
    >
      <div className="space-y-1">
        <Label htmlFor={`${id}-title`}>Název</Label>
        <Input
          id={`${id}-title`}
          value={title}
          onChange={(e) => setTitle(e.target.value)}
          autoFocus
        />
      </div>
      <div className="space-y-1">
        <Label htmlFor={`${id}-content`}>Text</Label>
        <Textarea
          id={`${id}-content`}
          value={content}
          onChange={(e) => setContent(e.target.value)}
          rows={3}
        />
      </div>
      <div className="space-y-1">
        <Label htmlFor={`${id}-date`}>Datum</Label>
        <Input
          id={`${id}-date`}
          type="date"
          value={date}
          onChange={(e) => setDate(e.target.value)}
          className="w-44"
        />
      </div>
      {error && (
        <p role="alert" className="text-destructive text-xs">
          {error}
        </p>
      )}
      <div className="flex gap-2">
        <Button type="submit" size="sm" disabled={saving || !title.trim()}>
          Uložit
        </Button>
        <Button
          type="button"
          variant="ghost"
          size="sm"
          disabled={saving}
          onClick={onCancel}
        >
          Zrušit
        </Button>
      </div>
    </form>
  );
}

/** Facts the users told Dalimil or he found on the internet, edited and deleted in place. */
export function MaterialsFacts({
  municipalityId,
  filters,
}: {
  municipalityId: string;
  filters: MaterialFilters;
}) {
  const { items, setItems, total, error } = useMaterials(
    municipalityId,
    ["manual", "question", "web"],
    filters,
  );
  const [editing, setEditing] = useState<string | null>(null);

  if (error) return <p className="text-destructive text-sm">{error}</p>;
  if (items === null) {
    return <p className="text-muted-foreground text-sm">Načítám…</p>;
  }
  if (items.length === 0) {
    return (
      <p className="text-muted-foreground text-sm">
        {filters.q || filters.year
          ? "Nic neodpovídá hledání."
          : "Zatím žádná fakta. Přibývají v rozhovoru s Dalimilem – z odpovědí na jeho otázky, z toho, co mu napíšete, a z toho, co najde na internetu."}
      </p>
    );
  }

  return (
    <div className="space-y-3">
      <ul aria-label="Fakta" className="divide-y">
        {items.map((fact) => (
          <li key={fact.id} className="py-2 text-sm">
            {editing === fact.id ? (
              <FactEditor
                municipalityId={municipalityId}
                fact={fact}
                onCancel={() => setEditing(null)}
                onSaved={(saved) => {
                  setItems((list) =>
                    (list ?? []).map((i) => (i.id === saved.id ? saved : i)),
                  );
                  setEditing(null);
                }}
              />
            ) : (
              <div className="flex flex-wrap items-start justify-between gap-x-4 gap-y-1">
                <div className="min-w-0 flex-1">
                  <p>
                    <span className="font-medium">{fact.title}</span>
                    {fact.date && (
                      <span className="text-muted-foreground ml-2 text-xs">
                        {czechDate(fact.date)}
                      </span>
                    )}
                  </p>
                  {fact.content && (
                    <p className="text-muted-foreground line-clamp-3 whitespace-pre-line">
                      {fact.content}
                    </p>
                  )}
                  {fact.sourceUrl && (
                    <p className="text-muted-foreground text-xs">
                      Z internetu:{" "}
                      <a
                        href={fact.sourceUrl}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="hover:text-foreground underline decoration-dotted underline-offset-2"
                      >
                        {hostOf(fact.sourceUrl)}
                      </a>
                    </p>
                  )}
                </div>
                <div className="flex items-center gap-1">
                  <Button
                    variant="ghost"
                    size="sm"
                    aria-label={`Upravit: ${fact.title}`}
                    onClick={() => setEditing(fact.id)}
                  >
                    Upravit
                  </Button>
                  <DeleteInPlace
                    name={fact.title}
                    onDelete={async () => {
                      const failed = await send(
                        `/api/municipalities/${municipalityId}/knowledge-items/${fact.id}`,
                        { method: "DELETE" },
                        "Fakt se nepodařilo smazat.",
                      );
                      if (!failed) {
                        setItems((list) =>
                          (list ?? []).filter((i) => i.id !== fact.id),
                        );
                      }
                      return failed;
                    }}
                  />
                </div>
              </div>
            )}
          </li>
        ))}
      </ul>
      <ShownOf shown={items.length} total={total} />
    </div>
  );
}
