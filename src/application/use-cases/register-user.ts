import type { Invite } from "@/domain/entities";
import { DomainError } from "@/domain/errors";
import type {
  InviteRepository,
  MunicipalityMemberRepository,
  MunicipalityRepository,
  UserRepository,
} from "@/domain/repositories";

export class RegistrationError extends DomainError {
  constructor(message: string, code: "EMAIL_TAKEN" | "INVALID_INVITE") {
    super(message, code);
    this.name = "RegistrationError";
  }
}

export type InviteStatus =
  | { status: "valid"; municipalityName: string }
  | { status: "not-found" | "used" | "expired" };

function checkInvite(
  invite: Invite | null,
): "valid" | "not-found" | "used" | "expired" {
  if (!invite) return "not-found";
  if (invite.usedAt) return "used";
  if (invite.expiresAt < new Date()) return "expired";
  return "valid";
}

export async function getInviteStatus(
  deps: {
    inviteRepository: Pick<InviteRepository, "findByToken">;
    municipalityRepository: Pick<MunicipalityRepository, "findById">;
  },
  token: string,
): Promise<InviteStatus> {
  const invite = await deps.inviteRepository.findByToken(token);
  const status = checkInvite(invite);
  if (status !== "valid") return { status };

  const municipality = await deps.municipalityRepository.findById(
    invite!.municipalityId,
  );
  return {
    status: "valid",
    municipalityName: municipality?.name ?? "Neznámá obec",
  };
}

export interface RegisterUserDeps {
  userRepository: Pick<UserRepository, "findByEmail" | "create" | "delete">;
  inviteRepository: Pick<InviteRepository, "findByToken" | "claim">;
  municipalityMemberRepository: Pick<MunicipalityMemberRepository, "add">;
  hashPassword: (password: string) => Promise<string>;
}

export interface RegisterUserInput {
  name: string;
  email: string;
  password: string;
  inviteToken?: string;
}

const INVALID_INVITE = "Neplatná nebo vypršená pozvánka";

/**
 * Creates a password account.
 * - With a valid invite the user joins the inviting municipality and skips
 *   onboarding.
 * - Without one the user has no municipality yet; onboarding creates theirs.
 */
export async function registerUser(
  deps: RegisterUserDeps,
  input: RegisterUserInput,
): Promise<{ userId: string; joinedMunicipality: boolean }> {
  if (await deps.userRepository.findByEmail(input.email)) {
    throw new RegistrationError("Email je již registrován", "EMAIL_TAKEN");
  }

  let invite: Invite | null = null;
  if (input.inviteToken) {
    invite = await deps.inviteRepository.findByToken(input.inviteToken);
    if (checkInvite(invite) !== "valid") {
      throw new RegistrationError(INVALID_INVITE, "INVALID_INVITE");
    }
  }

  const user = await deps.userRepository.create({
    name: input.name,
    email: input.email,
    hashedPassword: await deps.hashPassword(input.password),
    onboardingCompleted: invite !== null,
  });

  if (invite) {
    // Claiming is atomic: if two people register with one invite at once,
    // only one of them joins the municipality.
    const claimed = await deps.inviteRepository.claim(invite.id, user.id);
    if (!claimed) {
      await deps.userRepository.delete(user.id);
      throw new RegistrationError(INVALID_INVITE, "INVALID_INVITE");
    }
    await deps.municipalityMemberRepository.add(user.id, invite.municipalityId);
  }

  return { userId: user.id, joinedMunicipality: invite !== null };
}
