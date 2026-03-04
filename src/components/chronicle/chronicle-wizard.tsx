"use client";

import { useState, useCallback } from "react";
import { useRouter } from "next/navigation";
import { Card, CardContent } from "@/components/ui/card";
import { PeriodStep } from "./steps/period-step";
import { DataReviewStep } from "./steps/data-review-step";
import { GenerateStep } from "./steps/generate-step";
import { EditStep } from "./steps/edit-step";

export type WizardStep = "period" | "data" | "generate" | "edit";

const STEPS: WizardStep[] = ["period", "data", "generate", "edit"];

const STEP_LABELS: Record<WizardStep, string> = {
  period: "Období",
  data: "Data",
  generate: "Generování",
  edit: "Úpravy",
};

export interface ChronicleWizardData {
  year: number;
  period: string | null;
  selectedItemIds: string[];
  instructions: string;
  generatedContent: string | null;
  entryId: string | null;
}

export function ChronicleWizard() {
  const router = useRouter();
  const [currentStep, setCurrentStep] = useState<WizardStep>("period");
  const [data, setData] = useState<ChronicleWizardData>({
    year: new Date().getFullYear() - 1,
    period: null,
    selectedItemIds: [],
    instructions: "",
    generatedContent: null,
    entryId: null,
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

  const handlePeriodConfirm = useCallback(
    (year: number, period: string | null) => {
      setData((prev) => ({ ...prev, year, period }));
      goNext();
    },
    [goNext],
  );

  const handleDataConfirm = useCallback(
    (selectedItemIds: string[], instructions: string) => {
      setData((prev) => ({ ...prev, selectedItemIds, instructions }));
      goNext();
    },
    [goNext],
  );

  const handleGenerated = useCallback(
    (content: string, entryId: string) => {
      setData((prev) => ({
        ...prev,
        generatedContent: content,
        entryId,
      }));
      goNext();
    },
    [goNext],
  );

  const handleSave = useCallback(() => {
    router.push("/chronicle");
  }, [router]);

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
              {index < currentIndex ? "\u2713" : index + 1}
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
          {currentStep === "period" && (
            <PeriodStep
              year={data.year}
              period={data.period}
              onConfirm={handlePeriodConfirm}
            />
          )}
          {currentStep === "data" && (
            <DataReviewStep
              year={data.year}
              period={data.period}
              onConfirm={handleDataConfirm}
              onBack={goBack}
            />
          )}
          {currentStep === "generate" && (
            <GenerateStep
              data={data}
              onGenerated={handleGenerated}
              onBack={goBack}
            />
          )}
          {currentStep === "edit" && (
            <EditStep
              content={data.generatedContent ?? ""}
              entryId={data.entryId ?? ""}
              onSave={handleSave}
              onBack={goBack}
            />
          )}
        </CardContent>
      </Card>
    </div>
  );
}
