/**
 * Per-model generation profiles.
 *
 * Cloud providers (Anthropic, OpenAI) use fewer, larger AI calls.
 * Unknown providers get a conservative profile with many small calls.
 */

// ---------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------

export type CuratorStrategy = "per-section" | "classify-all";
export type MonthListStrategy = "per-month" | "per-year";
export type MonthGroupedStrategy = "per-month" | "full-section";

export interface ModelGenerationProfile {
  /** How the curator classifies items into sections. */
  curatorStrategy: CuratorStrategy;
  /** Max items per filtering batch (only used with "per-section" strategy). */
  curatorBatchSize: number;

  /** Month-list sections (e.g. Úvod subsections): one call per month vs one per year. */
  monthListStrategy: MonthListStrategy;
  /** Month-grouped prose sections (e.g. Počasí, Veřejný život): per-month vs full section. */
  monthGroupedStrategy: MonthGroupedStrategy;

  /** Max validation attempts for prose sections. */
  generationAttempts: number;

  /** Max output tokens per task type. */
  maxOutputTokens: {
    sectionDraft: number;
    curatorFiltering: number;
    curatorCleaning: number;
    curatorClassification: number;
    monthEvents: number;
    monthEventsYear: number;
    validation: number;
    electionsGeneral: number;
  };
}

// ---------------------------------------------------------------------------
// Provider defaults
// ---------------------------------------------------------------------------

/** Conservative profile: many small calls, for providers we know nothing about. */
const CONSERVATIVE_PROFILE: ModelGenerationProfile = {
  curatorStrategy: "per-section",
  curatorBatchSize: 30,
  monthListStrategy: "per-month",
  monthGroupedStrategy: "per-month",
  generationAttempts: 3,
  maxOutputTokens: {
    sectionDraft: 4096,
    curatorFiltering: 2048,
    curatorCleaning: 4096,
    curatorClassification: 4096,
    monthEvents: 2048,
    monthEventsYear: 4096,
    validation: 2048,
    electionsGeneral: 1024,
  },
};

const ANTHROPIC_PROFILE: ModelGenerationProfile = {
  curatorStrategy: "classify-all",
  curatorBatchSize: 500, // not used with classify-all, but kept as fallback
  monthListStrategy: "per-year",
  monthGroupedStrategy: "full-section",
  generationAttempts: 1,
  maxOutputTokens: {
    sectionDraft: 8192,
    curatorFiltering: 4096,
    curatorCleaning: 4096,
    curatorClassification: 8192,
    monthEvents: 2048,
    monthEventsYear: 8192,
    validation: 2048,
    electionsGeneral: 1024,
  },
};

const OPENAI_PROFILE: ModelGenerationProfile = {
  curatorStrategy: "classify-all",
  curatorBatchSize: 500,
  monthListStrategy: "per-year",
  monthGroupedStrategy: "full-section",
  generationAttempts: 2,
  maxOutputTokens: {
    sectionDraft: 8192,
    curatorFiltering: 4096,
    curatorCleaning: 4096,
    curatorClassification: 8192,
    monthEvents: 2048,
    monthEventsYear: 8192,
    validation: 2048,
    electionsGeneral: 1024,
  },
};

/** Fallback for unknown providers. */
const DEFAULT_PROFILE: ModelGenerationProfile = { ...CONSERVATIVE_PROFILE };

// ---------------------------------------------------------------------------
// Provider detection & profile resolution
// ---------------------------------------------------------------------------

type ProviderKey = "anthropic" | "openai";

const PROVIDER_PROFILES: Record<ProviderKey, ModelGenerationProfile> = {
  anthropic: ANTHROPIC_PROFILE,
  openai: OPENAI_PROFILE,
};

function detectProvider(modelId: string): ProviderKey | null {
  const prefix = modelId.split(":")[0]?.toLowerCase();
  if (prefix === "anthropic" || prefix === "openai") {
    return prefix;
  }
  return null;
}

/**
 * Resolve the generation profile for a given model ID.
 * Auto-detects provider from the "provider:model" prefix.
 * Returns a deep-enough copy safe for per-request mutation.
 */
export function getModelProfile(modelId: string): ModelGenerationProfile {
  const provider = detectProvider(modelId);
  const base = provider ? PROVIDER_PROFILES[provider] : DEFAULT_PROFILE;
  return { ...base, maxOutputTokens: { ...base.maxOutputTokens } };
}
