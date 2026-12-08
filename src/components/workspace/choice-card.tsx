"use client";

import { useState } from "react";
import { Check } from "lucide-react";
import { Button } from "@/components/ui/button";
import type { OfferChoicesInput } from "@/lib/chat-parts";

/**
 * Dalimil's question with a few fixed answers. Open: one button per option.
 * Answered: the chosen option with a check. Abandoned (the user wrote
 * something else instead): the options greyed out, without an answer.
 */
export function ChoiceCard({
  question,
  options,
  state,
  chosenId,
  onChoose,
}: OfferChoicesInput & {
  state: "open" | "answered" | "abandoned";
  chosenId?: string;
  onChoose?: (id: string) => void;
}) {
  const [picked, setPicked] = useState<string | null>(null);
  const chosen = options.find((o) => o.id === chosenId);

  return (
    <div className="bg-background max-w-md rounded-xl border px-4 py-3.5 shadow-xs">
      {question && (
        <p className="font-serif text-lg leading-snug font-semibold">
          {question}
        </p>
      )}
      {state === "open" ? (
        <div className="mt-3 flex flex-wrap gap-2">
          {options.map((o) => (
            <Button
              key={o.id}
              size="sm"
              variant={picked === o.id ? "default" : "outline"}
              disabled={picked !== null}
              onClick={() => {
                setPicked(o.id);
                onChoose?.(o.id);
              }}
            >
              {o.label}
            </Button>
          ))}
        </div>
      ) : state === "answered" ? (
        <p className="mt-2 flex items-center gap-1.5 text-sm">
          <Check className="text-primary size-4" aria-hidden />
          {chosen?.label ?? chosenId}
        </p>
      ) : (
        <div className="mt-3">
          <div className="flex flex-wrap gap-2" aria-hidden>
            {options.map((o) => (
              <span
                key={o.id}
                className="text-muted-foreground/70 rounded-md border border-dashed px-2.5 py-1 text-sm"
              >
                {o.label}
              </span>
            ))}
          </div>
          <p className="text-muted-foreground mt-2 text-sm">Bez odpovědi</p>
        </div>
      )}
    </div>
  );
}
