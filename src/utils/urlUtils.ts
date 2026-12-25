/**
 * URL validation helpers for safe link opening and media rendering.
 * Prevents javascript:, vbscript:, and non-image data: URIs from reaching DOM sinks.
 */

export function isSafeHttpUrl(rawUrl: unknown): boolean {
  if (typeof rawUrl !== 'string') return false;
  const trimmed = rawUrl.trim();
  if (!trimmed) return false;
  try {
    const parsed = new URL(trimmed, window.location.origin);
    return parsed.protocol === 'https:' || parsed.protocol === 'http:';
  } catch {
    return false;
  }
}

export function getSafeHttpUrl(rawUrl: unknown): string | null {
  if (!isSafeHttpUrl(rawUrl)) return null;
  try {
    return new URL(String(rawUrl).trim(), window.location.origin).href;
  } catch {
    return null;
  }
}

const SAFE_DATA_IMAGE_RX = /^data:image\/(png|jpeg|jpg|gif|webp|avif|bmp);base64,[a-z0-9+/=]+$/i;
const SAFE_DATA_VIDEO_RX = /^data:video\/(mp4|webm|ogg);base64,[a-z0-9+/=]+$/i;

export function getSafeMediaUrl(rawUrl: unknown, fallback = ''): string {
  if (typeof rawUrl !== 'string') return fallback;
  const trimmed = rawUrl.trim();
  if (!trimmed) return fallback;
  if (trimmed.startsWith('blob:')) return trimmed;
  if (SAFE_DATA_IMAGE_RX.test(trimmed) || SAFE_DATA_VIDEO_RX.test(trimmed)) return trimmed;
  if (trimmed.startsWith('/') && !trimmed.startsWith('//')) return trimmed;
  try {
    const parsed = new URL(trimmed, window.location.origin);
    if (parsed.protocol === 'https:' || parsed.protocol === 'http:') {
      return parsed.href;
    }
  } catch {
    return fallback;
  }
  return fallback;
}

/**
 * Returns a sanitized video URL with `#t=0.001` appended for first-frame
 * thumbnail rendering, skipping empty URLs, data: URIs, and URLs with fragments.
 */
export function getSafeVideoPreviewUrl(rawUrl: unknown, fallback = ''): string {
  const safeUrl = getSafeMediaUrl(rawUrl, fallback);
  if (!safeUrl || safeUrl.startsWith('data:') || safeUrl.includes('#')) {
    return safeUrl;
  }
  return `${safeUrl}#t=0.001`;
}
