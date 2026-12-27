// Shared client-safe authentication & security validation utilities
// Aligned with SocialCart Security Specification (Sections 1–8)

export const DISPOSABLE_EMAIL_DOMAINS = new Set<string>([
  'mailinator.com',
  'tempmail.com',
  'temp-mail.org',
  '10minutemail.com',
  'guerrillamail.com',
  'guerrillamailblock.com',
  'throwaway.email',
  'yopmail.com',
  'sharklasers.com',
  'trashmail.com',
  'fakeinbox.com',
  'dispostable.com',
  'maildrop.cc',
  'getnada.com',
  'mohmal.com',
  'emailondeck.com',
  'mintemail.com',
  'burnermail.io'
]);

export const RESERVED_USERNAMES = new Set<string>([
  'admin',
  'administrator',
  'root',
  'system',
  'support',
  'help',
  'security',
  'socialcart',
  'fairshare',
  'api',
  'auth',
  'test',
  'user',
  'main',
  'default',
  'online',
  'current',
  'acc',
  'ledger',
  'accounts',
  'list',
  'null',
  'undefined',
  'guest',
  'owner',
  'mod',
  'usr',
  'sub'
]);

const COMMON_WEAK_PASSWORDS = new Set<string>([
  'password',
  'password1',
  'password123',
  '12345678',
  '123456789',
  '1234567890',
  'qwerty123',
  'qwerty1234',
  'admin123',
  'letmein123',
  'welcome123',
  'abc12345',
  'iloveyou1',
  'monkey123',
  'dragon123',
  'master123',
  'sunshine1',
  'princess1',
  'football1',
  'pass1234'
]);

const INVISIBLE_OR_BIDI_RX = /[\u0000-\u001F\u007F-\u009F\u00AD\u034F\u061C\u180E\u200B-\u200F\u202A-\u202E\u2060-\u206F\uFEFF]/;
const STRICT_ASCII_EMAIL_RX = /^[\x21-\x7E]+$/;
const STRICT_ASCII_USERNAME_RX = /^[a-zA-Z0-9_.]+$/;

/**
 * Strips zero-width, BiDi, BOM, whitespace and separator marks,
 * converts Arabic-Indic (٠-٩), Persian (۰-۹), and Fullwidth (０-９) digits to ASCII,
 * and returns up to 6 numeric digits.
 */
export function normalizeOtpDigits(raw: unknown): string {
  if (raw === undefined || raw === null) return '';
  let s = String(raw);
  // 4 categories of invisible / formatting chars
  s = s.replace(/[\u200B-\u200D\uFEFF]/g, ''); // zero-width & BOM
  s = s.replace(/[\u200E\u200F\u202A-\u202E\u2066-\u2069]/g, ''); // BiDi marks
  s = s.replace(/[\u00A0\s\-_]/g, ''); // spaces, nbsp, dashes
  // Non-Latin digits -> ASCII
  s = s.replace(/[\u0660-\u0669]/g, (ch) => String(ch.charCodeAt(0) - 0x0660));
  s = s.replace(/[\u06F0-\u06F9]/g, (ch) => String(ch.charCodeAt(0) - 0x06F0));
  s = s.replace(/[\uFF10-\uFF19]/g, (ch) => String(ch.charCodeAt(0) - 0xFF10));
  return s.replace(/\D/g, '').slice(0, 6);
}

/**
 * Canonicalizes Gmail / Googlemail addresses only (dots, +tag, domain alias).
 * Uses NFC normalization and ASCII-safe lowercasing without altering non-ASCII silently.
 */
export function canonicalizeEmail(email: string): string {
  const trimmed = String(email || '').trim();
  const isAscii = !INVISIBLE_OR_BIDI_RX.test(trimmed) && STRICT_ASCII_EMAIL_RX.test(trimmed);
  const clean = isAscii
    ? trimmed.toLowerCase()
    : (/[\u037E\u1FEF\u212A]/.test(trimmed) ? trimmed : trimmed.normalize('NFC'));
  const atIdx = clean.lastIndexOf('@');
  if (atIdx <= 0) return clean;
  let local = clean.slice(0, atIdx);
  let domain = clean.slice(atIdx + 1);
  if (domain === 'googlemail.com') domain = 'gmail.com';
  if (domain === 'gmail.com') {
    const plusIdx = local.indexOf('+');
    if (plusIdx >= 0) local = local.slice(0, plusIdx);
    local = local.replace(/\./g, '');
  }
  return `${local}@${domain}`;
}

export function isDisposableEmail(email: string): boolean {
  const raw = String(email || '').trim().normalize('NFC');
  if (!raw || INVISIBLE_OR_BIDI_RX.test(raw) || !STRICT_ASCII_EMAIL_RX.test(raw)) return false;
  const clean = raw.toLowerCase();
  const atIdx = clean.lastIndexOf('@');
  if (atIdx <= 0) return false;
  const domain = clean.slice(atIdx + 1);
  return DISPOSABLE_EMAIL_DOMAINS.has(domain);
}

export function validateEmailFormat(email: string): { valid: boolean; reason?: string } {
  const raw = String(email || '').trim();
  if (!raw) {
    return { valid: false, reason: 'صيغة البريد الإلكتروني غير صالحة.' };
  }
  if (INVISIBLE_OR_BIDI_RX.test(raw) || !STRICT_ASCII_EMAIL_RX.test(raw)) {
    return { valid: false, reason: 'البريد الإلكتروني يجب أن يحتوي فقط على أحرف إنجليزية وأرقام ورموز قياسية (ASCII) بدون أحرف مخفية.' };
  }
  const clean = raw.toLowerCase();
  if (clean.length < 6 || clean.length > 128) {
    return { valid: false, reason: 'البريد الإلكتروني يجب أن يكون بين 6 و128 حرفاً.' };
  }
  const parts = clean.split('@');
  if (parts.length !== 2) {
    return { valid: false, reason: 'صيغة البريد الإلكتروني غير صالحة.' };
  }
  const [local, domain] = parts;
  if (!local || local.length > 64 || local.includes('..') || local.startsWith('.') || local.endsWith('.')) {
    return { valid: false, reason: 'صيغة الجزء الأول من البريد الإلكتروني غير صالحة.' };
  }
  if (!domain || domain.includes('..') || domain.startsWith('.') || domain.endsWith('.') || !domain.includes('.')) {
    return { valid: false, reason: 'صيغة نطاق البريد الإلكتروني غير صالحة.' };
  }
  const tld = domain.slice(domain.lastIndexOf('.') + 1);
  if (tld.length < 2 || !/^[a-z]+$/.test(tld)) {
    return { valid: false, reason: 'لاحقة نطاق البريد الإلكتروني غير صالحة.' };
  }
  if (!/^[a-z0-9._%+'-]+@[a-z0-9.-]+\.[a-z]{2,}$/.test(clean)) {
    return { valid: false, reason: 'صيغة البريد الإلكتروني غير صالحة.' };
  }
  if (isDisposableEmail(clean)) {
    return { valid: false, reason: 'نطاقات البريد المؤقت غير مسموح بها.' };
  }
  return { valid: true };
}

export function validateUsernameFormat(username: string): { valid: boolean; reason?: string } {
  const raw = String(username || '').trim();
  if (raw.length < 3 || raw.length > 25) {
    return { valid: false, reason: 'اسم المستخدم يجب أن يكون بين 3 و25 حرفاً.' };
  }
  // Validate strict ASCII BEFORE .toLowerCase() so Unicode like U+212A (K) cannot fold into 'k'
  if (/\s/.test(raw) || INVISIBLE_OR_BIDI_RX.test(raw) || !STRICT_ASCII_USERNAME_RX.test(raw)) {
    return { valid: false, reason: 'اسم المستخدم يقبل فقط الأحرف الإنجليزية والأرقام والنقطة والشرطة السفلية.' };
  }
  const clean = raw.toLowerCase();
  if (!/^[a-z0-9]/.test(clean) || /[_.]$/.test(clean)) {
    return { valid: false, reason: 'اسم المستخدم يجب أن يبدأ بحرف أو رقم ولا ينتهي بنقطة أو شرطة سفلية.' };
  }
  if (clean.includes('..') || clean.includes('__')) {
    return { valid: false, reason: 'لا يمكن تكرار نقطتين أو شرطتين سفليتين متتاليتين في اسم المستخدم.' };
  }
  if (RESERVED_USERNAMES.has(clean) || /^(usr_|usr-|sub_|sub-|sys_)/.test(clean)) {
    return { valid: false, reason: 'اسم المستخدم هذا محجوز للنظام، يرجى اختيار اسم آخر.' };
  }
  return { valid: true };
}

export function computePasswordEntropyBits(password: string): number {
  let poolSize = 0;
  if (/[a-z]/.test(password)) poolSize += 26;
  if (/[A-Z]/.test(password)) poolSize += 26;
  if (/[0-9]/.test(password)) poolSize += 10;
  if (/[^a-zA-Z0-9]/.test(password)) poolSize += 32;
  if (poolSize === 0) return 0;
  return password.length * Math.log2(poolSize);
}

export function validatePasswordStrength(
  password: string,
  context?: { username?: string; email?: string }
): { valid: boolean; entropyBits: number; reason?: string } {
  const pwd = typeof password === 'string' ? password : '';
  if (!pwd) return { valid: false, entropyBits: 0, reason: 'يرجى إدخال كلمة المرور.' };
  if (pwd.length < 8) return { valid: false, entropyBits: 0, reason: 'كلمة المرور يجب أن تكون 8 أحرف على الأقل.' };
  if (pwd.length > 64) return { valid: false, entropyBits: 0, reason: 'كلمة المرور يجب ألا تتجاوز 64 حرفاً.' };
  if (!/[a-zA-Z]/.test(pwd)) return { valid: false, entropyBits: 0, reason: 'كلمة المرور يجب أن تحتوي على حرف إنجليزي واحد على الأقل.' };
  if (!/[0-9]/.test(pwd)) return { valid: false, entropyBits: 0, reason: 'كلمة المرور يجب أن تحتوي على رقم واحد على الأقل.' };

  let classes = 0;
  if (/[a-z]/.test(pwd)) classes++;
  if (/[A-Z]/.test(pwd)) classes++;
  if (/[0-9]/.test(pwd)) classes++;
  if (/[^a-zA-Z0-9]/.test(pwd)) classes++;
  if (classes < 3) {
    return {
      valid: false,
      entropyBits: 0,
      reason: 'كلمة المرور يجب أن تجمع 3 فئات على الأقل (أحرف صغيرة، كبيرة، أرقام، رموز).'
    };
  }

  // Use NFKC only for weak-password/identifier substring checks; actual password remains verbatim
  const lower = pwd.normalize('NFKC').toLowerCase();
  if (COMMON_WEAK_PASSWORDS.has(lower)) {
    return { valid: false, entropyBits: 0, reason: 'كلمة المرور شائعة وضعيفة جداً، يرجى اختيار كلمة أقوى.' };
  }

  const cleanUser = String(context?.username || '').trim().normalize('NFKC').toLowerCase().replace(/^@+/, '');
  if (cleanUser.length >= 3 && lower.includes(cleanUser)) {
    return { valid: false, entropyBits: 0, reason: 'لا يمكن أن تحتوي كلمة المرور على اسم المستخدم.' };
  }

  const emailLocal = String(context?.email || '').trim().normalize('NFKC').toLowerCase().split('@')[0] || '';
  if (emailLocal.length >= 3 && lower.includes(emailLocal)) {
    return { valid: false, entropyBits: 0, reason: 'لا يمكن أن تحتوي كلمة المرور على بادئة البريد الإلكتروني.' };
  }

  const entropyBits = computePasswordEntropyBits(pwd);
  if (entropyBits < 32) {
    return { valid: false, entropyBits, reason: 'كلمة المرور منخفضة العشوائية (أقل من 32 بت).' };
  }

  return { valid: true, entropyBits };
}

/**
 * Cryptographically strong random token / ID generator using WebCrypto CSPRNG (no Math.random()).
 */
export function generateSecureRandomHex(byteLength = 16): string {
  const bytes = new Uint8Array(byteLength);
  if (typeof globalThis.crypto !== 'undefined' && globalThis.crypto.getRandomValues) {
    globalThis.crypto.getRandomValues(bytes);
  }
  return Array.from(bytes)
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
}

function bytesToBase64(bytes: Uint8Array): string {
  let binary = '';
  for (let i = 0; i < bytes.length; i++) binary += String.fromCharCode(bytes[i]);
  return btoa(binary);
}

function base64ToBytes(b64: string): Uint8Array {
  const binary = atob(b64);
  const out = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) out[i] = binary.charCodeAt(i);
  return out;
}

/**
 * PBKDF2-SHA256 local secret hashing (16-byte random salt, 100,000 iterations) for PIN & Pattern.
 */
export async function hashLocalSecretPBKDF2(secret: string): Promise<string> {
  const enc = new TextEncoder();
  const salt = new Uint8Array(16);
  globalThis.crypto.getRandomValues(salt);
  const keyMaterial = await globalThis.crypto.subtle.importKey(
    'raw',
    enc.encode(secret),
    'PBKDF2',
    false,
    ['deriveBits']
  );
  const derivedBits = await globalThis.crypto.subtle.deriveBits(
    { name: 'PBKDF2', salt, iterations: 100000, hash: 'SHA-256' },
    keyMaterial,
    256
  );
  return `pbkdf2$100000$${bytesToBase64(salt)}$${bytesToBase64(new Uint8Array(derivedBits))}`;
}

export async function verifyLocalSecretPBKDF2(secret: string, storedHash: string): Promise<boolean> {
  if (!secret || !storedHash || !storedHash.startsWith('pbkdf2$')) return false;
  const parts = storedHash.split('$');
  if (parts.length !== 4) return false;
  const iterations = Number(parts[1]);
  if (!Number.isFinite(iterations) || iterations < 10000) return false;
  const salt = base64ToBytes(parts[2]);
  const expected = base64ToBytes(parts[3]);
  const enc = new TextEncoder();
  const keyMaterial = await globalThis.crypto.subtle.importKey(
    'raw',
    enc.encode(secret),
    'PBKDF2',
    false,
    ['deriveBits']
  );
  const derivedBits = await globalThis.crypto.subtle.deriveBits(
    { name: 'PBKDF2', salt, iterations, hash: 'SHA-256' },
    keyMaterial,
    expected.length * 8
  );
  const derived = new Uint8Array(derivedBits);
  if (derived.length !== expected.length) return false;
  let diff = 0;
  for (let i = 0; i < derived.length; i++) diff |= derived[i] ^ expected[i];
  return diff === 0;
}

/**
 * Persistent CooldownStorage (`sc_cd_` prefix) with in-memory fallback
 * and 7-failure anti-spam lockout (900s / 15m).
 */
const memoryCooldownFallback = new Map<string, number>();
const memoryFailCountFallback = new Map<string, number>();

export const CooldownStorage = {
  set(key: string, seconds: number): void {
    const expiresAt = Date.now() + Math.max(0, seconds) * 1000;
    memoryCooldownFallback.set(key, expiresAt);
    try {
      localStorage.setItem(`sc_cd_${key}`, String(expiresAt));
    } catch {
      // ignore storage errors
    }
  },
  getRemainingSeconds(key: string): number {
    let expiresAt = 0;
    try {
      const raw = localStorage.getItem(`sc_cd_${key}`);
      if (raw !== null) {
        expiresAt = Number(raw || 0);
        if (expiresAt > 0) memoryCooldownFallback.set(key, expiresAt);
        else memoryCooldownFallback.delete(key);
      } else {
        memoryCooldownFallback.delete(key);
        return 0;
      }
    } catch {
      expiresAt = memoryCooldownFallback.get(key) || 0;
    }
    const rem = Math.ceil((expiresAt - Date.now()) / 1000);
    if (rem <= 0) {
      this.clear(key);
      return 0;
    }
    return rem;
  },
  clear(key: string): void {
    memoryCooldownFallback.delete(key);
    try {
      localStorage.removeItem(`sc_cd_${key}`);
    } catch {
      // ignore
    }
  },
  recordFailedUsernameAttempt(scope = 'lookup'): { locked: boolean; failures: number; remainingSeconds: number } {
    const failKey = `sc_fail_user_${scope}`;
    const lockKey = `anti_spam_${scope}`;
    let count = memoryFailCountFallback.get(failKey) || 0;
    try {
      const stored = Number(localStorage.getItem(failKey) || 0);
      if (stored > count) count = stored;
    } catch {
      // ignore
    }
    count += 1;
    memoryFailCountFallback.set(failKey, count);
    try {
      localStorage.setItem(failKey, String(count));
    } catch {
      // ignore
    }
    if (count >= 7) {
      this.set(lockKey, 900);
      return { locked: true, failures: count, remainingSeconds: 900 };
    }
    return { locked: false, failures: count, remainingSeconds: 0 };
  },
  resetFailedUsernameAttempts(scope = 'lookup'): void {
    const failKey = `sc_fail_user_${scope}`;
    const lockKey = `anti_spam_${scope}`;
    memoryFailCountFallback.delete(failKey);
    try {
      localStorage.removeItem(failKey);
    } catch {
      // ignore
    }
    this.clear(lockKey);
  }
};

export function isValidRpDomain(hostname: string): boolean {
  const clean = String(hostname || '').trim();
  if (!clean || clean.includes(':')) return false;
  if (/^\d{1,3}(\.\d{1,3}){3}$/.test(clean)) return false;
  return /^[a-z0-9.-]+$/i.test(clean);
}

/**
 * Retries a request exactly once when the server returns a transient HTTP 502 HTML gateway error.
 * Never surfaces raw HTML markup to the user.
 */
export async function fetchWith502Retry(
  input: RequestInfo | URL,
  init?: RequestInit
): Promise<{ response: Response; retried: boolean; isGatewayHtmlError: boolean; userMessage?: string }> {
  const is502Html = async (res: Response): Promise<boolean> => {
    if (res.status !== 502) return false;
    const ct = (res.headers.get('content-type') || '').toLowerCase();
    if (ct.includes('text/html')) return true;
    try {
      const sample = (await res.clone().text()).trim().toLowerCase();
      return sample.startsWith('<!doctype') || sample.startsWith('<html') || sample.includes('<body');
    } catch {
      return false;
    }
  };

  const method = String(init?.method || 'GET').toUpperCase();
  const isSafeMethod = method === 'GET' || method === 'HEAD' || method === 'OPTIONS';
  const hdrs = new Headers(init?.headers || undefined);
  const hasIdempotencyKey = Boolean(hdrs.get('idempotency-key') || hdrs.get('x-idempotency-key'));
  const canRetry = isSafeMethod || hasIdempotencyKey;

  const first = await fetch(input, init);
  if (!(await is502Html(first))) {
    return { response: first, retried: false, isGatewayHtmlError: false };
  }
  if (!canRetry) {
    return {
      response: first,
      retried: false,
      isGatewayHtmlError: true,
      userMessage: 'الخدمة غير متاحة مؤقتاً بسبب خلل لحظي في الخادم. يرجى المحاولة مرة أخرى بعد لحظات.'
    };
  }

  await new Promise((r) => setTimeout(r, 250));
  const second = await fetch(input, init);
  if (await is502Html(second)) {
    return {
      response: second,
      retried: true,
      isGatewayHtmlError: true,
      userMessage: 'الخدمة غير متاحة مؤقتاً بسبب خلل لحظي في الخادم. يرجى المحاولة مرة أخرى بعد لحظات.'
    };
  }
  return { response: second, retried: true, isGatewayHtmlError: false };
}

