import type express from "express";
import crypto from "crypto";
import fs from "fs";
import { StandardBloomFilter, CountingBloomFilter } from "./serverBloomFilters";
import { hasPaginationParams, parsePaginationParams, paginateKeyset, toEpochMs, normalizeSearchQuery, stripSearchPrefix } from "./serverPagination";

export interface AuthSecurityDeps {
  USERS_FILE: string;
  CARTS_FILE: string;
  REVOKED_USERS_FILE: string;
  SESSIONS_FILE: string;
  REVOKED_TOKENS_FILE: string;
  AUTH_SECURITY_STATE_FILE: string;
  SESSION_SECRET: string;
  SERVER_FAKE_USERNAMES: Set<string>;
  readJsonFile: <T>(filePath: string, defaultValue: T) => T;
  writeJsonFile: <T>(filePath: string, data: T) => boolean;
  sanitizeStringValue: (input: string) => string;
  getTrustedClientIp: (req: express.Request) => string;
  isRequestHttps: (req: express.Request) => boolean;
  isEmailProviderConfigured: () => boolean;
  sendSystemEmail: (args: {
    to: string;
    subject: string;
    html: string;
  }) => Promise<{ success: boolean; deliveryStatus: string; deliveryId?: string; message: string }>;
  onAccountDeleted?: (deletedUser: {
    id: string;
    username: string;
    displayName: string;
    email: string;
    canonEmail: string;
    retiredEmails?: string[];
  }) => void;
}

const SESSION_COOKIE_NAME = "sc_session";
const KEYRING_COOKIE_NAME = "sc_keyring";
const SESSION_TTL_MS = 30 * 24 * 60 * 60 * 1000; // 30 days
const MAX_CONCURRENT_SESSIONS = 20;
const MAX_KEYRING_ACCOUNTS = 8;
const MAX_KEYRING_BYTES = 3500;
const OTP_TTL_MS = 15 * 60 * 1000;
const HANDSHAKE_TTL_MS = 10 * 60 * 1000;
const BOT_CHALLENGE_TTL_MS = 3 * 60 * 1000;
const BOT_TOKEN_TTL_MS = 3 * 60 * 1000;
const STEP_UP_TTL_MS = 300 * 1000;
const WEBAUTHN_CHALLENGE_TTL_MS = 120 * 1000;
const THROTTLE_MAX_FAILURES = 5;
const THROTTLE_IDLE_RESET_MS = 30 * 60 * 1000;
const TRUSTED_DEVICE_MAX_CHANGES_24H = 3;
const NEW_DEVICE_MAX_CHANGES_48H = 1;
const PASSWORD_EVENT_WINDOW_MS = 48 * 60 * 60 * 1000;
const PASSWORD_EVENT_MAX_COUNT = 20;

const HONEYPOT_FIELD_NAMES = [
  "fax_number",
  "company_fax_number",
  "hp_website",
  "security_check_url",
  "user_fax_code"
];

const AUTOMATION_UA_SUBSTRINGS = [
  "curl", "python", "wget", "puppeteer", "selenium", "playwright",
  "headless", "phantomjs", "scrapy", "go-http-client", "axios", "postman"
];

const DISPOSABLE_EMAIL_DOMAINS = new Set([
  "mailinator.com", "tempmail.com", "temp-mail.org", "10minutemail.com",
  "guerrillamail.com", "guerrillamailblock.com", "throwaway.email", "yopmail.com",
  "sharklasers.com", "trashmail.com", "fakeinbox.com", "dispostable.com",
  "maildrop.cc", "getnada.com", "mohmal.com", "emailondeck.com",
  "mintemail.com", "burnermail.io"
]);

const RESERVED_USERNAMES = new Set([
  "admin", "administrator", "root", "system", "support", "help", "security",
  "socialcart", "fairshare", "api", "auth", "test", "user", "main", "default",
  "online", "current", "acc", "ledger", "accounts", "list", "null", "undefined",
  "guest", "owner", "mod", "usr", "sub"
]);

const COMMON_WEAK_PASSWORDS = new Set([
  "password", "password1", "password123", "12345678", "123456789", "1234567890",
  "qwerty123", "qwerty1234", "admin123", "letmein123", "welcome123", "abc12345",
  "iloveyou1", "monkey123", "dragon123", "master123", "sunshine1", "princess1",
  "football1", "pass1234"
]);

const SUPPORTED_STEP_UP_ACTIONS = new Set([
  "CHANGE_PASSWORD",
  "CHANGE_EMAIL",
  "DELETE_ACCOUNT",
  "UPDATE_SECURITY_LOCK",
  "MANAGE_2FA",
  "UPDATE_PROFILE",
  "APP_UNLOCK"
]);

const PUBLIC_BYPASS_PATHS = new Set([
  "/api/auth/login",
  "/api/auth/google",
  "/auth/google",
  "/api/auth/google/status",
  "/auth/google/status",
  "/api/auth/logout",
  "/api/auth/handshake",
  "/api/auth/check-availability",
  "/api/auth/check-unique",
  "/api/users/check-unique",
  "/api/auth/register",
  "/api/auth/register-init",
  "/api/auth/register-verify",
  "/api/auth/register-resend-otp",
  "/api/auth/send-reset-otp",
  "/api/auth/reset-password-with-otp",
  "/auth/reset-password-with-otp",
  "/api/auth/bot-challenge",
  "/api/auth/verify-bot-challenge",
  "/api/security/verify-captcha"
]);

const BASE32_ALPHABET = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";

// =======================================================
// Cryptographic & Validation Utilities
// =======================================================
function timingSafeStringEqual(a: string, b: string): boolean {
  const bufA = Buffer.from(String(a), "utf8");
  const bufB = Buffer.from(String(b), "utf8");
  if (bufA.length !== bufB.length) {
    crypto.timingSafeEqual(bufA, Buffer.alloc(bufA.length));
    return false;
  }
  return crypto.timingSafeEqual(bufA, bufB);
}

function hashTokenSha256(rawToken: string): string {
  return crypto.createHash("sha256").update(String(rawToken)).digest("hex");
}

function hashPasswordScrypt(plain: string): string {
  const salt = crypto.randomBytes(16).toString("hex");
  const derived = crypto.scryptSync(plain, salt, 32).toString("hex");
  return `scrypt$${salt}$${derived}`;
}

function verifyLiteralPasswordTimingSafe(input: unknown, stored: unknown): boolean {
  if (typeof input !== "string" || typeof stored !== "string" || stored.length === 0) return false;
  if (stored.startsWith("scrypt$")) {
    const parts = stored.split("$");
    if (parts.length !== 3) return false;
    try {
      const salt = parts[1];
      const expectedHex = parts[2];
      const derived = crypto.scryptSync(input, salt, expectedHex.length / 2).toString("hex");
      return timingSafeStringEqual(derived, expectedHex);
    } catch {
      return false;
    }
  }
  return timingSafeStringEqual(input, stored);
}

const INVISIBLE_OR_BIDI_RX = /[\u0000-\u001F\u007F-\u009F\u00AD\u034F\u061C\u180E\u200B-\u200F\u202A-\u202E\u2060-\u206F\uFEFF]/;
const STRICT_ASCII_EMAIL_RX = /^[\x21-\x7E]+$/;
const STRICT_ASCII_USERNAME_RX = /^[a-zA-Z0-9_.]+$/;

function canonicalizeEmail(email: string): string {
  const trimmed = String(email || "").trim();
  const isAscii = !INVISIBLE_OR_BIDI_RX.test(trimmed) && STRICT_ASCII_EMAIL_RX.test(trimmed);
  const clean = isAscii
    ? trimmed.toLowerCase()
    : (/[\u037E\u1FEF\u212A]/.test(trimmed) ? trimmed : trimmed.normalize("NFC"));
  const atIdx = clean.lastIndexOf("@");
  if (atIdx <= 0) return clean;
  let local = clean.slice(0, atIdx);
  let domain = clean.slice(atIdx + 1);
  if (domain === "googlemail.com") domain = "gmail.com";
  if (domain === "gmail.com") {
    const plusIdx = local.indexOf("+");
    if (plusIdx >= 0) local = local.slice(0, plusIdx);
    local = local.replace(/\./g, "");
  }
  return `${local}@${domain}`;
}

function maskEmailAddress(email: string): string {
  const clean = String(email || "").trim();
  const atIdx = clean.indexOf("@");
  if (atIdx <= 1) return clean ? `***${clean.slice(atIdx)}` : "";
  const local = clean.slice(0, atIdx);
  const domain = clean.slice(atIdx + 1);
  return `${local.length <= 3 ? local[0] : local.slice(0, 2)}***@${domain}`;
}

function normalizeOtpDigits(raw: unknown): string {
  if (raw === undefined || raw === null) return "";
  let s = String(raw);
  s = s.replace(/[\u200B-\u200D\uFEFF]/g, "");
  s = s.replace(/[\u200E\u200F\u202A-\u202E\u2066-\u2069]/g, "");
  s = s.replace(/[\u00A0\s\-_]/g, "");
  s = s.replace(/[\u0660-\u0669]/g, ch => String(ch.charCodeAt(0) - 0x0660));
  s = s.replace(/[\u06F0-\u06F9]/g, ch => String(ch.charCodeAt(0) - 0x06F0));
  s = s.replace(/[\uFF10-\uFF19]/g, ch => String(ch.charCodeAt(0) - 0xFF10));
  return s.replace(/\D/g, "").slice(0, 6);
}

function hasNonEmptyValue(val: unknown): boolean {
  if (val === undefined || val === null) return false;
  return String(val).trim().length > 0;
}

function isHoneypotTriggered(body: any): boolean {
  if (!body || typeof body !== "object") return false;
  for (const field of HONEYPOT_FIELD_NAMES) {
    if (hasNonEmptyValue(body[field])) return true;
  }
  if (Array.isArray(body.accounts)) {
    for (const acc of body.accounts) {
      if (acc && typeof acc === "object") {
        for (const field of HONEYPOT_FIELD_NAMES) {
          if (hasNonEmptyValue(acc[field])) return true;
        }
      }
    }
  }
  return false;
}

function isDisposableEmail(email: string): boolean {
  const raw = String(email || "").trim().normalize("NFC");
  if (!raw || INVISIBLE_OR_BIDI_RX.test(raw) || !STRICT_ASCII_EMAIL_RX.test(raw)) return false;
  const clean = raw.toLowerCase();
  const atIdx = clean.lastIndexOf("@");
  if (atIdx <= 0) return false;
  return DISPOSABLE_EMAIL_DOMAINS.has(clean.slice(atIdx + 1));
}

function validateEmailFormat(email: string): { valid: boolean; reason?: string } {
  const raw = String(email || "").trim();
  if (!raw) return { valid: false, reason: "صيغة البريد الإلكتروني غير صالحة." };
  // Enforce strict printable ASCII (no ZWSP, BiDi, homoglyphs, U+0130, U+212A) BEFORE .toLowerCase()
  if (INVISIBLE_OR_BIDI_RX.test(raw) || !STRICT_ASCII_EMAIL_RX.test(raw)) {
    return { valid: false, reason: "البريد الإلكتروني يجب أن يحتوي فقط على أحرف إنجليزية وأرقام ورموز قياسية (ASCII) بدون أحرف مخفية." };
  }
  const clean = raw.toLowerCase();
  if (clean.length < 6 || clean.length > 128) {
    return { valid: false, reason: "صيغة البريد الإلكتروني غير صالحة (6 إلى 128 حرفاً)." };
  }
  const parts = clean.split("@");
  if (parts.length !== 2) return { valid: false, reason: "صيغة البريد الإلكتروني غير صالحة." };
  const [local, domain] = parts;
  if (!local || local.length > 64 || local.includes("..") || local.startsWith(".") || local.endsWith(".")) {
    return { valid: false, reason: "صيغة الجزء المحلي من البريد الإلكتروني غير صالحة." };
  }
  if (!domain || domain.includes("..") || domain.startsWith(".") || domain.endsWith(".") || !domain.includes(".")) {
    return { valid: false, reason: "صيغة نطاق البريد الإلكتروني غير صالحة." };
  }
  const tld = domain.slice(domain.lastIndexOf(".") + 1);
  if (tld.length < 2 || !/^[a-z]+$/.test(tld)) {
    return { valid: false, reason: "لاحقة نطاق البريد الإلكتروني غير صالحة." };
  }
  if (!/^[a-z0-9._%+'-]+@[a-z0-9.-]+\.[a-z]{2,}$/.test(clean)) {
    return { valid: false, reason: "صيغة البريد الإلكتروني غير صالحة." };
  }
  if (isDisposableEmail(clean)) {
    return { valid: false, reason: "نطاقات البريد المؤقت غير مسموح بها." };
  }
  return { valid: true };
}

function validateUsernameFormat(username: string): { valid: boolean; reason?: string } {
  const raw = String(username || "").trim();
  if (raw.length < 3 || raw.length > 25) {
    return { valid: false, reason: "اسم المستخدم يجب أن يكون بين 3 و25 حرفاً." };
  }
  // Enforce strict ASCII BEFORE .toLowerCase() so Unicode like U+212A (K) cannot fold into 'k'
  if (/\s/.test(raw) || INVISIBLE_OR_BIDI_RX.test(raw) || !STRICT_ASCII_USERNAME_RX.test(raw)) {
    return { valid: false, reason: "اسم المستخدم يقبل فقط الأحرف الإنجليزية والأرقام والنقطة والشرطة السفلية." };
  }
  const clean = raw.toLowerCase();
  if (!/^[a-z0-9]/.test(clean) || /[_.]$/.test(clean)) {
    return { valid: false, reason: "اسم المستخدم يجب أن يبدأ بحرف أو رقم ولا ينتهي بنقطة أو شرطة سفلية." };
  }
  if (clean.includes("..") || clean.includes("__")) {
    return { valid: false, reason: "لا يمكن تكرار نقطتين أو شرطتين سفليتين متتاليتين في اسم المستخدم." };
  }
  if (RESERVED_USERNAMES.has(clean) || /^(usr_|usr-|sub_|sub-|sys_)/.test(clean)) {
    return { valid: false, reason: "اسم المستخدم هذا محجوز للنظام، يرجى اختيار اسم آخر." };
  }
  return { valid: true };
}

function computePasswordEntropyBits(password: string): number {
  let pool = 0;
  if (/[a-z]/.test(password)) pool += 26;
  if (/[A-Z]/.test(password)) pool += 26;
  if (/[0-9]/.test(password)) pool += 10;
  if (/[^a-zA-Z0-9]/.test(password)) pool += 32;
  return pool > 0 ? password.length * Math.log2(pool) : 0;
}

function validatePasswordStrength(password: string, context?: { username?: string; email?: string }): { valid: boolean; reason?: string; entropyBits: number } {
  const pwd = typeof password === "string" ? password : "";
  if (!pwd) return { valid: false, entropyBits: 0, reason: "يرجى إدخال كلمة المرور." };
  if (pwd.length < 8) return { valid: false, entropyBits: 0, reason: "كلمة المرور يجب أن تكون 8 أحرف على الأقل." };
  if (pwd.length > 64) return { valid: false, entropyBits: 0, reason: "كلمة المرور يجب ألا تتجاوز 64 حرفاً." };
  if (!/[a-zA-Z]/.test(pwd)) return { valid: false, entropyBits: 0, reason: "كلمة المرور يجب أن تحتوي على حرف إنجليزي واحد على الأقل." };
  if (!/[0-9]/.test(pwd)) return { valid: false, entropyBits: 0, reason: "كلمة المرور يجب أن تحتوي على رقم واحد على الأقل." };
  let classes = 0;
  if (/[a-z]/.test(pwd)) classes++;
  if (/[A-Z]/.test(pwd)) classes++;
  if (/[0-9]/.test(pwd)) classes++;
  if (/[^a-zA-Z0-9]/.test(pwd)) classes++;
  if (classes < 3) {
    return { valid: false, entropyBits: 0, reason: "كلمة المرور يجب أن تجمع 3 فئات على الأقل (صغيرة/كبيرة/رقم/رمز)." };
  }
  // Use NFKC only for weak-password/identifier substring checks; actual password remains verbatim
  const lower = pwd.normalize("NFKC").toLowerCase();
  if (COMMON_WEAK_PASSWORDS.has(lower)) {
    return { valid: false, entropyBits: 0, reason: "كلمة المرور شائعة وضعيفة جداً، يرجى اختيار كلمة أقوى." };
  }
  const uname = String(context?.username || "").trim().normalize("NFKC").toLowerCase().replace(/^@+/, "");
  if (uname.length >= 3 && lower.includes(uname)) {
    return { valid: false, entropyBits: 0, reason: "لا يمكن أن تحتوي كلمة المرور على اسم المستخدم." };
  }
  const emailLocal = String(context?.email || "").trim().normalize("NFKC").toLowerCase().split("@")[0] || "";
  if (emailLocal.length >= 3 && lower.includes(emailLocal)) {
    return { valid: false, entropyBits: 0, reason: "لا يمكن أن تحتوي كلمة المرور على بادئة البريد الإلكتروني." };
  }
  const entropyBits = computePasswordEntropyBits(pwd);
  if (entropyBits < 32) {
    return { valid: false, entropyBits, reason: "كلمة المرور منخفضة العشوائية (أقل من 32 بت)." };
  }
  return { valid: true, entropyBits };
}

export const SAFE_IMAGE_DATA_URL_RX =
  /^data:image\/(png|jpeg|jpg|webp|avif|gif);base64,([A-Za-z0-9+/=]+)$/i;

const AVIF_COMPAT_BRANDS = new Set(["avif", "avis", "mif1", "msf1"]);

function verifyImageMagicBytes(mimeSubType: string, header: Buffer): boolean {
  if (header.length < 4) return false;
  switch (mimeSubType) {
    case "png":
      return header[0] === 0x89 && header[1] === 0x50 && header[2] === 0x4e && header[3] === 0x47;
    case "jpeg":
    case "jpg":
      return header[0] === 0xff && header[1] === 0xd8 && header[2] === 0xff;
    case "gif":
      return header.subarray(0, 4).toString("ascii") === "GIF8";
    case "webp":
      return (
        header.length >= 12 &&
        header.subarray(0, 4).toString("ascii") === "RIFF" &&
        header.subarray(8, 12).toString("ascii") === "WEBP"
      );
    case "avif": {
      if (header.length < 12) return false;
      const boxType = header.subarray(4, 8).toString("ascii");
      const majorBrand = header.subarray(8, 12).toString("ascii");
      if (boxType !== "ftyp") return false;
      if (AVIF_COMPAT_BRANDS.has(majorBrand)) return true;
      // Check compatible brands if enough header bytes are present
      for (let off = 16; off + 4 <= header.length; off += 4) {
        if (AVIF_COMPAT_BRANDS.has(header.subarray(off, off + 4).toString("ascii"))) {
          return true;
        }
      }
      return false;
    }
    default:
      return false;
  }
}

export function isSafeImageDataUrl(
  raw: unknown,
  maxBytes = 2 * 1024 * 1024
): { valid: boolean; reason?: string; mimeType?: string } {
  if (typeof raw !== "string") {
    return { valid: false, reason: "بيانات الصورة غير صالحة." };
  }
  const val = raw.trim();
  const match = SAFE_IMAGE_DATA_URL_RX.exec(val);
  if (!match) {
    return { valid: false, reason: "نوع الصورة أو ترميز Base64 غير مسموح به." };
  }
  const mimeSubType = match[1].toLowerCase();
  const b64 = match[2];
  const noPad = b64.replace(/=+$/, "");
  const padding = b64.length - noPad.length;
  if (padding > 2 || b64.length % 4 !== 0 || noPad.includes("=")) {
    return { valid: false, reason: "ترميز Base64 للصورة غير صالح." };
  }
  const byteSize = Math.floor((b64.length * 3) / 4) - padding;
  if (byteSize < 12) {
    return { valid: false, reason: "محتوى الصورة تالف أو قصير جداً." };
  }
  if (byteSize > maxBytes) {
    const maxMb = Math.max(1, Math.round(maxBytes / (1024 * 1024)));
    return { valid: false, reason: `حجم الصورة يتجاوز الحد الأقصى (${maxMb} ميجابايت).` };
  }
  try {
    // Decode only the header bytes to verify the true file signature cheaply
    const headerBuf = Buffer.from(b64.slice(0, 64), "base64");
    if (!verifyImageMagicBytes(mimeSubType, headerBuf)) {
      return { valid: false, reason: "توقيع ملف الصورة (Magic Bytes) لا يطابق صيغتها المعلنة." };
    }
  } catch {
    return { valid: false, reason: "ترميز Base64 للصورة غير صالح." };
  }
  return { valid: true, mimeType: `image/${mimeSubType === "jpg" ? "jpeg" : mimeSubType}` };
}

function isSafeAvatarUrl(raw: unknown): { valid: boolean; reason?: string } {
  if (typeof raw !== "string") return { valid: false, reason: "رابط الصورة الشخصية غير صالح." };
  const val = raw.trim();
  if (!val) return { valid: true };
  if (/^data:/i.test(val)) {
    const check = isSafeImageDataUrl(val, 2 * 1024 * 1024);
    if (!check.valid) return { valid: false, reason: check.reason || "نوع الصورة غير مسموح به." };
    return { valid: true };
  }
  if (/^javascript:/i.test(val) || /^vbscript:/i.test(val)) {
    return { valid: false, reason: "نوع الصورة أو البروتوكول غير مسموح به." };
  }
  if (val.length > 2048 || /\s/.test(val)) {
    return { valid: false, reason: "رابط الصورة طويل جداً أو يحتوي مسافات غير صالحة." };
  }
  try {
    const parsed = new URL(val);
    if (parsed.protocol !== "https:") return { valid: false, reason: "يجب استخدام رابط HTTPS آمن للصورة الشخصية." };
    if (parsed.username || parsed.password) return { valid: false, reason: "لا يُسمح ببيانات دخول داخل رابط الصورة." };
    return { valid: true };
  } catch {
    return { valid: false, reason: "صيغة رابط الصورة غير صالحة." };
  }
}

function validatePatternFormat(raw: unknown): { valid: boolean; normalized: string } {
  if (raw === undefined || raw === null) return { valid: false, normalized: "" };
  const s = String(raw).trim();
  if (!s) return { valid: false, normalized: "" };
  const parts = s.includes("-") || s.includes(",") ? s.split(/[-,\s]+/).filter(Boolean) : s.split("");
  if (parts.length < 4 || parts.length > 9) return { valid: false, normalized: "" };
  if (!parts.every(p => /^[0-8]$/.test(p))) return { valid: false, normalized: "" };
  if (new Set(parts).size < 4) return { valid: false, normalized: "" };
  return { valid: true, normalized: parts.join("-") };
}

function isAuthorizedLiveTestBot(req: express.Request): boolean {
  const configured = String(process.env.LIVE_TEST_BOT_SECRET || "").trim();
  const provided = String(req.headers["x-live-test-secret"] || "").trim();
  if (configured.length >= 16 && provided.length > 0 && timingSafeStringEqual(provided, configured)) {
    return true;
  }
  return false;
}

function shouldSkipOtpCooldownForTest(req: express.Request): boolean {
  return (
    process.env.NODE_ENV !== "production" &&
    String(req.headers["x-skip-otp-cooldown"] || "").trim().toLowerCase() === "true" &&
    isAuthorizedLiveTestBot(req)
  );
}

// =======================================================
// RFC 6238 TOTP Helpers (30s step, ±1 window, replay guard)
// =======================================================
function base32Encode(buf: Buffer): string {
  let bits = 0;
  let value = 0;
  let out = "";
  for (let i = 0; i < buf.length; i++) {
    value = (value << 8) | buf[i];
    bits += 8;
    while (bits >= 5) {
      out += BASE32_ALPHABET[(value >>> (bits - 5)) & 31];
      bits -= 5;
    }
  }
  if (bits > 0) out += BASE32_ALPHABET[(value << (5 - bits)) & 31];
  return out;
}

function base32Decode(str: string): Buffer {
  // Strip non-ASCII BEFORE .toUpperCase() so Unicode chars like ı/ſ/ß cannot fold into Base32 alphabet
  const asciiOnly = String(str || "").replace(/[^a-zA-Z2-7]/g, "");
  const clean = asciiOnly.toUpperCase();
  let bits = 0;
  let value = 0;
  const out: number[] = [];
  for (let i = 0; i < clean.length; i++) {
    const idx = BASE32_ALPHABET.indexOf(clean[i]);
    if (idx < 0) continue;
    value = (value << 5) | idx;
    bits += 5;
    if (bits >= 8) {
      out.push((value >>> (bits - 8)) & 0xff);
      bits -= 8;
    }
  }
  return Buffer.from(out);
}

function generateTotpForStep(secretBase32: string, step: number): string {
  const key = base32Decode(secretBase32);
  const counter = Buffer.alloc(8);
  counter.writeUInt32BE(Math.floor(step / 0x100000000), 0);
  counter.writeUInt32BE(step >>> 0, 4);
  const hmac = crypto.createHmac("sha1", key).update(counter).digest();
  const offset = hmac[hmac.length - 1] & 0x0f;
  const code =
    ((hmac[offset] & 0x7f) << 24) |
    ((hmac[offset + 1] & 0xff) << 16) |
    ((hmac[offset + 2] & 0xff) << 8) |
    (hmac[offset + 3] & 0xff);
  return String(code % 1000000).padStart(6, "0");
}

function verifyTotpWithWindow(secretBase32: string, inputCode: string, lastUsedStep?: number): { valid: boolean; matchedStep?: number; replayed?: boolean } {
  const cleanCode = normalizeOtpDigits(inputCode);
  if (cleanCode.length !== 6 || !secretBase32) return { valid: false };
  const currentStep = Math.floor(Date.now() / 30000);
  for (const delta of [0, -1, 1]) {
    const step = currentStep + delta;
    const expected = generateTotpForStep(secretBase32, step);
    if (timingSafeStringEqual(cleanCode, expected)) {
      if (typeof lastUsedStep === "number" && step <= lastUsedStep) {
        return { valid: false, replayed: true };
      }
      return { valid: true, matchedStep: step };
    }
  }
  return { valid: false };
}

function generateBackupCodes(): { plainCodes: string[]; hashedCodes: string[] } {
  const plainCodes: string[] = [];
  const hashedCodes: string[] = [];
  for (let i = 0; i < 8; i++) {
    const code = `${crypto.randomBytes(2).toString("hex").toUpperCase()}-${crypto.randomBytes(2).toString("hex").toUpperCase()}`;
    plainCodes.push(code);
    hashedCodes.push(hashPasswordScrypt(code));
  }
  return { plainCodes, hashedCodes };
}

function tryConsumeBackupCode(user: any, rawCode: string): { valid: boolean; remainingHashes: string[] } {
  const trimmed = String(rawCode || "").trim();
  const hashes: string[] = Array.isArray(user?.twoFactorBackupCodes) ? user.twoFactorBackupCodes : [];
  // Require strict ASCII hex/dash BEFORE .toUpperCase() so ligatures like ﬀ (U+FB00) cannot fold into FF
  if (!trimmed || !/^[0-9a-fA-F-]+$/.test(trimmed) || hashes.length === 0) {
    return { valid: false, remainingHashes: hashes };
  }
  const normalized = trimmed.toUpperCase();
  const idx = hashes.findIndex(h => typeof h === "string" && verifyLiteralPasswordTimingSafe(normalized, h));
  if (idx < 0) return { valid: false, remainingHashes: hashes };
  const remainingHashes = hashes.filter((_, i) => i !== idx);
  return { valid: true, remainingHashes };
}

// =======================================================
// SVG Path-Only Obfuscated Math Challenge Generator (No <text>)
// =======================================================
const DIGIT_SEGMENTS: Record<string, string[]> = {
  "0": ["M2,2 L12,2 L12,18 L2,18 Z"],
  "1": ["M7,2 L7,18 M4,5 L7,2 M4,18 L10,18"],
  "2": ["M2,5 L4,2 L10,2 L12,5 L12,9 L2,18 L12,18"],
  "3": ["M2,3 L11,3 L12,6 L9,10 L12,13 L11,18 L2,18 M5,10 L9,10"],
  "4": ["M10,18 L10,2 L2,12 L13,12"],
  "5": ["M12,2 L3,2 L2,9 L10,9 L12,12 L11,18 L2,18"],
  "6": ["M11,2 L4,2 L2,8 L2,16 L5,18 L10,18 L12,15 L12,11 L9,9 L2,9"],
  "7": ["M2,2 L12,2 L6,18"],
  "8": ["M4,2 L10,2 L12,5 L10,10 L4,10 L2,5 Z M4,10 L10,10 L12,14 L10,18 L4,18 L2,14 Z"],
  "9": ["M12,11 L4,11 L2,8 L2,4 L5,2 L10,2 L12,5 L12,15 L9,18 L3,18"],
  "+": ["M7,4 L7,16 M1,10 L13,10"],
  "-": ["M2,10 L12,10"],
  "×": ["M2,5 L12,15 M12,5 L2,15"],
  "=": ["M2,7 L12,7 M2,13 L12,13"],
  "?": ["M2,5 L5,2 L10,2 L12,5 L11,9 L7,11 L7,14 M7,17 L7,18"]
};

function jitterPath(d: string, ox: number, oy: number, rotDeg: number): string {
  const j = () => (crypto.randomInt(-8, 9) / 10);
  const transformed = d.replace(/(-?\d+(?:\.\d+)?),(-?\d+(?:\.\d+)?)/g, (_m, x, y) => {
    const nx = Number(x) + j();
    const ny = Number(y) + j();
    return `${nx.toFixed(1)},${ny.toFixed(1)}`;
  });
  return `<path d="${transformed}" transform="translate(${ox.toFixed(1)},${oy.toFixed(1)}) rotate(${rotDeg.toFixed(1)},7,10)" fill="none" stroke="#1e293b" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round" />`;
}

function generateObfuscatedMathSvg(expression: string): string {
  const chars = `${expression}=?`.split("");
  const width = Math.max(180, chars.length * 22 + 30);
  const height = 52;
  const pathNodes: string[] = [];

  // Character glyphs rendered strictly as jittered <path> elements
  chars.forEach((ch, idx) => {
    const segs = DIGIT_SEGMENTS[ch];
    if (!segs) return;
    const baseX = 14 + idx * 21 + crypto.randomInt(-2, 3);
    const baseY = 14 + crypto.randomInt(-3, 4);
    const rot = crypto.randomInt(-11, 12);
    for (const seg of segs) {
      pathNodes.push(jitterPath(seg, baseX, baseY, rot));
    }
  });

  // Noise curves & decoy strokes
  for (let i = 0; i < 4; i++) {
    const y1 = crypto.randomInt(6, height - 6);
    const y2 = crypto.randomInt(6, height - 6);
    const cy = crypto.randomInt(4, height - 4);
    const cx = crypto.randomInt(20, width - 20);
    pathNodes.push(`<path d="M2,${y1} Q${cx},${cy} ${width - 2},${y2}" fill="none" stroke="#94a3b8" stroke-width="0.9" opacity="0.55" />`);
  }

  // Subtle decoy segment (same color family)
  pathNodes.push(`<path d="M${crypto.randomInt(10, width - 20)},${crypto.randomInt(4, 12)} L${crypto.randomInt(20, width - 10)},${crypto.randomInt(36, 48)}" fill="none" stroke="#64748b" stroke-width="0.8" opacity="0.35" />`);

  // Fisher-Yates shuffle of DOM node order so path sequence doesn't leak reading order
  for (let i = pathNodes.length - 1; i > 0; i--) {
    const j = crypto.randomInt(0, i + 1);
    const tmp = pathNodes[i];
    pathNodes[i] = pathNodes[j];
    pathNodes[j] = tmp;
  }

  return `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}" role="img" aria-label="تحدي التحقق البشري"><rect width="100%" height="100%" rx="8" fill="#f8fafc" />${pathNodes.join("")}</svg>`;
}

// =======================================================
// ECDSA P-256 WebAuthn Signature Verification Helper
// =======================================================
function verifyEcdsaSignature(publicKeySpkiBase64: string, payload: Buffer, sigBase64: string): boolean {
  try {
    const spkiDer = Buffer.from(publicKeySpkiBase64, "base64");
    const pubKey = crypto.createPublicKey({ key: spkiDer, format: "der", type: "spki" });
    const sigBuf = Buffer.from(sigBase64, "base64");
    // Try DER first, then IEEE-P1363 (raw 64-byte)
    if (crypto.verify("sha256", payload, pubKey, sigBuf)) return true;
    if (sigBuf.length === 64) {
      return crypto.verify("sha256", payload, { key: pubKey, dsaEncoding: "ieee-p1363" }, sigBuf);
    }
    return false;
  } catch {
    return false;
  }
}

// =======================================================
// Main Route Registration Function
// =======================================================
export function registerAuthSecurityRoutes(app: express.Express, deps: AuthSecurityDeps) {
  const {
    USERS_FILE,
    CARTS_FILE,
    REVOKED_USERS_FILE,
    SESSIONS_FILE,
    REVOKED_TOKENS_FILE,
    AUTH_SECURITY_STATE_FILE,
    SESSION_SECRET,
    SERVER_FAKE_USERNAMES,
    readJsonFile: rawReadJsonFile,
    writeJsonFile: rawWriteJsonFile,
    sanitizeStringValue,
    getTrustedClientIp,
    isRequestHttps,
    isEmailProviderConfigured,
    sendSystemEmail,
    onAccountDeleted
  } = deps;

  // --- In-Memory User Index + Bloom Filters (negative-lookup fast paths; always verified against exact stores) ---
  let usersMemoryCache: any[] | null = null;
  let usersFileStamp = "";
  const usersById = new Map<string, any>();
  const usersByUsername = new Map<string, Set<string>>();
  const usersByEmail = new Map<string, Set<string>>();
  const usernameBloom = new CountingBloomFilter(2048, 0.001);
  const emailBloom = new CountingBloomFilter(2048, 0.001);
  const revokedTokensBloom = new StandardBloomFilter(4096, 0.001);
  const revokedUsersBloom = new StandardBloomFilter(2048, 0.001);
  const retiredEmailBloom = new CountingBloomFilter(2048, 0.001);

  function getUsersFileStamp(): string {
    try {
      const st = fs.statSync(USERS_FILE);
      return `${st.ino}:${st.size}:${st.mtimeMs}:${st.ctimeMs}`;
    } catch {
      return "missing";
    }
  }

  function addIndexEntry(map: Map<string, Set<string>>, key: string, userId: string) {
    if (!key || !userId) return;
    let set = map.get(key);
    if (!set) {
      set = new Set<string>();
      map.set(key, set);
    }
    set.add(userId);
  }

  function rebuildUserIndexes(list: any[]) {
    usersById.clear();
    usersByUsername.clear();
    usersByEmail.clear();
    const unameKeys: string[] = [];
    const emailKeys: string[] = [];

    for (const u of list) {
      if (!u || typeof u !== "object" || !u.id) continue;
      usersById.set(u.id, u);
      if (u.username) {
        const rawU = String(u.username).trim().replace(/\s+/g, "");
        if (STRICT_ASCII_USERNAME_RX.test(rawU)) {
          const cleanU = rawU.toLowerCase();
          addIndexEntry(usersByUsername, cleanU, u.id);
          unameKeys.push(cleanU);
        }
      }
      if (u.email) {
        const rawE = String(u.email).trim();
        const lowerE = rawE.toLowerCase();
        const canonE = canonicalizeEmail(rawE);
        if (lowerE) {
          addIndexEntry(usersByEmail, lowerE, u.id);
          emailKeys.push(lowerE);
        }
        if (canonE && canonE !== lowerE) {
          addIndexEntry(usersByEmail, canonE, u.id);
          emailKeys.push(canonE);
        }
      }
    }
    usernameBloom.rebuild(unameKeys);
    emailBloom.rebuild(emailKeys);
  }

  function ensureFreshUserCache(): any[] {
    const stamp = getUsersFileStamp();
    if (usersMemoryCache === null || stamp !== usersFileStamp) {
      const loaded = rawReadJsonFile<any[]>(USERS_FILE, []);
      usersMemoryCache = Array.isArray(loaded) ? loaded : [];
      usersFileStamp = stamp;
      rebuildUserIndexes(usersMemoryCache);
    }
    return usersMemoryCache;
  }

  function readJsonFile<T>(filePath: string, defaultValue: T): T {
    if (filePath === USERS_FILE) {
      return ensureFreshUserCache().slice() as unknown as T;
    }
    return rawReadJsonFile<T>(filePath, defaultValue);
  }

  function writeJsonFile<T>(filePath: string, data: T): boolean {
    const ok = rawWriteJsonFile<T>(filePath, data);
    if (filePath === USERS_FILE && ok) {
      usersMemoryCache = Array.isArray(data) ? data.slice() : [];
      usersFileStamp = getUsersFileStamp();
      rebuildUserIndexes(usersMemoryCache);
    }
    return ok;
  }

  function findUserById(userId: string): any | undefined {
    if (!userId) return undefined;
    ensureFreshUserCache();
    return usersById.get(userId);
  }

  // --- Persistent Stores ---
  interface SessionEntry {
    sessionId: string;
    userId: string;
    deviceId: string;
    userAgent: string;
    ip: string;
    createdAt: number;
    lastActiveAt: number;
    expiresAt: number;
  }
  interface ThrottleRecord {
    failures: number;
    lockLevel: number;
    lockedUntil: number;
    lastAttemptAt: number;
  }
  interface OtpRateRecord {
    timestamps: number[];
    lastSentAt: number;
  }
  interface PendingOtpRecord {
    code: string;
    userId: string;
    email: string;
    canonicalEmail: string;
    pendingNewEmail?: string;
    isOldEmail?: boolean;
    isUnverified?: boolean;
    expiresAt: number;
    createdAt: number;
    attempts: number;
    resends?: number;
    displayName?: string;
    username?: string;
    passwordHash?: string;
    originDevice?: string;
  }
  interface HandshakeRecord {
    token: string;
    ip: string;
    userAgent: string;
    createdAt: number;
    expiresAt: number;
    usedChecks: number;
    maxChecks: number;
  }
  interface BotChallengeRecord {
    id: string;
    answer: number;
    ip: string;
    userAgent: string;
    createdAt: number;
    expiresAt: number;
  }
  interface BotTokenRecord {
    token: string;
    ip: string;
    userAgent: string;
    createdAt: number;
    expiresAt: number;
  }
  interface StepUpTokenRecord {
    token: string;
    userId: string;
    action: string;
    expiresAt: number;
    consumed: boolean;
  }
  interface PersistedSecurityState {
    throttles: Record<string, ThrottleRecord>;
    otpRates: Record<string, OtpRateRecord>;
    pendingEmailChanges: Record<string, PendingOtpRecord>;
    pendingVerifyOtps: Record<string, PendingOtpRecord>;
    pendingResetOtps: Record<string, PendingOtpRecord>;
    pendingDeleteOtps: Record<string, PendingOtpRecord>;
    pendingRegistrations: Record<string, PendingOtpRecord>;
    retiredEmails: Record<string, string>; // canonEmail -> userId (for login rejection only; released for reuse!)
    botQuarantine: Record<string, number>; // ip -> quarantinedUntil
    botStrikes: Record<string, number[]>; // ip -> timestamps
    botVerifyFails: Record<string, number[]>; // ip -> timestamps
    handshakes: Record<string, HandshakeRecord>;
    botChallenges: Record<string, BotChallengeRecord>;
    botTokens: Record<string, BotTokenRecord>;
  }

  const initialSessionsObj = readJsonFile<Record<string, SessionEntry>>(SESSIONS_FILE, {});
  const sessionsStore = new Map<string, SessionEntry>(
    Object.entries(initialSessionsObj && typeof initialSessionsObj === "object" ? initialSessionsObj : {})
  );

  // Expiration-based retention ONLY (NO fixed 5,000 cap!)
  const initialRevokedTokens = readJsonFile<Record<string, number>>(REVOKED_TOKENS_FILE, {});
  const revokedTokensStore = new Map<string, number>(
    Object.entries(initialRevokedTokens && typeof initialRevokedTokens === "object" ? initialRevokedTokens : {})
  );
  revokedTokensBloom.rebuild(revokedTokensStore.keys());

  const initialRevokedIds = readJsonFile<string[]>(REVOKED_USERS_FILE, []);
  const revokedDeletedUserIds = new Set<string>(Array.isArray(initialRevokedIds) ? initialRevokedIds.filter(Boolean) : []);
  revokedUsersBloom.rebuild(revokedDeletedUserIds);

  const defaultState: PersistedSecurityState = {
    throttles: {},
    otpRates: {},
    pendingEmailChanges: {},
    pendingVerifyOtps: {},
    pendingResetOtps: {},
    pendingDeleteOtps: {},
    pendingRegistrations: {},
    retiredEmails: {},
    botQuarantine: {},
    botStrikes: {},
    botVerifyFails: {},
    handshakes: {},
    botChallenges: {},
    botTokens: {}
  };
  const loadedState = readJsonFile<Partial<PersistedSecurityState>>(AUTH_SECURITY_STATE_FILE, defaultState) || {};
  const authThrottleStore = new Map<string, ThrottleRecord>(Object.entries(loadedState.throttles || {}));
  const otpRateStore = new Map<string, OtpRateRecord>(Object.entries(loadedState.otpRates || {}));
  const pendingEmailChangeOtps = new Map<string, PendingOtpRecord>(Object.entries(loadedState.pendingEmailChanges || {}));
  const pendingEmailVerifyOtps = new Map<string, PendingOtpRecord>(Object.entries(loadedState.pendingVerifyOtps || {}));
  const pendingResetOtps = new Map<string, PendingOtpRecord>(Object.entries(loadedState.pendingResetOtps || {}));
  const pendingDeleteOtps = new Map<string, PendingOtpRecord>(Object.entries(loadedState.pendingDeleteOtps || {}));
  const pendingRegistrations = new Map<string, PendingOtpRecord>(Object.entries(loadedState.pendingRegistrations || {}));
  const retiredEmailsStore = new Map<string, string>(Object.entries(loadedState.retiredEmails || {}));
  retiredEmailBloom.rebuild(retiredEmailsStore.keys());
  const botQuarantineStore = new Map<string, number>(Object.entries(loadedState.botQuarantine || {}));
  const botStrikeStore = new Map<string, number[]>(Object.entries(loadedState.botStrikes || {}));
  const botVerifyFailStore = new Map<string, number[]>(Object.entries(loadedState.botVerifyFails || {}));

  const bootNow = Date.now();
  const handshakeStore = new Map<string, HandshakeRecord>(
    Object.entries(loadedState.handshakes || {}).filter(([, v]) => v && typeof v.expiresAt === "number" && v.expiresAt > bootNow)
  );
  const botChallengeStore = new Map<string, BotChallengeRecord>(
    Object.entries(loadedState.botChallenges || {}).filter(([, v]) => v && typeof v.expiresAt === "number" && v.expiresAt > bootNow)
  );
  const botTokenStore = new Map<string, BotTokenRecord>(
    Object.entries(loadedState.botTokens || {}).filter(([, v]) => v && typeof v.expiresAt === "number" && v.expiresAt > bootNow)
  );

  // In-memory transient stores (per-minute rate buckets & locks)
  const handshakeIpRates = new Map<string, number[]>();
  const availIpRates = new Map<string, number[]>();
  const botChallengeIpRates = new Map<string, number[]>();
  const usedLegacyCaptchaTokens = new Map<string, number>();
  const stepUpTokenStore = new Map<string, StepUpTokenRecord>();
  const registerResendIpRates = new Map<string, number[]>();
  const lookupRateStore = new Map<string, number[]>();
  const activeRegisterLocks = new Set<string>();
  const activeAccountDeletionLocks = new Set<string>();

  let statePersistTimer: ReturnType<typeof setTimeout> | null = null;
  function persistSecurityState(immediate = false) {
    const flush = () => {
      const now = Date.now();
      for (const [k, v] of authThrottleStore.entries()) {
        if (v.lockedUntil <= now && now - v.lastAttemptAt > THROTTLE_IDLE_RESET_MS) authThrottleStore.delete(k);
      }
      if (authThrottleStore.size > 5000) {
        const sorted = Array.from(authThrottleStore.entries()).sort((a, b) => a[1].lastAttemptAt - b[1].lastAttemptAt);
        for (const [k] of sorted.slice(0, authThrottleStore.size - 4500)) authThrottleStore.delete(k);
      }
      for (const [k, v] of pendingEmailChangeOtps.entries()) if (now > v.expiresAt) pendingEmailChangeOtps.delete(k);
      for (const [k, v] of pendingEmailVerifyOtps.entries()) if (now > v.expiresAt) pendingEmailVerifyOtps.delete(k);
      for (const [k, v] of pendingResetOtps.entries()) if (now > v.expiresAt) pendingResetOtps.delete(k);
      for (const [k, v] of pendingDeleteOtps.entries()) if (now > v.expiresAt) pendingDeleteOtps.delete(k);
      for (const [k, v] of pendingRegistrations.entries()) if (now > v.expiresAt) pendingRegistrations.delete(k);
      for (const [k, v] of handshakeStore.entries()) if (!v || now > v.expiresAt) handshakeStore.delete(k);
      for (const [k, v] of botChallengeStore.entries()) if (!v || now > v.expiresAt) botChallengeStore.delete(k);
      for (const [k, v] of botTokenStore.entries()) if (!v || now > v.expiresAt) botTokenStore.delete(k);
      if (handshakeStore.size > 5000) {
        const oldest = Array.from(handshakeStore.entries()).sort((a, b) => a[1].createdAt - b[1].createdAt).slice(0, handshakeStore.size - 4500);
        for (const [k] of oldest) handshakeStore.delete(k);
      }
      if (botChallengeStore.size > 5000) {
        const oldest = Array.from(botChallengeStore.entries()).sort((a, b) => a[1].createdAt - b[1].createdAt).slice(0, botChallengeStore.size - 4500);
        for (const [k] of oldest) botChallengeStore.delete(k);
      }
      if (botTokenStore.size > 5000) {
        const oldest = Array.from(botTokenStore.entries()).sort((a, b) => a[1].createdAt - b[1].createdAt).slice(0, botTokenStore.size - 4500);
        for (const [k] of oldest) botTokenStore.delete(k);
      }

      writeJsonFile(AUTH_SECURITY_STATE_FILE, {
        throttles: Object.fromEntries(authThrottleStore.entries()),
        otpRates: Object.fromEntries(otpRateStore.entries()),
        pendingEmailChanges: Object.fromEntries(pendingEmailChangeOtps.entries()),
        pendingVerifyOtps: Object.fromEntries(pendingEmailVerifyOtps.entries()),
        pendingResetOtps: Object.fromEntries(pendingResetOtps.entries()),
        pendingDeleteOtps: Object.fromEntries(pendingDeleteOtps.entries()),
        pendingRegistrations: Object.fromEntries(pendingRegistrations.entries()),
        retiredEmails: Object.fromEntries(retiredEmailsStore.entries()),
        botQuarantine: Object.fromEntries(botQuarantineStore.entries()),
        botStrikes: Object.fromEntries(botStrikeStore.entries()),
        botVerifyFails: Object.fromEntries(botVerifyFailStore.entries()),
        handshakes: Object.fromEntries(handshakeStore.entries()),
        botChallenges: Object.fromEntries(botChallengeStore.entries()),
        botTokens: Object.fromEntries(botTokenStore.entries())
      });
    };
    if (immediate) {
      if (statePersistTimer) {
        clearTimeout(statePersistTimer);
        statePersistTimer = null;
      }
      flush();
      return;
    }
    if (!statePersistTimer) {
      statePersistTimer = setTimeout(() => {
        statePersistTimer = null;
        flush();
      }, 25);
    }
  }

  function recordRevokedToken(key: string, expiresAt: number) {
    if (!key) return;
    revokedTokensStore.set(key, expiresAt);
    revokedTokensBloom.add(key);
  }

  function pruneExpiredRevokedTokens() {
    const now = Date.now();
    let changed = false;
    for (const [k, exp] of revokedTokensStore.entries()) {
      if (now > exp) {
        revokedTokensStore.delete(k);
        changed = true;
      }
    }
    if (changed) {
      revokedTokensBloom.rebuild(revokedTokensStore.keys());
      writeJsonFile(REVOKED_TOKENS_FILE, Object.fromEntries(revokedTokensStore.entries()));
    }
  }

  function addRevokedToken(rawToken: string, expiresAt = Date.now() + SESSION_TTL_MS) {
    if (!rawToken) return;
    const now = Date.now();
    let pruned = false;
    for (const [k, exp] of revokedTokensStore.entries()) {
      if (now > exp) {
        revokedTokensStore.delete(k);
        pruned = true;
      }
    }
    recordRevokedToken(rawToken, expiresAt);
    recordRevokedToken(hashTokenSha256(rawToken), expiresAt);
    if (pruned) {
      revokedTokensBloom.rebuild(revokedTokensStore.keys());
    }
    writeJsonFile(REVOKED_TOKENS_FILE, Object.fromEntries(revokedTokensStore.entries()));
  }

  function isTokenRevoked(rawToken: string): boolean {
    if (!rawToken) return false;
    const hashed = hashTokenSha256(rawToken);
    // Fast negative check via Bloom Filter (0% false negatives)
    if (!revokedTokensBloom.mightContain(rawToken) && !revokedTokensBloom.mightContain(hashed)) {
      return false;
    }
    const now = Date.now();
    const rawExp = revokedTokensStore.get(rawToken);
    if (rawExp && rawExp > now) return true;
    const hashExp = revokedTokensStore.get(hashed);
    if (hashExp && hashExp > now) return true;
    return false;
  }

  function isUserIdRevoked(uid: string): boolean {
    const cleanUid = String(uid || "").trim();
    if (!cleanUid) return false;
    if (!revokedUsersBloom.mightContain(cleanUid)) return false;
    return revokedDeletedUserIds.has(cleanUid);
  }

  function setRetiredEmail(canonEmail: string, userId: string) {
    if (!canonEmail) return;
    const existed = retiredEmailsStore.has(canonEmail);
    retiredEmailsStore.set(canonEmail, userId);
    if (!existed) {
      retiredEmailBloom.add(canonEmail);
      if (retiredEmailBloom.needsRebuild) {
        retiredEmailBloom.rebuild(retiredEmailsStore.keys());
      }
    }
  }

  function deleteRetiredEmail(canonEmail: string) {
    if (!canonEmail) return;
    if (retiredEmailsStore.delete(canonEmail)) {
      retiredEmailBloom.remove(canonEmail);
      if (retiredEmailBloom.needsRebuild) {
        retiredEmailBloom.rebuild(retiredEmailsStore.keys());
      }
    }
  }

  function clearRetiredEmails() {
    retiredEmailsStore.clear();
    retiredEmailBloom.clear();
  }

  function isEmailRetired(canonEmail: string): boolean {
    if (!canonEmail) return false;
    if (!retiredEmailBloom.mightContain(canonEmail)) return false;
    return retiredEmailsStore.has(canonEmail);
  }

  function hasActiveUser(userId: string): boolean {
    const cleanId = String(userId || "").trim();
    if (!cleanId || isUserIdRevoked(cleanId)) return false;
    return Boolean(findUserById(cleanId));
  }

  function persistSessionsStore() {
    const now = Date.now();
    const obj: Record<string, SessionEntry> = {};
    for (const [k, v] of sessionsStore.entries()) {
      if (v && v.expiresAt > now) obj[k] = v;
      else sessionsStore.delete(k);
    }
    writeJsonFile(SESSIONS_FILE, obj);
  }

  function persistRevokedUserId(uid: string) {
    const cleanUid = String(uid || "").trim();
    if (!cleanUid) return;
    revokedDeletedUserIds.add(cleanUid);
    revokedUsersBloom.add(cleanUid);
    writeJsonFile(REVOKED_USERS_FILE, Array.from(revokedDeletedUserIds));
  }

  // Periodic cleanup
  setInterval(() => {
    const now = Date.now();
    pruneExpiredRevokedTokens();
    for (const [k, v] of handshakeStore.entries()) if (now > v.expiresAt) handshakeStore.delete(k);
    for (const [k, v] of botChallengeStore.entries()) if (now > v.expiresAt) botChallengeStore.delete(k);
    for (const [k, v] of botTokenStore.entries()) if (now > v.expiresAt) botTokenStore.delete(k);
    for (const [k, exp] of usedLegacyCaptchaTokens.entries()) if (now > exp) usedLegacyCaptchaTokens.delete(k);
    for (const [k, v] of stepUpTokenStore.entries()) if (now > v.expiresAt) stepUpTokenStore.delete(k);
    persistSecurityState();
  }, 3 * 60 * 1000);

  // --- Throttle Engine ---
  function computeLockDurationSeconds(lockLevel: number): number {
    return Math.min(1800, 60 * Math.pow(2, Math.max(0, lockLevel - 1)));
  }

  function checkThrottleKeys(keys: string[]): { locked: boolean; retryAfter: number; failures: number } {
    const now = Date.now();
    let maxRetry = 0;
    let maxFailures = 0;
    for (const key of keys) {
      if (!key) continue;
      const rec = authThrottleStore.get(key);
      if (!rec) continue;
      if (rec.lockedUntil > now) {
        maxRetry = Math.max(maxRetry, Math.max(1, Math.ceil((rec.lockedUntil - now) / 1000)));
      } else if (now - rec.lastAttemptAt > THROTTLE_IDLE_RESET_MS) {
        authThrottleStore.delete(key);
        continue;
      }
      if (rec.failures > maxFailures) maxFailures = rec.failures;
    }
    return { locked: maxRetry > 0, retryAfter: maxRetry, failures: maxFailures };
  }

  function recordThrottleFailureKeys(
    keys: string[],
    maxFailures = THROTTLE_MAX_FAILURES,
    customLockFn?: (failures: number, lockLevel: number) => number
  ): { locked: boolean; retryAfter: number; failures: number } {
    const now = Date.now();
    let maxRetry = 0;
    let maxFailuresSeen = 0;
    for (const key of keys) {
      if (!key) continue;
      let rec = authThrottleStore.get(key);
      if (!rec || (rec.lockedUntil <= now && now - rec.lastAttemptAt > THROTTLE_IDLE_RESET_MS)) {
        rec = { failures: 0, lockLevel: 0, lockedUntil: 0, lastAttemptAt: now };
      }
      rec.failures += 1;
      rec.lastAttemptAt = now;
      if (rec.failures > maxFailuresSeen) maxFailuresSeen = rec.failures;

      if (rec.failures >= maxFailures) {
        rec.lockLevel += 1;
        const secs = customLockFn ? customLockFn(rec.failures, rec.lockLevel) : computeLockDurationSeconds(rec.lockLevel);
        rec.lockedUntil = now + secs * 1000;
        maxRetry = Math.max(maxRetry, secs);
      }
      authThrottleStore.set(key, rec);
    }
    persistSecurityState(true);
    return { locked: maxRetry > 0, retryAfter: maxRetry, failures: maxFailuresSeen };
  }

  function clearThrottleKeys(keys: string[]) {
    let changed = false;
    for (const key of keys) {
      if (key && authThrottleStore.delete(key)) changed = true;
    }
    if (changed) persistSecurityState(true);
  }

  // --- Shared OTP Rate Limit Engine (Daily 8 -> Hourly 5 -> Progressive 60/60/180/300s) ---
  function checkAndSetOtpRateLimit(keys: string[], commit = true): { allowed: boolean; remainingSeconds: number; reason?: string; cooldownSeconds: number; committedAt?: number } {
    const now = Date.now();
    const oneHourAgo = now - 60 * 60 * 1000;
    const oneDayAgo = now - 24 * 60 * 60 * 1000;

    let merged: number[] = [];
    let latestSent = 0;
    for (const key of keys) {
      const rec = otpRateStore.get(key);
      if (!rec) continue;
      merged.push(...rec.timestamps.filter(ts => ts > oneDayAgo));
      if (rec.lastSentAt > latestSent) latestSent = rec.lastSentAt;
    }
    const uniqueTs = Array.from(new Set(merged)).sort((a, b) => a - b);

    // 1. Daily limit (8/24h)
    if (uniqueTs.length >= 8) {
      const rem = Math.max(1, Math.ceil((uniqueTs[0] + 24 * 60 * 60 * 1000 - now) / 1000));
      return { allowed: false, remainingSeconds: rem, reason: "DAILY_LIMIT", cooldownSeconds: rem };
    }
    // 2. Hourly limit (5/1h)
    const lastHour = uniqueTs.filter(ts => ts > oneHourAgo);
    if (lastHour.length >= 5) {
      const rem = Math.max(1, Math.ceil((lastHour[0] + 60 * 60 * 1000 - now) / 1000));
      return { allowed: false, remainingSeconds: rem, reason: "HOURLY_LIMIT", cooldownSeconds: rem };
    }
    // 3. Progressive cooldown (1st/2nd -> 60s, 3rd -> 180s, 4th+ -> 300s)
    if (latestSent > 0) {
      const count = lastHour.length;
      const required = count >= 3 ? 300 : count === 2 ? 180 : 60;
      const elapsed = (now - latestSent) / 1000;
      if (elapsed < required) {
        const rem = Math.max(1, Math.ceil(required - elapsed));
        return { allowed: false, remainingSeconds: rem, reason: "COOLDOWN", cooldownSeconds: rem };
      }
    }

    const nextCount = lastHour.length + 1;
    const nextCooldown = nextCount >= 3 ? 300 : nextCount === 2 ? 180 : 60;
    if (commit) {
      for (const key of keys) {
        if (!key) continue;
        const rec = otpRateStore.get(key) || { timestamps: [], lastSentAt: 0 };
        rec.timestamps = rec.timestamps.filter(ts => ts > oneDayAgo);
        rec.timestamps.push(now);
        rec.lastSentAt = now;
        otpRateStore.set(key, rec);
      }
      persistSecurityState(true);
      return { allowed: true, remainingSeconds: 0, cooldownSeconds: nextCooldown, committedAt: now };
    }
    return { allowed: true, remainingSeconds: 0, cooldownSeconds: nextCooldown };
  }

  function rollbackOtpRateLimit(keys: string[], committedAt?: number) {
    if (!committedAt) return;
    let changed = false;
    for (const key of keys) {
      if (!key) continue;
      const rec = otpRateStore.get(key);
      if (!rec) continue;
      const nextTs = rec.timestamps.filter(ts => ts !== committedAt);
      if (nextTs.length !== rec.timestamps.length || rec.lastSentAt === committedAt) {
        rec.timestamps = nextTs;
        rec.lastSentAt = nextTs.length > 0 ? nextTs[nextTs.length - 1] : 0;
        if (rec.timestamps.length === 0 && rec.lastSentAt === 0) {
          otpRateStore.delete(key);
        } else {
          otpRateStore.set(key, rec);
        }
        changed = true;
      }
    }
    if (changed) persistSecurityState(true);
  }

  const backupCodesIdemCache = new Map<string, { body: any; expiresAt: number }>();
  const webauthnChallengeRates = new Map<string, number[]>();
  const BACKUP_CODES_IDEM_TTL_MS = 5 * 60 * 1000;

  // --- Sliding Window Helper ---
  function checkSlidingWindow(store: Map<string, number[]>, key: string, windowMs: number, max: number, record = true): { allowed: boolean; retryAfter: number; count: number } {
    const now = Date.now();
    const list = (store.get(key) || []).filter(ts => now - ts < windowMs);
    if (list.length >= max) {
      const retryAfter = Math.max(1, Math.ceil((list[0] + windowMs - now) / 1000));
      store.set(key, list);
      return { allowed: false, retryAfter, count: list.length };
    }
    if (record) {
      list.push(now);
      store.set(key, list);
    }
    return { allowed: true, retryAfter: 0, count: list.length };
  }

  // --- Bot Strike & Quarantine ---
  function checkBotQuarantine(ip: string): { quarantined: boolean; remainingSeconds: number } {
    const until = botQuarantineStore.get(ip) || 0;
    const now = Date.now();
    if (until > now) {
      return { quarantined: true, remainingSeconds: Math.max(1, Math.ceil((until - now) / 1000)) };
    }
    if (until > 0) botQuarantineStore.delete(ip);
    return { quarantined: false, remainingSeconds: 0 };
  }

  function recordBotStrike(ip: string) {
    const now = Date.now();
    const strikes = (botStrikeStore.get(ip) || []).filter(ts => now - ts < 15 * 60 * 1000);
    strikes.push(now);
    botStrikeStore.set(ip, strikes);
    if (strikes.length > 10) {
      botQuarantineStore.set(ip, now + 15 * 60 * 1000);
    }
    persistSecurityState(true);
  }

  // --- Cookies & Multi-Account Keyring ---
  function parseCookies(req: express.Request): Record<string, string> {
    const raw = req.headers.cookie;
    const out: Record<string, string> = {};
    if (!raw || typeof raw !== "string") return out;
    for (const part of raw.split(";")) {
      const idx = part.indexOf("=");
      if (idx <= 0) continue;
      const key = part.slice(0, idx).trim();
      const val = part.slice(idx + 1).trim();
      try {
        out[key] = decodeURIComponent(val);
      } catch {
        out[key] = val;
      }
    }
    return out;
  }

  function appendSetCookie(res: express.Response, cookieValue: string) {
    const existing = res.getHeader("Set-Cookie");
    if (!existing) {
      res.setHeader("Set-Cookie", [cookieValue]);
    } else if (Array.isArray(existing)) {
      res.setHeader("Set-Cookie", [...existing.map(String), cookieValue]);
    } else {
      res.setHeader("Set-Cookie", [String(existing), cookieValue]);
    }
  }

  function buildAuthCookieString(req: express.Request, name: string, value: string, maxAge: number): string {
    const isHttps = isRequestHttps(req);
    const isProd = process.env.NODE_ENV === "production";
    const envSameSite = String(process.env.COOKIE_SAMESITE || "").trim().toLowerCase();
    let sameSite = isHttps ? "None" : "Lax";
    if (envSameSite === "lax") sameSite = "Lax";
    else if (envSameSite === "strict") sameSite = "Strict";
    else if (envSameSite === "none") sameSite = "None";

    const attrs = [`${name}=${encodeURIComponent(value)}`, `Path=/`, `Max-Age=${maxAge}`, `HttpOnly`, `SameSite=${sameSite}`];
    if (isHttps || isProd || sameSite === "None") attrs.push("Secure");
    if (isHttps && sameSite === "None") attrs.push("Partitioned");
    return attrs.join("; ");
  }

  function setSessionCookie(req: express.Request, res: express.Response, rawToken: string) {
    appendSetCookie(res, buildAuthCookieString(req, SESSION_COOKIE_NAME, rawToken, Math.floor(SESSION_TTL_MS / 1000)));
  }

  function clearSessionCookie(req: express.Request, res: express.Response) {
    appendSetCookie(res, buildAuthCookieString(req, SESSION_COOKIE_NAME, "", 0));
  }

  function signKeyringPayload(tokens: string[]): string {
    const body = Buffer.from(JSON.stringify(tokens), "utf8").toString("base64url");
    const sig = crypto.createHmac("sha256", SESSION_SECRET).update(body).digest("base64url");
    return `${body}.${sig}`;
  }

  function readKeyringTokens(req: express.Request): string[] {
    const raw = parseCookies(req)[KEYRING_COOKIE_NAME];
    if (!raw || !raw.includes(".")) return [];
    const [body, sig] = raw.split(".");
    if (!body || !sig) return [];
    const expected = crypto.createHmac("sha256", SESSION_SECRET).update(body).digest("base64url");
    if (!timingSafeStringEqual(sig, expected)) return [];
    try {
      const parsed = JSON.parse(Buffer.from(body, "base64url").toString("utf8"));
      return Array.isArray(parsed) ? parsed.filter(x => typeof x === "string" && x.length > 0) : [];
    } catch {
      return [];
    }
  }

  function writeKeyringTokens(req: express.Request, res: express.Response, tokens: string[], users: any[]) {
    const now = Date.now();
    // Deduplicate by userId keeping newest, drop revoked/deleted/expired
    const byUser = new Map<string, string>();
    for (const tok of tokens) {
      if (!tok || isTokenRevoked(tok)) continue;
      const entry = sessionsStore.get(hashTokenSha256(tok));
      if (!entry || now > entry.expiresAt) continue;
      if (revokedDeletedUserIds.has(entry.userId)) continue;
      if (!users.some(u => u && u.id === entry.userId)) continue;
      byUser.delete(entry.userId);
      byUser.set(entry.userId, tok);
    }
    let clean = Array.from(byUser.values());
    if (clean.length > MAX_KEYRING_ACCOUNTS) {
      clean = clean.slice(clean.length - MAX_KEYRING_ACCOUNTS);
    }
    while (clean.length > 1 && signKeyringPayload(clean).length > MAX_KEYRING_BYTES) {
      clean.shift();
    }
    if (clean.length === 0) {
      appendSetCookie(res, buildAuthCookieString(req, KEYRING_COOKIE_NAME, "", 0));
    } else {
      appendSetCookie(res, buildAuthCookieString(req, KEYRING_COOKIE_NAME, signKeyringPayload(clean), Math.floor(SESSION_TTL_MS / 1000)));
    }
  }

  function extractRawSessionToken(req: express.Request): { token: string; source: "bearer" | "cookie" | "body" | "none" } {
    const authHeader = req.headers.authorization;
    if (authHeader && typeof authHeader === "string" && authHeader.toLowerCase().startsWith("bearer ")) {
      const bearer = authHeader.slice(7).trim();
      if (bearer) return { token: bearer, source: "bearer" };
    }
    const cookieTok = parseCookies(req)[SESSION_COOKIE_NAME];
    if (cookieTok) return { token: cookieTok, source: "cookie" };
    if (typeof req.body?.token === "string" && req.body.token.trim()) {
      return { token: req.body.token.trim(), source: "body" };
    }
    return { token: "", source: "none" };
  }

  function getDeviceFingerprint(req: express.Request): { deviceId: string; userAgent: string; ip: string; fpKey: string } {
    const deviceId = String(req.headers["x-device-id"] || req.body?.deviceId || "unknown").trim().slice(0, 64);
    const userAgent = String(req.headers["user-agent"] || "unknown").trim().slice(0, 120);
    const ip = getTrustedClientIp(req);
    return { deviceId, userAgent, ip, fpKey: `${ip}::${deviceId}::${userAgent.slice(0, 48)}` };
  }

  function issueSession(req: express.Request, res: express.Response, userId: string, users: any[]): { rawToken: string; tokenHash: string; sessionId: string } {
    const rawToken = crypto.randomBytes(32).toString("base64url");
    const tokenHash = hashTokenSha256(rawToken);
    const sessionId = `sid_${crypto.randomUUID()}`;
    const now = Date.now();
    const { deviceId, userAgent, ip } = getDeviceFingerprint(req);

    // Enforce 20 concurrent sessions cap (FIFO drop oldest)
    const userSessions = Array.from(sessionsStore.entries())
      .filter(([, s]) => s && s.userId === userId && s.expiresAt > now)
      .sort((a, b) => a[1].createdAt - b[1].createdAt);
    while (userSessions.length >= MAX_CONCURRENT_SESSIONS) {
      const oldest = userSessions.shift();
      if (oldest) {
        sessionsStore.delete(oldest[0]);
        recordRevokedToken(oldest[0], oldest[1].expiresAt);
      }
    }

    sessionsStore.set(tokenHash, {
      sessionId,
      userId,
      deviceId,
      userAgent,
      ip,
      createdAt: now,
      lastActiveAt: now,
      expiresAt: now + SESSION_TTL_MS
    });
    persistSessionsStore();
    setSessionCookie(req, res, rawToken);

    const existingRing = readKeyringTokens(req);
    writeKeyringTokens(req, res, [...existingRing, rawToken], users);
    return { rawToken, tokenHash, sessionId };
  }

  function revokeSessionToken(rawToken: string) {
    if (!rawToken) return;
    const tokenHash = hashTokenSha256(rawToken);
    const existing = sessionsStore.get(tokenHash);
    const exp = existing?.expiresAt || (Date.now() + SESSION_TTL_MS);
    sessionsStore.delete(tokenHash);
    persistSessionsStore();
    addRevokedToken(rawToken, exp);
  }

  function revokeAllSessionsForUser(userId: string, exceptTokenHash?: string) {
    if (!userId) return;
    let changed = false;
    const now = Date.now();
    for (const [tokenHash, entry] of sessionsStore.entries()) {
      if (entry.userId === userId && tokenHash !== exceptTokenHash) {
        sessionsStore.delete(tokenHash);
        recordRevokedToken(tokenHash, Math.max(entry.expiresAt, now + SESSION_TTL_MS));
        changed = true;
      }
    }
    if (changed) {
      persistSessionsStore();
      writeJsonFile(REVOKED_TOKENS_FILE, Object.fromEntries(revokedTokensStore.entries()));
    }
  }

  function getAuthenticatedSession(
    req: express.Request,
    users: any[],
    options?: { allowBodyToken?: boolean; checkDeviceBinding?: boolean }
  ): { user?: any; tokenHash?: string; rawToken?: string; session?: SessionEntry; source?: string; revoked?: boolean; accountDeleted?: boolean } {
    const { token: rawToken, source } = extractRawSessionToken(req);
    if (!rawToken) return {};
    if (source === "body" && !options?.allowBodyToken) return {};
    if (isTokenRevoked(rawToken)) return { revoked: true };
    const tokenHash = hashTokenSha256(rawToken);
    const entry = sessionsStore.get(tokenHash);
    if (!entry) return { revoked: true };
    if (Date.now() > entry.expiresAt) {
      sessionsStore.delete(tokenHash);
      persistSessionsStore();
      return { revoked: true };
    }
    if (isUserIdRevoked(entry.userId)) {
      sessionsStore.delete(tokenHash);
      persistSessionsStore();
      return { revoked: true, accountDeleted: true };
    }
    const user = findUserById(entry.userId) ?? users.find(u => u && u.id === entry.userId);
    if (!user) return { revoked: true, accountDeleted: true };

    // Password change grace margin (500ms)
    if (user.passwordChangedAt && entry.createdAt < Number(user.passwordChangedAt) - 500) {
      return { revoked: true };
    }

    // Optional strict deviceId binding check (used by validate-session)
    const suppliedDeviceId = String(req.headers["x-device-id"] || "").trim().slice(0, 64);
    if (options?.checkDeviceBinding && suppliedDeviceId && entry.deviceId && entry.deviceId !== "unknown" && suppliedDeviceId !== entry.deviceId) {
      return { revoked: true };
    }

    entry.lastActiveAt = Date.now();
    return { user, tokenHash, rawToken, session: entry, source };
  }

  function stripSensitiveUserFields(user: any) {
    if (!user || typeof user !== "object") return user;
    const {
      password,
      passwordHash,
      passwordHistory,
      tempOtp,
      twoFactorSecret,
      pendingTwoFactorSecret,
      twoFactorBackupCodes,
      lastUsedTotpStep,
      pinCode,
      pinHash,
      patternPath,
      patternHash,
      activeSessions,
      sessionRevokedAt,
      webauthnPublicKey,
      webauthnChallenge,
      webauthnChallengeExpiresAt,
      sensitiveActionLockUntil,
      salt,
      role,
      isAdmin,
      permissions,
      googleSub,
      ...safe
    } = user;
    return {
      ...safe,
      hasPassword: Boolean(password || passwordHash || user.hasPassword),
      hasPinCode: Boolean(pinHash || pinCode || user.hasPinCode),
      hasPatternPath: Boolean(patternHash || patternPath || user.hasPatternPath),
      twoFactorEnabled: Boolean(user.twoFactorEnabled),
      biometricsEnabled: Boolean(user.biometricsEnabled && user.webauthnCredentialId && webauthnPublicKey),
      isEmailVerified: Boolean(user.isEmailVerified)
    };
  }

  // Public profile view: never exposes email, savedCard, or any private account settings
  function stripPublicUserFields(user: any) {
    if (!user || typeof user !== "object") return user;
    const base = stripSensitiveUserFields(user);
    const {
      email: _email,
      savedCard: _savedCard,
      retiredEmails: _retiredEmails,
      pendingEmail: _pendingEmail,
      phone: _phone,
      lastLoginIp: _lastLoginIp,
      lastLoginAt: _lastLoginAt,
      trustedDevices: _trustedDevices,
      ...publicFields
    } = base;
    return publicFields;
  }

  function isUserSecurityLocked(user: any): boolean {
    return Boolean(user?.pinHash || user?.pinCode || user?.patternHash || user?.patternPath || (user?.biometricsEnabled && user?.webauthnPublicKey));
  }

  // --- Password History (last 3) & Device Limit (3/24h trusted, 1/48h new) ---
  function checkPasswordHistory(user: any, newPassword: string): { reused: boolean } {
    if (user.password && verifyLiteralPasswordTimingSafe(newPassword, user.password)) {
      return { reused: true };
    }
    const history: string[] = Array.isArray(user.passwordHistory) ? user.passwordHistory.slice(-3) : [];
    for (const h of history) {
      if (typeof h === "string" && verifyLiteralPasswordTimingSafe(newPassword, h)) {
        return { reused: true };
      }
    }
    return { reused: false };
  }

  function checkPasswordDeviceLimit(user: any, req: express.Request): { allowed: boolean; isNewDeviceOrIp: boolean; retryAfter: number; fpKey: string } {
    const now = Date.now();
    const { fpKey } = getDeviceFingerprint(req);
    const knownDevices: Record<string, number> = user.knownDevices && typeof user.knownDevices === "object" ? user.knownDevices : {};
    const firstSeenAt = knownDevices[fpKey];
    const hasOriginDevice = Boolean(user.originDevice);
    const isOrigin = !hasOriginDevice || user.originDevice === fpKey;
    const isPromotedTrusted = Boolean(firstSeenAt && now - firstSeenAt >= PASSWORD_EVENT_WINDOW_MS);
    const isTrusted = isOrigin || isPromotedTrusted;
    const isNewDeviceOrIp = !isTrusted;

    const events: Array<{ at: number; method: string; fpKey: string; isNewDeviceOrIp: boolean }> =
      Array.isArray(user.passwordChangeEvents) ? user.passwordChangeEvents.filter((e: any) => e && now - Number(e.at) < PASSWORD_EVENT_WINDOW_MS) : [];

    if (isNewDeviceOrIp) {
      const recentNew = events.filter(e => e.fpKey === fpKey || e.isNewDeviceOrIp);
      if (recentNew.length >= NEW_DEVICE_MAX_CHANGES_48H) {
        const retryAfter = Math.max(1, Math.ceil((recentNew[0].at + PASSWORD_EVENT_WINDOW_MS - now) / 1000));
        return { allowed: false, isNewDeviceOrIp: true, retryAfter, fpKey };
      }
    } else {
      const last24h = events.filter(e => now - Number(e.at) < 24 * 60 * 60 * 1000);
      if (last24h.length >= TRUSTED_DEVICE_MAX_CHANGES_24H) {
        const retryAfter = Math.max(1, Math.ceil((last24h[0].at + 24 * 60 * 60 * 1000 - now) / 1000));
        return { allowed: false, isNewDeviceOrIp: false, retryAfter, fpKey };
      }
    }
    return { allowed: true, isNewDeviceOrIp, retryAfter: 0, fpKey };
  }

  function applyPasswordChangeRecord(user: any, newHash: string, method: "DIRECT" | "OTP", fpKey: string, isNewDeviceOrIp: boolean) {
    const now = Date.now();
    const prevHistory: string[] = Array.isArray(user.passwordHistory) ? user.passwordHistory : [];
    const nextHistory = user.password ? [...prevHistory, user.password].slice(-3) : prevHistory.slice(-3);
    const prevEvents = Array.isArray(user.passwordChangeEvents)
      ? user.passwordChangeEvents.filter((e: any) => e && now - Number(e.at) < PASSWORD_EVENT_WINDOW_MS)
      : [];
    const nextEvents = [...prevEvents, { at: now, method, fpKey, isNewDeviceOrIp }].slice(-PASSWORD_EVENT_MAX_COUNT);
    const knownDevices = user.knownDevices && typeof user.knownDevices === "object" ? { ...user.knownDevices } : {};
    if (!knownDevices[fpKey]) knownDevices[fpKey] = now;
    return {
      ...user,
      password: newHash,
      passwordHistory: nextHistory,
      passwordChangeEvents: nextEvents,
      knownDevices,
      originDevice: user.originDevice || fpKey,
      passwordChangedAt: now,
      updatedAt: new Date(now).toISOString()
    };
  }

  // --- Step-Up Token Validation & Atomic Consumption ---
  function validateAndConsumeStepUp(
    req: express.Request,
    user: any,
    expectedAction: string
  ): { ok: boolean; status?: number; body?: any } {
    if (!isUserSecurityLocked(user)) return { ok: true };
    const token = String(req.headers["x-step-up-token"] || req.body?.stepUpToken || "").trim();
    if (!token) {
      return {
        ok: false,
        status: 403,
        body: { success: false, stepUpRequired: true, action: expectedAction, message: "يرجى إتمام التحقق الإضافي (PIN / النمط / البصمة) أولاً." }
      };
    }
    const rec = stepUpTokenStore.get(token);
    if (!rec) {
      return { ok: false, status: 401, body: { success: false, tokenInvalid: true, message: "رمز التحقق الإضافي غير صالح." } };
    }
    if (rec.consumed) {
      return { ok: false, status: 401, body: { success: false, tokenAlreadyConsumed: true, message: "تم استخدام رمز التحقق الإضافي مسبقاً." } };
    }
    if (Date.now() > rec.expiresAt) {
      stepUpTokenStore.delete(token);
      return { ok: false, status: 401, body: { success: false, tokenExpired: true, message: "انتهت صلاحية رمز التحقق الإضافي." } };
    }
    if (rec.userId !== user.id) {
      return { ok: false, status: 403, body: { success: false, message: "رمز التحقق الإضافي لا يخص هذا الحساب." } };
    }
    if (rec.action !== expectedAction) {
      return { ok: false, status: 403, body: { success: false, actionMismatch: true, message: "رمز التحقق الإضافي غير مخصص لهذا الإجراء." } };
    }
    rec.consumed = true;
    return { ok: true };
  }

  // --- Bot Token Validation Helper ---
  function validateAndConsumeBotToken(req: express.Request, required: boolean): { ok: boolean; status?: number; body?: any } {
    if (isAuthorizedLiveTestBot(req)) return { ok: true };
    const token = String(req.headers["x-bot-token"] || req.body?.botToken || req.query?.botToken || "").trim();
    if (!token) {
      if (!required) return { ok: true };
      return { ok: false, status: 403, body: { success: false, isBot: true, invalidBotToken: true, message: "يرجى إتمام التحقق البشري أولاً." } };
    }
    const rec = botTokenStore.get(token);
    if (!rec || Date.now() > rec.expiresAt) {
      if (rec) {
        botTokenStore.delete(token);
        persistSecurityState(true);
      }
      return { ok: false, status: 403, body: { success: false, isBot: true, invalidBotToken: true, message: "رمز التحقق البشري غير صالح أو منتهي الصلاحية." } };
    }
    const ip = getTrustedClientIp(req);
    const ua = String(req.headers["user-agent"] || "").trim();
    if (rec.ip !== ip || rec.userAgent !== ua) {
      return { ok: false, status: 403, body: { success: false, isBot: true, invalidBotToken: true, message: "رمز التحقق البشري غير مطابق لهذا المتصفح." } };
    }
    botTokenStore.delete(token); // Single-use atomic consumption
    persistSecurityState(true);
    return { ok: true };
  }

  // --- Unified OTP Email Dispatcher (504 timeout / 502 error) ---
  async function dispatchOtpEmail({
    req,
    to,
    subject,
    title,
    displayName,
    bodyText,
    code,
    extraResponse
  }: {
    req: express.Request;
    to: string;
    subject: string;
    title: string;
    displayName: string;
    bodyText: string;
    code: string;
    extraResponse?: Record<string, any>;
  }): Promise<{ status: number; body: Record<string, any> }> {
    const safeName = sanitizeStringValue(displayName || "عزيزنا المستخدم").replace(/[<>]/g, "");
    const safeTitle = sanitizeStringValue(title).replace(/[<>]/g, "");
    const safeBody = sanitizeStringValue(bodyText).replace(/[<>]/g, "");
    const html = `
      <div dir="rtl" style="font-family: system-ui, -apple-system, 'Segoe UI', Tahoma, Arial, sans-serif; background:#f8fafc; padding:24px; color:#0f172a;">
        <div style="max-width:480px; margin:0 auto; background:#ffffff; border:1px solid #e2e8f0; border-radius:20px; padding:28px;">
          <h2 style="margin:0 0 8px; color:#4f46e5; font-size:20px;">${safeTitle}</h2>
          <p style="margin:0 0 16px; color:#475569; font-size:14px; line-height:1.7;">مرحباً ${safeName}،<br/>${safeBody}</p>
          <div style="background:#eef2ff; border:1px dashed #818cf8; border-radius:14px; padding:18px; text-align:center; margin:18px 0;">
            <span style="font-family:monospace; font-size:32px; font-weight:800; letter-spacing:8px; color:#3730a3;">${code}</span>
          </div>
          <p style="margin:0; color:#64748b; font-size:12px;">هذا الرمز صالح لمدة 15 دقيقة. إذا لم تطلب هذا الإجراء، يرجى تجاهل الرسالة.</p>
        </div>
      </div>
    `;

    // Authorized test-bot SMTP fault simulation
    if (isAuthorizedLiveTestBot(req)) {
      if (req.headers["x-simulate-smtp-timeout"] === "true") {
        return { status: 504, body: { success: false, smtpError: true, timeout: true, message: "انتهت مهلة الاتصال بخادم البريد الإلكتروني." } };
      }
      if (req.headers["x-simulate-smtp-failure"] === "true") {
        return { status: 502, body: { success: false, smtpError: true, timeout: false, message: "تعذر إرسال رمز التحقق عبر البريد الإلكتروني حالياً." } };
      }
    }

    if (isEmailProviderConfigured()) {
      try {
        const result = await sendSystemEmail({ to, subject, html });
        if (!result.success) {
          const msg = String(result.message || "");
          const isTimeout = /timeout|مهلة|ETIMEDOUT|ESOCKET|ECONNRESET/i.test(msg);
          return {
            status: isTimeout ? 504 : 502,
            body: {
              success: false,
              smtpError: true,
              timeout: isTimeout,
              message: isTimeout
                ? "انتهت مهلة الاتصال بخادم البريد الإلكتروني. يرجى المحاولة مرة أخرى."
                : "تعذر إرسال رمز التحقق إلى بريدك الإلكتروني حالياً."
            }
          };
        }
        return {
          status: 200,
          body: {
            success: true,
            deliveryStatus: result.deliveryStatus,
            maskedEmail: maskEmailAddress(to),
            expiresInSeconds: Math.floor(OTP_TTL_MS / 1000),
            ...(extraResponse || {})
          }
        };
      } catch (err: any) {
        const rawErr = String(err?.code || err?.message || "");
        const isTimeout = /ESOCKET|ETIMEDOUT|ECONNRESET|timeout|مهلة/i.test(rawErr);
        return {
          status: isTimeout ? 504 : 502,
          body: {
            success: false,
            smtpError: true,
            timeout: isTimeout,
            message: isTimeout
              ? "انتهت مهلة الاتصال بخادم البريد الإلكتروني."
              : "حدث خطأ أثناء إرسال البريد الإلكتروني."
          }
        };
      }
    }

    // Never leak OTP code in production!
    if (process.env.NODE_ENV === "production") {
      return {
        status: 503,
        body: {
          success: false,
          smtpError: true,
          deliveryStatus: "key_missing",
          message: "خدمة البريد الإلكتروني غير مهيأة حالياً."
        }
      };
    }

    return {
      status: 200,
      body: {
        success: true,
        deliveryStatus: "preview",
        maskedEmail: maskEmailAddress(to),
        expiresInSeconds: Math.floor(OTP_TTL_MS / 1000),
        devPreviewCode: code,
        ...(extraResponse || {})
      }
    };
  }

  function escapeHtml(raw: unknown): string {
    return String(raw ?? "")
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;")
      .replace(/'/g, "&#39;");
  }

  function buildLoginSecurityAlertEmail({
    username,
    ipAddress,
    timestampIso,
    lang
  }: {
    username: string;
    ipAddress: string;
    timestampIso: string;
    lang: "ar" | "en";
  }): { subject: string; html: string } {
    const safeUser = escapeHtml(username || "user");
    const safeIp = escapeHtml(ipAddress || "unknown");
    const safeTime = escapeHtml(timestampIso);

    if (lang === "en") {
      return {
        subject: "Security Alert: New device sign-in detected",
        html: `
          <div dir="ltr" style="font-family: system-ui, -apple-system, 'Segoe UI', Tahoma, Arial, sans-serif; background:#f8fafc; padding:24px; color:#0f172a;">
            <div style="max-width:480px; margin:0 auto; background:#ffffff; border:1px solid #e2e8f0; border-radius:20px; padding:28px;">
              <h2 style="margin:0 0 10px; color:#4f46e5; font-size:20px;">New Sign-In Alert</h2>
              <p style="margin:0 0 14px; color:#334155; font-size:14px; line-height:1.6;">
                A sign-in to your account <strong>${safeUser}</strong> was detected from a new device.
              </p>
              <div style="background:#f1f5f9; border-radius:12px; padding:14px; font-size:13px; color:#1e293b; margin-bottom:16px;">
                <div><strong>Username:</strong> ${safeUser}</div>
                <div><strong>IP Address:</strong> ${safeIp}</div>
                <div><strong>Time (UTC):</strong> ${safeTime}</div>
              </div>
              <p style="margin:0; color:#475569; font-size:13px; line-height:1.6;">
                If this was not you, please change your password immediately to revoke other active sessions.
              </p>
            </div>
          </div>
        `
      };
    }

    return {
      subject: "تنبيه أمان: تم تسجيل الدخول من جهاز جديد",
      html: `
        <div dir="rtl" style="font-family: system-ui, -apple-system, 'Segoe UI', Tahoma, Arial, sans-serif; background:#f8fafc; padding:24px; color:#0f172a;">
          <div style="max-width:480px; margin:0 auto; background:#ffffff; border:1px solid #e2e8f0; border-radius:20px; padding:28px;">
            <h2 style="margin:0 0 10px; color:#4f46e5; font-size:20px;">تنبيه تسجيل دخول من جهاز جديد</h2>
            <p style="margin:0 0 14px; color:#334155; font-size:14px; line-height:1.7;">
              تم رصد تسجيل دخول جديد إلى حسابك <strong>${safeUser}</strong> من جهاز لم يُستخدم مسبقاً.
            </p>
            <div style="background:#f1f5f9; border-radius:12px; padding:14px; font-size:13px; color:#1e293b; margin-bottom:16px; line-height:1.8;">
              <div><strong>اسم المستخدم:</strong> ${safeUser}</div>
              <div><strong>عنوان IP:</strong> <span dir="ltr">${safeIp}</span></div>
              <div><strong>الوقت (UTC):</strong> <span dir="ltr">${safeTime}</span></div>
            </div>
            <p style="margin:0; color:#475569; font-size:13px; line-height:1.7;">
              إذا لم تكن أنت من قام بهذا الدخول، يرجى تغيير كلمة المرور فوراً لإبطال جميع الجلسات الأخرى النشطة.
            </p>
          </div>
        </div>
      `
    };
  }

  // --- Shared Auth Security Headers, CSRF Origin Check & Public Bypass Revoked-Cookie Cleaner ---
  app.use(["/api/auth", "/auth", "/api/users"], (req, res, next) => {
    res.setHeader("X-Content-Type-Options", "nosniff");
    res.setHeader("Cache-Control", "no-store");
    res.setHeader("Pragma", "no-cache");
    res.setHeader("Expires", "0");

    // Clear revoked cookie silently on public bypass routes (never block them with 401!)
    const reqPath = String(req.path || "").split("?")[0].toLowerCase();
    const fullPath = String(req.originalUrl || req.url || "").split("?")[0].toLowerCase();
    const isPublic = PUBLIC_BYPASS_PATHS.has(fullPath) || PUBLIC_BYPASS_PATHS.has(reqPath);
    if (isPublic) {
      const cookieTok = parseCookies(req)[SESSION_COOKIE_NAME];
      if (cookieTok && (isTokenRevoked(cookieTok) || !sessionsStore.has(hashTokenSha256(cookieTok)))) {
        clearSessionCookie(req, res);
      }
    }

    // CSRF Origin Check on cookie-authenticated mutating requests (POST/PUT/PATCH/DELETE)
    const isMutating = ["POST", "PUT", "PATCH", "DELETE"].includes(req.method.toUpperCase());
    if (isMutating) {
      const hasBearer = String(req.headers.authorization || "").toLowerCase().startsWith("bearer ");
      const hasCookie = Boolean(parseCookies(req)[SESSION_COOKIE_NAME]);
      const origin = String(req.headers.origin || "").trim();
      if (!hasBearer && hasCookie && origin) {
        try {
          const parsedOrigin = new URL(origin);
          const reqHost = String(req.headers["x-forwarded-host"] || req.headers.host || "").split(",")[0].trim().toLowerCase();
          const sameHost = Boolean(reqHost && parsedOrigin.host.toLowerCase() === reqHost);
          const allowedOrigins = new Set(
            String(process.env.ALLOWED_ORIGINS || "")
              .split(",")
              .map(s => s.trim().toLowerCase())
              .filter(Boolean)
          );
          const explicitlyAllowed = allowedOrigins.has(parsedOrigin.origin.toLowerCase());
          const allowedLocal = process.env.NODE_ENV !== "production" && /^(localhost|127\.0\.0\.1)(:\d+)?$/.test(parsedOrigin.host);
          if (!sameHost && !explicitlyAllowed && !allowedLocal) {
            return res.status(403).json({
              success: false,
              csrfBlocked: true,
              message: "تم رفض الطلب لحماية CSRF (مصدر غير موثوق)."
            });
          }
        } catch {
          return res.status(403).json({ success: false, csrfBlocked: true, message: "مصدر الطلب غير صالح." });
        }
      }
    }

    next();
  });

  // =======================================================
  // SECTION 8.21: Hide destructive/test routes in production (404)
  // =======================================================
  const HIDDEN_PROD_ROUTES = [
    "/api/auth/delete-all-accounts",
    "/api/auth/clear-all-users",
    "/api/auth/reset-all-server-accounts",
    "/api/auth/sync-credentials"
  ];
  for (const route of HIDDEN_PROD_ROUTES) {
    app.all(route, (req, res) => {
      if (process.env.NODE_ENV === "production" || route.endsWith("sync-credentials")) {
        return res.status(404).json({ success: false, error: "NOT_FOUND", message: "المسار غير موجود." });
      }
      if (!isAuthorizedLiveTestBot(req)) {
        return res.status(403).json({ success: false, message: "غير مصرح به خارج بيئة الاختبار المعتمدة." });
      }
      // Authorized test wipe
      writeJsonFile(USERS_FILE, []);
      writeJsonFile(CARTS_FILE, {});
      writeJsonFile(REVOKED_USERS_FILE, []);
      writeJsonFile(SESSIONS_FILE, {});
      sessionsStore.clear();
      revokedDeletedUserIds.clear();
      revokedUsersBloom.clear();
      clearRetiredEmails();
      pendingRegistrations.clear();
      pendingEmailChangeOtps.clear();
      pendingEmailVerifyOtps.clear();
      pendingResetOtps.clear();
      pendingDeleteOtps.clear();
      authThrottleStore.clear();
      otpRateStore.clear();
      persistSecurityState(true);
      return res.json({ success: true, cleared: true });
    });
  }

  app.all("/api/test/*", (req, res) => {
    if (process.env.NODE_ENV === "production") {
      return res.status(404).json({ success: false, error: "NOT_FOUND" });
    }
    if (!isAuthorizedLiveTestBot(req)) {
      return res.status(403).json({ success: false, message: "غير مصرح به." });
    }
    if (req.path === "/api/test/delete-user") {
      const targetId = String(req.body?.userId || req.body?.id || "").trim();
      const users = readJsonFile<any[]>(USERS_FILE, []);
      const user = users.find(u => u && u.id === targetId);
      if (user) {
        revokeAllSessionsForUser(user.id);
        persistRevokedUserId(user.id);
        writeJsonFile(USERS_FILE, users.filter(u => u && u.id !== targetId));
      }
      return res.json({ success: true, deleted: Boolean(user) });
    }
    return res.status(404).json({ success: false, error: "NOT_FOUND" });
  });

  // =======================================================
  // SECTION 6: Anti-Bot SVG Challenge & Single-Use Bot Token
  // =======================================================
  app.get("/api/auth/bot-challenge", (req, res) => {
    const ip = getTrustedClientIp(req);
    const ua = String(req.headers["user-agent"] || "").trim();
    const rate = checkSlidingWindow(botChallengeIpRates, ip, 60 * 1000, 20);
    if (!rate.allowed) {
      res.setHeader("Retry-After", String(rate.retryAfter));
      return res.status(429).json({
        success: false,
        rateLimitExceeded: true,
        retryAfter: rate.retryAfter,
        message: "تم تجاوز الحد المسموح لطلبات التحقق البشري. يرجى الانتظار دقيقة."
      });
    }

    const opIdx = crypto.randomInt(0, 3);
    let a: number;
    let b: number;
    let expression: string;
    let answer: number;
    if (opIdx === 0) {
      a = crypto.randomInt(12, 49);
      b = crypto.randomInt(4, 29);
      expression = `${a}+${b}`;
      answer = a + b;
    } else if (opIdx === 1) {
      a = crypto.randomInt(16, 49);
      b = crypto.randomInt(4, Math.min(a - 1, 28));
      expression = `${a}-${b}`;
      answer = a - b;
    } else {
      a = crypto.randomInt(3, 13);
      b = crypto.randomInt(2, 10);
      expression = `${a}×${b}`;
      answer = a * b;
    }

    const challengeId = `sc_ch_${crypto.randomUUID()}`;
    const now = Date.now();
    botChallengeStore.set(challengeId, {
      id: challengeId,
      answer,
      ip,
      userAgent: ua,
      createdAt: now,
      expiresAt: now + BOT_CHALLENGE_TTL_MS
    });
    persistSecurityState(true);

    const turnstileSiteKey = String(process.env.TURNSTILE_SITE_KEY || "").trim();
    return res.json({
      success: true,
      challengeId,
      svg: generateObfuscatedMathSvg(expression),
      expiresInSeconds: Math.floor(BOT_CHALLENGE_TTL_MS / 1000),
      turnstileSiteKey: turnstileSiteKey || null,
      turnstileRequired: Boolean(turnstileSiteKey && process.env.TURNSTILE_SECRET_KEY)
    });
  });

  app.post("/api/auth/verify-bot-challenge", async (req, res) => {
    const ip = getTrustedClientIp(req);
    const ua = String(req.headers["user-agent"] || "").trim();

    // Check 8 fails / 5 minutes IP lockout
    const now = Date.now();
    const recentFails = (botVerifyFailStore.get(ip) || []).filter(ts => now - ts < 5 * 60 * 1000);
    if (recentFails.length >= 8) {
      res.setHeader("Retry-After", "300");
      return res.status(429).json({
        success: false,
        rateLimitExceeded: true,
        retryAfter: 300,
        message: "تم قفل التحقق البشري مؤقتاً بسبب محاولات خاطئة متكررة."
      });
    }

    const recordVerifyFail = () => {
      recentFails.push(Date.now());
      botVerifyFailStore.set(ip, recentFails);
      persistSecurityState(true);
    };

    const challengeId = String(req.body?.challengeId || "").trim();
    const rawAnswer = String(req.body?.answer ?? "").trim();
    const telemetry = req.body?.telemetry;
    const elapsedMs = Number(req.body?.elapsedMs ?? telemetry?.elapsedMs ?? 0);

    // Atomic single-use consumption BEFORE checking answer
    const ch = challengeId ? botChallengeStore.get(challengeId) : undefined;
    if (challengeId && ch) {
      botChallengeStore.delete(challengeId);
      persistSecurityState(true);
    }

    if (!ch || now > ch.expiresAt) {
      recordVerifyFail();
      return res.status(403).json({ success: false, isBot: true, message: "تحدي التحقق غير صالح أو منتهي الصلاحية." });
    }
    if (ch.ip !== ip || ch.userAgent !== ua) {
      recordVerifyFail();
      return res.status(403).json({ success: false, isBot: true, message: "عدم تطابق الجلسة مع تحدي التحقق." });
    }

    const serverElapsed = now - ch.createdAt;
    if (!telemetry || typeof telemetry !== "object" || elapsedMs < 500 || serverElapsed < 600) {
      recordVerifyFail();
      return res.status(403).json({ success: false, isBot: true, message: "تم رصد استجابة آلية سريعة جداً." });
    }

    // Optional Cloudflare Turnstile verification
    const turnstileSecret = String(process.env.TURNSTILE_SECRET_KEY || "").trim();
    if (turnstileSecret) {
      const tsToken = String(req.body?.turnstileToken || "").trim();
      if (!tsToken) {
        return res.status(403).json({ success: false, isBot: true, message: "يرجى إكمال تحقق Cloudflare Turnstile." });
      }
      try {
        const tsRes = await fetch("https://challenges.cloudflare.com/turnstile/v0/siteverify", {
          method: "POST",
          headers: { "Content-Type": "application/x-www-form-urlencoded" },
          body: new URLSearchParams({ secret: turnstileSecret, response: tsToken, remoteip: ip })
        });
        if (!tsRes.ok) {
          return res.status(503).json({ success: false, message: "خدمة التحقق الخارجية غير متاحة حالياً." });
        }
        const tsData: any = await tsRes.json();
        if (!tsData?.success) {
          recordVerifyFail();
          return res.status(403).json({ success: false, isBot: true, message: "فشل التحقق البشري الخارجي." });
        }
      } catch {
        return res.status(503).json({ success: false, message: "تعذر الاتصال بخدمة التحقق الخارجية." });
      }
    }

    const numAnswer = Number(normalizeOtpDigits(rawAnswer).slice(0, 4) || rawAnswer);
    if (!rawAnswer || !Number.isFinite(numAnswer) || numAnswer !== ch.answer) {
      recordVerifyFail();
      return res.status(400).json({ success: false, invalidAnswer: true, message: "الإجابة غير صحيحة، يرجى المحاولة مرة أخرى." });
    }

    const botToken = `sc_bt_${crypto.randomBytes(24).toString("base64url")}`;
    botTokenStore.set(botToken, {
      token: botToken,
      ip,
      userAgent: ua,
      createdAt: now,
      expiresAt: now + BOT_TOKEN_TTL_MS
    });
    botVerifyFailStore.delete(ip);
    persistSecurityState(true);

    return res.json({
      success: true,
      verified: true,
      botToken,
      expiresInSeconds: Math.floor(BOT_TOKEN_TTL_MS / 1000),
      message: "تم التحقق البشري بنجاح."
    });
  });

  // Hardened captcha verification route: rejects all client-fabricated tokens (including legacy hcaptcha_*)
  // Only real, single-use, server-issued sc_bt_* tokens bound to matching IP & User-Agent are accepted.
  app.post("/api/security/verify-captcha", (req, res) => {
    const ip = getTrustedClientIp(req);
    const ua = String(req.headers["user-agent"] || "").trim();
    const token = String(req.headers["x-bot-token"] || req.body?.botToken || req.body?.token || "").trim();
    if (!token || !token.startsWith("sc_bt_")) {
      recordBotStrike(ip);
      return res.status(403).json({
        success: false,
        verified: false,
        isBot: true,
        invalidBotToken: true,
        message: "رمز التحقق البشري غير صالح. يرجى حل تحدي التحقق الصادر من الخادم."
      });
    }
    const rec = botTokenStore.get(token);
    if (!rec || Date.now() > rec.expiresAt) {
      if (rec) {
        botTokenStore.delete(token);
        persistSecurityState(true);
      }
      return res.status(403).json({
        success: false,
        verified: false,
        isBot: true,
        invalidBotToken: true,
        message: "تم رفض رمز التحقق البشري (مكرر أو منتهي الصلاحية)."
      });
    }
    if (rec.ip !== ip || rec.userAgent !== ua) {
      return res.status(403).json({
        success: false,
        verified: false,
        isBot: true,
        invalidBotToken: true,
        message: "رمز التحقق البشري غير مطابق لهذا المتصفح."
      });
    }
    botTokenStore.delete(token); // Single-use atomic consumption
    persistSecurityState(true);
    return res.json({
      success: true,
      verified: true,
      message: "تم التحقق الأمني بنجاح: مستخدم بشري موثوق",
      timestamp: new Date().toISOString()
    });
  });

  // =======================================================
  // SECTION 1: Handshake, Availability & Registration
  // =======================================================
  app.post("/api/auth/handshake", (req, res) => {
    const ip = getTrustedClientIp(req);
    const ua = String(req.headers["user-agent"] || "").trim();
    const q = checkBotQuarantine(ip);
    if (q.quarantined) {
      return res.status(403).json({
        success: false,
        isBot: true,
        quarantined: true,
        remainingSeconds: q.remainingSeconds,
        message: "تم حظر عنوان IP مؤقتاً بسبب نشاط آلي."
      });
    }
    if (process.env.NODE_ENV === "production" && ua && AUTOMATION_UA_SUBSTRINGS.some(s => ua.toLowerCase().includes(s))) {
      recordBotStrike(ip);
      return res.status(403).json({ success: false, isBot: true, message: "تم رفض الطلب الآلي." });
    }
    const skipTestRateLimit = process.env.NODE_ENV !== "production" && isAuthorizedLiveTestBot(req);
    if (!skipTestRateLimit) {
      const perMin = checkSlidingWindow(handshakeIpRates, `m:${ip}`, 60 * 1000, 3);
      if (!perMin.allowed) {
        res.setHeader("Retry-After", String(perMin.retryAfter));
        return res.status(429).json({ success: false, rateLimitExceeded: true, retryAfter: perMin.retryAfter, message: "تم تجاوز حد طلبات التصريح في الدقيقة." });
      }
      const per15m = checkSlidingWindow(handshakeIpRates, `q:${ip}`, 15 * 60 * 1000, 10);
      if (!per15m.allowed) {
        res.setHeader("Retry-After", String(per15m.retryAfter));
        return res.status(429).json({ success: false, rateLimitExceeded: true, retryAfter: per15m.retryAfter, message: "تم تجاوز حد طلبات التصريح خلال 15 دقيقة." });
      }
    }

    // Memory cap at 5,000 tokens
    const now = Date.now();
    if (handshakeStore.size >= 5000) {
      for (const [k, v] of handshakeStore.entries()) if (now > v.expiresAt) handshakeStore.delete(k);
      if (handshakeStore.size >= 5000) {
        const oldest = Array.from(handshakeStore.entries()).sort((a, b) => a[1].createdAt - b[1].createdAt).slice(0, 500);
        for (const [k] of oldest) handshakeStore.delete(k);
      }
    }

    const token = `sc_hs_${crypto.randomBytes(24).toString("base64url")}`;
    const maxChecks = process.env.NODE_ENV === "production" ? 8 : 25;
    handshakeStore.set(token, {
      token,
      ip,
      userAgent: ua,
      createdAt: now,
      expiresAt: now + HANDSHAKE_TTL_MS,
      usedChecks: 0,
      maxChecks
    });
    persistSecurityState(true);

    return res.json({
      success: true,
      handshakeToken: token,
      expiresInSeconds: Math.floor(HANDSHAKE_TTL_MS / 1000),
      maxChecks
    });
  });

  function isEmailPendingByOther(canonEmail: string, excludeUserId?: string): boolean {
    const now = Date.now();
    for (const [uid, rec] of pendingEmailChangeOtps.entries()) {
      if (now > rec.expiresAt) {
        pendingEmailChangeOtps.delete(uid);
        continue;
      }
      if (excludeUserId && uid === excludeUserId) continue;
      if (rec.pendingNewEmail && canonicalizeEmail(rec.pendingNewEmail) === canonEmail) {
        return true;
      }
    }
    return false;
  }

  function isUsernameOrEmailTaken(users: any[], username?: string, email?: string, excludeId?: string): { usernameTaken: boolean; emailTaken: boolean } {
    if (usersMemoryCache === null) rebuildUserIndexes(users);
    let usernameTaken = false;
    let emailTaken = false;
    if (username) {
      const rawU = String(username).trim().replace(/\s+/g, "");
      if (STRICT_ASCII_USERNAME_RX.test(rawU)) {
        const cleanU = rawU.toLowerCase();
        // Fast negative check via Counting Bloom Filter, confirmed via O(1) exact index
        if (usernameBloom.mightContain(cleanU)) {
          const matchingIds = usersByUsername.get(cleanU);
          if (matchingIds) {
            for (const uid of matchingIds) {
              if ((!excludeId || uid !== excludeId) && !isUserIdRevoked(uid)) {
                usernameTaken = true;
                break;
              }
            }
          }
        }
      }
    }
    if (email) {
      const rawE = String(email).trim();
      const canonE = canonicalizeEmail(rawE);
      const cleanE = rawE.toLowerCase();
      // Always check pending email-change OTPs regardless of Bloom Filter result
      if (isEmailPendingByOther(canonE, excludeId)) {
        emailTaken = true;
      } else if (emailBloom.mightContain(cleanE) || (canonE && emailBloom.mightContain(canonE))) {
        const checkedIds = new Set<string>();
        for (const key of [cleanE, canonE]) {
          if (!key) continue;
          const matchingIds = usersByEmail.get(key);
          if (!matchingIds) continue;
          for (const uid of matchingIds) {
            if (checkedIds.has(uid)) continue;
            checkedIds.add(uid);
            if ((!excludeId || uid !== excludeId) && !isUserIdRevoked(uid)) {
              emailTaken = true;
              break;
            }
          }
          if (emailTaken) break;
        }
      }
    }
    return { usernameTaken, emailTaken };
  }

  const handleCheckAvailability = (req: express.Request, res: express.Response) => {
    const ip = getTrustedClientIp(req);
    const ua = String(req.headers["user-agent"] || "").trim();
    const q = checkBotQuarantine(ip);
    if (q.quarantined) {
      return res.status(403).json({ success: false, isBot: true, quarantined: true, remainingSeconds: q.remainingSeconds, message: "تم الحظر المؤقت بسبب نشاط آلي." });
    }

    const hsToken = String(req.headers["x-handshake-token"] || req.headers["x-auth-handshake"] || req.headers["x-registration-session-token"] || req.query.handshakeToken || "").trim();
    if (!hsToken) {
      recordBotStrike(ip);
      return res.status(403).json({ success: false, isBot: true, invalidToken: true, message: "مطلوب تصريح جلسة (Handshake) مسبق." });
    }
    const hs = handshakeStore.get(hsToken);
    if (!hs || Date.now() > hs.expiresAt) {
      recordBotStrike(ip);
      return res.status(403).json({ success: false, isBot: true, invalidToken: true, message: "تصريح الجلسة غير صالح أو منتهي الصلاحية." });
    }
    if (hs.ip !== ip || hs.userAgent !== ua) {
      recordBotStrike(ip);
      return res.status(403).json({ success: false, isBot: true, invalidToken: true, message: "تصريح الجلسة غير مطابق للمتصفح أو عنوان IP." });
    }

    // If caller supplied a botToken alongside handshake, validate it strictly
    const suppliedBot = String(req.headers["x-bot-token"] || req.query.botToken || "").trim();
    if (suppliedBot) {
      const bt = botTokenStore.get(suppliedBot);
      if (!bt || Date.now() > bt.expiresAt || bt.ip !== ip) {
        return res.status(403).json({ success: false, isBot: true, invalidBotToken: true, message: "رمز التحقق البشري غير صالح." });
      }
    }

    const username = typeof req.query.username === "string" ? req.query.username.trim() : "";
    const email = typeof req.query.email === "string" ? req.query.email.trim() : "";
    if (!username && !email) {
      return res.status(400).json({ success: false, serverVerified: false, message: "يرجى تمرير اسم المستخدم أو البريد الإلكتروني للفحص." });
    }

    if (hs.usedChecks >= hs.maxChecks) {
      return res.status(403).json({ success: false, quotaExceeded: true, message: "تم استنفاد حصة فحوصات التوفر لهذا التصريح." });
    }

    const users = readJsonFile<any[]>(USERS_FILE, []);
    const session = getAuthenticatedSession(req, users);
    const skipTestRateLimit = process.env.NODE_ENV !== "production" && isAuthorizedLiveTestBot(req);
    if (!skipTestRateLimit) {
      const ipLimit = session.user ? 30 : 12;
      const ipRate = checkSlidingWindow(availIpRates, `${session.user ? "auth" : "anon"}:${ip}`, 10 * 60 * 1000, ipLimit);
      if (!ipRate.allowed) {
        return res.status(429).json({
          success: false,
          requiresCaptcha: true,
          rateLimitExceeded: true,
          retryAfter: ipRate.retryAfter,
          message: "تم تجاوز الحد المسموح لفحص التوفر مؤقتاً. يرجى إتمام التحقق البشري."
        });
      }
    }

    hs.usedChecks += 1;
    persistSecurityState(true);
    const excludeId = session.user?.id || (typeof req.query.excludeId === "string" ? req.query.excludeId : undefined);
    const result = isUsernameOrEmailTaken(users, username || undefined, email || undefined, excludeId);
    return res.json({
      success: true,
      serverVerified: true,
      available: !result.usernameTaken && !result.emailTaken,
      taken: result.usernameTaken || result.emailTaken,
      usernameTaken: result.usernameTaken,
      emailTaken: result.emailTaken
    });
  };

  // All availability/uniqueness check routes enforce valid handshake, IP/UA binding, quota, and rate limiting
  app.get("/api/auth/check-availability", handleCheckAvailability);
  app.get(["/api/auth/check-unique", "/api/users/check-unique"], handleCheckAvailability);

  // Legacy register aliases blocked immediately (Section 1.50)
  app.post(["/auth/register", "/api/register", "/register"], (_req, res) => {
    return res.status(403).json({
      success: false,
      error: "LEGACY_REGISTER_DISABLED",
      message: "تم إيقاف مسار التسجيل القديم. يرجى استخدام مسار التسجيل الموثق برمز التحقق."
    });
  });

  // Direct legacy register route: unconditionally disabled to enforce OTP-verified register-init/register-verify in all environments.
  app.post("/api/auth/register", (_req, res) => {
    return res.status(403).json({
      success: false,
      error: "LEGACY_REGISTER_DISABLED",
      message: "تم إيقاف مسار التسجيل المباشر. يرجى استخدام مسار التسجيل الموثق برمز التحقق."
    });
  });

  // Strict OTP-Verified Registration Flow (register-init / register-verify / register-resend-otp)
  app.post("/api/auth/register-init", async (req, res) => {
    if (isHoneypotTriggered(req.body)) {
      return res.status(403).json({ success: false, isBot: true, message: "تم حظر الطلب لاشتباه نشاط آلي." });
    }
    const botCheck = validateAndConsumeBotToken(req, true);
    if (!botCheck.ok) return res.status(botCheck.status || 403).json(botCheck.body);

    const displayName = String(req.body?.displayName || req.body?.name || "").trim();
    const rawUsernameInput = String(req.body?.username || "").trim();
    const rawEmailInput = String(req.body?.email || "").trim();
    const password = typeof req.body?.password === "string" ? req.body.password : "";

    if (displayName.length < 2 || displayName.length > 50) {
      return res.status(400).json({ success: false, message: "الاسم الظاهر يجب أن يكون بين حرفين و50 حرفاً." });
    }
    const uCheck = validateUsernameFormat(rawUsernameInput);
    if (!uCheck.valid) return res.status(400).json({ success: false, message: uCheck.reason });
    const eCheck = validateEmailFormat(rawEmailInput);
    if (!eCheck.valid) return res.status(400).json({ success: false, message: eCheck.reason });
    const cleanUsername = rawUsernameInput.toLowerCase();
    const cleanEmail = rawEmailInput.toLowerCase();
    const pCheck = validatePasswordStrength(password, { username: cleanUsername, email: cleanEmail });
    if (!pCheck.valid) return res.status(400).json({ success: false, message: pCheck.reason });

    const canonEmail = canonicalizeEmail(cleanEmail);
    const lockU = `user:${cleanUsername}`;
    const lockE = `email:${cleanEmail}`;
    const lockC = `email:${canonEmail}`;
    if (activeRegisterLocks.has(lockU) || activeRegisterLocks.has(lockE) || activeRegisterLocks.has(lockC)) {
      return res.status(409).json({ success: false, message: "عملية التسجيل قيد التنفيذ بالفعل." });
    }
    activeRegisterLocks.add(lockU);
    activeRegisterLocks.add(lockE);
    activeRegisterLocks.add(lockC);
    try {
      const users = readJsonFile<any[]>(USERS_FILE, []);
      const taken = isUsernameOrEmailTaken(users, cleanUsername, cleanEmail);
      if (taken.emailTaken) return res.status(409).json({ success: false, error: "EMAIL_EXISTS", message: "هذا البريد الإلكتروني مسجل مسبقاً." });
      if (taken.usernameTaken) return res.status(409).json({ success: false, error: "USERNAME_EXISTS", message: "اسم المستخدم محجوز بالفعل." });

      const rateKeys = [`reg:${cleanEmail}`, `reg:${canonEmail}`];
      const rate = checkAndSetOtpRateLimit(rateKeys, true);
      if (!rate.allowed) {
        res.setHeader("Retry-After", String(rate.remainingSeconds));
        return res.status(429).json({ success: false, rateLimitExceeded: true, reason: rate.reason, remainingSeconds: rate.remainingSeconds, message: "يرجى الانتظار قبل طلب رمز جديد." });
      }

      const code = String(crypto.randomInt(100000, 1000000));
      const serverUserId = `usr_${crypto.randomUUID()}`;
      const { fpKey } = getDeviceFingerprint(req);
      pendingRegistrations.set(canonEmail, {
        code,
        userId: serverUserId,
        email: cleanEmail,
        canonicalEmail: canonEmail,
        displayName,
        username: cleanUsername,
        passwordHash: hashPasswordScrypt(password),
        originDevice: fpKey,
        createdAt: Date.now(),
        expiresAt: Date.now() + OTP_TTL_MS,
        attempts: 0,
        resends: 0
      });
      persistSecurityState(true);

      const sent = await dispatchOtpEmail({
        req,
        to: cleanEmail,
        subject: "رمز تأكيد إنشاء حسابك — سوشيال كارت",
        title: "تأكيد التسجيل",
        displayName,
        bodyText: "استخدم الرمز التالي لتفعيل حسابك الجديد:",
        code,
        extraResponse: { cooldownSeconds: rate.cooldownSeconds, pendingEmail: cleanEmail }
      });
      if (sent.status >= 500 && sent.body?.smtpError && sent.body?.deliveryStatus !== "key_missing") {
        rollbackOtpRateLimit(rateKeys, rate.committedAt);
      }
      return res.status(sent.status).json(sent.body);
    } finally {
      activeRegisterLocks.delete(lockU);
      activeRegisterLocks.delete(lockE);
      activeRegisterLocks.delete(lockC);
    }
  });

  app.post("/api/auth/register-resend-otp", async (req, res) => {
    if (isHoneypotTriggered(req.body)) {
      return res.status(403).json({ success: false, isBot: true, message: "تم حظر الطلب لاشتباه نشاط آلي." });
    }
    const ip = getTrustedClientIp(req);
    const ua = String(req.headers["user-agent"] || "").trim();
    if (process.env.NODE_ENV === "production" && ua && AUTOMATION_UA_SUBSTRINGS.some(s => ua.toLowerCase().includes(s))) {
      return res.status(403).json({ success: false, isBot: true, message: "طلب آلي مرفوض." });
    }
    const ipRate = checkSlidingWindow(registerResendIpRates, ip, 15 * 60 * 1000, 20);
    if (!ipRate.allowed) {
      res.setHeader("Retry-After", String(ipRate.retryAfter));
      return res.status(429).json({ success: false, rateLimitExceeded: true, remainingSeconds: ipRate.retryAfter, message: "تم تجاوز حد إعادة الإرسال لهذا العنوان." });
    }

    const cleanEmail = String(req.body?.email || "").trim().toLowerCase();
    const canonEmail = canonicalizeEmail(cleanEmail);
    const pending = pendingRegistrations.get(canonEmail);
    if (!pending || Date.now() > pending.expiresAt) {
      return res.status(400).json({ success: false, otpMissing: true, message: "لا يوجد طلب تسجيل معلق لهذا البريد." });
    }
    if ((pending.resends || 0) >= 5) {
      return res.status(429).json({ success: false, rateLimitExceeded: true, remainingSeconds: 300, message: "تم الوصول للحد الأقصى لإعادة إرسال الرمز (5 مرات)." });
    }

    const resendRateKeys = [`reg:${cleanEmail}`, `reg:${canonEmail}`];
    const rate = checkAndSetOtpRateLimit(resendRateKeys, true);
    if (!rate.allowed) {
      res.setHeader("Retry-After", String(rate.remainingSeconds));
      return res.status(429).json({ success: false, rateLimitExceeded: true, reason: rate.reason, remainingSeconds: rate.remainingSeconds, message: "يرجى الانتظار قبل إعادة إرسال الرمز." });
    }

    const prevResends = pending.resends || 0;
    const code = String(crypto.randomInt(100000, 1000000));
    pending.code = code;
    pending.resends = prevResends + 1;
    pending.expiresAt = Date.now() + OTP_TTL_MS;
    pending.attempts = 0;
    pendingRegistrations.set(canonEmail, pending);
    persistSecurityState(true);

    const sent = await dispatchOtpEmail({
      req,
      to: pending.email,
      subject: "رمز جديد لتأكيد حسابك — سوشيال كارت",
      title: "إعادة إرسال رمز التفعيل",
      displayName: pending.displayName || "",
      bodyText: "استخدم الرمز الجديد التالي لإكمال إنشاء حسابك:",
      code,
      extraResponse: { cooldownSeconds: rate.cooldownSeconds }
    });
    if (sent.status >= 500 && sent.body?.smtpError && sent.body?.deliveryStatus !== "key_missing") {
      pending.resends = prevResends;
      pendingRegistrations.set(canonEmail, pending);
      rollbackOtpRateLimit(resendRateKeys, rate.committedAt);
    }
    return res.status(sent.status).json(sent.body);
  });

  app.post("/api/auth/register-verify", (req, res) => {
    if (isHoneypotTriggered(req.body)) {
      return res.status(403).json({ success: false, isBot: true, message: "تم حظر الطلب لاشتباه نشاط آلي." });
    }
    const ip = getTrustedClientIp(req);
    const cleanEmail = String(req.body?.email || "").trim().toLowerCase();
    const canonEmail = canonicalizeEmail(cleanEmail);
    const throttleKeys = [`reg_otp:${canonEmail}:${ip}`, `reg_otp_user:${canonEmail}`];

    const lock = checkThrottleKeys(throttleKeys);
    if (lock.locked) {
      res.setHeader("Retry-After", String(lock.retryAfter));
      return res.status(429).json({ success: false, otpLocked: true, rateLimitExceeded: true, retryAfter: lock.retryAfter, message: "تم قفل التحقق مؤقتاً." });
    }

    const pending = pendingRegistrations.get(canonEmail);
    if (!pending) {
      return res.status(400).json({ success: false, otpMissing: true, message: "لم يتم طلب رمز تسجيل لهذا البريد بعد." });
    }
    if (Date.now() > pending.expiresAt) {
      pendingRegistrations.delete(canonEmail);
      persistSecurityState(true);
      return res.status(400).json({ success: false, otpExpired: true, message: "انتهت صلاحية رمز التسجيل." });
    }

    const codeInput = normalizeOtpDigits(req.body?.otpCode ?? req.body?.otp);
    if (codeInput.length !== 6 || !timingSafeStringEqual(codeInput, pending.code)) {
      pending.attempts += 1;
      const failState = recordThrottleFailureKeys(throttleKeys, 6);
      if (pending.attempts >= 5 || failState.locked) {
        pendingRegistrations.delete(canonEmail);
        persistSecurityState(true);
        return res.status(400).json({ success: false, otpExhausted: true, message: "تم استنفاد محاولات التحقق. يرجى بدء التسجيل من جديد." });
      }
      persistSecurityState(true);
      return res.status(401).json({ success: false, invalidOtp: true, message: "رمز التحقق غير صحيح." });
    }

    // Final collision re-check for both username & email to defeat race conditions
    const users = readJsonFile<any[]>(USERS_FILE, []);
    const taken = isUsernameOrEmailTaken(users, pending.username, pending.email);
    if (taken.usernameTaken || taken.emailTaken) {
      pendingRegistrations.delete(canonEmail);
      persistSecurityState(true);
      return res.status(409).json({
        success: false,
        error: taken.usernameTaken ? "USERNAME_EXISTS" : "EMAIL_EXISTS",
        message: taken.usernameTaken ? "تم حجز اسم المستخدم من حساب آخر." : "تم حجز البريد الإلكتروني من حساب آخر."
      });
    }

    pendingRegistrations.delete(canonEmail);
    clearThrottleKeys(throttleKeys);
    deleteRetiredEmail(canonEmail);

    const newUser = {
      id: pending.userId,
      username: pending.username || "",
      displayName: pending.displayName || "",
      email: pending.email,
      avatar: "https://images.unsplash.com/photo-1535713875002-d1d0cf377fde?w=150&auto=format&fit=crop&q=80",
      bio: "عضو جديد في منصة سوشيال كارت.",
      joinedDate: "سبتمبر 2026",
      isVerifiedSeller: false,
      sellerRating: 0,
      sellerReviewsCount: 0,
      totalSales: 0,
      trustScore: 100,
      password: pending.passwordHash,
      passwordHistory: [],
      passwordChangeEvents: [],
      originDevice: pending.originDevice || getDeviceFingerprint(req).fpKey,
      knownDevices: { [pending.originDevice || getDeviceFingerprint(req).fpKey]: Date.now() },
      isEmailVerified: true,
      twoFactorEnabled: false,
      createdAt: new Date().toISOString()
    };
    users.push(newUser);
    writeJsonFile(USERS_FILE, users);
    persistSecurityState(true);
    issueSession(req, res, newUser.id, users);
    return res.status(201).json({ success: true, user: stripSensitiveUserFields(newUser) });
  });

  // =======================================================
  // SECTION 2: Login (Backoff, Global Lock, 2FA/Backup Codes, 20 Sessions)
  // =======================================================
  app.post("/api/auth/login", (req, res) => {
    if (isHoneypotTriggered(req.body)) {
      return res.status(403).json({ success: false, isBot: true, message: "تم حظر الطلب لاشتباه نشاط آلي." });
    }
    const rawIdentifier = String(req.body?.identifier || req.body?.email || req.body?.username || "").trim();
    const password = typeof req.body?.password === "string" ? req.body.password : "";
    if (!rawIdentifier || !password) {
      return res.status(400).json({ success: false, message: "يرجى إدخال البريد الإلكتروني أو اسم المستخدم وكلمة المرور." });
    }

    const ip = getTrustedClientIp(req);
    const rawNoAt = rawIdentifier.replace(/^@+/, "");
    const isEmail = rawNoAt.includes("@");
    const isAsciiUsername = !isEmail && STRICT_ASCII_USERNAME_RX.test(rawNoAt.replace(/\s+/g, ""));
    const canonIdent = isEmail
      ? canonicalizeEmail(rawNoAt)
      : (isAsciiUsername ? rawNoAt.replace(/\s+/g, "").toLowerCase() : rawNoAt.replace(/\s+/g, ""));

    const accountLockKey = `login_acct:${canonIdent}`;
    const ipLockKey = `login_ip:${ip}`;
    const ipPairKey = `login_pair:${canonIdent}:${ip}`;
    // Check account global lock AND IP-target pair lock (so attacker logging into own account never clears victim lock!)
    const lockCheck = checkThrottleKeys([accountLockKey, ipPairKey, ipLockKey]);
    if (lockCheck.locked) {
      res.setHeader("Retry-After", String(lockCheck.retryAfter));
      return res.status(429).json({
        success: false,
        locked: true,
        rateLimitExceeded: true,
        requiresCaptcha: true,
        retryAfter: lockCheck.retryAfter,
        message: `تم قفل تسجيل الدخول مؤقتاً بسبب محاولات خاطئة متكررة. يرجى الانتظار ${lockCheck.retryAfter} ثانية.`
      });
    }

    // Reject retired/replaced old emails (401 generic anti-enumeration)
    if (isEmail && isEmailRetired(canonIdent)) {
      const failState = recordThrottleFailureKeys(
        [accountLockKey, ipPairKey],
        THROTTLE_MAX_FAILURES,
        (_f, lvl) => Math.min(300, 15 * Math.pow(2, Math.max(0, lvl - 1)))
      );
      return res.status(failState.locked ? 429 : 401).json({
        success: false,
        locked: failState.locked,
        requiresCaptcha: failState.failures >= 2,
        backoffSeconds: failState.failures >= 2 ? Math.min(60, Math.pow(2, failState.failures - 2)) : 0,
        retryAfter: failState.retryAfter || 0,
        message: "بيانات تسجيل الدخول غير صحيحة."
      });
    }

    const users = readJsonFile<any[]>(USERS_FILE, []);
    const userIdx = users.findIndex(u => {
      if (!u || revokedDeletedUserIds.has(u.id)) return false;
      if (isEmail) return Boolean(u.email && canonicalizeEmail(u.email) === canonIdent);
      if (!isAsciiUsername) return false;
      return Boolean(u.username && String(u.username).trim().toLowerCase().replace(/\s+/g, "") === canonIdent);
    });
    const user = userIdx >= 0 ? users[userIdx] : null;
    const pwdOk = Boolean(user && user.password && verifyLiteralPasswordTimingSafe(password, user.password));

    const computeLoginLock = (_f: number, lvl: number) => Math.min(300, 15 * Math.pow(2, Math.max(0, lvl - 1)));
    const computeBackoff = (failures: number) => (failures >= 2 ? Math.min(60, Math.pow(2, failures - 2)) : 0);

    if (!user || !pwdOk) {
      const failState = recordThrottleFailureKeys([accountLockKey, ipPairKey], THROTTLE_MAX_FAILURES, computeLoginLock);
      if (failState.locked) {
        res.setHeader("Retry-After", String(failState.retryAfter));
        return res.status(429).json({
          success: false,
          locked: true,
          rateLimitExceeded: true,
          requiresCaptcha: true,
          retryAfter: failState.retryAfter,
          message: `تم قفل تسجيل الدخول مؤقتاً. يرجى الانتظار ${failState.retryAfter} ثانية.`
        });
      }
      const rem = Math.max(0, THROTTLE_MAX_FAILURES - failState.failures);
      return res.status(401).json({
        success: false,
        requiresCaptcha: failState.failures >= 2,
        backoffSeconds: computeBackoff(failState.failures),
        remainingAttempts: rem,
        message: `بيانات تسجيل الدخول غير صحيحة. متبقي لديك (${rem}) محاولات.`
      });
    }

    // 2FA / TOTP or single-use backup code enforcement
    if (user.twoFactorEnabled && user.twoFactorSecret) {
      const rawCode = String(req.body?.totpCode || req.body?.backupCode || "").trim();
      if (!rawCode) {
        return res.status(401).json({
          success: false,
          requires2FA: true,
          userId: user.id,
          message: "يرجى إدخال رمز التحقق الثنائي (2FA) أو رمز استرداد."
        });
      }
      const totpRes = verifyTotpWithWindow(user.twoFactorSecret, rawCode, user.lastUsedTotpStep);
      let usedBackup = false;
      let nextBackupHashes: string[] | null = null;
      if (!totpRes.valid) {
        const bRes = tryConsumeBackupCode(user, rawCode);
        if (bRes.valid) {
          usedBackup = true;
          nextBackupHashes = bRes.remainingHashes;
        } else {
          const failState = recordThrottleFailureKeys([accountLockKey, ipPairKey], THROTTLE_MAX_FAILURES, computeLoginLock);
          if (failState.locked) res.setHeader("Retry-After", String(failState.retryAfter));
          return res.status(failState.locked ? 429 : 401).json({
            success: false,
            requires2FA: true,
            locked: failState.locked,
            retryAfter: failState.retryAfter || 0,
            invalidOtp: true,
            message: totpRes.replayed ? "تم استخدام هذا الرمز مسبقاً، انتظر رمزاً جديداً." : "رمز التحقق الثنائي غير صحيح."
          });
        }
      }
      users[userIdx] = {
        ...user,
        lastUsedTotpStep: usedBackup ? user.lastUsedTotpStep : totpRes.matchedStep,
        twoFactorBackupCodes: usedBackup && nextBackupHashes !== null ? nextBackupHashes : user.twoFactorBackupCodes
      };
      writeJsonFile(USERS_FILE, users);
    }

    // Only clear THIS user's lock keys — never touch another victim's IP pair lock!
    clearThrottleKeys([accountLockKey, ipPairKey]);

    // Auto-upgrade legacy plaintext password to scrypt hash
    const { fpKey } = getDeviceFingerprint(req);
    let updatedUser = users[userIdx];
    let dirty = false;
    if (typeof updatedUser.password === "string" && !updatedUser.password.startsWith("scrypt$")) {
      updatedUser = { ...updatedUser, password: hashPasswordScrypt(password) };
      dirty = true;
    }
    const knownDevices = updatedUser.knownDevices && typeof updatedUser.knownDevices === "object" ? { ...updatedUser.knownDevices } : {};
    const isNewDevice = !knownDevices[fpKey];
    if (isNewDevice) {
      knownDevices[fpKey] = Date.now();
      updatedUser = { ...updatedUser, knownDevices };
      dirty = true;
    }
    if (dirty) {
      users[userIdx] = updatedUser;
      writeJsonFile(USERS_FILE, users);
    }

    // Check retired email status BEFORE clearing retired flag on legitimate owner login
    const canonLoginEmail = updatedUser.email ? canonicalizeEmail(updatedUser.email) : "";
    const wasRetiredEmail = Boolean(canonLoginEmail && isEmailRetired(canonLoginEmail));
    const isLiveBot = isAuthorizedLiveTestBot(req);
    const reqLangRaw = String(req.body?.lang || req.headers["accept-language"] || "ar").trim().toLowerCase();
    const alertLang: "ar" | "en" = reqLangRaw.startsWith("en") ? "en" : "ar";

    let securityAlertPreview: Record<string, any> | undefined;
    if (isNewDevice) {
      const shouldSkip = !updatedUser.email || wasRetiredEmail;
      if (!shouldSkip) {
        const alertEmail = buildLoginSecurityAlertEmail({
          username: updatedUser.username || updatedUser.displayName || "user",
          ipAddress: getTrustedClientIp(req),
          timestampIso: new Date().toISOString(),
          lang: alertLang
        });
        if (!isLiveBot && isEmailProviderConfigured()) {
          sendSystemEmail({
            to: updatedUser.email,
            subject: alertEmail.subject,
            html: alertEmail.html
          }).catch(() => {});
        }
        if (isLiveBot && process.env.NODE_ENV !== "production" && req.headers["x-inspect-security-alert"] === "true") {
          securityAlertPreview = {
            wouldSend: true,
            lang: alertLang,
            to: updatedUser.email,
            subject: alertEmail.subject,
            html: alertEmail.html
          };
        }
      } else if (isLiveBot && process.env.NODE_ENV !== "production" && req.headers["x-inspect-security-alert"] === "true") {
        securityAlertPreview = {
          wouldSend: false,
          skippedReason: !updatedUser.email ? "missing_email" : "retired_email"
        };
      }
    } else if (isLiveBot && process.env.NODE_ENV !== "production" && req.headers["x-inspect-security-alert"] === "true") {
      securityAlertPreview = {
        wouldSend: false,
        skippedReason: "known_device"
      };
    }

    // Clean retired flag if legitimate owner logs back in
    if (canonLoginEmail) deleteRetiredEmail(canonLoginEmail);
    persistSecurityState();

    issueSession(req, res, updatedUser.id, users);
    return res.json({
      success: true,
      user: stripSensitiveUserFields(updatedUser),
      ...(securityAlertPreview ? { securityAlertPreview } : {})
    });
  });

  // =======================================================
  // SECTION 2B: Google OAuth Sign-In / Sign-Up (ID Token Verification)
  // =======================================================
  function generateUniqueGoogleUsername(users: any[], email: string): string {
    const localPart = String(email.split("@")[0] || "").toLowerCase();
    let base = localPart
      .replace(/[^a-z0-9_.]/g, "_")
      .replace(/[_.]{2,}/g, "_")
      .slice(0, 18)
      .replace(/^[_.]+|[_.]+$/g, "");
    if (
      base.length < 3 ||
      RESERVED_USERNAMES.has(base) ||
      /^(usr_|usr-|sub_|sub-|sys_)/.test(base)
    ) {
      base = "sc_user";
    }
    if (!isUsernameOrEmailTaken(users, base).usernameTaken) {
      return base;
    }
    const prefix = base.slice(0, 14).replace(/[_.]+$/g, "") || "sc_user";
    for (let i = 0; i < 12; i++) {
      const candidate = `${prefix}_${crypto.randomInt(1000, 9999)}`;
      if (
        !RESERVED_USERNAMES.has(candidate) &&
        !isUsernameOrEmailTaken(users, candidate).usernameTaken
      ) {
        return candidate;
      }
    }
    return `member_${crypto.randomBytes(4).toString("hex")}`;
  }

  app.post(["/api/auth/google", "/auth/google"], async (req, res) => {
    if (isHoneypotTriggered(req.body)) {
      return res.status(403).json({ success: false, isBot: true, message: "تم حظر الطلب لاشتباه نشاط آلي." });
    }

    const googleClientId = String(process.env.GOOGLE_CLIENT_ID || "").trim();
    if (!googleClientId) {
      return res.status(503).json({
        success: false,
        notConfigured: true,
        message: "تسجيل الدخول عبر Google غير مفعّل بعد على الخادم. يرجى ضبط GOOGLE_CLIENT_ID."
      });
    }

    const ip = getTrustedClientIp(req);
    const ipLockKey = `google_auth_ip:${ip}`;
    const ipCheck = checkThrottleKeys([ipLockKey]);
    if (ipCheck.locked) {
      res.setHeader("Retry-After", String(ipCheck.retryAfter));
      return res.status(429).json({
        success: false,
        locked: true,
        rateLimitExceeded: true,
        retryAfter: ipCheck.retryAfter,
        message: `تم تجاوز عدد محاولات تسجيل الدخول مؤقتاً. يرجى الانتظار ${ipCheck.retryAfter} ثانية.`
      });
    }

    const credential = typeof req.body?.credential === "string" ? req.body.credential.trim() : "";
    if (!credential || credential.length < 20 || credential.length > 4096 || credential.split(".").length !== 3) {
      return res.status(400).json({
        success: false,
        message: "رمز Google غير صالح أو مفقود."
      });
    }

    const computeGoogleLock = (_f: number, lvl: number) => Math.min(300, 15 * Math.pow(2, Math.max(0, lvl - 1)));
    let tokenPayload: any = null;
    const ac = new AbortController();
    const timer = setTimeout(() => ac.abort(), 8000);
    try {
      const verifyRes = await fetch(
        `https://oauth2.googleapis.com/tokeninfo?id_token=${encodeURIComponent(credential)}`,
        { method: "GET", signal: ac.signal }
      );
      if (!verifyRes.ok) {
        recordThrottleFailureKeys([ipLockKey], 12, computeGoogleLock);
        return res.status(401).json({
          success: false,
          message: "تعذر التحقق من صحة رمز Google. يرجى المحاولة مجدداً."
        });
      }
      tokenPayload = await verifyRes.json().catch(() => null);
    } catch {
      return res.status(502).json({
        success: false,
        message: "تعذر الاتصال بخدمة التحقق من Google حالياً. يرجى المحاولة بعد لحظات."
      });
    } finally {
      clearTimeout(timer);
    }

    const aud = typeof tokenPayload?.aud === "string" ? tokenPayload.aud.trim() : "";
    const iss = typeof tokenPayload?.iss === "string" ? tokenPayload.iss.trim() : "";
    const expSec = Number(tokenPayload?.exp);
    const emailVerified = tokenPayload?.email_verified === true || tokenPayload?.email_verified === "true";
    const googleSub = typeof tokenPayload?.sub === "string" ? tokenPayload.sub.trim() : "";
    const rawEmail = typeof tokenPayload?.email === "string" ? tokenPayload.email.trim().toLowerCase() : "";

    const validAud = Boolean(aud && timingSafeStringEqual(aud, googleClientId));
    const validIss = iss === "https://accounts.google.com" || iss === "accounts.google.com";
    const validExp = Number.isFinite(expSec) && expSec * 1000 > Date.now();
    const validSub = /^[a-zA-Z0-9._-]{4,128}$/.test(googleSub);
    const validEmail = Boolean(rawEmail && validateEmailFormat(rawEmail).valid);

    if (!validAud || !validIss || !validExp || !emailVerified || !validSub || !validEmail) {
      recordThrottleFailureKeys([ipLockKey], 12, computeGoogleLock);
      return res.status(401).json({
        success: false,
        message: "رمز Google غير موثوق أو منتهي الصلاحية أو البريد الإلكتروني غير موثّق."
      });
    }

    const canonEmail = canonicalizeEmail(rawEmail);
    const { fpKey } = getDeviceFingerprint(req);
    const users = readJsonFile<any[]>(USERS_FILE, []);

    let userIdx = users.findIndex(
      u => u && !revokedDeletedUserIds.has(u.id) && typeof u.googleSub === "string" && timingSafeStringEqual(u.googleSub, googleSub)
    );
    if (userIdx < 0) {
      userIdx = users.findIndex(
        u => u && !revokedDeletedUserIds.has(u.id) && u.email && canonicalizeEmail(u.email) === canonEmail
      );
    }

    if (userIdx >= 0) {
      const existing = users[userIdx];
      // Prevent hijacking if another Google subject tries to claim an already-linked account
      if (existing.googleSub && !timingSafeStringEqual(existing.googleSub, googleSub)) {
        return res.status(409).json({
          success: false,
          message: "هذا البريد الإلكتروني مرتبط بحساب Google آخر."
        });
      }

      if (existing.twoFactorEnabled && existing.twoFactorSecret) {
        const twoFactorLockKey = `login_acct:${canonEmail}`;
        const twoFactorCheck = checkThrottleKeys([twoFactorLockKey]);
        if (twoFactorCheck.locked) {
          res.setHeader("Retry-After", String(twoFactorCheck.retryAfter));
          return res.status(429).json({
            success: false,
            locked: true,
            requires2FA: true,
            retryAfter: twoFactorCheck.retryAfter,
            message: `تم قفل التحقق مؤقتاً. يرجى الانتظار ${twoFactorCheck.retryAfter} ثانية.`
          });
        }
        const rawCode = String(req.body?.totpCode || req.body?.backupCode || "").trim();
        if (!rawCode) {
          return res.status(401).json({
            success: false,
            requires2FA: true,
            userId: existing.id,
            message: "يرجى إدخال رمز التحقق الثنائي (2FA) أو رمز استرداد لإكمال الدخول."
          });
        }
        const totpRes = verifyTotpWithWindow(existing.twoFactorSecret, rawCode, existing.lastUsedTotpStep);
        let usedBackup = false;
        let nextBackupHashes: string[] | null = null;
        if (!totpRes.valid) {
          const bRes = tryConsumeBackupCode(existing, rawCode);
          if (bRes.valid) {
            usedBackup = true;
            nextBackupHashes = bRes.remainingHashes;
          } else {
            const failState = recordThrottleFailureKeys([twoFactorLockKey], THROTTLE_MAX_FAILURES, computeGoogleLock);
            if (failState.locked) res.setHeader("Retry-After", String(failState.retryAfter));
            return res.status(failState.locked ? 429 : 401).json({
              success: false,
              requires2FA: true,
              locked: failState.locked,
              retryAfter: failState.retryAfter || 0,
              invalidOtp: true,
              message: totpRes.replayed ? "تم استخدام هذا الرمز مسبقاً، انتظر رمزاً جديداً." : "رمز التحقق الثنائي غير صحيح."
            });
          }
        }
        clearThrottleKeys([twoFactorLockKey]);
        users[userIdx] = {
          ...existing,
          lastUsedTotpStep: usedBackup ? existing.lastUsedTotpStep : totpRes.matchedStep,
          twoFactorBackupCodes: usedBackup && nextBackupHashes !== null ? nextBackupHashes : existing.twoFactorBackupCodes
        };
      }

      const currentUser = users[userIdx];
      const knownDevices =
        currentUser.knownDevices && typeof currentUser.knownDevices === "object"
          ? { ...currentUser.knownDevices }
          : {};
      let dirty = false;
      const updatedUser: any = { ...currentUser };
      if (!updatedUser.googleSub) {
        updatedUser.googleSub = googleSub;
        dirty = true;
      }
      if (!currentUser.isEmailVerified && !currentUser.googleSub) {
        // Prevent pre-account takeover: clear unverified password & invalidate prior sessions
        updatedUser.password = "";
        updatedUser.hasPassword = false;
        updatedUser.passwordHistory = [];
        revokeAllSessionsForUser(currentUser.id);
        dirty = true;
      }
      if (!updatedUser.isEmailVerified) {
        updatedUser.isEmailVerified = true;
        dirty = true;
      }
      if (!knownDevices[fpKey]) {
        knownDevices[fpKey] = Date.now();
        updatedUser.knownDevices = knownDevices;
        dirty = true;
      }
      if (dirty || (existing.twoFactorEnabled && existing.twoFactorSecret)) {
        users[userIdx] = updatedUser;
        writeJsonFile(USERS_FILE, users);
      }
      deleteRetiredEmail(canonEmail);
      clearThrottleKeys([ipLockKey]);
      persistSecurityState();
      issueSession(req, res, updatedUser.id, users);
      return res.json({
        success: true,
        isNewUser: false,
        user: stripSensitiveUserFields(updatedUser)
      });
    }

    // Create a brand-new verified Google-linked user account
    deleteRetiredEmail(canonEmail);
    clearThrottleKeys([ipLockKey]);

    const rawName = typeof tokenPayload?.name === "string"
      ? tokenPayload.name.replace(/[\u0000-\u001F\u007F]/g, "").trim()
      : "";
    const safeDisplayName = rawName.slice(0, 60) || rawEmail.split("@")[0].slice(0, 32) || "عضو سوشيال كارت";
    const rawPic = typeof tokenPayload?.picture === "string" ? tokenPayload.picture.trim() : "";
    const safeAvatar = /^https:\/\/([a-z0-9-]+\.)*googleusercontent\.com\//i.test(rawPic)
      ? rawPic
      : "https://images.unsplash.com/photo-1535713875002-d1d0cf377fde?w=150&auto=format&fit=crop&q=80";
    const safeUsername = generateUniqueGoogleUsername(users, rawEmail);

    const newUser = {
      id: `usr_${crypto.randomUUID()}`,
      username: safeUsername,
      displayName: safeDisplayName,
      email: rawEmail,
      avatar: safeAvatar,
      bio: "عضو جديد في منصة سوشيال كارت.",
      joinedDate: "سبتمبر 2026",
      isVerifiedSeller: false,
      sellerRating: 0,
      sellerReviewsCount: 0,
      totalSales: 0,
      trustScore: 100,
      password: "",
      hasPassword: false,
      authProvider: "google",
      googleSub,
      passwordHistory: [],
      passwordChangeEvents: [],
      originDevice: fpKey,
      knownDevices: { [fpKey]: Date.now() },
      isEmailVerified: true,
      twoFactorEnabled: false,
      createdAt: new Date().toISOString()
    };

    users.push(newUser);
    writeJsonFile(USERS_FILE, users);
    persistSecurityState(true);
    issueSession(req, res, newUser.id, users);
    return res.status(201).json({
      success: true,
      isNewUser: true,
      user: stripSensitiveUserFields(newUser)
    });
  });

  // --- /api/auth/me (cross-user isolated) ---
  app.get("/api/auth/me", (req, res) => {
    const users = readJsonFile<any[]>(USERS_FILE, []);
    const session = getAuthenticatedSession(req, users);
    if (session.accountDeleted) {
      clearSessionCookie(req, res);
      return res.status(401).json({
        authenticated: false,
        accountDeleted: true,
        sessionRevoked: true,
        forceLogout: true,
        message: "تم حذف هذا الحساب وإبطال جميع جلساته."
      });
    }
    if (!session.user) {
      return res.status(401).json({ authenticated: false, sessionRevoked: Boolean(session.revoked) });
    }
    const requestedId = String(req.query.userId || req.headers["x-user-id"] || "").trim();
    if (requestedId && requestedId !== session.user.id) {
      return res.status(403).json({ success: false, message: "غير مصرح بالوصول إلى بيانات حساب آخر." });
    }
    return res.json({ authenticated: true, user: stripSensitiveUserFields(session.user) });
  });

  // --- /api/auth/sessions (sanitized display fields only) ---
  app.get("/api/auth/sessions", (req, res) => {
    const users = readJsonFile<any[]>(USERS_FILE, []);
    const session = getAuthenticatedSession(req, users);
    if (!session.user) {
      return res.status(401).json({ success: false, sessionRevoked: Boolean(session.revoked), message: "يرجى تسجيل الدخول أولاً." });
    }
    const now = Date.now();
    const list = Array.from(sessionsStore.entries())
      .filter(([, s]) => s && s.userId === session.user.id && s.expiresAt > now)
      .sort((a, b) => b[1].lastActiveAt - a[1].lastActiveAt)
      .map(([hash, s]) => ({
        sessionId: s.sessionId,
        deviceId: s.deviceId,
        createdAt: s.createdAt,
        lastActiveAt: s.lastActiveAt,
        ip: s.ip,
        userAgent: s.userAgent,
        isCurrent: hash === session.tokenHash
      }));
    return res.json({ success: true, sessions: list });
  });

  // --- /api/auth/validate-session ---
  app.post("/api/auth/validate-session", (req, res) => {
    const users = readJsonFile<any[]>(USERS_FILE, []);
    const session = getAuthenticatedSession(req, users, { allowBodyToken: true, checkDeviceBinding: true });
    if (session.accountDeleted) {
      clearSessionCookie(req, res);
      return res.status(401).json({ valid: false, accountDeleted: true, sessionRevoked: true, forceLogout: true });
    }
    if (!session.user) {
      return res.status(401).json({ valid: false, sessionRevoked: true, forceLogout: true });
    }
    return res.json({ valid: true, user: stripSensitiveUserFields(session.user) });
  });

  // --- /api/auth/switch-session (multi-account keyring) ---
  app.post("/api/auth/switch-session", (req, res) => {
    const targetUserId = String(req.body?.userId || "").trim();
    if (!targetUserId) return res.status(400).json({ success: false, message: "يرجى تحديد الحساب المطلوب." });
    const users = readJsonFile<any[]>(USERS_FILE, []);
    const ring = readKeyringTokens(req);
    const now = Date.now();
    for (const tok of ring) {
      if (isTokenRevoked(tok)) continue;
      const entry = sessionsStore.get(hashTokenSha256(tok));
      if (!entry || now > entry.expiresAt || entry.userId !== targetUserId) continue;
      if (revokedDeletedUserIds.has(targetUserId)) continue;
      const user = users.find(u => u && u.id === targetUserId);
      if (!user) continue;
      setSessionCookie(req, res, tok);
      return res.json({ success: true, user: stripSensitiveUserFields(user) });
    }
    return res.status(401).json({ success: false, requiresReauth: true, message: "يرجى تسجيل الدخول لهذا الحساب مرة أخرى." });
  });

  // --- /api/auth/resolve-identifier (15/m user, 25/m IP, hides retired emails) ---
  app.get("/api/auth/resolve-identifier", (req, res) => {
    const ip = getTrustedClientIp(req);
    const users = readJsonFile<any[]>(USERS_FILE, []);
    const session = getAuthenticatedSession(req, users);
    const ipRate = checkSlidingWindow(lookupRateStore, `resolve_ip:${ip}`, 60 * 1000, 25);
    if (!ipRate.allowed) return res.status(429).json({ success: false, rateLimitExceeded: true, retryAfter: ipRate.retryAfter });
    if (session.user) {
      const uRate = checkSlidingWindow(lookupRateStore, `resolve_u:${session.user.id}`, 60 * 1000, 15);
      if (!uRate.allowed) return res.status(429).json({ success: false, rateLimitExceeded: true, retryAfter: uRate.retryAfter });
    }

    const rawQ = String(req.query.identifier || req.query.q || "").trim();
    if (!rawQ) return res.status(400).json({ success: false, message: "المعرّف مطلوب." });
    const rawQNoAt = rawQ.replace(/^@+/, "");
    const isEmailQ = rawQ.includes("@");
    const canonEmailQ = isEmailQ ? canonicalizeEmail(rawQ) : "";
    const usernameQ = !isEmailQ && STRICT_ASCII_USERNAME_RX.test(rawQNoAt) ? rawQNoAt.toLowerCase() : "";
    // Block unauthenticated email enumeration completely
    if (isEmailQ) {
      if (!session.user) {
        return res.status(404).json({ success: false, message: "لم يتم العثور على الحساب." });
      }
      if (isEmailRetired(canonEmailQ)) {
        return res.status(404).json({ success: false, message: "لم يتم العثور على الحساب." });
      }
      if (!session.user.email || canonicalizeEmail(session.user.email) !== canonEmailQ) {
        return res.status(404).json({ success: false, message: "لم يتم العثور على الحساب." });
      }
    }
    const target = users.find(u =>
      u && !revokedDeletedUserIds.has(u.id) &&
      (u.id === rawQ || (usernameQ && u.username && u.username.toLowerCase() === usernameQ) || (canonEmailQ && u.email && canonicalizeEmail(u.email) === canonEmailQ))
    );
    if (!target) return res.status(404).json({ success: false, message: "لم يتم العثور على الحساب." });
    const isSelf = session.user?.id === target.id;
    return res.json({
      success: true,
      id: target.id,
      username: target.username,
      displayName: target.displayName,
      avatar: target.avatar,
      ...(isSelf ? { email: target.email } : {})
    });
  });

  // =======================================================
  // SECTION 3: Logout & Multi-Device Revocation
  // =======================================================
  app.post("/api/auth/logout", (req, res) => {
    const users = readJsonFile<any[]>(USERS_FILE, []);
    const { token: rawToken } = extractRawSessionToken(req);
    if (rawToken) revokeSessionToken(rawToken);
    const remainingRing = readKeyringTokens(req).filter(t => t !== rawToken && !isTokenRevoked(t));
    writeKeyringTokens(req, res, remainingRing, users);
    clearSessionCookie(req, res);
    return res.json({ success: true });
  });

  app.post("/api/auth/logout-all", (req, res) => {
    const users = readJsonFile<any[]>(USERS_FILE, []);
    const session = getAuthenticatedSession(req, users);
    if (!session.user) {
      clearSessionCookie(req, res);
      return res.status(401).json({ success: false, message: "يرجى تسجيل الدخول أولاً." });
    }
    revokeAllSessionsForUser(session.user.id);
    clearSessionCookie(req, res);
    writeKeyringTokens(req, res, [], users);
    return res.json({ success: true, allSessionsRevoked: true });
  });

  // =======================================================
  // SECTION 2.30 & 8.2/8.14: Update Profile & Local Security Locks
  // =======================================================
  app.post("/api/auth/update-profile", (req, res) => {
    const users = readJsonFile<any[]>(USERS_FILE, []);
    const session = getAuthenticatedSession(req, users);
    if (!session.user) {
      return res.status(401).json({ success: false, sessionRevoked: Boolean(session.revoked), message: "يرجى تسجيل الدخول أولاً." });
    }
    const requestedId = String(req.body?.userId || req.body?.id || "").trim();
    if (requestedId && requestedId !== session.user.id) {
      return res.status(403).json({ success: false, message: "غير مصرح بتعديل حساب آخر." });
    }
    const idx = users.findIndex(u => u && u.id === session.user.id);
    if (idx < 0) return res.status(404).json({ success: false, message: "الحساب غير موجود." });
    let user = { ...users[idx] };

    // Block direct email changes via profile endpoint
    if (req.body?.email !== undefined) {
      const incomingEmail = String(req.body.email || "").trim().toLowerCase();
      const prevEmails: string[] = Array.isArray(user.previousEmails) ? user.previousEmails : [];
      if (incomingEmail && canonicalizeEmail(incomingEmail) !== canonicalizeEmail(user.email || "")) {
        const isEchoedPrev = prevEmails.some(pe => canonicalizeEmail(pe) === canonicalizeEmail(incomingEmail));
        if (!isEchoedPrev) {
          return res.status(400).json({
            success: false,
            requiresEmailOtpVerification: true,
            message: "لتغيير البريد الإلكتروني، يرجى استخدام قسم التحقق الأمني (OTP)."
          });
        }
      }
    }

    const wantsUsernameChange = typeof req.body?.username === "string" &&
      req.body.username.trim().toLowerCase().replace(/\s+/g, "") !== String(user.username || "").trim().toLowerCase();
    const wantsSecurityLockChange =
      req.body?.pinCode !== undefined ||
      req.body?.patternPath !== undefined ||
      req.body?.biometricsEnabled !== undefined ||
      req.body?.webauthnCredentialId !== undefined;

    if (wantsUsernameChange || wantsSecurityLockChange) {
      const ip = getTrustedClientIp(req);
      const pwdThrottleKeys = [`prof_pwd:${user.id}:${ip}`, `prof_pwd_user:${user.id}`];
      const lock = checkThrottleKeys(pwdThrottleKeys);
      if (lock.locked) {
        res.setHeader("Retry-After", String(lock.retryAfter));
        return res.status(429).json({ success: false, rateLimitExceeded: true, retryAfter: lock.retryAfter, message: "تم قفل المحاولات مؤقتاً." });
      }

      const currentPassword = req.body?.currentPassword ?? req.body?.password;
      const hasStepUp = Boolean(req.headers["x-step-up-token"] || req.body?.stepUpToken);
      if (hasStepUp && isUserSecurityLocked(user)) {
        const su = validateAndConsumeStepUp(req, user, wantsSecurityLockChange ? "UPDATE_SECURITY_LOCK" : "UPDATE_PROFILE");
        if (!su.ok) return res.status(su.status || 403).json(su.body);
      } else if (user.password) {
        if (typeof currentPassword !== "string" || !currentPassword) {
          return res.status(403).json({ success: false, requiresPassword: true, message: "يرجى إدخال كلمة المرور الحالية لإتمام التغيير." });
        }
        if (!verifyLiteralPasswordTimingSafe(currentPassword, user.password)) {
          const failState = recordThrottleFailureKeys(pwdThrottleKeys);
          if (failState.locked) res.setHeader("Retry-After", String(failState.retryAfter));
          return res.status(failState.locked ? 429 : 401).json({
            success: false,
            rateLimitExceeded: failState.locked,
            retryAfter: failState.retryAfter || 0,
            invalidPassword: true,
            message: "كلمة المرور الحالية غير صحيحة."
          });
        }
        clearThrottleKeys(pwdThrottleKeys);
      }
    }

    if (req.body?.displayName !== undefined) {
      const dn = sanitizeStringValue(String(req.body.displayName || "")).trim();
      if (dn.length < 2 || dn.length > 50) return res.status(400).json({ success: false, message: "الاسم الظاهر يجب أن يكون بين حرفين و50 حرفاً." });
      user.displayName = dn;
    }
    if (req.body?.bio !== undefined) user.bio = sanitizeStringValue(String(req.body.bio || "")).slice(0, 400);
    if (req.body?.avatar !== undefined) {
      const av = isSafeAvatarUrl(req.body.avatar);
      if (!av.valid) return res.status(400).json({ success: false, message: av.reason });
      user.avatar = String(req.body.avatar).trim();
    }
    if (wantsUsernameChange) {
      const rawNewU = String(req.body.username).trim();
      const uCheck = validateUsernameFormat(rawNewU);
      if (!uCheck.valid) return res.status(400).json({ success: false, message: uCheck.reason });
      const cleanU = rawNewU.toLowerCase();
      if (isUsernameOrEmailTaken(users, cleanU, undefined, user.id).usernameTaken) {
        return res.status(409).json({ success: false, error: "USERNAME_EXISTS", message: "اسم المستخدم محجوز بالفعل." });
      }
      user.username = cleanU;
    }
    if (req.body?.pinCode !== undefined) {
      const pin = String(req.body.pinCode || "").trim();
      if (!pin) {
        delete user.pinHash;
        delete user.pinCode;
      } else {
        if (!/^\d{4,8}$/.test(pin)) return res.status(400).json({ success: false, message: "رمز PIN يجب أن يتكون من 4 إلى 8 أرقام." });
        user.pinHash = hashPasswordScrypt(pin);
        delete user.pinCode;
      }
    }
    if (req.body?.patternPath !== undefined) {
      const pat = String(req.body.patternPath || "").trim();
      if (!pat) {
        delete user.patternHash;
        delete user.patternPath;
      } else {
        const pv = validatePatternFormat(pat);
        if (!pv.valid) return res.status(400).json({ success: false, message: "نمط القفل يجب أن يحتوي على 4 نقاط مختلفة على الأقل." });
        user.patternHash = hashPasswordScrypt(pv.normalized);
        delete user.patternPath;
      }
    }
    if (req.body?.biometricsEnabled === true && !user.webauthnPublicKey) {
      return res.status(400).json({ success: false, webauthnRegistrationRequired: true, message: "يرجى تسجيل البصمة بمفتاح موثق أولاً." });
    }
    if (req.body?.webauthnCredentialId !== undefined) {
      const cid = String(req.body.webauthnCredentialId || "").trim();
      if (!cid) {
        delete user.webauthnCredentialId;
        delete user.webauthnPublicKey;
        user.biometricsEnabled = false;
      } else if (user.webauthnCredentialId && cid !== user.webauthnCredentialId) {
        return res.status(400).json({ success: false, webauthnRegistrationRequired: true, message: "لا يمكن استبدال معرّف البصمة مباشرةً." });
      }
    }

    user.updatedAt = new Date().toISOString();
    users[idx] = user;
    writeJsonFile(USERS_FILE, users);
    return res.json({ success: true, user: stripSensitiveUserFields(user), message: "تم تحديث الملف الشخصي بنجاح." });
  });

  // =======================================================
  // SECTION 2.24 & 8.9/8.12/8.20: 2FA / TOTP & Backup Codes
  // =======================================================
  app.post("/api/auth/2fa/setup", (req, res) => {
    if (isHoneypotTriggered(req.body)) return res.status(403).json({ success: false, isBot: true, message: "تم الحظر." });
    const users = readJsonFile<any[]>(USERS_FILE, []);
    const session = getAuthenticatedSession(req, users);
    if (!session.user) return res.status(401).json({ success: false, message: "يرجى تسجيل الدخول أولاً." });
    const requestedId = String(req.body?.userId || "").trim();
    if (requestedId && requestedId !== session.user.id) return res.status(403).json({ success: false, message: "غير مصرح." });

    const idx = users.findIndex(u => u && u.id === session.user.id);
    if (idx < 0) return res.status(404).json({ success: false, message: "الحساب غير موجود." });
    const user = users[idx];

    const throttleKeys = [`2fa_setup_user:${user.id}`];
    const lock = checkThrottleKeys(throttleKeys);
    if (lock.locked) {
      res.setHeader("Retry-After", String(lock.retryAfter));
      return res.status(429).json({ success: false, rateLimitExceeded: true, retryAfter: lock.retryAfter, message: "تم قفل المحاولات مؤقتاً." });
    }
    if (user.password && !verifyLiteralPasswordTimingSafe(req.body?.currentPassword ?? req.body?.password, user.password)) {
      const fail = recordThrottleFailureKeys(throttleKeys);
      if (fail.locked) res.setHeader("Retry-After", String(fail.retryAfter));
      return res.status(fail.locked ? 429 : 401).json({
        success: false,
        invalidPassword: true,
        ...(fail.locked ? { rateLimitExceeded: true, retryAfter: fail.retryAfter } : {}),
        message: "كلمة المرور الحالية غير صحيحة."
      });
    }
    clearThrottleKeys(throttleKeys);

    const secret = base32Encode(crypto.randomBytes(20));
    users[idx] = { ...user, pendingTwoFactorSecret: secret, updatedAt: new Date().toISOString() };
    writeJsonFile(USERS_FILE, users);

    const issuer = encodeURIComponent("SocialCart");
    const label = encodeURIComponent(`SocialCart:${user.username || user.email}`);
    return res.json({
      success: true,
      secret,
      otpauthUrl: `otpauth://totp/${label}?secret=${secret}&issuer=${issuer}&algorithm=SHA1&digits=6&period=30`
    });
  });

  app.post("/api/auth/2fa/enable", (req, res) => {
    if (isHoneypotTriggered(req.body)) return res.status(403).json({ success: false, isBot: true, message: "تم الحظر." });
    const users = readJsonFile<any[]>(USERS_FILE, []);
    const session = getAuthenticatedSession(req, users);
    if (!session.user) return res.status(401).json({ success: false, message: "يرجى تسجيل الدخول أولاً." });
    const idx = users.findIndex(u => u && u.id === session.user.id);
    if (idx < 0) return res.status(404).json({ success: false, message: "الحساب غير موجود." });
    const user = users[idx];

    // Reject client-supplied secret! Must use server pendingTwoFactorSecret only
    if (req.body?.secret || req.body?.twoFactorSecret) {
      return res.status(400).json({ success: false, message: "لا يُسمح بتمرير سر TOTP من العميل." });
    }
    if (!user.pendingTwoFactorSecret) {
      return res.status(400).json({ success: false, message: "يرجى بدء إعداد التحقق الثنائي أولاً." });
    }

    const throttleKeys = [`2fa_enable_user:${user.id}`];
    const lock = checkThrottleKeys(throttleKeys);
    if (lock.locked) {
      res.setHeader("Retry-After", String(lock.retryAfter));
      return res.status(429).json({ success: false, rateLimitExceeded: true, retryAfter: lock.retryAfter, message: "تم قفل المحاولات مؤقتاً." });
    }
    if (user.password && !verifyLiteralPasswordTimingSafe(req.body?.currentPassword ?? req.body?.password, user.password)) {
      const fail = recordThrottleFailureKeys(throttleKeys);
      if (fail.locked) res.setHeader("Retry-After", String(fail.retryAfter));
      return res.status(fail.locked ? 429 : 401).json({
        success: false,
        invalidPassword: true,
        ...(fail.locked ? { rateLimitExceeded: true, retryAfter: fail.retryAfter } : {}),
        message: "كلمة المرور الحالية غير صحيحة."
      });
    }
    const totpCheck = verifyTotpWithWindow(user.pendingTwoFactorSecret, String(req.body?.totpCode || ""), user.lastUsedTotpStep);
    if (!totpCheck.valid) {
      const fail = recordThrottleFailureKeys(throttleKeys);
      if (fail.locked) res.setHeader("Retry-After", String(fail.retryAfter));
      return res.status(fail.locked ? 429 : 401).json({
        success: false,
        invalidOtp: true,
        ...(fail.locked ? { rateLimitExceeded: true, retryAfter: fail.retryAfter } : {}),
        message: totpCheck.replayed ? "تم استخدام هذا الرمز مسبقاً." : "رمز التحقق الثنائي غير صحيح."
      });
    }
    clearThrottleKeys(throttleKeys);

    const { plainCodes, hashedCodes } = generateBackupCodes();
    users[idx] = {
      ...user,
      twoFactorEnabled: true,
      twoFactorSecret: user.pendingTwoFactorSecret,
      pendingTwoFactorSecret: undefined,
      lastUsedTotpStep: totpCheck.matchedStep,
      twoFactorBackupCodes: hashedCodes,
      updatedAt: new Date().toISOString()
    };
    writeJsonFile(USERS_FILE, users);
    return res.json({
      success: true,
      twoFactorEnabled: true,
      backupCodes: plainCodes,
      user: stripSensitiveUserFields(users[idx]),
      message: "تم تفعيل التحقق الثنائي بنجاح! احفظ رموز الاسترداد في مكان آمن."
    });
  });

  app.post("/api/auth/2fa/disable", (req, res) => {
    if (isHoneypotTriggered(req.body)) return res.status(403).json({ success: false, isBot: true, message: "تم الحظر." });
    const users = readJsonFile<any[]>(USERS_FILE, []);
    const session = getAuthenticatedSession(req, users);
    if (!session.user) return res.status(401).json({ success: false, message: "يرجى تسجيل الدخول أولاً." });
    const idx = users.findIndex(u => u && u.id === session.user.id);
    if (idx < 0) return res.status(404).json({ success: false, message: "الحساب غير موجود." });
    const user = users[idx];

    const throttleKeys = [`2fa_disable_user:${user.id}`];
    const lock = checkThrottleKeys(throttleKeys);
    if (lock.locked) {
      res.setHeader("Retry-After", String(lock.retryAfter));
      return res.status(429).json({ success: false, rateLimitExceeded: true, retryAfter: lock.retryAfter, message: "تم قفل المحاولات مؤقتاً." });
    }
    if (user.password && !verifyLiteralPasswordTimingSafe(req.body?.currentPassword ?? req.body?.password, user.password)) {
      const fail = recordThrottleFailureKeys(throttleKeys);
      if (fail.locked) res.setHeader("Retry-After", String(fail.retryAfter));
      return res.status(fail.locked ? 429 : 401).json({
        success: false,
        invalidPassword: true,
        ...(fail.locked ? { rateLimitExceeded: true, retryAfter: fail.retryAfter } : {}),
        message: "كلمة المرور الحالية غير صحيحة."
      });
    }
    if (user.twoFactorEnabled && user.twoFactorSecret) {
      const code = String(req.body?.totpCode || req.body?.backupCode || "").trim();
      const totpRes = verifyTotpWithWindow(user.twoFactorSecret, code, user.lastUsedTotpStep);
      const bRes = !totpRes.valid ? tryConsumeBackupCode(user, code) : { valid: false, remainingHashes: [] };
      if (!totpRes.valid && !bRes.valid) {
        const fail = recordThrottleFailureKeys(throttleKeys);
        if (fail.locked) res.setHeader("Retry-After", String(fail.retryAfter));
        return res.status(fail.locked ? 429 : 401).json({
          success: false,
          requires2FA: true,
          invalidOtp: true,
          ...(fail.locked ? { rateLimitExceeded: true, retryAfter: fail.retryAfter } : {}),
          message: "رمز التحقق الثنائي مطلوب وصحيح لتعطيل الحماية."
        });
      }
    }
    clearThrottleKeys(throttleKeys);
    users[idx] = {
      ...user,
      twoFactorEnabled: false,
      twoFactorSecret: undefined,
      pendingTwoFactorSecret: undefined,
      twoFactorBackupCodes: [],
      updatedAt: new Date().toISOString()
    };
    writeJsonFile(USERS_FILE, users);
    return res.json({ success: true, twoFactorEnabled: false, user: stripSensitiveUserFields(users[idx]), message: "تم تعطيل التحقق الثنائي." });
  });

  app.post("/api/auth/2fa/backup-codes/regenerate", (req, res) => {
    if (isHoneypotTriggered(req.body)) return res.status(403).json({ success: false, isBot: true, message: "تم الحظر." });
    const users = readJsonFile<any[]>(USERS_FILE, []);
    const session = getAuthenticatedSession(req, users);
    if (!session.user) return res.status(401).json({ success: false, message: "يرجى تسجيل الدخول أولاً." });
    const idx = users.findIndex(u => u && u.id === session.user.id);
    if (idx < 0) return res.status(404).json({ success: false, message: "الحساب غير موجود." });

    const idemRaw = String(req.headers["idempotency-key"] || req.headers["x-idempotency-key"] || req.body?.idempotencyKey || "").trim();
    const idemKey = idemRaw ? `${session.user.id}:${idemRaw.slice(0, 120)}` : "";
    if (idemKey) {
      const cached = backupCodesIdemCache.get(idemKey);
      if (cached && Date.now() < cached.expiresAt) {
        return res.json(cached.body);
      }
    }

    const user = users[idx];
    if (!user.twoFactorEnabled || !user.twoFactorSecret) {
      return res.status(400).json({ success: false, message: "التحقق الثنائي غير مفعّل." });
    }
    if (user.password && !verifyLiteralPasswordTimingSafe(req.body?.currentPassword ?? req.body?.password, user.password)) {
      return res.status(401).json({ success: false, invalidPassword: true, message: "كلمة المرور الحالية غير صحيحة." });
    }
    const totpRes = verifyTotpWithWindow(user.twoFactorSecret, String(req.body?.totpCode || ""), user.lastUsedTotpStep);
    if (!totpRes.valid) {
      return res.status(401).json({ success: false, requires2FA: true, invalidOtp: true, message: "رمز التحقق الثنائي غير صحيح." });
    }
    const { plainCodes, hashedCodes } = generateBackupCodes();
    users[idx] = { ...user, lastUsedTotpStep: totpRes.matchedStep, twoFactorBackupCodes: hashedCodes, updatedAt: new Date().toISOString() };
    writeJsonFile(USERS_FILE, users);
    const body = { success: true, backupCodes: plainCodes, message: "تم توليد رموز استرداد جديدة وإبطال الرموز القديمة." };
    if (idemKey) {
      backupCodesIdemCache.set(idemKey, { body, expiresAt: Date.now() + BACKUP_CODES_IDEM_TTL_MS });
    }
    return res.json(body);
  });

  // =======================================================
  // SECTION 1.53/1.55: Email Verification OTP
  // =======================================================
  const handleSendVerifyEmailOtp: express.RequestHandler = async (req, res) => {
    if (isHoneypotTriggered(req.body)) return res.status(403).json({ success: false, isBot: true, message: "تم حظر الطلب لاشتباه نشاط آلي." });
    const users = readJsonFile<any[]>(USERS_FILE, []);
    const session = getAuthenticatedSession(req, users);
    if (!session.user) return res.status(401).json({ success: false, message: "يرجى تسجيل الدخول أولاً." });

    const reqUid = String(req.body?.userId || "").trim();
    if (reqUid && reqUid !== session.user.id) return res.status(403).json({ success: false, message: "غير مصرح باستهداف حساب آخر." });

    const user = session.user;
    const targetEmail = String(user.email || "").trim().toLowerCase();
    const eCheck = validateEmailFormat(targetEmail);
    if (!eCheck.valid) return res.status(400).json({ success: false, message: eCheck.reason });

    if (user.isEmailVerified && process.env.NODE_ENV === "production") {
      return res.json({ success: true, alreadyVerified: true, message: "بريدك الإلكتروني موثّق بالفعل." });
    }

    const canon = canonicalizeEmail(targetEmail);
    const verifyRateKeys = [`verify:${user.id}`, `verify:${canon}`, `global:${canon}`];
    const rate = checkAndSetOtpRateLimit(verifyRateKeys, true);
    if (!rate.allowed) {
      res.setHeader("Retry-After", String(rate.remainingSeconds));
      return res.status(429).json({
        success: false,
        rateLimitExceeded: true,
        reason: rate.reason,
        remainingSeconds: rate.remainingSeconds,
        message: `يرجى الانتظار ${rate.remainingSeconds} ثانية قبل إعادة إرسال رمز جديد.`
      });
    }

    const code = String(crypto.randomInt(100000, 1000000));
    const rec: PendingOtpRecord = { code, userId: user.id, email: targetEmail, canonicalEmail: canon, createdAt: Date.now(), expiresAt: Date.now() + OTP_TTL_MS, attempts: 0 };
    pendingEmailVerifyOtps.set(user.id, rec);
    pendingEmailVerifyOtps.set(canon, rec);
    persistSecurityState(true);

    const sent = await dispatchOtpEmail({
      req,
      to: targetEmail,
      subject: "رمز توثيق البريد الإلكتروني — سوشيال كارت",
      title: "توثيق بريدك الإلكتروني",
      displayName: user.displayName || user.username,
      bodyText: "استخدم الرمز التالي لتفعيل وتوثيق بريدك الإلكتروني:",
      code,
      extraResponse: { cooldownSeconds: rate.cooldownSeconds, alreadyVerified: Boolean(user.isEmailVerified) }
    });
    if (sent.status >= 500 && sent.body?.smtpError && sent.body?.deliveryStatus !== "key_missing") {
      rollbackOtpRateLimit(verifyRateKeys, rate.committedAt);
    }
    return res.status(sent.status).json(sent.body);
  };
  app.post(["/api/auth/email/send-verify-otp", "/api/auth/send-verify-email-otp"], handleSendVerifyEmailOtp);

  const handleConfirmVerifyEmailOtp: express.RequestHandler = (req, res) => {
    // Check honeypot FIRST even with empty OTP (Section 8.22)
    if (isHoneypotTriggered(req.body)) return res.status(403).json({ success: false, isBot: true, message: "تم حظر الطلب لاشتباه نشاط آلي." });
    const users = readJsonFile<any[]>(USERS_FILE, []);
    const session = getAuthenticatedSession(req, users);
    if (!session.user) return res.status(401).json({ success: false, message: "يرجى تسجيل الدخول أولاً." });
    const reqUid = String(req.body?.userId || "").trim();
    if (reqUid && reqUid !== session.user.id) return res.status(403).json({ success: false, message: "غير مصرح." });

    const user = session.user;
    const canon = canonicalizeEmail(user.email || "");
    const throttleKeys = [`verify_otp_user:${user.id}`, canon ? `verify_otp_email:${canon}` : ""];
    const lock = checkThrottleKeys(throttleKeys);
    if (lock.locked) {
      res.setHeader("Retry-After", String(lock.retryAfter));
      return res.status(429).json({ success: false, otpLocked: true, rateLimitExceeded: true, retryAfter: lock.retryAfter, message: `تم قفل التحقق مؤقتاً. يرجى الانتظار ${lock.retryAfter} ثانية.` });
    }

    const rawOtp = req.body?.otpCode ?? req.body?.otp;
    if (rawOtp === undefined || rawOtp === null || String(rawOtp).trim() === "") {
      return res.status(400).json({ success: false, otpRequired: true, message: "يرجى إدخال رمز التحقق." });
    }
    const pending = pendingEmailVerifyOtps.get(user.id) || pendingEmailVerifyOtps.get(canon);
    if (!pending || pending.userId !== user.id) {
      return res.status(400).json({ success: false, otpMissing: true, message: "يرجى طلب رمز تحقق جديد أولاً." });
    }
    if (Date.now() > pending.expiresAt) {
      pendingEmailVerifyOtps.delete(user.id);
      pendingEmailVerifyOtps.delete(canon);
      persistSecurityState(true);
      return res.status(400).json({ success: false, otpExpired: true, message: "انتهت صلاحية رمز التحقق." });
    }

    const norm = normalizeOtpDigits(rawOtp);
    if (norm.length !== 6 || !timingSafeStringEqual(norm, pending.code)) {
      pending.attempts += 1;
      const fail = recordThrottleFailureKeys(throttleKeys, THROTTLE_MAX_FAILURES);
      if (fail.locked || pending.attempts >= THROTTLE_MAX_FAILURES) {
        pendingEmailVerifyOtps.delete(user.id);
        pendingEmailVerifyOtps.delete(canon);
        persistSecurityState(true);
        const retry = Math.max(fail.retryAfter || 60, 60);
        res.setHeader("Retry-After", String(retry));
        return res.status(429).json({ success: false, otpLocked: true, rateLimitExceeded: true, retryAfter: retry, message: "تم قفل الرمز بعد 5 محاولات خاطئة." });
      }
      persistSecurityState(true);
      return res.status(401).json({ success: false, invalidOtp: true, message: "رمز التحقق غير صحيح." });
    }

    pendingEmailVerifyOtps.delete(user.id);
    pendingEmailVerifyOtps.delete(canon);
    clearThrottleKeys(throttleKeys);
    const idx = users.findIndex(u => u && u.id === user.id);
    if (idx < 0) return res.status(404).json({ success: false, message: "الحساب غير موجود." });
    users[idx] = { ...users[idx], isEmailVerified: true, updatedAt: new Date().toISOString() };
    writeJsonFile(USERS_FILE, users);
    persistSecurityState(true);
    return res.json({ success: true, user: stripSensitiveUserFields(users[idx]), message: "تم توثيق البريد الإلكتروني بنجاح!" });
  };
  app.post(["/api/auth/email/confirm-verify-otp", "/api/auth/confirm-verify-email-otp"], handleConfirmVerifyEmailOtp);

  // =======================================================
  // SECTION 4: Change Email (Pending 15m Lock, 4-Way Reuse, Boomerang, Hops)
  // =======================================================
  const handleRequestEmailChange: express.RequestHandler = async (req, res) => {
    if (isHoneypotTriggered(req.body)) return res.status(403).json({ success: false, isBot: true, message: "تم حظر الطلب لاشتباه نشاط آلي." });
    const ua = String(req.headers["user-agent"] || "").trim();
    if (process.env.NODE_ENV === "production" && ua && AUTOMATION_UA_SUBSTRINGS.some(s => ua.toLowerCase().includes(s))) {
      return res.status(403).json({ success: false, isBot: true, message: "طلب آلي مرفوض." });
    }

    const users = readJsonFile<any[]>(USERS_FILE, []);
    const session = getAuthenticatedSession(req, users);
    if (!session.user) return res.status(401).json({ success: false, message: "يرجى تسجيل الدخول لتغيير البريد الإلكتروني." });
    const user = session.user;

    // Cross-identifier conflict guard (Section 4.19)
    const reqUid = String(req.body?.userId || "").trim();
    const reqUname = String(req.body?.username || "").trim().toLowerCase();
    if ((reqUid && reqUid !== user.id) || (reqUname && reqUname !== String(user.username || "").toLowerCase())) {
      return res.status(403).json({ success: false, message: "المعرّفات المرسلة غير متطابقة مع الحساب النشط." });
    }

    const su = validateAndConsumeStepUp(req, user, "CHANGE_EMAIL");
    if (!su.ok) return res.status(su.status || 403).json(su.body);

    const rawNewEmail = String(req.body?.newEmail || "").trim();
    const eCheck = validateEmailFormat(rawNewEmail);
    if (!eCheck.valid) return res.status(400).json({ success: false, message: eCheck.reason });
    const newEmail = rawNewEmail.toLowerCase();

    const currentEmail = String(user.email || "").trim().toLowerCase();
    const canonCurrent = canonicalizeEmail(currentEmail);
    const canonNew = canonicalizeEmail(newEmail);
    if (currentEmail && (newEmail === currentEmail || canonNew === canonCurrent)) {
      return res.status(400).json({ success: false, message: "البريد الإلكتروني الجديد مطابق لبريدك الحالي." });
    }

    // Ignore client-supplied isUnverified: false spoofing! Always trust server state
    const isUnverified = !user.isEmailVerified;
    if (isUnverified && user.password) {
      const ip = getTrustedClientIp(req);
      const pwdKeys = [`emailpwd:${user.id}:${ip}`, `emailpwd_user:${user.id}`];
      const lock = checkThrottleKeys(pwdKeys);
      if (lock.locked) {
        res.setHeader("Retry-After", String(lock.retryAfter));
        return res.status(429).json({ success: false, rateLimitExceeded: true, retryAfter: lock.retryAfter, message: "تم قفل المحاولات مؤقتاً." });
      }
      const submittedPwd = req.body?.currentPassword ?? req.body?.password;
      if (typeof submittedPwd !== "string" || !submittedPwd) {
        return res.status(401).json({ success: false, requiresPassword: true, message: "يرجى إدخال كلمة المرور الحالية لتغيير البريد غير الموثق." });
      }
      if (!verifyLiteralPasswordTimingSafe(submittedPwd, user.password)) {
        const fail = recordThrottleFailureKeys(pwdKeys);
        if (fail.locked) res.setHeader("Retry-After", String(fail.retryAfter));
        return res.status(fail.locked ? 429 : 401).json({
          success: false,
          requiresPassword: true,
          invalidPassword: true,
          rateLimitExceeded: fail.locked,
          retryAfter: fail.retryAfter || 0,
          message: "كلمة المرور الحالية غير صحيحة."
        });
      }
      clearThrottleKeys(pwdKeys);
    }

    // Check uniqueness + pending 15-min lock across ALL other users
    if (isUsernameOrEmailTaken(users, undefined, newEmail, user.id).emailTaken) {
      return res.status(409).json({ success: false, error: "EMAIL_EXISTS", message: "هذا البريد الإلكتروني مستخدم أو محجوز مؤقتاً بحساب آخر." });
    }

    // Route OTP strictly: unverified -> NEW email only; verified -> OLD email
    const recipientEmail = isUnverified ? newEmail : currentEmail;
    const rateKeys = [`chgemail:${user.id}`, `chgemail:${canonicalizeEmail(recipientEmail)}`, `global:${canonicalizeEmail(recipientEmail)}`];
    const skipCooldownForTest = shouldSkipOtpCooldownForTest(req);
    const rate = skipCooldownForTest
      ? { allowed: true, remainingSeconds: 0, cooldownSeconds: 60 }
      : checkAndSetOtpRateLimit(rateKeys, true);
    if (!rate.allowed) {
      res.setHeader("Retry-After", String(rate.remainingSeconds));
      return res.status(429).json({ success: false, rateLimitExceeded: true, reason: rate.reason, remainingSeconds: rate.remainingSeconds, message: `يرجى الانتظار ${rate.remainingSeconds} ثانية قبل إعادة الإرسال.` });
    }

    // Clear previous pending request for this user before storing new one
    pendingEmailChangeOtps.delete(user.id);
    const code = String(crypto.randomInt(100000, 1000000));
    pendingEmailChangeOtps.set(user.id, {
      code,
      userId: user.id,
      email: recipientEmail,
      canonicalEmail: canonicalizeEmail(recipientEmail),
      pendingNewEmail: newEmail,
      isOldEmail: !isUnverified,
      isUnverified,
      createdAt: Date.now(),
      expiresAt: Date.now() + OTP_TTL_MS,
      attempts: 0
    });
    persistSecurityState(true);

    const sent = await dispatchOtpEmail({
      req,
      to: recipientEmail,
      subject: "رمز تأكيد تغيير البريد الإلكتروني — سوشيال كارت",
      title: "تأكيد تغيير البريد الإلكتروني",
      displayName: user.displayName || user.username,
      bodyText: isUnverified
        ? `استخدم الرمز التالي لتأكيد بريدك الإلكتروني الجديد (${newEmail}):`
        : `تم طلب تغيير بريدك إلى (${newEmail}). يرجى إدخال الرمز التالي للموافقة:`,
      code,
      extraResponse: {
        cooldownSeconds: rate.cooldownSeconds,
        maskedTarget: maskEmailAddress(recipientEmail),
        isOldEmail: !isUnverified,
        isUnverified
      }
    });
    if (sent.status >= 500 && sent.body?.smtpError && sent.body?.deliveryStatus !== "key_missing" && !skipCooldownForTest) {
      rollbackOtpRateLimit(rateKeys, (rate as any).committedAt);
    }
    return res.status(sent.status).json(sent.body);
  };
  app.post(["/api/auth/change-email/request-otp", "/api/auth/send-email-change-otp"], handleRequestEmailChange);

  const handleConfirmEmailChange: express.RequestHandler = (req, res) => {
    if (isHoneypotTriggered(req.body)) return res.status(403).json({ success: false, isBot: true, message: "تم حظر الطلب لاشتباه نشاط آلي." });
    const ua = String(req.headers["user-agent"] || "").trim();
    if (process.env.NODE_ENV === "production" && ua && AUTOMATION_UA_SUBSTRINGS.some(s => ua.toLowerCase().includes(s))) {
      return res.status(403).json({ success: false, isBot: true, message: "طلب آلي مرفوض." });
    }
    const users = readJsonFile<any[]>(USERS_FILE, []);
    const session = getAuthenticatedSession(req, users);
    if (!session.user) return res.status(401).json({ success: false, message: "يرجى تسجيل الدخول أولاً." });
    const user = session.user;

    const ip = getTrustedClientIp(req);
    const throttleKeys = [`email_chg_otp:${user.id}:${ip}`, `email_chg_otp_user:${user.id}`];
    const lock = checkThrottleKeys(throttleKeys);
    if (lock.locked) {
      res.setHeader("Retry-After", String(lock.retryAfter));
      return res.status(429).json({ success: false, otpLocked: true, rateLimitExceeded: true, retryAfter: lock.retryAfter, message: "تم قفل التحقق مؤقتاً." });
    }

    const rawOtp = req.body?.otpCode ?? req.body?.otp;
    if (rawOtp === undefined || rawOtp === null || String(rawOtp).trim() === "") {
      return res.status(400).json({ success: false, otpRequired: true, message: "يرجى إدخال رمز التحقق." });
    }
    const pending = pendingEmailChangeOtps.get(user.id);
    if (!pending || !pending.pendingNewEmail) {
      return res.status(400).json({ success: false, otpMissing: true, message: "يرجى طلب رمز تغيير البريد أولاً." });
    }
    if (Date.now() > pending.expiresAt) {
      pendingEmailChangeOtps.delete(user.id);
      persistSecurityState(true);
      return res.status(400).json({ success: false, otpExpired: true, message: "انتهت صلاحية رمز التحقق." });
    }
    if (req.body?.newEmail && canonicalizeEmail(String(req.body.newEmail)) !== canonicalizeEmail(pending.pendingNewEmail)) {
      return res.status(400).json({ success: false, message: "البريد الإلكتروني الجديد لا يطابق الطلب المعلق." });
    }

    const norm = normalizeOtpDigits(rawOtp);
    if (norm.length !== 6 || !timingSafeStringEqual(norm, pending.code)) {
      pending.attempts += 1;
      const fail = recordThrottleFailureKeys(throttleKeys, THROTTLE_MAX_FAILURES);
      if (fail.locked || pending.attempts >= THROTTLE_MAX_FAILURES) {
        pendingEmailChangeOtps.delete(user.id);
        persistSecurityState(true);
        return res.status(429).json({ success: false, otpLocked: true, rateLimitExceeded: true, retryAfter: Math.max(fail.retryAfter || 60, 60), message: "تم قفل الرمز بعد 5 محاولات خاطئة." });
      }
      persistSecurityState(true);
      return res.status(401).json({ success: false, invalidOtp: true, message: "رمز التحقق غير صحيح." });
    }

    const newEmail = pending.pendingNewEmail;
    const canonNew = canonicalizeEmail(newEmail);
    const oldEmail = String(user.email || "").trim().toLowerCase();
    const canonOld = canonicalizeEmail(oldEmail);

    if (isUsernameOrEmailTaken(users, undefined, newEmail, user.id).emailTaken) {
      pendingEmailChangeOtps.delete(user.id);
      persistSecurityState(true);
      return res.status(409).json({ success: false, error: "EMAIL_EXISTS", message: "هذا البريد الإلكتروني مستخدم بحساب آخر." });
    }

    pendingEmailChangeOtps.delete(user.id);
    clearThrottleKeys(throttleKeys);

    // Release old email immediately for 4-way/boomerang/multi-hop reuse; record retired email for login rejection
    if (canonOld) setRetiredEmail(canonOld, user.id);
    deleteRetiredEmail(canonNew);

    const idx = users.findIndex(u => u && u.id === user.id);
    if (idx < 0) return res.status(404).json({ success: false, message: "الحساب غير موجود." });

    // Remove newEmail from any other user's previousEmails (Section 4.25)
    for (let i = 0; i < users.length; i++) {
      if (i !== idx && Array.isArray(users[i]?.previousEmails)) {
        users[i].previousEmails = users[i].previousEmails.filter((pe: string) => canonicalizeEmail(pe) !== canonNew);
      }
    }

    const prevList: string[] = Array.isArray(users[idx].previousEmails) ? users[idx].previousEmails : [];
    const nextPrev = Array.from(new Set([...prevList, oldEmail].filter(e => e && canonicalizeEmail(e) !== canonNew)));

    // If account was verified and OTP went to old email, new email starts unverified until user confirms it
    const newVerifiedState = Boolean(pending.isUnverified);
    users[idx] = {
      ...users[idx],
      email: newEmail,
      previousEmails: nextPrev,
      isEmailVerified: newVerifiedState,
      updatedAt: new Date().toISOString()
    };
    writeJsonFile(USERS_FILE, users);
    persistSecurityState(true);

    return res.json({
      success: true,
      retiredOldEmail: oldEmail,
      user: stripSensitiveUserFields(users[idx]),
      message: newVerifiedState
        ? "تم تغيير البريد الإلكتروني وتوثيقه بنجاح!"
        : "تم تغيير البريد الإلكتروني بنجاح! يرجى توثيق بريدك الجديد."
    });
  };
  app.post(["/api/auth/change-email/confirm", "/api/auth/verify-email-change"], handleConfirmEmailChange);

  // =======================================================
  // SECTION 5: Change Password & Reset Password with OTP
  // =======================================================
  const handleDirectPasswordChange: express.RequestHandler = (req, res) => {
    if (isHoneypotTriggered(req.body)) return res.status(403).json({ success: false, isBot: true, message: "تم حظر الطلب لاشتباه نشاط آلي." });
    const users = readJsonFile<any[]>(USERS_FILE, []);
    const session = getAuthenticatedSession(req, users);
    if (!session.user) {
      return res.status(401).json({ success: false, sessionRevoked: Boolean(session.revoked), accountDeleted: Boolean(session.accountDeleted), message: "يرجى تسجيل الدخول لتغيير كلمة المرور." });
    }
    const requestedUserId = String(req.body?.userId || "").trim();
    if (requestedUserId && requestedUserId !== session.user.id) {
      return res.status(403).json({ success: false, message: "غير مصرح بتغيير كلمة مرور حساب آخر." });
    }

    const idx = users.findIndex(u => u && u.id === session.user.id);
    if (idx < 0) return res.status(404).json({ success: false, message: "الحساب غير موجود." });
    const user = users[idx];

    const su = validateAndConsumeStepUp(req, user, "CHANGE_PASSWORD");
    if (!su.ok) return res.status(su.status || 403).json(su.body);

    const oldPassword = typeof req.body?.oldPassword === "string" ? req.body.oldPassword : "";
    const newPassword = typeof req.body?.newPassword === "string" ? req.body.newPassword : "";
    const confirmPassword = typeof req.body?.confirmPassword === "string" ? req.body.confirmPassword : newPassword;

    if (!user.password) {
      return res.status(400).json({ success: false, message: "هذا الحساب لا يملك كلمة مرور. يرجى تعيينها عبر رمز البريد (OTP)." });
    }

    // Separate throttle scope for oldPassword vs 2FA
    const pwdKeys = [`changepw_old_user:${user.id}`];
    const pwdLock = checkThrottleKeys(pwdKeys);
    if (pwdLock.locked) {
      res.setHeader("Retry-After", String(pwdLock.retryAfter));
      return res.status(429).json({ success: false, rateLimitExceeded: true, retryAfter: pwdLock.retryAfter, message: `تم إيقاف تغيير كلمة المرور مؤقتاً. يرجى الانتظار ${pwdLock.retryAfter} ثانية.` });
    }
    if (!verifyLiteralPasswordTimingSafe(oldPassword, user.password)) {
      const fail = recordThrottleFailureKeys(pwdKeys);
      if (fail.locked) res.setHeader("Retry-After", String(fail.retryAfter));
      return res.status(fail.locked ? 429 : 401).json({
        success: false,
        rateLimitExceeded: fail.locked,
        retryAfter: fail.retryAfter || 0,
        message: "كلمة المرور الحالية غير صحيحة! يرجى إدخال كلمة المرور السابقة لتأكيد هويتك."
      });
    }
    clearThrottleKeys(pwdKeys);

    if (newPassword !== confirmPassword) {
      return res.status(400).json({ success: false, message: "كلمة المرور وتأكيدها غير متطابقين." });
    }
    if (newPassword === oldPassword) {
      return res.status(400).json({ success: false, message: "كلمة المرور الجديدة لا يمكن أن تكون مطابقة لكلمة المرور الحالية." });
    }
    const pCheck = validatePasswordStrength(newPassword, { username: user.username, email: user.email });
    if (!pCheck.valid) return res.status(400).json({ success: false, message: pCheck.reason });

    if (checkPasswordHistory(user, newPassword).reused) {
      return res.status(400).json({ success: false, passwordReused: true, message: "لا يمكن إعادة استخدام أي من آخر 3 كلمات مرور." });
    }

    // 2FA check (separate throttle scope)
    if (user.twoFactorEnabled && user.twoFactorSecret) {
      const tfaKeys = [`2fa_changepw_user:${user.id}`];
      const tfaLock = checkThrottleKeys(tfaKeys);
      if (tfaLock.locked) {
        res.setHeader("Retry-After", String(tfaLock.retryAfter));
        return res.status(429).json({ success: false, rateLimitExceeded: true, retryAfter: tfaLock.retryAfter });
      }
      const code = String(req.body?.totpCode || req.body?.backupCode || "").trim();
      const totpRes = verifyTotpWithWindow(user.twoFactorSecret, code, user.lastUsedTotpStep);
      const bRes = !totpRes.valid ? tryConsumeBackupCode(user, code) : { valid: false, remainingHashes: [] };
      if (!totpRes.valid && !bRes.valid) {
        recordThrottleFailureKeys(tfaKeys);
        return res.status(401).json({ success: false, requires2FA: true, invalidOtp: true, message: "رمز التحقق الثنائي غير صحيح." });
      }
      clearThrottleKeys(tfaKeys);
      if (totpRes.valid) user.lastUsedTotpStep = totpRes.matchedStep;
      else user.twoFactorBackupCodes = bRes.remainingHashes;
    }

    // Device / IP change limit (3/24h trusted, 1/48h new)
    const devLim = checkPasswordDeviceLimit(user, req);
    if (!devLim.allowed) {
      res.setHeader("Retry-After", String(devLim.retryAfter));
      return res.status(429).json({
        success: false,
        rateLimitExceeded: true,
        newDevicePasswordLimitExceeded: devLim.isNewDeviceOrIp,
        retryAfter: devLim.retryAfter,
        message: devLim.isNewDeviceOrIp
          ? "لا يُسمح بأكثر من تغيير واحد لكلمة المرور خلال 48 ساعة من جهاز أو شبكة جديدة."
          : "تم الوصول للحد الأقصى لتغييرات كلمة المرور (3 مرات خلال 24 ساعة)."
      });
    }

    users[idx] = applyPasswordChangeRecord(user, hashPasswordScrypt(newPassword), "DIRECT", devLim.fpKey, devLim.isNewDeviceOrIp);
    writeJsonFile(USERS_FILE, users);

    // Rotate sessions: revoke all other devices, issue fresh cookie for current device
    revokeAllSessionsForUser(user.id);
    issueSession(req, res, user.id, users);

    return res.json({
      success: true,
      sessionsRotated: true,
      user: stripSensitiveUserFields(users[idx]),
      message: "تم حفظ كلمة المرور بنجاح!"
    });
  };
  app.post(["/api/auth/change-password", "/api/auth/change-password-direct"], handleDirectPasswordChange);

  // Send Reset Password OTP (email-only, anti-enumeration, works with revoked cookie!)
  app.post("/api/auth/send-reset-otp", async (req, res) => {
    if (isHoneypotTriggered(req.body)) return res.status(403).json({ success: false, isBot: true, message: "تم حظر الطلب لاشتباه نشاط آلي." });
    const rawEmailInput = String(req.body?.email || "").trim();
    if (!rawEmailInput || !rawEmailInput.includes("@")) {
      return res.status(400).json({ success: false, message: "يرجى إدخال البريد الإلكتروني الصحيح فقط." });
    }
    const eCheck = validateEmailFormat(rawEmailInput);
    if (!eCheck.valid) return res.status(400).json({ success: false, message: eCheck.reason });
    const rawEmail = rawEmailInput.toLowerCase();

    const canon = canonicalizeEmail(rawEmail);
    // Anti-enumeration: identical 200 response for missing / unverified / retired emails!
    const users = readJsonFile<any[]>(USERS_FILE, []);
    const user = !isEmailRetired(canon)
      ? users.find(u => u && !isUserIdRevoked(u.id) && u.email && canonicalizeEmail(u.email) === canon)
      : null;

    if (!user || !user.isEmailVerified) {
      return res.json({
        success: true,
        emailSent: true,
        message: "إذا كان البريد الإلكتروني مسجلاً وموثقاً لدينا، فسيصلك رمز إعادة التعيين."
      });
    }

    const resetRateKeys = [`reset:${user.id}`, `reset:${canon}`, `global:${canon}`];
    const rate = checkAndSetOtpRateLimit(resetRateKeys, true);
    if (!rate.allowed) {
      res.setHeader("Retry-After", String(rate.remainingSeconds));
      return res.status(429).json({
        success: false,
        rateLimitExceeded: true,
        reason: rate.reason,
        remainingSeconds: rate.remainingSeconds,
        message: `يرجى الانتظار ${rate.remainingSeconds} ثانية قبل طلب رمز جديد.`
      });
    }

    const code = String(crypto.randomInt(100000, 1000000));
    const rec: PendingOtpRecord = { code, userId: user.id, email: user.email, canonicalEmail: canon, createdAt: Date.now(), expiresAt: Date.now() + OTP_TTL_MS, attempts: 0 };
    pendingResetOtps.set(user.id, rec);
    pendingResetOtps.set(canon, rec);
    persistSecurityState(true);

    const sent = await dispatchOtpEmail({
      req,
      to: user.email,
      subject: "رمز إعادة تعيين كلمة المرور — سوشيال كارت",
      title: "إعادة تعيين كلمة المرور",
      displayName: user.displayName || user.username,
      bodyText: "استخدم الرمز التالي لإعادة تعيين كلمة المرور الخاصة بحسابك:",
      code,
      extraResponse: { emailSent: true, cooldownSeconds: rate.cooldownSeconds }
    });
    if (sent.status >= 500 && sent.body?.smtpError && sent.body?.deliveryStatus !== "key_missing") {
      rollbackOtpRateLimit(resetRateKeys, rate.committedAt);
    }
    return res.status(sent.status).json(sent.body);
  });

  // Reset Password with OTP (works with revoked cookie; verifies 2FA BEFORE burning OTP!)
  const handleResetPasswordWithOtp: express.RequestHandler = (req, res) => {
    if (isHoneypotTriggered(req.body)) return res.status(403).json({ success: false, isBot: true, message: "تم حظر الطلب لاشتباه نشاط آلي." });
    const rawEmail = String(req.body?.email || "").trim().toLowerCase();
    const canon = canonicalizeEmail(rawEmail);
    const ip = getTrustedClientIp(req);
    const rawOtp = req.body?.otpCode ?? req.body?.otp;
    const newPassword = typeof req.body?.newPassword === "string" ? req.body.newPassword : "";
    const confirmPassword = typeof req.body?.confirmPassword === "string" ? req.body.confirmPassword : newPassword;

    if (!rawEmail || !rawEmail.includes("@")) {
      return res.status(400).json({ success: false, message: "يرجى إدخال البريد الإلكتروني الصحيح." });
    }
    const throttleKeys = [`rst_otp:${canon}:${ip}`, `rst_otp_user:${canon}`];
    const lock = checkThrottleKeys(throttleKeys);
    if (lock.locked) {
      res.setHeader("Retry-After", String(lock.retryAfter));
      return res.status(429).json({ success: false, otpLocked: true, rateLimitExceeded: true, retryAfter: lock.retryAfter, message: "تم قفل التحقق مؤقتاً." });
    }

    const pending = pendingResetOtps.get(canon);
    if (!pending) return res.status(400).json({ success: false, otpMissing: true, message: "لم يتم طلب رمز إعادة تعيين لهذا البريد." });
    if (Date.now() > pending.expiresAt) {
      pendingResetOtps.delete(pending.userId);
      pendingResetOtps.delete(canon);
      persistSecurityState(true);
      return res.status(400).json({ success: false, otpExpired: true, message: "انتهت صلاحية رمز التحقق." });
    }

    const users = readJsonFile<any[]>(USERS_FILE, []);
    const userIdx = users.findIndex(u => u && u.id === pending.userId && !revokedDeletedUserIds.has(u.id));
    if (userIdx < 0) return res.status(404).json({ success: false, message: "الحساب غير موجود." });
    const user = users[userIdx];

    // Cross-identifier protection
    if (req.body?.userId && String(req.body.userId).trim() !== user.id) {
      return res.status(403).json({ success: false, message: "المعرّفات المرسلة غير متطابقة." });
    }
    if (req.body?.username && String(req.body.username).trim().toLowerCase() !== String(user.username || "").toLowerCase()) {
      return res.status(403).json({ success: false, message: "اسم المستخدم غير متطابق." });
    }

    const norm = normalizeOtpDigits(rawOtp);
    if (norm.length !== 6 || !timingSafeStringEqual(norm, pending.code)) {
      pending.attempts += 1;
      const fail = recordThrottleFailureKeys([...throttleKeys, `rst_otp_user:${user.id}`], THROTTLE_MAX_FAILURES);
      if (pending.attempts >= THROTTLE_MAX_FAILURES || fail.locked) {
        pendingResetOtps.delete(user.id);
        pendingResetOtps.delete(canon);
        persistSecurityState(true);
        return res.status(400).json({ success: false, otpExhausted: true, message: "تم استنفاد محاولات الرمز. يرجى طلب رمز جديد." });
      }
      persistSecurityState(true);
      return res.status(401).json({ success: false, invalidOtp: true, message: "رمز التحقق غير صحيح." });
    }

    if (newPassword !== confirmPassword) {
      return res.status(400).json({ success: false, message: "كلمة المرور وتأكيدها غير متطابقين." });
    }
    const pCheck = validatePasswordStrength(newPassword, { username: user.username, email: user.email });
    if (!pCheck.valid) return res.status(400).json({ success: false, message: pCheck.reason });
    if (checkPasswordHistory(user, newPassword).reused) {
      return res.status(400).json({ success: false, passwordReused: true, message: "لا يمكن إعادة استخدام أي من آخر 3 كلمات مرور." });
    }

    // Check 2FA BEFORE consuming OTP so wrong 2FA does NOT burn the user's OTP!
    if (user.twoFactorEnabled && user.twoFactorSecret) {
      const tfaKeys = [`2fa_reset:${user.id}:${ip}`, `2fa_reset_user:${user.id}`];
      const tfaLock = checkThrottleKeys(tfaKeys);
      if (tfaLock.locked) {
        res.setHeader("Retry-After", String(tfaLock.retryAfter));
        return res.status(429).json({ success: false, rateLimitExceeded: true, retryAfter: tfaLock.retryAfter });
      }
      const code = String(req.body?.totpCode || req.body?.backupCode || "").trim();
      const totpRes = verifyTotpWithWindow(user.twoFactorSecret, code, user.lastUsedTotpStep);
      const bRes = !totpRes.valid ? tryConsumeBackupCode(user, code) : { valid: false, remainingHashes: [] };
      if (!totpRes.valid && !bRes.valid) {
        recordThrottleFailureKeys(tfaKeys);
        return res.status(401).json({ success: false, requires2FA: true, invalidOtp: true, message: "رمز التحقق الثنائي غير صحيح." });
      }
      clearThrottleKeys(tfaKeys);
      if (totpRes.valid) user.lastUsedTotpStep = totpRes.matchedStep;
      else user.twoFactorBackupCodes = bRes.remainingHashes;
    }

    const devLim = checkPasswordDeviceLimit(user, req);
    if (!devLim.allowed) {
      res.setHeader("Retry-After", String(devLim.retryAfter));
      return res.status(429).json({
        success: false,
        rateLimitExceeded: true,
        newDevicePasswordLimitExceeded: devLim.isNewDeviceOrIp,
        retryAfter: devLim.retryAfter,
        message: "تم تجاوز الحد المسموح لتغيير كلمة المرور."
      });
    }

    // Consume OTP atomically only after ALL checks pass
    pendingResetOtps.delete(user.id);
    pendingResetOtps.delete(canon);
    clearThrottleKeys([...throttleKeys, `rst_otp_user:${user.id}`]);

    users[userIdx] = applyPasswordChangeRecord(user, hashPasswordScrypt(newPassword), "OTP", devLim.fpKey, devLim.isNewDeviceOrIp);
    writeJsonFile(USERS_FILE, users);
    revokeAllSessionsForUser(user.id);
    persistSecurityState(true);

    return res.json({ success: true, message: "تم إعادة تعيين كلمة المرور بنجاح! يمكنك تسجيل الدخول الآن." });
  };
  app.post(["/api/auth/reset-password-with-otp", "/auth/reset-password-with-otp"], handleResetPasswordWithOtp);

  app.post("/api/auth/confirm-reset-password", (_req, res) => {
    return res.status(401).json({ success: false, sessionRevoked: true, message: "تم إيقاف هذا المسار القديم." });
  });

  // =======================================================
  // SECTION 7: Delete Account (Preflight, OTP, 2FA, Step-Up, Zero-Zombie)
  // =======================================================
  function resolveStrictTargetUser(body: any, users: any[]): { user?: any; status?: number; error?: string; message?: string } {
    const rawUserId = typeof body?.userId === "string" ? body.userId.trim() : (typeof body?.id === "string" ? body.id.trim() : "");
    const rawUsername = typeof body?.username === "string" ? body.username.trim().toLowerCase().replace(/\s+/g, "") : "";
    const rawEmail = typeof body?.email === "string" ? body.email.trim().toLowerCase() : "";

    if (!rawUserId && !rawUsername && !rawEmail) {
      return { status: 400, error: "IDENTIFIER_REQUIRED", message: "يرجى تحديد الحساب المطلوب حذفه." };
    }
    if (rawUserId && revokedDeletedUserIds.has(rawUserId)) {
      return { status: 404, error: "USER_NOT_FOUND", message: "الحساب غير موجود أو تم حذفه مسبقاً." };
    }

    const matches: any[] = [];
    if (rawUserId) {
      const byId = users.find(u => u && u.id === rawUserId);
      if (!byId) return { status: 404, error: "USER_NOT_FOUND", message: "الحساب غير موجود." };
      matches.push(byId);
    }
    if (rawUsername) {
      const byUsername = users.find(u => u && u.username && String(u.username).trim().toLowerCase().replace(/\s+/g, "") === rawUsername);
      if (!byUsername) {
        return matches.length > 0
          ? { status: 403, error: "IDENTIFIER_MISMATCH", message: "المعرّفات المرسلة غير متطابقة مع نفس الحساب." }
          : { status: 404, error: "USER_NOT_FOUND", message: "الحساب غير موجود." };
      }
      matches.push(byUsername);
    }
    if (rawEmail) {
      const canon = canonicalizeEmail(rawEmail);
      const byEmail = users.find(u => u && u.email && (String(u.email).trim().toLowerCase() === rawEmail || canonicalizeEmail(u.email) === canon));
      if (!byEmail) {
        return matches.length > 0
          ? { status: 403, error: "IDENTIFIER_MISMATCH", message: "المعرّفات المرسلة غير متطابقة مع نفس الحساب." }
          : { status: 404, error: "USER_NOT_FOUND", message: "الحساب غير موجود." };
      }
      matches.push(byEmail);
    }

    const first = matches[0];
    if (matches.some(m => m.id !== first.id)) {
      return { status: 403, error: "IDENTIFIER_MISMATCH", message: "تم رفض الطلب بسبب تعارض المعرّفات بين أكثر من حساب." };
    }
    if (first.id && revokedDeletedUserIds.has(first.id)) {
      return { status: 404, error: "USER_NOT_FOUND", message: "الحساب غير موجود أو تم حذفه مسبقاً." };
    }
    return { user: first };
  }

  function getDeleteOtpKeys(user: any): string[] {
    const keys = new Set<string>();
    if (user?.id) keys.add(`del_uid:${user.id}`);
    if (user?.username) keys.add(`del_uname:${String(user.username).trim().toLowerCase().replace(/\s+/g, "")}`);
    if (user?.email) {
      const ce = String(user.email).trim().toLowerCase();
      keys.add(`del_email:${ce}`);
      keys.add(`del_cemail:${canonicalizeEmail(ce)}`);
    }
    return Array.from(keys);
  }

  function clearPendingDeleteOtp(user: any) {
    for (const k of getDeleteOtpKeys(user)) pendingDeleteOtps.delete(k);
  }

  app.post("/api/auth/delete-account/preflight", (req, res) => {
    if (isHoneypotTriggered(req.body)) return res.status(403).json({ success: false, isBot: true, message: "تم حظر الطلب لاشتباه نشاط آلي." });
    const users = readJsonFile<any[]>(USERS_FILE, []);
    const resolved = resolveStrictTargetUser(req.body, users);
    if (!resolved.user) return res.status(resolved.status || 400).json({ success: false, error: resolved.error, message: resolved.message });

    const user = resolved.user;
    const hasPassword = Boolean(user.password);
    const hasEmail = Boolean(user.email && String(user.email).trim().includes("@"));
    const hasVerifiedEmail = hasEmail && Boolean(user.isEmailVerified);
    return res.json({
      success: true,
      canDelete: true,
      reasons: [],
      hasPassword,
      hasEmail,
      hasVerifiedEmail,
      requiresEmailOtp: hasVerifiedEmail,
      twoFactorEnabled: Boolean(user.twoFactorEnabled),
      maskedEmail: hasEmail ? maskEmailAddress(user.email) : ""
    });
  });

  app.post("/api/auth/delete-account/request-otp", async (req, res) => {
    if (isHoneypotTriggered(req.body)) return res.status(403).json({ success: false, isBot: true, message: "تم حظر الطلب لاشتباه نشاط آلي." });
    const users = readJsonFile<any[]>(USERS_FILE, []);
    const resolved = resolveStrictTargetUser(req.body, users);
    if (!resolved.user) return res.status(resolved.status || 400).json({ success: false, error: resolved.error, message: resolved.message });

    const user = resolved.user;
    const su = validateAndConsumeStepUp(req, user, "DELETE_ACCOUNT");
    if (!su.ok) return res.status(su.status || 403).json(su.body);

    const pwdKeys = [`delotp_pwd_user:${user.id}`];
    const pwdLock = checkThrottleKeys(pwdKeys);
    if (pwdLock.locked) {
      res.setHeader("Retry-After", String(pwdLock.retryAfter));
      return res.status(429).json({ success: false, rateLimitExceeded: true, retryAfter: pwdLock.retryAfter, message: `تم إيقاف طلب الرمز مؤقتاً. يرجى الانتظار ${pwdLock.retryAfter} ثانية.` });
    }
    if (user.password && !verifyLiteralPasswordTimingSafe(req.body?.password, user.password)) {
      const fail = recordThrottleFailureKeys(pwdKeys);
      if (fail.locked) res.setHeader("Retry-After", String(fail.retryAfter));
      return res.status(fail.locked ? 429 : 401).json({
        success: false,
        rateLimitExceeded: fail.locked,
        invalidPassword: true,
        retryAfter: fail.retryAfter || 0,
        remainingAttempts: Math.max(0, THROTTLE_MAX_FAILURES - fail.failures),
        message: "كلمة المرور الحالية غير صحيحة."
      });
    }
    clearThrottleKeys(pwdKeys);

    const rawTargetEmail = String(user.email || "").trim();
    const targetEmail = rawTargetEmail.toLowerCase();
    if (!rawTargetEmail || !validateEmailFormat(rawTargetEmail).valid) {
      return res.status(400).json({ success: false, emailMissing: true, message: "لا يوجد بريد إلكتروني صالح مرتبط بهذا الحساب." });
    }

    const canon = canonicalizeEmail(targetEmail);
    const delRateKeys = [`del:${user.id}`, `del:${canon}`, `global:${canon}`];
    const rate = checkAndSetOtpRateLimit(delRateKeys, true);
    if (!rate.allowed) {
      res.setHeader("Retry-After", String(rate.remainingSeconds));
      return res.status(429).json({
        success: false,
        rateLimitExceeded: true,
        reason: rate.reason,
        remainingSeconds: rate.remainingSeconds,
        retryAfter: rate.remainingSeconds,
        message: `يرجى الانتظار ${rate.remainingSeconds} ثانية قبل إعادة إرسال رمز جديد.`
      });
    }

    const code = String(crypto.randomInt(100000, 1000000));
    const entry: PendingOtpRecord = { code, userId: user.id, email: targetEmail, canonicalEmail: canon, createdAt: Date.now(), expiresAt: Date.now() + OTP_TTL_MS, attempts: 0 };
    for (const k of getDeleteOtpKeys(user)) pendingDeleteOtps.set(k, entry);
    persistSecurityState(true);

    const sent = await dispatchOtpEmail({
      req,
      to: targetEmail,
      subject: "رمز تأكيد حذف حسابك — سوشيال كارت",
      title: "تأكيد حذف حسابك نهائياً",
      displayName: user.displayName || user.username,
      bodyText: "تلقينا طلباً لحذف حسابك نهائياً. أدخل الرمز التالي لتأكيد الحذف:",
      code,
      extraResponse: { cooldownSeconds: rate.cooldownSeconds }
    });
    if (sent.status >= 500 && sent.body?.smtpError && sent.body?.deliveryStatus !== "key_missing") {
      rollbackOtpRateLimit(delRateKeys, rate.committedAt);
    }
    return res.status(sent.status).json(sent.body);
  });

  const handleDeleteAccount: express.RequestHandler = (req, res) => {
    if (isHoneypotTriggered(req.body)) return res.status(403).json({ success: false, isBot: true, message: "تم حظر الطلب لاشتباه نشاط آلي." });
    const users = readJsonFile<any[]>(USERS_FILE, []);
    const resolved = resolveStrictTargetUser(req.body, users);
    if (!resolved.user) return res.status(resolved.status || 400).json({ success: false, error: resolved.error, message: resolved.message });

    const user = resolved.user;
    const lockKey = String(user.id);
    if (activeAccountDeletionLocks.has(lockKey)) {
      return res.status(409).json({ success: false, inProgress: true, message: "عملية حذف هذا الحساب قيد التنفيذ بالفعل." });
    }

    activeAccountDeletionLocks.add(lockKey);
    try {
      const su = validateAndConsumeStepUp(req, user, "DELETE_ACCOUNT");
      if (!su.ok) return res.status(su.status || 403).json(su.body);

      // 1. Literal password check (no trim!)
      const pwdKeys = [`delacc_pwd_user:${user.id}`];
      if (user.password) {
        const pwdLock = checkThrottleKeys(pwdKeys);
        if (pwdLock.locked) {
          res.setHeader("Retry-After", String(pwdLock.retryAfter));
          return res.status(429).json({ success: false, rateLimitExceeded: true, retryAfter: pwdLock.retryAfter, message: "تم قفل المحاولات مؤقتاً." });
        }
        if (!verifyLiteralPasswordTimingSafe(req.body?.password, user.password)) {
          const fail = recordThrottleFailureKeys(pwdKeys);
          if (fail.locked) res.setHeader("Retry-After", String(fail.retryAfter));
          return res.status(fail.locked ? 429 : 401).json({
            success: false,
            rateLimitExceeded: fail.locked,
            invalidPassword: true,
            retryAfter: fail.retryAfter || 0,
            message: "كلمة المرور غير صحيحة."
          });
        }
        clearThrottleKeys(pwdKeys);
      }

      // 2. 2FA / TOTP or backup code when enabled
      if (user.twoFactorEnabled && user.twoFactorSecret) {
        const tfaKeys = [`2fa_delacc_user:${user.id}`];
        const tfaLock = checkThrottleKeys(tfaKeys);
        if (tfaLock.locked) {
          res.setHeader("Retry-After", String(tfaLock.retryAfter));
          return res.status(429).json({ success: false, rateLimitExceeded: true, retryAfter: tfaLock.retryAfter });
        }
        const code = String(req.body?.totpCode || req.body?.backupCode || "").trim();
        const totpRes = verifyTotpWithWindow(user.twoFactorSecret, code, user.lastUsedTotpStep);
        const bRes = !totpRes.valid ? tryConsumeBackupCode(user, code) : { valid: false, remainingHashes: [] };
        if (!totpRes.valid && !bRes.valid) {
          recordThrottleFailureKeys(tfaKeys);
          return res.status(401).json({ success: false, requires2FA: true, invalidOtp: true, message: "رمز التحقق الثنائي مطلوب وصحيح لإتمام حذف الحساب." });
        }
        clearThrottleKeys(tfaKeys);
        // Persist consumed TOTP step or backup code immediately so a subsequent Email OTP failure cannot allow replay
        const uIdx = users.findIndex(u => u && u.id === user.id);
        if (uIdx >= 0) {
          if (totpRes.valid && totpRes.matchedStep !== undefined) {
            users[uIdx] = { ...users[uIdx], lastUsedTotpStep: totpRes.matchedStep, updatedAt: new Date().toISOString() };
            writeJsonFile(USERS_FILE, users);
          } else if (bRes.valid) {
            users[uIdx] = { ...users[uIdx], twoFactorBackupCodes: bRes.remainingHashes, updatedAt: new Date().toISOString() };
            writeJsonFile(USERS_FILE, users);
          }
        }
      }

      // 3. Email OTP check (required if email verified OR deletion OTP is pending)
      let pendingOtp: PendingOtpRecord | undefined;
      for (const k of getDeleteOtpKeys(user)) {
        const entry = pendingDeleteOtps.get(k);
        if (entry && entry.userId === user.id) {
          pendingOtp = entry;
          break;
        }
      }
      const hasEmail = Boolean(user.email && String(user.email).trim().includes("@"));
      const requiresEmailOtp = hasEmail && (Boolean(user.isEmailVerified) || Boolean(pendingOtp));

      if (requiresEmailOtp) {
        const otpKeys = [`del_otp_user:${user.id}`, canonicalizeEmail(user.email || "") ? `del_otp_email:${canonicalizeEmail(user.email || "")}` : ""];
        const otpLock = checkThrottleKeys(otpKeys);
        if (otpLock.locked) {
          res.setHeader("Retry-After", String(otpLock.retryAfter));
          return res.status(429).json({ success: false, otpLocked: true, rateLimitExceeded: true, retryAfter: otpLock.retryAfter, message: "تم قفل التحقق بالرمز مؤقتاً." });
        }
        const rawOtp = req.body?.otpCode ?? req.body?.otp;
        if (rawOtp === undefined || rawOtp === null || String(rawOtp).trim() === "") {
          return res.status(400).json({ success: false, otpRequired: true, message: "يرجى إدخال رمز التحقق المرسل إلى بريدك الإلكتروني." });
        }
        if (!pendingOtp) {
          return res.status(400).json({ success: false, otpMissing: true, message: "لم يتم طلب رمز تحقق بعد. يرجى طلب رمز التحقق أولاً." });
        }
        if (Date.now() > pendingOtp.expiresAt) {
          clearPendingDeleteOtp(user);
          persistSecurityState(true);
          return res.status(400).json({ success: false, otpExpired: true, message: "انتهت صلاحية رمز التحقق." });
        }
        const norm = normalizeOtpDigits(rawOtp);
        if (norm.length !== 6 || !timingSafeStringEqual(norm, pendingOtp.code)) {
          pendingOtp.attempts += 1;
          const fail = recordThrottleFailureKeys(otpKeys, THROTTLE_MAX_FAILURES);
          if (fail.locked || pendingOtp.attempts >= THROTTLE_MAX_FAILURES) {
            clearPendingDeleteOtp(user);
            persistSecurityState(true);
            const retry = Math.max(fail.retryAfter || 60, 60);
            res.setHeader("Retry-After", String(retry));
            return res.status(429).json({ success: false, otpLocked: true, rateLimitExceeded: true, retryAfter: retry, message: "تم قفل رمز التحقق بعد 5 محاولات خاطئة." });
          }
          persistSecurityState(true);
          return res.status(401).json({ success: false, invalidOtp: true, message: "رمز التحقق غير صحيح." });
        }
        clearThrottleKeys(otpKeys);
      }

      // 4. Check if deleting active session user vs secondary keyring user
      const activeSess = getAuthenticatedSession(req, users);
      const deletingActive = !activeSess.user || activeSess.user.id === user.id;

      // Step 1: Revoke ALL sessions & persist tombstone BEFORE deletion
      const uname = String(user.username || "").trim().toLowerCase().replace(/\s+/g, "");
      const cleanEmail = String(user.email || "").trim().toLowerCase();
      const canonEmail = cleanEmail ? canonicalizeEmail(cleanEmail) : "";
      const targetUserId = user.id;
      const targetDisplayName = String(user.displayName || user.username || "مستخدم").trim();

      persistRevokedUserId(targetUserId);
      revokeAllSessionsForUser(targetUserId);
      clearPendingDeleteOtp(user);

      // Clear ALL pending OTP records keyed by userId OR email/canonicalEmail
      pendingEmailVerifyOtps.delete(targetUserId);
      if (canonEmail) pendingEmailVerifyOtps.delete(canonEmail);
      if (cleanEmail) pendingEmailVerifyOtps.delete(cleanEmail);
      for (const [k, v] of Array.from(pendingEmailVerifyOtps.entries())) {
        if (v && (v.userId === targetUserId || (canonEmail && v.canonicalEmail === canonEmail) || (cleanEmail && String(v.email || "").toLowerCase() === cleanEmail))) {
          pendingEmailVerifyOtps.delete(k);
        }
      }

      pendingEmailChangeOtps.delete(targetUserId);
      for (const [k, v] of Array.from(pendingEmailChangeOtps.entries())) {
        if (v && v.userId === targetUserId) {
          pendingEmailChangeOtps.delete(k);
        }
      }

      pendingResetOtps.delete(targetUserId);
      if (canonEmail) pendingResetOtps.delete(canonEmail);
      if (cleanEmail) pendingResetOtps.delete(cleanEmail);
      for (const [k, v] of Array.from(pendingResetOtps.entries())) {
        if (v && (v.userId === targetUserId || (canonEmail && v.canonicalEmail === canonEmail) || (cleanEmail && String(v.email || "").toLowerCase() === cleanEmail))) {
          pendingResetOtps.delete(k);
        }
      }

      // Step 2: Zero-Zombie permanent removal (strictly target user.id + cascade clean)
      const remainingUsers = users.filter(u => {
        if (!u) return false;
        if (u.id === targetUserId) return false;
        if (uname && u.username && String(u.username).trim().toLowerCase().replace(/\s+/g, "") === uname) return false;
        if (cleanEmail && u.email && canonicalizeEmail(u.email) === canonEmail) return false;
        return true;
      });
      writeJsonFile(USERS_FILE, remainingUsers);

      const carts = readJsonFile<Record<string, any>>(CARTS_FILE, {});
      // Only map UUID-style IDs via safeId to avoid lossy collisions (e.g. usr_A-B vs usr_a.b vs usr_aİb)
      const isStandardUuidId = /^usr_[0-9a-f-]+$/i.test(targetUserId);
      const legacySafeId = isStandardUuidId ? targetUserId.toLowerCase().replace(/[^a-z0-9_]/g, "_") : "";
      let cartsChanged = false;
      for (const k of Object.keys(carts)) {
        const kl = k.toLowerCase();
        if (
          k === targetUserId ||
          (isStandardUuidId && kl === targetUserId.toLowerCase()) ||
          (legacySafeId && kl === legacySafeId) ||
          (uname && kl === uname) ||
          (cleanEmail && kl === cleanEmail)
        ) {
          delete carts[k];
          cartsChanged = true;
        }
      }
      if (cartsChanged) writeJsonFile(CARTS_FILE, carts);

      // Clear ALL retired email pointers belonging to this deleted user.id (including previously changed emails)
      const retiredEmailsForUser: string[] = [];
      if (canonEmail) deleteRetiredEmail(canonEmail);
      for (const [retiredEmailKey, ownerId] of Array.from(retiredEmailsStore.entries())) {
        if (ownerId === targetUserId) {
          retiredEmailsForUser.push(retiredEmailKey.toLowerCase());
          deleteRetiredEmail(retiredEmailKey);
        }
      }

      const allTargetEmails = Array.from(
        new Set([canonEmail, cleanEmail, ...retiredEmailsForUser].filter(Boolean).map(e => e.toLowerCase()))
      );

      // Clear ALL pending registrations and step-up tokens tied to this user or emails
      for (const em of allTargetEmails) {
        pendingRegistrations.delete(em);
      }
      for (const [regKey, regVal] of Array.from(pendingRegistrations.entries())) {
        const rk = regKey.toLowerCase();
        if (
          (regVal && regVal.userId === targetUserId) ||
          allTargetEmails.includes(rk) ||
          (regVal && regVal.canonicalEmail && allTargetEmails.includes(String(regVal.canonicalEmail).toLowerCase()))
        ) {
          pendingRegistrations.delete(regKey);
        }
      }
      for (const [tokKey, tokVal] of Array.from(stepUpTokenStore.entries())) {
        if (tokVal && tokVal.userId === targetUserId) {
          stepUpTokenStore.delete(tokKey);
        }
      }

      // Clear ALL otpRateStore entries for this user.id / canonEmail / cleanEmail / retiredEmails
      for (const rateKey of Array.from(otpRateStore.keys())) {
        const rl = rateKey.toLowerCase();
        const parts = rl.split(":");
        const tail = parts.slice(1).join(":");
        const matchesUser = rl === targetUserId.toLowerCase() || rl.endsWith(`:${targetUserId.toLowerCase()}`);
        const matchesEmail = allTargetEmails.some(em => tail === em || rl.endsWith(`:${em}`));
        if (matchesUser || matchesEmail) {
          otpRateStore.delete(rateKey);
        }
      }

      // Clear ALL authThrottleStore entries for this user.id / emails / retiredEmails / username (suffix AND infix IP-pair keys)
      const uidLower = targetUserId.toLowerCase();
      for (const tKey of Array.from(authThrottleStore.keys())) {
        const tl = tKey.toLowerCase();
        const matchesUser = tl.endsWith(`:${uidLower}`) || tl.includes(`:${uidLower}:`);
        const matchesEmail = allTargetEmails.some(em => tl.endsWith(`:${em}`) || tl.includes(`:${em}:`));
        const matchesUsername = Boolean(
          uname && (
            tl === `login_acct:${uname}` ||
            tl.startsWith(`login_pair:${uname}:`) ||
            tl === `login_user:${uname}` ||
            tl === `user:${uname}` ||
            tl.endsWith(`_user:${uname}`)
          )
        );
        if (matchesUser || matchesEmail || matchesUsername) {
          authThrottleStore.delete(tKey);
        }
      }

      persistSecurityState(true);

      // Cascade delete owned resources & anonymize/freeze cross-party orders and conversations
      if (typeof onAccountDeleted === "function") {
        onAccountDeleted({
          id: targetUserId,
          username: uname,
          displayName: targetDisplayName,
          email: cleanEmail,
          canonEmail,
          retiredEmails: retiredEmailsForUser
        });
      }

      writeKeyringTokens(req, res, readKeyringTokens(req), remainingUsers);
      if (deletingActive) clearSessionCookie(req, res);

      return res.json({
        success: true,
        deletedUserId: targetUserId,
        allSessionsRevoked: true,
        forceLogout: deletingActive,
        deletedNonActiveKeyringAccount: !deletingActive,
        message: "تم تسجيل الخروج من جميع الأجهزة وحذف حسابك نهائياً وبنجاح."
      });
    } finally {
      activeAccountDeletionLocks.delete(lockKey);
    }
  };
  app.post("/api/auth/delete-account", handleDeleteAccount);
  app.delete("/api/auth/delete-account", handleDeleteAccount);

  // =======================================================
  // SECTION 8: Step-Up Verification, PIN/Pattern & WebAuthn
  // =======================================================
  app.post("/api/auth/webauthn-challenge", (req, res) => {
    const users = readJsonFile<any[]>(USERS_FILE, []);
    const session = getAuthenticatedSession(req, users);
    if (!session.user) return res.status(401).json({ success: false, message: "يرجى تسجيل الدخول أولاً." });
    const rl = checkSlidingWindow(webauthnChallengeRates, session.user.id, 60 * 1000, 10);
    if (!rl.allowed) {
      res.setHeader("Retry-After", String(rl.retryAfter));
      return res.status(429).json({ success: false, rateLimitExceeded: true, retryAfter: rl.retryAfter, message: "تم تجاوز حد طلبات التحقق الحيوي مؤقتاً." });
    }
    const idx = users.findIndex(u => u && u.id === session.user.id);
    if (idx < 0) return res.status(404).json({ success: false, message: "الحساب غير موجود." });
    const existingExp = Number(users[idx].webauthnChallengeExpiresAt || 0);
    const existingChallenge = users[idx].webauthnChallenge;
    if (existingChallenge && existingExp - Date.now() > WEBAUTHN_CHALLENGE_TTL_MS - 5000) {
      return res.json({ success: true, challenge: existingChallenge, expiresInSeconds: Math.max(1, Math.ceil((existingExp - Date.now()) / 1000)), reused: true });
    }
    const challenge = crypto.randomBytes(32).toString("base64url");
    users[idx] = { ...users[idx], webauthnChallenge: challenge, webauthnChallengeExpiresAt: Date.now() + WEBAUTHN_CHALLENGE_TTL_MS };
    writeJsonFile(USERS_FILE, users);
    return res.json({ success: true, challenge, expiresInSeconds: 120 });
  });

  app.post("/api/auth/webauthn-register", (req, res) => {
    const users = readJsonFile<any[]>(USERS_FILE, []);
    const session = getAuthenticatedSession(req, users);
    if (!session.user) return res.status(401).json({ success: false, message: "يرجى تسجيل الدخول أولاً." });
    const idx = users.findIndex(u => u && u.id === session.user.id);
    if (idx < 0) return res.status(404).json({ success: false, message: "الحساب غير موجود." });
    const user = users[idx];

    const pwdKeys = [`webauthnpwd_user:${user.id}`];
    const lock = checkThrottleKeys(pwdKeys);
    if (lock.locked) {
      res.setHeader("Retry-After", String(lock.retryAfter));
      return res.status(429).json({ success: false, rateLimitExceeded: true, retryAfter: lock.retryAfter });
    }
    const hasStepUp = Boolean(req.headers["x-step-up-token"] || req.body?.stepUpToken);
    if (hasStepUp && isUserSecurityLocked(user)) {
      const su = validateAndConsumeStepUp(req, user, "UPDATE_SECURITY_LOCK");
      if (!su.ok) return res.status(su.status || 403).json(su.body);
    } else if (user.password) {
      const pwd = req.body?.currentPassword ?? req.body?.password;
      if (typeof pwd !== "string" || !pwd) return res.status(403).json({ success: false, requiresPassword: true, message: "يرجى إدخال كلمة المرور الحالية." });
      if (!verifyLiteralPasswordTimingSafe(pwd, user.password)) {
        const fail = recordThrottleFailureKeys(pwdKeys);
        if (fail.locked) res.setHeader("Retry-After", String(fail.retryAfter));
        return res.status(fail.locked ? 429 : 401).json({
          success: false,
          invalidPassword: true,
          rateLimitExceeded: fail.locked,
          retryAfter: fail.retryAfter || 0,
          message: "كلمة المرور غير صحيحة."
        });
      }
      clearThrottleKeys(pwdKeys);
    }

    const expectedChallenge = user.webauthnChallenge;
    const challengeExp = Number(user.webauthnChallengeExpiresAt || 0);
    // Clear challenge atomically BEFORE verifying signature
    user.webauthnChallenge = undefined;
    user.webauthnChallengeExpiresAt = undefined;
    users[idx] = user;
    writeJsonFile(USERS_FILE, users);

    if (!expectedChallenge || Date.now() > challengeExp) {
      return res.status(400).json({ success: false, message: "انتهت صلاحية التحدي أو لم يُطلب بعد." });
    }
    const credentialId = String(req.body?.credentialId || "").trim();
    const publicKeySpki = String(req.body?.publicKeySpki || req.body?.publicKey || "").trim();
    const signature = String(req.body?.signature || "").trim();
    if (!credentialId || !publicKeySpki || !signature) {
      return res.status(400).json({ success: false, message: "بيانات البصمة والتوقيع مطلوبة." });
    }
    const verified = verifyEcdsaSignature(publicKeySpki, Buffer.from(expectedChallenge, "utf8"), signature);
    if (!verified) {
      return res.status(401).json({ success: false, invalidSignature: true, message: "التوقيع التشفيري غير صالح." });
    }
    users[idx] = { ...user, webauthnCredentialId: credentialId, webauthnPublicKey: publicKeySpki, biometricsEnabled: true, updatedAt: new Date().toISOString() };
    writeJsonFile(USERS_FILE, users);
    return res.json({ success: true, biometricsEnabled: true, user: stripSensitiveUserFields(users[idx]) });
  });

  app.post("/api/auth/verify-step-up", (req, res) => {
    const users = readJsonFile<any[]>(USERS_FILE, []);
    const session = getAuthenticatedSession(req, users);
    if (!session.user) return res.status(401).json({ success: false, message: "يرجى تسجيل الدخول أولاً." });
    const reqUid = String(req.body?.userId || "").trim();
    if (reqUid && reqUid !== session.user.id) return res.status(403).json({ success: false, message: "غير مصرح." });

    const rawAction = String(req.body?.action || "").trim();
    const action = /^[a-zA-Z0-9_]+$/.test(rawAction) ? rawAction.toUpperCase() : "";
    if (!SUPPORTED_STEP_UP_ACTIONS.has(action)) {
      return res.status(400).json({ success: false, message: "إجراء التحقق الإضافي غير مدعوم." });
    }

    const user = session.user;
    const throttleKeys = [`stepup_user:${user.id}`]; // Global per-user throttle regardless of rotating IPs
    const lock = checkThrottleKeys(throttleKeys);
    if (lock.locked) {
      res.setHeader("Retry-After", String(lock.retryAfter));
      return res.status(429).json({ success: false, rateLimitExceeded: true, retryAfter: lock.retryAfter, message: "تم قفل التحقق الإضافي مؤقتاً." });
    }

    let ok = false;
    if (req.body?.pinCode !== undefined) {
      const pin = String(req.body.pinCode || "");
      ok = Boolean(/^\d{4,8}$/.test(pin) && user.pinHash && verifyLiteralPasswordTimingSafe(pin, user.pinHash));
    } else if (req.body?.patternPath !== undefined) {
      const pv = validatePatternFormat(req.body.patternPath);
      ok = Boolean(pv.valid && user.patternHash && verifyLiteralPasswordTimingSafe(pv.normalized, user.patternHash));
    } else if (req.body?.signature && req.body?.challenge) {
      const idx = users.findIndex(u => u && u.id === user.id);
      const expectedChallenge = typeof user.webauthnChallenge === "string" ? user.webauthnChallenge : "";
      const challengeExp = Number(user.webauthnChallengeExpiresAt || 0);
      // Consume challenge atomically BEFORE verifying signature to prevent replay
      if (idx >= 0) {
        users[idx] = { ...users[idx], webauthnChallenge: undefined, webauthnChallengeExpiresAt: undefined };
        writeJsonFile(USERS_FILE, users);
      }
      const submittedChallenge = String(req.body.challenge || "");
      const challengeFresh = Boolean(expectedChallenge && Date.now() <= challengeExp);
      const expectedBuf = Buffer.from(expectedChallenge, "utf8");
      const submittedBuf = Buffer.from(submittedChallenge, "utf8");
      const challengeMatches = Boolean(
        challengeFresh &&
        expectedBuf.length === submittedBuf.length &&
        crypto.timingSafeEqual(expectedBuf, submittedBuf)
      );
      ok = Boolean(
        challengeMatches &&
        user.webauthnPublicKey &&
        verifyEcdsaSignature(user.webauthnPublicKey, Buffer.from(expectedChallenge, "utf8"), String(req.body.signature))
      );
    } else {
      return res.status(400).json({ success: false, message: "يرجى تقديم رمز PIN أو النمط أو توقيع البصمة." });
    }

    if (!ok) {
      const fail = recordThrottleFailureKeys(throttleKeys);
      if (fail.locked) res.setHeader("Retry-After", String(fail.retryAfter));
      return res.status(fail.locked ? 429 : 401).json({ success: false, rateLimitExceeded: fail.locked, retryAfter: fail.retryAfter || 0, message: "بيانات التحقق الإضافي غير صحيحة." });
    }

    clearThrottleKeys(throttleKeys);
    const stepUpToken = `sc_su_${crypto.randomBytes(24).toString("base64url")}`;
    stepUpTokenStore.set(stepUpToken, {
      token: stepUpToken,
      userId: user.id,
      action,
      expiresAt: Date.now() + STEP_UP_TTL_MS,
      consumed: false
    });
    return res.json({ success: true, stepUpToken, action, expiresInSeconds: 300 });
  });

  app.post("/api/auth/consume-step-up", (req, res) => {
    const users = readJsonFile<any[]>(USERS_FILE, []);
    const session = getAuthenticatedSession(req, users);
    if (!session.user) return res.status(401).json({ success: false, message: "يرجى تسجيل الدخول أولاً." });
    const token = String(req.body?.stepUpToken || req.headers["x-step-up-token"] || "").trim();
    const rawExpectedAction = String(req.body?.action || "").trim();
    if (rawExpectedAction && !/^[a-zA-Z0-9_]+$/.test(rawExpectedAction)) {
      return res.status(403).json({ success: false, actionMismatch: true, message: "الرمز مخصص لإجراء مختلف." });
    }
    const expectedAction = rawExpectedAction ? rawExpectedAction.toUpperCase() : "";
    const rec = token ? stepUpTokenStore.get(token) : undefined;
    if (!rec) return res.status(401).json({ success: false, tokenInvalid: true, message: "رمز غير صالح." });
    if (rec.userId !== session.user.id) return res.status(403).json({ success: false, message: "غير مصرح." });
    if (rec.consumed) return res.status(401).json({ success: false, tokenAlreadyConsumed: true, message: "تم استخدام الرمز مسبقاً." });
    if (Date.now() > rec.expiresAt) {
      stepUpTokenStore.delete(token);
      return res.status(401).json({ success: false, tokenExpired: true, message: "انتهت صلاحية الرمز." });
    }
    if (expectedAction && rec.action !== expectedAction) {
      return res.status(403).json({ success: false, actionMismatch: true, message: "الرمز مخصص لإجراء مختلف." });
    }
    rec.consumed = true;
    return res.json({ success: true, consumed: true, action: rec.action });
  });

  // =======================================================
  // =======================================================
  // Server-Side Card Verification OTP (CSPRNG, hashed, expiry, attempt limit)
  // =======================================================
  interface CardOtpEntry {
    otpHash: string;
    action: "save" | "remove";
    pendingCard: any | null;
    expiresAt: number;
    attempts: number;
    lastSentAt: number;
  }
  const cardOtpStore = new Map<string, CardOtpEntry>();
  const CARD_OTP_TTL_MS = 10 * 60 * 1000;
  const CARD_OTP_COOLDOWN_MS = 60 * 1000;
  setInterval(() => {
    const now = Date.now();
    for (const [uid, entry] of cardOtpStore.entries()) {
      if (!entry || now > entry.expiresAt) cardOtpStore.delete(uid);
    }
    for (const [k, rec] of backupCodesIdemCache.entries()) {
      if (!rec || now >= rec.expiresAt) backupCodesIdemCache.delete(k);
    }
  }, 2 * 60 * 1000).unref();
  const CARD_OTP_MAX_ATTEMPTS = 5;

  const escCardHtml = (raw: unknown): string =>
    String(raw ?? "")
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;")
      .replace(/'/g, "&#39;");

  app.post("/api/auth/card-otp/request", async (req, res) => {
    let rollbackUserId: string | null = null;
    let rollbackPrevEntry: CardOtpEntry | undefined;
    try {
      const users = readJsonFile<any[]>(USERS_FILE, []);
      const session = getAuthenticatedSession(req, users);
      if (!session.user) {
        return res.status(401).json({ success: false, error: "UNAUTHORIZED", message: "يرجى تسجيل الدخول لإتمام هذه العملية." });
      }
      const user = session.user;
      const effectiveEmail = String(user.email || "").trim().toLowerCase();
      if (!effectiveEmail) {
        return res.status(400).json({ success: false, error: "EMAIL_MISSING", message: "يرجى تسجيل بريد إلكتروني في حسابك أولاً لاستلام رمز التحقق." });
      }

      const action: "save" | "remove" = req.body?.action === "remove" ? "remove" : "save";
      let pendingCard: any | null = null;
      if (action === "save") {
        const rawCard = req.body?.card;
        if (!rawCard || typeof rawCard !== "object") {
          return res.status(400).json({ success: false, error: "INVALID_CARD", message: "بيانات البطاقة غير صالحة." });
        }
        const last4 = String(rawCard.last4 || "").replace(/\D/g, "").slice(-4);
        const cardHolder = String(rawCard.cardHolder || "").trim().slice(0, 60).toUpperCase();
        const expiry = String(rawCard.expiry || "").trim().slice(0, 7);
        const cardType = rawCard.cardType === "mastercard" ? "mastercard" : "visa";
        if (last4.length !== 4 || !cardHolder || !/^(0[1-9]|1[0-2])\/\d{2}$/.test(expiry)) {
          return res.status(400).json({ success: false, error: "INVALID_CARD", message: "يرجى التأكد من صحة بيانات البطاقة المدخلة." });
        }
        pendingCard = {
          cardNumber: `•••• •••• •••• ${last4}`,
          cardHolder,
          expiry,
          cardType,
          last4
        };
      } else if (!user.savedCard) {
        return res.status(400).json({ success: false, error: "NO_SAVED_CARD", message: "لا توجد بطاقة محفوظة لحذفها." });
      }

      const now = Date.now();
      const prev = cardOtpStore.get(user.id);
      if (prev && now - prev.lastSentAt < CARD_OTP_COOLDOWN_MS) {
        const remainingSeconds = Math.ceil((CARD_OTP_COOLDOWN_MS - (now - prev.lastSentAt)) / 1000);
        return res.status(429).json({
          success: false,
          cooldown: true,
          remainingSeconds,
          message: `يرجى الانتظار ${remainingSeconds} ثانية قبل إعادة إرسال رمز تحقق جديد.`
        });
      }

      const otpCode = String(crypto.randomInt(100000, 1000000));
      const otpHash = crypto.createHash("sha256").update(`${user.id}:${action}:${otpCode}`).digest("hex");
      cardOtpStore.set(user.id, {
        otpHash,
        action,
        pendingCard,
        expiresAt: now + CARD_OTP_TTL_MS,
        attempts: 0,
        lastSentAt: now
      });
      rollbackUserId = user.id;
      rollbackPrevEntry = prev;

      const last4 = action === "save" ? pendingCard.last4 : String(user.savedCard?.last4 || "****");
      const cardType = action === "save" ? pendingCard.cardType : String(user.savedCard?.cardType || "بطاقة");
      const safeUser = escCardHtml(user.displayName || user.username || "عزيزنا العضو");
      const safeLast4 = escCardHtml(last4);
      const safeType = escCardHtml(String(cardType).toUpperCase());
      const subject = action === "save"
        ? `🔐 رمز الموافقة على حفظ البطاقة البنكية: ${otpCode}`
        : `⚠️ رمز الموافقة على حذف البطاقة البنكية: ${otpCode}`;
      const desc = action === "save"
        ? `تلقينا طلباً لإضافة أو تعديل بطاقة دفع (${safeType} تنتهي بـ ${safeLast4}). يرجى إدخال رمز الأمان التالي لإتمام العملية:`
        : `تلقينا طلباً لإزالة البطاقة البنكية المنتهية بـ (${safeLast4}) من حسابك. لتأكيد الحذف، يرجى إدخال رمز الأمان التالي:`;

      const mailRes = await sendSystemEmail({
        to: effectiveEmail,
        subject,
        html: `
          <div dir="rtl" style="font-family: Arial, Tahoma, sans-serif; max-width: 520px; margin: 0 auto; padding: 24px; border: 1px solid #e2e8f0; border-radius: 16px; background: #fff; color: #1e293b;">
            <h2 style="color: #4338ca; margin: 0 0 12px 0;">سوشيال كارت - رمز التحقق للبطاقة</h2>
            <p style="font-size: 14px;">مرحباً <strong>${safeUser}</strong>،</p>
            <p style="font-size: 14px; color: #475569;">${desc}</p>
            <div style="background: #f8fafc; border: 2px dashed #6366f1; padding: 16px; text-align: center; border-radius: 12px; margin: 20px 0;">
              <span style="font-size: 32px; font-weight: bold; letter-spacing: 6px; color: #4338ca; font-family: monospace;">${escCardHtml(otpCode)}</span>
            </div>
            <p style="font-size: 12px; color: #64748b;">صالح لمدة 10 دقائق. لا تشارك هذا الرمز مع أي شخص.</p>
          </div>
        `
      });

      if (!mailRes.success) {
        if (mailRes.deliveryStatus === "error") {
          if (prev) cardOtpStore.set(user.id, prev);
          else cardOtpStore.delete(user.id);
        }
        return res.status(502).json({
          success: false,
          deliveryStatus: mailRes.deliveryStatus || "error",
          message: mailRes.message || "تعذر إرسال رمز الأمان إلى بريدك الإلكتروني."
        });
      }

      rollbackUserId = null;
      return res.json({
        success: true,
        deliveryStatus: mailRes.deliveryStatus,
        message: "تم إرسال رمز التحقق الأمني إلى بريدك الإلكتروني بنجاح."
      });
    } catch {
      if (rollbackUserId) {
        if (rollbackPrevEntry) cardOtpStore.set(rollbackUserId, rollbackPrevEntry);
        else cardOtpStore.delete(rollbackUserId);
      }
      return res.status(500).json({ success: false, message: "تعذر إرسال رمز التحقق حالياً." });
    }
  });

  app.post("/api/auth/card-otp/verify", (req, res) => {
    try {
      const users = readJsonFile<any[]>(USERS_FILE, []);
      const session = getAuthenticatedSession(req, users);
      if (!session.user) {
        return res.status(401).json({ success: false, error: "UNAUTHORIZED", message: "يرجى تسجيل الدخول أولاً." });
      }
      const userId = session.user.id;
      const entry = cardOtpStore.get(userId);
      const otpInput = String(req.body?.otpCode || "").trim();
      if (!entry || Date.now() > entry.expiresAt) {
        cardOtpStore.delete(userId);
        return res.status(400).json({ success: false, error: "OTP_EXPIRED", message: "رمز التحقق منتهي الصلاحية أو غير موجود. يرجى طلب رمز جديد." });
      }
      if (entry.attempts >= CARD_OTP_MAX_ATTEMPTS) {
        cardOtpStore.delete(userId);
        return res.status(429).json({ success: false, error: "TOO_MANY_ATTEMPTS", message: "تم تجاوز الحد الأقصى للمحاولات. يرجى طلب رمز جديد." });
      }
      if (!/^\d{6}$/.test(otpInput)) {
        entry.attempts += 1;
        return res.status(400).json({ success: false, error: "INVALID_OTP", message: "رمز التحقق غير صحيح." });
      }

      const expectedBuf = Buffer.from(entry.otpHash, "hex");
      const actualBuf = Buffer.from(
        crypto.createHash("sha256").update(`${userId}:${entry.action}:${otpInput}`).digest("hex"),
        "hex"
      );
      if (expectedBuf.length !== actualBuf.length || !crypto.timingSafeEqual(expectedBuf, actualBuf)) {
        entry.attempts += 1;
        return res.status(400).json({ success: false, error: "INVALID_OTP", message: "رمز التحقق غير صحيح." });
      }

      const idx = users.findIndex(u => u && u.id === userId);
      if (idx < 0) {
        cardOtpStore.delete(userId);
        return res.status(404).json({ success: false, error: "USER_NOT_FOUND", message: "الحساب غير موجود." });
      }

      // Reserve/consume OTP entry BEFORE persisting user card change to prevent any replay
      cardOtpStore.delete(userId);
      const nextCard = entry.action === "save" ? entry.pendingCard : null;
      users[idx] = {
        ...users[idx],
        savedCard: nextCard,
        updatedAt: new Date().toISOString()
      };
      const savedOk = writeJsonFile(USERS_FILE, users);
      if (!savedOk) {
        cardOtpStore.set(userId, entry);
        return res.status(500).json({ success: false, message: "تعذر حفظ بيانات البطاقة حالياً." });
      }

      return res.json({
        success: true,
        action: entry.action,
        savedCard: nextCard,
        user: stripSensitiveUserFields(users[idx])
      });
    } catch {
      return res.status(500).json({ success: false, message: "تعذر التحقق من رمز البطاقة حالياً." });
    }
  });

  // =======================================================
  // Users Persistence APIs (sanitized, strict auth & ownership checks)
  // =======================================================
  app.get("/api/users", (req, res) => {
    const users = readJsonFile<any[]>(USERS_FILE, []);
    const session = getAuthenticatedSession(req, users);
    if (!session.user) {
      return res.status(401).json({ error: "UNAUTHORIZED", message: "يرجى تسجيل الدخول لعرض المستخدمين." });
    }
    const q = normalizeSearchQuery(req.query.q);
    let cleanUsers = users
      .filter(u => u && !SERVER_FAKE_USERNAMES.has(u.username?.toLowerCase()) && !u.id?.startsWith("demo_") && !revokedDeletedUserIds.has(u.id))
      .map(stripPublicUserFields);

    if (q) {
      const normQ = stripSearchPrefix(q);
      if (!normQ) {
        cleanUsers = [];
      } else {
        cleanUsers = cleanUsers.filter(u =>
          String(u.username || "").toLowerCase().includes(normQ) ||
          String(u.displayName || "").toLowerCase().includes(normQ)
        );
      }
    }

    if (hasPaginationParams(req.query as Record<string, any>)) {
      const parsed = parsePaginationParams(req.query as Record<string, any>, 20);
      if (!parsed.ok) {
        return res.status(400).json({ error: parsed.error, message: parsed.message });
      }
      const sorted = [...cleanUsers].sort((a, b) => {
        const tA = toEpochMs(a.createdAt || a.joinedDate);
        const tB = toEpochMs(b.createdAt || b.joinedDate);
        if (tB !== tA) return tB - tA;
        return String(b.id || "").localeCompare(String(a.id || ""));
      });
      const page = paginateKeyset({
        items: sorted,
        limit: parsed.params.limit,
        cursor: parsed.params.cursor,
        getSortKey: u => toEpochMs(u.createdAt || u.joinedDate),
        getId: u => String(u.id || ""),
        direction: "desc"
      });
      if (page.nextCursor) res.setHeader("X-Next-Cursor", page.nextCursor);
      res.setHeader("X-Has-More", String(page.hasMore));
      return res.json(page);
    }

    res.json(cleanUsers);
  });

  app.get("/api/users/:identifier", (req, res) => {
    const { identifier } = req.params;
    let decoded = "";
    try {
      decoded = decodeURIComponent(identifier).trim();
    } catch {
      return res.status(400).json({ error: "INVALID_IDENTIFIER", message: "صيغة المعرّف غير صالحة." });
    }
    if (isUserIdRevoked(identifier) || isUserIdRevoked(decoded)) {
      return res.status(401).json({
        error: "ACCOUNT_DELETED",
        accountDeleted: true,
        sessionRevoked: true,
        forceLogout: true,
        message: "تم حذف هذا الحساب وإبطال جميع جلساته."
      });
    }
    const users = readJsonFile<any[]>(USERS_FILE, []);
    const session = getAuthenticatedSession(req, users);
    const cleanUsernameId = !decoded.includes("@") && STRICT_ASCII_USERNAME_RX.test(decoded) ? decoded.toLowerCase() : "";
    const canonEmailId = decoded.includes("@") ? canonicalizeEmail(decoded) : "";

    // Never allow unauthenticated or cross-user lookup by email address
    if (canonEmailId) {
      if (!session.user || !session.user.email || canonicalizeEmail(session.user.email) !== canonEmailId) {
        return res.status(404).json({ error: "User not found" });
      }
    }

    let user = usersById.get(identifier) || usersById.get(decoded);
    if (user && isUserIdRevoked(user.id)) user = undefined;
    if (!user && canonEmailId && emailBloom.mightContain(canonEmailId)) {
      const ids = usersByEmail.get(canonEmailId);
      if (ids) {
        for (const uid of ids) {
          if (!isUserIdRevoked(uid)) {
            user = usersById.get(uid);
            break;
          }
        }
      }
    }
    if (!user && cleanUsernameId && usernameBloom.mightContain(cleanUsernameId)) {
      const ids = usersByUsername.get(cleanUsernameId);
      if (ids) {
        for (const uid of ids) {
          if (!isUserIdRevoked(uid)) {
            user = usersById.get(uid);
            break;
          }
        }
      }
    }
    if (!user) return res.status(404).json({ error: "User not found" });
    const isSelf = Boolean(session.user && session.user.id === user.id);
    return res.json(isSelf ? stripSensitiveUserFields(user) : stripPublicUserFields(user));
  });

  app.post("/api/users", (req, res) => {
    try {
      const user = req.body;
      if (!user || (!user.id && !user.email && !user.username)) {
        return res.status(400).json({ error: "Invalid user data provided" });
      }
      const incomingId = typeof user.id === "string" ? user.id.trim() : "";
      if (incomingId && revokedDeletedUserIds.has(incomingId)) {
        return res.status(401).json({
          error: "ACCOUNT_DELETED",
          accountDeleted: true,
          sessionRevoked: true,
          forceLogout: true,
          message: "تم حذف هذا الحساب وإبطال جميع جلساته ولا يمكن إعادة تفعيله بنفس المعرّف."
        });
      }
      const users = readJsonFile<any[]>(USERS_FILE, []);
      const existingIndex = users.findIndex(u => user.id && u.id === user.id);

      if (existingIndex >= 0) {
        const existing = users[existingIndex];
        const session = getAuthenticatedSession(req, users);
        // Always require an authenticated session matching the target account (even for passwordless users)
        if (!session.user) {
          return res.status(401).json({ error: "UNAUTHORIZED", message: "يرجى تسجيل الدخول لتحديث بيانات هذا الحساب." });
        }
        if (session.user.id !== existing.id) {
          return res.status(403).json({ error: "FORBIDDEN", message: "غير مصرح بتعديل بيانات حساب آخر." });
        }
        const incomingEmail = user.email ? String(user.email).trim() : "";
        const existingEmail = existing.email ? String(existing.email).trim() : "";
        if (incomingEmail && existingEmail && canonicalizeEmail(incomingEmail) !== canonicalizeEmail(existingEmail)) {
          return res.status(403).json({ error: "USE_DEDICATED_AUTH_ROUTE", requiresEmailOtpVerification: true, message: "يرجى تغيير البريد الإلكتروني عبر مسار التحقق الأمني (OTP)." });
        }
        if (typeof user.password === "string" && user.password.length > 0) {
          return res.status(403).json({ error: "USE_DEDICATED_AUTH_ROUTE", message: "يرجى تغيير كلمة المرور عبر مسار الأمان المخصص." });
        }
        if (user.isEmailVerified === true && existing.isEmailVerified !== true) {
          return res.status(403).json({ error: "USE_DEDICATED_AUTH_ROUTE", message: "يرجى توثيق البريد الإلكتروني عبر رمز التحقق (OTP)." });
        }
        if (user.pinCode !== undefined || user.patternPath !== undefined || user.twoFactorEnabled !== undefined || user.biometricsEnabled !== undefined) {
          return res.status(403).json({ error: "USE_DEDICATED_AUTH_ROUTE", message: "يرجى تعديل إعدادات الأمان عبر المسار المخصص." });
        }
        if ("savedCard" in user) {
          return res.status(403).json({ error: "USE_DEDICATED_CARD_OTP_ROUTE", message: "يرجى تعديل أو حذف البطاقة البنكية عبر التحقق برمز الأمان (OTP)." });
        }
        if (user.avatar !== undefined) {
          const avCheck = isSafeAvatarUrl(user.avatar);
          if (!avCheck.valid) {
            return res.status(400).json({ error: "INVALID_AVATAR", message: avCheck.reason });
          }
        }
        if (user.username) {
          const rawU = String(user.username).trim();
          const uCheck = validateUsernameFormat(rawU);
          if (!uCheck.valid) {
            return res.status(400).json({ error: "INVALID_USERNAME", message: uCheck.reason });
          }
          const cleanU = rawU.toLowerCase();
          if (users.some(u => u.id !== user.id && u.username && String(u.username).trim().toLowerCase().replace(/\s+/g, "") === cleanU)) {
            return res.status(409).json({ error: "USERNAME_EXISTS", message: "اسم المستخدم محجوز بالفعل لمستخدم آخر" });
          }
        }
        users[existingIndex] = {
          ...existing,
          displayName: user.displayName !== undefined ? user.displayName : existing.displayName,
          username: user.username ? String(user.username).trim().toLowerCase() : existing.username,
          avatar: user.avatar !== undefined ? String(user.avatar).trim() : existing.avatar,
          bio: user.bio !== undefined ? String(user.bio).slice(0, 400) : existing.bio,
          updatedAt: new Date().toISOString()
        };
        writeJsonFile(USERS_FILE, users);
        return res.json(stripSensitiveUserFields(users[existingIndex]));
      }

      // New user creation with strict validation (never accepts pre-hashed scrypt$ passwords)
      const rawU = String(user.username || "").trim();
      const rawE = String(user.email || "").trim();
      if (user.displayName !== undefined) {
        const dn = String(user.displayName).trim();
        if (dn.length < 2 || dn.length > 50) {
          return res.status(400).json({ error: "INVALID_DISPLAY_NAME", message: "الاسم الظاهر يجب أن يكون بين حرفين و50 حرفاً." });
        }
      }
      if (rawU) {
        const uCheck = validateUsernameFormat(rawU);
        if (!uCheck.valid) return res.status(400).json({ error: "INVALID_USERNAME", message: uCheck.reason });
      }
      if (rawE) {
        const eCheck = validateEmailFormat(rawE);
        if (!eCheck.valid) return res.status(400).json({ error: "INVALID_EMAIL", message: eCheck.reason });
      }
      const cleanU = rawU.toLowerCase();
      const cleanE = rawE.toLowerCase();
      if (typeof user.password === "string" && user.password.startsWith("scrypt$")) {
        return res.status(400).json({ error: "INVALID_PASSWORD_FORMAT", message: "يجب إرسال كلمة المرور بصيغة نصية خام فقط ليتم تشفيرها على الخادم." });
      }
      if (typeof user.password === "string" && user.password.length > 0) {
        const pCheck = validatePasswordStrength(user.password, { username: cleanU, email: cleanE });
        if (!pCheck.valid) return res.status(400).json({ error: "WEAK_PASSWORD", message: pCheck.reason });
      }
      if (user.avatar !== undefined) {
        const avCheck = isSafeAvatarUrl(user.avatar);
        if (!avCheck.valid) return res.status(400).json({ error: "INVALID_AVATAR", message: avCheck.reason });
      }

      const taken = isUsernameOrEmailTaken(users, cleanU || undefined, cleanE || undefined);
      if (taken.emailTaken) {
        return res.status(409).json({ error: "EMAIL_EXISTS", message: "هذا البريد الإلكتروني مسجل مسبقاً بحساب آخر. يرجى تسجيل الدخول بدلاً من إنشاء حساب جديد." });
      }
      if (taken.usernameTaken) {
        return res.status(409).json({ error: "USERNAME_EXISTS", message: "اسم المستخدم هذا محجوز بالفعل لمستخدم آخر. يرجى اختيار اسم مستخدم متاح." });
      }

      const rawPassword = typeof user.password === "string" && user.password.length > 0 ? user.password : undefined;
      const { fpKey } = getDeviceFingerprint(req);
      // Explicit allow-list prevents injecting internal auth/security/seller-privilege fields
      const newUser = {
        id: `usr_${crypto.randomUUID()}`,
        username: cleanU,
        displayName: user.displayName !== undefined ? String(user.displayName).trim() : (cleanU || cleanE.split("@")[0] || "مستخدم"),
        email: cleanE,
        avatar: user.avatar !== undefined ? String(user.avatar).trim() : "https://images.unsplash.com/photo-1535713875002-d1d0cf377fde?w=150&auto=format&fit=crop&q=80",
        bio: typeof user.bio === "string" ? user.bio.slice(0, 400) : "عضو جديد في منصة سوشيال كارت.",
        joinedDate: typeof user.joinedDate === "string" ? user.joinedDate.slice(0, 40) : "سبتمبر 2026",
        isVerifiedSeller: false,
        sellerRating: 0,
        sellerReviewsCount: 0,
        totalSales: 0,
        trustScore: 100,
        password: rawPassword ? hashPasswordScrypt(rawPassword) : undefined,
        passwordHistory: [],
        passwordChangeEvents: [],
        originDevice: fpKey,
        knownDevices: { [fpKey]: Date.now() },
        isEmailVerified: false,
        twoFactorEnabled: false,
        createdAt: new Date().toISOString()
      };
      users.push(newUser);
      writeJsonFile(USERS_FILE, users);
      return res.status(201).json(stripSensitiveUserFields(newUser));
    } catch (error: any) {
      return res.status(500).json({ error: "INTERNAL_SERVER_ERROR", message: "تعذر حفظ بيانات المستخدم." });
    }
  });

  return {
    getAuthenticatedSession,
    stripSensitiveUserFields,
    stripPublicUserFields,
    isUserIdRevoked,
    findUserById,
    hasActiveUser
  };
}
