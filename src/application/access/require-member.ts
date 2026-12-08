import type { ChronicleEntry } from "@/domain/entities";
import { NotFoundError } from "@/domain/errors";
import type {
  ChronicleEntryRepository,
  MunicipalityMemberRepository,
} from "@/domain/repositories";

/**
 * Access to a municipality and everything under it goes through membership.
 * A non-member gets "not found", as if the thing did not exist.
 */
export async function requireMember(
  deps: {
    municipalityMemberRepository: Pick<
      MunicipalityMemberRepository,
      "isMember"
    >;
  },
  userId: string,
  municipalityId: string,
): Promise<void> {
  const member = await deps.municipalityMemberRepository.isMember(
    userId,
    municipalityId,
  );
  if (!member) throw new NotFoundError("Municipality", municipalityId);
}

/** The chronicle, when the user is a member of its municipality. */
export async function requireChronicleAccess(
  deps: {
    chronicleEntryRepository: Pick<ChronicleEntryRepository, "findById">;
    municipalityMemberRepository: Pick<
      MunicipalityMemberRepository,
      "isMember"
    >;
  },
  userId: string,
  entryId: string,
): Promise<ChronicleEntry> {
  const entry = await deps.chronicleEntryRepository.findById(entryId);
  if (
    !entry ||
    !(await deps.municipalityMemberRepository.isMember(
      userId,
      entry.municipalityId,
    ))
  ) {
    throw new NotFoundError("Chronicle", entryId);
  }
  return entry;
}
