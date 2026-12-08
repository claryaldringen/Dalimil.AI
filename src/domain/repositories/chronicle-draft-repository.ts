/** The new-chronicle conversation in progress, one per user. */
export interface ChronicleDraftRepository {
  get(userId: string): Promise<{ municipalityId: string | null } | null>;
  /** Creates the draft or changes its municipality. */
  setMunicipality(userId: string, municipalityId: string | null): Promise<void>;
  clear(userId: string): Promise<void>;
}
