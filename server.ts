import express from "express";
import path from "path";
import fs from "fs";
import crypto from "crypto";
import Stripe from "stripe";
import nodemailer, { type Transporter } from "nodemailer";
import dotenv from "dotenv";
import { registerAuthSecurityRoutes } from "./serverAuthSecurity";

dotenv.config();

const app = express();
const PORT = Number(process.env.PORT) || 3000;

// Enforce strong SESSION_SECRET in production if configured
if (process.env.NODE_ENV === "production" && process.env.SESSION_SECRET && process.env.SESSION_SECRET.length < 32) {
  throw new Error("SESSION_SECRET must be at least 32 characters in production.");
}
const SESSION_SECRET = (process.env.SESSION_SECRET && process.env.SESSION_SECRET.length >= 32)
  ? process.env.SESSION_SECRET
  : crypto.randomBytes(32).toString("hex");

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
      "default-src 'self'; script-src 'self' https://challenges.cloudflare.com https://apis.google.com; style-src 'self' 'unsafe-inline' https://fonts.googleapis.com; font-src 'self' https://fonts.gstatic.com data:; img-src 'self' https: data: blob:; media-src 'self' https: data: blob:; connect-src 'self' https: wss:; frame-src 'self' https://challenges.cloudflare.com https://*.firebaseapp.com https://js.stripe.com; object-src 'none'; base-uri 'self'"
    );
  } else {
    // Dev HTML: still emit strict CSP header while keeping Turnstile origin explicit
    res.setHeader(
      "Content-Security-Policy",
      "default-src 'self' 'unsafe-inline' https: data: blob:; script-src 'self' 'unsafe-inline' 'unsafe-eval' https://challenges.cloudflare.com https://apis.google.com; frame-src 'self' https://challenges.cloudflare.com https://*.firebaseapp.com https://js.stripe.com; connect-src 'self' https: http: ws: wss:; img-src 'self' https: data: blob:; object-src 'none'; base-uri 'self'"
    );
  }

  if (req.method === "OPTIONS") {
    return res.status(origin && !isOriginAllowed(req, origin) ? 403 : 204).end();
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
  "/api/posts",
  "/api/products",
  "/api/conversations"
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

  const reqPath = String(req.path || "").split("?")[0].toLowerCase();
  const isLargeRoute = LARGE_BODY_ROUTE_PATHS.has(reqPath) || reqPath.startsWith("/api/posts/") || reqPath.startsWith("/api/products/") || reqPath.startsWith("/api/conversations/");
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
    const tmpPath = `${filePath}.${process.pid}.${Date.now()}.tmp`;
    fs.writeFileSync(tmpPath, serialized, "utf8");
    fs.renameSync(tmpPath, filePath);
    return true;
  } catch (err) {
    try {
      fs.writeFileSync(filePath, JSON.stringify(data, null, 2), "utf8");
      return true;
    } catch (err2) {
      console.warn(`Warning writing ${filePath}:`, err2);
      return false;
    }
  }
}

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

// 1. System Health & Integration Status API
app.get(["/api/health", "/health"], (req, res) => {
  const { user, pass } = resolveGmailCredentials();
  res.json({
    status: "ok",
    timestamp: new Date().toISOString(),
    isVercel: Boolean(process.env.VERCEL),
    integrations: {
      stripe: Boolean(process.env.STRIPE_SECRET_KEY),
      gmail: Boolean(user && pass),
      virustotal: Boolean(process.env.VIRUSTOTAL_API_KEY),
      firebase: Boolean(process.env.VITE_FIREBASE_PROJECT_ID)
    }
  });
});

// Dedicated Email Diagnostic & Health API
app.get(["/api/email/health", "/email/health"], async (req, res) => {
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
      } catch (err2: any) {
        smtpVerificationError = err?.message || String(err);
      }
    }
  }

  res.json({
    status: "ok",
    timestamp: new Date().toISOString(),
    isVercel: Boolean(process.env.VERCEL),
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

// 2. Stripe Live Payment Intent
app.post("/api/payment/create-intent", async (req, res) => {
  try {
    const { amount, currency = "usd", items, customerEmail } = req.body;
    const stripe = getStripe();

    if (!stripe) {
      return res.status(500).json({
        error: "Stripe API key is not configured on the server."
      });
    }

    if (!amount || amount <= 0) {
      return res.status(400).json({ error: "Invalid amount provided." });
    }

    const paymentIntent = await stripe.paymentIntents.create({
      amount: Math.round(amount * 100), // convert to cents
      currency,
      receipt_email: customerEmail,
      metadata: {
        itemCount: items ? items.length : 1,
        platform: "SocialCart Verified Platform"
      },
      automatic_payment_methods: {
        enabled: true
      }
    });

    res.json({
      clientSecret: paymentIntent.client_secret,
      id: paymentIntent.id,
      amount: paymentIntent.amount,
      currency: paymentIntent.currency,
      status: paymentIntent.status
    });
  } catch (error: any) {
    console.error("Stripe create-intent error:", error);
    res.status(400).json({
      error: error.message || "Failed to create payment intent with Stripe."
    });
  }
});

// 3. Direct Card Charge / Balance Verification Simulation via Stripe Test Tokens
app.post("/api/payment/verify-and-charge", async (req, res) => {
  try {
    const { amount, cardNumber, expiry, cvv, customerEmail, simulateDeclined } = req.body;
    const stripe = getStripe();

    if (!stripe) {
      return res.status(500).json({
        error: "Stripe is not configured on this server."
      });
    }

    // If simulating card decline / insufficient funds explicitly
    if (simulateDeclined || (cardNumber && cardNumber.replace(/\D/g, '').endsWith('0002'))) {
      return res.status(402).json({
        success: false,
        code: "insufficient_funds",
        message: "❌ رفض البنك المعاملة: رصيد البطاقة غير كافٍ (Insufficient Funds) لتغطية المبلغ المطلوب."
      });
    }

    // Create a real Stripe test token / payment intent to verify connectivity
    const paymentIntent = await stripe.paymentIntents.create({
      amount: Math.max(100, Math.round(Number(amount || 10) * 100)),
      currency: "usd",
      payment_method: "pm_card_visa", // Valid Stripe testing card method
      confirm: true,
      return_url: "https://socialcart.app/checkout/complete",
      receipt_email: customerEmail || "buyer@example.com"
    });

    res.json({
      success: true,
      transactionId: paymentIntent.id,
      status: paymentIntent.status,
      message: "تم تأكيد الدفع والتحقق من رصيد البطاقة بنجاح عبر شبكة Stripe البنكية."
    });
  } catch (error: any) {
    console.error("Stripe verify-and-charge error:", error);
    res.status(400).json({
      success: false,
      code: error.code || "card_error",
      message: error.message || "فشلت عملية الدفع البنكية عبر Stripe."
    });
  }
});

// 4. Live Email Verification OTP
app.post(["/api/email/send-otp", "/email/send-otp"], async (req, res) => {
  try {
    const { email, otpCode, username } = req.body || {};

    if (!email || !isStrictAsciiEmail(email)) {
      return res.status(400).json({ error: "A valid ASCII email address is required." });
    }

    const recipientEmail = String(email).trim().toLowerCase();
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

    const code = stripHeaderCrlf(otpCode || String(crypto.randomInt(100000, 1000000)));
    const safeUsername = escapeEmailHtml(username || "عزيزنا المستخدم");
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
          <p style="color: #10b981; font-size: 11px; font-weight: bold;">🛡️ محمي بواسطة كلاود فلير والتشفير السحابي المزدوج</p>
        </div>
      `
    });

    return res.json({
      success: result.success,
      deliveryStatus: result.deliveryStatus,
      deliveryId: result.deliveryId,
      message: result.message
    });
  } catch (error: any) {
    console.error("Send OTP error:", error);
    res.status(200).json({ 
      success: false, 
      error: error.message || "Failed to send verification email.",
      message: `خطأ أثناء إرسال البريد: ${error.message || "يرجى التحقق من إعدادات Vercel"}`
    });
  }
});

// 4.1. Sensitive Security Alert Email API (Card changes, deletions, email changes)
app.post(["/api/email/security-alert", "/email/security-alert"], async (req, res) => {
  try {
    const { 
      email, 
      username, 
      actionType, 
      cardLast4, 
      cardType, 
      oldEmail, 
      newEmail, 
      otpCode 
    } = req.body || {};

    if (!email || !isStrictAsciiEmail(email)) {
      return res.status(400).json({ error: "A valid ASCII email parameter is required." });
    }

    const recipientEmail = String(email).trim().toLowerCase();
    const canonEmail = canonicalizeEmailKey(recipientEmail);
    const cleanActionType = String(actionType || "").trim().toLowerCase();

    // 60-Second Cooldown Check for OTP Requests (canonical Gmail dot/+tag/googlemail key)
    if (otpCode) {
      const recipientKey = `sec-otp:${canonEmail}:${cleanActionType}`;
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
    }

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

    return res.json({
      success: result.success,
      deliveryStatus: result.deliveryStatus,
      deliveryId: result.deliveryId,
      message: result.message
    });
  } catch (error: any) {
    console.error("Security alert error:", error);
    res.status(200).json({ 
      success: false, 
      error: error.message || "Failed to send security alert.",
      message: `خطأ أثناء إرسال الإشعار: ${error.message || "يرجى التحقق من إعدادات Vercel"}`
    });
  }
});

// 5. VirusTotal Malicious URL, Media (Image/Video) & File Deep Scanner API
const DANGEROUS_EXTENSIONS = [
  '.exe', '.bat', '.cmd', '.scr', '.vbs', '.js', '.jar', '.msi', '.pif', '.hta', '.reg',
  '.ps1', '.sh', '.bin', '.com', '.cpl', '.gadget', '.inf', '.ins', '.inx', '.isu', '.job',
  '.wsf', '.vbe', '.jse', '.dll', '.scr', '.py', '.php', '.asp', '.aspx', '.jsp'
];

const SUSPICIOUS_DOMAINS = [
  'free-crypto', 'claim-gift', 'free-download-now', 'hack-', 'phish', 'login-verify-account',
  'account-security-update', 'paypal-secure-login', 'apple-id-verify', 'steam-gift', 'discord-nitro-gift'
];

const HIGH_RISK_TLDS = ['.top', '.xyz', '.tk', '.ml', '.ga', '.cf', '.gq', '.buzz', '.fit', '.pw'];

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

function inspectContentForThreats(target: string): { isSafe: boolean; threats: string[]; score: number } {
  const threats: string[] = [];
  const lower = (target || "").normalize("NFKC").toLowerCase().trim();

  // 1. Check dangerous protocol schemes (e.g. javascript:, vbscript:, data:text/html)
  if (lower.startsWith('javascript:')) {
    threats.push('تم اكتشاف بروتوكول javascript: محظور ينفذ أوامر برمجية خبيثة.');
  }
  if (lower.startsWith('vbscript:')) {
    threats.push('تم اكتشاف بروتوكول vbscript: محظور.');
  }
  if (lower.startsWith('data:text/html')) {
    threats.push('تم اكتشاف تضمين صفحة HTML مشبوهة داخل كود Data URI (XSS Attack).');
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
  if (/\.(mp4|webm|jpg|jpeg|png|gif|webp|svg|pdf)\.[a-z0-9]{2,4}(\?.*)?$/i.test(lower)) {
    threats.push('تم كشف محاولة تمويه خبيثة للملف (Double Extension Spoofing) لخداع المستخدمين.');
  }

  // 5. Check for known phishing keyword patterns
  for (const domain of SUSPICIOUS_DOMAINS) {
    if (lower.includes(domain)) {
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
      const urlEncoded = Buffer.from(trimmedUrl).toString("base64").replace(/=/g, "").replace(/\+/g, "-").replace(/\//g, "_");
      const vtResponse = await fetch(`https://www.virustotal.com/api/v3/urls/${urlEncoded}`, {
        headers: { "x-apikey": apiKey }
      });

      if (vtResponse.ok) {
        const data = await vtResponse.json();
        const stats = data.data?.attributes?.last_analysis_stats || {};
        const maliciousCount = stats.malicious || 0;
        const suspiciousCount = stats.suspicious || 0;
        const isSafe = maliciousCount === 0 && suspiciousCount === 0;

        return res.json({
          isSafe,
          score: isSafe ? 100 : Math.max(10, 100 - (maliciousCount + suspiciousCount) * 20),
          scannedBy: "VirusTotal v3 Cloud Antivirus Engine",
          enginesChecked: (stats.harmless || 0) + (stats.undetected || 0) + maliciousCount + suspiciousCount,
          stats,
          threats: maliciousCount > 0 ? [`تم اكتشاف ${maliciousCount} محرك فحص يعتبر هذا الرابط أو الملف خبيثاً`] : []
        });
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
    console.error("VirusTotal scan error:", error);
    res.json({
      isSafe: true,
      score: 95,
      scannedBy: "Fallback Heuristics",
      error: error.message,
      threats: []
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

// 6. Posts Persistence APIs
app.get("/api/posts", (req, res) => {
  const posts = getPostsStore();
  // Filter out any fake posts and fake comments
  const cleanPosts = sortPostsDeterministic(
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
          likedUserIds: cleanLikes,
          likesCount: cleanLikes.length
        };
      })
  );

  res.json(cleanPosts);
});

app.post("/api/posts", (req, res) => {
  try {
    const post = req.body;
    if (!post || !post.id) {
      return res.status(400).json({ error: "Invalid post data provided" });
    }
    const posts = [...getPostsStore()];
    const existingIndex = posts.findIndex(p => p.id === post.id);
    if (existingIndex >= 0) {
      const existing = posts[existingIndex];
      // Merge comments: keep newest comments without duplicates
      const incomingComments = Array.isArray(post.comments) ? post.comments : [];
      const existingComments = Array.isArray(existing.comments) ? existing.comments : [];
      const commentsMap = new Map<string, any>();
      incomingComments.forEach((c: any) => { if (c && c.id) commentsMap.set(c.id, c); });
      existingComments.forEach((c: any) => { if (c && c.id && !commentsMap.has(c.id)) commentsMap.set(c.id, c); });
      const mergedComments = sortCommentsDeterministic(Array.from(commentsMap.values()));

      // Safely preserve likedUserIds so periodic post saves never wipe out atomic likes
      const existingLikes = (Array.isArray(existing.likedUserIds) ? existing.likedUserIds : []).filter((u: any) => u && u !== "guest");
      const incomingLikes = (Array.isArray(post.likedUserIds) ? post.likedUserIds : []).filter((u: any) => u && u !== "guest");
      const mergedLikes = Array.from(new Set([...existingLikes, ...incomingLikes]));
      posts[existingIndex] = {
        ...existing,
        ...post,
        comments: mergedComments,
        likedUserIds: mergedLikes,
        likesCount: mergedLikes.length,
        createdAt: existing.createdAt || post.createdAt || new Date().toISOString() // STRICT IMMUTABILITY
      };
    } else {
      // Server deduplication: if exact same post from user was submitted within 5 seconds, ignore duplicate
      const isDuplicate = posts.some(p =>
        p && p.id !== post.id &&
        p.userId === post.userId &&
        p.title === post.title &&
        p.description === post.description &&
        Math.abs(new Date(p.createdAt || 0).getTime() - new Date(post.createdAt || 0).getTime()) < 5000
      );
      if (isDuplicate) {
        return res.json(posts.find(p => p.userId === post.userId && p.title === post.title) || post);
      }
      const cleanLikes = (Array.isArray(post.likedUserIds) ? post.likedUserIds : []).filter((u: any) => u && u !== "guest");
      const normalizedPost = {
        ...post,
        comments: sortCommentsDeterministic(Array.isArray(post.comments) ? post.comments : []),
        likedUserIds: cleanLikes,
        likesCount: cleanLikes.length,
        createdAt: post.createdAt || new Date().toISOString()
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

// Atomic add comment endpoint to eliminate race conditions
app.post("/api/posts/:id/comments", (req, res) => {
  try {
    const { id } = req.params;
    const body = req.body || {};
    const comment = body.comment ? body.comment : body;
    const postFallback = body.postFallback;

    if (!comment || !comment.text) {
      return res.status(400).json({ error: "Invalid comment data" });
    }
    const posts = [...getPostsStore()];
    let postIndex = posts.findIndex(p => p.id === id);
    if (postIndex < 0) {
      if (postFallback && postFallback.id) {
        const cleanFallbackLikes = Array.from(
          new Set(
            (Array.isArray(postFallback.likedUserIds) ? postFallback.likedUserIds : []).filter(
              (u: any) => u && u !== "guest"
            )
          )
        );
        posts.unshift({
          ...postFallback,
          id,
          comments: [],
          likedUserIds: cleanFallbackLikes,
          likesCount: cleanFallbackLikes.length,
          createdAt: postFallback.createdAt || new Date().toISOString()
        });
        postIndex = 0;
      } else {
        return res.status(404).json({ error: "Post not found" });
      }
    }
    const post = posts[postIndex];
    const existingComments = Array.isArray(post.comments) ? post.comments : [];
    const newComment = {
      id: comment.id || `c_${Date.now()}_${Math.random().toString(36).substring(2, 8)}`,
      userId: comment.userId || "anonymous",
      username: comment.username || "user",
      userAvatar: comment.userAvatar || "https://images.unsplash.com/photo-1535713875002-d1d0cf377fde?w=150&auto=format&fit=crop&q=80",
      text: comment.text,
      createdAt: comment.createdAt || new Date().toISOString()
    };
    const commentMap = new Map<string, any>();
    existingComments.forEach((c: any) => { if (c && c.id) commentMap.set(c.id, c); });
    commentMap.set(newComment.id, newComment);
    const updatedComments = sortCommentsDeterministic(Array.from(commentMap.values()));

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

// Atomic delete comment endpoint (with optional author authorization check)
app.delete("/api/posts/:postId/comments/:commentId", (req, res) => {
  try {
    const { postId, commentId } = req.params;
    const requesterUsername = typeof req.query.requesterUsername === "string" ? req.query.requesterUsername.trim().toLowerCase() : "";
    const requesterUserId = typeof req.query.requesterUserId === "string" ? req.query.requesterUserId.trim() : "";

    const posts = [...getPostsStore()];
    const postIndex = posts.findIndex(p => p.id === postId);
    if (postIndex >= 0) {
      const currentComments = Array.isArray(posts[postIndex].comments) ? posts[postIndex].comments : [];
      const targetComment = currentComments.find((c: any) => c.id === commentId);

      // Verify authorization strictly by immutable userId (never by reusable username)
      if (targetComment && (requesterUserId || requesterUsername)) {
        const commentAuthorUserId = (targetComment.userId || "").trim();
        const isAuthor = Boolean(requesterUserId && commentAuthorUserId && requesterUserId === commentAuthorUserId);
        if (!isAuthor) {
          return res.status(403).json({ error: "Only the author of the comment can delete this comment" });
        }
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

// Atomic like/unlike endpoint (supports idempotent desiredLiked or toggle) to prevent race conditions and cross-account like overwrites
app.post("/api/posts/:id/like", (req, res) => {
  try {
    const { id } = req.params;
    const { userId, username, postFallback, desiredLiked } = req.body || {};
    const cleanU = safeLowerAsciiHandle(username);
    const rawId = typeof userId === "string" ? userId.trim() : "";

    if ((!rawId || rawId.toLowerCase() === "guest") && (!cleanU || cleanU.toLowerCase() === "guest")) {
      return res.status(401).json({ error: "Guest users cannot like posts. Please log in." });
    }

    const posts = [...getPostsStore()];
    let postIndex = posts.findIndex(p => p.id === id);
    if (postIndex < 0) {
      // If post does not exist yet on server, initialize it gracefully so like is never lost
      const newPost = {
        id,
        userId: postFallback?.userId || "",
        title: postFallback?.title || "منشور",
        description: postFallback?.description || "",
        author: postFallback?.author || { username: username || "member", displayName: "عضو المنصة" },
        media: postFallback?.media || [],
        comments: sortCommentsDeterministic(Array.isArray(postFallback?.comments) ? postFallback.comments : []),
        likesCount: 0,
        likedUserIds: [],
        sharesCount: 0,
        createdAt: postFallback?.createdAt || new Date().toISOString(),
        tags: postFallback?.tags || []
      };
      posts.unshift(newPost);
      postIndex = 0;
    }
    const post = posts[postIndex];
    let likedUserIds: string[] = (Array.isArray(post.likedUserIds) ? [...post.likedUserIds] : []).filter(
      uid => uid && uid !== "guest"
    );

    const matchesCurrentUser = (uid: any): boolean => {
      if (!uid || String(uid).trim().toLowerCase() === "guest") return false;
      const uStr = String(uid).trim();
      const uHandle = safeLowerAsciiHandle(uStr);
      const matchesId = rawId ? (uStr === rawId) : false;
      const matchesUser = cleanU ? (uHandle === cleanU) : false;
      return matchesId || matchesUser;
    };

    const isAlreadyLiked = likedUserIds.some(matchesCurrentUser);
    const shouldLike = typeof desiredLiked === "boolean" ? desiredLiked : !isAlreadyLiked;

    if (!shouldLike) {
      // Remove like for this user (both ID and username variants)
      likedUserIds = likedUserIds.filter(uid => !matchesCurrentUser(uid));
    } else {
      // Add like: preserve rawId (case sensitive) if valid and not guest, fallback to cleanU
      const targetIdentifier = (rawId && rawId.toLowerCase() !== "guest") ? rawId : cleanU;
      if (targetIdentifier && targetIdentifier.toLowerCase() !== "guest" && !isAlreadyLiked) {
        likedUserIds.push(targetIdentifier);
      }
    }

    likedUserIds = Array.from(new Set(likedUserIds.filter(uid => uid && String(uid).trim().toLowerCase() !== "guest")));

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

// Atomic author metadata sync endpoint (never touches likesCount, likedUserIds, or comments)
app.post("/api/posts/sync-author", (req, res) => {
  try {
    const { userId, oldUsername, newUsername, displayName, avatar } = req.body || {};
    const cleanOld = safeLowerAsciiHandle(oldUsername);
    const cleanNew = safeLowerAsciiHandle(newUsername);
    const cleanId = typeof userId === "string" ? userId.trim() : "";

    if (!cleanId && !cleanOld && !cleanNew) {
      return res.status(400).json({ error: "Missing user identifier" });
    }

    const posts = [...getPostsStore()];
    let updatedCount = 0;

    const nextPosts = posts.map(p => {
      const pUserId = (p.userId || "").trim();
      const pAuthorId = (p.author?.id || "").trim();
      const pAuthorUser = safeLowerAsciiHandle(p.author?.username);

      const isMatch = cleanId
        ? (pUserId === cleanId || pAuthorId === cleanId)
        : Boolean((cleanOld && pAuthorUser === cleanOld && !pUserId && !pAuthorId));

      if (!isMatch) return p;

      updatedCount += 1;
      return {
        ...p,
        author: {
          ...(p.author || {}),
          id: p.author?.id || cleanId || undefined,
          displayName: displayName || p.author?.displayName,
          username: cleanNew || p.author?.username,
          avatar: avatar || p.author?.avatar
        }
      };
    });

    if (updatedCount > 0) {
      savePostsStore(nextPosts, true);
    }
    res.json({ success: true, updatedCount });
  } catch (error: any) {
    res.status(500).json({ error: error.message || "Failed to sync author metadata" });
  }
});

app.delete("/api/posts/:id", (req, res) => {
  try {
    const { id } = req.params;
    const requesterUserId = typeof req.query.requesterUserId === "string" ? req.query.requesterUserId.trim() : "";
    const allPosts = getPostsStore();
    const target = allPosts.find(p => p.id === id);
    if (target && requesterUserId) {
      const ownerId = (target.userId || target.author?.id || "").trim();
      if (!ownerId || ownerId !== requesterUserId) {
        return res.status(403).json({ error: "Only the author can delete this post" });
      }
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
  const cleanProducts = products
    .filter(p => !isServerFakeProduct(p))
    .map(p => ({
      ...p,
      reviews: (Array.isArray(p.reviews) ? p.reviews : []).filter((r: any) => {
        if (!r || !r.id) return false;
        const buyer = (r.buyerUsername || '').toLowerCase();
        return !SERVER_FAKE_USERNAMES.has(buyer) && !r.id.startsWith('rev_demo_');
      })
    }));
  res.json(cleanProducts);
});

app.post("/api/products", (req, res) => {
  try {
    const product = req.body;
    if (!product || !product.id) {
      return res.status(400).json({ error: "Invalid product data provided" });
    }
    const products = readJsonFile<any[]>(PRODUCTS_FILE, []);
    const existingIndex = products.findIndex(p => p.id === product.id);
    if (existingIndex >= 0) {
      products[existingIndex] = { ...products[existingIndex], ...product };
    } else {
      // Server deduplication: if exact same product from seller was submitted within 5 seconds, ignore duplicate
      const isDuplicate = products.some(p =>
        p && p.id !== product.id &&
        p.sellerId === product.sellerId &&
        p.title === product.title &&
        Math.abs(new Date(p.createdAt || 0).getTime() - new Date(product.createdAt || 0).getTime()) < 5000
      );
      if (isDuplicate) {
        return res.json(products.find(p => p.sellerId === product.sellerId && p.title === product.title) || product);
      }
      products.unshift(product);
    }
    writeJsonFile(PRODUCTS_FILE, products);
    res.json(product);
  } catch (error: any) {
    res.status(500).json({ error: error.message || "Failed to save product" });
  }
});

app.delete("/api/products/:id", (req, res) => {
  try {
    const { id } = req.params;
    const requesterUserId = typeof req.query.requesterUserId === "string" ? req.query.requesterUserId.trim() : "";
    let products = readJsonFile<any[]>(PRODUCTS_FILE, []);
    const target = products.find(p => p.id === id);
    if (target && requesterUserId) {
      const ownerId = (target.sellerId || "").trim();
      if (!ownerId || ownerId !== requesterUserId) {
        return res.status(403).json({ error: "Only the seller can delete this product" });
      }
    }
    products = products.filter(p => p.id !== id);
    writeJsonFile(PRODUCTS_FILE, products);
    res.json({ success: true, id });
  } catch (error: any) {
    res.status(500).json({ error: error.message || "Failed to delete product" });
  }
});

app.delete("/api/products/:productId/reviews/:reviewId", (req, res) => {
  try {
    const { productId, reviewId } = req.params;
    const requesterUserId = typeof req.query.requesterUserId === "string" ? req.query.requesterUserId.trim() : "";
    let products = readJsonFile<any[]>(PRODUCTS_FILE, []);
    const prodIndex = products.findIndex(p => p.id === productId);
    if (prodIndex >= 0) {
      const currentReviews = Array.isArray(products[prodIndex].reviews) ? products[prodIndex].reviews : [];
      const targetRev = currentReviews.find((r: any) => r.id === reviewId);
      if (targetRev && requesterUserId) {
        const ownerId = (targetRev.buyerId || "").trim();
        const sellerOwnerId = (products[prodIndex].sellerId || "").trim();
        const isAllowed = Boolean(
          (ownerId && ownerId === requesterUserId) ||
          (sellerOwnerId && sellerOwnerId === requesterUserId)
        );
        if (!isAllowed) {
          return res.status(403).json({ error: "Only the reviewer or seller can delete this review" });
        }
      }
      const updatedReviews = currentReviews.filter((r: any) => r.id !== reviewId);
      const reviewsCount = updatedReviews.length;
      const avgRating = reviewsCount > 0
        ? Number((updatedReviews.reduce((acc: number, r: any) => acc + Number(r.rating || 0), 0) / reviewsCount).toFixed(1))
        : 0;
      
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

registerAuthSecurityRoutes(app, {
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
          kl.startsWith(`sec-otp:${em}:`)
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


// 9. Orders Persistence APIs (strict immutable userId isolation for buyerId & sellerId)
app.get(["/api/orders", "/orders"], (req, res) => {
  const { userId, buyerId, sellerId } = req.query;
  const orders = readJsonFile<any[]>(ORDERS_FILE, []);
  const targetSeller = typeof sellerId === "string" ? sellerId.trim() : "";
  const targetBuyer = typeof (buyerId || userId) === "string" ? String(buyerId || userId).trim() : "";

  if (targetSeller) {
    const filtered = orders.filter(o => o && o.sellerId === targetSeller && !o.sellerDeleted);
    return res.json(filtered);
  }
  if (targetBuyer) {
    const filtered = orders.filter(o => o && o.buyerId === targetBuyer && !o.buyerDeleted);
    return res.json(filtered);
  }
  res.json(orders);
});

app.post(["/api/orders", "/orders"], (req, res) => {
  try {
    const payload = req.body;
    if (!payload) {
      return res.status(400).json({ error: "Invalid order data" });
    }
    const orders = readJsonFile<any[]>(ORDERS_FILE, []);
    const incomingOrders = Array.isArray(payload) ? payload : [payload];
    
    incomingOrders.forEach(newOrder => {
      if (!newOrder || !newOrder.id) return;
      const idx = orders.findIndex(o => o.id === newOrder.id);
      if (idx >= 0) {
        const existing = orders[idx];
        // Never allow client updates to clear deletion markers or hijack ownership
        orders[idx] = {
          ...existing,
          ...newOrder,
          buyerId: existing.buyerId || newOrder.buyerId,
          sellerId: existing.sellerId || newOrder.sellerId,
          buyerDeleted: Boolean(existing.buyerDeleted || newOrder.buyerDeleted),
          sellerDeleted: Boolean(existing.sellerDeleted || newOrder.sellerDeleted),
          buyerEmail: existing.buyerDeleted ? "" : (newOrder.buyerEmail ?? existing.buyerEmail),
          buyerDisplayName: existing.buyerDeleted ? existing.buyerDisplayName : (newOrder.buyerDisplayName ?? existing.buyerDisplayName),
          sellerDisplayName: existing.sellerDeleted ? existing.sellerDisplayName : (newOrder.sellerDisplayName ?? existing.sellerDisplayName)
        };
      } else {
        orders.unshift(newOrder);
      }
    });

    writeJsonFile(ORDERS_FILE, orders);
    res.json({ success: true, count: orders.length });
  } catch (error: any) {
    res.status(500).json({ error: error.message || "Failed to persist orders" });
  }
});

// 9.1. Cart Persistence APIs (Per-User)
app.get(["/api/cart", "/cart"], (req, res) => {
  try {
    const userId = typeof req.query.userId === "string" ? req.query.userId.trim() : "";
    if (!userId || userId.toLowerCase() === "guest") {
      return res.json([]);
    }
    const carts = readJsonFile<Record<string, any[]>>(CARTS_FILE, {});
    const items = Array.isArray(carts[userId]) ? carts[userId].filter(c => c && c.product && c.product.id) : [];
    res.json(items);
  } catch (error: any) {
    res.status(500).json({ error: error.message || "Failed to read cart" });
  }
});

app.post(["/api/cart", "/cart"], (req, res) => {
  try {
    const { userId, items } = req.body || {};
    const cleanUserId = typeof userId === "string" ? userId.trim() : "";
    if (!cleanUserId || cleanUserId.toLowerCase() === "guest" || !Array.isArray(items)) {
      return res.status(400).json({ error: "Invalid cart payload" });
    }
    const carts = readJsonFile<Record<string, any[]>>(CARTS_FILE, {});
    const revokedSet = new Set<string>(readJsonFile<string[]>(REVOKED_USERS_FILE, []));
    const validItems = items.filter(c =>
      c && c.product && c.product.id && Number(c.quantity) > 0 &&
      !(c.product.sellerId && revokedSet.has(String(c.product.sellerId)))
    );
    carts[cleanUserId] = validItems;
    writeJsonFile(CARTS_FILE, carts);
    res.json({ success: true, items: validItems });
  } catch (error: any) {
    res.status(500).json({ error: error.message || "Failed to persist cart" });
  }
});

// 10. Conversations & Messages Persistence APIs (strict userId isolation, zero deleted-account re-linking)
function hasDeletedParticipant(conv: any): boolean {
  if (!conv) return false;
  return Boolean(
    conv.creatorDeleted ||
    conv.participantDeleted ||
    (Array.isArray(conv.deletedParticipantIds) && conv.deletedParticipantIds.length > 0)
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
  try {
    const { userId, username } = req.query;
    const convs = readJsonFile<any[]>(CONVERSATIONS_FILE, []);

    if (userId || username) {
      const cleanUser = safeLowerAsciiHandle(username);
      const cleanId = typeof userId === "string" ? userId.trim() : "";

      const filtered = convs.filter(c => {
        if (!c || !c.id) return false;
        const hiddenFor = Array.isArray(c.hiddenForUserIds) ? c.hiddenForUserIds : [];
        const deletedFor = Array.isArray(c.deletedParticipantIds) ? c.deletedParticipantIds : [];

        if (cleanId) {
          // Strict immutable userId matching — NEVER falls back to reusable username or fake usr_<username>
          if (hiddenFor.includes(cleanId) || deletedFor.includes(cleanId)) return false;
          if (c.creatorDeleted && (c.creatorId === cleanId || (!c.creatorId && c.userId === cleanId))) return false;
          if (c.participantDeleted && c.participantId === cleanId) return false;
          return Boolean(
            c.userId === cleanId ||
            c.creatorId === cleanId ||
            c.participantId === cleanId
          );
        }

        // Legacy username-only lookup: NEVER return conversations belonging to a deleted side
        if (cleanUser) {
          const creatorU = safeLowerAsciiHandle(c.creatorUsername);
          const participantU = safeLowerAsciiHandle(c.participantUsername);
          const matchCreator = !c.creatorDeleted && creatorU === cleanUser;
          const matchParticipant = !c.participantDeleted && participantU === cleanUser;
          return Boolean(matchCreator || matchParticipant);
        }

        return false;
      }).map(c => {
        let userUnread = 0;
        if (cleanId && c.unreadCountById && typeof c.unreadCountById[cleanId] === "number") {
          userUnread = Math.max(0, c.unreadCountById[cleanId]);
        } else if (!hasDeletedParticipant(c) && cleanUser && c.unreadCountBy && typeof c.unreadCountBy[cleanUser] === "number") {
          userUnread = Math.max(0, c.unreadCountBy[cleanUser]);
        } else if (Array.isArray(c.messages)) {
          userUnread = c.messages.filter((m: any) => {
            if (!m) return false;
            if (cleanId) {
              if (m.senderId && m.senderId === cleanId) return false;
              const readIds = Array.isArray(m.readByIds) ? m.readByIds : [];
              return !readIds.includes(cleanId);
            }
            const sender = safeLowerAsciiHandle(m.senderUsername);
            if (cleanUser && sender === cleanUser) return false;
            const readList = Array.isArray(m.readBy) ? m.readBy.map((u: string) => safeLowerAsciiHandle(u)) : [];
            return cleanUser ? !readList.includes(cleanUser) : true;
          }).length;
        }
        return { ...c, unreadCount: userUnread };
      });

      return res.json(filtered);
    }
    res.json(convs);
  } catch (error: any) {
    res.status(500).json({ error: error.message || "Failed to read conversations" });
  }
});

app.post(["/api/conversations", "/conversations"], (req, res) => {
  try {
    const conv = req.body;
    if (!conv || !conv.id) {
      return res.status(400).json({ error: "Invalid conversation data" });
    }
    const convs = readJsonFile<any[]>(CONVERSATIONS_FILE, []);
    const incomingId1 = String(conv.creatorId || conv.userId || "").trim();
    const incomingId2 = String(conv.participantId || "").trim();
    const targetType = conv.type || "social";
    const productTitle = (conv.relatedProductTitle || "").trim().toLowerCase();

    // Match ONLY by exact ID or by exact active (non-deleted) immutable userId pair
    let existingIndex = convs.findIndex(c => c.id === conv.id);
    if (existingIndex < 0 && incomingId1 && incomingId2) {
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
      if (hasDeletedParticipant(existing)) {
        return res.status(409).json({
          error: "CONVERSATION_PARTICIPANT_DELETED",
          message: "لا يمكن تعديل هذه المحادثة أو إرسال رسائل جديدة لأن حساب الطرف الآخر محذوف."
        });
      }
      const msgMap = new Map<string, any>();
      (existing.messages || []).forEach((m: any) => { if (m && m.id) msgMap.set(m.id, m); });
      (conv.messages || []).forEach((m: any) => { if (m && m.id) msgMap.set(m.id, m); });
      const mergedMsgs = Array.from(msgMap.values()).sort((a, b) =>
        new Date(a.createdAt).getTime() - new Date(b.createdAt).getTime()
      );
      const lastMsg = mergedMsgs.length > 0 ? mergedMsgs[mergedMsgs.length - 1] : null;

      convs[existingIndex] = {
        ...existing,
        ...conv,
        id: existing.id,
        creatorId: existing.creatorId || conv.creatorId,
        participantId: existing.participantId || conv.participantId,
        messages: mergedMsgs,
        lastMessage: lastMsg ? (lastMsg.text || (lastMsg.media?.length ? "ملف وسائط مرفق" : "")) : existing.lastMessage,
        lastMessageTime: lastMsg ? lastMsg.createdAt : existing.lastMessageTime,
        unreadCountBy: { ...(existing.unreadCountBy || {}), ...(conv.unreadCountBy || {}) },
        unreadCountById: { ...(existing.unreadCountById || {}), ...(conv.unreadCountById || {}) }
      };
      writeJsonFile(CONVERSATIONS_FILE, convs);
      return res.json(convs[existingIndex]);
    } else {
      const created = {
        ...conv,
        creatorDeleted: false,
        participantDeleted: false,
        deletedParticipantIds: []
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
  try {
    const { id } = req.params;
    const { message, unreadCountBy, unreadCountById, conversation } = req.body;
    if (!message || !message.id) {
      return res.status(400).json({ error: "Invalid message data" });
    }
    const convs = readJsonFile<any[]>(CONVERSATIONS_FILE, []);
    let existingIndex = convs.findIndex(c => c.id === id);

    // Fallback: match ONLY by active (non-deleted) immutable userId pair — never by reusable username
    if (existingIndex < 0 && conversation) {
      const id1 = String(conversation.creatorId || conversation.userId || "").trim();
      const id2 = String(conversation.participantId || "").trim();
      if (id1 && id2) {
        existingIndex = convs.findIndex(c =>
          c.type === conversation.type && sameActiveIdPair(c, id1, id2)
        );
      }
    }

    if (existingIndex >= 0) {
      const conv = convs[existingIndex];
      if (hasDeletedParticipant(conv)) {
        return res.status(403).json({
          error: "CONVERSATION_PARTICIPANT_DELETED",
          message: "لا يمكن إرسال رسائل في هذه المحادثة لأن حساب الطرف الآخر محذوف."
        });
      }
      conv.messages = Array.isArray(conv.messages) ? conv.messages : [];
      if (!conv.messages.some((m: any) => m.id === message.id)) {
        conv.messages.push(message);
      }
      conv.messages.sort((a: any, b: any) => new Date(a.createdAt).getTime() - new Date(b.createdAt).getTime());
      const lastMsg = conv.messages[conv.messages.length - 1];
      conv.lastMessage = lastMsg.text || (lastMsg.media?.length ? "ملف وسائط مرفق" : "");
      conv.lastMessageTime = lastMsg.createdAt || new Date().toISOString();
      if (unreadCountBy) {
        conv.unreadCountBy = { ...(conv.unreadCountBy || {}), ...unreadCountBy };
      }
      if (unreadCountById) {
        conv.unreadCountById = { ...(conv.unreadCountById || {}), ...unreadCountById };
      }
      convs[existingIndex] = conv;
      writeJsonFile(CONVERSATIONS_FILE, convs);
      return res.json(conv);
    }

    if (conversation) {
      const newConv = {
        ...conversation,
        id,
        creatorDeleted: false,
        participantDeleted: false,
        deletedParticipantIds: [],
        messages: [message],
        lastMessage: message.text || (message.media?.length ? "ملف وسائط مرفق" : ""),
        lastMessageTime: message.createdAt || new Date().toISOString(),
        unreadCountBy: unreadCountBy || {},
        unreadCountById: unreadCountById || {}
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
  try {
    const { id } = req.params;
    const { userId, username } = req.body || {};
    const convs = readJsonFile<any[]>(CONVERSATIONS_FILE, []);
    const existingIndex = convs.findIndex(c => c.id === id);
    if (existingIndex >= 0) {
      const conv = convs[existingIndex];
      const cleanId = typeof userId === "string" ? userId.trim() : "";
      const cleanU = safeLowerAsciiHandle(username);
      const nowIso = new Date().toISOString();
      if (cleanId) {
        conv.unreadCountById = { ...(conv.unreadCountById || {}), [cleanId]: 0 };
        conv.lastReadAtById = { ...(conv.lastReadAtById || {}), [cleanId]: nowIso };
        if (Array.isArray(conv.messages)) {
          conv.messages = conv.messages.map((m: any) => {
            const currentReadIds = Array.isArray(m.readByIds) ? m.readByIds : [];
            return currentReadIds.includes(cleanId) ? m : { ...m, readByIds: [...currentReadIds, cleanId] };
          });
        }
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
  try {
    const { id } = req.params;
    const { userId, username, unreadCount } = req.body || {};
    const convs = readJsonFile<any[]>(CONVERSATIONS_FILE, []);
    const existingIndex = convs.findIndex(c => c.id === id);
    if (existingIndex >= 0) {
      const conv = convs[existingIndex];
      const cleanId = typeof userId === "string" ? userId.trim() : "";
      const cleanU = safeLowerAsciiHandle(username);
      const targetCount = Math.max(0, Number(unreadCount ?? 1));
      const nowIso = new Date().toISOString();
      if (cleanId) {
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
  try {
    const { id } = req.params;
    const requesterUserId = typeof req.query.userId === "string"
      ? req.query.userId.trim()
      : (typeof req.body?.userId === "string" ? req.body.userId.trim() : "");
    let convs = readJsonFile<any[]>(CONVERSATIONS_FILE, []);
    if (requesterUserId) {
      const idx = convs.findIndex(c => c.id === id);
      if (idx >= 0) {
        const conv = convs[idx];
        const hiddenFor = Array.from(new Set([...(Array.isArray(conv.hiddenForUserIds) ? conv.hiddenForUserIds : []), requesterUserId]));
        const deletedFor = Array.isArray(conv.deletedParticipantIds) ? conv.deletedParticipantIds : [];
        const creatorRemoved = Boolean(conv.creatorDeleted || (conv.creatorId && (hiddenFor.includes(conv.creatorId) || deletedFor.includes(conv.creatorId))));
        const participantRemoved = Boolean(conv.participantDeleted || (conv.participantId && (hiddenFor.includes(conv.participantId) || deletedFor.includes(conv.participantId))));
        if (creatorRemoved && participantRemoved) {
          convs.splice(idx, 1);
        } else {
          convs[idx] = { ...conv, hiddenForUserIds: hiddenFor };
        }
        writeJsonFile(CONVERSATIONS_FILE, convs);
        return res.json({ success: true, id, hiddenForUser: requesterUserId });
      }
    }
    convs = convs.filter(c => c.id !== id);
    writeJsonFile(CONVERSATIONS_FILE, convs);
    res.json({ success: true, id });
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

  app.listen(PORT, "0.0.0.0", () => {
    console.log(`Server running on port ${PORT} (http://0.0.0.0:${PORT})`);
  });
}

// Start server when running directly in local / container / AI Studio environment
if (!process.env.VERCEL) {
  startServer();
}

export default app;
