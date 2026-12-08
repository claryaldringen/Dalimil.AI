/**
 * Decides how to store a chat turn without rewriting the conversation.
 *
 * Messages another writer appended meanwhile (e.g. a Claude Code push while
 * an in-app turn streams) are never touched: known ids are updated in place,
 * new ids are appended after the highest stored position, and only the ids
 * the caller names are deleted.
 */
export interface MessageSavePlan {
  updates: string[];
  inserts: Array<{ id: string; position: number }>;
  deletes: string[];
}

export function planMessageSave(
  existing: Array<{ id: string; position: number }>,
  messages: Array<{ id: string }>,
  removeIds: string[],
): MessageSavePlan {
  const remove = new Set(removeIds);
  const known = new Set(existing.map((m) => m.id));
  let next = existing.reduce((max, m) => Math.max(max, m.position), -1) + 1;

  const updates: string[] = [];
  const inserts: Array<{ id: string; position: number }> = [];
  for (const { id } of messages) {
    if (remove.has(id)) continue;
    if (known.has(id)) updates.push(id);
    else inserts.push({ id, position: next++ });
  }
  const deletes = existing.filter((m) => remove.has(m.id)).map((m) => m.id);
  return { updates, inserts, deletes };
}
