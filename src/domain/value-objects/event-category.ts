export const EVENT_CATEGORIES = [
  "kultura",
  "sport",
  "stavby",
  "zastupitelstvo",
  "urad",
  "hospodareni",
  "podnikani",
  "infrastruktura",
  "zivotni_prostredi",
  "vzdelavani",
  "socialni",
  "ostatni",
] as const;

export type EventCategory = (typeof EVENT_CATEGORIES)[number];

export const EVENT_CATEGORY_LABELS: Record<EventCategory, string> = {
  kultura: "Kultura",
  sport: "Sport",
  stavby: "Stavby a investice",
  zastupitelstvo: "Zastupitelstvo",
  urad: "Obecní úřad",
  hospodareni: "Hospodaření",
  podnikani: "Podnikání a obchod",
  infrastruktura: "Infrastruktura",
  zivotni_prostredi: "Životní prostředí",
  vzdelavani: "Vzdělávání",
  socialni: "Sociální",
  ostatni: "Ostatní",
};
