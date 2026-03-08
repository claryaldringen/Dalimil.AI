export interface Invite {
  id: string;
  municipalityId: string;
  token: string;
  createdBy: string;
  expiresAt: Date;
  usedAt: Date | null;
  usedBy: string | null;
  createdAt: Date;
}
