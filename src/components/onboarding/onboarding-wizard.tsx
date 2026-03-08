"use client";

import { useState, useCallback } from "react";
import { useRouter } from "next/navigation";
import { useSession } from "next-auth/react";
import { Card, CardContent } from "@/components/ui/card";
import { WelcomeStep } from "./steps/welcome-step";
import { MunicipalityStep } from "./steps/municipality-step";
import { WebsiteStep } from "./steps/website-step";
import { ScrapingStep } from "./steps/scraping-step";
import { SummaryStep } from "./steps/summary-step";
import type { AresSearchResult } from "@/domain/services/ares-service";
import type { ScrapedMunicipalityData } from "@/domain/services/website-discovery-service";

export type WizardStep =
  | "welcome"
  | "municipality"
  | "website"
  | "scraping"
  | "summary";

const STEPS: WizardStep[] = [
  "welcome",
  "municipality",
  "website",
  "scraping",
  "summary",
];

const STEP_LABELS: Record<WizardStep, string> = {
  welcome: "Vítejte",
  municipality: "Obec",
  website: "Web",
  scraping: "Data",
  summary: "Shrnutí",
};

export interface WizardData {
  municipality: AresSearchResult | null;
  websiteUrl: string | null;
  scrapedData: ScrapedMunicipalityData | null;
}

export function OnboardingWizard() {
  const _router = useRouter();
  const { update } = useSession();
  const [currentStep, setCurrentStep] = useState<WizardStep>("welcome");
  const [data, setData] = useState<WizardData>({
    municipality: null,
    websiteUrl: null,
    scrapedData: null,
  });

  const currentIndex = STEPS.indexOf(currentStep);

  const goNext = useCallback(() => {
    const nextIndex = currentIndex + 1;
    if (nextIndex < STEPS.length) {
      setCurrentStep(STEPS[nextIndex]);
    }
  }, [currentIndex]);

  const goBack = useCallback(() => {
    const prevIndex = currentIndex - 1;
    if (prevIndex >= 0) {
      setCurrentStep(STEPS[prevIndex]);
    }
  }, [currentIndex]);

  const setMunicipality = useCallback(
    (municipality: AresSearchResult) => {
      setData((prev) => ({ ...prev, municipality }));
      goNext();
    },
    [goNext],
  );

  const setWebsite = useCallback(
    (websiteUrl: string | null) => {
      setData((prev) => ({ ...prev, websiteUrl }));
      goNext();
    },
    [goNext],
  );

  const setScrapedData = useCallback(
    (scrapedData: ScrapedMunicipalityData | null) => {
      setData((prev) => ({ ...prev, scrapedData }));
      goNext();
    },
    [goNext],
  );

  const handleComplete = useCallback(async () => {
    await update({ onboardingCompleted: true });
    window.location.href = "/chronicle";
  }, [update]);

  return (
    <div className="space-y-6">
      {/* Step indicator */}
      <div className="flex items-center justify-center gap-2">
        {STEPS.map((step, index) => (
          <div key={step} className="flex items-center gap-2">
            <div
              className={`flex h-8 w-8 items-center justify-center rounded-full text-xs font-medium ${
                index < currentIndex
                  ? "bg-primary text-primary-foreground"
                  : index === currentIndex
                    ? "bg-primary text-primary-foreground"
                    : "bg-muted text-muted-foreground"
              }`}
            >
              {index < currentIndex ? "✓" : index + 1}
            </div>
            <span
              className={`hidden text-sm sm:inline ${
                index === currentIndex ? "font-medium" : "text-muted-foreground"
              }`}
            >
              {STEP_LABELS[step]}
            </span>
            {index < STEPS.length - 1 && (
              <div
                className={`h-px w-6 ${
                  index < currentIndex ? "bg-primary" : "bg-muted"
                }`}
              />
            )}
          </div>
        ))}
      </div>

      <Card>
        <CardContent className="pt-6">
          {currentStep === "welcome" && <WelcomeStep onNext={goNext} />}
          {currentStep === "municipality" && (
            <MunicipalityStep
              onSelect={setMunicipality}
              onBack={goBack}
              selected={data.municipality}
            />
          )}
          {currentStep === "website" && (
            <WebsiteStep
              municipalityName={data.municipality?.name ?? ""}
              onConfirm={setWebsite}
              onBack={goBack}
              currentUrl={data.websiteUrl}
            />
          )}
          {currentStep === "scraping" && (
            <ScrapingStep
              websiteUrl={data.websiteUrl}
              onComplete={setScrapedData}
              onBack={goBack}
            />
          )}
          {currentStep === "summary" && (
            <SummaryStep
              data={data}
              onComplete={handleComplete}
              onBack={goBack}
            />
          )}
        </CardContent>
      </Card>
    </div>
  );
}
