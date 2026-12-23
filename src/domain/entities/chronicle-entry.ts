import type { EntryStatus } from "../value-objects";

export interface ChronicleEntry {
  id: string;
  municipalityId: string;
  title: string;
  content: string | null;
  year: number;
  period: string | null;
  status: EntryStatus;
  createdBy: string;
  approvedBy: string | null;
  generatingStatus: "generating" | "failed" | null;
  /** Created before payments: free, with no spending cap. */
  grandfathered: boolean;
  createdAt: Date;
  updatedAt: Date;
}
