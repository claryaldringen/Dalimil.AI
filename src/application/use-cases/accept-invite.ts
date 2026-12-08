import type {
  InviteRepository,
  MunicipalityMemberRepository,
} from "@/domain/repositories";

export type AcceptInviteResult =
  | { ok: true; municipalityId: string }
  | { ok: false; reason: "expired" | "used" | "not-found" };

/**
 * A signed-in user accepts an invitation: it is claimed atomically, then the
 * membership is added. A member already is let in without using it up, so it
 * still admits the person it was meant for.
 */
export async function acceptInvite(
  deps: {
    inviteRepository: Pick<InviteRepository, "findByToken" | "claim">;
    municipalityMemberRepository: Pick<
      MunicipalityMemberRepository,
      "isMember" | "add"
    >;
  },
  userId: string,
  token: string,
): Promise<AcceptInviteResult> {
  const invite = await deps.inviteRepository.findByToken(token);
  if (!invite) return { ok: false, reason: "not-found" };
  const { municipalityId } = invite;

  if (
    await deps.municipalityMemberRepository.isMember(userId, municipalityId)
  ) {
    return { ok: true, municipalityId };
  }
  if (invite.usedAt) return { ok: false, reason: "used" };
  if (invite.expiresAt < new Date()) return { ok: false, reason: "expired" };

  // Someone else may have claimed it since it was read.
  if (!(await deps.inviteRepository.claim(invite.id, userId))) {
    return { ok: false, reason: "used" };
  }
  await deps.municipalityMemberRepository.add(userId, municipalityId);
  return { ok: true, municipalityId };
}
