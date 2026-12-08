"use client";

import { useState } from "react";
import { ChevronRight } from "lucide-react";
import type { TemplateDescription } from "@/application/chronicle/template";
import { czechPlural } from "@/lib/activity";
import { cn } from "@/lib/utils";
import { MunicipalitySection } from "./municipality-section";

/**
 * The municipality's chronicle template, read-only: one line that expands to
 * the chapters and the style. It changes only in a conversation.
 */
export function TemplateView({
  template,
  style,
}: {
  template: TemplateDescription;
  /** The style in words ("Tón: úřední; Osoba: třetí"), or "". */
  style: string;
}) {
  const [open, setOpen] = useState(false);
  const chapters = czechPlural(
    template.chapters.length,
    "kapitola",
    "kapitoly",
    "kapitol",
  );
  const summary = template.isDefault
    ? `Výchozí kapitoly (${chapters})`
    : style
      ? `${chapters}, ${style}`
      : chapters;

  return (
    <MunicipalitySection id="template" title="Vzor kroniky">
      <button
        type="button"
        aria-expanded={open}
        aria-controls="template-detail"
        onClick={() => setOpen((v) => !v)}
        className="hover:text-foreground -mx-2 flex w-full min-w-0 items-center gap-1.5 rounded-md px-2 py-1 text-left text-sm"
      >
        <ChevronRight
          className={cn(
            "size-4 shrink-0 transition-transform motion-reduce:transition-none",
            open && "rotate-90",
          )}
          aria-hidden
        />
        <span className="truncate">{summary}</span>
      </button>
      {open && (
        <div id="template-detail" className="mt-3 space-y-3 text-sm">
          <ol className="list-decimal space-y-2 pl-6">
            {template.chapters.map((chapter) => (
              <li key={chapter.name}>
                <span className="font-medium">{chapter.name}</span>
                {chapter.description && (
                  <p className="text-muted-foreground">{chapter.description}</p>
                )}
                {chapter.children.length > 0 && (
                  <ul className="mt-1 list-disc space-y-1 pl-5">
                    {chapter.children.map((child) => (
                      <li key={child.name}>
                        {child.name}
                        {child.description && (
                          <span className="text-muted-foreground">
                            {" "}
                            – {child.description}
                          </span>
                        )}
                      </li>
                    ))}
                  </ul>
                )}
              </li>
            ))}
          </ol>
          {style && <p>Styl: {style}</p>}
        </div>
      )}
      <p className="text-muted-foreground mt-2 text-xs">
        {template.isDefault
          ? "Obec zatím nemá vlastní vzor. Vznikne v rozhovoru s Dalimilem, třeba podle starší kroniky."
          : "Vzor se mění v rozhovoru s Dalimilem – stačí mu napsat, co chcete jinak."}
      </p>
    </MunicipalitySection>
  );
}
