"use client";

import { useState, useEffect, useRef, useCallback } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Badge } from "@/components/ui/badge";
import { Skeleton } from "@/components/ui/skeleton";
import { Search, MapPin, ArrowLeft, LocateFixed } from "lucide-react";
import type { AresSearchResult } from "@/domain/services/ares-service";

interface MunicipalityStepProps {
  onSelect: (result: AresSearchResult) => void;
  onBack: () => void;
  selected: AresSearchResult | null;
}

export function MunicipalityStep({
  onSelect,
  onBack,
  selected,
}: MunicipalityStepProps) {
  const [query, setQuery] = useState(selected?.name ?? "");
  const [results, setResults] = useState<AresSearchResult[]>([]);
  const [isLoading, setIsLoading] = useState(false);
  const [geoDetecting, setGeoDetecting] = useState(false);
  const debounceRef = useRef<ReturnType<typeof setTimeout>>(undefined);
  const geoAttemptedRef = useRef(false);
  const geoDistrictRef = useRef<string | null>(null);

  const sortByDistrict = useCallback(
    (items: AresSearchResult[], district: string | null) => {
      if (!district) return items;
      const d = district.toLowerCase();
      return [...items].sort((a, b) => {
        const aMatch = a.district?.toLowerCase().includes(d) ? 0 : 1;
        const bMatch = b.district?.toLowerCase().includes(d) ? 0 : 1;
        return aMatch - bMatch;
      });
    },
    [],
  );

  const searchAres = useCallback(
    async (q: string, district?: string | null) => {
      setIsLoading(true);
      try {
        const res = await fetch(
          `/api/onboarding/ares-search?q=${encodeURIComponent(q)}`,
        );
        const data = await res.json();
        const sorted = sortByDistrict(
          data.results ?? [],
          district ?? geoDistrictRef.current,
        );
        setResults(sorted);
      } catch (err) {
        console.error("Failed to search ARES:", err);
        setResults([]);
      } finally {
        setIsLoading(false);
      }
    },
    [sortByDistrict],
  );

  // Auto-detect municipality from geolocation on mount
  useEffect(() => {
    if (geoAttemptedRef.current || selected || query) return;
    geoAttemptedRef.current = true;

    if (!navigator.geolocation) return;

    setGeoDetecting(true);
    navigator.geolocation.getCurrentPosition(
      async (position) => {
        try {
          const { latitude, longitude } = position.coords;
          const res = await fetch(
            `https://nominatim.openstreetmap.org/reverse?lat=${latitude}&lon=${longitude}&format=json&accept-language=cs&zoom=10`,
            { headers: { "User-Agent": "DalimilAI/1.0 (obecni-kronika)" } },
          );
          if (!res.ok) return;
          const data = await res.json();
          const city =
            data.address?.city ??
            data.address?.town ??
            data.address?.village ??
            data.address?.municipality;
          // Extract district (okres) for result ranking
          // Nominatim uses state_district for "okres X", county is "SO ORP X"
          const stateDistrict = data.address?.state_district as
            | string
            | undefined;
          const district = stateDistrict?.replace(/^okres\s+/i, "") ?? null;
          geoDistrictRef.current = district;

          if (city) {
            setQuery(city);
            await searchAres(city, district);
          }
        } catch {
          // Ignore geocoding errors
        } finally {
          setGeoDetecting(false);
        }
      },
      () => {
        setGeoDetecting(false);
      },
      { timeout: 5000 },
    );
  }, [selected, query, searchAres]);

  useEffect(() => {
    if (query.length < 2) {
      setResults([]);
      return;
    }

    clearTimeout(debounceRef.current);
    debounceRef.current = setTimeout(() => {
      void searchAres(query);
    }, 400);

    return () => clearTimeout(debounceRef.current);
  }, [query, searchAres]);

  return (
    <div className="space-y-6">
      <div className="space-y-2">
        <h2 className="text-xl font-semibold">Identifikace obce</h2>
        <p className="text-muted-foreground text-sm">
          Vyhledejte svou obec v registru ARES. Zadejte název obce.
        </p>
      </div>

      {geoDetecting && (
        <div className="text-muted-foreground flex items-center gap-2 text-sm">
          <LocateFixed className="h-4 w-4 animate-pulse" />
          Zjišťuji vaši polohu…
        </div>
      )}

      <div className="relative">
        <Search className="text-muted-foreground absolute top-1/2 left-3 h-4 w-4 -translate-y-1/2" />
        <Input
          placeholder="Zadejte název obce..."
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          className="pl-9"
        />
      </div>

      <div className="space-y-2">
        {isLoading && (
          <div className="space-y-3">
            {[1, 2, 3].map((i) => (
              <Skeleton key={i} className="h-20 w-full rounded-lg" />
            ))}
          </div>
        )}

        {!isLoading && results.length === 0 && query.length >= 2 && (
          <p className="text-muted-foreground py-4 text-center text-sm">
            Žádné výsledky pro &ldquo;{query}&rdquo;
          </p>
        )}

        {!isLoading &&
          results.map((result) => (
            <button
              key={result.ico}
              onClick={() => onSelect(result)}
              className="hover:bg-accent w-full rounded-lg border p-4 text-left transition-colors"
            >
              <div className="flex items-start justify-between gap-2">
                <div className="space-y-1">
                  <p className="font-medium">{result.name}</p>
                  {result.address && (
                    <p className="text-muted-foreground flex items-center gap-1 text-sm">
                      <MapPin className="h-3 w-3" />
                      {result.address}
                    </p>
                  )}
                </div>
                <Badge variant="secondary">IČO {result.ico}</Badge>
              </div>
              {(result.district || result.region) && (
                <div className="mt-2 flex gap-2">
                  {result.district && (
                    <Badge variant="outline">{result.district}</Badge>
                  )}
                  {result.region && (
                    <Badge variant="outline">{result.region}</Badge>
                  )}
                </div>
              )}
            </button>
          ))}
      </div>

      <div className="flex justify-start">
        <Button variant="ghost" onClick={onBack}>
          <ArrowLeft className="mr-2 h-4 w-4" />
          Zpět
        </Button>
      </div>
    </div>
  );
}
