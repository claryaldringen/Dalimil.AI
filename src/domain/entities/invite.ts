import type { Role } from "../value-objects";

export interface Invite {
  id: string;
  municipalityId: string;
  role: Role;
  token: string;
  createdBy: string;
  expiresAt: Date;
  usedAt: Date | null;
  usedBy: string | null;
  createdAt: Date;
}
