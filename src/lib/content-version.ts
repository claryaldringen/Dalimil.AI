/**
 * Version stamp of a chronicle text: changes whenever the text changes.
 *
 * Used to refuse saving over text that was changed elsewhere (another tab,
 * Claude Code). Synchronous and dependency-free so the server and the
 * browser compute the same value. It detects change; it is not security.
 */
export function contentVersion(content: string | null | undefined): string {
  const text = content ?? "";
  // cyrb53 (public domain), 53-bit hash.
  let h1 = 0xdeadbeef;
  let h2 = 0x41c6ce57;
  for (let i = 0; i < text.length; i++) {
    const ch = text.charCodeAt(i);
    h1 = Math.imul(h1 ^ ch, 2654435761);
    h2 = Math.imul(h2 ^ ch, 1597334677);
  }
  h1 = Math.imul(h1 ^ (h1 >>> 16), 2246822507);
  h1 ^= Math.imul(h2 ^ (h2 >>> 13), 3266489909);
  h2 = Math.imul(h2 ^ (h2 >>> 16), 2246822507);
  h2 ^= Math.imul(h1 ^ (h1 >>> 13), 3266489909);
  const hash = 4294967296 * (2097151 & h2) + (h1 >>> 0);
  return `${text.length.toString(36)}-${hash.toString(36)}`;
}
