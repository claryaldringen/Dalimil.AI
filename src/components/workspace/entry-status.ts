export type EntryStatus = "draft" | "review" | "approved" | "published";

export const ENTRY_STATUS_LABELS: Record<EntryStatus, string> = {
  draft: "Koncept",
  review: "K revizi",
  approved: "Schváleno",
  published: "Zapsáno do kroniky",
};

export const ENTRY_STATUS_ORDER: EntryStatus[] = [
  "draft",
  "review",
  "approved",
  "published",
];
