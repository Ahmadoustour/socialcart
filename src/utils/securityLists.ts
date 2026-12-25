/**
 * Shared security pattern lists used by both client-side pre-checks and
 * server-side URL/media scanners to avoid drift and duplicate entries.
 */

export const DANGEROUS_EXTENSIONS: readonly string[] = [
  '.exe', '.bat', '.cmd', '.scr', '.vbs', '.js', '.jar', '.msi', '.pif', '.hta', '.reg',
  '.ps1', '.sh', '.bin', '.com', '.cpl', '.gadget', '.inf', '.ins', '.inx', '.isu', '.job',
  '.wsf', '.vbe', '.jse', '.dll', '.py', '.php', '.asp', '.aspx', '.jsp'
];

export const SUSPICIOUS_DOMAINS: readonly string[] = [
  'free-crypto',
  'claim-gift',
  'free-download-now',
  'hack-',
  'phish',
  'login-verify-account',
  'account-security-update',
  'paypal-secure-login',
  'apple-id-verify',
  'steam-gift',
  'discord-nitro-gift'
];

export const HIGH_RISK_TLDS: readonly string[] = [
  '.top', '.xyz', '.tk', '.ml', '.ga', '.cf', '.gq', '.buzz', '.fit', '.pw'
];

/**
 * Normalizes a URL's hostname (lowercased, trailing dot removed) for exact-match
 * domain or Bloom-filter lookups. Returns null if the input is not a valid URL.
 */
export function extractNormalizedHostname(rawUrl: string): string | null {
  try {
    const parsed = new URL(rawUrl.trim());
    const host = parsed.hostname.toLowerCase().replace(/\.+$/, '');
    return host || null;
  } catch {
    return null;
  }
}
