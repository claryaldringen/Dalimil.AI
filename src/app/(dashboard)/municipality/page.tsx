"use client";

import { useEffect, useReducer, useState, useCallback, useRef } from "react";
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
import { ProgressBar } from "@/components/ui/progress-bar";
import { Separator } from "@/components/ui/separator";
import { Skeleton } from "@/components/ui/skeleton";
import {
  Building2,
  Settings,
  Save,
  KeyRound,
  BookOpen,
  Upload,
  Trash2,
  Check,
  ChevronDown,
  ChevronRight,
  FileText,
  Brain,
  Loader2,
  AlertCircle,
  CloudSun,
  Waves,
  X,
  Search,
  Download,
} from "lucide-react";
import { Prism as SyntaxHighlighter } from "react-syntax-highlighter";
import { oneDark } from "react-syntax-highlighter/dist/esm/styles/prism";
import { DEFAULT_WRITING_MODEL_ID, AI_MODEL_OPTIONS } from "@/lib/constants";

function formatJsonForDisplay(raw: string | null): string {
  if (!raw) return "";
  try {
    return JSON.stringify(JSON.parse(raw), null, 2);
  } catch {
    return raw;
  }
}

const STYLE_STEP_LABELS: Record<string, string> = {
  extracting: "Extrahuji text z dokumentu",
  sections: "Rozpoznávám sekce kroniky",
  analyzing: "Analyzuji kronikářský styl",
  merging: "Sjednocuji stylové profily",
  saving: "Ukládám profil",
};

function getStyleStepLabel(
  step: string | null,
  detail: string | null,
): string | null {
  if (!step) return null;
  const base = STYLE_STEP_LABELS[step] ?? step;
  if (step === "analyzing" && detail) {
    const [cur, tot] = detail.split("/");
    if (tot && Number(tot) > 1) return `${base} (část ${cur} z ${tot})`;
  }
  if (step === "sections" && detail) {
    return detail === "enriching"
      ? "Obohacuji sekce popisky a klíčovými výrazy"
      : base;
  }
  return base;
}

function getStyleTargetProgress(
  step: string | null,
  detail: string | null,
): number {
  if (!step) return 0;
  switch (step) {
    case "extracting":
      return 5;
    case "sections":
      return detail === "enriching" ? 18 : 10;
    case "analyzing": {
      if (!detail) return 25;
      const [cur, tot] = detail.split("/").map(Number);
      if (!tot || tot < 1) return 25;
      const sliceSize = 50 / tot;
      return Math.round(20 + (cur - 1) * sliceSize + sliceSize * 0.1);
    }
    case "merging":
      return 78;
    case "saving":
      return 93;
    case "error":
      return 100;
    default:
      return 5;
  }
}

type CreepAction =
  | { type: "reset"; target: number }
  | { type: "tick"; ceiling: number };

function creepReducer(state: number, action: CreepAction): number {
  switch (action.type) {
    case "reset":
      return action.target;
    case "tick": {
      if (state >= action.ceiling) return state;
      const remaining = action.ceiling - state;
      const step = Math.max(0.1, remaining * 0.05);
      return Math.min(state + step, action.ceiling);
    }
  }
}

function useCreepingProgress(target: number, active: boolean): number {
  const [display, dispatch] = useReducer(creepReducer, target);

  useEffect(() => {
    dispatch({ type: "reset", target });
  }, [target]);

  useEffect(() => {
    if (!active || target >= 100) return;

    const ceiling = Math.min(target + 20, 98);
    const interval = setInterval(() => {
      dispatch({ type: "tick", ceiling });
    }, 200);

    return () => clearInterval(interval);
  }, [target, active]);

  return Math.round(display);
}

interface MunicipalityData {
  id: string;
  name: string;
  region: string | null;
  district: string | null;
  ico: string | null;
  cisObce: string | null;
  nutsOkres: string | null;
  websiteUrl: string | null;
  munipolisSlug: string | null;
  aiModelId: string | null;
  aiConfig: Record<string, unknown> | null;
  chronicleStyleText: string | null;
  styleProcessingStep: string | null;
  styleProcessingDetail: string | null;
  contextDiscoveryStep: string | null;
  contextDiscoveryDetail: string | null;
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
  const [cisObce, setCisObce] = useState("");
  const [nutsOkres, setNutsOkres] = useState("");
  const [contextStep, setContextStep] = useState<string | null>(null);
  const [contextDetail, setContextDetail] = useState<string | null>(null);
  const [websiteUrl, setWebsiteUrl] = useState("");
  const [munipolisSlug, setMunipolisSlug] = useState("");
  const [aiModelId, setAiModelId] = useState<string>(DEFAULT_WRITING_MODEL_ID);
  const [hasStyleReference, setHasStyleReference] = useState(false);
  const [chronicleStyleText, setChronicleStyleText] = useState<string | null>(
    null,
  );
  const [showStyleProfile, setShowStyleProfile] = useState(false);
  const [styleStep, setStyleStep] = useState<string | null>(null);
  const [styleDetail, setStyleDetail] = useState<string | null>(null);
  const [uploading, setUploading] = useState(false);
  const [removingStyle, setRemovingStyle] = useState(false);
  const fileInputRef = useRef<HTMLInputElement>(null);

  // CHMU state
  const [meteoStation, setMeteoStation] = useState<{
    id: string;
    name: string;
  } | null>(null);
  const [hydroStations, setHydroStations] = useState<
    { stationId: string; stationName: string; streamName: string }[]
  >([]);
  const [meteoQuery, setMeteoQuery] = useState("");
  const [hydroQuery, setHydroQuery] = useState("");
  const [meteoResults, setMeteoResults] = useState<
    { id: string; name: string }[]
  >([]);
  const [hydroResults, setHydroResults] = useState<
    { id: string; name: string; streamName: string }[]
  >([]);
  const [searchingMeteo, setSearchingMeteo] = useState(false);
  const [searchingHydro, setSearchingHydro] = useState(false);
  const [fetchYear, setFetchYear] = useState(new Date().getFullYear() - 1);
  const [fetchingWeather, setFetchingWeather] = useState(false);
  const [fetchingHydro, setFetchingHydro] = useState(false);
  const [chmuLastWeatherFetch, setChmuLastWeatherFetch] = useState<
    string | null
  >(null);
  const [chmuLastHydroFetch, setChmuLastHydroFetch] = useState<string | null>(
    null,
  );
  const [showMeteoSearch, setShowMeteoSearch] = useState(false);
  const [showHydroSearch, setShowHydroSearch] = useState(false);
  const meteoTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const hydroTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const isStyleProcessing = !!styleStep && styleStep !== "error";
  const styleTarget = getStyleTargetProgress(styleStep, styleDetail);
  const animatedProgress = useCreepingProgress(styleTarget, isStyleProcessing);
  const stepLabel = getStyleStepLabel(styleStep, styleDetail);

  const isContextDiscovering = !!contextStep && contextStep !== "error";
  const contextTarget =
    contextStep === "fetching"
      ? 30
      : contextStep === "analyzing"
        ? 65
        : contextStep === "saving"
          ? 90
          : 0;
  const contextAnimatedProgress = useCreepingProgress(
    contextTarget,
    isContextDiscovering,
  );
  const contextStepLabel =
    contextStep === "fetching"
      ? `Stahuji data z Wikipedie${contextDetail ? ` — ${contextDetail}` : ""}`
      : contextStep === "analyzing"
        ? `Analyzuji kontext${contextDetail ? ` — ${contextDetail}` : ""}`
        : contextStep === "saving"
          ? "Ukládám výsledky…"
          : contextStep === "error"
            ? `Chyba: ${contextDetail ?? "Neznámá chyba"}`
            : "Připravuji…";

  const fetchMunicipality = useCallback(async () => {
    try {
      const res = await fetch("/api/municipality");
      if (!res.ok) {
        throw new Error("Nepodařilo se načíst údaje o obci");
      }
      const { municipality, defaultAiModelId } = (await res.json()) as {
        municipality: MunicipalityData;
        defaultAiModelId?: string;
      };
      setName(municipality.name);
      setRegion(municipality.region);
      setDistrict(municipality.district);
      setIco(municipality.ico);
      setCisObce(municipality.cisObce ?? "");
      setNutsOkres(municipality.nutsOkres ?? "");
      setContextStep(municipality.contextDiscoveryStep);
      setContextDetail(municipality.contextDiscoveryDetail);
      setWebsiteUrl(municipality.websiteUrl ?? "");
      setMunipolisSlug(municipality.munipolisSlug ?? "");
      setAiModelId(
        AI_MODEL_OPTIONS.some((o) => o.value === municipality.aiModelId)
          ? municipality.aiModelId!
          : (defaultAiModelId ?? DEFAULT_WRITING_MODEL_ID),
      );
      setHasStyleReference(!!municipality.chronicleStyleText);
      setChronicleStyleText(municipality.chronicleStyleText);
      setStyleStep(municipality.styleProcessingStep);
      setStyleDetail(municipality.styleProcessingDetail);
      // Load CHMU config
      try {
        const chmuRes = await fetch("/api/municipality/chmu-config");
        if (chmuRes.ok) {
          const chmuData = (await chmuRes.json()) as {
            weather: {
              config: { stationId: string; stationName: string };
              lastFetchAt: string | null;
            } | null;
            hydro: {
              config: {
                stations: {
                  stationId: string;
                  stationName: string;
                  streamName: string;
                }[];
              };
              lastFetchAt: string | null;
            } | null;
          };
          if (chmuData.weather?.config) {
            setMeteoStation({
              id: chmuData.weather.config.stationId,
              name: chmuData.weather.config.stationName,
            });
            setChmuLastWeatherFetch(chmuData.weather.lastFetchAt);
          }
          if (chmuData.hydro?.config?.stations) {
            setHydroStations(chmuData.hydro.config.stations);
            setChmuLastHydroFetch(chmuData.hydro.lastFetchAt);
          }
        }
      } catch {
        // Non-critical, ignore
      }
    } catch {
      toast.error("Nepodařilo se načíst údaje o obci.");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void fetchMunicipality();
  }, [fetchMunicipality]);

  // Poll while style processing is active
  useEffect(() => {
    if (!isStyleProcessing) return;
    const interval = setInterval(fetchMunicipality, 3000);
    return () => clearInterval(interval);
  }, [isStyleProcessing, fetchMunicipality]);

  // Poll while context discovery is active
  useEffect(() => {
    if (!isContextDiscovering) return;
    const interval = setInterval(fetchMunicipality, 3000);
    return () => clearInterval(interval);
  }, [isContextDiscovering, fetchMunicipality]);

  // When context discovery finishes, show success
  const prevContextStepRef = useRef(contextStep);
  useEffect(() => {
    if (
      prevContextStepRef.current &&
      prevContextStepRef.current !== "error" &&
      !contextStep
    ) {
      toast.success("Kontext obce úspěšně dohledán");
    }
    if (contextStep === "error") {
      toast.error(
        `Hledání kontextu selhalo: ${contextDetail ?? "Neznámá chyba"}`,
      );
    }
    prevContextStepRef.current = contextStep;
  }, [contextStep, contextDetail]);

  // When processing finishes (step goes from active to null), show success
  const prevStepRef = useRef(styleStep);
  useEffect(() => {
    if (prevStepRef.current && !styleStep && hasStyleReference) {
      toast.success("Stylový profil úspěšně vytvořen");
    }
    prevStepRef.current = styleStep;
  }, [styleStep, hasStyleReference]);

  async function handleStyleUpload(file: File) {
    setUploading(true);
    try {
      const formData = new FormData();
      formData.append("file", file);
      const res = await fetch("/api/municipality/style-reference", {
        method: "POST",
        body: formData,
      });
      if (!res.ok) {
        const data = await res.json().catch(() => null);
        toast.error(
          (data as { error?: string } | null)?.error ??
            "Nepodařilo se nahrát soubor",
        );
        return;
      }
      // Trigger poll to pick up the processing state
      await fetchMunicipality();
    } catch {
      toast.error("Nepodařilo se nahrát soubor");
    } finally {
      setUploading(false);
      if (fileInputRef.current) fileInputRef.current.value = "";
    }
  }

  async function handleSave() {
    setSaving(true);
    try {
      const res = await fetch("/api/municipality", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          name,
          websiteUrl,
          munipolisSlug,
          aiModelId,
          cisObce,
          nutsOkres,
        }),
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

  function renderStyleSteps() {
    const steps = [
      { key: "extracting", label: "Extrakce" },
      { key: "sections", label: "Sekce" },
      { key: "analyzing", label: "Analýza" },
      { key: "saving", label: "Uložení" },
    ];
    const stepOrder = [
      "extracting",
      "sections",
      "analyzing",
      "merging",
      "saving",
    ];
    const currentIdx = stepOrder.indexOf(styleStep ?? "");

    return (
      <div className="flex gap-4">
        {steps.map((s) => {
          const thisIdx = stepOrder.indexOf(s.key);
          const isDone = currentIdx > thisIdx;
          const isActive =
            s.key === styleStep ||
            (s.key === "analyzing" && styleStep === "merging") ||
            (s.key === "sections" && styleStep === "sections");

          return (
            <div key={s.key} className="flex items-center gap-1.5">
              {isDone ? (
                <Check className="h-3 w-3 text-green-500" />
              ) : isActive ? (
                <Loader2 className="h-3 w-3 animate-spin text-blue-500" />
              ) : (
                <div className="bg-muted-foreground/30 h-3 w-3 rounded-full" />
              )}
              <span
                className={`text-xs ${
                  isActive
                    ? "text-foreground font-medium"
                    : isDone
                      ? "text-muted-foreground"
                      : "text-muted-foreground/50"
                }`}
              >
                {s.label}
              </span>
            </div>
          );
        })}
      </div>
    );
  }

  function renderStyleSection() {
    // Processing in progress (survives refresh)
    if (isStyleProcessing) {
      return (
        <div className="space-y-3">
          <div className="flex items-center gap-3">
            <div className="flex items-center gap-2">
              {styleStep === "extracting" && (
                <FileText className="h-4 w-4 text-blue-500" />
              )}
              {styleStep === "sections" && (
                <FileText className="h-4 w-4 text-green-500" />
              )}
              {(styleStep === "analyzing" || styleStep === "merging") && (
                <Brain className="h-4 w-4 text-purple-500" />
              )}
              {styleStep === "saving" && (
                <Loader2 className="h-4 w-4 animate-spin text-blue-500" />
              )}
              <span className="text-sm font-medium">
                {stepLabel ? `${stepLabel}…` : "Zpracovávám…"}
              </span>
            </div>
            <span className="text-muted-foreground ml-auto text-xs tabular-nums">
              {animatedProgress}%
            </span>
          </div>
          <div className="bg-muted h-2 overflow-hidden rounded-full">
            <div
              className="h-full rounded-full bg-blue-500 transition-[width] duration-300 ease-out"
              style={{ width: `${animatedProgress}%` }}
            />
          </div>
          {renderStyleSteps()}
        </div>
      );
    }

    // Error state
    if (styleStep === "error") {
      return (
        <div className="space-y-3">
          <div className="flex items-center gap-2 text-sm text-red-600">
            <AlertCircle className="h-4 w-4" />
            Chyba: {styleDetail ?? "Neočekávaná chyba"}
          </div>
          <Button
            variant="outline"
            onClick={() => fileInputRef.current?.click()}
          >
            <Upload className="mr-2 h-4 w-4" />
            Zkusit znovu
          </Button>
        </div>
      );
    }

    // Has style reference
    if (hasStyleReference) {
      return (
        <div className="space-y-3">
          <div className="flex items-center gap-3">
            <div className="flex items-center gap-2 text-sm text-green-600">
              <Check className="h-4 w-4" />
              Vzorová kronika nahrána
            </div>
            <Button
              variant="outline"
              size="sm"
              onClick={async () => {
                setRemovingStyle(true);
                try {
                  const res = await fetch("/api/municipality/style-reference", {
                    method: "DELETE",
                  });
                  if (res.ok) {
                    setHasStyleReference(false);
                    setChronicleStyleText(null);
                    setShowStyleProfile(false);
                    toast.success("Vzorová kronika odebrána");
                  } else {
                    toast.error("Nepodařilo se odebrat");
                  }
                } finally {
                  setRemovingStyle(false);
                }
              }}
              disabled={removingStyle}
            >
              <Trash2 className="mr-1 h-3 w-3" />
              Odebrat
            </Button>
          </div>

          {chronicleStyleText && (
            <div>
              <Button
                variant="ghost"
                size="sm"
                onClick={() => setShowStyleProfile(!showStyleProfile)}
                className="text-muted-foreground hover:text-foreground px-0"
              >
                {showStyleProfile ? (
                  <ChevronDown className="mr-1 h-4 w-4" />
                ) : (
                  <ChevronRight className="mr-1 h-4 w-4" />
                )}
                {showStyleProfile
                  ? "Skrýt stylový profil"
                  : "Zobrazit stylový profil"}
              </Button>
              {showStyleProfile && (
                <div className="mt-2 max-h-96 overflow-y-auto rounded-md">
                  <SyntaxHighlighter
                    style={oneDark}
                    language="json"
                    customStyle={{
                      margin: 0,
                      borderRadius: "0.375rem",
                      fontSize: "0.8125rem",
                    }}
                  >
                    {formatJsonForDisplay(chronicleStyleText)}
                  </SyntaxHighlighter>
                </div>
              )}
            </div>
          )}
        </div>
      );
    }

    // Upload button
    return (
      <Button
        variant="outline"
        onClick={() => fileInputRef.current?.click()}
        disabled={uploading}
      >
        {uploading ? (
          <>
            <Loader2 className="mr-2 h-4 w-4 animate-spin" />
            Nahrávám...
          </>
        ) : (
          <>
            <Upload className="mr-2 h-4 w-4" />
            Nahrát vzorovou kroniku
          </>
        )}
      </Button>
    );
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
            {/* Context discovery */}
            {isContextDiscovering ? (
              <div className="rounded-lg border p-4">
                <ProgressBar
                  value={contextAnimatedProgress}
                  label={contextStepLabel}
                  active
                />
              </div>
            ) : (
              (!cisObce || !nutsOkres || !meteoStation) && (
                <div className="flex items-center justify-between rounded-lg border border-dashed p-4">
                  <div>
                    <p className="text-sm font-medium">
                      Doplnit údaje automaticky
                    </p>
                    <p className="text-muted-foreground text-xs">
                      Dohledá kontext obce z Wikipedie a kódy z ČSÚ číselníků.
                    </p>
                  </div>
                  <Button
                    variant="outline"
                    onClick={async () => {
                      try {
                        const res = await fetch(
                          "/api/municipality/discover-context",
                          {
                            method: "POST",
                          },
                        );
                        if (!res.ok) throw new Error("Selhalo");
                        await fetchMunicipality();
                      } catch {
                        toast.error("Nepodařilo se spustit hledání kontextu");
                      }
                    }}
                  >
                    <Search className="mr-2 h-4 w-4" />
                    Dohledat kontext
                  </Button>
                </div>
              )
            )}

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
                <Separator />
                <div className="space-y-4">
                  <Label className="text-sm font-medium">
                    Identifikátory ČSÚ (volby.cz)
                  </Label>
                  <div className="grid grid-cols-2 gap-4">
                    <div className="space-y-2">
                      <Label htmlFor="cisObce">Kód obce (CIS_OBEC)</Label>
                      <Input
                        id="cisObce"
                        value={cisObce}
                        onChange={(e) => setCisObce(e.target.value)}
                        placeholder="např. 539571"
                        maxLength={6}
                      />
                    </div>
                    <div className="space-y-2">
                      <Label htmlFor="nutsOkres">Kód okresu (NUTS)</Label>
                      <Input
                        id="nutsOkres"
                        value={nutsOkres}
                        onChange={(e) => setNutsOkres(e.target.value)}
                        placeholder="např. CZ0642"
                        maxLength={6}
                      />
                    </div>
                  </div>
                  <p className="text-muted-foreground text-xs">
                    Potřebné pro stahování volebních výsledků z ČSÚ. Kódy
                    najdete na volby.cz.
                  </p>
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
                  <Label htmlFor="munipolisSlug">Munipolis slug</Label>
                  <Input
                    id="munipolisSlug"
                    value={munipolisSlug}
                    onChange={(e) => setMunipolisSlug(e.target.value)}
                    placeholder="obecracice"
                  />
                  <p className="text-muted-foreground text-xs">
                    Slug z URL profilu obce na Munipolis (např. obecracice z
                    https://obecracice.munipolis.cz)
                  </p>
                </div>
                <div className="space-y-2">
                  <Label htmlFor="aiModelId">
                    Model pro psaní textu kroniky
                  </Label>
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
                  <BookOpen className="h-5 w-5" />
                  Vzorová kronika
                </CardTitle>
              </CardHeader>
              <CardContent className="space-y-4">
                <p className="text-muted-foreground text-sm">
                  Nahrajte kroniku z minulého roku. AI podle ní rozpozná váš
                  kronikářský styl, strukturu sekcí a způsob vyjadřování a nové
                  záznamy bude psát stejným stylem.
                </p>
                <input
                  type="file"
                  ref={fileInputRef}
                  className="hidden"
                  accept=".pdf,.docx,.txt,.md"
                  onChange={(e) => {
                    const file = e.target.files?.[0];
                    if (file) handleStyleUpload(file);
                  }}
                />
                {renderStyleSection()}
              </CardContent>
            </Card>

            {/* CHMU Station Configuration */}
            <Card>
              <CardHeader>
                <CardTitle className="flex items-center gap-2">
                  <CloudSun className="h-5 w-5" />
                  Datové zdroje ČHMÚ
                </CardTitle>
              </CardHeader>
              <CardContent className="space-y-6">
                <p className="text-muted-foreground text-sm">
                  Propojte obec s meteorologickou a hydrologickou stanicí ČHMÚ.
                  AI pak může automaticky zahrnout počasí a vodní stavy do
                  kroniky.
                </p>

                {/* Meteo station */}
                <div className="space-y-2">
                  <Label className="flex items-center gap-1.5">
                    <CloudSun className="h-4 w-4" />
                    Meteorologická stanice
                  </Label>
                  {meteoStation && !showMeteoSearch ? (
                    <div className="flex items-center gap-2">
                      <span className="text-sm">{meteoStation.name}</span>
                      <Button
                        variant="outline"
                        size="sm"
                        onClick={() => setShowMeteoSearch(true)}
                      >
                        Změnit
                      </Button>
                    </div>
                  ) : (
                    <div className="relative">
                      <div className="relative">
                        <Search className="text-muted-foreground absolute top-2.5 left-2.5 h-4 w-4" />
                        <Input
                          placeholder="Hledat stanici podle názvu..."
                          value={meteoQuery}
                          onChange={(e) => {
                            const val = e.target.value;
                            setMeteoQuery(val);
                            if (meteoTimerRef.current) {
                              clearTimeout(meteoTimerRef.current);
                            }
                            if (val.length < 2) {
                              setMeteoResults([]);
                              return;
                            }
                            setSearchingMeteo(true);
                            meteoTimerRef.current = setTimeout(async () => {
                              try {
                                const res = await fetch(
                                  `/api/chmu/stations?type=meteo&query=${encodeURIComponent(val)}`,
                                );
                                if (res.ok) {
                                  const data = (await res.json()) as {
                                    stations: {
                                      id: string;
                                      name: string;
                                    }[];
                                  };
                                  setMeteoResults(data.stations.slice(0, 10));
                                }
                              } finally {
                                setSearchingMeteo(false);
                              }
                            }, 300);
                          }}
                          className="pl-9"
                        />
                      </div>
                      {searchingMeteo && (
                        <div className="text-muted-foreground mt-1 flex items-center gap-1 text-xs">
                          <Loader2 className="h-3 w-3 animate-spin" />
                          Hledám...
                        </div>
                      )}
                      {meteoResults.length > 0 && (
                        <div className="bg-popover border-border absolute z-10 mt-1 w-full rounded-md border shadow-md">
                          {meteoResults.map((station) => (
                            <button
                              key={station.id}
                              type="button"
                              className="hover:bg-accent w-full px-3 py-2 text-left text-sm"
                              onClick={async () => {
                                setMeteoStation({
                                  id: station.id,
                                  name: station.name,
                                });
                                setMeteoQuery("");
                                setMeteoResults([]);
                                setShowMeteoSearch(false);
                                try {
                                  await fetch("/api/municipality/chmu-config", {
                                    method: "POST",
                                    headers: {
                                      "Content-Type": "application/json",
                                    },
                                    body: JSON.stringify({
                                      type: "chmu_weather",
                                      config: {
                                        stationId: station.id,
                                        stationName: station.name,
                                      },
                                    }),
                                  });
                                  toast.success(
                                    `Stanice ${station.name} uložena`,
                                  );
                                } catch {
                                  toast.error(
                                    "Nepodařilo se uložit konfiguraci",
                                  );
                                }
                              }}
                            >
                              {station.name}
                            </button>
                          ))}
                        </div>
                      )}
                      {showMeteoSearch && meteoStation && (
                        <Button
                          variant="ghost"
                          size="sm"
                          className="mt-1"
                          onClick={() => {
                            setShowMeteoSearch(false);
                            setMeteoQuery("");
                            setMeteoResults([]);
                          }}
                        >
                          Zrušit
                        </Button>
                      )}
                    </div>
                  )}
                </div>

                {/* Hydro stations */}
                <div className="space-y-2">
                  <Label className="flex items-center gap-1.5">
                    <Waves className="h-4 w-4" />
                    Hydrologické stanice
                  </Label>
                  {hydroStations.length > 0 && (
                    <div className="space-y-1">
                      {hydroStations.map((station) => (
                        <div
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
                            className="text-muted-foreground hover:text-foreground"
                            onClick={async () => {
                              const updated = hydroStations.filter(
                                (s) => s.stationId !== station.stationId,
                              );
                              setHydroStations(updated);
                              try {
                                await fetch("/api/municipality/chmu-config", {
                                  method: "POST",
                                  headers: {
                                    "Content-Type": "application/json",
                                  },
                                  body: JSON.stringify({
                                    type: "chmu_hydro",
                                    config: { stations: updated },
                                  }),
                                });
                              } catch {
                                toast.error("Nepodařilo se uložit konfiguraci");
                              }
                            }}
                          >
                            <X className="h-3.5 w-3.5" />
                          </button>
                        </div>
                      ))}
                    </div>
                  )}

                  {showHydroSearch ? (
                    <div className="relative">
                      <div className="relative">
                        <Search className="text-muted-foreground absolute top-2.5 left-2.5 h-4 w-4" />
                        <Input
                          placeholder="Hledat stanici podle názvu nebo toku..."
                          value={hydroQuery}
                          onChange={(e) => {
                            const val = e.target.value;
                            setHydroQuery(val);
                            if (hydroTimerRef.current) {
                              clearTimeout(hydroTimerRef.current);
                            }
                            if (val.length < 2) {
                              setHydroResults([]);
                              return;
                            }
                            setSearchingHydro(true);
                            hydroTimerRef.current = setTimeout(async () => {
                              try {
                                const res = await fetch(
                                  `/api/chmu/stations?type=hydro&query=${encodeURIComponent(val)}`,
                                );
                                if (res.ok) {
                                  const data = (await res.json()) as {
                                    stations: {
                                      id: string;
                                      name: string;
                                      streamName: string;
                                    }[];
                                  };
                                  // Filter out already selected
                                  const selectedIds = new Set(
                                    hydroStations.map((s) => s.stationId),
                                  );
                                  setHydroResults(
                                    data.stations
                                      .filter((s) => !selectedIds.has(s.id))
                                      .slice(0, 10),
                                  );
                                }
                              } finally {
                                setSearchingHydro(false);
                              }
                            }, 300);
                          }}
                          className="pl-9"
                        />
                      </div>
                      {searchingHydro && (
                        <div className="text-muted-foreground mt-1 flex items-center gap-1 text-xs">
                          <Loader2 className="h-3 w-3 animate-spin" />
                          Hledám...
                        </div>
                      )}
                      {hydroResults.length > 0 && (
                        <div className="bg-popover border-border absolute z-10 mt-1 w-full rounded-md border shadow-md">
                          {hydroResults.map((station) => (
                            <button
                              key={station.id}
                              type="button"
                              className="hover:bg-accent w-full px-3 py-2 text-left text-sm"
                              onClick={async () => {
                                const updated = [
                                  ...hydroStations,
                                  {
                                    stationId: station.id,
                                    stationName: station.name,
                                    streamName: station.streamName,
                                  },
                                ];
                                setHydroStations(updated);
                                setHydroQuery("");
                                setHydroResults([]);
                                setShowHydroSearch(false);
                                try {
                                  await fetch("/api/municipality/chmu-config", {
                                    method: "POST",
                                    headers: {
                                      "Content-Type": "application/json",
                                    },
                                    body: JSON.stringify({
                                      type: "chmu_hydro",
                                      config: {
                                        stations: updated,
                                      },
                                    }),
                                  });
                                  toast.success(
                                    `Stanice ${station.name} přidána`,
                                  );
                                } catch {
                                  toast.error(
                                    "Nepodařilo se uložit konfiguraci",
                                  );
                                }
                              }}
                            >
                              {station.name}
                              <span className="text-muted-foreground ml-1">
                                ({station.streamName})
                              </span>
                            </button>
                          ))}
                        </div>
                      )}
                      <Button
                        variant="ghost"
                        size="sm"
                        className="mt-1"
                        onClick={() => {
                          setShowHydroSearch(false);
                          setHydroQuery("");
                          setHydroResults([]);
                        }}
                      >
                        Zrušit
                      </Button>
                    </div>
                  ) : (
                    <Button
                      variant="outline"
                      size="sm"
                      onClick={() => setShowHydroSearch(true)}
                    >
                      <Search className="mr-1.5 h-3.5 w-3.5" />
                      Přidat stanici
                    </Button>
                  )}
                </div>

                {/* Fetch data */}
                {(meteoStation || hydroStations.length > 0) && (
                  <div className="border-border space-y-3 border-t pt-4">
                    <Label className="flex items-center gap-1.5">
                      <Download className="h-4 w-4" />
                      Stáhnout data
                    </Label>
                    <div className="flex items-end gap-3">
                      <div className="space-y-1">
                        <Label
                          htmlFor="fetchYear"
                          className="text-muted-foreground text-xs"
                        >
                          Rok
                        </Label>
                        <Input
                          id="fetchYear"
                          type="number"
                          value={fetchYear}
                          onChange={(e) => setFetchYear(Number(e.target.value))}
                          className="w-24"
                          min={2000}
                          max={new Date().getFullYear()}
                        />
                      </div>
                      {meteoStation && (
                        <Button
                          variant="outline"
                          size="sm"
                          disabled={fetchingWeather}
                          onClick={async () => {
                            setFetchingWeather(true);
                            try {
                              const res = await fetch("/api/weather/fetch", {
                                method: "POST",
                                headers: {
                                  "Content-Type": "application/json",
                                },
                                body: JSON.stringify({
                                  year: fetchYear,
                                }),
                              });
                              if (res.ok) {
                                toast.success(
                                  `Stahování počasí za rok ${fetchYear} zahájeno`,
                                );
                              } else {
                                const data = (await res.json()) as {
                                  error?: string;
                                };
                                toast.error(
                                  data.error ??
                                    "Nepodařilo se spustit stahování",
                                );
                              }
                            } catch {
                              toast.error("Nepodařilo se spustit stahování");
                            } finally {
                              setFetchingWeather(false);
                            }
                          }}
                        >
                          {fetchingWeather ? (
                            <Loader2 className="mr-1.5 h-3.5 w-3.5 animate-spin" />
                          ) : (
                            <CloudSun className="mr-1.5 h-3.5 w-3.5" />
                          )}
                          Stáhnout počasí
                        </Button>
                      )}
                      {hydroStations.length > 0 && (
                        <Button
                          variant="outline"
                          size="sm"
                          disabled={fetchingHydro}
                          onClick={async () => {
                            setFetchingHydro(true);
                            try {
                              const res = await fetch("/api/hydro/fetch", {
                                method: "POST",
                                headers: {
                                  "Content-Type": "application/json",
                                },
                                body: JSON.stringify({
                                  year: fetchYear,
                                }),
                              });
                              if (res.ok) {
                                toast.success(
                                  `Stahování vodních stavů za rok ${fetchYear} zahájeno`,
                                );
                              } else {
                                const data = (await res.json()) as {
                                  error?: string;
                                };
                                toast.error(
                                  data.error ??
                                    "Nepodařilo se spustit stahování",
                                );
                              }
                            } catch {
                              toast.error("Nepodařilo se spustit stahování");
                            } finally {
                              setFetchingHydro(false);
                            }
                          }}
                        >
                          {fetchingHydro ? (
                            <Loader2 className="mr-1.5 h-3.5 w-3.5 animate-spin" />
                          ) : (
                            <Waves className="mr-1.5 h-3.5 w-3.5" />
                          )}
                          Stáhnout vodní stavy
                        </Button>
                      )}
                    </div>
                    {(chmuLastWeatherFetch || chmuLastHydroFetch) && (
                      <div className="text-muted-foreground space-y-0.5 text-xs">
                        {chmuLastWeatherFetch && (
                          <p>
                            Poslední stažení počasí:{" "}
                            {new Date(chmuLastWeatherFetch).toLocaleDateString(
                              "cs-CZ",
                            )}
                          </p>
                        )}
                        {chmuLastHydroFetch && (
                          <p>
                            Poslední stažení vodních stavů:{" "}
                            {new Date(chmuLastHydroFetch).toLocaleDateString(
                              "cs-CZ",
                            )}
                          </p>
                        )}
                      </div>
                    )}
                  </div>
                )}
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
