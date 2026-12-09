"use client";

import { useState } from "react";
import { AlertTriangle, Check, ChevronRight, Loader2 } from "lucide-react";
import { cn } from "@/lib/utils";
import { czechPlural, type ActivityItem } from "@/lib/activity";

function StateIcon({ state }: { state: ActivityItem["state"] }) {
  if (state === "running") {
    return (
      <Loader2
        aria-label="probíhá"
        className="text-primary size-3.5 shrink-0 animate-spin"
      />
    );
  }
  if (state === "failed") {
    return (
      <AlertTriangle
        aria-label="nepovedlo se"
        className="size-3.5 shrink-0 text-amber-600"
      />
    );
  }
  return (
    <Check aria-label="hotovo" className="size-3.5 shrink-0 text-emerald-700" />
  );
}

function Items({ items }: { items: ActivityItem[] }) {
  return (
    <ul className="border-border/70 ml-2 space-y-1 border-l pl-3 text-xs">
      {items.map((item) => (
        <li
          key={`${item.label} ${item.href ?? ""}`}
          className="flex items-baseline gap-1.5"
        >
          <span className="relative top-0.5">
            <StateIcon state={item.state} />
          </span>
          <span className="min-w-0">
            {item.href ? (
              <a
                href={item.href}
                target="_blank"
                rel="noopener noreferrer"
                className="text-foreground/80 hover:text-foreground underline decoration-dotted underline-offset-2"
              >
                {item.label}
              </a>
            ) : (
              <span className="text-foreground/80">{item.label}</span>
            )}
            {item.note && (
              <span className="text-muted-foreground ml-1.5">{item.note}</span>
            )}
          </span>
        </li>
      ))}
    </ul>
  );
}

/**
 * The sources and pages a tool goes through. While it runs, every item shows
 * live; afterwards one line ("… – 3 zdroje") that expands to the list.
 */
export function ActivityTrail({
  items,
  summary,
  live = false,
  failed = false,
}: {
  items: ActivityItem[];
  /** The tool's label: running while live, done afterwards. */
  summary: string;
  live?: boolean;
  /** The tool as a whole failed. */
  failed?: boolean;
}) {
  const [open, setOpen] = useState(false);

  if (live) {
    return (
      <div className="text-muted-foreground flex flex-col gap-1.5 text-sm">
        <div className="flex items-center gap-2">
          <Loader2 className="text-primary size-4 animate-spin" />
          <span>{summary}</span>
        </div>
        {items.length > 0 && <Items items={items} />}
      </div>
    );
  }

  return (
    <div className="text-muted-foreground flex flex-col gap-1.5 text-sm">
      <button
        type="button"
        aria-expanded={open}
        onClick={() => setOpen((o) => !o)}
        className="hover:text-foreground flex items-center gap-2 self-start text-left"
      >
        {failed ? (
          <AlertTriangle className="size-4 text-amber-600" />
        ) : (
          <Check className="size-4 text-emerald-700" />
        )}
        <span>
          {summary} – {czechPlural(items.length, "zdroj", "zdroje", "zdrojů")}
        </span>
        <ChevronRight
          aria-hidden
          className={cn("size-3.5 transition-transform", open && "rotate-90")}
        />
      </button>
      {open && <Items items={items} />}
    </div>
  );
}
