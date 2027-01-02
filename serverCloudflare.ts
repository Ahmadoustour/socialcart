import fs from "fs";
import path from "path";
import crypto from "crypto";

const SAFE_CF_ID_RX = /^[a-zA-Z0-9_-]{8,128}$/;
const DEFAULT_REQUEST_TIMEOUT_MS = 8000;
const FALLBACK_KV_FILENAME = "cloudflare_kv_fallback.json";

interface FallbackKvEntry {
  value: string;
  expiresAt?: number;
}

let fallbackDataDir = path.join(process.cwd(), "data");
let fallbackCache: Map<string, FallbackKvEntry> | null = null;

function sanitizeCfId(raw: string | undefined): string {
  const val = String(raw || "").trim();
  return SAFE_CF_ID_RX.test(val) ? val : "";
}

function getAccountId(): string {
  return sanitizeCfId(process.env.CLOUDFLARE_ACCOUNT_ID);
}

function getApiToken(): string {
  return String(process.env.CLOUDFLARE_API_TOKEN || "").trim();
}

function getKvNamespaceId(): string {
  return sanitizeCfId(process.env.CLOUDFLARE_KV_NAMESPACE_ID);
}

function getD1DatabaseId(): string {
  return sanitizeCfId(process.env.CLOUDFLARE_D1_DATABASE_ID);
}

export function initCloudflareAdapter(options: { dataDir: string }): void {
  if (options.dataDir) {
    fallbackDataDir = path.resolve(options.dataDir);
    fallbackCache = null;
  }
}

export function isCloudflareKvConfigured(): boolean {
  return Boolean(getAccountId() && getApiToken() && getKvNamespaceId());
}

export function isCloudflareD1Configured(): boolean {
  return Boolean(getAccountId() && getApiToken() && getD1DatabaseId());
}

export function isCloudflareConfigured(): boolean {
  return isCloudflareKvConfigured() || isCloudflareD1Configured();
}

export function getCloudflareStatus(): {
  provider: "cloudflare";
  configured: boolean;
  kvEnabled: boolean;
  d1Enabled: boolean;
  mode: "cloudflare" | "local-fallback";
  firebaseRetired: true;
} {
  const kvEnabled = isCloudflareKvConfigured();
  const d1Enabled = isCloudflareD1Configured();
  return {
    provider: "cloudflare",
    configured: kvEnabled || d1Enabled,
    kvEnabled,
    d1Enabled,
    mode: kvEnabled || d1Enabled ? "cloudflare" : "local-fallback",
    firebaseRetired: true,
  };
}

function getFallbackFilePath(): string {
  return path.join(fallbackDataDir, FALLBACK_KV_FILENAME);
}

function ensureFallbackCache(): Map<string, FallbackKvEntry> {
  if (fallbackCache) return fallbackCache;
  fallbackCache = new Map<string, FallbackKvEntry>();
  try {
    const filePath = getFallbackFilePath();
    if (fs.existsSync(filePath)) {
      const raw = JSON.parse(fs.readFileSync(filePath, "utf8")) as Record<string, FallbackKvEntry>;
      const now = Date.now();
      if (raw && typeof raw === "object") {
        for (const [key, entry] of Object.entries(raw)) {
          if (!entry || typeof entry.value !== "string") continue;
          if (entry.expiresAt && entry.expiresAt <= now) continue;
          fallbackCache.set(key, entry);
        }
      }
    }
  } catch (err) {
    console.warn("Notice: Cloudflare local KV fallback load:", err);
  }
  return fallbackCache;
}

function persistFallbackCache(): void {
  try {
    const cache = ensureFallbackCache();
    const now = Date.now();
    const serializedObj: Record<string, FallbackKvEntry> = {};
    for (const [k, v] of cache.entries()) {
      if (v.expiresAt && v.expiresAt <= now) {
        cache.delete(k);
        continue;
      }
      serializedObj[k] = v;
    }
    if (!fs.existsSync(fallbackDataDir)) {
      fs.mkdirSync(fallbackDataDir, { recursive: true });
    }
    const filePath = getFallbackFilePath();
    const tmpPath = `${filePath}.${process.pid}.${Date.now()}.${crypto.randomBytes(4).toString("hex")}.tmp`;
    fs.writeFileSync(tmpPath, JSON.stringify(serializedObj, null, 2), "utf8");
    fs.renameSync(tmpPath, filePath);
  } catch (err) {
    console.warn("Notice: Cloudflare local KV fallback persist:", err);
  }
}

async function cfFetch(url: string, init: RequestInit): Promise<Response> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), DEFAULT_REQUEST_TIMEOUT_MS);
  try {
    return await fetch(url, { ...init, signal: controller.signal });
  } finally {
    clearTimeout(timer);
  }
}

export async function cfKvGet(key: string): Promise<string | null> {
  const safeKey = String(key || "").trim();
  if (!safeKey) return null;

  if (isCloudflareKvConfigured()) {
    const accountId = getAccountId();
    const namespaceId = getKvNamespaceId();
    const token = getApiToken();
    const url = `https://api.cloudflare.com/client/v4/accounts/${accountId}/storage/kv/namespaces/${namespaceId}/values/${encodeURIComponent(safeKey)}`;
    try {
      const res = await cfFetch(url, {
        method: "GET",
        headers: { Authorization: `Bearer ${token}` },
      });
      if (res.status === 404) return null;
      if (!res.ok) {
        console.warn(`Cloudflare KV GET failed (${res.status}) for key prefix.`);
        return null;
      }
      return await res.text();
    } catch (err: any) {
      console.warn("Cloudflare KV GET error:", err?.message || err);
      return null;
    }
  }

  const cache = ensureFallbackCache();
  const entry = cache.get(safeKey);
  if (!entry) return null;
  if (entry.expiresAt && entry.expiresAt <= Date.now()) {
    cache.delete(safeKey);
    persistFallbackCache();
    return null;
  }
  return entry.value;
}

export async function cfKvPut(key: string, value: string, ttlSeconds?: number): Promise<boolean> {
  const safeKey = String(key || "").trim();
  if (!safeKey) return false;
  const serialized = String(value ?? "");

  if (isCloudflareKvConfigured()) {
    const accountId = getAccountId();
    const namespaceId = getKvNamespaceId();
    const token = getApiToken();
    const qs = ttlSeconds && Number.isFinite(ttlSeconds) && ttlSeconds >= 60
      ? `?expiration_ttl=${Math.floor(ttlSeconds)}`
      : "";
    const url = `https://api.cloudflare.com/client/v4/accounts/${accountId}/storage/kv/namespaces/${namespaceId}/values/${encodeURIComponent(safeKey)}${qs}`;
    try {
      const res = await cfFetch(url, {
        method: "PUT",
        headers: {
          Authorization: `Bearer ${token}`,
          "Content-Type": "text/plain; charset=utf-8",
        },
        body: serialized,
      });
      if (!res.ok) {
        console.warn(`Cloudflare KV PUT failed (${res.status}).`);
        return false;
      }
      return true;
    } catch (err: any) {
      console.warn("Cloudflare KV PUT error:", err?.message || err);
      return false;
    }
  }

  const cache = ensureFallbackCache();
  const entry: FallbackKvEntry = { value: serialized };
  if (ttlSeconds && Number.isFinite(ttlSeconds) && ttlSeconds > 0) {
    entry.expiresAt = Date.now() + Math.floor(ttlSeconds) * 1000;
  }
  cache.set(safeKey, entry);
  persistFallbackCache();
  return true;
}

export async function cfKvDelete(key: string): Promise<boolean> {
  const safeKey = String(key || "").trim();
  if (!safeKey) return false;

  if (isCloudflareKvConfigured()) {
    const accountId = getAccountId();
    const namespaceId = getKvNamespaceId();
    const token = getApiToken();
    const url = `https://api.cloudflare.com/client/v4/accounts/${accountId}/storage/kv/namespaces/${namespaceId}/values/${encodeURIComponent(safeKey)}`;
    try {
      const res = await cfFetch(url, {
        method: "DELETE",
        headers: { Authorization: `Bearer ${token}` },
      });
      return res.ok || res.status === 404;
    } catch (err: any) {
      console.warn("Cloudflare KV DELETE error:", err?.message || err);
      return false;
    }
  }

  const cache = ensureFallbackCache();
  const deleted = cache.delete(safeKey);
  if (deleted) persistFallbackCache();
  return true;
}

export async function cfKvList(prefix = ""): Promise<string[]> {
  const safePrefix = String(prefix || "");

  if (isCloudflareKvConfigured()) {
    const accountId = getAccountId();
    const namespaceId = getKvNamespaceId();
    const token = getApiToken();
    const qs = safePrefix ? `?prefix=${encodeURIComponent(safePrefix)}` : "";
    const url = `https://api.cloudflare.com/client/v4/accounts/${accountId}/storage/kv/namespaces/${namespaceId}/keys${qs}`;
    try {
      const res = await cfFetch(url, {
        method: "GET",
        headers: { Authorization: `Bearer ${token}` },
      });
      if (!res.ok) return [];
      const data = (await res.json()) as { result?: Array<{ name?: string }> };
      return Array.isArray(data?.result)
        ? data.result.map((k) => String(k?.name || "")).filter(Boolean)
        : [];
    } catch (err: any) {
      console.warn("Cloudflare KV LIST error:", err?.message || err);
      return [];
    }
  }

  const cache = ensureFallbackCache();
  const now = Date.now();
  const keys: string[] = [];
  for (const [k, v] of cache.entries()) {
    if (v.expiresAt && v.expiresAt <= now) {
      cache.delete(k);
      continue;
    }
    if (!safePrefix || k.startsWith(safePrefix)) keys.push(k);
  }
  return keys;
}

export interface D1QueryResult<T = Record<string, unknown>> {
  success: boolean;
  results: T[];
  error?: string;
}

export async function cfD1Query<T = Record<string, unknown>>(
  sql: string,
  params: unknown[] = []
): Promise<D1QueryResult<T>> {
  if (!isCloudflareD1Configured()) {
    return { success: false, results: [], error: "D1_NOT_CONFIGURED" };
  }
  const accountId = getAccountId();
  const databaseId = getD1DatabaseId();
  const token = getApiToken();
  const url = `https://api.cloudflare.com/client/v4/accounts/${accountId}/d1/database/${databaseId}/query`;

  try {
    const res = await cfFetch(url, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${token}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        sql: String(sql || ""),
        params: Array.isArray(params) ? params : [],
      }),
    });
    if (!res.ok) {
      return { success: false, results: [], error: `D1_HTTP_${res.status}` };
    }
    const payload = (await res.json()) as {
      success?: boolean;
      result?: Array<{ results?: T[]; success?: boolean }>;
      errors?: Array<{ message?: string }>;
    };
    if (!payload?.success) {
      return {
        success: false,
        results: [],
        error: payload?.errors?.[0]?.message || "D1_QUERY_FAILED",
      };
    }
    const first = payload.result?.[0];
    return {
      success: true,
      results: Array.isArray(first?.results) ? first.results : [],
    };
  } catch (err: any) {
    return {
      success: false,
      results: [],
      error: err?.message || "D1_REQUEST_ERROR",
    };
  }
}

export const CLOUDFLARE_D1_SCHEMA_STATEMENTS: string[] = [
  "CREATE TABLE IF NOT EXISTS sc_kv (key TEXT PRIMARY KEY, value TEXT NOT NULL, expires_at INTEGER)",
  "CREATE TABLE IF NOT EXISTS sc_users (id TEXT PRIMARY KEY, username TEXT UNIQUE, email TEXT, data TEXT NOT NULL, updated_at INTEGER NOT NULL)",
  "CREATE TABLE IF NOT EXISTS sc_posts (id TEXT PRIMARY KEY, user_id TEXT, data TEXT NOT NULL, created_at INTEGER NOT NULL)",
  "CREATE TABLE IF NOT EXISTS sc_products (id TEXT PRIMARY KEY, seller_id TEXT, data TEXT NOT NULL, created_at INTEGER NOT NULL)",
  "CREATE TABLE IF NOT EXISTS sc_orders (id TEXT PRIMARY KEY, buyer_id TEXT, seller_id TEXT, data TEXT NOT NULL, created_at INTEGER NOT NULL)",
  "CREATE TABLE IF NOT EXISTS sc_conversations (id TEXT PRIMARY KEY, data TEXT NOT NULL, updated_at INTEGER NOT NULL)",
  "CREATE TABLE IF NOT EXISTS sc_carts (user_id TEXT PRIMARY KEY, data TEXT NOT NULL, version INTEGER NOT NULL DEFAULT 0, updated_at INTEGER NOT NULL)",
];

export async function initCloudflareD1Schema(): Promise<boolean> {
  if (!isCloudflareD1Configured()) return false;
  let allOk = true;
  for (const stmt of CLOUDFLARE_D1_SCHEMA_STATEMENTS) {
    const res = await cfD1Query(stmt);
    if (!res.success) {
      allOk = false;
      console.warn("Cloudflare D1 schema notice:", res.error);
    }
  }
  return allOk;
}

const MIRRORED_COLLECTION_FILES = new Set([
  "users.json",
  "posts.json",
  "products.json",
  "orders.json",
  "conversations.json",
  "carts.json",
  "cart_versions.json",
  "revoked_users.json",
  "sessions.json",
  "revoked_tokens.json",
  "auth_security_state.json",
  "verified_payment_intents.json",
]);

const pendingMirrors = new Map<string, ReturnType<typeof setTimeout>>();

export function scheduleCloudflareKvMirror(filePath: string, serialized: string): void {
  if (!isCloudflareKvConfigured()) return;
  const baseName = path.basename(filePath);
  if (!MIRRORED_COLLECTION_FILES.has(baseName)) return;

  const kvKey = `socialcart_store:${baseName}`;
  const existing = pendingMirrors.get(kvKey);
  if (existing) clearTimeout(existing);

  if (process.env.VERCEL) {
    pendingMirrors.delete(kvKey);
    cfKvPut(kvKey, serialized).catch((err) => {
      console.warn(`Cloudflare KV mirror warning (${baseName}):`, err?.message || err);
    });
    return;
  }

  const timer = setTimeout(() => {
    pendingMirrors.delete(kvKey);
    cfKvPut(kvKey, serialized).catch((err) => {
      console.warn(`Cloudflare KV mirror warning (${baseName}):`, err?.message || err);
    });
  }, 150);
  if (typeof timer.unref === "function") timer.unref();
  pendingMirrors.set(kvKey, timer);
}

export async function hydrateFilesFromCloudflareKv(dataDir: string): Promise<number> {
  if (!isCloudflareKvConfigured()) return 0;
  let hydrated = 0;
  for (const baseName of MIRRORED_COLLECTION_FILES) {
    try {
      const remote = await cfKvGet(`socialcart_store:${baseName}`);
      if (!remote) continue;
      const targetPath = path.join(dataDir, baseName);
      if (!fs.existsSync(targetPath)) {
        JSON.parse(remote); // validate JSON before writing
        fs.writeFileSync(targetPath, remote, "utf8");
        hydrated += 1;
      }
    } catch (err) {
      console.warn(`Cloudflare KV hydrate warning (${baseName}):`, err);
    }
  }
  return hydrated;
}
