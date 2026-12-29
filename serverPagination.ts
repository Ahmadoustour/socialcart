export const DEFAULT_PAGE_LIMIT = 20;
export const MAX_PAGE_LIMIT = 100;
export const MAX_CURSOR_LENGTH = 512;

export interface ParsedCursor {
  k: number | string;
  id: string;
}

export interface PaginationParams {
  limit: number;
  cursor: ParsedCursor | null;
}

export interface ParsePaginationResult {
  ok: boolean;
  params?: PaginationParams;
  error?: "INVALID_LIMIT" | "INVALID_CURSOR";
  message?: string;
}

export interface PaginatedResult<T> {
  items: T[];
  nextCursor: string | null;
  hasMore: boolean;
  meta: {
    limit: number;
    total: number;
    [key: string]: any;
  };
}

export function hasPaginationParams(query: Record<string, any> | undefined): boolean {
  if (!query || typeof query !== "object") return false;
  const paginatedFlag = String(query.paginated ?? "").trim().toLowerCase();
  if (paginatedFlag === "1" || paginatedFlag === "true") return true;
  if (query.limit !== undefined && String(query.limit).trim() !== "") return true;
  if (query.cursor !== undefined && String(query.cursor).trim() !== "") return true;
  if (query.before !== undefined && String(query.before).trim() !== "") return true;
  return false;
}

export function encodeCursor(sortKey: number | string, id: string): string {
  const payload = JSON.stringify({ k: sortKey, id: String(id) });
  return Buffer.from(payload, "utf8").toString("base64url");
}

export function decodeCursor(raw: unknown): ParsedCursor | null {
  if (typeof raw !== "string") return null;
  const trimmed = raw.trim();
  if (!trimmed || trimmed.length > MAX_CURSOR_LENGTH) return null;
  if (!/^[A-Za-z0-9_-]+$/.test(trimmed)) return null;
  try {
    const json = Buffer.from(trimmed, "base64url").toString("utf8");
    const parsed = JSON.parse(json);
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return null;
    const { k, id } = parsed as { k: unknown; id: unknown };
    if (typeof id !== "string" || !id.trim() || id.length > 200) return null;
    if (typeof k === "number") {
      if (!Number.isFinite(k)) return null;
      return { k, id };
    }
    if (typeof k === "string" && k.length <= 256) {
      return { k, id };
    }
    return null;
  } catch {
    return null;
  }
}

export function parsePaginationParams(
  query: Record<string, any> | undefined,
  defaultLimit = DEFAULT_PAGE_LIMIT,
  cursorParamName: "cursor" | "before" = "cursor"
): ParsePaginationResult {
  const q = query || {};
  let limit = defaultLimit;

  if (q.limit !== undefined && String(q.limit).trim() !== "") {
    const rawLimit = String(q.limit).trim();
    if (!/^\d+$/.test(rawLimit)) {
      return {
        ok: false,
        error: "INVALID_LIMIT",
        message: "قيمة limit يجب أن تكون عدداً صحيحاً موجباً."
      };
    }
    const parsed = Number(rawLimit);
    if (!Number.isFinite(parsed) || parsed < 1) {
      return {
        ok: false,
        error: "INVALID_LIMIT",
        message: "قيمة limit يجب أن تكون 1 على الأقل."
      };
    }
    limit = Math.min(MAX_PAGE_LIMIT, Math.floor(parsed));
  }

  const rawCursorVal = cursorParamName === "before"
    ? (q.before ?? q.cursor)
    : q.cursor;
  let cursor: ParsedCursor | null = null;

  if (rawCursorVal !== undefined && String(rawCursorVal).trim() !== "") {
    const decoded = decodeCursor(String(rawCursorVal));
    if (!decoded) {
      return {
        ok: false,
        error: "INVALID_CURSOR",
        message: "مؤشر الصفحة (cursor) غير صالح."
      };
    }
    cursor = decoded;
  }

  return { ok: true, params: { limit, cursor } };
}

function compareKeys(a: number | string, b: number | string): number {
  if (typeof a === "number" && typeof b === "number") {
    return a === b ? 0 : a < b ? -1 : 1;
  }
  return String(a).localeCompare(String(b));
}

export function paginateKeyset<T>(options: {
  items: T[];
  limit: number;
  cursor: ParsedCursor | null;
  getSortKey: (item: T) => number | string;
  getId: (item: T) => string;
  direction?: "desc" | "asc";
  extraMeta?: Record<string, any>;
}): PaginatedResult<T> {
  const { items, limit, cursor, getSortKey, getId, direction = "desc", extraMeta } = options;
  const total = items.length;

  let filtered = items;
  if (cursor) {
    filtered = items.filter(item => {
      const k = getSortKey(item);
      const id = String(getId(item) || "");
      const cmp = compareKeys(k, cursor.k);
      if (direction === "desc") {
        if (cmp < 0) return true;
        if (cmp === 0 && id.localeCompare(cursor.id) < 0) return true;
        return false;
      }
      if (cmp > 0) return true;
      if (cmp === 0 && id.localeCompare(cursor.id) > 0) return true;
      return false;
    });
  }

  const hasMore = filtered.length > limit;
  const pageItems = hasMore ? filtered.slice(0, limit) : filtered;
  const lastItem = pageItems.length > 0 ? pageItems[pageItems.length - 1] : null;
  const nextCursor = hasMore && lastItem ? encodeCursor(getSortKey(lastItem), String(getId(lastItem) || "")) : null;

  return {
    items: pageItems,
    nextCursor,
    hasMore,
    meta: {
      limit,
      total,
      ...(extraMeta || {})
    }
  };
}

export function toEpochMs(value: unknown): number {
  if (typeof value === "number" && Number.isFinite(value)) return value;
  const ms = new Date(String(value || 0)).getTime();
  return Number.isFinite(ms) ? ms : 0;
}

export const MAX_SEARCH_QUERY_LENGTH = 120;

export function normalizeSearchQuery(raw: unknown, maxLen = MAX_SEARCH_QUERY_LENGTH): string {
  if (typeof raw !== "string") return "";
  const trimmed = raw.trim();
  if (!trimmed) return "";
  return trimmed.slice(0, maxLen).toLowerCase();
}

export function stripSearchPrefix(q: string): string {
  return q.replace(/^[#@]+/, "").trim();
}

const ORDER_STATUS_ALIASES: Record<string, string[]> = {
  completed: ["completed", "مكتمل", "مكتملة", "تم الشراء", "ناجح"],
  refund_requested: ["refund_requested", "قيد المراجعة", "طلب استرجاع", "استرجاع", "مراجعة"],
  refunded: ["refunded", "مسترجع", "مسترد", "تم الاسترجاع"],
  pending: ["pending", "معلق", "قيد الانتظار"],
  cancelled: ["cancelled", "canceled", "ملغي", "ملغى"]
};

export function matchesOrderStatusQuery(status: unknown, q: string): boolean {
  const s = String(status || "").toLowerCase();
  if (!s || !q) return false;
  if (s === q || (q.length >= 2 && s.includes(q))) return true;
  const aliases = ORDER_STATUS_ALIASES[s];
  if (aliases) {
    return aliases.some(a => a === q || (q.length >= 2 && a.includes(q)));
  }
  return false;
}
