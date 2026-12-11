"use client";

import { useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { CloudSun, Loader2, Search, Waves, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";

export interface WeatherStation {
  stationId: string;
  stationName: string;
}
export interface HydroStation extends WeatherStation {
  streamName: string;
}
export interface ChmuStationsConfig {
  weather: WeatherStation | null;
  hydro: HydroStation[];
}

type FoundStation = { id: string; name: string; streamName?: string };

/** Searches ČHMÚ stations by name as the user types. */
function StationSearch({
  municipalityId,
  type,
  placeholder,
  exclude = [],
  onPick,
  onCancel,
  autoFocus = false,
}: {
  municipalityId: string;
  autoFocus?: boolean;
  type: "meteo" | "hydro";
  placeholder: string;
  exclude?: string[];
  onPick: (station: FoundStation) => void;
  onCancel?: () => void;
}) {
  const [query, setQuery] = useState("");
  const [results, setResults] = useState<FoundStation[]>([]);
  const [searching, setSearching] = useState(false);
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);

  useEffect(() => () => clearTimeout(timer.current), []);

  function search(value: string) {
    setQuery(value);
    clearTimeout(timer.current);
    if (value.trim().length < 2) {
      setResults([]);
      setSearching(false);
      return;
    }
    setSearching(true);
    timer.current = setTimeout(async () => {
      try {
        const res = await fetch(
          `/api/municipalities/${municipalityId}/chmu-stations?type=${type}&query=${encodeURIComponent(value)}`,
        );
        if (res.ok) {
          const data = (await res.json()) as { stations: FoundStation[] };
          setResults(
            data.stations.filter((s) => !exclude.includes(s.id)).slice(0, 10),
          );
        }
      } finally {
        setSearching(false);
      }
    }, 300);
  }

  return (
    <div className="relative">
      <Search className="text-muted-foreground absolute top-2.5 left-2.5 size-4" />
      <Input
        aria-label={placeholder}
        placeholder={placeholder}
        value={query}
        onChange={(e) => search(e.target.value)}
        className="pl-9"
        autoFocus={autoFocus}
      />
      {searching && (
        <p className="text-muted-foreground mt-1 flex items-center gap-1 text-xs">
          <Loader2 className="size-3 animate-spin" />
          Hledám…
        </p>
      )}
      {results.length > 0 && (
        <ul className="bg-popover absolute z-10 mt-1 w-full rounded-md border shadow-md">
          {results.map((station) => (
            <li key={station.id}>
              <button
                type="button"
                className="hover:bg-accent w-full px-3 py-2 text-left text-sm"
                onClick={() => {
                  setQuery("");
                  setResults([]);
                  onPick(station);
                }}
              >
                {station.name}
                {station.streamName && (
                  <span className="text-muted-foreground ml-1">
                    ({station.streamName})
                  </span>
                )}
              </button>
            </li>
          ))}
        </ul>
      )}
      {onCancel && (
        <Button variant="ghost" size="sm" className="mt-1" onClick={onCancel}>
          Zrušit
        </Button>
      )}
    </div>
  );
}

/** The ČHMÚ weather station and water stations the chronicle draws on. */
export function ChmuStations({
  municipalityId,
  initial,
}: {
  municipalityId: string;
  initial: ChmuStationsConfig;
}) {
  const router = useRouter();
  const [weather, setWeather] = useState(initial.weather);
  const [hydro, setHydro] = useState(initial.hydro);
  const [changingWeather, setChangingWeather] = useState(!initial.weather);
  const [addingHydro, setAddingHydro] = useState(false);

  /**
   * Saves the station or stations; the page then shows again which public
   * data applies (the water levels need a water station).
   */
  async function save(
    type: "chmu_weather" | "chmu_hydro",
    config: Record<string, unknown>,
  ): Promise<boolean> {
    try {
      const res = await fetch(
        `/api/municipalities/${municipalityId}/chmu-config`,
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ type, config }),
        },
      );
      if (!res.ok) throw new Error(String(res.status));
      router.refresh();
      return true;
    } catch {
      toast.error("Stanici se nepodařilo uložit. Zkuste to prosím znovu.");
      return false;
    }
  }

  return (
    <div className="space-y-5">
      <div className="space-y-2">
        <p className="flex items-center gap-1.5 text-sm font-medium">
          <CloudSun className="size-4" aria-hidden />
          Meteorologická stanice
        </p>
        {weather && !changingWeather ? (
          <div className="flex items-center gap-2 text-sm">
            <span>{weather.stationName}</span>
            <Button
              variant="outline"
              size="sm"
              onClick={() => setChangingWeather(true)}
            >
              Změnit
            </Button>
          </div>
        ) : (
          <StationSearch
            municipalityId={municipalityId}
            type="meteo"
            placeholder="Hledat meteorologickou stanici podle názvu"
            onPick={async (station) => {
              const next = { stationId: station.id, stationName: station.name };
              if (await save("chmu_weather", next)) {
                setWeather(next);
                setChangingWeather(false);
              }
            }}
            onCancel={weather ? () => setChangingWeather(false) : undefined}
            autoFocus={Boolean(weather)}
          />
        )}
      </div>

      <div className="space-y-2">
        <p className="flex items-center gap-1.5 text-sm font-medium">
          <Waves className="size-4" aria-hidden />
          Hydrologické stanice
        </p>
        {hydro.length > 0 && (
          <ul className="space-y-1">
            {hydro.map((station) => (
              <li
                key={station.stationId}
                className="bg-muted flex items-center justify-between rounded px-3 py-1.5 text-sm"
              >
                <span>
                  {station.stationName}
                  <span className="text-muted-foreground ml-1">
                    ({station.streamName})
                  </span>
                </span>
                <button
                  type="button"
                  aria-label={`Odebrat stanici ${station.stationName}`}
                  className="text-muted-foreground hover:text-foreground"
                  onClick={async () => {
                    const next = hydro.filter(
                      (s) => s.stationId !== station.stationId,
                    );
                    if (await save("chmu_hydro", { stations: next })) {
                      setHydro(next);
                    }
                  }}
                >
                  <X className="size-3.5" />
                </button>
              </li>
            ))}
          </ul>
        )}
        {addingHydro ? (
          <StationSearch
            municipalityId={municipalityId}
            type="hydro"
            placeholder="Hledat stanici podle názvu nebo toku"
            exclude={hydro.map((s) => s.stationId)}
            onPick={async (station) => {
              const next = [
                ...hydro,
                {
                  stationId: station.id,
                  stationName: station.name,
                  streamName: station.streamName ?? "",
                },
              ];
              if (await save("chmu_hydro", { stations: next })) {
                setHydro(next);
                setAddingHydro(false);
              }
            }}
            onCancel={() => setAddingHydro(false)}
            autoFocus
          />
        ) : (
          <Button
            variant="outline"
            size="sm"
            onClick={() => setAddingHydro(true)}
          >
            <Search />
            Přidat stanici
          </Button>
        )}
      </div>
    </div>
  );
}
