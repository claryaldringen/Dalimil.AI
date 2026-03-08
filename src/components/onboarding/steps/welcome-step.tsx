"use client";

import { Button } from "@/components/ui/button";
import { BookOpen } from "lucide-react";

interface WelcomeStepProps {
  onNext: () => void;
}

export function WelcomeStep({ onNext }: WelcomeStepProps) {
  return (
    <div className="flex flex-col items-center gap-6 py-8 text-center">
      <div className="bg-primary/10 flex h-16 w-16 items-center justify-center rounded-full">
        <BookOpen className="text-primary h-8 w-8" />
      </div>
      <div className="space-y-2">
        <h2 className="text-2xl font-semibold">Vítejte v Dalimil.AI</h2>
        <p className="text-muted-foreground mx-auto max-w-md">
          Než začnete psát kroniku, potřebujeme nastavit vaši obec. Průvodce vás
          provede identifikací obce, nalezením obecního webu a stažením
          základních informací.
        </p>
      </div>
      <Button size="lg" onClick={onNext}>
        Začít nastavení
      </Button>
    </div>
  );
}
