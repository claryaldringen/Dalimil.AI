/**
 * One message of a user's setup conversation (setting up their municipality
 * with Dalimil, before the first chronicle exists).
 * `message` holds the serialized UI message (opaque to the domain layer).
 */
export interface SetupMessage {
  id: string;
  userId: string;
  role: "user" | "assistant" | "system";
  position: number;
  message: unknown;
  createdAt: Date;
}
