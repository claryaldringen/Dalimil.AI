export const KNOWLEDGE_ITEM_TYPES = [
  "event",
  "fact",
  "statistic",
  "document_excerpt",
  "weather",
  "transport",
] as const;

export const KNOWLEDGE_SOURCE_TYPES = [
  "crawl",
  "upload",
  "api",
  "manual",
  "question",
  "external",
  "web",
] as const;

export const KNOWLEDGE_ITEM_TYPE_LABELS: Record<
  (typeof KNOWLEDGE_ITEM_TYPES)[number],
  string
> = {
  event: "Událost",
  fact: "Fakt",
  statistic: "Statistika",
  document_excerpt: "Výňatek z dokumentu",
  weather: "Počasí",
  transport: "Doprava",
};

export const KNOWLEDGE_SOURCE_TYPE_LABELS: Record<
  (typeof KNOWLEDGE_SOURCE_TYPES)[number],
  string
> = {
  crawl: "Web crawl",
  upload: "Nahraný dokument",
  api: "Automatický zdroj",
  manual: "Ruční zadání",
  question: "Odpověď kronikáře",
  external: "Claude Code",
  web: "Z internetu",
};
