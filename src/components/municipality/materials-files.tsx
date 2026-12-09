"use client";

import { useEffect, useMemo, useState } from "react";
import { FileText, Link2, Loader2 } from "lucide-react";
import { czechPlural } from "@/lib/activity";
import {
  DeleteInPlace,
  ShownOf,
  czechDate,
  send,
  useMaterials,
  type MaterialFilters,
  type MaterialItem,
} from "./materials-shared";
import { displayUrl } from "./municipality-header";
import { OLDER_CHRONICLE_DOCUMENT_TYPE } from "@/domain/entities";

interface UploadRow {
  id: string;
  fileName: string;
  status: "processing" | "completed" | "failed";
  itemsCreated: number;
  documentType?: string | null;
  errorMessage: string | null;
  createdAt: string;
}

/** Materials from one link (or one note without a link). */
interface LinkGroup {
  key: string;
  label: string;
  href: string | null;
  items: MaterialItem[];
}

const materials = (n: number) =>
  czechPlural(n, "podklad", "podklady", "podkladů");

/** Groups external materials by the page they were read from. */
function groupByLink(items: MaterialItem[]): LinkGroup[] {
  const groups = new Map<string, LinkGroup>();
  for (const item of items) {
    const from = item.metadata?.extractedFrom;
    const href = (typeof from === "string" && from) || item.sourceUrl;
    const key = href ?? `item:${item.id}`;
    const group = groups.get(key) ?? {
      key,
      label: href ? displayUrl(href) : item.title,
      href,
      items: [],
    };
    group.items.push(item);
    groups.set(key, group);
  }
  return [...groups.values()];
}

function FileState({ upload }: { upload: UploadRow }) {
  if (upload.status === "processing") {
    return (
      <span className="text-muted-foreground inline-flex items-center gap-1">
        <Loader2 className="size-3 animate-spin" aria-hidden />
        Čte se…
      </span>
    );
  }
  if (upload.status === "failed") {
    return (
      <span className="text-destructive">
        Nepodařilo se přečíst{upload.errorMessage && `: ${upload.errorMessage}`}
      </span>
    );
  }
  if (upload.documentType === OLDER_CHRONICLE_DOCUMENT_TYPE) {
    return (
      <span className="text-muted-foreground">
        Starší kronika – podle ní je vzor kroniky
        {upload.itemsCreated > 0 && `, ${materials(upload.itemsCreated)}`}
      </span>
    );
  }
  return (
    <span className="text-muted-foreground">
      {materials(upload.itemsCreated)}
    </span>
  );
}

/** Files the users attached and links they gave, with what came of them. */
export function MaterialsFiles({
  municipalityId,
  filters,
}: {
  municipalityId: string;
  filters: MaterialFilters;
}) {
  const [uploads, setUploads] = useState<UploadRow[] | null>(null);
  const links = useMaterials(municipalityId, ["external"], filters);

  useEffect(() => {
    let current = true;
    fetch(`/api/municipalities/${municipalityId}/uploads`)
      .then((res) => (res.ok ? res.json() : { uploads: [] }))
      .then((body: { uploads?: UploadRow[] }) => {
        if (current) setUploads(body.uploads ?? []);
      })
      .catch(() => current && setUploads([]));
    return () => {
      current = false;
    };
  }, [municipalityId]);

  // A file has no year of its own; the text search looks at its name.
  const q = filters.q.toLocaleLowerCase("cs");
  const files = (uploads ?? []).filter(
    (u) => !q || u.fileName.toLocaleLowerCase("cs").includes(q),
  );
  const groups = useMemo(() => groupByLink(links.items ?? []), [links.items]);

  if (uploads === null || links.items === null) {
    return <p className="text-muted-foreground text-sm">Načítám…</p>;
  }
  if (files.length === 0 && groups.length === 0) {
    return (
      <p className="text-muted-foreground text-sm">
        {q || filters.year
          ? "Nic neodpovídá hledání."
          : "Zatím žádné soubory ani odkazy. Přiložte je v rozhovoru s Dalimilem (sponka) nebo mu pošlete odkaz."}
      </p>
    );
  }

  return (
    <div className="space-y-3">
      <ul aria-label="Soubory a odkazy" className="divide-y">
        {files.map((upload) => (
          <li
            key={upload.id}
            className="flex flex-wrap items-center justify-between gap-x-4 gap-y-1 py-2 text-sm"
          >
            <div className="flex min-w-0 items-center gap-2">
              <FileText
                className="text-muted-foreground size-4 shrink-0"
                aria-hidden
              />
              <span className="truncate">{upload.fileName}</span>
              <FileState upload={upload} />
              <span className="text-muted-foreground text-xs">
                {czechDate(upload.createdAt)}
              </span>
            </div>
            <DeleteInPlace
              name={upload.fileName}
              detail={
                upload.itemsCreated > 0
                  ? `Smaže se i ${materials(upload.itemsCreated)} z něj.`
                  : undefined
              }
              onDelete={async () => {
                const failed = await send(
                  `/api/municipalities/${municipalityId}/uploads/${upload.id}`,
                  { method: "DELETE" },
                  "Soubor se nepodařilo smazat.",
                );
                if (!failed) {
                  setUploads((list) =>
                    (list ?? []).filter((u) => u.id !== upload.id),
                  );
                }
                return failed;
              }}
            />
          </li>
        ))}
        {groups.map((group) => (
          <li
            key={group.key}
            className="flex flex-wrap items-center justify-between gap-x-4 gap-y-1 py-2 text-sm"
          >
            <div className="flex min-w-0 items-center gap-2">
              <Link2
                className="text-muted-foreground size-4 shrink-0"
                aria-hidden
              />
              {group.href ? (
                <a
                  href={group.href}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="truncate underline-offset-2 hover:underline"
                >
                  {group.label}
                </a>
              ) : (
                <span className="truncate">{group.label}</span>
              )}
              <span className="text-muted-foreground">
                {materials(group.items.length)}
              </span>
            </div>
            <DeleteInPlace
              name={group.label}
              detail={`Smaže se i ${materials(group.items.length)} z něj.`}
              onDelete={async () => {
                const ids = group.items.map((i) => i.id);
                const failed = await send(
                  `/api/municipalities/${municipalityId}/knowledge-items`,
                  {
                    method: "DELETE",
                    headers: { "Content-Type": "application/json" },
                    body: JSON.stringify({ ids }),
                  },
                  "Odkaz se nepodařilo smazat.",
                );
                if (!failed) {
                  links.setItems((list) =>
                    (list ?? []).filter((i) => !ids.includes(i.id)),
                  );
                }
                return failed;
              }}
            />
          </li>
        ))}
      </ul>
      <ShownOf shown={links.items.length} total={links.total} />
    </div>
  );
}
