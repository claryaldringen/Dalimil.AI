/**
 * Decides how to store a chat turn without rewriting the conversation.
 *
 * Messages another writer appended meanwhile (e.g. a Claude Code push while
 * an in-app turn streams) are never touched: known ids are updated in place,
 * new ids are appended after the highest stored position, and only the ids
 * the caller names are deleted. A known message whose stored role and
 * content are given and equal to the new ones is left alone.
 */
export interface MessageSavePlan {
  updates: string[];
  inserts: Array<{ id: string; position: number }>;
  deletes: string[];
}

interface StoredMessage {
  id: string;
  position: number;
  /** Stored role and content; when the content is left out, it is updated. */
  role?: string;
  message?: unknown;
}

interface IncomingMessage {
  id: string;
  role?: string;
  message?: unknown;
}

/** JSON with sorted keys: jsonb comes back from Postgres in its own order. */
function canonicalJson(value: unknown): string | undefined {
  return JSON.stringify(value, (_key, v: unknown) =>
    v && typeof v === "object" && !Array.isArray(v)
      ? Object.fromEntries(
          Object.entries(v).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)),
        )
      : v,
  );
}

function unchanged(stored: StoredMessage, incoming: IncomingMessage): boolean {
  return (
    stored.message !== undefined &&
    stored.message !== null &&
    stored.role === incoming.role &&
    canonicalJson(stored.message) === canonicalJson(incoming.message)
  );
}

export function planMessageSave(
  existing: StoredMessage[],
  messages: IncomingMessage[],
  removeIds: string[],
): MessageSavePlan {
  const remove = new Set(removeIds);
  const known = new Map(existing.map((m) => [m.id, m]));
  let next = existing.reduce((max, m) => Math.max(max, m.position), -1) + 1;

  const updates: string[] = [];
  const inserts: Array<{ id: string; position: number }> = [];
  for (const message of messages) {
    const { id } = message;
    if (remove.has(id)) continue;
    const stored = known.get(id);
    if (!stored) inserts.push({ id, position: next++ });
    else if (!unchanged(stored, message)) updates.push(id);
  }
  const deletes = existing.filter((m) => remove.has(m.id)).map((m) => m.id);
  return { updates, inserts, deletes };
}
