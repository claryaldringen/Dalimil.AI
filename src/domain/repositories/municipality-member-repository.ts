/** Memberships: which users may work on which municipalities. */
export interface MunicipalityMemberRepository {
  /** Adds the user to the municipality; adding twice is fine. */
  add(userId: string, municipalityId: string): Promise<void>;
  remove(userId: string, municipalityId: string): Promise<void>;
  isMember(userId: string, municipalityId: string): Promise<boolean>;
  /** The user's municipalities, oldest membership first. */
  findMunicipalityIds(userId: string): Promise<string[]>;
  countMembers(municipalityId: string): Promise<number>;
}
