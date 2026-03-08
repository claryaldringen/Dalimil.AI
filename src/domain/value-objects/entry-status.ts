export const ENTRY_STATUSES = [
  "draft",
  "review",
  "approved",
  "published",
] as const;
export type EntryStatus = (typeof ENTRY_STATUSES)[number];
