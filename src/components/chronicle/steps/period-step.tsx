"use client";

import { useState } from "react";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import { Input } from "@/components/ui/input";

interface PeriodStepProps {
  year: number;
  period: string | null;
  onConfirm: (year: number, period: string | null) => void;
}

export function PeriodStep({ year, period, onConfirm }: PeriodStepProps) {
  const [selectedYear, setSelectedYear] = useState(year);
  const [selectedPeriod, setSelectedPeriod] = useState(period ?? "");

  return (
    <div className="space-y-6">
      <div>
        <h2 className="text-lg font-semibold">Vyberte období</h2>
        <p className="text-muted-foreground text-sm">
          Za jaké období chcete vygenerovat kronikářský záznam?
        </p>
      </div>

      <div className="grid gap-4 sm:grid-cols-2">
        <div className="space-y-2">
          <Label htmlFor="year">Rok</Label>
          <Input
            id="year"
            type="number"
            min={1900}
            max={new Date().getFullYear() + 1}
            value={selectedYear}
            onChange={(e) => setSelectedYear(Number(e.target.value))}
          />
        </div>
        <div className="space-y-2">
          <Label htmlFor="period">Období (nepovinné)</Label>
          <Input
            id="period"
            placeholder="např. 1. pololetí, jaro, leden..."
            value={selectedPeriod}
            onChange={(e) => setSelectedPeriod(e.target.value)}
          />
        </div>
      </div>

      <div className="flex justify-end">
        <Button onClick={() => onConfirm(selectedYear, selectedPeriod || null)}>
          Pokračovat
        </Button>
      </div>
    </div>
  );
}
