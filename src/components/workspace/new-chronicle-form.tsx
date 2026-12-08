"use client";

import { useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { Loader2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { useChronicleList } from "./chronicle-list-context";
import { SidebarToggle } from "./app-sidebar";

function yearOptions(): number[] {
  const current = new Date().getFullYear();
  return Array.from({ length: 12 }, (_, i) => current - i);
}

/** Starting a chronicle: the year to write about, in the main panel. */
export function NewChronicleForm() {
  const router = useRouter();
  const { chronicles, refresh } = useChronicleList();
  const [year, setYear] = useState(() => new Date().getFullYear() - 1);
  const [creating, setCreating] = useState(false);

  const existing = chronicles.find((c) => c.year === year && !c.period);

  const handleSubmit = async () => {
    if (existing) {
      router.push(`/chronicle/${existing.id}`);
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
    } finally {
      setCreating(false);
    }
  };

  return (
    <div className="flex h-full flex-col">
      <div className="p-2 lg:hidden">
        <SidebarToggle />
      </div>
      <div className="mx-auto flex w-full max-w-md flex-1 flex-col justify-center px-6 pb-[10vh]">
        <h1 className="font-serif text-3xl font-semibold">Nová kronika</h1>
        <p className="text-muted-foreground mt-3 text-[17px] leading-relaxed">
          Vyberte rok, o kterém budete psát. Dalimil vám pak pomůže shromáždit
          podklady a sepsat text.
        </p>

        <div className="mt-6 space-y-2">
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

        <div className="mt-6 flex justify-end gap-2">
          <Button variant="ghost" asChild>
            <Link href="/">Zrušit</Link>
          </Button>
          <Button onClick={handleSubmit} disabled={creating}>
            {creating && <Loader2 className="animate-spin" />}
            {existing ? `Otevřít kroniku ${year}` : `Založit kroniku ${year}`}
          </Button>
        </div>
      </div>
    </div>
  );
}
