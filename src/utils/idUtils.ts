/**
 * Cryptographically strong RFC 4122 v4 UUID generator.
 * Uses native crypto.randomUUID() when available and falls back to crypto.getRandomValues().
 * Never uses Date.now() or Math.random().
 */
export function generateUuid(): string {
  const c = globalThis.crypto;
  if (c && typeof c.randomUUID === 'function') {
    return c.randomUUID();
  }
  if (c && typeof c.getRandomValues === 'function') {
    const bytes = new Uint8Array(16);
    c.getRandomValues(bytes);
    bytes[6] = (bytes[6] & 0x0f) | 0x40; // version 4
    bytes[8] = (bytes[8] & 0x3f) | 0x80; // variant 10
    const hex = Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
    return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
  }
  throw new Error('Secure cryptographic UUID generator is unavailable in this environment.');
}

export function generateEntityId(prefix: string): string {
  return `${prefix}_${generateUuid()}`;
}
