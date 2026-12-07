/**
 * One message of the chat attached to a chronicle entry.
 * `message` holds the serialized UI message (opaque to the domain layer).
 */
export interface ChronicleMessage {
  id: string;
  entryId: string;
  role: "user" | "assistant" | "system";
  position: number;
  message: unknown;
  createdAt: Date;
}
