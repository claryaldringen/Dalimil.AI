import type { Invite } from "../entities";

export interface InviteRepository {
  findById(id: string): Promise<Invite | null>;
  findByToken(token: string): Promise<Invite | null>;
  findByMunicipality(municipalityId: string): Promise<Invite[]>;
  create(
    data: Omit<Invite, "id" | "createdAt" | "usedAt" | "usedBy">,
  ): Promise<Invite>;
  markUsed(id: string, usedBy: string): Promise<Invite>;
  delete(id: string): Promise<void>;
}
