"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { Loader2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { useChronicleList } from "./chronicle-list-context";

function yearOptions(): number[] {
  const current = new Date().getFullYear();
  return Array.from({ length: 12 }, (_, i) => current - i);
}

export function NewChronicleDialog({
  open,
  onOpenChange,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  const router = useRouter();
  const { chronicles, refresh, setSidebarOpen } = useChronicleList();
  const [year, setYear] = useState(() => new Date().getFullYear() - 1);
  const [creating, setCreating] = useState(false);

  const existing = chronicles.find((c) => c.year === year && !c.period);

  const close = () => {
    onOpenChange(false);
    setSidebarOpen(false);
  };

  const handleSubmit = async () => {
    if (existing) {
      router.push(`/chronicle/${existing.id}`);
      close();
      return;
    }
    setCreating(true);
    try {
      const res = await fetch("/api/chronicle/entries", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ year }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        toast.error(data.error ?? "Kroniku se nepodařilo založit");
        return;
      }
      await refresh();
      router.push(`/chronicle/${data.entry.id}`);
      close();
    } finally {
      setCreating(false);
    }
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>Nová kronika</DialogTitle>
          <DialogDescription>
            Vyberte rok, o kterém budete psát. Dalimil vám pak pomůže shromáždit
            podklady a sepsat text.
          </DialogDescription>
        </DialogHeader>

        <div className="space-y-2">
          <label htmlFor="chronicle-year" className="text-sm font-medium">
            Rok
          </label>
          <Select
            value={String(year)}
            onValueChange={(v) => setYear(Number(v))}
          >
            <SelectTrigger id="chronicle-year" className="w-full">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {yearOptions().map((y) => (
                <SelectItem key={y} value={String(y)}>
                  {y}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
          {existing && (
            <p className="text-muted-foreground text-sm">
              Kroniku za rok {year} už máte rozepsanou.
            </p>
          )}
        </div>

        <DialogFooter>
          <Button variant="ghost" onClick={() => onOpenChange(false)}>
            Zrušit
          </Button>
          <Button onClick={handleSubmit} disabled={creating}>
            {creating && <Loader2 className="animate-spin" />}
            {existing ? `Otevřít kroniku ${year}` : `Založit kroniku ${year}`}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
