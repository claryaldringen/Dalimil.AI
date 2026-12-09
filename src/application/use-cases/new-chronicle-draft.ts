import type { Container } from "@/container";

/** The new-chronicle conversation in progress, as the sidebar lists it. */
export interface NewChronicleDraftItem {
  /** The settled municipality; null until Dalimil and the user settle it. */
  municipalityName: string | null;
}

type DraftDeps = Pick<
  Container,
  | "setupMessageRepository"
  | "chronicleDraftRepository"
  | "municipalityMemberRepository"
  | "municipalityRepository"
>;

/**
 * The user's new chronicle that is still being set up ("Nová kronika"),
 * or null when no such conversation has started.
 */
export async function findNewChronicleDraft(
  container: DraftDeps,
  userId: string,
): Promise<NewChronicleDraftItem | null> {
  const [messages, draft] = await Promise.all([
    container.setupMessageRepository.findByUser(userId),
    container.chronicleDraftRepository.get(userId),
  ]);
  if (messages.length === 0) return null;

  const id = draft?.municipalityId;
  const municipality =
    id && (await container.municipalityMemberRepository.isMember(userId, id))
      ? await container.municipalityRepository.findById(id)
      : null;
  return { municipalityName: municipality?.name ?? null };
}

/** Throws away the new chronicle being set up; the next one starts afresh. */
export async function discardNewChronicleDraft(
  container: Pick<
    Container,
    "setupMessageRepository" | "chronicleDraftRepository"
  >,
  userId: string,
): Promise<void> {
  await container.setupMessageRepository.deleteByUser(userId);
  await container.chronicleDraftRepository.clear(userId);
}
