"use client";

import { useEffect, useState, useCallback } from "react";
import { toast } from "sonner";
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
import { Building2, Settings, Save, KeyRound } from "lucide-react";
import { DEFAULT_AI_MODEL_ID, AI_MODEL_OPTIONS } from "@/lib/constants";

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

export default function MunicipalityPage() {
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [currentPassword, setCurrentPassword] = useState("");
  const [newPassword, setNewPassword] = useState("");
  const [changingPassword, setChangingPassword] = useState(false);

  const [name, setName] = useState("");
  const [region, setRegion] = useState<string | null>(null);
  const [district, setDistrict] = useState<string | null>(null);
  const [ico, setIco] = useState<string | null>(null);
  const [websiteUrl, setWebsiteUrl] = useState("");
  const [aiModelId, setAiModelId] = useState(DEFAULT_AI_MODEL_ID);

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
      setAiModelId(municipality.aiModelId ?? DEFAULT_AI_MODEL_ID);
    } catch {
      toast.error("Nepodařilo se načíst údaje o obci.");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void fetchMunicipality();
  }, [fetchMunicipality]);

  async function handleSave() {
    setSaving(true);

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

      toast.success("Uloženo!");
    } catch (err) {
      toast.error(
        err instanceof Error ? err.message : "Nepodařilo se uložit změny.",
      );
    } finally {
      setSaving(false);
    }
  }

  async function handleChangePassword() {
    if (newPassword.length < 8) {
      toast.error("Nové heslo musí mít alespoň 8 znaků");
      return;
    }
    setChangingPassword(true);
    try {
      const res = await fetch("/api/auth/change-password", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ currentPassword, newPassword }),
      });
      if (!res.ok) {
        const data = await res.json().catch(() => null);
        throw new Error(
          (data as { error?: string } | null)?.error ?? "Změna hesla selhala",
        );
      }
      toast.success("Heslo změněno");
      setCurrentPassword("");
      setNewPassword("");
    } catch (err) {
      toast.error(
        err instanceof Error ? err.message : "Nepodařilo se změnit heslo",
      );
    } finally {
      setChangingPassword(false);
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

                <Button onClick={handleSave} disabled={saving}>
                  <Save className="mr-2 h-4 w-4" />
                  {saving ? "Ukládám..." : "Uložit změny"}
                </Button>
              </CardContent>
            </Card>
            <Card>
              <CardHeader>
                <CardTitle className="flex items-center gap-2">
                  <KeyRound className="h-5 w-5" />
                  Změna hesla
                </CardTitle>
              </CardHeader>
              <CardContent className="space-y-4">
                <div className="space-y-2">
                  <Label htmlFor="currentPassword">Aktuální heslo</Label>
                  <Input
                    id="currentPassword"
                    type="password"
                    value={currentPassword}
                    onChange={(e) => setCurrentPassword(e.target.value)}
                  />
                </div>
                <div className="space-y-2">
                  <Label htmlFor="newPassword">Nové heslo</Label>
                  <Input
                    id="newPassword"
                    type="password"
                    value={newPassword}
                    onChange={(e) => setNewPassword(e.target.value)}
                    placeholder="Alespoň 8 znaků"
                  />
                </div>
                <Button
                  onClick={handleChangePassword}
                  disabled={
                    changingPassword || !currentPassword || !newPassword
                  }
                  variant="outline"
                >
                  <KeyRound className="mr-2 h-4 w-4" />
                  {changingPassword ? "Měním heslo..." : "Změnit heslo"}
                </Button>
              </CardContent>
            </Card>
          </div>
        )}
      </div>
    </div>
  );
}
