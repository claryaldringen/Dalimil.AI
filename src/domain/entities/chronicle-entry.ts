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
  preparationId?: string | null;
  generatingStatus: "generating" | "failed" | null;
  createdAt: Date;
  updatedAt: Date;
}
