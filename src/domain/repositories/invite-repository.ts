import type { Invite } from "../entities";

export interface InviteRepository {
  findById(id: string): Promise<Invite | null>;
  findByToken(token: string): Promise<Invite | null>;
  findByMunicipality(municipalityId: string): Promise<Invite[]>;
  create(
    data: Omit<Invite, "id" | "createdAt" | "usedAt" | "usedBy">,
  ): Promise<Invite>;
  /** Marks a still unused, unexpired invite as used. False if it no longer is. */
  claim(id: string, usedBy: string): Promise<boolean>;
  delete(id: string): Promise<void>;
}
