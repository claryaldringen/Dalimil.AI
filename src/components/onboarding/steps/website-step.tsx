"use client";

import { useState, useEffect } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Skeleton } from "@/components/ui/skeleton";
import { Globe, ArrowLeft, ArrowRight } from "lucide-react";

interface WebsiteStepProps {
  municipalityName: string;
  onConfirm: (url: string | null) => void;
  onBack: () => void;
  currentUrl: string | null;
}

export function WebsiteStep({
  municipalityName,
  onConfirm,
  onBack,
  currentUrl,
}: WebsiteStepProps) {
  const [url, setUrl] = useState(currentUrl ?? "");
  const shouldDetect = !currentUrl && !!municipalityName;
  const [isDetecting, setIsDetecting] = useState(shouldDetect);
  const [detected, setDetected] = useState(false);

  useEffect(() => {
    if (!shouldDetect) return;

    let cancelled = false;

    fetch("/api/onboarding/discover-website", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ municipalityName }),
    })
      .then((res) => res.json())
      .then((data) => {
        if (cancelled) return;
        if (data.websiteUrl) {
          setUrl(data.websiteUrl);
          setDetected(true);
        }
      })
      .catch(() => {})
      .finally(() => {
        if (!cancelled) setIsDetecting(false);
      });

    return () => {
      cancelled = true;
    };
  }, [shouldDetect, municipalityName]);

  return (
    <div className="space-y-6">
      <div className="space-y-2">
        <h2 className="text-xl font-semibold">Obecní web</h2>
        <p className="text-muted-foreground text-sm">
          {isDetecting
            ? "Hledáme web vaší obce..."
            : detected
              ? "Nalezli jsme web vaší obce. Můžete ho upravit nebo potvrdit."
              : "Zadejte URL adresu webových stránek vaší obce, nebo tento krok přeskočte."}
        </p>
      </div>

      {isDetecting ? (
        <div className="space-y-3">
          <Skeleton className="h-10 w-full" />
          <Skeleton className="h-4 w-2/3" />
        </div>
      ) : (
        <div className="space-y-4">
          <div className="relative">
            <Globe className="text-muted-foreground absolute top-1/2 left-3 h-4 w-4 -translate-y-1/2" />
            <Input
              placeholder="https://www.obec.cz"
              value={url}
              onChange={(e) => setUrl(e.target.value)}
              className="pl-9"
            />
          </div>
          {detected && (
            <p className="text-muted-foreground text-sm">
              Automaticky nalezeno
            </p>
          )}
        </div>
      )}

      <div className="flex justify-between">
        <Button variant="ghost" onClick={onBack}>
          <ArrowLeft className="mr-2 h-4 w-4" />
          Zpět
        </Button>
        <div className="flex gap-2">
          <Button variant="outline" onClick={() => onConfirm(null)}>
            Přeskočit
          </Button>
          <Button
            onClick={() => onConfirm(url || null)}
            disabled={isDetecting || !url}
          >
            Pokračovat
            <ArrowRight className="ml-2 h-4 w-4" />
          </Button>
        </div>
      </div>
    </div>
  );
}
