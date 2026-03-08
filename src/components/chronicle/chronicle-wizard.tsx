"use client";

import { useState, useCallback } from "react";
import { useRouter } from "next/navigation";
import { Card, CardContent } from "@/components/ui/card";
import { DataReviewStep } from "./steps/data-review-step";
import { GenerateStep, GENERATION_SESSION_KEY } from "./steps/generate-step";
import { EditStep } from "./steps/edit-step";

export type WizardStep = "data" | "generate" | "edit";

const STEPS: WizardStep[] = ["data", "generate", "edit"];

const STEP_LABELS: Record<WizardStep, string> = {
  data: "Data",
  generate: "Generování",
  edit: "Úpravy",
};

export type UvodSubsection = "world" | "national" | "regional" | "elections";

export interface ChronicleWizardData {
  year: number;
  selectedItemIds: string[];
  instructions: string;
  generatedContent: string | null;
  entryId: string | null;
  availableUvodSubsections: UvodSubsection[];
}

export function ChronicleWizard() {
  const router = useRouter();
  const [currentStep, setCurrentStep] = useState<WizardStep>(() => {
    if (
      typeof window !== "undefined" &&
      sessionStorage.getItem(GENERATION_SESSION_KEY)
    ) {
      return "generate";
    }
    return "data";
  });
  const [data, setData] = useState<ChronicleWizardData>({
    year: new Date().getFullYear() - 1,
    selectedItemIds: [],
    instructions: "",
    generatedContent: null,
    entryId: null,
    availableUvodSubsections: [],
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

  const handleDataConfirm = useCallback(
    (
      selectedItemIds: string[],
      instructions: string,
      year: number,
      availableUvodSubsections: UvodSubsection[],
    ) => {
      setData((prev) => ({
        ...prev,
        selectedItemIds,
        instructions,
        year,
        availableUvodSubsections,
      }));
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
                index <= currentIndex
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
          {currentStep === "data" && (
            <DataReviewStep year={data.year} onConfirm={handleDataConfirm} />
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
