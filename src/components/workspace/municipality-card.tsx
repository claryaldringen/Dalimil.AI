import { MapPin } from "lucide-react";

export interface SetupMunicipality {
  id: string;
  name: string;
  district: string | null;
  region: string | null;
  ico: string | null;
  websiteUrl: string | null;
}

function placeLine(m: SetupMunicipality): string {
  return [m.district ? `okres ${m.district}` : null, m.region]
    .filter(Boolean)
    .join(", ");
}

function displayUrl(url: string): string {
  return url.replace(/^https?:\/\//, "").replace(/\/$/, "");
}

/**
 * The municipality of the new chronicle, shown like the title page of the
 * chronicle. Empty until it is settled in the conversation.
 */
export function MunicipalityCard({
  municipality,
}: {
  municipality: SetupMunicipality | null;
}) {
  return (
    <div className="bg-desk flex h-full min-h-0 flex-col">
      <header className="flex h-[3.25rem] shrink-0 items-center border-b px-5">
        <h2 className="font-medium">Vaše obec</h2>
      </header>
      <div className="min-h-0 flex-1 overflow-y-auto px-4 py-6 sm:px-8">
        <div
          className="bg-page mx-auto w-full max-w-[34rem] rounded-sm border px-8 py-12 shadow-[0_1px_2px_rgba(27,36,48,0.06)] sm:px-12"
          aria-live="polite"
        >
          {municipality ? (
            <div className="text-center">
              <p className="font-serif text-3xl leading-tight font-semibold text-balance">
                {municipality.name}
              </p>
              {placeLine(municipality) && (
                <p className="text-muted-foreground mt-2">
                  {placeLine(municipality)}
                </p>
              )}
              <div className="mx-auto my-8 h-px w-16 bg-current opacity-15" />
              <dl className="mx-auto grid max-w-xs grid-cols-[auto_1fr] gap-x-4 gap-y-2 text-left text-sm">
                <dt className="text-muted-foreground">Web</dt>
                <dd className="min-w-0 truncate">
                  {municipality.websiteUrl ? (
                    <a
                      href={municipality.websiteUrl}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="text-primary underline-offset-4 hover:underline"
                    >
                      {displayUrl(municipality.websiteUrl)}
                    </a>
                  ) : (
                    <span className="text-muted-foreground">
                      zatím neuložený
                    </span>
                  )}
                </dd>
                {municipality.ico && (
                  <>
                    <dt className="text-muted-foreground">IČO</dt>
                    <dd className="tabular-nums">{municipality.ico}</dd>
                  </>
                )}
              </dl>
            </div>
          ) : (
            <div className="text-muted-foreground flex flex-col items-center gap-4 text-center">
              <MapPin className="size-6 opacity-60" aria-hidden />
              <p className="text-foreground font-medium">
                Obec zatím nevybrána
              </p>
              <p className="-mt-2 max-w-[22rem] leading-relaxed">
                Dalimil se v rozhovoru zeptá, pro kterou obec budete kroniku
                psát.
              </p>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
