/** What an expired, used or unknown invitation tells its person. */
export const INVITE_NO_LONGER_VALID = "Pozvánka už neplatí. Požádejte o novou.";

/** The link a member sends to the person they invite. */
export function inviteLink(origin: string, token: string): string {
  return `${origin}/invite/${token}`;
}
