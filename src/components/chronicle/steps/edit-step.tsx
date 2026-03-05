"use client";

import { useState } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import { Loader2, Save } from "lucide-react";

interface EditStepProps {
  content: string;
  entryId: string;
  onSave: () => void;
  onBack: () => void;
}

export function EditStep({ content, entryId, onSave, onBack }: EditStepProps) {
  const [editedContent, setEditedContent] = useState(content);
  const [saving, setSaving] = useState(false);

  const handleSave = async () => {
    setSaving(true);
    try {
      await fetch(`/api/chronicle/entries/${entryId}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ content: editedContent }),
      });
      onSave();
    } catch {
      toast.error("Nepodařilo se uložit záznam");
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="space-y-6">
      <div>
        <h2 className="text-lg font-semibold">Úprava záznamu</h2>
        <p className="text-muted-foreground text-sm">
          Zkontrolujte a upravte vygenerovaný text. Po uložení bude záznam ve
          stavu &quot;koncept&quot;.
        </p>
      </div>

      <div className="space-y-2">
        <Label htmlFor="content">Text kroniky</Label>
        <textarea
          id="content"
          className="border-input bg-background ring-offset-background placeholder:text-muted-foreground focus-visible:ring-ring min-h-[400px] w-full rounded-md border px-3 py-2 text-sm focus-visible:ring-2 focus-visible:ring-offset-2 focus-visible:outline-none"
          value={editedContent}
          onChange={(e) => setEditedContent(e.target.value)}
        />
      </div>

      <div className="flex justify-between">
        <Button variant="outline" onClick={onBack}>
          Zpět
        </Button>
        <Button onClick={handleSave} disabled={saving}>
          {saving ? (
            <>
              <Loader2 className="mr-2 h-4 w-4 animate-spin" />
              Ukládám...
            </>
          ) : (
            <>
              <Save className="mr-2 h-4 w-4" />
              Uložit záznam
            </>
          )}
        </Button>
      </div>
    </div>
  );
}
