"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import type { Municipality } from "@/domain/entities";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { AI_MODEL_OPTIONS } from "@/lib/constants";
import { ChmuStations, type ChmuStationsConfig } from "./chmu-stations";
import { displayUrl } from "./municipality-header";
import { MunicipalitySection } from "./municipality-section";
import {
  PublicSources,
  WebsiteStatus,
  type PublicSource,
} from "./municipality-sources";

type EditableKey = "websiteUrl" | "munipolisSlug" | "cisObce" | "nutsOkres";

async function patchMunicipality(
  municipalityId: string,
  data: Record<string, string>,
): Promise<
  { ok: true; municipality: Municipality } | { ok: false; error: string }
> {
  try {
    const res = await fetch(`/api/municipalities/${municipalityId}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(data),
    });
    const body = (await res.json()) as {
      municipality?: Municipality;
      error?: string;
    };
    if (res.ok && body.municipality) {
      return { ok: true, municipality: body.municipality };
    }
    return { ok: false, error: body.error ?? "Údaj se nepodařilo uložit." };
  } catch {
    return { ok: false, error: "Údaj se nepodařilo uložit. Zkuste to znovu." };
  }
}

/** A website typed without its scheme gets https://. */
function normalizeWebsite(value: string): string {
  const v = value.trim();
  return v && !/^https?:\/\//i.test(v) ? `https://${v}` : v;
}

/** A pasted Munipolis address becomes its slug. */
function normalizeMunipolis(value: string): string {
  const v = value.trim().toLowerCase();
  return v.match(/^(?:https?:\/\/)?([a-z0-9-]+)\.munipolis\.cz/)?.[1] ?? v;
}

/** A value shown as text with "Upravit"; edited and saved in place. */
function EditableField({
  municipalityId,
  field,
  label,
  initial,
  placeholder,
  hint,
  display = (v) => v,
  normalize = (v) => v.trim(),
  savedNote,
}: {
  municipalityId: string;
  field: EditableKey;
  label: string;
  initial: string | null;
  placeholder: string;
  hint: string;
  display?: (value: string) => string;
  normalize?: (value: string) => string;
  savedNote?: string;
}) {
  const router = useRouter();
  const [value, setValue] = useState(initial);
  const [draft, setDraft] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [note, setNote] = useState<string | null>(null);

  async function save() {
    if (draft === null) return;
    setSaving(true);
    setError(null);
    const result = await patchMunicipality(municipalityId, {
      [field]: normalize(draft),
    });
    setSaving(false);
    if (!result.ok) {
      setError(result.error);
      return;
    }
    const saved = result.municipality[field] ?? null;
    setNote(saved && saved !== value ? (savedNote ?? null) : null);
    setValue(saved);
    setDraft(null);
    router.refresh();
  }

  return (
    <div className="space-y-1.5">
      <p className="text-sm font-medium">{label}</p>
      {draft === null ? (
        <div className="flex min-w-0 items-center gap-2 text-sm">
          <span className={value ? "truncate" : "text-muted-foreground"}>
            {value ? display(value) : "Nevyplněno"}
          </span>
          <Button
            variant="ghost"
            size="sm"
            aria-label={`Upravit: ${label}`}
            onClick={() => {
              setDraft(value ?? "");
              setNote(null);
            }}
          >
            Upravit
          </Button>
        </div>
      ) : (
        <form
          className="flex flex-wrap items-center gap-2"
          onSubmit={(e) => {
            e.preventDefault();
            void save();
          }}
        >
          <Input
            aria-label={label}
            value={draft}
            placeholder={placeholder}
            onChange={(e) => setDraft(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Escape") {
                setDraft(null);
                setError(null);
              }
            }}
            className="max-w-sm"
            autoFocus
          />
          <Button type="submit" size="sm" disabled={saving}>
            Uložit
          </Button>
          <Button
            type="button"
            variant="ghost"
            size="sm"
            disabled={saving}
            onClick={() => {
              setDraft(null);
              setError(null);
            }}
          >
            Zrušit
          </Button>
        </form>
      )}
      {error ? (
        <p role="alert" className="text-destructive text-xs">
          {error}
        </p>
      ) : note ? (
        <p role="status" className="text-muted-foreground text-xs">
          {note}
        </p>
      ) : (
        <p className="text-muted-foreground text-xs">{hint}</p>
      )}
    </div>
  );
}

/** The model the municipality's chronicles are written with. */
function WritingModel({
  municipalityId,
  initial,
}: {
  municipalityId: string;
  initial: string;
}) {
  const [model, setModel] = useState(initial);
  return (
    <div className="space-y-1.5">
      <p id="writing-model-label" className="text-sm font-medium">
        Model pro psaní textu kroniky
      </p>
      <Select
        value={model}
        onValueChange={async (next) => {
          const previous = model;
          setModel(next);
          const result = await patchMunicipality(municipalityId, {
            aiModelId: next,
          });
          if (!result.ok) {
            setModel(previous);
            toast.error("Model se nepodařilo uložit. Zkuste to znovu.");
          }
        }}
      >
        <SelectTrigger
          aria-labelledby="writing-model-label"
          className="w-full max-w-sm"
        >
          <SelectValue />
        </SelectTrigger>
        <SelectContent>
          {AI_MODEL_OPTIONS.map((option) => (
            <SelectItem key={option.value} value={option.value}>
              {option.label}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
      <p className="text-muted-foreground text-xs">
        Tímto modelem Dalimil píše text kroniky.
      </p>
    </div>
  );
}

/**
 * The municipality's register data (read-only), the addresses and codes its
 * public data come from, the writing model and the ČHMÚ stations.
 */
export function MunicipalityData({
  municipality,
  defaultAiModelId,
  chmu,
  publicSources,
}: {
  municipality: Pick<
    Municipality,
    | "id"
    | "name"
    | "district"
    | "region"
    | "ico"
    | "websiteUrl"
    | "munipolisSlug"
    | "cisObce"
    | "nutsOkres"
    | "aiModelId"
  >;
  defaultAiModelId: string;
  chmu: ChmuStationsConfig;
  /** The public sources for the year, computed by the page. */
  publicSources: { year: number; sources: PublicSource[] };
}) {
  const m = municipality;
  const register: Array<[string, string | null]> = [
    ["Název", m.name],
    ["Okres", m.district],
    ["Kraj", m.region],
    ["IČO", m.ico],
  ];
  return (
    <MunicipalitySection id="data" title="Údaje o obci a psaní">
      <div className="space-y-6">
        <dl className="grid grid-cols-[auto_1fr] gap-x-6 gap-y-1 text-sm">
          {register.map(([label, value]) => (
            <div key={label} className="contents">
              <dt className="text-muted-foreground">{label}</dt>
              <dd>{value || "Neuvedeno"}</dd>
            </div>
          ))}
        </dl>
        <p className="text-muted-foreground -mt-4 text-xs">
          Údaje z registru ARES podle IČO obce.
        </p>

        <div id="sources" className="space-y-4">
          <EditableField
            municipalityId={m.id}
            field="websiteUrl"
            label="Web obce"
            initial={m.websiteUrl}
            placeholder="https://www.obec.cz"
            hint="Dalimil z webu čte zprávy a události obce."
            display={displayUrl}
            normalize={normalizeWebsite}
            savedNote="Uloženo. Dalimil si web obce přečte znovu."
          />
          <EditableField
            municipalityId={m.id}
            field="munipolisSlug"
            label="Profil obce na Munipolis"
            initial={m.munipolisSlug}
            placeholder="obecracice"
            hint="Začátek adresy profilu – u https://obecracice.munipolis.cz je to obecracice."
            display={(slug) => `${slug}.munipolis.cz`}
            normalize={normalizeMunipolis}
          />
          <div className="grid gap-4 sm:grid-cols-2">
            <EditableField
              municipalityId={m.id}
              field="cisObce"
              label="Kód obce ČSÚ"
              initial={m.cisObce}
              placeholder="např. 548111"
              hint="Šest číslic z volby.cz; podle něj se stahují volby a počet obyvatel."
            />
            <EditableField
              municipalityId={m.id}
              field="nutsOkres"
              label="Kód okresu (NUTS)"
              initial={m.nutsOkres}
              placeholder="např. CZ0633"
              hint="CZ a čtyři číslice, najdete ho na volby.cz."
              normalize={(v) => v.trim().toUpperCase()}
            />
          </div>
        </div>

        <PublicSources
          year={publicSources.year}
          sources={publicSources.sources}
        />
        <WebsiteStatus municipalityId={m.id} />

        <WritingModel
          municipalityId={m.id}
          initial={m.aiModelId?.trim() || defaultAiModelId}
        />

        <div className="space-y-2">
          <p className="text-sm font-medium">Stanice ČHMÚ</p>
          <p className="text-muted-foreground text-xs">
            Z nich Dalimil bere počasí a vodní stavy za rok kroniky.
          </p>
          <ChmuStations municipalityId={m.id} initial={chmu} />
        </div>
      </div>
    </MunicipalitySection>
  );
}
