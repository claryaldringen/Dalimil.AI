"use client";

import { useEffect, useState, useCallback } from "react";
import { Header } from "@/components/layout/header";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Button } from "@/components/ui/button";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Skeleton } from "@/components/ui/skeleton";
import { Building2, Settings, Save } from "lucide-react";

interface MunicipalityData {
  id: string;
  name: string;
  region: string | null;
  district: string | null;
  ico: string | null;
  websiteUrl: string | null;
  aiModelId: string;
  aiConfig: Record<string, unknown> | null;
}

const AI_MODEL_OPTIONS = [
  {
    value: "anthropic:claude-sonnet-4-20250514",
    label: "Claude Sonnet 4 (doporučeno)",
  },
  {
    value: "anthropic:claude-haiku-4-5-20251001",
    label: "Claude Haiku 4.5 (rychlejší)",
  },
  {
    value: "openai:gpt-4o",
    label: "GPT-4o",
  },
  {
    value: "openai:gpt-4o-mini",
    label: "GPT-4o Mini (ekonomický)",
  },
] as const;

export default function MunicipalityPage() {
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [message, setMessage] = useState<{
    type: "success" | "error";
    text: string;
  } | null>(null);

  const [name, setName] = useState("");
  const [region, setRegion] = useState<string | null>(null);
  const [district, setDistrict] = useState<string | null>(null);
  const [ico, setIco] = useState<string | null>(null);
  const [websiteUrl, setWebsiteUrl] = useState("");
  const [aiModelId, setAiModelId] = useState(
    "anthropic:claude-sonnet-4-20250514",
  );

  const fetchMunicipality = useCallback(async () => {
    try {
      const res = await fetch("/api/municipality");
      if (!res.ok) {
        throw new Error("Nepodařilo se načíst údaje o obci");
      }
      const { municipality } = (await res.json()) as {
        municipality: MunicipalityData;
      };
      setName(municipality.name);
      setRegion(municipality.region);
      setDistrict(municipality.district);
      setIco(municipality.ico);
      setWebsiteUrl(municipality.websiteUrl ?? "");
      setAiModelId(
        municipality.aiModelId ?? "anthropic:claude-sonnet-4-20250514",
      );
    } catch {
      setMessage({
        type: "error",
        text: "Nepodařilo se načíst údaje o obci.",
      });
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void fetchMunicipality();
  }, [fetchMunicipality]);

  async function handleSave() {
    setSaving(true);
    setMessage(null);

    try {
      const res = await fetch("/api/municipality", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ name, websiteUrl, aiModelId }),
      });

      if (!res.ok) {
        const errorData = await res.json().catch(() => null);
        throw new Error(
          (errorData as { error?: string } | null)?.error ??
            "Nepodařilo se uložit změny",
        );
      }

      setMessage({ type: "success", text: "Uloženo!" });
      setTimeout(() => setMessage(null), 3000);
    } catch (err) {
      setMessage({
        type: "error",
        text:
          err instanceof Error ? err.message : "Nepodařilo se uložit změny.",
      });
    } finally {
      setSaving(false);
    }
  }

  return (
    <div>
      <Header title="Obec" description="Nastavení vaší obce" />
      <div className="p-6">
        {loading ? (
          <div className="space-y-6">
            <Card>
              <CardHeader>
                <Skeleton className="h-6 w-48" />
              </CardHeader>
              <CardContent className="space-y-4">
                <Skeleton className="h-10 w-full" />
                <Skeleton className="h-4 w-64" />
                <Skeleton className="h-4 w-56" />
                <Skeleton className="h-4 w-40" />
              </CardContent>
            </Card>
            <Card>
              <CardHeader>
                <Skeleton className="h-6 w-36" />
              </CardHeader>
              <CardContent className="space-y-4">
                <Skeleton className="h-10 w-full" />
                <Skeleton className="h-10 w-full" />
              </CardContent>
            </Card>
          </div>
        ) : (
          <div className="space-y-6">
            <Card>
              <CardHeader>
                <CardTitle className="flex items-center gap-2">
                  <Building2 className="h-5 w-5" />
                  Údaje o obci
                </CardTitle>
              </CardHeader>
              <CardContent className="space-y-4">
                <div className="space-y-2">
                  <Label htmlFor="name">Název obce</Label>
                  <Input
                    id="name"
                    value={name}
                    onChange={(e) => setName(e.target.value)}
                    placeholder="Název obce"
                  />
                </div>
                <div className="space-y-2">
                  <Label className="text-muted-foreground text-sm">
                    Region
                  </Label>
                  <p className="text-sm">{region ?? "Neuvedeno"}</p>
                </div>
                <div className="space-y-2">
                  <Label className="text-muted-foreground text-sm">Okres</Label>
                  <p className="text-sm">{district ?? "Neuvedeno"}</p>
                </div>
                <div className="space-y-2">
                  <Label className="text-muted-foreground text-sm">IČO</Label>
                  <p className="text-sm">{ico ?? "Neuvedeno"}</p>
                </div>
              </CardContent>
            </Card>

            <Card>
              <CardHeader>
                <CardTitle className="flex items-center gap-2">
                  <Settings className="h-5 w-5" />
                  Nastavení
                </CardTitle>
              </CardHeader>
              <CardContent className="space-y-4">
                <div className="space-y-2">
                  <Label htmlFor="websiteUrl">Web obce</Label>
                  <Input
                    id="websiteUrl"
                    type="url"
                    value={websiteUrl}
                    onChange={(e) => setWebsiteUrl(e.target.value)}
                    placeholder="https://www.obec.cz"
                  />
                </div>
                <div className="space-y-2">
                  <Label htmlFor="aiModelId">AI Model</Label>
                  <Select value={aiModelId} onValueChange={setAiModelId}>
                    <SelectTrigger id="aiModelId" className="w-full">
                      <SelectValue placeholder="Vyberte AI model" />
                    </SelectTrigger>
                    <SelectContent>
                      {AI_MODEL_OPTIONS.map((option) => (
                        <SelectItem key={option.value} value={option.value}>
                          {option.label}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </div>

                {message && (
                  <p
                    className={`text-sm ${
                      message.type === "success"
                        ? "text-green-600"
                        : "text-destructive"
                    }`}
                  >
                    {message.text}
                  </p>
                )}

                <Button onClick={handleSave} disabled={saving}>
                  <Save className="mr-2 h-4 w-4" />
                  {saving ? "Ukládám..." : "Uložit změny"}
                </Button>
              </CardContent>
            </Card>
          </div>
        )}
      </div>
    </div>
  );
}
