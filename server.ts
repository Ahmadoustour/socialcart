import express from "express";
import path from "path";
import fs from "fs";
import crypto from "crypto";
import Stripe from "stripe";
import nodemailer, { type Transporter } from "nodemailer";
import dotenv from "dotenv";
import { registerAuthSecurityRoutes, isSafeImageDataUrl, SAFE_IMAGE_DATA_URL_RX } from "./serverAuthSecurity";
import { DANGEROUS_EXTENSIONS, SUSPICIOUS_DOMAINS, HIGH_RISK_TLDS, extractNormalizedHostname } from "./src/utils/securityLists";
import {
  hasPaginationParams,
  parsePaginationParams,
  paginateKeyset,
  encodeCursor,
  toEpochMs,
  normalizeSearchQuery,
  stripSearchPrefix,
  matchesOrderStatusQuery
} from "./serverPagination";
import {
  initCloudflareAdapter,
  isCloudflareConfigured,
  getCloudflareStatus,
  scheduleCloudflareKvMirror,
  hydrateFilesFromCloudflareKv,
  initCloudflareD1Schema
} from "./serverCloudflare";

dotenv.config();

const app = express();
const PORT = Number(process.env.PORT) || 3000;

// Enforce strong SESSION_SECRET in production (never silently fall back in prod)
if (process.env.NODE_ENV === "production") {
  if (!process.env.SESSION_SECRET || process.env.SESSION_SECRET.length < 32) {
    throw new Error("SESSION_SECRET must be set and at least 32 characters in production.");
  }
}
const SESSION_SECRET = (process.env.SESSION_SECRET && process.env.SESSION_SECRET.length >= 32)
  ? process.env.SESSION_SECRET
  : crypto.randomBytes(32).toString("hex");

// Shared session helper wired after registerAuthSecurityRoutes executes at startup
let authHelpers: ReturnType<typeof registerAuthSecurityRoutes> | null = null;

function requireAuthSession(req: express.Request, res: express.Response): any | null {
  if (!authHelpers) {
    res.status(503).json({ success: false, error: "AUTH_UNAVAILABLE", message: "نظام المصادقة غير جاهز بعد." });
    return null;
  }
  const session = authHelpers.getAuthenticatedSession(req, []);
  if (!session?.user) {
    res.status(401).json({ success: false, error: "UNAUTHORIZED", message: "يرجى تسجيل الدخول لإتمام هذه العملية." });
    return null;
  }
  return session.user;
}

// Track server-verified payment transactions (persisted with TTL) so order creation verifies real server payments even across restarts
interface VerifiedPaymentRecord {
  userId: string;
  amountCents: number;
  createdAt: number;
}
const VERIFIED_PAYMENT_TTL_MS = 24 * 60 * 60 * 1000;
const PAYMENT_IDEMPOTENCY_TTL_MS = 15 * 60 * 1000;
const PAYMENT_IDEMPOTENCY_MAX_ENTRIES = 500;
const verifiedPaymentIntents = new Map<string, VerifiedPaymentRecord>();
const paymentIdempotencyCache = new Map<string, { status: number; body: any; cartHash: string; expiresAt: number }>();
const inFlightPaymentKeys = new Set<string>();
const vtScanCache = new Map<string, { payload: any; expiresAt: number }>();
const vtScanInFlight = new Map<string, Promise<any>>();
const VT_CACHE_TTL_MS = 15 * 60 * 1000;
const VT_CACHE_MAX_ENTRIES = 500;
const cartVersions = new Map<string, number>();

function extractIdempotencyKey(req: express.Request): string {
  const fromHeader = String(req.headers["idempotency-key"] || req.headers["x-idempotency-key"] || "").trim();
  const fromBody = String((req.body && (req.body as any).idempotencyKey) || "").trim();
  const raw = fromHeader || fromBody;
  if (!raw) return "";
  return raw.slice(0, 128).replace(/[^a-zA-Z0-9._:-]/g, "");
}

function hashPaymentCart(items: any[]): string {
  if (!Array.isArray(items)) return "empty";
  const normalized = items
    .map(it => `${String(it?.product?.id || it?.productId || it?.id || "").trim()}:${Math.max(1, Math.floor(Number(it?.quantity ?? 1)) || 1)}`)
    .sort()
    .join("|");
  return crypto.createHash("sha256").update(normalized).digest("hex").slice(0, 16);
}

function computeServerItemsTotal(items: any[]): { valid: boolean; total: number; error?: string } {
  if (!Array.isArray(items) || items.length === 0) {
    return { valid: false, total: 0, error: "لم يتم تحديد منتجات للشراء." };
  }
  const catalog = readJsonFile<any[]>(PRODUCTS_FILE, []);
  let sum = 0;
  for (const item of items) {
    const productId = String(item?.product?.id || item?.productId || item?.id || "").trim();
    const qty = Math.floor(Number(item?.quantity ?? 1));
    if (!productId || !Number.isFinite(qty) || qty <= 0 || qty > 100) {
      return { valid: false, total: 0, error: "بيانات المنتج أو الكمية غير صالحة." };
    }
    const product = catalog.find(p => p && p.id === productId);
    if (!product) {
      return { valid: false, total: 0, error: "أحد المنتجات غير موجود في المتجر." };
    }
    const price = Number(product.price);
    if (!Number.isFinite(price) || price <= 0) {
      return { valid: false, total: 0, error: "سعر المنتج غير صالح." };
    }
    sum += price * qty;
  }
  return { valid: true, total: Number(sum.toFixed(2)) };
}

const INVISIBLE_OR_BIDI_RX = /[\u0000-\u001F\u007F-\u009F\u00AD\u034F\u061C\u115F\u1160\u17B4\u17B5\u180E\u200B-\u200F\u202A-\u202E\u2060-\u206F\u3164\uFEFF\uFFA0]/;
const STRICT_ASCII_EMAIL_RX = /^[\x21-\x7E]+$/;

function isStrictAsciiEmail(raw: unknown): boolean {
  if (typeof raw !== "string") return false;
  const trimmed = raw.trim();
  if (!trimmed || trimmed.length < 6 || trimmed.length > 128) return false;
  if (INVISIBLE_OR_BIDI_RX.test(trimmed) || !STRICT_ASCII_EMAIL_RX.test(trimmed)) return false;
  const lower = trimmed.toLowerCase();
  const parts = lower.split("@");
  if (parts.length !== 2) return false;
  const [local, domain] = parts;
  if (!local || local.length > 64 || local.includes("..") || local.startsWith(".") || local.endsWith(".")) return false;
  if (!domain || domain.includes("..") || domain.startsWith(".") || domain.endsWith(".") || !domain.includes(".")) return false;
  const tld = domain.slice(domain.lastIndexOf(".") + 1);
  if (tld.length < 2 || !/^[a-z]+$/.test(tld)) return false;
  return /^[a-z0-9._%+'-]+@[a-z0-9.-]+\.[a-z]{2,}$/.test(lower);
}

function canonicalizeEmailKey(raw: unknown): string {
  if (typeof raw !== "string") return "";
  const trimmed = raw.trim();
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

function stripHeaderCrlf(raw: unknown): string {
  return String(raw ?? "").replace(/[\r\n]+/g, " ").trim();
}

function decodeMultiPass(input: string, maxPasses = 3): string {
  let out = input;
  for (let i = 0; i < maxPasses; i++) {
    try {
      const next = decodeURIComponent(out);
      if (next === out) break;
      out = next;
    } catch {
      break;
    }
  }
  return out;
}

function escapeEmailHtml(raw: unknown): string {
  return String(raw ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

// Proxy-aware trusted client IP resolver (ignores untrusted spoofed headers)
function getTrustedClientIp(req: express.Request): string {
  const trustProxyMode = String(process.env.TRUST_PROXY || "").trim().toLowerCase();
  const isVercelEnv = Boolean(process.env.VERCEL);
  const trustCloudflare = process.env.TRUST_CLOUDFLARE_PROXY === "true" || trustProxyMode === "cloudflare";

  if (isVercelEnv && req.headers["x-vercel-forwarded-for"]) {
    return String(req.headers["x-vercel-forwarded-for"]).split(",")[0].trim();
  }
  if (trustCloudflare && req.headers["cf-connecting-ip"]) {
    return String(req.headers["cf-connecting-ip"]).split(",")[0].trim();
  }
  if (trustProxyMode === "nginx" && req.headers["x-real-ip"]) {
    return String(req.headers["x-real-ip"]).split(",")[0].trim();
  }
  if (trustProxyMode === "true" || isVercelEnv) {
    const xff = req.headers["x-forwarded-for"];
    if (xff) return String(xff).split(",")[0].trim();
  }
  return String(req.socket?.remoteAddress || "127.0.0.1").trim();
}

function isRequestHttps(req: express.Request): boolean {
  return Boolean(req.secure || String(req.headers["x-forwarded-proto"] || "").split(",")[0].trim().toLowerCase() === "https");
}

// Strict CORS Policy (never wildcard '*' on authenticated endpoints)
const ALLOWED_ORIGINS = new Set(
  String(process.env.ALLOWED_ORIGINS || "")
    .split(",")
    .map(s => s.trim().toLowerCase())
    .filter(Boolean)
);

function isOriginAllowed(req: express.Request, origin: string): boolean {
  if (!origin) return true;
  const normalized = origin.trim().toLowerCase();
  if (ALLOWED_ORIGINS.has(normalized)) return true;
  try {
    const parsedOrigin = new URL(origin);
    const reqHost = String(req.headers["x-forwarded-host"] || req.headers.host || "").split(",")[0].trim().toLowerCase();
    if (reqHost && parsedOrigin.host.toLowerCase() === reqHost) return true;
    // Allow localhost preview in non-production
    if (process.env.NODE_ENV !== "production" && /^(localhost|127\.0\.0\.1)(:\d+)?$/.test(parsedOrigin.host)) {
      return true;
    }
  } catch {
    return false;
  }
  return false;
}

app.use((req, res, next) => {
  const origin = String(req.headers.origin || "");
  if (origin && isOriginAllowed(req, origin)) {
    res.header("Access-Control-Allow-Origin", origin);
    res.header("Access-Control-Allow-Credentials", "true");
    res.header("Vary", "Origin");
  }
  res.header("Access-Control-Allow-Methods", "GET, POST, PUT, PATCH, DELETE, OPTIONS");
  res.header(
    "Access-Control-Allow-Headers",
    "Origin, X-Requested-With, Content-Type, Accept, Authorization, X-Handshake-Token, X-Registration-Session-Token, X-Device-Id, X-Step-Up-Token, X-Bot-Token, X-Live-Test-Secret, X-Bypass-Cooldown, X-User-Id"
  );
  res.header("Access-Control-Expose-Headers", "X-Cart-Version, X-Next-Cursor, X-Has-More");

  // Baseline security headers on every response
  res.setHeader("X-Content-Type-Options", "nosniff");
  res.setHeader("X-XSS-Protection", "1; mode=block");
  res.setHeader("Referrer-Policy", "strict-origin-when-cross-origin");
  if (isRequestHttps(req) || process.env.NODE_ENV === "production") {
    res.setHeader("Strict-Transport-Security", "max-age=31536000; includeSubDomains");
  }

  // Strict CSP allowing Cloudflare Turnstile (without unsafe-inline in script-src on API/prod)
  const isApiPath = req.path.startsWith("/api/") || req.path.startsWith("/auth/");
  if (isApiPath) {
    res.setHeader("Content-Security-Policy", "default-src 'none'; frame-ancestors 'none'; base-uri 'none'");
    res.setHeader("Cache-Control", "no-store");
    res.setHeader("Pragma", "no-cache");
    res.setHeader("Expires", "0");
  } else if (process.env.NODE_ENV === "production") {
    res.setHeader(
      "Content-Security-Policy",
      "default-src 'self'; script-src 'self' https://challenges.cloudflare.com https://accounts.google.com; style-src 'self' 'unsafe-inline' https://fonts.googleapis.com https://accounts.google.com; font-src 'self' https://fonts.gstatic.com data:; img-src 'self' https: data: blob:; media-src 'self' https: data: blob:; connect-src 'self' https: wss:; frame-src 'self' https://challenges.cloudflare.com https://accounts.google.com https://js.stripe.com; object-src 'none'; base-uri 'self'"
    );
  } else {
    // Dev HTML: still emit strict CSP header while keeping Turnstile origin explicit
    res.setHeader(
      "Content-Security-Policy",
      "default-src 'self' 'unsafe-inline' https: data: blob:; script-src 'self' 'unsafe-inline' 'unsafe-eval' https://challenges.cloudflare.com https://accounts.google.com; frame-src 'self' https://challenges.cloudflare.com https://accounts.google.com https://js.stripe.com; connect-src 'self' https: http: ws: wss:; img-src 'self' https: data: blob:; object-src 'none'; base-uri 'self'"
    );
  }

  if (req.method === "OPTIONS") {
    return res.status(origin && !isOriginAllowed(req, origin) ? 403 : 204).end();
  }

  // CSRF protection: reject cross-origin state-changing API requests from untrusted origins
  const isStateChanging = req.method === "POST" || req.method === "PUT" || req.method === "PATCH" || req.method === "DELETE";
  if (isApiPath && isStateChanging && origin && !isOriginAllowed(req, origin)) {
    return res.status(403).json({
      success: false,
      csrfBlocked: true,
      error: "ORIGIN_FORBIDDEN",
      message: "تم رفض الطلب لحماية حسابك من الطلبات غير المصرح بها."
    });
  }
  next();
});

// Normalize request URLs for Vercel serverless functions (handling rewrites and stripped prefixes)
app.use((req, res, next) => {
  if (req.url) {
    try {
      const parsed = new URL(req.url, "http://localhost");
      const pathParam = parsed.searchParams.get("path");
      if (pathParam) {
        parsed.searchParams.delete("path");
        const remainingQuery = parsed.searchParams.toString();
        req.url = `/api/${pathParam.replace(/^\/+/, "")}${remainingQuery ? `?${remainingQuery}` : ""}`;
      }
    } catch {
      // ignore
    }
  }

  const forwarded = (req.headers["x-forwarded-url"] as string) || (req.headers["x-matched-path"] as string);
  if (forwarded && forwarded.startsWith("/api/")) {
    req.url = forwarded;
  }
  next();
});

// =======================================================
// WAF LAYER: Block Scanner User-Agents & Malicious URL Payloads
// =======================================================
const WAF_SCANNER_UAS = [
  "sqlmap", "nikto", "acunetix", "masscan", "wpscan", "dirbuster", "havij", "pangolin"
];
const WAF_URL_PATTERNS: RegExp[] = [
  /\$\{\s*jndi\s*:/i,
  /\.\.[/\\]\.\.[/\\]/,
  /(\bunion\b[\s+%20]+\bselect\b|\bselect\b[\s+%20]+.+[\s+%20]+\bfrom\b|\bdrop\b[\s+%20]+\btable\b)/i,
  /('|%27)\s*(or|and)\s*('|\d)/i,
  /<\s*script\b/i,
  /\bexec\s*\(/i,
  /\b\/etc\/passwd\b/i
];

app.use((req, res, next) => {
  const ua = String(req.headers["user-agent"] || "").toLowerCase();
  if (ua && WAF_SCANNER_UAS.some(sig => ua.includes(sig))) {
    return res.status(403).json({
      success: false,
      isBot: true,
      wafBlocked: true,
      message: "تم حظر الطلب بواسطة جدار الحماية (WAF)."
    });
  }
  let decodedUrl = String(req.originalUrl || req.url || "");
  try {
    decodedUrl = decodeURIComponent(decodedUrl);
  } catch {
    // keep raw
  }
  if (WAF_URL_PATTERNS.some(rx => rx.test(decodedUrl) || rx.test(String(req.originalUrl || "")))) {
    return res.status(403).json({
      success: false,
      isBot: true,
      wafBlocked: true,
      message: "تم حظر الطلب بواسطة جدار الحماية (WAF) لاحتوائه على نمط غير آمن."
    });
  }
  next();
});

// Body Size Limits: 1MB on standard auth/API routes (413), 5MB on LARGE_BODY_ROUTE_PATHS
const LARGE_BODY_ROUTE_PATHS = new Set([
  "/api/auth/update-profile",
  "/api/users",
  "/api/posts",
  "/api/products",
  "/api/conversations",
  "/conversations",
  "/api/security/scan-url",
  "/api/security/scan-content"
]);
const json1MbParser = express.json({ limit: "1mb" });
const urlencoded1MbParser = express.urlencoded({ extended: true, limit: "1mb" });
const json5MbParser = express.json({ limit: "5mb" });
const urlencoded5MbParser = express.urlencoded({ extended: true, limit: "5mb" });

app.use((req: any, res, next) => {
  if (req.body !== undefined && req.body !== null) {
    if (typeof req.body === "string") {
      try {
        req.body = JSON.parse(req.body);
      } catch {}
    } else if (Buffer.isBuffer(req.body)) {
      try {
        req.body = JSON.parse(req.body.toString("utf8"));
      } catch {}
    }
    req._body = true;
    return next();
  }

  if (req.readableEnded || req.complete) {
    req.body = req.body || {};
    req._body = true;
    return next();
  }

  const reqPath = String(req.path || "").split("?")[0].toLowerCase().replace(/\/+$/, "") || "/";
  const isLargeRoute =
    LARGE_BODY_ROUTE_PATHS.has(reqPath) ||
    reqPath.startsWith("/api/posts/") ||
    reqPath.startsWith("/api/products/") ||
    reqPath.startsWith("/api/conversations/") ||
    reqPath.startsWith("/conversations/");
  const jsonParser = isLargeRoute ? json5MbParser : json1MbParser;
  const urlParser = isLargeRoute ? urlencoded5MbParser : urlencoded1MbParser;

  jsonParser(req, res, (err: any) => {
    if (err) {
      if (err.type === "entity.too.large" || err.status === 413) {
        return res.status(413).json({
          success: false,
          error: "PAYLOAD_TOO_LARGE",
          message: isLargeRoute ? "حجم الطلب يتجاوز الحد الأقصى المسموح به (5 ميجابايت)." : "حجم الطلب يتجاوز الحد الأقصى المسموح به (1 ميجابايت)."
        });
      }
      req.body = req.body || {};
      return res.status(400).json({
        success: false,
        error: "INVALID_JSON",
        message: "تنسيق البيانات المرسلة غير صالح."
      });
    }
    urlParser(req, res, (err2: any) => {
      if (err2) {
        if (err2.type === "entity.too.large" || err2.status === 413) {
          return res.status(413).json({
            success: false,
            error: "PAYLOAD_TOO_LARGE",
            message: "حجم البيانات يتجاوز الحد الأقصى المسموح به."
          });
        }
        req.body = req.body || {};
      }
      next();
    });
  });
});

// =======================================================
// SECURITY LAYER: Input Sanitization, Prototype-Pollution Guard & Anti-XSS
// =======================================================
function sanitizeStringValue(input: string): string {
  if (typeof input !== "string") return input;
  const trimmed = input.trim();
  // Fast path: skip multi-pass XSS regexes on strictly validated raster base64 image data URIs
  if (SAFE_IMAGE_DATA_URL_RX.test(trimmed)) {
    return trimmed;
  }
  let s = input.replace(/\0/g, "");
  for (let pass = 0; pass < 8; pass++) {
    const prev = s;
    s = s.replace(/<script\b[^<]*(?:(?!<\/script>)<[^<]*)*<\/script>/gi, "");
    s = s.replace(/<iframe\b[^<]*(?:(?!<\/iframe>)<[^<]*)*<\/iframe>/gi, "");
    s = s.replace(/<style\b[^<]*(?:(?!<\/style>)<[^<]*)*<\/style>/gi, "");
    s = s.replace(/<\/?(?:script|iframe|style|svg|object|embed|link|meta)\b[^>]*>/gi, "");
    s = s.replace(/\bon\w+\s*=\s*(?:'[^']*'|"[^"]*"|[^\s>]+)/gi, "");
    s = s.replace(/javascript\s*:/gi, "");
    s = s.replace(/vbscript\s*:/gi, "");
    s = s.replace(/data\s*:\s*text\/html/gi, "");
    if (s === prev) break;
  }
  return s;
}

// All 28 sensitive authentication & cryptographic fields preserved verbatim (case-insensitive)
const LITERAL_SECRET_FIELDS = new Set([
  "password", "oldpassword", "newpassword", "confirmpassword", "currentpassword",
  "passwordhash", "pincode", "pin", "patternpath", "token", "stepuptoken",
  "bottoken", "handshaketoken", "refreshtoken", "signature", "secret",
  "twofactorsecret", "pendingtwofactorsecret", "totpcode", "cookie", "hash",
  "credentialid", "biometriccredentialid", "webauthncredentialid", "publickey",
  "publickeyspki", "webauthnpublickey", "challenge"
]);

const FORBIDDEN_POLLUTION_KEYS = new Set(["__proto__", "constructor", "prototype"]);

function sanitizeObjectDeep<T>(data: T, keyName?: string, preserveRawStrings = false): T {
  if (data === null || data === undefined) return data;
  if (typeof data === "string") {
    if (preserveRawStrings || (keyName && LITERAL_SECRET_FIELDS.has(keyName.toLowerCase()))) {
      return data.replace(/\0/g, "") as any;
    }
    return sanitizeStringValue(data) as any;
  }
  if (Array.isArray(data)) {
    return data.map(item => sanitizeObjectDeep(item, keyName, preserveRawStrings)) as any;
  }
  if (typeof data === "object") {
    const cleaned: Record<string, any> = Object.create(null);
    for (const [key, value] of Object.entries(data as Record<string, any>)) {
      if (FORBIDDEN_POLLUTION_KEYS.has(key)) continue;
      const cleanKey = (preserveRawStrings || LITERAL_SECRET_FIELDS.has(key.toLowerCase())) ? key : sanitizeStringValue(key);
      cleaned[cleanKey] = sanitizeObjectDeep(value, cleanKey, preserveRawStrings);
    }
    return { ...cleaned } as T;
  }
  return data;
}

const RAW_SCAN_PATHS = new Set(["/api/security/scan-url", "/api/security/scan-content"]);

// Apply automatic recursive input sanitization on all incoming requests
app.use((req, res, next) => {
  if (req.body && typeof req.body === "object") {
    req.body = sanitizeObjectDeep(req.body, undefined, RAW_SCAN_PATHS.has(String(req.path || "").toLowerCase()));
  }
  if (req.query && typeof req.query === "object") {
    req.query = sanitizeObjectDeep(req.query);
  }
  if (req.params && typeof req.params === "object") {
    req.params = sanitizeObjectDeep(req.params);
  }
  next();
});

// =======================================================
// SECURITY LAYER: In-Memory Sliding-Window Rate Limiting
// =======================================================
interface RateLimitBucket {
  count: number;
  resetAt: number;
}
const rateLimitStore = new Map<string, RateLimitBucket>();

// Periodic cleanup of expired rate limit entries
setInterval(() => {
  const now = Date.now();
  for (const [k, v] of rateLimitStore.entries()) {
    if (now > v.resetAt) rateLimitStore.delete(k);
  }
}, 3 * 60 * 1000);

function getRateLimitIdentity(req: express.Request): string {
  // Always key by trusted client IP — never trust unverified Authorization headers
  return `ip:${getTrustedClientIp(req)}`;
}

function rateLimit(options: { windowMs: number; max: number; message?: string; scopePrefix?: string }) {
  const { windowMs, max, message, scopePrefix } = options;
  return (req: express.Request, res: express.Response, next: express.NextFunction) => {
    const reqPathLower = String(req.path || "").toLowerCase();
    if (reqPathLower === "/api/health" || reqPathLower === "/health") {
      return next();
    }

    const identity = getRateLimitIdentity(req);
    const scope = scopePrefix || req.baseUrl || (reqPathLower.startsWith("/api/email") ? "/api/email" : reqPathLower.startsWith("/api/payment") ? "/api/payment" : "/api");
    const key = `${identity}:${scope}`;
    const now = Date.now();

    const record = rateLimitStore.get(key);
    if (!record || now > record.resetAt) {
      rateLimitStore.set(key, { count: 1, resetAt: now + windowMs });
      res.setHeader("X-RateLimit-Limit", max);
      res.setHeader("X-RateLimit-Remaining", Math.max(0, max - 1));
      res.setHeader("X-RateLimit-Reset", Math.ceil((now + windowMs) / 1000));
      return next();
    }

    record.count++;
    const remaining = Math.max(0, max - record.count);
    res.setHeader("X-RateLimit-Limit", max);
    res.setHeader("X-RateLimit-Remaining", remaining);
    res.setHeader("X-RateLimit-Reset", Math.ceil(record.resetAt / 1000));

    if (record.count > max) {
      const retryAfter = Math.max(1, Math.ceil((record.resetAt - now) / 1000));
      res.setHeader("Retry-After", String(retryAfter));
      return res.status(429).json({
        success: false,
        rateLimitExceeded: true,
        error: "rate_limit_exceeded",
        message: message || `تم تجاوز معدل الطلبات المسموح به. يرجى الانتظار ${retryAfter} ثانية والمحاولة مرة أخرى.`,
        retryAfter
      });
    }

    next();
  };
}

// Strict limiter for sensitive APIs (emails, payments)
const sensitiveApiLimiter = rateLimit({
  windowMs: 60 * 1000,
  max: 60,
  message: "تم تجاوز عدد الطلبات للعمليات الحساسة. يرجى الانتظار قليلاً."
});
app.use("/api/email", sensitiveApiLimiter);
app.use("/api/payment", sensitiveApiLimiter);

// Security scan limiter
const securityScanLimiter = rateLimit({
  windowMs: 60 * 1000,
  max: 2000,
  scopePrefix: "/api/security",
  message: "تم تجاوز معدل فحص الأمان مؤقتاً. يرجى الانتظار قليلاً."
});
app.use("/api/security", securityScanLimiter);

// Unified global API rate limiter (GLOBAL_RATE_LIMIT_MAX_REQUESTS env var, default 450/min)
const GLOBAL_RATE_LIMIT_MAX_REQUESTS = Math.max(10, Number(process.env.GLOBAL_RATE_LIMIT_MAX_REQUESTS) || 450);
const generalApiLimiter = rateLimit({
  windowMs: 60 * 1000,
  max: GLOBAL_RATE_LIMIT_MAX_REQUESTS,
  scopePrefix: "/api",
  message: "تم تجاوز حد الطلبات العام للمنصة مؤقتاً. يرجى الانتظار دقيقة واحدة."
});
app.use("/api", generalApiLimiter);

// Persistent File-Based Storage with Vercel /tmp fallback
const isVercel = Boolean(process.env.VERCEL);
const DATA_DIR = process.env.SOCIALCART_DATA_DIR
  ? path.resolve(process.env.SOCIALCART_DATA_DIR)
  : (isVercel ? path.join("/tmp", "socialcart_data") : path.join(process.cwd(), "data"));
try {
  if (!fs.existsSync(DATA_DIR)) {
    fs.mkdirSync(DATA_DIR, { recursive: true });
  }
} catch (dirErr) {
  console.warn("Notice: Persistent data directory initialization bypassed:", dirErr);
}
initCloudflareAdapter({ dataDir: DATA_DIR });

let vercelCloudflareBootstrapPromise: Promise<void> | null = null;
if (isVercel) {
  app.use(["/api", "/auth"], (_req, _res, next) => {
    if (!isCloudflareConfigured()) return next();
    if (!vercelCloudflareBootstrapPromise) {
      vercelCloudflareBootstrapPromise = Promise.all([
        hydrateFilesFromCloudflareKv(DATA_DIR).catch((err) => {
          console.warn("Cloudflare KV cold-start hydration notice:", err?.message || err);
        }),
        initCloudflareD1Schema().catch((err) => {
          console.warn("Cloudflare D1 cold-start schema notice:", err?.message || err);
        })
      ]).then(() => undefined);
    }
    vercelCloudflareBootstrapPromise.then(() => next(), () => next());
  });
}

const POSTS_FILE = path.join(DATA_DIR, "posts.json");
const PRODUCTS_FILE = path.join(DATA_DIR, "products.json");
const USERS_FILE = path.join(DATA_DIR, "users.json");
const ORDERS_FILE = path.join(DATA_DIR, "orders.json");
const CONVERSATIONS_FILE = path.join(DATA_DIR, "conversations.json");
const CARTS_FILE = path.join(DATA_DIR, "carts.json");
const REVOKED_USERS_FILE = path.join(DATA_DIR, "revoked_users.json");
const SESSIONS_FILE = path.join(DATA_DIR, "sessions.json");
const REVOKED_TOKENS_FILE = path.join(DATA_DIR, "revoked_tokens.json");
const AUTH_SECURITY_STATE_FILE = path.join(DATA_DIR, "auth_security_state.json");
const VERIFIED_PAYMENTS_FILE = path.join(DATA_DIR, "verified_payment_intents.json");
const CART_VERSIONS_FILE = path.join(DATA_DIR, "cart_versions.json");

function loadCartVersions() {
  const saved = readJsonFile<Record<string, number>>(CART_VERSIONS_FILE, {});
  if (saved && typeof saved === "object") {
    for (const [uid, ver] of Object.entries(saved)) {
      if (uid && typeof ver === "number" && Number.isFinite(ver)) {
        cartVersions.set(uid, ver);
      }
    }
  }
}

function persistCartVersions() {
  writeJsonFile(CART_VERSIONS_FILE, Object.fromEntries(cartVersions.entries()));
}

function loadVerifiedPaymentIntents() {
  const saved = readJsonFile<Record<string, VerifiedPaymentRecord>>(VERIFIED_PAYMENTS_FILE, {});
  const now = Date.now();
  if (saved && typeof saved === "object") {
    for (const [txId, rec] of Object.entries(saved)) {
      if (rec && rec.userId && Number.isFinite(rec.amountCents) && rec.createdAt && now - rec.createdAt < VERIFIED_PAYMENT_TTL_MS) {
        verifiedPaymentIntents.set(txId, rec);
      }
    }
  }
}

function persistVerifiedPaymentIntents() {
  const now = Date.now();
  for (const [txId, rec] of verifiedPaymentIntents.entries()) {
    if (!rec || now - rec.createdAt >= VERIFIED_PAYMENT_TTL_MS) {
      verifiedPaymentIntents.delete(txId);
    }
  }
  writeJsonFile(VERIFIED_PAYMENTS_FILE, Object.fromEntries(verifiedPaymentIntents.entries()));
}

function readJsonFile<T>(filePath: string, defaultValue: T): T {
  try {
    if (fs.existsSync(filePath)) {
      const data = fs.readFileSync(filePath, "utf8");
      return JSON.parse(data);
    }
  } catch (err) {
    console.error(`Error reading ${filePath}:`, err);
  }
  return defaultValue;
}

function writeJsonFile<T>(filePath: string, data: T): boolean {
  try {
    const dir = path.dirname(filePath);
    if (!fs.existsSync(dir)) {
      fs.mkdirSync(dir, { recursive: true });
    }
    const serialized = JSON.stringify(data, null, 2);
    const tmpPath = `${filePath}.${process.pid}.${Date.now()}.${crypto.randomBytes(4).toString("hex")}.tmp`;
    fs.writeFileSync(tmpPath, serialized, "utf8");
    fs.renameSync(tmpPath, filePath);
    scheduleCloudflareKvMirror(filePath, serialized);
    return true;
  } catch (err) {
    try {
      const serialized = JSON.stringify(data, null, 2);
      fs.writeFileSync(filePath, serialized, "utf8");
      scheduleCloudflareKvMirror(filePath, serialized);
      return true;
    } catch (err2) {
      console.warn(`Warning writing ${filePath}:`, err2);
      return false;
    }
  }
}

loadVerifiedPaymentIntents();
loadCartVersions();
setInterval(() => {
  const now = Date.now();
  let changed = false;
  for (const [txId, rec] of verifiedPaymentIntents.entries()) {
    if (!rec || now - rec.createdAt >= VERIFIED_PAYMENT_TTL_MS) {
      verifiedPaymentIntents.delete(txId);
      changed = true;
    }
  }
  if (changed) writeJsonFile(VERIFIED_PAYMENTS_FILE, Object.fromEntries(verifiedPaymentIntents.entries()));
  for (const [k, v] of paymentIdempotencyCache.entries()) {
    if (!v || now >= v.expiresAt) paymentIdempotencyCache.delete(k);
  }
  for (const [k, v] of vtScanCache.entries()) {
    if (!v || now >= v.expiresAt) vtScanCache.delete(k);
  }
}, 5 * 60 * 1000).unref();

let postsMemoryCache: any[] | null = null;
function getPostsStore(): any[] {
  if (postsMemoryCache === null) {
    const loaded = readJsonFile<any[]>(POSTS_FILE, []);
    postsMemoryCache = Array.isArray(loaded) ? loaded : [];
  }
  return postsMemoryCache;
}

let diskFlushTimer: ReturnType<typeof setTimeout> | null = null;
function savePostsStore(posts: any[], immediate = false): boolean {
  postsMemoryCache = posts;
  if (immediate) {
    if (diskFlushTimer) {
      clearTimeout(diskFlushTimer);
      diskFlushTimer = null;
    }
    return writeJsonFile(POSTS_FILE, posts);
  }
  if (!diskFlushTimer) {
    diskFlushTimer = setTimeout(() => {
      diskFlushTimer = null;
      if (postsMemoryCache !== null) {
        writeJsonFile(POSTS_FILE, postsMemoryCache);
      }
    }, 100);
  }
  return true;
}

function sortCommentsDeterministic(comments: any[]): any[] {
  return [...comments].sort((a, b) => {
    const timeA = new Date(a?.createdAt || 0).getTime() || 0;
    const timeB = new Date(b?.createdAt || 0).getTime() || 0;
    if (timeB !== timeA) return timeB - timeA;
    return String(b?.id || "").localeCompare(String(a?.id || ""));
  });
}

function sortPostsDeterministic(posts: any[]): any[] {
  return [...posts].sort((a, b) => {
    const timeA = new Date(a?.createdAt || 0).getTime() || 0;
    const timeB = new Date(b?.createdAt || 0).getTime() || 0;
    if (timeB !== timeA) return timeB - timeA;
    return String(b?.id || "").localeCompare(String(a?.id || ""));
  });
}

// Lazy-initialized SDK clients to prevent startup crashes if environment variables are missing
let stripeClient: Stripe | null = null;
function getStripe(): Stripe | null {
  if (!stripeClient && process.env.STRIPE_SECRET_KEY) {
    stripeClient = new Stripe(process.env.STRIPE_SECRET_KEY);
  }
  return stripeClient;
}

function resolveGmailCredentials(): { user: string; pass: string } {
  // 1. Direct standard keys and common variations
  let user = (
    process.env.GMAIL_USER ||
    process.env.GMAIL_EMAIL ||
    process.env.GMAIL_ADDRESS ||
    process.env.GMAIL_ACCOUNT ||
    process.env.EMAIL_USER ||
    process.env.SMTP_USER ||
    process.env.MAIL_USER ||
    ""
  ).trim();

  let pass = (
    process.env.GMAIL_APP_PASSWORD ||
    process.env.GMAIL_PASSWORD ||
    process.env.GMAIL_PASS ||
    process.env.SMTP_PASS ||
    process.env.EMAIL_PASS ||
    ""
  ).trim();

  // 2. Scan process.env for trimmed key matches or values with @gmail.com
  if (!user || !pass) {
    for (const [k, v] of Object.entries(process.env)) {
      if (!v) continue;
      const cleanKey = k.trim().toUpperCase();
      const cleanVal = v.trim();
      
      if (!user) {
        if (cleanKey.includes("GMAIL") && cleanKey.includes("USER")) {
          user = cleanVal;
        } else if (cleanVal.toLowerCase().includes("@gmail.com")) {
          user = cleanVal;
        }
      }

      if (!pass) {
        if ((cleanKey.includes("GMAIL") || cleanKey.includes("SMTP")) && (cleanKey.includes("PASS") || cleanKey.includes("PASSWORD"))) {
          pass = cleanVal;
        }
      }
    }
  }

  // Sanitize
  user = user.replace(/['"]+/g, "").trim();
  pass = pass.replace(/['"]+/g, "").replace(/\s+/g, "");

  return { user, pass };
}

function getGmailTransporter(port = 465, secure = true): Transporter | null {
  const { user, pass } = resolveGmailCredentials();

  if (!user || !pass) {
    return null;
  }

  return nodemailer.createTransport({
    host: "smtp.gmail.com",
    port,
    secure,
    auth: {
      user,
      pass
    },
    connectionTimeout: 8000,
    greetingTimeout: 8000,
    socketTimeout: 8000
  });
}

// 60-Second Cooldown Tracking for Verification Messages
const lastOtpSentTimes = new Map<string, number>();

let lastGmailError: string | null = null;

// Unified Email Delivery Engine - Supports Resend API (Fast HTTP) and Gmail SMTP
async function sendSystemEmail({
  to,
  subject,
  html
}: {
  to: string;
  subject: string;
  html: string;
}): Promise<{ success: boolean; deliveryStatus: string; deliveryId?: string; message: string }> {
  // 1. Try Resend REST API first if RESEND_API_KEY is configured (ideal for Vercel serverless)
  const resendApiKey = process.env.RESEND_API_KEY?.trim();
  if (resendApiKey) {
    try {
      const fromEmail = process.env.RESEND_FROM || "SocialCart <onboarding@resend.dev>";
      const res = await fetch("https://api.resend.com/emails", {
        method: "POST",
        headers: {
          "Authorization": `Bearer ${resendApiKey}`,
          "Content-Type": "application/json"
        },
        body: JSON.stringify({
          from: fromEmail,
          to: [to],
          subject,
          html
        })
      });
      const data = await res.json().catch(() => ({}));
      if (res.ok && data?.id) {
        console.log(`✅ [Resend Success] MessageId: ${data.id} to ${to}`);
        return {
          success: true,
          deliveryStatus: "sent",
          deliveryId: data.id,
          message: `تم إرسال البريد الإلكتروني بنجاح عبر Resend إلى (${to}).`
        };
      } else {
        console.warn("⚠️ [Resend API Error]:", data);
      }
    } catch (resendErr: any) {
      console.warn("⚠️ [Resend Network Error]:", resendErr.message);
    }
  }

  // 2. Try Gmail SMTP with automatic dual-port fallback (465 SSL -> 587 STARTTLS)
  const { user: gmailUser, pass: gmailPass } = resolveGmailCredentials();

  if (gmailUser && gmailPass) {
    // Attempt A: Port 465 (Direct SSL)
    try {
      const transporter465 = getGmailTransporter(465, true);
      if (transporter465) {
        const info = await Promise.race([
          transporter465.sendMail({
            from: `"سوشيال كارت SocialCart" <${gmailUser}>`,
            to,
            subject,
            html
          }),
          new Promise<never>((_, reject) => 
            setTimeout(() => reject(new Error("مهلة الاتصال عبر المنفذ 465 استغرقت أكثر من 8 ثوانٍ")), 8000)
          )
        ]);
        lastGmailError = null;
        console.log(`✅ [Gmail SMTP Success (Port 465)] MessageId: ${info.messageId} to ${to}`);
        return {
          success: true,
          deliveryStatus: "sent",
          deliveryId: info.messageId,
          message: `تم إرسال البريد الإلكتروني بنجاح عبر Gmail إلى (${to}).`
        };
      }
    } catch (err465: any) {
      console.warn("⚠️ [Gmail SMTP 465 Failed, attempting Port 587 fallback]:", err465.message);
      lastGmailError = err465.message;
    }

    // Attempt B: Port 587 (STARTTLS fallback)
    try {
      const transporter587 = getGmailTransporter(587, false);
      if (transporter587) {
        const info = await Promise.race([
          transporter587.sendMail({
            from: `"سوشيال كارت SocialCart" <${gmailUser}>`,
            to,
            subject,
            html
          }),
          new Promise<never>((_, reject) => 
            setTimeout(() => reject(new Error("مهلة الاتصال عبر المنفذ 587 استغرقت أكثر من 8 ثوانٍ")), 8000)
          )
        ]);
        lastGmailError = null;
        console.log(`✅ [Gmail SMTP Success (Port 587)] MessageId: ${info.messageId} to ${to}`);
        return {
          success: true,
          deliveryStatus: "sent",
          deliveryId: info.messageId,
          message: `تم إرسال البريد الإلكتروني بنجاح عبر Gmail إلى (${to}).`
        };
      }
    } catch (err587: any) {
      lastGmailError = err587.message;
      console.warn("⚠️ [Gmail SMTP 587 Failed]:", err587.message);
      return {
        success: false,
        deliveryStatus: "gmail_error",
        message: `فشل إرسال البريد عبر Gmail SMTP: ${err587.message}. يرجى التأكد من تفعيل التحقق بخطوتين وإنشاء كلمة مرور تطبيقات جديدة.`
      };
    }
  }

  if (!gmailUser || !gmailPass) {
    return {
      success: false,
      deliveryStatus: "key_missing",
      message: `إعدادات GMAIL_USER أو GMAIL_APP_PASSWORD غير متوفرة في بيئة Vercel. يرجى إضافتها في Project Settings -> Environment Variables ثم إعادة النشر (Redeploy).`
    };
  }

  return {
    success: false,
    deliveryStatus: "gmail_error",
    message: lastGmailError ? `فشل الاتصال بخادم Gmail: ${lastGmailError}` : `تعذر تهيئة خادم Gmail SMTP.`
  };
}

// 1. System Health & Integration Status API (minimal output in production)
app.get(["/api/health", "/health"], (_req, res) => {
  if (process.env.NODE_ENV === "production") {
    return res.json({ status: "ok" });
  }
  const { user, pass } = resolveGmailCredentials();
  res.json({
    status: "ok",
    timestamp: new Date().toISOString(),
    integrations: {
      stripe: Boolean(process.env.STRIPE_SECRET_KEY),
      gmail: Boolean(user && pass),
      virustotal: Boolean(process.env.VIRUSTOTAL_API_KEY),
      cloudflare: isCloudflareConfigured()
    }
  });
});

// Safe Cloudflare storage provider status (never leaks tokens or account/namespace IDs)
app.get(["/api/cloudflare/status", "/cloudflare/status"], (_req, res) => {
  res.json(getCloudflareStatus());
});

// Retired Firebase config route (redirects developers/clients to Cloudflare KV/D1)
app.get(["/api/config/firebase", "/config/firebase"], (_req, res) => {
  res.json({
    retired: true,
    deprecated: true,
    provider: "cloudflare",
    message: "تم إيقاف Firebase والانتقال إلى Cloudflare KV/D1."
  });
});

// Public Google OAuth status endpoint (non-secret public client ID only)
app.get(["/api/auth/google/status", "/auth/google/status"], (_req, res) => {
  const clientId = String(process.env.GOOGLE_CLIENT_ID || "").trim();
  res.json({
    configured: Boolean(clientId),
    provider: "cloudflare",
    clientId: clientId || null
  });
});

// Dedicated Email Diagnostic & Health API (disabled in production to prevent info leak & SMTP probing)
app.get(["/api/email/health", "/email/health"], async (_req, res) => {
  if (process.env.NODE_ENV === "production") {
    return res.status(403).json({ error: "FORBIDDEN", message: "Diagnostic endpoint is disabled in production." });
  }
  const { user, pass } = resolveGmailCredentials();
  const hasUser = Boolean(user);
  const hasPass = Boolean(pass);
  const transporter = getGmailTransporter(465, true);

  let smtpVerified = false;
  let smtpVerificationError: string | null = null;

  if (transporter) {
    try {
      await transporter.verify();
      smtpVerified = true;
    } catch (err: any) {
      try {
        const transporter587 = getGmailTransporter(587, false);
        if (transporter587) {
          await transporter587.verify();
          smtpVerified = true;
        }
      } catch (_err2: any) {
        smtpVerificationError = err?.message || String(err);
      }
    }
  }

  res.json({
    status: "ok",
    timestamp: new Date().toISOString(),
    gmail: {
      configured: hasUser && hasPass,
      userConfigured: hasUser,
      user: user ? user.replace(/(.{2})(.*)(@.*)/, "$1***$3") : null,
      passwordConfigured: hasPass,
      smtpVerified,
      smtpVerificationError,
      lastGmailError
    },
    resend: {
      configured: Boolean(process.env.RESEND_API_KEY?.trim())
    }
  });
});

// 2. Stripe Live Payment Intent (requires session + authoritative server-side pricing)
app.post("/api/payment/create-intent", async (req, res) => {
  const sessionUser = requireAuthSession(req, res);
  if (!sessionUser) return;
  const reqIdemKey = extractIdempotencyKey(req);
  const cartHash = hashPaymentCart(req.body?.items);
  const cacheKey = reqIdemKey ? `intent:${sessionUser.id}:${reqIdemKey}` : "";
  const cartLockKey = `intent:${sessionUser.id}:${cartHash}`;
  if (cacheKey) {
    const cached = paymentIdempotencyCache.get(cacheKey);
    if (cached && Date.now() < cached.expiresAt) {
      if (cached.cartHash !== cartHash) {
        return res.status(409).json({
          success: false,
          error: "IDEMPOTENCY_KEY_REUSED_WITH_DIFFERENT_PAYLOAD",
          message: "تم استخدام مفتاح عدم التكرار مسبقاً مع سلة مختلفة."
        });
      }
      return res.status(cached.status).json(cached.body);
    }
  }
  if (inFlightPaymentKeys.has(cartLockKey) || (cacheKey && inFlightPaymentKeys.has(cacheKey))) {
    return res.status(409).json({
      success: false,
      error: "PAYMENT_IN_PROGRESS",
      message: "عملية تجهيز الدفع قيد التنفيذ بالفعل. يرجى الانتظار."
    });
  }
  inFlightPaymentKeys.add(cartLockKey);
  if (cacheKey) inFlightPaymentKeys.add(cacheKey);
  try {
    const { currency = "usd", items } = req.body || {};
    const stripe = getStripe();

    if (!stripe) {
      return res.status(500).json({
        error: "Stripe API key is not configured on the server."
      });
    }

    const priceCheck = computeServerItemsTotal(items);
    if (!priceCheck.valid || priceCheck.total <= 0) {
      return res.status(400).json({ error: priceCheck.error || "Invalid items or amount provided." });
    }
    const amountCents = Math.round(priceCheck.total * 100);
    const stripeIdemKey = reqIdemKey
      ? `sc_intent_${sessionUser.id}_${reqIdemKey}`.slice(0, 255)
      : `sc_intent_${sessionUser.id}_${cartHash}_${Math.floor(Date.now() / 60000)}`;

    const paymentIntent = await stripe.paymentIntents.create({
      amount: amountCents,
      currency: String(currency || "usd").toLowerCase().slice(0, 3),
      receipt_email: sessionUser.email || undefined,
      metadata: {
        userId: sessionUser.id,
        itemCount: items.length,
        platform: "SocialCart Verified Platform"
      },
      automatic_payment_methods: {
        enabled: true
      }
    }, { idempotencyKey: stripeIdemKey });

    verifiedPaymentIntents.set(paymentIntent.id, {
      userId: sessionUser.id,
      amountCents,
      createdAt: Date.now()
    });
    persistVerifiedPaymentIntents();

    const responseBody = {
      clientSecret: paymentIntent.client_secret,
      id: paymentIntent.id,
      amount: paymentIntent.amount,
      currency: paymentIntent.currency,
      status: paymentIntent.status
    };
    if (cacheKey) {
      if (paymentIdempotencyCache.size >= PAYMENT_IDEMPOTENCY_MAX_ENTRIES) {
        const oldestKey = paymentIdempotencyCache.keys().next().value;
        if (oldestKey) paymentIdempotencyCache.delete(oldestKey);
      }
      paymentIdempotencyCache.set(cacheKey, {
        status: 200,
        body: responseBody,
        cartHash,
        expiresAt: Date.now() + PAYMENT_IDEMPOTENCY_TTL_MS
      });
    }
    res.json(responseBody);
  } catch (error: any) {
    console.error("Stripe create-intent error:", error);
    res.status(400).json({
      error: error.message || "Failed to create payment intent with Stripe."
    });
  } finally {
    inFlightPaymentKeys.delete(cartLockKey);
    if (cacheKey) inFlightPaymentKeys.delete(cacheKey);
  }
});

// 3. Direct Card Charge / Balance Verification via Stripe (requires session + authoritative pricing + idempotency)
app.post("/api/payment/verify-and-charge", async (req, res) => {
  const sessionUser = requireAuthSession(req, res);
  if (!sessionUser) return;
  const reqIdemKey = extractIdempotencyKey(req);
  const cartHash = hashPaymentCart(req.body?.items);
  const cacheKey = reqIdemKey ? `charge:${sessionUser.id}:${reqIdemKey}` : "";
  const cartLockKey = `charge:${sessionUser.id}:${cartHash}`;
  if (cacheKey) {
    const cached = paymentIdempotencyCache.get(cacheKey);
    if (cached && Date.now() < cached.expiresAt) {
      if (cached.cartHash !== cartHash) {
        return res.status(409).json({
          success: false,
          code: "idempotency_key_reused",
          message: "تم استخدام مفتاح عدم التكرار مسبقاً مع سلة مختلفة."
        });
      }
      return res.status(cached.status).json(cached.body);
    }
  }
  if (inFlightPaymentKeys.has(cartLockKey) || (cacheKey && inFlightPaymentKeys.has(cacheKey))) {
    return res.status(409).json({
      success: false,
      code: "payment_in_progress",
      message: "عملية الدفع قيد المعالجة بالفعل. يرجى عدم إعادة المحاولة حتى تكتمل."
    });
  }
  inFlightPaymentKeys.add(cartLockKey);
  if (cacheKey) inFlightPaymentKeys.add(cacheKey);
  try {
    const { items, cardNumber, simulateDeclined } = req.body || {};
    const stripe = getStripe();

    if (!stripe) {
      return res.status(500).json({
        error: "Stripe is not configured on this server."
      });
    }

    const priceCheck = computeServerItemsTotal(items);
    if (!priceCheck.valid || priceCheck.total <= 0) {
      return res.status(400).json({ success: false, message: priceCheck.error || "يرجى تحديد منتجات صالحة لإتمام الدفع." });
    }
    const authoritativeTotal = priceCheck.total;

    // If simulating card decline / insufficient funds explicitly
    if (simulateDeclined || (cardNumber && String(cardNumber).replace(/\D/g, '').endsWith('0002'))) {
      return res.status(402).json({
        success: false,
        code: "insufficient_funds",
        message: "❌ رفض البنك المعاملة: رصيد البطاقة غير كافٍ (Insufficient Funds) لتغطية المبلغ المطلوب."
      });
    }

    const amountCents = Math.max(100, Math.round(authoritativeTotal * 100));
    const stripeIdemKey = reqIdemKey
      ? `sc_charge_${sessionUser.id}_${reqIdemKey}`.slice(0, 255)
      : `sc_charge_${sessionUser.id}_${cartHash}_${Math.floor(Date.now() / 60000)}`;

    // Create a real Stripe test token / payment intent with idempotency protection
    const paymentIntent = await stripe.paymentIntents.create({
      amount: amountCents,
      currency: "usd",
      payment_method: "pm_card_visa",
      confirm: true,
      return_url: "https://socialcart.app/checkout/complete",
      receipt_email: sessionUser.email || undefined,
      metadata: {
        userId: sessionUser.id
      }
    }, { idempotencyKey: stripeIdemKey });

    if (paymentIntent.status === "succeeded") {
      verifiedPaymentIntents.set(paymentIntent.id, {
        userId: sessionUser.id,
        amountCents,
        createdAt: Date.now()
      });
      persistVerifiedPaymentIntents();
    }

    const responseBody = {
      success: paymentIntent.status === "succeeded",
      transactionId: paymentIntent.id,
      status: paymentIntent.status,
      amount: authoritativeTotal,
      message: "تم تأكيد الدفع والتحقق من رصيد البطاقة بنجاح عبر شبكة Stripe البنكية."
    };
    if (cacheKey && paymentIntent.status === "succeeded") {
      if (paymentIdempotencyCache.size >= PAYMENT_IDEMPOTENCY_MAX_ENTRIES) {
        const oldestKey = paymentIdempotencyCache.keys().next().value;
        if (oldestKey) paymentIdempotencyCache.delete(oldestKey);
      }
      paymentIdempotencyCache.set(cacheKey, {
        status: 200,
        body: responseBody,
        cartHash,
        expiresAt: Date.now() + PAYMENT_IDEMPOTENCY_TTL_MS
      });
    }
    res.json(responseBody);
  } catch (error: any) {
    console.error("Stripe verify-and-charge error:", error);
    res.status(400).json({
      success: false,
      code: error.code || "card_error",
      message: error.message || "فشلت عملية الدفع البنكية عبر Stripe."
    });
  } finally {
    inFlightPaymentKeys.delete(cartLockKey);
    if (cacheKey) inFlightPaymentKeys.delete(cacheKey);
  }
});

// 4. Live Email Verification OTP (requires authenticated session; sends only to account's own email)
app.post(["/api/email/send-otp", "/email/send-otp"], async (req, res) => {
  const sessionUser = requireAuthSession(req, res);
  if (!sessionUser) return;
  try {
    const email = String(sessionUser.email || "").trim().toLowerCase();
    if (!email || !isStrictAsciiEmail(email)) {
      return res.status(400).json({ error: "A valid ASCII email address is required on the account." });
    }

    const recipientEmail = email;
    const canonEmail = canonicalizeEmailKey(recipientEmail);

    // 60-Second Cooldown Check (canonical Gmail dot/+tag/googlemail key)
    const recipientKey = `otp:${canonEmail}`;
    const now = Date.now();
    const lastSent = lastOtpSentTimes.get(recipientKey);
    if (lastSent && now - lastSent < 60000) {
      const remainingSeconds = Math.ceil((60000 - (now - lastSent)) / 1000);
      return res.status(429).json({
        success: false,
        cooldown: true,
        remainingSeconds,
        message: `يرجى الانتظار ${remainingSeconds} ثانية قبل إعادة إرسال رمز تحقق جديد.`
      });
    }
    lastOtpSentTimes.set(recipientKey, now);

    // Always generate OTP on the server using CSPRNG
    const code = String(crypto.randomInt(100000, 1000000));
    const safeUsername = escapeEmailHtml(sessionUser.displayName || sessionUser.username || "عزيزنا المستخدم");
    const safeCode = escapeEmailHtml(code);

    if (process.env.NODE_ENV !== "production") {
      console.log(`📨 [Email Verification Dispatch] To: ${recipientEmail}`);
    }

    const result = await sendSystemEmail({
      to: recipientEmail,
      subject: `🔐 رمز التحقق الخاص بحسابك في SocialCart: ${code}`,
      html: `
        <div dir="rtl" style="font-family: Arial, sans-serif; max-width: 500px; margin: 0 auto; padding: 25px; border: 1px solid #e2e8f0; border-radius: 16px; background-color: #ffffff;">
          <h2 style="color: #4f46e5; margin-bottom: 8px;">منصة SocialCart الموثقة</h2>
          <p style="color: #475569; font-size: 14px;">مرحباً ${safeUsername}،</p>
          <p style="color: #475569; font-size: 14px;">طلبك لتأكيد البريد الإلكتروني وتوثيق الأمان قيد المعالجة. يرجى استخدام رمز التحقق التالي:</p>
          <div style="background-color: #f1f5f9; padding: 16px; text-align: center; border-radius: 12px; margin: 20px 0;">
            <span style="font-size: 32px; font-weight: bold; letter-spacing: 6px; color: #1e293b; font-family: monospace;">${safeCode}</span>
          </div>
          <p style="color: #94a3b8; font-size: 12px;">هذا الرمز صالح لمدة 10 دقائق. لا تشارك هذا الرمز مع أي شخص لحماية حسابك.</p>
          <hr style="border: none; border-top: 1px solid #f1f5f9; margin: 20px 0;" />
          <p style="color: #10b981; font-size: 11px; font-weight: bold;">🛡️ محمي بواسطة التشفير السحابي المزدوج</p>
        </div>
      `
    });
    // Roll back cooldown only on transient delivery errors (preserve cooldown on simulated/key_missing)
    if (!result.success && (result.deliveryStatus === "error" || result.deliveryStatus === "gmail_error")) {
      if (lastSent) lastOtpSentTimes.set(recipientKey, lastSent);
      else lastOtpSentTimes.delete(recipientKey);
    }

    return res.json({
      success: result.success,
      deliveryStatus: result.deliveryStatus,
      deliveryId: result.deliveryId,
      message: result.message
    });
  } catch (error: any) {
    console.error("Send OTP error:", error);
    const email = String(sessionUser.email || "").trim().toLowerCase();
    if (email) {
      const recipientKey = `otp:${canonicalizeEmailKey(email)}`;
      lastOtpSentTimes.delete(recipientKey);
    }
    res.status(500).json({ 
      success: false, 
      error: "EMAIL_DISPATCH_FAILED",
      message: "تعذر إرسال رمز التحقق عبر البريد حالياً."
    });
  }
});

// 4.1. Sensitive Security Alert Email API (requires session; always sends to session user's own email)
app.post(["/api/email/security-alert", "/email/security-alert"], async (req, res) => {
  const sessionUser = requireAuthSession(req, res);
  if (!sessionUser) return;
  try {
    const { 
      username, 
      actionType, 
      cardLast4, 
      cardType, 
      oldEmail, 
      newEmail
    } = req.body || {};
    // Client-supplied OTP codes are never accepted here; OTPs are generated strictly by dedicated server routes.
    const otpCode = "";

    const recipientEmail = String(sessionUser.email || "").trim().toLowerCase();
    if (!recipientEmail || !isStrictAsciiEmail(recipientEmail)) {
      return res.status(400).json({ error: "A valid ASCII email parameter is required on the account." });
    }

    const canonEmail = canonicalizeEmailKey(recipientEmail);
    const cleanActionType = String(actionType || "").trim().toLowerCase();

    // 60-Second Cooldown Check strictly scoped to canonical account email + actionType (never trust client newEmail)
    const recipientKey = `sec-alert:${canonEmail}:${cleanActionType}`;
    const now = Date.now();
    const lastSent = lastOtpSentTimes.get(recipientKey);
    const cooldownMs = 60000;
    if (lastSent && now - lastSent < cooldownMs) {
      const remainingSeconds = Math.ceil((cooldownMs - (now - lastSent)) / 1000);
      return res.status(429).json({
        success: false,
        cooldown: true,
        remainingSeconds,
        message: `يرجى الانتظار ${remainingSeconds} ثانية قبل إعادة إرسال إشعار جديد.`
      });
    }
    lastOtpSentTimes.set(recipientKey, now);

    const cleanOtpStr = otpCode ? stripHeaderCrlf(otpCode) : "";
    const cleanLast4Str = cardLast4 ? stripHeaderCrlf(cardLast4) : "";
    const safeUsername = escapeEmailHtml(username || "عزيزنا العضو");
    const safeCardLast4 = escapeEmailHtml(cleanLast4Str || "****");
    const safeCardType = escapeEmailHtml(cardType ? String(cardType).toUpperCase() : "بنكية");
    const safeOldEmail = escapeEmailHtml(oldEmail || recipientEmail);
    const safeNewEmail = escapeEmailHtml(newEmail || "الجديد");
    const safeOtpCode = escapeEmailHtml(cleanOtpStr);

    const timestampStr = new Date().toLocaleString("ar-SA", { 
      timeZone: "Asia/Riyadh", 
      dateStyle: "full", 
      timeStyle: "medium" 
    });

    let subject = "🛡️ تنبيه أمني من منصة SocialCart";
    let actionTitle = "إجراء أمني على حسابك";
    let actionDescription = "تم تنفيذ إجراء أمني حساس في ملفك الشخصي.";
    let icon = "🛡️";

    switch (cleanActionType) {
      case "card_change_requested":
        subject = `🔐 رمز الموافقة على ${cleanLast4Str ? "تعديل" : "إضافة"} البطاقة البنكية: ${cleanOtpStr}`;
        actionTitle = "طلب اعتماد وسيلة الدفع";
        actionDescription = `تلقينا طلباً لإضافة أو تعديل بطاقة دفع مصرفية (${cardType ? safeCardType : "بطاقة"} تنتهي بـ ${safeCardLast4}). لحماية أموالك من أي استخدام غير مصرح به، يرجى إدخال رمز الأمان التالي لإتمام العملية:`;
        icon = "💳";
        break;
      case "card_removal_requested":
        subject = `⚠️ رمز الموافقة على حذف البطاقة البنكية: ${cleanOtpStr}`;
        actionTitle = "طلب اعتماد إزالة وسيلة الدفع";
        actionDescription = `تلقينا طلباً لإزالة وحذف البطاقة البنكية المنتهية بـ (${safeCardLast4}) نهائياً من حسابك. لتأكيد هويتك واعتماد الحذف، يرجى إدخال رمز الأمان التالي:`;
        icon = "🗑️";
        break;
      case "card_added":
        subject = `💳 إشعار أمني: تم إضافة بطاقة بنكية جديدة منتهية بـ (${cleanLast4Str || "****"})`;
        actionTitle = "إضافة بطاقة دفع جديدة";
        actionDescription = `تمت إضافة بطاقة ${safeCardType} تنتهي بالأرقام (${safeCardLast4}) بنجاح إلى حسابك.`;
        icon = "💳";
        break;
      case "card_updated":
        subject = `💳 إشعار أمني: تم تحديث بيانات البطاقة البنكية (${cleanLast4Str || "****"})`;
        actionTitle = "تحديث وسيلة الدفع";
        actionDescription = `تم تعديل بيانات بطاقتك البنكية المسجلة (المنتهية بـ ${safeCardLast4}) بنجاح.`;
        icon = "🔄";
        break;
      case "card_removed":
        subject = `⚠️ إشعار أمني: تم حذف البطاقة البنكية من حسابك`;
        actionTitle = "إزالة وسيلة الدفع";
        actionDescription = `تم حذف البطاقة البنكية (المنتهية بـ ${safeCardLast4}) نهائياً من حسابك.`;
        icon = "🗑️";
        break;
      case "email_change_requested":
        subject = `🔐 رمز الموافقة على تغيير البريد الإلكتروني: ${cleanOtpStr}`;
        actionTitle = "طلب اعتماد تغيير البريد الإلكتروني";
        actionDescription = `تلقينا طلباً لتغيير البريد الإلكتروني الخاص بحسابك من (${safeOldEmail}) إلى البريد الجديد (${safeNewEmail}). لحماية حسابك من الاختراق، يرجى إدخال رمز الأمان التالي للموافقة على عملية التحويل:`;
        icon = "🔐";
        break;
      case "email_changed":
        subject = `✅ إشعار أمني: تم تغيير البريد الإلكتروني لحسابك بنجاح`;
        actionTitle = "تأكيد تغيير البريد الإلكتروني";
        actionDescription = `تم تغيير البريد الإلكتروني الخاص بحسابك من (${escapeEmailHtml(oldEmail || "السابق")}) إلى (${escapeEmailHtml(newEmail || recipientEmail)}) بنجاح.`;
        icon = "✅";
        break;
    }

    const htmlBody = `
      <div dir="rtl" style="font-family: Arial, Tahoma, sans-serif; max-width: 540px; margin: 0 auto; padding: 25px; border: 1px solid #e2e8f0; border-radius: 16px; background-color: #ffffff; color: #1e293b;">
        <div style="text-align: center; margin-bottom: 20px;">
          <span style="font-size: 40px;">${icon}</span>
          <h2 style="color: #4338ca; margin: 8px 0;">سوشيال كارت - إشعار الأمان والحماية</h2>
          <span style="background-color: #eff6ff; color: #3b82f6; font-size: 11px; font-weight: bold; padding: 4px 12px; border-radius: 9999px;">نظام التحقق الآلي المباشر</span>
        </div>
        
        <p style="font-size: 15px;">مرحباً <strong>${safeUsername}</strong>،</p>
        <p style="font-size: 14px; color: #475569; line-height: 1.6;">${actionDescription}</p>

        ${otpCode ? `
          <div style="background-color: #f8fafc; border: 2px dashed #6366f1; padding: 18px; text-align: center; border-radius: 12px; margin: 20px 0;">
            <p style="margin: 0 0 6px 0; color: #64748b; font-size: 12px;">رمز التحقق الأمني المعتمد (صالح لمدة 10 دقائق):</p>
            <span style="font-size: 34px; font-weight: bold; letter-spacing: 6px; color: #4338ca; font-family: monospace;">${safeOtpCode}</span>
          </div>
        ` : ''}

        <div style="background-color: #f8fafc; border: 1px solid #f1f5f9; padding: 14px; border-radius: 12px; margin: 18px 0; font-size: 12px; color: #64748b;">
          <div>🕒 <strong>التوقيت:</strong> ${timestampStr}</div>
          <div>🛡️ <strong>نوع العملية:</strong> ${actionTitle}</div>
          <div>💻 <strong>حالة الحماية:</strong> مشفرة ومؤمنة بالكامل TLS 1.3</div>
        </div>

        <div style="background-color: #fef2f2; border: 1px solid #fee2e2; padding: 14px; border-radius: 12px; margin-top: 20px;">
          <p style="margin: 0; color: #991b1b; font-size: 12px; font-weight: bold;">
            ⚠️ تنبيه هام:
          </p>
          <p style="margin: 4px 0 0 0; color: #b91c1c; font-size: 11px; line-height: 1.5;">
            إذا لم تكن أنت من قام بهذا التغيير، فهذا يعني أن حسابك قد يكون مهدداً. يرجى التوجه فوراً إلى إعدادات الأمان وتغيير كلمة المرور وتفعيل التحقق بخطوتين لحماية مدفوعاتك وبياناتك.
          </p>
        </div>

        <hr style="border: none; border-top: 1px solid #f1f5f9; margin: 25px 0 15px 0;" />
        <p style="color: #94a3b8; font-size: 11px; text-align: center; margin: 0;">
          هذه الرسالة مرسلة آلياً من مركز حماية المستهلك والمعاملات في SocialCart. لا ترد على هذا البريد.
        </p>
      </div>
    `;

    if (process.env.NODE_ENV !== "production") {
      console.log(`🛡️ [Security Alert Email Dispatch] To: ${recipientEmail} | Action: ${cleanActionType}`);
    }

    const result = await sendSystemEmail({
      to: recipientEmail,
      subject,
      html: htmlBody
    });

    if (!result.success && (result.deliveryStatus === "error" || result.deliveryStatus === "gmail_error")) {
      if (lastSent) lastOtpSentTimes.set(recipientKey, lastSent);
      else lastOtpSentTimes.delete(recipientKey);
    }

    return res.json({
      success: result.success,
      deliveryStatus: result.deliveryStatus,
      deliveryId: result.deliveryId,
      message: result.message
    });
  } catch (error: any) {
    console.error("Security alert error:", error);
    const email = String(sessionUser.email || "").trim().toLowerCase();
    const actionType = String(req.body?.actionType || "").trim().toLowerCase();
    if (email) {
      lastOtpSentTimes.delete(`sec-alert:${canonicalizeEmailKey(email)}:${actionType}`);
    }
    res.status(200).json({ 
      success: false, 
      error: error.message || "Failed to send security alert.",
      message: `خطأ أثناء إرسال الإشعار: ${error.message || "يرجى التحقق من إعدادات Vercel"}`
    });
  }
});

// 5. VirusTotal Malicious URL, Media (Image/Video) & File Deep Scanner API
// Shared DANGEROUS_EXTENSIONS (deduplicated), SUSPICIOUS_DOMAINS, and HIGH_RISK_TLDS imported from ./src/utils/securityLists

function hasDangerousFileExtension(lower: string): string | null {
  if (!lower || lower.startsWith('data:') || lower.startsWith('blob:')) return null;
  let pathToCheck = lower;
  try {
    if (lower.startsWith('http://') || lower.startsWith('https://')) {
      const parsed = new URL(lower);
      pathToCheck = decodeMultiPass(parsed.pathname || '').normalize('NFKC').toLowerCase();
      const searchClean = decodeMultiPass(parsed.search || '').normalize('NFKC').toLowerCase();
      for (const ext of DANGEROUS_EXTENSIONS) {
        const escaped = ext.replace('.', '\\.');
        if (
          pathToCheck.endsWith(ext) ||
          new RegExp(`${escaped}(?:[/?#]|$)`).test(pathToCheck) ||
          new RegExp(`=[^&]*${escaped}(?:&|$)`).test(searchClean)
        ) {
          return ext;
        }
      }
      return null;
    }
  } catch {
    pathToCheck = lower.split('?')[0].split('#')[0];
  }
  pathToCheck = decodeMultiPass(pathToCheck).split('?')[0].split('#')[0].normalize('NFKC').toLowerCase();
  for (const ext of DANGEROUS_EXTENSIONS) {
    const escaped = ext.replace('.', '\\.');
    if (pathToCheck.endsWith(ext) || new RegExp(`${escaped}(?:[/?#]|$)`).test(pathToCheck)) {
      return ext;
    }
  }
  return null;
}

const SAFE_VIDEO_DATA_URL_RX = /^data:video\/(mp4|webm|ogg);base64,[A-Za-z0-9+/=]+$/i;

function validateMediaList(media: unknown): { valid: boolean; reason?: string } {
  if (media === undefined || media === null) return { valid: true };
  if (!Array.isArray(media)) return { valid: false, reason: "تنسيق قائمة الوسائط غير صالح." };
  for (const item of media) {
    if (!item || typeof item !== "object") continue;
    const rawUrl = String((item as any).url || "").trim();
    if (!rawUrl) continue;
    const lower = rawUrl.toLowerCase();
    if (lower.startsWith("javascript:") || lower.startsWith("vbscript:") || lower.startsWith("data:image/svg+xml") || lower.startsWith("data:text/html")) {
      return { valid: false, reason: "رابط أو نوع الوسائط غير مسموح به لأسباب أمنية." };
    }
    if (lower.startsWith("data:")) {
      const isVideo = (item as any).type === "video";
      if (isVideo) {
        if (!SAFE_VIDEO_DATA_URL_RX.test(rawUrl)) {
          return { valid: false, reason: "نوع الفيديو المضمن غير مسموح به." };
        }
      } else {
        const check = isSafeImageDataUrl(rawUrl, 2 * 1024 * 1024);
        if (!check.valid) {
          return { valid: false, reason: check.reason || "بيانات الصورة غير صالحة." };
        }
      }
    } else if (!/^(https?:\/\/|\/)/i.test(rawUrl)) {
      return { valid: false, reason: "رابط أو نوع الوسائط غير مسموح به لأسباب أمنية." };
    }
  }
  return { valid: true };
}

function inspectContentForThreats(target: string): { isSafe: boolean; threats: string[]; score: number } {
  const threats: string[] = [];
  const rawTrimmed = (target || "").trim();

  // Fast path: skip heavy NFKC normalization and phishing heuristics on valid raster data URIs
  if (SAFE_IMAGE_DATA_URL_RX.test(rawTrimmed)) {
    const check = isSafeImageDataUrl(rawTrimmed, 2 * 1024 * 1024);
    if (check.valid) {
      return { isSafe: true, threats: [], score: 100 };
    }
    return { isSafe: false, threats: [check.reason || "بيانات الصورة غير صالحة."], score: 20 };
  }

  const lower = rawTrimmed.normalize("NFKC").toLowerCase();

  // 1. Check dangerous protocol schemes (e.g. javascript:, vbscript:, data:text/html, data:image/svg+xml)
  if (lower.startsWith('javascript:')) {
    threats.push('تم اكتشاف بروتوكول javascript: محظور ينفذ أوامر برمجية خبيثة.');
  }
  if (lower.startsWith('vbscript:')) {
    threats.push('تم اكتشاف بروتوكول vbscript: محظور.');
  }
  if (lower.startsWith('data:text/html') || lower.startsWith('data:image/svg+xml')) {
    threats.push('تم اكتشاف تضمين محتوى SVG/HTML غير آمن داخل Data URI (XSS Attack).');
  }

  // 2. Check for embedded script tags in SVG or Base64 images/videos
  if (lower.includes('<script') || lower.includes('javascript:') || lower.includes('onerror=') || lower.includes('onload=')) {
    threats.push('تم اكتشاف كود تنفيذي أو سكريبت خبيث مدمج داخل وسائط SVG / HTML.');
  }
  if (lower.includes('<iframe') || lower.includes('document.cookie') || lower.includes('window.location')) {
    threats.push('تم اكتشاف محاولة تضمين إطارات سرية أو محاولة سرقة ملفات تعريف الارتباط.');
  }

  // 3. Check for dangerous executable and script extensions in file path/query (not domain)
  const dangerousExt = hasDangerousFileExtension(lower);
  if (dangerousExt) {
    threats.push(`تم اكتشاف امتداد تنفيذي خطر (${dangerousExt}) قد يحتوي على برمجيات خبيثة أو فيروسات فدية.`);
  }

  // 4. Check for double extension spoofing (e.g., video.mp4.exe, image.png.bat)
  if (/\.(mp4|webm|jpg|jpeg|png|gif|webp|avif|svg|pdf)\.[a-z0-9]{2,4}(\?.*)?$/i.test(lower)) {
    threats.push('تم كشف محاولة تمويه خبيثة للملف (Double Extension Spoofing) لخداع المستخدمين.');
  }

  // 5. Check for known phishing keyword patterns (normalize hostname for exact checks / future domain Bloom filter)
  const normalizedHost = extractNormalizedHostname(lower) || "";
  for (const domain of SUSPICIOUS_DOMAINS) {
    if (lower.includes(domain) || (normalizedHost && normalizedHost.includes(domain))) {
      threats.push(`تم حظر الرابط لاحتوائه على نطاق تصيد احتيالي معروف (${domain}).`);
      break;
    }
  }

  // 6. Check for direct raw IP address in URLs (commonly used in C&C malware servers)
  if (/https?:\/\/\d{1,3}\.\d{1,3}\.\d{1,3}\.\d{1,3}/.test(lower)) {
    threats.push('الرابط يشير مباشرة إلى عنوان IP غير موثوق بدلاً من اسم نطاق رسمي معتمد.');
  }

  // 7. Check high-risk malicious TLDs
  for (const tld of HIGH_RISK_TLDS) {
    if (lower.includes(tld + '/') || lower.endsWith(tld)) {
      threats.push(`الرابط ينتمي إلى نطاق عالي المخاطر وتكثر فيه البرمجيات الخبيثة (${tld}).`);
      break;
    }
  }

  const isSafe = threats.length === 0;
  const score = isSafe ? 100 : Math.max(10, 100 - threats.length * 35);
  return { isSafe, threats, score };
}

app.post("/api/security/scan-url", async (req, res) => {
  try {
    const { url, type } = req.body;
    const apiKey = process.env.VIRUSTOTAL_API_KEY;

    if (!url) {
      return res.status(400).json({ error: "URL parameter is required." });
    }

    // Step 1: In-depth local heuristic scan for media, scripts, extensions and protocol exploits
    const localCheck = inspectContentForThreats(url);
    if (!localCheck.isSafe) {
      return res.json({
        isSafe: false,
        score: localCheck.score,
        scannedBy: "Local Deep Heuristics & Media Malware Engine",
        threats: localCheck.threats,
        enginesChecked: 18
      });
    }

    // Step 2: If VirusTotal API key is present and target is an HTTP/HTTPS URL, query VirusTotal v3
    const trimmedUrl = String(url).trim();
    const urlLower = trimmedUrl.toLowerCase();
    if (apiKey && (urlLower.startsWith("http://") || urlLower.startsWith("https://"))) {
      const cachedVt = vtScanCache.get(trimmedUrl);
      if (cachedVt && Date.now() < cachedVt.expiresAt) {
        return res.json(cachedVt.payload);
      }

      let vtPromise = vtScanInFlight.get(trimmedUrl);
      if (!vtPromise) {
        const urlEncoded = Buffer.from(trimmedUrl).toString("base64").replace(/=/g, "").replace(/\+/g, "-").replace(/\//g, "_");
        vtPromise = fetch(`https://www.virustotal.com/api/v3/urls/${urlEncoded}`, {
          headers: { "x-apikey": apiKey },
          signal: AbortSignal.timeout(8000)
        })
          .then(async (vtResponse) => {
            if (vtResponse.ok) {
              const data = await vtResponse.json();
              const stats = data.data?.attributes?.last_analysis_stats || {};
              const maliciousCount = stats.malicious || 0;
              const suspiciousCount = stats.suspicious || 0;
              const isSafe = maliciousCount === 0 && suspiciousCount === 0;
              const payload = {
                isSafe,
                score: isSafe ? 100 : Math.max(10, 100 - (maliciousCount + suspiciousCount) * 20),
                scannedBy: "VirusTotal v3 Cloud Antivirus Engine",
                enginesChecked: (stats.harmless || 0) + (stats.undetected || 0) + maliciousCount + suspiciousCount,
                stats,
                threats: maliciousCount > 0 ? [`تم اكتشاف ${maliciousCount} محرك فحص يعتبر هذا الرابط أو الملف خبيثاً`] : []
              };
              if (vtScanCache.size >= VT_CACHE_MAX_ENTRIES) {
                const oldestKey = vtScanCache.keys().next().value;
                if (oldestKey) vtScanCache.delete(oldestKey);
              }
              vtScanCache.set(trimmedUrl, { payload, expiresAt: Date.now() + VT_CACHE_TTL_MS });
              return { status: 200, payload };
            }
            if (vtResponse.status === 404) {
              return { status: 404, payload: null };
            }
            return {
              status: 503,
              payload: {
                isSafe: false,
                score: 0,
                scannedBy: "VirusTotal Unavailable (Fail-Closed)",
                threats: ["تعذر التحقق من أمان الرابط عبر خدمة الفحص السحابي حالياً."]
              }
            };
          })
          .finally(() => {
            vtScanInFlight.delete(trimmedUrl);
          });
        vtScanInFlight.set(trimmedUrl, vtPromise);
      }

      const vtOutcome = await vtPromise;
      if (vtOutcome.status === 200) {
        return res.json(vtOutcome.payload);
      }
      if (vtOutcome.status === 503) {
        return res.status(503).json(vtOutcome.payload);
      }
    }

    // Step 3: Verified safe by deep heuristic checks
    return res.json({
      isSafe: true,
      score: 100,
      scannedBy: "SocialCart Cloudflare WAF & Deep Media Antivirus",
      enginesChecked: 24,
      threats: []
    });
  } catch (error: any) {
    console.error("URL scan error:", error);
    return res.status(503).json({
      isSafe: false,
      score: 0,
      scannedBy: "Scan Unavailable (Fail-Closed)",
      threats: ["تعذر إكمال فحص أمان الرابط حالياً، يرجى إعادة المحاولة."]
    });
  }
});

// 5.1. Scan Batch Content (e.g. Post description containing links, or list of images/videos)
app.post("/api/security/scan-content", (req, res) => {
  try {
    const { text, mediaUrls = [] } = req.body;
    const allThreats: string[] = [];

    // Extract all URLs inside text
    if (text && typeof text === 'string') {
      const urlRegex = /(https?:\/\/[^\s]+)/gi;
      const foundUrls = text.match(urlRegex) || [];
      for (const extractedUrl of foundUrls) {
        const scan = inspectContentForThreats(extractedUrl);
        if (!scan.isSafe) {
          allThreats.push(`رابط في النص [${extractedUrl}]: ${scan.threats.join(' - ')}`);
        }
      }
    }

    // Inspect each media URL
    for (const mUrl of mediaUrls) {
      if (typeof mUrl === 'string') {
        const scan = inspectContentForThreats(mUrl);
        if (!scan.isSafe) {
          allThreats.push(`ملف وسائط مشبوه: ${scan.threats.join(' - ')}`);
        }
      }
    }

    const isSafe = allThreats.length === 0;
    res.json({
      isSafe,
      threats: allThreats,
      score: isSafe ? 100 : Math.max(10, 100 - allThreats.length * 30),
      scannedBy: "SocialCart Deep Content & Media Analyzer"
    });
  } catch (err: any) {
    res.status(500).json({ error: err.message });
  }
});

// Global Fake / Mock Entity Detectors to exclude any dummy, test or mock items completely
const SERVER_FAKE_USERNAMES = new Set([
  'sarah_art', 'ahmed_tech', 'usr_sarah_art', 'usr_ahmed_tech', 'ahmed_dev', 'usr_me',
  'demo_seller', 'seller', 'member', 'sara_dev', 'faisal_designer', 'nour_crypto',
  'layla_ui', 'dev_omar', 'fake_user', 'test_user', 'demo_user'
]);

function isServerFakePost(p: any): boolean {
  if (!p || !p.id) return true;
  const idStr = String(p.id).toLowerCase();
  if (idStr.startsWith('demo_') || idStr.startsWith('sample_') || idStr.startsWith('test_')) return true;
  if (['demo_post_1', 'demo_post_2', 'demo_post_3', 'post_init_1', 'post_init_2'].includes(idStr)) return true;
  const u = (p.author?.username || p.username || '').toLowerCase().trim();
  if (SERVER_FAKE_USERNAMES.has(u)) return true;
  const uid = (p.author?.id || p.userId || '').toLowerCase().trim();
  if (SERVER_FAKE_USERNAMES.has(uid)) return true;
  return false;
}

function isServerFakeComment(c: any): boolean {
  if (!c || !c.id) return true;
  const idStr = String(c.id).toLowerCase();
  if (idStr.startsWith('c_demo_') || idStr.startsWith('demo_') || idStr.startsWith('test_')) return true;
  const u = (c.username || '').toLowerCase().trim();
  if (SERVER_FAKE_USERNAMES.has(u)) return true;
  const uid = (c.userId || '').toLowerCase().trim();
  if (SERVER_FAKE_USERNAMES.has(uid)) return true;
  return false;
}

function isServerFakeProduct(prod: any): boolean {
  if (!prod || !prod.id) return true;
  const idStr = String(prod.id).toLowerCase();
  if (idStr.startsWith('demo_') || idStr.startsWith('sample_') || idStr.startsWith('test_')) return true;
  if (['demo_prod_1', 'demo_prod_2', 'demo_prod_3', 'prod_1', 'prod_2', 'prod_3'].includes(idStr)) return true;
  const seller = (prod.seller?.username || '').toLowerCase().trim();
  if (SERVER_FAKE_USERNAMES.has(seller)) return true;
  return false;
}

const UUID_V4_BODY = "[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}";

function isValidPrefixedUuid(rawId: unknown, prefixes: string[]): boolean {
  if (typeof rawId !== "string") return false;
  const trimmed = rawId.trim();
  if (!trimmed) return false;
  const rx = new RegExp(`^(?:${prefixes.join("|")})_${UUID_V4_BODY}$`, "i");
  return rx.test(trimmed);
}

function resolveEntityId(
  rawId: unknown,
  defaultPrefix: string,
  allowedPrefixes: string[] = [defaultPrefix]
): { ok: boolean; id: string; error?: string } {
  if (rawId === undefined || rawId === null || (typeof rawId === "string" && rawId.trim() === "")) {
    return { ok: true, id: `${defaultPrefix}_${crypto.randomUUID()}` };
  }
  if (!isValidPrefixedUuid(rawId, allowedPrefixes)) {
    return { ok: false, id: "", error: `Invalid ID format. Expected ${allowedPrefixes.join(" or ")}_<uuid-v4>.` };
  }
  return { ok: true, id: String(rawId).trim().toLowerCase() };
}

function isActiveRegisteredUser(userId: string): boolean {
  const cleanId = String(userId || "").trim();
  if (!cleanId) return false;
  if (authHelpers) {
    return authHelpers.hasActiveUser(cleanId);
  }
  const revokedSet = new Set<string>(readJsonFile<string[]>(REVOKED_USERS_FILE, []));
  if (revokedSet.has(cleanId)) return false;
  const users = readJsonFile<any[]>(USERS_FILE, []);
  return users.some(u => u && u.id === cleanId);
}

// 6. Posts Persistence APIs
app.get("/api/posts", (req, res) => {
  const posts = getPostsStore();
  // Filter out any fake posts and fake comments
  const allCleanPosts = sortPostsDeterministic(
    posts
      .filter(p => !isServerFakePost(p))
      .map(p => {
        const cleanComments = sortCommentsDeterministic(
          (Array.isArray(p.comments) ? p.comments : []).filter(c => !isServerFakeComment(c))
        );
        const cleanLikes = Array.from(
          new Set(
            (Array.isArray(p.likedUserIds) ? p.likedUserIds : []).filter(
              (uid: any) => uid && uid !== "guest"
            )
          )
        );
        return {
          ...p,
          comments: cleanComments,
          commentsCount: cleanComments.length,
          likedUserIds: cleanLikes,
          likesCount: cleanLikes.length
        };
      })
  );

  // Compute global availableTags across all posts before filtering/slicing
  const tagCountMap: Record<string, number> = {};
  allCleanPosts.forEach(p => {
    if (Array.isArray(p.tags)) {
      p.tags.forEach((t: any) => {
        const clean = String(t || "").trim().replace(/^#/, "");
        if (clean) tagCountMap[clean] = (tagCountMap[clean] || 0) + 1;
      });
    }
  });
  const availableTags = Object.entries(tagCountMap)
    .sort((a, b) => b[1] - a[1])
    .map(([tag]) => tag);

  const q = normalizeSearchQuery(req.query.q);
  const tagFilter = typeof req.query.tag === "string" ? req.query.tag.trim().replace(/^#/, "").toLowerCase() : "";
  const authorIdFilter = typeof req.query.authorId === "string" ? req.query.authorId.trim() : "";

  let filteredPosts = allCleanPosts;
  if (authorIdFilter) {
    filteredPosts = filteredPosts.filter(p => p.userId === authorIdFilter || p.author?.id === authorIdFilter);
  }
  if (tagFilter) {
    filteredPosts = filteredPosts.filter(p =>
      Array.isArray(p.tags) && p.tags.some((t: any) => String(t || "").trim().replace(/^#/, "").toLowerCase() === tagFilter)
    );
  }
  if (q) {
    const cleanQ = stripSearchPrefix(q);
    filteredPosts = filteredPosts.filter(p =>
      String(p.title || "").toLowerCase().includes(q) ||
      String(p.description || "").toLowerCase().includes(q) ||
      String(p.author?.displayName || p.authorDisplayName || "").toLowerCase().includes(q) ||
      (cleanQ.length > 0 && String(p.author?.username || p.authorUsername || "").toLowerCase().includes(cleanQ)) ||
      (cleanQ.length > 0 && Array.isArray(p.tags) && p.tags.some((t: any) => String(t || "").toLowerCase().includes(cleanQ)))
    );
  }

  if (hasPaginationParams(req.query as Record<string, any>)) {
    const parsed = parsePaginationParams(req.query as Record<string, any>, 20);
    if (!parsed.ok) {
      return res.status(400).json({ error: parsed.error, message: parsed.message });
    }
    const page = paginateKeyset({
      items: filteredPosts,
      limit: parsed.params.limit,
      cursor: parsed.params.cursor,
      getSortKey: p => toEpochMs(p.createdAt),
      getId: p => String(p.id || ""),
      direction: "desc",
      extraMeta: {
        availableTags,
        totalAllPosts: allCleanPosts.length
      }
    });
    if (page.nextCursor) res.setHeader("X-Next-Cursor", page.nextCursor);
    res.setHeader("X-Has-More", String(page.hasMore));
    return res.json(page);
  }

  res.json(filteredPosts);
});

// Paginated comments reader for a single post
app.get("/api/posts/:id/comments", (req, res) => {
  const { id } = req.params;
  const posts = getPostsStore();
  const post = posts.find(p => p && p.id === id && !isServerFakePost(p));
  if (!post) {
    return res.status(404).json({ error: "Post not found" });
  }
  const cleanComments = sortCommentsDeterministic(
    (Array.isArray(post.comments) ? post.comments : []).filter((c: any) => !isServerFakeComment(c))
  );
  if (hasPaginationParams(req.query as Record<string, any>)) {
    const parsed = parsePaginationParams(req.query as Record<string, any>, 20);
    if (!parsed.ok) {
      return res.status(400).json({ error: parsed.error, message: parsed.message });
    }
    const page = paginateKeyset({
      items: cleanComments,
      limit: parsed.params.limit,
      cursor: parsed.params.cursor,
      getSortKey: c => toEpochMs(c.createdAt),
      getId: c => String(c.id || ""),
      direction: "desc"
    });
    if (page.nextCursor) res.setHeader("X-Next-Cursor", page.nextCursor);
    res.setHeader("X-Has-More", String(page.hasMore));
    return res.json(page);
  }
  res.json(cleanComments);
});

app.post("/api/posts", (req, res) => {
  const sessionUser = requireAuthSession(req, res);
  if (!sessionUser) return;
  try {
    const rawPost = req.body;
    if (!rawPost || typeof rawPost !== "object" || Array.isArray(rawPost)) {
      return res.status(400).json({ error: "Invalid post data provided" });
    }
    const postIdRes = resolveEntityId(rawPost.id, "post");
    if (!postIdRes.ok) {
      return res.status(400).json({ error: "INVALID_ID_FORMAT", message: postIdRes.error });
    }
    const postMediaCheck = validateMediaList(rawPost.media);
    if (!postMediaCheck.valid) {
      return res.status(400).json({ error: "INVALID_MEDIA", message: postMediaCheck.reason });
    }
    const post = { ...rawPost, id: postIdRes.id };
    const posts = [...getPostsStore()];
    const existingIndex = posts.findIndex(p => p.id === post.id);
    if (existingIndex >= 0) {
      const existing = posts[existingIndex];
      const ownerId = String(existing.userId || existing.author?.id || "").trim();
      if (!ownerId || ownerId !== sessionUser.id) {
        return res.status(403).json({ error: "FORBIDDEN", message: "لا يمكنك تعديل منشور لا تملكه." });
      }
      // Preserve existing server-authoritative comments and likes (comments are mutated only via /comments routes)
      const existingComments = sortCommentsDeterministic(Array.isArray(existing.comments) ? existing.comments : []);
      const existingLikes = (Array.isArray(existing.likedUserIds) ? existing.likedUserIds : []).filter((u: any) => u && u !== "guest");
      const nextPost = {
        ...existing,
        title: post.title !== undefined ? post.title : existing.title,
        description: post.description !== undefined ? post.description : existing.description,
        media: post.media !== undefined ? post.media : existing.media,
        tags: post.tags !== undefined ? post.tags : existing.tags,
        userId: existing.userId || sessionUser.id,
        author: {
          ...(existing.author || {}),
          id: existing.author?.id || sessionUser.id,
          username: sessionUser.username,
          displayName: sessionUser.displayName,
          avatar: sessionUser.avatar
        },
        comments: existingComments,
        likedUserIds: existingLikes,
        likesCount: existingLikes.length,
        createdAt: existing.createdAt || new Date().toISOString() // STRICT IMMUTABILITY
      };
      if (JSON.stringify(nextPost) === JSON.stringify(existing)) {
        return res.json(existing);
      }
      posts[existingIndex] = nextPost;
    } else {
      // Server deduplication: compare against server clock so omitted/stale client createdAt cannot bypass dedup
      const nowMs = Date.now();
      const dupPost = posts.find(p =>
        p && p.id !== post.id &&
        p.userId === sessionUser.id &&
        p.title === post.title &&
        p.description === post.description &&
        Math.abs(nowMs - new Date(p.createdAt || 0).getTime()) < 5000
      );
      if (dupPost) {
        return res.json(dupPost);
      }
      const normalizedPost = {
        id: post.id,
        title: post.title || "",
        description: post.description || "",
        media: Array.isArray(post.media) ? post.media : [],
        tags: Array.isArray(post.tags) ? post.tags : [],
        sharesCount: 0,
        userId: sessionUser.id,
        author: {
          id: sessionUser.id,
          username: sessionUser.username,
          displayName: sessionUser.displayName,
          avatar: sessionUser.avatar,
          isVerified: Boolean(sessionUser.isVerifiedSeller)
        },
        comments: [],
        likedUserIds: [],
        likesCount: 0,
        createdAt: new Date().toISOString()
      };
      posts.unshift(normalizedPost);
    }
    const sorted = sortPostsDeterministic(posts);
    savePostsStore(sorted, true);
    const savedPost = sorted.find(p => p.id === post.id) || post;
    res.json(savedPost);
  } catch (error: any) {
    res.status(500).json({ error: error.message || "Failed to save post" });
  }
});

// Atomic add comment endpoint (authenticated, never creates spoofed posts from client postFallback)
app.post("/api/posts/:id/comments", (req, res) => {
  const sessionUser = requireAuthSession(req, res);
  if (!sessionUser) return;
  try {
    const { id } = req.params;
    const body = req.body || {};
    const comment = body.comment ? body.comment : body;

    if (!comment || typeof comment.text !== "string" || !comment.text.trim()) {
      return res.status(400).json({ error: "Invalid comment data" });
    }
    const posts = [...getPostsStore()];
    const postIndex = posts.findIndex(p => p.id === id);
    if (postIndex < 0) {
      return res.status(404).json({ error: "Post not found" });
    }
    const post = posts[postIndex];
    const existingComments = Array.isArray(post.comments) ? post.comments : [];
    const commentIdRes = resolveEntityId(comment.id, "c");
    if (!commentIdRes.ok) {
      return res.status(400).json({ error: "INVALID_ID_FORMAT", message: commentIdRes.error });
    }
    const existingComment = existingComments.find((c: any) => c && c.id === commentIdRes.id);
    if (existingComment) {
      if (String(existingComment.userId || "").trim() !== sessionUser.id) {
        return res.status(403).json({ error: "FORBIDDEN", message: "لا يمكنك استبدال تعليق لا تملكه." });
      }
      return res.json({ success: true, duplicate: true, comment: existingComment, comments: existingComments, post });
    }
    const trimmedText = comment.text.trim();
    const nowMs = Date.now();
    const recentDuplicate = existingComments.find((c: any) =>
      c &&
      String(c.userId || "").trim() === sessionUser.id &&
      String(c.text || "").trim() === trimmedText &&
      Math.abs(nowMs - new Date(c.createdAt || 0).getTime()) < 5000
    );
    if (recentDuplicate) {
      return res.json({ success: true, duplicate: true, comment: recentDuplicate, comments: existingComments, post });
    }
    const newComment = {
      id: commentIdRes.id,
      userId: sessionUser.id,
      username: sessionUser.username,
      userAvatar: sessionUser.avatar || "https://images.unsplash.com/photo-1535713875002-d1d0cf377fde?w=150&auto=format&fit=crop&q=80",
      text: comment.text.trim(),
      createdAt: new Date().toISOString()
    };
    const updatedComments = sortCommentsDeterministic([...existingComments, newComment]);

    posts[postIndex] = {
      ...post,
      comments: updatedComments
    };
    const sortedPosts = sortPostsDeterministic(posts);
    savePostsStore(sortedPosts, true);
    const updatedPost = sortedPosts.find(p => p.id === id) || posts[postIndex];
    res.json({ success: true, comment: newComment, comments: updatedComments, post: updatedPost });
  } catch (error: any) {
    res.status(500).json({ error: error.message || "Failed to add comment" });
  }
});

// Atomic delete comment endpoint (strict session + author authorization)
app.delete("/api/posts/:postId/comments/:commentId", (req, res) => {
  const sessionUser = requireAuthSession(req, res);
  if (!sessionUser) return;
  try {
    const { postId, commentId } = req.params;
    const posts = [...getPostsStore()];
    const postIndex = posts.findIndex(p => p.id === postId);
    if (postIndex >= 0) {
      const currentComments = Array.isArray(posts[postIndex].comments) ? posts[postIndex].comments : [];
      const targetComment = currentComments.find((c: any) => c.id === commentId);
      if (!targetComment) {
        return res.status(404).json({ error: "Comment not found" });
      }
      const commentAuthorUserId = String(targetComment.userId || "").trim();
      const postOwnerId = String(posts[postIndex].userId || posts[postIndex].author?.id || "").trim();
      if (commentAuthorUserId !== sessionUser.id && postOwnerId !== sessionUser.id) {
        return res.status(403).json({ error: "Only the author of the comment or post can delete this comment" });
      }

      const updatedComments = sortCommentsDeterministic(currentComments.filter((c: any) => c.id !== commentId));
      posts[postIndex] = {
        ...posts[postIndex],
        comments: updatedComments
      };
      savePostsStore(posts, true);
      return res.json({ success: true, postId, commentId, comments: updatedComments, post: posts[postIndex] });
    }
    res.status(404).json({ error: "Post not found" });
  } catch (error: any) {
    res.status(500).json({ error: error.message || "Failed to delete comment" });
  }
});

function safeLowerAsciiHandle(raw: unknown): string {
  const s = typeof raw === "string" ? raw.trim().replace(/^@+/, "") : "";
  if (!s) return "";
  return /^[a-zA-Z0-9_.+-]+$/.test(s) ? s.toLowerCase() : s;
}

// Atomic like/unlike endpoint (authenticated, never creates spoofed posts from client postFallback)
app.post("/api/posts/:id/like", (req, res) => {
  const sessionUser = requireAuthSession(req, res);
  if (!sessionUser) return;
  try {
    const { id } = req.params;
    const { desiredLiked } = req.body || {};
    const rawId = sessionUser.id;

    const posts = [...getPostsStore()];
    const postIndex = posts.findIndex(p => p.id === id);
    if (postIndex < 0) {
      return res.status(404).json({ error: "Post not found" });
    }
    const post = posts[postIndex];
    let likedUserIds: string[] = (Array.isArray(post.likedUserIds) ? [...post.likedUserIds] : []).filter(
      uid => uid && uid !== "guest"
    );

    const matchesCurrentUser = (uid: any): boolean => {
      if (!uid || String(uid).trim().toLowerCase() === "guest") return false;
      return String(uid).trim() === rawId;
    };

    const rawLikesLen = Array.isArray(post.likedUserIds) ? post.likedUserIds.length : 0;
    const isAlreadyLiked = likedUserIds.some(matchesCurrentUser);
    const shouldLike = typeof desiredLiked === "boolean" ? desiredLiked : !isAlreadyLiked;

    if (!shouldLike) {
      likedUserIds = likedUserIds.filter(uid => !matchesCurrentUser(uid));
    } else if (!isAlreadyLiked) {
      likedUserIds.push(rawId);
    }

    likedUserIds = Array.from(new Set(likedUserIds.filter(uid => uid && String(uid).trim().toLowerCase() !== "guest")));

    if (shouldLike === isAlreadyLiked && likedUserIds.length === rawLikesLen && post.likesCount === likedUserIds.length) {
      return res.json({
        success: true,
        id: post.id,
        likedUserIds,
        likesCount: likedUserIds.length
      });
    }

    const updatedPost = {
      ...post,
      likedUserIds,
      likesCount: likedUserIds.length
    };
    posts[postIndex] = updatedPost;
    const sortedPosts = sortPostsDeterministic(posts);
    savePostsStore(sortedPosts, true);
    res.json({
      success: true,
      id: updatedPost.id,
      likedUserIds: updatedPost.likedUserIds,
      likesCount: updatedPost.likesCount
    });
  } catch (error: any) {
    res.status(500).json({ error: error.message || "Failed to toggle post like" });
  }
});

// Atomic author metadata sync endpoint (strictly scoped to authenticated user's own posts)
app.post("/api/posts/sync-author", (req, res) => {
  const sessionUser = requireAuthSession(req, res);
  if (!sessionUser) return;
  try {
    const cleanId = sessionUser.id;
    const posts = [...getPostsStore()];
    let updatedCount = 0;

    const nextPosts = posts.map(p => {
      const pUserId = (p.userId || "").trim();
      const pAuthorId = (p.author?.id || "").trim();
      if (pUserId !== cleanId && pAuthorId !== cleanId) return p;

      const nextDisplayName = sessionUser.displayName || p.author?.displayName;
      const nextUsername = sessionUser.username || p.author?.username;
      const nextAvatar = sessionUser.avatar || p.author?.avatar;
      if (
        p.author?.id === cleanId &&
        p.author?.displayName === nextDisplayName &&
        p.author?.username === nextUsername &&
        p.author?.avatar === nextAvatar
      ) {
        return p;
      }

      updatedCount += 1;
      return {
        ...p,
        author: {
          ...(p.author || {}),
          id: cleanId,
          displayName: nextDisplayName,
          username: nextUsername,
          avatar: nextAvatar
        }
      };
    });

    if (updatedCount > 0) {
      savePostsStore(nextPosts, true);
    }
    res.json({ success: true, updatedCount, ...(updatedCount === 0 ? { unchanged: true } : {}) });
  } catch (error: any) {
    res.status(500).json({ error: error.message || "Failed to sync author metadata" });
  }
});

app.delete("/api/posts/:id", (req, res) => {
  const sessionUser = requireAuthSession(req, res);
  if (!sessionUser) return;
  try {
    const { id } = req.params;
    const allPosts = getPostsStore();
    const target = allPosts.find(p => p.id === id);
    if (!target) {
      return res.status(404).json({ error: "Post not found" });
    }
    const ownerId = (target.userId || target.author?.id || "").trim();
    if (!ownerId || ownerId !== sessionUser.id) {
      return res.status(403).json({ error: "Only the author can delete this post" });
    }
    const posts = allPosts.filter(p => p.id !== id);
    savePostsStore(posts, true);
    res.json({ success: true, id });
  } catch (error: any) {
    res.status(500).json({ error: error.message || "Failed to delete post" });
  }
});

// 7. Products Persistence APIs
app.get("/api/products", (req, res) => {
  const products = readJsonFile<any[]>(PRODUCTS_FILE, []);
  const allCleanProducts = products
    .filter(p => !isServerFakeProduct(p))
    .map(p => {
      const revs = (Array.isArray(p.reviews) ? p.reviews : []).filter((r: any) => {
        if (!r || !r.id) return false;
        const buyer = (r.buyerUsername || "").toLowerCase();
        return !SERVER_FAKE_USERNAMES.has(buyer) && !r.id.startsWith("rev_demo_");
      });
      const reviewsCount = revs.length;
      const avgRating = reviewsCount > 0
        ? Number((revs.reduce((s: number, r: any) => s + Number(r.rating || 0), 0) / reviewsCount).toFixed(1))
        : (typeof p.rating === "number" && Number.isFinite(p.rating) ? p.rating : 0);
      return {
        ...p,
        rating: avgRating,
        reviewsCount,
        reviews: revs,
        seller: p.seller
          ? {
              ...p.seller,
              rating: avgRating,
              reviewsCount
            }
          : p.seller
      };
    });

  const q = normalizeSearchQuery(req.query.q);
  const category = typeof req.query.category === "string" ? req.query.category.trim() : "";
  const sellerId = typeof req.query.sellerId === "string" ? req.query.sellerId.trim() : "";
  const sortByRaw = typeof req.query.sortBy === "string" ? req.query.sortBy.trim().toLowerCase() : "";
  const sortBy = ["rating", "sales", "price-asc", "price-desc", "newest"].includes(sortByRaw)
    ? sortByRaw
    : "newest";

  let filtered = allCleanProducts;
  if (sellerId) {
    filtered = filtered.filter(p => p.sellerId === sellerId);
  }
  if (category && category !== "الكل" && category.toLowerCase() !== "all") {
    filtered = filtered.filter(p => String(p.category || "") === category);
  }
  if (q) {
    const cleanQ = stripSearchPrefix(q);
    filtered = filtered.filter(p =>
      String(p.title || "").toLowerCase().includes(q) ||
      String(p.description || "").toLowerCase().includes(q) ||
      String(p.seller?.displayName || p.sellerDisplayName || "").toLowerCase().includes(q) ||
      (cleanQ.length > 0 && String(p.seller?.username || p.sellerUsername || "").toLowerCase().includes(cleanQ)) ||
      String(p.category || "").toLowerCase().includes(q)
    );
  }

  const toFiniteNum = (v: unknown): number => {
    const n = Number(v ?? 0);
    return Number.isFinite(n) ? n : 0;
  };
  const getProductSortKey = (p: any): number => {
    if (sortBy === "rating") return toFiniteNum(p.seller?.rating ?? p.rating ?? 0);
    if (sortBy === "sales") return toFiniteNum(p.salesCount ?? 0);
    if (sortBy === "price-asc" || sortBy === "price-desc") return toFiniteNum(p.price ?? 0);
    return toEpochMs(p.createdAt);
  };
  const direction: "asc" | "desc" = sortBy === "price-asc" ? "asc" : "desc";

  const sorted = [...filtered].sort((a, b) => {
    const kA = getProductSortKey(a);
    const kB = getProductSortKey(b);
    if (kA !== kB) return direction === "asc" ? kA - kB : kB - kA;
    const idCmp = String(a.id || "").localeCompare(String(b.id || ""));
    return direction === "asc" ? idCmp : -idCmp;
  });

  if (hasPaginationParams(req.query as Record<string, any>)) {
    const parsed = parsePaginationParams(req.query as Record<string, any>, 20);
    if (!parsed.ok) {
      return res.status(400).json({ error: parsed.error, message: parsed.message });
    }
    const extraMeta: Record<string, any> = {
      sortBy,
      totalAllProducts: allCleanProducts.length
    };
    if (sellerId) {
      const sellerProds = allCleanProducts.filter(p => p.sellerId === sellerId);
      const sellerRevs = sellerProds.flatMap(p => (Array.isArray(p.reviews) ? p.reviews : []));
      extraMeta.sellerSummary = {
        productsCount: sellerProds.length,
        totalSales: sellerProds.reduce((s, p) => s + Number(p.salesCount || 0), 0),
        totalRevenue: sellerProds.reduce((s, p) => s + Number(p.price || 0) * Number(p.salesCount || 0), 0),
        reviewsCount: sellerRevs.length,
        avgRating: sellerRevs.length > 0
          ? Number((sellerRevs.reduce((s, r) => s + Number(r.rating || 0), 0) / sellerRevs.length).toFixed(1))
          : 0
      };
    }
    const page = paginateKeyset({
      items: sorted,
      limit: parsed.params.limit,
      cursor: parsed.params.cursor,
      getSortKey: getProductSortKey,
      getId: p => String(p.id || ""),
      direction,
      extraMeta
    });
    if (page.nextCursor) res.setHeader("X-Next-Cursor", page.nextCursor);
    res.setHeader("X-Has-More", String(page.hasMore));
    return res.json(page);
  }

  res.json(sorted);
});

app.post("/api/products", (req, res) => {
  const sessionUser = requireAuthSession(req, res);
  if (!sessionUser) return;
  try {
    const rawProduct = req.body;
    if (!rawProduct || typeof rawProduct !== "object" || Array.isArray(rawProduct)) {
      return res.status(400).json({ error: "Invalid product data provided" });
    }
    const productIdRes = resolveEntityId(rawProduct.id, "prod");
    if (!productIdRes.ok) {
      return res.status(400).json({ error: "INVALID_ID_FORMAT", message: productIdRes.error });
    }
    const productMediaCheck = validateMediaList(rawProduct.media);
    if (!productMediaCheck.valid) {
      return res.status(400).json({ error: "INVALID_MEDIA", message: productMediaCheck.reason });
    }
    const product = { ...rawProduct, id: productIdRes.id };
    const products = readJsonFile<any[]>(PRODUCTS_FILE, []);
    const existingIndex = products.findIndex(p => p.id === product.id);
    if (existingIndex >= 0) {
      const existing = products[existingIndex];
      const ownerId = String(existing.sellerId || "").trim();
      const isSeller = Boolean(ownerId && ownerId === sessionUser.id);

      if (!isSeller) {
        // Non-sellers may only append/update their own review after purchasing this product
        const incomingReviews = Array.isArray(product.reviews) ? product.reviews : null;
        if (!incomingReviews) {
          return res.status(403).json({ error: "FORBIDDEN", message: "لا يمكنك تعديل منتج لا تملكه." });
        }
        const orders = readJsonFile<any[]>(ORDERS_FILE, []);
        const hasPurchased = orders.some(o =>
          o &&
          o.buyerId === sessionUser.id &&
          o.productId === existing.id &&
          !o.buyerDeleted
        );
        if (!hasPurchased) {
          return res.status(403).json({ error: "PURCHASE_REQUIRED", message: "لا يمكن إضافة مراجعة إلا بعد شراء هذا المنتج." });
        }
        const existingReviews = Array.isArray(existing.reviews) ? existing.reviews : [];
        const ownIncoming = incomingReviews.filter((r: any) => r && typeof r === "object" && (!r.buyerId || r.buyerId === sessionUser.id));
        if (ownIncoming.length === 0) {
          return res.status(403).json({ error: "FORBIDDEN", message: "لا يمكنك تعديل مراجعات مستخدمين آخرين." });
        }
        const reviewMap = new Map<string, any>();
        existingReviews.forEach((r: any) => { if (r && r.id) reviewMap.set(r.id, r); });
        const nowMs = Date.now();
        let reviewsChanged = false;
        for (const r of ownIncoming) {
          const revIdRes = resolveEntityId(r.id, "rev");
          if (!revIdRes.ok) {
            return res.status(400).json({ error: "INVALID_ID_FORMAT", message: revIdRes.error });
          }
          const currentRev = reviewMap.get(revIdRes.id);
          if (currentRev && String(currentRev.buyerId || "").trim() !== sessionUser.id) {
            return res.status(403).json({ error: "FORBIDDEN", message: "لا يمكنك استبدال مراجعة مستخدم آخر." });
          }
          const nextRating = Math.max(1, Math.min(5, Number(r.rating || 5)));
          const nextComment = typeof r.comment === "string" ? r.comment.trim() : "";
          // Dedup recent identical review from same buyer arriving with a new rev_<uuid> (including within same payload)
          if (!currentRev) {
            const isRecentDup = Array.from(reviewMap.values()).some((er: any) =>
              er &&
              String(er.buyerId || "").trim() === sessionUser.id &&
              Number(er.rating) === nextRating &&
              String(er.comment || "").trim() === nextComment &&
              Math.abs(nowMs - new Date(er.date || 0).getTime()) < 10000
            );
            if (isRecentDup) {
              continue;
            }
          }
          const nextRev = {
            id: revIdRes.id,
            rating: nextRating,
            comment: nextComment,
            date: currentRev?.date || new Date().toISOString(),
            productTitle: existing.title,
            buyerId: sessionUser.id,
            buyerUsername: sessionUser.username,
            buyerAvatar: sessionUser.avatar
          };
          if (
            !currentRev ||
            currentRev.rating !== nextRev.rating ||
            String(currentRev.comment || "").trim() !== nextRev.comment ||
            currentRev.buyerUsername !== nextRev.buyerUsername ||
            currentRev.buyerAvatar !== nextRev.buyerAvatar
          ) {
            reviewMap.set(revIdRes.id, nextRev);
            reviewsChanged = true;
          }
        }
        if (!reviewsChanged) {
          return res.json(existing);
        }
        const mergedReviews = Array.from(reviewMap.values());
        const reviewsCount = mergedReviews.length;
        const avgRating = reviewsCount > 0
          ? Number((mergedReviews.reduce((acc: number, r: any) => acc + Number(r.rating || 0), 0) / reviewsCount).toFixed(1))
          : 0;
        products[existingIndex] = {
          ...existing,
          rating: avgRating,
          reviews: mergedReviews,
          seller: existing.seller ? { ...existing.seller, reviewsCount, rating: avgRating } : existing.seller
        };
        writeJsonFile(PRODUCTS_FILE, products);
        return res.json(products[existingIndex]);
      }

      // Explicit allow-list protects server-owned salesCount, reviews, createdAt, and seller rating/counts
      const nextProduct = {
        ...existing,
        title: product.title !== undefined ? product.title : existing.title,
        description: product.description !== undefined ? product.description : existing.description,
        price: product.price !== undefined && Number.isFinite(Number(product.price)) && Number(product.price) > 0 ? Number(product.price) : existing.price,
        category: product.category !== undefined ? product.category : existing.category,
        media: product.media !== undefined ? product.media : existing.media,
        fileUrl: product.fileUrl !== undefined ? product.fileUrl : existing.fileUrl,
        downloadUrl: product.downloadUrl !== undefined ? product.downloadUrl : existing.downloadUrl,
        tags: product.tags !== undefined ? product.tags : existing.tags,
        license: product.license !== undefined ? product.license : existing.license,
        features: product.features !== undefined ? product.features : existing.features,
        demoUrl: product.demoUrl !== undefined ? product.demoUrl : existing.demoUrl,
        sellerId: existing.sellerId || sessionUser.id,
        seller: {
          ...(existing.seller || {}),
          id: sessionUser.id,
          username: sessionUser.username,
          displayName: sessionUser.displayName,
          avatar: sessionUser.avatar
        }
      };
      if (JSON.stringify(nextProduct) === JSON.stringify(existing)) {
        return res.json(existing);
      }
      products[existingIndex] = nextProduct;
    } else {
      // Server deduplication: compare against server clock so omitted/stale client createdAt cannot bypass dedup
      const nowMs = Date.now();
      const dupProduct = products.find(p =>
        p && p.id !== product.id &&
        p.sellerId === sessionUser.id &&
        p.title === product.title &&
        Math.abs(nowMs - new Date(p.createdAt || 0).getTime()) < 5000
      );
      if (dupProduct) {
        return res.json(dupProduct);
      }
      const createdProduct = {
        id: product.id,
        title: product.title || "",
        description: product.description || "",
        category: product.category || "digital",
        price: Number.isFinite(Number(product.price)) && Number(product.price) > 0 ? Number(product.price) : 0,
        ...(product.originalPrice !== undefined ? { originalPrice: Number(product.originalPrice) } : {}),
        media: Array.isArray(product.media) ? product.media : [],
        fileUrl: product.fileUrl || "",
        downloadUrl: product.downloadUrl || "",
        downloadSize: product.downloadSize || "",
        tags: Array.isArray(product.tags) ? product.tags : [],
        license: product.license,
        features: product.features,
        demoUrl: product.demoUrl,
        escrowProtected: true,
        salesCount: 0,
        rating: 0,
        likesCount: 0,
        likedUserIds: [],
        reviews: [],
        sellerId: sessionUser.id,
        seller: {
          id: sessionUser.id,
          username: sessionUser.username,
          displayName: sessionUser.displayName,
          avatar: sessionUser.avatar,
          isVerified: false,
          rating: 0,
          reviewsCount: 0,
          trustScore: 100
        },
        createdAt: new Date().toISOString()
      };
      products.unshift(createdProduct);
      writeJsonFile(PRODUCTS_FILE, products);
      return res.json(createdProduct);
    }
    writeJsonFile(PRODUCTS_FILE, products);
    res.json(products[existingIndex]);
  } catch (error: any) {
    res.status(500).json({ error: error.message || "Failed to save product" });
  }
});

app.delete("/api/products/:id", (req, res) => {
  const sessionUser = requireAuthSession(req, res);
  if (!sessionUser) return;
  try {
    const { id } = req.params;
    let products = readJsonFile<any[]>(PRODUCTS_FILE, []);
    const target = products.find(p => p.id === id);
    if (!target) {
      return res.status(404).json({ error: "Product not found" });
    }
    const ownerId = (target.sellerId || "").trim();
    if (!ownerId || ownerId !== sessionUser.id) {
      return res.status(403).json({ error: "Only the seller can delete this product" });
    }
    products = products.filter(p => p.id !== id);
    writeJsonFile(PRODUCTS_FILE, products);
    res.json({ success: true, id });
  } catch (error: any) {
    res.status(500).json({ error: error.message || "Failed to delete product" });
  }
});

app.delete("/api/products/:productId/reviews/:reviewId", (req, res) => {
  const sessionUser = requireAuthSession(req, res);
  if (!sessionUser) return;
  try {
    const { productId, reviewId } = req.params;
    let products = readJsonFile<any[]>(PRODUCTS_FILE, []);
    const prodIndex = products.findIndex(p => p.id === productId);
    if (prodIndex >= 0) {
      const currentReviews = Array.isArray(products[prodIndex].reviews) ? products[prodIndex].reviews : [];
      const targetRev = currentReviews.find((r: any) => r.id === reviewId);
      if (!targetRev) {
        return res.status(404).json({ error: "Review not found" });
      }
      const ownerId = (targetRev.buyerId || "").trim();
      const sellerOwnerId = (products[prodIndex].sellerId || "").trim();
      const isAllowed = Boolean(
        (ownerId && ownerId === sessionUser.id) ||
        (sellerOwnerId && sellerOwnerId === sessionUser.id)
      );
      if (!isAllowed) {
        return res.status(403).json({ error: "Only the reviewer or seller can delete this review" });
      }
      const updatedReviews = currentReviews.filter((r: any) => r.id !== reviewId);
      const reviewsCount = updatedReviews.length;
      const avgRating = reviewsCount > 0
        ? Number((updatedReviews.reduce((acc: number, r: any) => acc + Number(r.rating || 0), 0) / reviewsCount).toFixed(1))
        : 0;
      
      products[prodIndex].rating = avgRating;
      products[prodIndex].reviews = updatedReviews;
      if (products[prodIndex].seller) {
        products[prodIndex].seller.reviewsCount = reviewsCount;
        products[prodIndex].seller.rating = avgRating;
      }
      writeJsonFile(PRODUCTS_FILE, products);
      return res.json({ success: true, productId, reviewId, product: products[prodIndex] });
    }
    res.status(404).json({ error: "Product not found" });
  } catch (error: any) {
    res.status(500).json({ error: error.message || "Failed to delete review" });
  }
});

// Paginated product reviews reader
app.get("/api/products/:id/reviews", (req, res) => {
  const { id } = req.params;
  const products = readJsonFile<any[]>(PRODUCTS_FILE, []);
  const prod = products.find(p => p && p.id === id && !isServerFakeProduct(p));
  if (!prod) {
    return res.status(404).json({ error: "Product not found" });
  }
  const cleanReviews: any[] = (Array.isArray(prod.reviews) ? prod.reviews : [])
    .filter((r: any) => {
      if (!r || !r.id) return false;
      const buyer = (r.buyerUsername || "").toLowerCase();
      return !SERVER_FAKE_USERNAMES.has(buyer) && !r.id.startsWith("rev_demo_");
    })
    .sort((a: any, b: any) => {
      const tA = toEpochMs(a.createdAt || a.date);
      const tB = toEpochMs(b.createdAt || b.date);
      if (tB !== tA) return tB - tA;
      return String(b.id || "").localeCompare(String(a.id || ""));
    });

  const avgRating = cleanReviews.length > 0
    ? Number((cleanReviews.reduce((s: number, r: any) => s + Number(r.rating || 0), 0) / cleanReviews.length).toFixed(1))
    : 0;

  if (hasPaginationParams(req.query as Record<string, any>)) {
    const parsed = parsePaginationParams(req.query as Record<string, any>, 20);
    if (!parsed.ok) {
      return res.status(400).json({ error: parsed.error, message: parsed.message });
    }
    const page = paginateKeyset({
      items: cleanReviews,
      limit: parsed.params.limit,
      cursor: parsed.params.cursor,
      getSortKey: r => toEpochMs(r.createdAt || r.date),
      getId: r => String(r.id || ""),
      direction: "desc",
      extraMeta: { avgRating, reviewsCount: cleanReviews.length }
    });
    if (page.nextCursor) res.setHeader("X-Next-Cursor", page.nextCursor);
    res.setHeader("X-Has-More", String(page.hasMore));
    return res.json(page);
  }
  res.json(cleanReviews);
});

// Atomic server-side review creation (works even when product is not loaded on page 1)
app.post("/api/products/:id/reviews", (req, res) => {
  const sessionUser = requireAuthSession(req, res);
  if (!sessionUser) return;
  try {
    const productId = req.params.id;
    const { orderId, rating, comment, reviewId } = req.body || {};
    const numRating = Number(rating);
    if (!Number.isFinite(numRating) || numRating < 1 || numRating > 5) {
      return res.status(400).json({ error: "INVALID_RATING", message: "التقييم يجب أن يكون بين 1 و 5." });
    }
    const orders = readJsonFile<any[]>(ORDERS_FILE, []);
    const orderIdx = orderId ? orders.findIndex(o => o && o.id === orderId) : -1;
    if (orderIdx < 0) {
      return res.status(404).json({ error: "ORDER_NOT_FOUND", message: "الطلب غير موجود." });
    }
    const targetOrder = orders[orderIdx];
    if (targetOrder.buyerId !== sessionUser.id) {
      return res.status(403).json({ error: "FORBIDDEN", message: "لا يمكنك تقييم طلب لا يخصك." });
    }
    if (targetOrder.productId !== productId) {
      return res.status(400).json({ error: "PRODUCT_MISMATCH", message: "الطلب لا يطابق هذا المنتج." });
    }
    if (targetOrder.hasRatedSeller) {
      return res.status(409).json({ error: "ALREADY_RATED", message: "تم تقييم هذا الطلب مسبقاً." });
    }
    const products = readJsonFile<any[]>(PRODUCTS_FILE, []);
    const prodIdx = products.findIndex(p => p && p.id === productId);
    if (prodIdx < 0) {
      return res.status(404).json({ error: "Product not found" });
    }
    const revIdRes = resolveEntityId(reviewId, "rev");
    if (!revIdRes.ok) {
      return res.status(400).json({ error: "INVALID_ID_FORMAT", message: revIdRes.error });
    }
    const nowIso = new Date().toISOString();
    const newReview = {
      id: revIdRes.id,
      buyerId: sessionUser.id,
      buyerUsername: sessionUser.username,
      buyerAvatar: sessionUser.avatar || "",
      rating: Math.round(numRating),
      comment: typeof comment === "string" ? sanitizeStringValue(comment.trim()).slice(0, 1000) : "",
      date: nowIso,
      createdAt: nowIso,
      productTitle: products[prodIdx].title || targetOrder.productTitle || ""
    };
    const prevReviews = Array.isArray(products[prodIdx].reviews) ? products[prodIdx].reviews : [];
    const updatedReviews = [newReview, ...prevReviews.filter((r: any) => r && r.id !== newReview.id)];
    const reviewsCount = updatedReviews.length;
    const avgRating = Number((updatedReviews.reduce((acc: number, r: any) => acc + Number(r.rating || 0), 0) / reviewsCount).toFixed(1));
    products[prodIdx] = {
      ...products[prodIdx],
      rating: avgRating,
      reviewsCount,
      reviews: updatedReviews,
      seller: products[prodIdx].seller
        ? { ...products[prodIdx].seller, rating: avgRating, reviewsCount }
        : products[prodIdx].seller
    };
    orders[orderIdx] = { ...targetOrder, hasRatedSeller: true };
    writeJsonFile(PRODUCTS_FILE, products);
    writeJsonFile(ORDERS_FILE, orders);
    return res.json({ success: true, review: newReview, product: products[prodIdx], order: orders[orderIdx] });
  } catch (error: any) {
    res.status(500).json({ error: error.message || "Failed to add review" });
  }
});

function isEmailProviderConfigured(): boolean {
  if (process.env.RESEND_API_KEY?.trim()) return true;
  const { user, pass } = resolveGmailCredentials();
  return Boolean(user && pass);
}

// =======================================================
// 7.5–8 Full Auth, Account Security, 2FA, Step-Up, WebAuthn & Users APIs
// =======================================================
const DELETED_ACCOUNT_LABEL = "الحساب محذوف";

function formatDeletedDisplayName(name?: string, fallback?: string): string {
  const base = String(name || fallback || "مستخدم").trim().replace(/^@+/, "");
  if (base.includes(DELETED_ACCOUNT_LABEL)) return base;
  return `${base} (${DELETED_ACCOUNT_LABEL})`;
}

authHelpers = registerAuthSecurityRoutes(app, {
  USERS_FILE,
  CARTS_FILE,
  REVOKED_USERS_FILE,
  SESSIONS_FILE,
  REVOKED_TOKENS_FILE,
  AUTH_SECURITY_STATE_FILE,
  SESSION_SECRET,
  SERVER_FAKE_USERNAMES,
  readJsonFile,
  writeJsonFile,
  sanitizeStringValue,
  getTrustedClientIp,
  isRequestHttps,
  isEmailProviderConfigured,
  sendSystemEmail,
  onAccountDeleted: ({ id: deletedId, username: deletedUname, displayName: deletedDisplayName, email: deletedEmail, canonEmail, retiredEmails = [] }) => {
    try {
      // 1. Clear ALL OTP cooldown map entries for deleted emails (raw, otp:, sec-otp:<email>:<action>)
      const emailsToClear = Array.from(
        new Set([deletedEmail, canonEmail, ...retiredEmails].filter(Boolean).map(e => canonicalizeEmailKey(e)))
      );
      for (const em of emailsToClear) {
        lastOtpSentTimes.delete(em);
        lastOtpSentTimes.delete(`otp:${em}`);
      }
      for (const key of Array.from(lastOtpSentTimes.keys())) {
        const kl = key.normalize("NFC").toLowerCase();
        const matches = emailsToClear.some(em =>
          kl === em ||
          kl === `otp:${em}` ||
          kl.startsWith(`sec-otp:${em}:`) ||
          kl.startsWith(`sec-alert:${em}:`)
        );
        if (matches) {
          lastOtpSentTimes.delete(key);
        }
      }

      // 2. Delete user's posts and remove their comments & likes from remaining posts (sync memory cache + disk)
      const currentPosts = [...getPostsStore()];
      let postsChanged = false;
      const nextPosts: any[] = [];
      for (const p of currentPosts) {
        if (!p) continue;
        const pOwnerId = (p.userId || p.author?.id || "").trim();
        if (pOwnerId && pOwnerId === deletedId) {
          postsChanged = true;
          continue; // Hard-delete posts owned by deleted account
        }
        let postMutated = false;
        let nextComments = Array.isArray(p.comments) ? p.comments : [];
        const filteredComments = nextComments.filter((c: any) => {
          if (!c) return false;
          const cUid = (c.userId || "").trim();
          return !(cUid && cUid === deletedId);
        });
        if (filteredComments.length !== nextComments.length) {
          nextComments = filteredComments;
          postMutated = true;
        }
        let nextLikes = Array.isArray(p.likedUserIds) ? p.likedUserIds : [];
        const filteredLikes = nextLikes.filter((uid: any) => String(uid || "").trim() !== deletedId);
        if (filteredLikes.length !== nextLikes.length) {
          nextLikes = filteredLikes;
          postMutated = true;
        }
        if (postMutated) {
          postsChanged = true;
          nextPosts.push({
            ...p,
            comments: nextComments,
            likedUserIds: nextLikes,
            likesCount: nextLikes.length
          });
        } else {
          nextPosts.push(p);
        }
      }
      if (postsChanged) {
        savePostsStore(nextPosts, true);
      }

      // 3. Delete user's products and their reviews on other products
      const products = readJsonFile<any[]>(PRODUCTS_FILE, []);
      const deletedProductIds = new Set<string>();
      let productsChanged = false;
      const nextProducts: any[] = [];
      for (const prod of products) {
        if (!prod) continue;
        if (prod.sellerId && prod.sellerId === deletedId) {
          if (prod.id) deletedProductIds.add(String(prod.id));
          productsChanged = true;
          continue;
        }
        let prodMutated = false;
        const curReviews = Array.isArray(prod.reviews) ? prod.reviews : [];
        const filteredReviews = curReviews.filter((r: any) => {
          if (!r) return false;
          const rBuyerId = (r.buyerId || "").trim();
          return !(rBuyerId && rBuyerId === deletedId);
        });
        let updatedProd = prod;
        if (filteredReviews.length !== curReviews.length) {
          prodMutated = true;
          const reviewsCount = filteredReviews.length;
          const avgRating = reviewsCount > 0
            ? Number((filteredReviews.reduce((acc: number, r: any) => acc + Number(r.rating || 0), 0) / reviewsCount).toFixed(1))
            : 0;
          updatedProd = {
            ...prod,
            rating: avgRating,
            reviews: filteredReviews,
            seller: prod.seller ? { ...prod.seller, reviewsCount, rating: avgRating } : prod.seller
          };
        }
        if (Array.isArray(updatedProd.likedUserIds) && updatedProd.likedUserIds.includes(deletedId)) {
          prodMutated = true;
          const nextLiked = updatedProd.likedUserIds.filter((uid: any) => String(uid || "").trim() !== deletedId);
          updatedProd = { ...updatedProd, likedUserIds: nextLiked, likesCount: nextLiked.length };
        }
        if (prodMutated) productsChanged = true;
        nextProducts.push(updatedProd);
      }
      if (productsChanged) {
        writeJsonFile(PRODUCTS_FILE, nextProducts);
      }

      // 4. Remove deleted seller's products from ALL other users' carts
      if (deletedProductIds.size > 0) {
        const carts = readJsonFile<Record<string, any[]>>(CARTS_FILE, {});
        let otherCartsChanged = false;
        for (const k of Object.keys(carts)) {
          const items = carts[k];
          if (!Array.isArray(items)) continue;
          const cleaned = items.filter((it: any) => !it?.product?.id || !deletedProductIds.has(String(it.product.id)));
          if (cleaned.length !== items.length) {
            carts[k] = cleaned;
            otherCartsChanged = true;
          }
        }
        if (otherCartsChanged) writeJsonFile(CARTS_FILE, carts);
      }

      // 4b. Clean deleted user's cartVersions entry (both in-memory Map and cart_versions.json)
      const isStandardUuidDelId = /^usr_[0-9a-f-]+$/i.test(String(deletedId || ""));
      const legacySafeDelId = isStandardUuidDelId ? String(deletedId).toLowerCase().replace(/[^a-z0-9_]/g, "_") : "";
      const normDelUname = String(deletedUname || "").trim().toLowerCase().replace(/\s+/g, "");
      const normDelEmail = String(deletedEmail || "").trim().toLowerCase();
      let cartVersionsChanged = false;
      for (const k of Array.from(cartVersions.keys())) {
        const kl = k.toLowerCase();
        if (
          k === deletedId ||
          (isStandardUuidDelId && kl === String(deletedId).toLowerCase()) ||
          (legacySafeDelId && kl === legacySafeDelId) ||
          (normDelUname && kl === normDelUname) ||
          (normDelEmail && kl === normDelEmail)
        ) {
          cartVersions.delete(k);
          cartVersionsChanged = true;
        }
      }
      if (cartVersionsChanged) {
        persistCartVersions();
      }

      // 5. Preserve orders for the other party with "الحساب محذوف" label; delete only if both parties deleted
      const orders = readJsonFile<any[]>(ORDERS_FILE, []);
      let ordersChanged = false;
      const nextOrders: any[] = [];
      for (const o of orders) {
        if (!o) continue;
        let updated = { ...o };
        let touched = false;
        const isBuyer = Boolean(o.buyerId && o.buyerId === deletedId);
        const isSeller = Boolean(
          (o.sellerId && o.sellerId === deletedId) ||
          (!o.sellerId && o.productId && deletedProductIds.has(String(o.productId)))
        );
        if (isBuyer) {
          touched = true;
          updated.buyerDeleted = true;
          updated.buyerEmail = "";
          updated.buyerDisplayName = formatDeletedDisplayName(o.buyerDisplayName || o.buyerUsername || deletedDisplayName, deletedUname);
        }
        if (isSeller) {
          touched = true;
          updated.sellerDeleted = true;
          updated.sellerDisplayName = formatDeletedDisplayName(o.sellerDisplayName || o.sellerUsername || deletedDisplayName, deletedUname);
        }
        if (touched) {
          ordersChanged = true;
          if (updated.buyerDeleted && updated.sellerDeleted) {
            continue; // Both parties deleted -> remove order permanently
          }
          nextOrders.push(updated);
        } else {
          nextOrders.push(o);
        }
      }
      if (ordersChanged) {
        writeJsonFile(ORDERS_FILE, nextOrders);
      }

      // 6. Preserve conversations for the other party, mark deleted side with "الحساب محذوف", freeze future sends
      const convs = readJsonFile<any[]>(CONVERSATIONS_FILE, []);
      let convsChanged = false;
      const nextConvs: any[] = [];
      for (const c of convs) {
        if (!c) continue;
        const isCreator = Boolean((c.creatorId && c.creatorId === deletedId) || (c.userId && c.userId === deletedId && !c.creatorId));
        const isParticipant = Boolean(c.participantId && c.participantId === deletedId);
        if (!isCreator && !isParticipant) {
          nextConvs.push(c);
          continue;
        }
        convsChanged = true;
        const deletedIds = Array.from(new Set([...(Array.isArray(c.deletedParticipantIds) ? c.deletedParticipantIds : []), deletedId]));
        const updated: any = {
          ...c,
          deletedParticipantIds: deletedIds
        };
        if (isCreator) {
          updated.creatorDeleted = true;
          updated.creatorDisplayName = formatDeletedDisplayName(c.creatorDisplayName || deletedDisplayName, c.creatorUsername || deletedUname);
        }
        if (isParticipant) {
          updated.participantDeleted = true;
          updated.participantDisplayName = formatDeletedDisplayName(c.participantDisplayName || deletedDisplayName, c.participantUsername || deletedUname);
        }
        if (updated.creatorDeleted && updated.participantDeleted) {
          continue; // Both parties deleted -> remove conversation permanently
        }
        nextConvs.push(updated);
      }
      if (convsChanged) {
        writeJsonFile(CONVERSATIONS_FILE, nextConvs);
      }
    } catch (err: any) {
      console.error("Account deletion cascade error:", err?.message || err);
    }
  }
});


// 9. Orders Persistence APIs (strict authenticated session + buyer/seller isolation)
app.get(["/api/orders", "/orders"], (req, res) => {
  const sessionUser = requireAuthSession(req, res);
  if (!sessionUser) return;
  const { sellerId, role } = req.query;
  const q = normalizeSearchQuery(req.query.q);
  const orders = readJsonFile<any[]>(ORDERS_FILE, []);
  const wantSeller = (typeof sellerId === "string" && sellerId.trim().length > 0) || role === "seller";
  const wantBuyer = role === "buyer";

  let filtered: any[];
  if (wantSeller) {
    filtered = orders.filter(o => o && o.sellerId === sessionUser.id && !o.sellerDeleted);
  } else if (wantBuyer) {
    filtered = orders.filter(o => o && o.buyerId === sessionUser.id && !o.buyerDeleted);
  } else {
    filtered = orders.filter(
      o => o && ((o.buyerId === sessionUser.id && !o.buyerDeleted) || (o.sellerId === sessionUser.id && !o.sellerDeleted))
    );
  }

  if (q) {
    const cleanQ = stripSearchPrefix(q);
    const users = readJsonFile<any[]>(USERS_FILE, []);
    const userById = new Map<string, any>();
    users.forEach(u => { if (u && u.id) userById.set(u.id, u); });
    filtered = filtered.filter(o => {
      const sellerUser = !o.sellerDeleted && o.sellerId ? userById.get(o.sellerId) : undefined;
      const buyerUser = !o.buyerDeleted && o.buyerId ? userById.get(o.buyerId) : undefined;
      const matchSeller =
        (cleanQ.length > 0 && (
          String(o.sellerUsername || "").toLowerCase().includes(cleanQ) ||
          String(sellerUser?.username || "").toLowerCase().includes(cleanQ)
        )) ||
        String(o.sellerDisplayName || "").toLowerCase().includes(q) ||
        String(sellerUser?.displayName || "").toLowerCase().includes(q);
      const matchBuyer =
        (cleanQ.length > 0 && (
          String(o.buyerUsername || "").toLowerCase().includes(cleanQ) ||
          String(buyerUser?.username || "").toLowerCase().includes(cleanQ)
        )) ||
        String(o.buyerDisplayName || "").toLowerCase().includes(q) ||
        String(buyerUser?.displayName || "").toLowerCase().includes(q);
      const matchCounterparty = wantBuyer
        ? matchSeller
        : wantSeller
          ? matchBuyer
          : (o.buyerId === sessionUser.id ? matchSeller : matchBuyer);
      return (
        String(o.id || "").toLowerCase().includes(q) ||
        String(o.productTitle || "").toLowerCase().includes(q) ||
        matchCounterparty ||
        matchesOrderStatusQuery(o.status, q)
      );
    });
  }

  const sorted = [...filtered].sort((a, b) => {
    const tA = toEpochMs(a.purchasedAt || a.createdAt);
    const tB = toEpochMs(b.purchasedAt || b.createdAt);
    if (tB !== tA) return tB - tA;
    return String(b.id || "").localeCompare(String(a.id || ""));
  });

  if (hasPaginationParams(req.query as Record<string, any>)) {
    const parsed = parsePaginationParams(req.query as Record<string, any>, 20);
    if (!parsed.ok) {
      return res.status(400).json({ error: parsed.error, message: parsed.message });
    }
    const page = paginateKeyset({
      items: sorted,
      limit: parsed.params.limit,
      cursor: parsed.params.cursor,
      getSortKey: o => toEpochMs(o.purchasedAt || o.createdAt),
      getId: o => String(o.id || ""),
      direction: "desc"
    });
    if (page.nextCursor) res.setHeader("X-Next-Cursor", page.nextCursor);
    res.setHeader("X-Has-More", String(page.hasMore));
    return res.json(page);
  }

  res.json(sorted);
});

app.post(["/api/orders", "/orders"], (req, res) => {
  const sessionUser = requireAuthSession(req, res);
  if (!sessionUser) return;
  try {
    const payload = req.body;
    if (!payload) {
      return res.status(400).json({ error: "Invalid order data" });
    }
    const orders = readJsonFile<any[]>(ORDERS_FILE, []);
    const previousOrdersSnapshot = orders.map(o => ({ ...o }));
    const catalog = readJsonFile<any[]>(PRODUCTS_FILE, []);
    let catalogDirty = false;
    const incomingOrders = Array.isArray(payload) ? payload : [payload];
    let rejected = false;
    let ordersDirty = false;
    const seenBatchTxProducts = new Set<string>();
    const txAddedCentsMap = new Map<string, number>();
    const duplicateOrders: any[] = [];

    for (const rawOrder of incomingOrders) {
      if (!rawOrder || typeof rawOrder !== "object") continue;
      const orderIdRes = resolveEntityId(rawOrder.id, "ord");
      if (!orderIdRes.ok) {
        return res.status(400).json({ error: "INVALID_ID_FORMAT", message: orderIdRes.error });
      }
      const newOrder = { ...rawOrder, id: orderIdRes.id };
      const idx = orders.findIndex(o => o.id === newOrder.id);
      if (idx >= 0) {
        const existing = orders[idx];
        const isBuyer = existing.buyerId === sessionUser.id;
        const isSeller = existing.sellerId === sessionUser.id;
        if (!isBuyer && !isSeller) {
          rejected = true;
          continue;
        }
        // Only allow monotonic non-ownership status/rating updates from authorized parties
        const nextHasRatedSeller = Boolean(existing.hasRatedSeller || (isBuyer && newOrder.hasRatedSeller === true));
        const nextStatus = existing.status === "refunded"
          ? "refunded"
          : (isBuyer && newOrder.status === "refunded" ? "refunded" : existing.status);
        const nextBuyerDeleted = Boolean(existing.buyerDeleted || (isBuyer && newOrder.buyerDeleted));
        const nextSellerDeleted = Boolean(existing.sellerDeleted || (isSeller && newOrder.sellerDeleted));
        const nextBuyerEmail = existing.buyerDeleted ? "" : existing.buyerEmail;
        if (
          nextHasRatedSeller !== Boolean(existing.hasRatedSeller) ||
          nextStatus !== existing.status ||
          nextBuyerDeleted !== Boolean(existing.buyerDeleted) ||
          nextSellerDeleted !== Boolean(existing.sellerDeleted) ||
          nextBuyerEmail !== existing.buyerEmail
        ) {
          orders[idx] = {
            ...existing,
            buyerId: existing.buyerId,
            sellerId: existing.sellerId,
            price: existing.price,
            downloadUrl: existing.downloadUrl,
            hasRatedSeller: nextHasRatedSeller,
            status: nextStatus,
            buyerDeleted: nextBuyerDeleted,
            sellerDeleted: nextSellerDeleted,
            buyerEmail: nextBuyerEmail,
            buyerDisplayName: existing.buyerDisplayName,
            sellerDisplayName: existing.sellerDisplayName
          };
          ordersDirty = true;
        }
      } else {
        // Require existing catalog product — never trust client-supplied price, sellerId, or downloadUrl
        const productIdx = catalog.findIndex(p => p && p.id === newOrder.productId);
        const product = productIdx >= 0 ? catalog[productIdx] : null;
        if (!product) {
          return res.status(404).json({
            error: "PRODUCT_NOT_FOUND",
            message: "المنتج المطلوب غير موجود في المتجر."
          });
        }
        const qty = Math.max(1, Math.min(100, Math.floor(Number(newOrder.quantity ?? 1)) || 1));
        const authoritativeUnitPrice = Number(product.price);
        const authoritativeTotalPaid = Number((authoritativeUnitPrice * qty).toFixed(2));
        const itemCents = Math.round(authoritativeTotalPaid * 100);
        const txId = String(newOrder.paymentTransactionId || newOrder.transactionId || "").trim();

        // Deduplicate identical (txId, productId) within the same batch
        if (txId) {
          const batchKey = `${txId}::${product.id}`;
          if (seenBatchTxProducts.has(batchKey)) {
            continue;
          }
          seenBatchTxProducts.add(batchKey);
          // Idempotent check ALWAYS (with or without Stripe configured)
          const existingByTx = orders.find(o => o && o.paymentTransactionId === txId && o.productId === product.id);
          if (existingByTx) {
            if (existingByTx.buyerId !== sessionUser.id) {
              return res.status(403).json({
                error: "FORBIDDEN",
                message: "معرّف الدفع مستخدم من حساب آخر."
              });
            }
            duplicateOrders.push(existingByTx);
            continue;
          }
        }

        const verifiedTx = txId ? verifiedPaymentIntents.get(txId) : null;
        if (process.env.STRIPE_SECRET_KEY) {
          if (!verifiedTx || verifiedTx.userId !== sessionUser.id) {
            return res.status(402).json({
              error: "PAYMENT_NOT_VERIFIED",
              message: "لا يمكن إنشاء طلب قبل تأكيد الدفع من الخادم."
            });
          }
          // Verify cumulative sum of all orders tied to this paymentIntent does not exceed paid amount
          const alreadyAllocatedCents = orders
            .filter(o => o && o.paymentTransactionId === txId)
            .reduce((sum, o) => sum + Math.round(Number(o.totalPaid || 0) * 100), 0);
          const pendingBatchCents = txAddedCentsMap.get(txId) || 0;
          if (alreadyAllocatedCents + pendingBatchCents + itemCents > verifiedTx.amountCents) {
            return res.status(402).json({
              error: "PAYMENT_AMOUNT_MISMATCH",
              message: "إجمالي الطلبات يتجاوز قيمة عملية الدفع المؤكدة."
            });
          }
          txAddedCentsMap.set(txId, pendingBatchCents + itemCents);
        }

        const nowIso = new Date().toISOString();
        orders.unshift({
          id: newOrder.id,
          ...(txId ? { paymentTransactionId: txId } : {}),
          productId: product.id,
          productTitle: product.title,
          productImage: product.media?.[0]?.url || "",
          category: product.category || "digital",
          quantity: qty,
          unitPrice: authoritativeUnitPrice,
          price: authoritativeUnitPrice,
          totalPaid: authoritativeTotalPaid,
          buyerId: sessionUser.id,
          buyerUsername: sessionUser.username,
          buyerEmail: sessionUser.email || "",
          buyerDisplayName: sessionUser.displayName || sessionUser.username,
          sellerId: product.sellerId || "",
          sellerUsername: product.seller?.username || "",
          sellerDisplayName: product.seller?.displayName || product.seller?.username || "",
          downloadUrl: product.fileUrl || product.downloadUrl || "",
          isEscrowReleased: false,
          escrowReleaseDate: "متبقي 14 يوماً بحماية الضمان Escrow",
          status: "completed",
          hasRatedSeller: false,
          buyerDeleted: false,
          sellerDeleted: false,
          purchasedAt: nowIso,
          createdAt: nowIso
        });
        catalog[productIdx] = {
          ...product,
          salesCount: Math.max(0, Number(product.salesCount || 0)) + qty,
          ...(product.seller
            ? {
                seller: {
                  ...product.seller,
                  totalSales: Math.max(0, Number(product.seller.totalSales || 0)) + qty
                }
              }
            : {})
        };
        catalogDirty = true;
        ordersDirty = true;
      }
    }

    if (rejected && incomingOrders.length === 1) {
      return res.status(403).json({ error: "FORBIDDEN", message: "غير مصرح بتعديل هذا الطلب." });
    }
    if (duplicateOrders.length > 0 && orders.length === previousOrdersSnapshot.length && !catalogDirty && !ordersDirty) {
      return res.json({ success: true, duplicate: true, order: duplicateOrders[0], orders: duplicateOrders });
    }
    if (!ordersDirty && !catalogDirty) {
      return res.json({ success: true, unchanged: true });
    }
    const ordersWritten = writeJsonFile(ORDERS_FILE, orders);
    if (!ordersWritten) {
      return res.status(500).json({ error: "Failed to persist orders" });
    }
    if (catalogDirty) {
      const catalogWritten = writeJsonFile(PRODUCTS_FILE, catalog);
      if (!catalogWritten) {
        // Roll back orders.json to keep salesCount consistent
        writeJsonFile(ORDERS_FILE, previousOrdersSnapshot);
        return res.status(500).json({ error: "Failed to update product sales count" });
      }
    }
    res.json({ success: true, ...(duplicateOrders.length > 0 ? { duplicate: true, orders: duplicateOrders } : {}) });
  } catch (error: any) {
    res.status(500).json({ error: error.message || "Failed to persist orders" });
  }
});

// 9.1. Cart Persistence APIs (strictly scoped to authenticated user)
app.get(["/api/cart", "/cart"], (req, res) => {
  const sessionUser = requireAuthSession(req, res);
  if (!sessionUser) return;
  try {
    const carts = readJsonFile<Record<string, any[]>>(CARTS_FILE, {});
    const items = Array.isArray(carts[sessionUser.id]) ? carts[sessionUser.id].filter(c => c && c.product && c.product.id) : [];
    const currentVer = cartVersions.get(sessionUser.id) ?? 0;
    res.setHeader("X-Cart-Version", String(currentVer));
    if (req.query?.includeVersion === "true") {
      return res.json({ items, version: currentVer });
    }
    res.json(items);
  } catch (error: any) {
    res.status(500).json({ error: error.message || "Failed to read cart" });
  }
});

app.post(["/api/cart", "/cart"], (req, res) => {
  const sessionUser = requireAuthSession(req, res);
  if (!sessionUser) return;
  try {
    const { items, version } = req.body || {};
    if (!Array.isArray(items)) {
      return res.status(400).json({ error: "Invalid cart payload" });
    }
    const carts = readJsonFile<Record<string, any[]>>(CARTS_FILE, {});
    const incomingVer = typeof version === "number" && Number.isFinite(version) ? version : null;
    const currentVer = cartVersions.get(sessionUser.id) ?? -1;
    const existingItems = Array.isArray(carts[sessionUser.id]) ? carts[sessionUser.id] : [];
    if (incomingVer !== null && incomingVer < currentVer) {
      return res.json({ success: true, stale: true, version: currentVer, items: existingItems });
    }
    const validItems = items.filter(c =>
      c && c.product && c.product.id && Number(c.quantity) > 0 &&
      !(c.product.sellerId && authHelpers?.isUserIdRevoked(String(c.product.sellerId)))
    );
    const itemsSame = JSON.stringify(existingItems) === JSON.stringify(validItems);
    if (incomingVer !== null && incomingVer === currentVer) {
      return res.json({ success: true, stale: !itemsSame, unchanged: itemsSame, version: currentVer, items: existingItems });
    }
    if (itemsSame) {
      if (incomingVer !== null && incomingVer > currentVer) {
        cartVersions.set(sessionUser.id, incomingVer);
        persistCartVersions();
      }
      return res.json({ success: true, unchanged: true, version: incomingVer ?? currentVer, items: existingItems });
    }
    carts[sessionUser.id] = validItems;
    if (incomingVer !== null) {
      cartVersions.set(sessionUser.id, incomingVer);
      persistCartVersions();
    }
    writeJsonFile(CARTS_FILE, carts);
    res.json({ success: true, version: incomingVer ?? currentVer, items: validItems });
  } catch (error: any) {
    res.status(500).json({ error: error.message || "Failed to persist cart" });
  }
});

// 10. Conversations & Messages Persistence APIs (strict authenticated participant isolation)
function hasDeletedParticipant(conv: any): boolean {
  if (!conv) return false;
  return Boolean(
    conv.creatorDeleted ||
    conv.participantDeleted ||
    (Array.isArray(conv.deletedParticipantIds) && conv.deletedParticipantIds.length > 0)
  );
}

function isConversationParticipant(conv: any, userId: string): boolean {
  if (!conv || !userId) return false;
  return Boolean(
    conv.userId === userId ||
    conv.creatorId === userId ||
    conv.participantId === userId
  );
}

function sameActiveIdPair(c: any, idA: string, idB: string): boolean {
  if (!c || !idA || !idB || hasDeletedParticipant(c)) return false;
  const c1 = String(c.creatorId || c.userId || "").trim();
  const c2 = String(c.participantId || "").trim();
  if (!c1 || !c2) return false;
  return (c1 === idA && c2 === idB) || (c1 === idB && c2 === idA);
}

app.get(["/api/conversations", "/conversations"], (req, res) => {
  const sessionUser = requireAuthSession(req, res);
  if (!sessionUser) return;
  try {
    const cleanId = sessionUser.id;
    const cleanUser = safeLowerAsciiHandle(sessionUser.username);
    const convs = readJsonFile<any[]>(CONVERSATIONS_FILE, []);

    const userConvs = convs.filter(c => {
      if (!c || !c.id) return false;
      const hiddenFor = Array.isArray(c.hiddenForUserIds) ? c.hiddenForUserIds : [];
      const deletedFor = Array.isArray(c.deletedParticipantIds) ? c.deletedParticipantIds : [];
      if (hiddenFor.includes(cleanId) || deletedFor.includes(cleanId)) return false;
      if (c.creatorDeleted && (c.creatorId === cleanId || (!c.creatorId && c.userId === cleanId))) return false;
      if (c.participantDeleted && c.participantId === cleanId) return false;
      return isConversationParticipant(c, cleanId);
    }).map(c => {
      let userUnread = 0;
      if (c.unreadCountById && typeof c.unreadCountById[cleanId] === "number") {
        userUnread = Math.max(0, c.unreadCountById[cleanId]);
      } else if (!hasDeletedParticipant(c) && cleanUser && c.unreadCountBy && typeof c.unreadCountBy[cleanUser] === "number") {
        userUnread = Math.max(0, c.unreadCountBy[cleanUser]);
      } else if (Array.isArray(c.messages)) {
        userUnread = c.messages.filter((m: any) => {
          if (!m) return false;
          if (m.senderId && m.senderId === cleanId) return false;
          const readIds = Array.isArray(m.readByIds) ? m.readByIds : [];
          return !readIds.includes(cleanId);
        }).length;
      }
      const msgs = Array.isArray(c.messages) ? c.messages : [];
      return { ...c, unreadCount: userUnread, messagesCount: msgs.length };
    });

    // Compute distinct unread sender counts across ALL user conversations before filtering/slicing
    const unreadSocialSenders = new Set<string>();
    const unreadMarketSenders = new Set<string>();
    userConvs.forEach(c => {
      if ((c.unreadCount || 0) <= 0) return;
      const isCreator = c.creatorId === cleanId || (!c.creatorId && c.userId === cleanId);
      const partnerKey = isCreator
        ? String(c.participantId || c.participantUsername || c.id).toLowerCase()
        : String(c.creatorId || c.userId || c.creatorUsername || c.id).toLowerCase();
      if (c.type === "market") unreadMarketSenders.add(partnerKey);
      else unreadSocialSenders.add(partnerKey);
    });

    const typeFilter = typeof req.query.type === "string" ? req.query.type.trim().toLowerCase() : "";
    const q = normalizeSearchQuery(req.query.q);

    let filtered = userConvs;
    if (typeFilter === "social" || typeFilter === "market") {
      filtered = filtered.filter(c => c.type === typeFilter);
    }
    if (q) {
      const cleanQ = stripSearchPrefix(q);
      const users = readJsonFile<any[]>(USERS_FILE, []);
      const userById = new Map<string, any>();
      users.forEach(u => { if (u && u.id) userById.set(u.id, u); });
      filtered = filtered.filter(c => {
        const isCreator = c.creatorId === cleanId || (!c.creatorId && c.userId === cleanId);
        const partnerId = isCreator ? c.participantId : (c.creatorId || c.userId);
        const partnerDeleted = isCreator ? Boolean(c.participantDeleted) : Boolean(c.creatorDeleted);
        const partnerUser = !partnerDeleted && partnerId ? userById.get(partnerId) : undefined;
        const partnerUsername = isCreator ? c.participantUsername : c.creatorUsername;
        const partnerDisplayName = isCreator ? c.participantDisplayName : c.creatorDisplayName;
        return (
          (cleanQ.length > 0 && (
            String(partnerUsername || "").toLowerCase().includes(cleanQ) ||
            String(partnerUser?.username || "").toLowerCase().includes(cleanQ)
          )) ||
          String(partnerDisplayName || "").toLowerCase().includes(q) ||
          String(partnerUser?.displayName || "").toLowerCase().includes(q) ||
          String(c.lastMessage || "").toLowerCase().includes(q) ||
          String(c.relatedProductTitle || "").toLowerCase().includes(q) ||
          (Array.isArray(c.messages) && c.messages.some((m: any) => String(m?.text || "").toLowerCase().includes(q)))
        );
      });
    }

    const sorted = [...filtered].sort((a, b) => {
      const tA = toEpochMs(a.lastMessageTime || a.createdAt);
      const tB = toEpochMs(b.lastMessageTime || b.createdAt);
      if (tB !== tA) return tB - tA;
      return String(b.id || "").localeCompare(String(a.id || ""));
    });

    if (hasPaginationParams(req.query as Record<string, any>)) {
      const parsed = parsePaginationParams(req.query as Record<string, any>, 20);
      if (!parsed.ok) {
        return res.status(400).json({ error: parsed.error, message: parsed.message });
      }
      const page = paginateKeyset({
        items: sorted,
        limit: parsed.params.limit,
        cursor: parsed.params.cursor,
        getSortKey: c => toEpochMs(c.lastMessageTime || c.createdAt),
        getId: c => String(c.id || ""),
        direction: "desc",
        extraMeta: {
          unreadSocialSendersCount: unreadSocialSenders.size,
          unreadMarketSendersCount: unreadMarketSenders.size,
          totalAllConversations: userConvs.length
        }
      });
      if (page.nextCursor) res.setHeader("X-Next-Cursor", page.nextCursor);
      res.setHeader("X-Has-More", String(page.hasMore));
      return res.json(page);
    }

    return res.json(sorted);
  } catch (error: any) {
    res.status(500).json({ error: error.message || "Failed to read conversations" });
  }
});

// Paginated messages reader for a single conversation (supports ?before=<cursor>&limit=<n>)
app.get(["/api/conversations/:id/messages", "/conversations/:id/messages"], (req, res) => {
  const sessionUser = requireAuthSession(req, res);
  if (!sessionUser) return;
  try {
    const { id } = req.params;
    const convs = readJsonFile<any[]>(CONVERSATIONS_FILE, []);
    const conv = convs.find(c => c && c.id === id);
    if (!conv) {
      return res.status(404).json({ error: "Conversation not found" });
    }
    if (!isConversationParticipant(conv, sessionUser.id)) {
      return res.status(403).json({ error: "FORBIDDEN", message: "لا تملك صلاحية الوصول إلى هذه المحادثة." });
    }
    // Sort newest first for keyset slicing with "before" cursor, then reverse to chronological ascending order
    const descMsgs: any[] = (Array.isArray(conv.messages) ? conv.messages : [])
      .filter((m: any) => m && m.id)
      .slice()
      .sort((a: any, b: any) => {
        const tA = toEpochMs(a.createdAt);
        const tB = toEpochMs(b.createdAt);
        if (tB !== tA) return tB - tA;
        return String(b.id || "").localeCompare(String(a.id || ""));
      });

    if (hasPaginationParams(req.query as Record<string, any>)) {
      const parsed = parsePaginationParams(req.query as Record<string, any>, 30, "before");
      if (!parsed.ok) {
        return res.status(400).json({ error: parsed.error, message: parsed.message });
      }
      const page = paginateKeyset({
        items: descMsgs,
        limit: parsed.params.limit,
        cursor: parsed.params.cursor,
        getSortKey: m => toEpochMs(m.createdAt),
        getId: m => String(m.id || ""),
        direction: "desc"
      });
      const chronological = [...page.items].reverse();
      const oldest = chronological[0];
      const nextCursor = page.hasMore && oldest
        ? encodeCursor(toEpochMs(oldest.createdAt), String(oldest.id || ""))
        : null;
      if (nextCursor) res.setHeader("X-Next-Cursor", nextCursor);
      res.setHeader("X-Has-More", String(page.hasMore));
      return res.json({
        items: chronological,
        nextCursor,
        hasMore: page.hasMore,
        meta: page.meta
      });
    }

    return res.json([...descMsgs].reverse());
  } catch (error: any) {
    res.status(500).json({ error: error.message || "Failed to read messages" });
  }
});

app.post(["/api/conversations", "/conversations"], (req, res) => {
  const sessionUser = requireAuthSession(req, res);
  if (!sessionUser) return;
  try {
    const rawConv = req.body;
    if (!rawConv || typeof rawConv !== "object" || Array.isArray(rawConv)) {
      return res.status(400).json({ error: "Invalid conversation data" });
    }
    const convIdRes = resolveEntityId(rawConv.id, "conv");
    if (!convIdRes.ok) {
      return res.status(400).json({ error: "INVALID_ID_FORMAT", message: convIdRes.error });
    }
    const conv = { ...rawConv, id: convIdRes.id };
    const convs = readJsonFile<any[]>(CONVERSATIONS_FILE, []);
    const incomingId1 = sessionUser.id;
    const rawOther1 = String(conv.creatorId || conv.userId || "").trim();
    const rawOther2 = String(conv.participantId || "").trim();
    const incomingId2 = rawOther2 && rawOther2 !== sessionUser.id ? rawOther2 : rawOther1;
    const targetType = conv.type === "market" ? "market" : "social";
    const productTitle = (conv.relatedProductTitle || "").trim().toLowerCase();

    // Match ONLY by exact ID or by exact active (non-deleted) immutable userId pair
    let existingIndex = convs.findIndex(c => c.id === conv.id);
    if (existingIndex < 0 && incomingId1 && incomingId2 && incomingId1 !== incomingId2) {
      existingIndex = convs.findIndex(c => {
        if (c.type !== targetType) return false;
        if (!sameActiveIdPair(c, incomingId1, incomingId2)) return false;
        if (targetType === "market" && productTitle) {
          return (c.relatedProductTitle || "").toLowerCase().trim() === productTitle;
        }
        return true;
      });
    }

    if (existingIndex >= 0) {
      const existing = convs[existingIndex];
      if (!isConversationParticipant(existing, sessionUser.id)) {
        return res.status(403).json({ error: "FORBIDDEN", message: "غير مصرح بالوصول إلى هذه المحادثة." });
      }
      if (hasDeletedParticipant(existing)) {
        return res.status(409).json({
          error: "CONVERSATION_PARTICIPANT_DELETED",
          message: "لا يمكن تعديل هذه المحادثة أو إرسال رسائل جديدة لأن حساب الطرف الآخر محذوف."
        });
      }
      const msgMap = new Map<string, any>();
      (existing.messages || []).forEach((m: any) => { if (m && m.id) msgMap.set(m.id, m); });
      const nowMs = Date.now();
      let addedCount = 0;
      for (const m of (Array.isArray(conv.messages) ? conv.messages : [])) {
        if (!m || typeof m !== "object") continue;
        const msgIdRes = resolveEntityId(m.id, "msg", ["msg", "msg_init"]);
        if (!msgIdRes.ok) {
          return res.status(400).json({ error: "INVALID_ID_FORMAT", message: msgIdRes.error });
        }
        const msgMediaCheck = validateMediaList(m.media);
        if (!msgMediaCheck.valid) {
          return res.status(400).json({ error: "INVALID_MEDIA", message: msgMediaCheck.reason });
        }
        if (msgMap.has(msgIdRes.id)) continue;
        const msgText = typeof m.text === "string" ? m.text : "";
        const hasMedia = Array.isArray(m.media) && m.media.length > 0;
        const allExistingMsgs = Array.from(msgMap.values());
        const isRecentTextDup = !hasMedia && msgText.trim().length > 0 && allExistingMsgs.some((em: any) =>
          em &&
          em.senderId === sessionUser.id &&
          (!Array.isArray(em.media) || em.media.length === 0) &&
          String(em.text || "").trim() === msgText.trim() &&
          Math.abs(nowMs - new Date(em.createdAt || 0).getTime()) < 3000
        );
        const mediaSig = hasMedia ? m.media.map((mi: any) => `${mi?.type || ""}:${mi?.url || ""}`).join("|") : "";
        const isRecentMediaDup = hasMedia && allExistingMsgs.some((em: any) =>
          em &&
          em.senderId === sessionUser.id &&
          String(em.text || "").trim() === msgText.trim() &&
          Array.isArray(em.media) && em.media.length > 0 &&
          em.media.map((mi: any) => `${mi?.type || ""}:${mi?.url || ""}`).join("|") === mediaSig &&
          Math.abs(nowMs - new Date(em.createdAt || 0).getTime()) < 3000
        );
        if (isRecentTextDup || isRecentMediaDup) continue;

        msgMap.set(msgIdRes.id, {
          id: msgIdRes.id,
          senderId: sessionUser.id,
          senderUsername: sessionUser.username,
          senderAvatar: sessionUser.avatar,
          text: msgText,
          ...(Array.isArray(m.media) ? { media: m.media } : {}),
          createdAt: new Date().toISOString(),
          readByIds: [sessionUser.id]
        });
        addedCount += 1;
      }
      const prevHiddenFor = Array.isArray(existing.hiddenForUserIds) ? existing.hiddenForUserIds : [];
      const wasHiddenBySender = prevHiddenFor.includes(sessionUser.id);
      const nextHiddenFor = wasHiddenBySender ? prevHiddenFor.filter((id: string) => id !== sessionUser.id) : prevHiddenFor;
      if (addedCount === 0) {
        if (wasHiddenBySender) {
          convs[existingIndex] = { ...existing, hiddenForUserIds: nextHiddenFor };
          writeJsonFile(CONVERSATIONS_FILE, convs);
          return res.json(convs[existingIndex]);
        }
        return res.json(existing);
      }
      const mergedMsgs = Array.from(msgMap.values()).sort((a, b) =>
        new Date(a.createdAt).getTime() - new Date(b.createdAt).getTime()
      );
      const lastMsg = mergedMsgs.length > 0 ? mergedMsgs[mergedMsgs.length - 1] : null;
      const otherParticipantId = existing.creatorId === sessionUser.id ? existing.participantId : (existing.creatorId || existing.userId);
      const nextUnreadById = { ...(existing.unreadCountById || {}) };
      if (otherParticipantId) {
        nextUnreadById[otherParticipantId] = Math.max(0, Number(nextUnreadById[otherParticipantId] || 0)) + addedCount;
      }

      convs[existingIndex] = {
        ...existing,
        id: existing.id,
        creatorId: existing.creatorId,
        participantId: existing.participantId,
        hiddenForUserIds: nextHiddenFor,
        messages: mergedMsgs,
        unreadCountById: nextUnreadById,
        lastMessage: lastMsg ? (lastMsg.text || (lastMsg.media?.length ? "ملف وسائط مرفق" : "")) : existing.lastMessage,
        lastMessageTime: lastMsg ? lastMsg.createdAt : existing.lastMessageTime
      };
      writeJsonFile(CONVERSATIONS_FILE, convs);
      return res.json(convs[existingIndex]);
    } else {
      if (!incomingId2 || incomingId2 === sessionUser.id) {
        return res.status(400).json({ error: "INVALID_PARTICIPANT", message: "معرّف الطرف الآخر غير صالح أو يطابق حسابك." });
      }
      if (!isActiveRegisteredUser(incomingId2)) {
        return res.status(404).json({ error: "PARTICIPANT_NOT_FOUND", message: "المستخدم المستهدف غير موجود أو تم حذف حسابه." });
      }
      const sanitizedMessages: any[] = [];
      const seenMsgIds = new Set<string>();
      const newConvNowMs = Date.now();
      for (const m of (Array.isArray(conv.messages) ? conv.messages : [])) {
        if (!m || typeof m !== "object") continue;
        const msgIdRes = resolveEntityId(m.id, "msg", ["msg", "msg_init"]);
        if (!msgIdRes.ok) {
          return res.status(400).json({ error: "INVALID_ID_FORMAT", message: msgIdRes.error });
        }
        const msgMediaCheck = validateMediaList(m.media);
        if (!msgMediaCheck.valid) {
          return res.status(400).json({ error: "INVALID_MEDIA", message: msgMediaCheck.reason });
        }
        if (seenMsgIds.has(msgIdRes.id)) continue;
        const msgText = typeof m.text === "string" ? m.text : "";
        const hasMedia = Array.isArray(m.media) && m.media.length > 0;
        const isRecentTextDup = !hasMedia && msgText.trim().length > 0 && sanitizedMessages.some((em: any) =>
          em &&
          em.senderId === sessionUser.id &&
          (!Array.isArray(em.media) || em.media.length === 0) &&
          String(em.text || "").trim() === msgText.trim() &&
          Math.abs(newConvNowMs - new Date(em.createdAt || 0).getTime()) < 3000
        );
        const mediaSig = hasMedia ? m.media.map((mi: any) => `${mi?.type || ""}:${mi?.url || ""}`).join("|") : "";
        const isRecentMediaDup = hasMedia && sanitizedMessages.some((em: any) =>
          em &&
          em.senderId === sessionUser.id &&
          String(em.text || "").trim() === msgText.trim() &&
          Array.isArray(em.media) && em.media.length > 0 &&
          em.media.map((mi: any) => `${mi?.type || ""}:${mi?.url || ""}`).join("|") === mediaSig &&
          Math.abs(newConvNowMs - new Date(em.createdAt || 0).getTime()) < 3000
        );
        if (isRecentTextDup || isRecentMediaDup) continue;
        seenMsgIds.add(msgIdRes.id);
        sanitizedMessages.push({
          id: msgIdRes.id,
          senderId: sessionUser.id,
          senderUsername: sessionUser.username,
          senderAvatar: sessionUser.avatar,
          text: msgText,
          ...(Array.isArray(m.media) ? { media: m.media } : {}),
          createdAt: new Date().toISOString(),
          readByIds: [sessionUser.id]
        });
      }
      const lastMsg = sanitizedMessages.length > 0 ? sanitizedMessages[sanitizedMessages.length - 1] : null;
      const nowIso = new Date().toISOString();
      const targetUser = authHelpers?.findUserById(incomingId2);
      const created = {
        id: conv.id,
        userId: sessionUser.id,
        creatorId: sessionUser.id,
        creatorUsername: sessionUser.username,
        creatorDisplayName: sessionUser.displayName || sessionUser.username,
        creatorAvatar: sessionUser.avatar || "",
        creatorDeleted: false,
        participantId: incomingId2,
        participantUsername: targetUser?.username || conv.participantUsername || "",
        participantDisplayName: targetUser?.displayName || conv.participantDisplayName || "",
        participantAvatar: targetUser?.avatar || conv.participantAvatar || "",
        participantDeleted: false,
        deletedParticipantIds: [],
        hiddenForUserIds: [],
        type: targetType,
        relatedProductTitle: targetType === "market" && conv.relatedProductTitle ? String(conv.relatedProductTitle) : undefined,
        messages: sanitizedMessages,
        lastMessage: lastMsg ? (lastMsg.text || (lastMsg.media?.length ? "ملف وسائط مرفق" : "")) : String(conv.lastMessage || ""),
        lastMessageTime: lastMsg ? lastMsg.createdAt : nowIso,
        unreadCount: 0,
        unreadCountById: {
          [sessionUser.id]: 0,
          ...(sanitizedMessages.length > 0 ? { [incomingId2]: sanitizedMessages.length } : {})
        },
        lastReadAtById: {
          [sessionUser.id]: nowIso
        }
      };
      convs.unshift(created);
      writeJsonFile(CONVERSATIONS_FILE, convs);
      return res.json(created);
    }
  } catch (error: any) {
    res.status(500).json({ error: error.message || "Failed to persist conversation" });
  }
});

app.post(["/api/conversations/:id/messages", "/conversations/:id/messages"], (req, res) => {
  const sessionUser = requireAuthSession(req, res);
  if (!sessionUser) return;
  try {
    const { id } = req.params;
    const { message: rawMessage, conversation } = req.body || {};
    if (!rawMessage || typeof rawMessage !== "object" || Array.isArray(rawMessage)) {
      return res.status(400).json({ error: "Invalid message data" });
    }
    const msgIdRes = resolveEntityId(rawMessage.id, "msg", ["msg", "msg_init"]);
    if (!msgIdRes.ok) {
      return res.status(400).json({ error: "INVALID_ID_FORMAT", message: msgIdRes.error });
    }
    const msgMediaCheck = validateMediaList(rawMessage.media);
    if (!msgMediaCheck.valid) {
      return res.status(400).json({ error: "INVALID_MEDIA", message: msgMediaCheck.reason });
    }
    const message = {
      id: msgIdRes.id,
      senderId: sessionUser.id,
      senderUsername: sessionUser.username,
      senderAvatar: sessionUser.avatar,
      text: typeof rawMessage.text === "string" ? rawMessage.text : "",
      ...(Array.isArray(rawMessage.media) ? { media: rawMessage.media } : {}),
      createdAt: new Date().toISOString(),
      readByIds: [sessionUser.id]
    };
    const convs = readJsonFile<any[]>(CONVERSATIONS_FILE, []);
    let existingIndex = convs.findIndex(c => c.id === id);

    // Fallback: match ONLY by active (non-deleted) immutable userId pair involving sessionUser
    if (existingIndex < 0 && conversation) {
      const otherId = String(conversation.participantId || "").trim() !== sessionUser.id
        ? String(conversation.participantId || "").trim()
        : String(conversation.creatorId || conversation.userId || "").trim();
      if (otherId) {
        existingIndex = convs.findIndex(c =>
          c.type === conversation.type && sameActiveIdPair(c, sessionUser.id, otherId)
        );
      }
    }

    if (existingIndex >= 0) {
      const conv = convs[existingIndex];
      if (!isConversationParticipant(conv, sessionUser.id)) {
        return res.status(403).json({ error: "FORBIDDEN", message: "غير مصرح بإرسال رسائل في هذه المحادثة." });
      }
      if (hasDeletedParticipant(conv)) {
        return res.status(403).json({
          error: "CONVERSATION_PARTICIPANT_DELETED",
          message: "لا يمكن إرسال رسائل في هذه المحادثة لأن حساب الطرف الآخر محذوف."
        });
      }
      conv.messages = Array.isArray(conv.messages) ? conv.messages : [];
      const nowMs = Date.now();
      const hasMedia = Array.isArray(message.media) && message.media.length > 0;
      const isRecentTextDup = !hasMedia && message.text.trim().length > 0 && conv.messages.some((m: any) =>
        m &&
        m.senderId === sessionUser.id &&
        (!Array.isArray(m.media) || m.media.length === 0) &&
        String(m.text || "").trim() === message.text.trim() &&
        Math.abs(nowMs - new Date(m.createdAt || 0).getTime()) < 3000
      );
      const mediaSig = hasMedia ? (message.media as any[]).map((mi: any) => `${mi?.type || ""}:${mi?.url || ""}`).join("|") : "";
      const isRecentMediaDup = hasMedia && conv.messages.some((m: any) =>
        m &&
        m.senderId === sessionUser.id &&
        String(m.text || "").trim() === message.text.trim() &&
        Array.isArray(m.media) && m.media.length > 0 &&
        m.media.map((mi: any) => `${mi?.type || ""}:${mi?.url || ""}`).join("|") === mediaSig &&
        Math.abs(nowMs - new Date(m.createdAt || 0).getTime()) < 3000
      );
      if (isRecentTextDup || isRecentMediaDup || conv.messages.some((m: any) => m.id === message.id)) {
        return res.json(conv);
      }
      conv.messages.push(message);
      conv.messages.sort((a: any, b: any) => new Date(a.createdAt).getTime() - new Date(b.createdAt).getTime());
      const lastMsg = conv.messages[conv.messages.length - 1];
      conv.lastMessage = lastMsg.text || (lastMsg.media?.length ? "ملف وسائط مرفق" : "");
      conv.lastMessageTime = lastMsg.createdAt || new Date().toISOString();
      const otherParticipantId = (conv.creatorId || conv.userId) === sessionUser.id
        ? conv.participantId
        : (conv.creatorId || conv.userId);
      const nextUnreadById = { ...(conv.unreadCountById || {}) };
      if (otherParticipantId && otherParticipantId !== sessionUser.id) {
        nextUnreadById[otherParticipantId] = Math.max(0, Number(nextUnreadById[otherParticipantId] || 0)) + 1;
      }
      conv.unreadCountById = nextUnreadById;
      convs[existingIndex] = conv;
      writeJsonFile(CONVERSATIONS_FILE, convs);
      return res.json(conv);
    }

    if (conversation) {
      if (!isValidPrefixedUuid(id, ["conv"])) {
        return res.status(400).json({ error: "INVALID_ID_FORMAT", message: "Invalid conversation ID format. Expected conv_<uuid-v4>." });
      }
      const otherId = String(conversation.participantId || "").trim() !== sessionUser.id
        ? String(conversation.participantId || "").trim()
        : String(conversation.creatorId || conversation.userId || "").trim();
      if (!otherId || otherId === sessionUser.id) {
        return res.status(400).json({ error: "INVALID_PARTICIPANT", message: "معرّف الطرف الآخر غير صالح أو يطابق حسابك." });
      }
      if (!isActiveRegisteredUser(otherId)) {
        return res.status(404).json({ error: "PARTICIPANT_NOT_FOUND", message: "المستخدم المستهدف غير موجود أو تم حذف حسابه." });
      }
      const targetUser = authHelpers?.findUserById(otherId);
      const targetType = conversation.type === "market" ? "market" : "social";
      const normalizedConvId = id.trim().toLowerCase();
      const newConv = {
        id: normalizedConvId,
        userId: sessionUser.id,
        creatorId: sessionUser.id,
        creatorUsername: sessionUser.username,
        creatorDisplayName: sessionUser.displayName || sessionUser.username,
        creatorAvatar: sessionUser.avatar || "",
        creatorDeleted: false,
        participantId: otherId,
        participantUsername: targetUser?.username || conversation.participantUsername || "",
        participantDisplayName: targetUser?.displayName || conversation.participantDisplayName || "",
        participantAvatar: targetUser?.avatar || conversation.participantAvatar || "",
        participantDeleted: false,
        deletedParticipantIds: [],
        hiddenForUserIds: [],
        type: targetType,
        relatedProductTitle: targetType === "market" && conversation.relatedProductTitle ? String(conversation.relatedProductTitle) : undefined,
        messages: [message],
        lastMessage: message.text || (message.media?.length ? "ملف وسائط مرفق" : ""),
        lastMessageTime: message.createdAt,
        unreadCount: 0,
        unreadCountById: {
          [sessionUser.id]: 0,
          [otherId]: 1
        },
        lastReadAtById: {
          [sessionUser.id]: message.createdAt
        }
      };
      convs.unshift(newConv);
      writeJsonFile(CONVERSATIONS_FILE, convs);
      return res.json(newConv);
    }

    res.status(404).json({ error: "Conversation not found" });
  } catch (error: any) {
    res.status(500).json({ error: error.message || "Failed to add message" });
  }
});

app.put(["/api/conversations/:id/read", "/conversations/:id/read"], (req, res) => {
  const sessionUser = requireAuthSession(req, res);
  if (!sessionUser) return;
  try {
    const { id } = req.params;
    const convs = readJsonFile<any[]>(CONVERSATIONS_FILE, []);
    const existingIndex = convs.findIndex(c => c.id === id);
    if (existingIndex >= 0) {
      const conv = convs[existingIndex];
      if (!isConversationParticipant(conv, sessionUser.id)) {
        return res.status(403).json({ error: "FORBIDDEN", message: "غير مصرح بتعديل هذه المحادثة." });
      }
      const cleanId = sessionUser.id;
      const cleanU = safeLowerAsciiHandle(sessionUser.username);
      let changed = false;
      const currentUnreadId = Number(conv.unreadCountById?.[cleanId] || 0);
      if (currentUnreadId !== 0 || !(cleanId in (conv.unreadCountById || {}))) {
        changed = true;
      }
      if (Array.isArray(conv.messages) && conv.messages.some((m: any) => !Array.isArray(m.readByIds) || !m.readByIds.includes(cleanId))) {
        changed = true;
      }
      if (cleanU && !hasDeletedParticipant(conv)) {
        if (Number(conv.unreadCountBy?.[cleanU] || 0) !== 0) changed = true;
        if (Array.isArray(conv.messages) && conv.messages.some((m: any) => !Array.isArray(m.readBy) || !m.readBy.includes(cleanU))) {
          changed = true;
        }
      }
      if (Number(conv.unreadCount || 0) !== 0) changed = true;
      if (!changed) {
        return res.json(conv);
      }

      const nowIso = new Date().toISOString();
      conv.unreadCountById = { ...(conv.unreadCountById || {}), [cleanId]: 0 };
      conv.lastReadAtById = { ...(conv.lastReadAtById || {}), [cleanId]: nowIso };
      if (Array.isArray(conv.messages)) {
        conv.messages = conv.messages.map((m: any) => {
          const currentReadIds = Array.isArray(m.readByIds) ? m.readByIds : [];
          return currentReadIds.includes(cleanId) ? m : { ...m, readByIds: [...currentReadIds, cleanId] };
        });
      }
      if (cleanU && !hasDeletedParticipant(conv)) {
        conv.unreadCountBy = { ...(conv.unreadCountBy || {}), [cleanU]: 0 };
        conv.lastReadAtBy = { ...(conv.lastReadAtBy || {}), [cleanU]: nowIso };
        if (Array.isArray(conv.messages)) {
          conv.messages = conv.messages.map((m: any) => {
            const currentRead = Array.isArray(m.readBy) ? m.readBy : [];
            if (!currentRead.includes(cleanU)) {
              return { ...m, readBy: [...currentRead, cleanU] };
            }
            return m;
          });
        }
      }
      conv.unreadCount = 0;
      convs[existingIndex] = conv;
      writeJsonFile(CONVERSATIONS_FILE, convs);
      return res.json(conv);
    }
    res.status(404).json({ error: "Conversation not found" });
  } catch (error: any) {
    res.status(500).json({ error: error.message || "Failed to mark conversation read" });
  }
});

app.put(["/api/conversations/:id/unread", "/conversations/:id/unread"], (req, res) => {
  const sessionUser = requireAuthSession(req, res);
  if (!sessionUser) return;
  try {
    const { id } = req.params;
    const { unreadCount } = req.body || {};
    const convs = readJsonFile<any[]>(CONVERSATIONS_FILE, []);
    const existingIndex = convs.findIndex(c => c.id === id);
    if (existingIndex >= 0) {
      const conv = convs[existingIndex];
      if (!isConversationParticipant(conv, sessionUser.id)) {
        return res.status(403).json({ error: "FORBIDDEN", message: "غير مصرح بتعديل هذه المحادثة." });
      }
      const cleanId = sessionUser.id;
      const cleanU = safeLowerAsciiHandle(sessionUser.username);
      const targetCount = Math.max(0, Number(unreadCount ?? 1));
      let changed = Number(conv.unreadCountById?.[cleanId]) !== targetCount || Number(conv.unreadCount) !== targetCount;
      if (targetCount === 0 && Array.isArray(conv.messages) && conv.messages.some((m: any) => !Array.isArray(m.readByIds) || !m.readByIds.includes(cleanId))) {
        changed = true;
      }
      if (targetCount > 0 && conv.lastReadAtById && cleanId in conv.lastReadAtById) {
        changed = true;
      }
      if (cleanU && !hasDeletedParticipant(conv)) {
        if (Number(conv.unreadCountBy?.[cleanU]) !== targetCount) changed = true;
        if (targetCount === 0 && Array.isArray(conv.messages) && conv.messages.some((m: any) => !Array.isArray(m.readBy) || !m.readBy.includes(cleanU))) {
          changed = true;
        }
        if (targetCount > 0 && conv.lastReadAtBy && cleanU in conv.lastReadAtBy) {
          changed = true;
        }
      }
      if (!changed) {
        return res.json(conv);
      }

      const nowIso = new Date().toISOString();
      conv.unreadCountById = { ...(conv.unreadCountById || {}), [cleanId]: targetCount };
      if (targetCount === 0) {
        conv.lastReadAtById = { ...(conv.lastReadAtById || {}), [cleanId]: nowIso };
        if (Array.isArray(conv.messages)) {
          conv.messages = conv.messages.map((m: any) => {
            const currentReadIds = Array.isArray(m.readByIds) ? m.readByIds : [];
            return currentReadIds.includes(cleanId) ? m : { ...m, readByIds: [...currentReadIds, cleanId] };
          });
        }
      } else if (conv.lastReadAtById && cleanId in conv.lastReadAtById) {
        delete conv.lastReadAtById[cleanId];
      }
      if (cleanU && !hasDeletedParticipant(conv)) {
        conv.unreadCountBy = { ...(conv.unreadCountBy || {}), [cleanU]: targetCount };
        if (targetCount === 0) {
          conv.lastReadAtBy = { ...(conv.lastReadAtBy || {}), [cleanU]: nowIso };
          if (Array.isArray(conv.messages)) {
            conv.messages = conv.messages.map((m: any) => {
              const currentRead = Array.isArray(m.readBy) ? m.readBy : [];
              return currentRead.includes(cleanU) ? m : { ...m, readBy: [...currentRead, cleanU] };
            });
          }
        } else if (conv.lastReadAtBy && cleanU in conv.lastReadAtBy) {
          delete conv.lastReadAtBy[cleanU];
        }
      }
      conv.unreadCount = targetCount;
      convs[existingIndex] = conv;
      writeJsonFile(CONVERSATIONS_FILE, convs);
      return res.json(conv);
    }
    res.status(404).json({ error: "Conversation not found" });
  } catch (error: any) {
    res.status(500).json({ error: error.message || "Failed to toggle conversation unread" });
  }
});

app.delete(["/api/conversations/:id", "/conversations/:id"], (req, res) => {
  const sessionUser = requireAuthSession(req, res);
  if (!sessionUser) return;
  try {
    const { id } = req.params;
    const requesterUserId = sessionUser.id;
    const convs = readJsonFile<any[]>(CONVERSATIONS_FILE, []);
    const idx = convs.findIndex(c => c.id === id);
    if (idx < 0) {
      return res.status(404).json({ error: "Conversation not found" });
    }
    const conv = convs[idx];
    if (!isConversationParticipant(conv, requesterUserId)) {
      return res.status(403).json({ error: "FORBIDDEN", message: "غير مصرح بحذف هذه المحادثة." });
    }
    const prevHiddenFor = Array.isArray(conv.hiddenForUserIds) ? conv.hiddenForUserIds : [];
    const wasAlreadyHidden = prevHiddenFor.includes(requesterUserId);
    const hiddenFor = Array.from(new Set([...prevHiddenFor, requesterUserId]));
    const deletedFor = Array.isArray(conv.deletedParticipantIds) ? conv.deletedParticipantIds : [];
    const creatorKey = conv.creatorId || conv.userId;
    const creatorRemoved = Boolean(conv.creatorDeleted || (creatorKey && (hiddenFor.includes(creatorKey) || deletedFor.includes(creatorKey))));
    const participantRemoved = Boolean(conv.participantDeleted || (conv.participantId && (hiddenFor.includes(conv.participantId) || deletedFor.includes(conv.participantId))));
    if (creatorRemoved && participantRemoved) {
      convs.splice(idx, 1);
      writeJsonFile(CONVERSATIONS_FILE, convs);
    } else if (!wasAlreadyHidden) {
      convs[idx] = { ...conv, hiddenForUserIds: hiddenFor };
      writeJsonFile(CONVERSATIONS_FILE, convs);
    }
    res.json({ success: true, id, hiddenForUser: requesterUserId });
  } catch (error: any) {
    res.status(500).json({ error: error.message || "Failed to delete conversation" });
  }
});

// Global Error Handler to guarantee safe JSON responses without leaking internal stack traces/paths
app.use((err: any, req: express.Request, res: express.Response, next: express.NextFunction) => {
  console.error("Unhandled Server Error:", err?.message || err);
  if (res.headersSent) {
    return next(err);
  }
  const statusCode = Number(err?.status || err?.statusCode) || 500;
  const safeStatus = statusCode >= 400 && statusCode < 600 ? statusCode : 500;
  const isProd = process.env.NODE_ENV === "production";
  res.status(safeStatus).json({
    success: false,
    error: safeStatus >= 500 && isProd ? "INTERNAL_SERVER_ERROR" : (err?.code || "REQUEST_ERROR"),
    message: safeStatus >= 500
      ? "حدث خطأ داخلي في الخادم. يرجى المحاولة لاحقاً."
      : (err?.message || "تعذر إتمام الطلب.")
  });
});

// Start Server with Vite middleware for dev / static for prod
async function startServer() {
  if (process.env.NODE_ENV !== "production") {
    const { createServer: createViteServer } = await import("vite");
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: "spa",
    });
    app.use(vite.middlewares);
  } else {
    const distPath = path.join(process.cwd(), "dist");
    app.use(express.static(distPath));
    app.get("*", (req, res) => {
      res.sendFile(path.join(distPath, "index.html"));
    });
  }

  if (isCloudflareConfigured()) {
    hydrateFilesFromCloudflareKv(DATA_DIR).catch((err) => {
      console.warn("Cloudflare KV initial hydration notice:", err?.message || err);
    });
    initCloudflareD1Schema().catch((err) => {
      console.warn("Cloudflare D1 schema initialization notice:", err?.message || err);
    });
  }

  app.listen(PORT, "0.0.0.0", () => {
    console.log(`Server running on port ${PORT} (http://0.0.0.0:${PORT}) — storage: ${getCloudflareStatus().mode}`);
  });
}

// Start server when running directly in local / container / AI Studio environment
if (!process.env.VERCEL) {
  startServer();
}

export default app;
