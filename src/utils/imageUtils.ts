/**
 * Shared client-side image validation, resizing, and WebP conversion utilities.
 * - Accepts PNG, JPEG, WebP, AVIF, and GIF (keeps GIF untouched to preserve animation).
 * - Rejects SVG uploads to prevent embedded script vectors.
 * - Compresses raster uploads into WebP with sensible size budgets so requests
 *   stay well below server body limits and Firestore's 1 MiB document limit.
 */

export const SUPPORTED_IMAGE_MIME_TYPES = new Set([
  'image/png',
  'image/jpeg',
  'image/webp',
  'image/avif',
  'image/gif',
]);

export const ACCEPTED_IMAGE_TYPES =
  'image/png,image/jpeg,image/webp,image/avif,image/gif';

export const ACCEPTED_MEDIA_TYPES =
  'image/png,image/jpeg,image/webp,image/avif,image/gif,video/*';

export const SAFE_DATA_IMAGE_BASE64_RX =
  /^data:image\/(png|jpeg|jpg|webp|avif|gif);base64,[a-z0-9+/=]+$/i;

const EXT_TO_IMAGE_MIME: Record<string, string> = {
  png: 'image/png',
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  jfif: 'image/jpeg',
  webp: 'image/webp',
  avif: 'image/avif',
  gif: 'image/gif',
  svg: 'image/svg+xml',
  svgz: 'image/svg+xml',
  heic: 'image/heic',
  heif: 'image/heif',
  bmp: 'image/bmp',
  tif: 'image/tiff',
  tiff: 'image/tiff',
};

const MIME_TO_EXT: Record<string, string> = {
  'image/png': 'png',
  'image/jpeg': 'jpg',
  'image/jpg': 'jpg',
  'image/webp': 'webp',
  'image/avif': 'avif',
  'image/gif': 'gif',
  'image/bmp': 'bmp',
  'video/mp4': 'mp4',
  'video/webm': 'webm',
  'video/ogg': 'ogg',
  'video/quicktime': 'mov',
};

const VIDEO_EXT_RX = /\.(mp4|webm|ogg|ogv|mov|m4v|avi|mkv)$/i;

export interface CompressImageOptions {
  maxDimension?: number;
  quality?: number;
  maxInputBytes?: number;
  maxGifBytes?: number;
  targetMaxOutputBytes?: number;
  minQuality?: number;
}

export interface CompressImageResult {
  dataUrl: string;
  mimeType: string;
  originalBytes: number;
  outputBytes: number;
  width: number;
  height: number;
  compressed: boolean;
}

function getFileExtension(name: string): string {
  const clean = (name || '').trim().toLowerCase();
  const dotIdx = clean.lastIndexOf('.');
  if (dotIdx <= 0 || dotIdx === clean.length - 1) return '';
  return clean.slice(dotIdx + 1);
}

/**
 * Resolves a file's image MIME type with extension fallback when `file.type`
 * is missing (common for .avif / .webp on some OS/browser combinations).
 */
export function detectImageMime(file: Pick<File, 'type' | 'name'>): string {
  const rawType = (file.type || '').trim().toLowerCase();
  if (rawType === 'image/jpg') return 'image/jpeg';
  if (rawType) return rawType;
  const ext = getFileExtension(file.name);
  return EXT_TO_IMAGE_MIME[ext] || '';
}

export function isVideoFile(file: Pick<File, 'type' | 'name'>): boolean {
  const rawType = (file.type || '').trim().toLowerCase();
  if (rawType.startsWith('video/')) return true;
  if (!rawType && VIDEO_EXT_RX.test(file.name || '')) return true;
  return false;
}

export function isSupportedUploadImage(file: Pick<File, 'type' | 'name'>): boolean {
  const mime = detectImageMime(file);
  if (!mime || mime === 'image/svg+xml') return false;
  return SUPPORTED_IMAGE_MIME_TYPES.has(mime);
}

export function isSafeClientDataImageUrl(url: unknown): boolean {
  if (typeof url !== 'string') return false;
  return SAFE_DATA_IMAGE_BASE64_RX.test(url.trim());
}

export function estimateDataUrlBytes(dataUrl: string): number {
  const commaIdx = dataUrl.indexOf(',');
  if (commaIdx < 0) return dataUrl.length;
  const b64 = dataUrl.slice(commaIdx + 1).trim();
  const padding = b64.endsWith('==') ? 2 : b64.endsWith('=') ? 1 : 0;
  return Math.max(0, Math.floor((b64.length * 3) / 4) - padding);
}

export function readFileAsDataUrl(file: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === 'string') resolve(reader.result);
      else reject(new Error('تعذر قراءة محتوى الملف.'));
    };
    reader.onerror = () => reject(new Error('حدث خطأ أثناء قراءة ملف الصورة، يرجى المحاولة مرة أخرى.'));
    reader.readAsDataURL(file);
  });
}

async function decodeImageSource(file: File): Promise<{
  source: CanvasImageSource;
  width: number;
  height: number;
  cleanup: () => void;
}> {
  if (typeof createImageBitmap === 'function') {
    try {
      const bitmap = await createImageBitmap(file);
      return {
        source: bitmap,
        width: bitmap.width,
        height: bitmap.height,
        cleanup: () => {
          try {
            bitmap.close();
          } catch {}
        },
      };
    } catch {
      // Fall through to HTMLImageElement decoding
    }
  }

  const objectUrl = URL.createObjectURL(file);
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => {
      resolve({
        source: img,
        width: img.naturalWidth || img.width,
        height: img.naturalHeight || img.height,
        cleanup: () => URL.revokeObjectURL(objectUrl),
      });
    };
    img.onerror = () => {
      URL.revokeObjectURL(objectUrl);
      reject(new Error('تعذر فك ترميز الصورة. تأكد من أن الصيغة مدعومة في متصفحك (PNG, JPG, WEBP, AVIF, GIF).'));
    };
    img.src = objectUrl;
  });
}

function renderToCanvas(
  source: CanvasImageSource,
  width: number,
  height: number
): HTMLCanvasElement {
  const canvas = document.createElement('canvas');
  canvas.width = Math.max(1, Math.round(width));
  canvas.height = Math.max(1, Math.round(height));
  const ctx = canvas.getContext('2d');
  if (!ctx) {
    throw new Error('تعذر تهيئة محرك معالجة الصور في المتصفح.');
  }
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(source, 0, 0, canvas.width, canvas.height);
  return canvas;
}

function canvasToWebPDataUrl(canvas: HTMLCanvasElement, quality: number): string {
  try {
    return canvas.toDataURL('image/webp', quality);
  } catch {
    return '';
  }
}

/**
 * Validates, resizes, and compresses an uploaded raster image to WebP.
 * Preserves animated GIFs and falls back to the original file if WebP export
 * is unsupported or larger than the original payload.
 */
export async function compressImageToWebP(
  file: File,
  options: CompressImageOptions = {}
): Promise<CompressImageResult> {
  const maxDimension = options.maxDimension ?? 1600;
  const initialQuality = options.quality ?? 0.8;
  const maxInputBytes = options.maxInputBytes ?? 10 * 1024 * 1024;
  const targetMaxOutputBytes = options.targetMaxOutputBytes ?? 350 * 1024;
  const minQuality = options.minQuality ?? 0.55;

  const mime = detectImageMime(file);
  if (mime === 'image/svg+xml') {
    throw new Error('صور SVG غير مدعومة لأسباب أمنية. يرجى اختيار صورة بصيغة PNG أو JPG أو WEBP أو AVIF أو GIF.');
  }
  if (!isSupportedUploadImage(file)) {
    throw new Error('يرجى اختيار ملف صورة صالح بتنسيق (PNG, JPG, JPEG, WEBP, AVIF, GIF).');
  }
  if (file.size > maxInputBytes) {
    const maxMb = Math.round(maxInputBytes / (1024 * 1024));
    throw new Error(`حجم الصورة كبير جداً، الحد الأقصى المسموح هو ${maxMb} ميغابايت.`);
  }

  // Keep GIF files intact so animated frames are preserved (capped for Firestore 1 MiB limit).
  if (mime === 'image/gif') {
    const maxGifBytes = options.maxGifBytes ?? 700 * 1024;
    if (file.size > maxGifBytes) {
      const maxKb = Math.round(maxGifBytes / 1024);
      throw new Error(`حجم صورة GIF المتحركة كبير جداً. يرجى اختيار ملف أصغر من ${maxKb} كيلوبايت.`);
    }
    const rawDataUrl = await readFileAsDataUrl(file);
    return {
      dataUrl: rawDataUrl,
      mimeType: 'image/gif',
      originalBytes: file.size,
      outputBytes: estimateDataUrlBytes(rawDataUrl),
      width: 0,
      height: 0,
      compressed: false,
    };
  }

  const decoded = await decodeImageSource(file);
  try {
    const origW = decoded.width;
    const origH = decoded.height;
    if (!origW || !origH) {
      throw new Error('أبعاد الصورة غير صالحة.');
    }

    const scale = Math.min(1, maxDimension / Math.max(origW, origH));
    let targetW = Math.max(1, Math.round(origW * scale));
    let targetH = Math.max(1, Math.round(origH * scale));
    let canvas = renderToCanvas(decoded.source, targetW, targetH);

    let bestUrl = canvasToWebPDataUrl(canvas, initialQuality);
    let isWebp = bestUrl.startsWith('data:image/webp;base64,');

    if (isWebp) {
      let quality = initialQuality;
      let bytes = estimateDataUrlBytes(bestUrl);

      // Step quality down until we fit the target budget (protects Firestore 1 MiB limit).
      while (bytes > targetMaxOutputBytes && quality > minQuality + 0.01) {
        quality = Math.max(minQuality, Number((quality - 0.08).toFixed(2)));
        const candidate = canvasToWebPDataUrl(canvas, quality);
        if (!candidate.startsWith('data:image/webp;base64,')) break;
        bestUrl = candidate;
        bytes = estimateDataUrlBytes(candidate);
      }

      // If still over budget on very detailed images, shrink dimensions once more.
      let shrinkTries = 0;
      while (bytes > targetMaxOutputBytes && Math.max(targetW, targetH) > 480 && shrinkTries < 2) {
        shrinkTries += 1;
        targetW = Math.max(1, Math.round(targetW * 0.78));
        targetH = Math.max(1, Math.round(targetH * 0.78));
        canvas = renderToCanvas(decoded.source, targetW, targetH);
        const candidate = canvasToWebPDataUrl(canvas, minQuality);
        if (!candidate.startsWith('data:image/webp;base64,')) break;
        bestUrl = candidate;
        bytes = estimateDataUrlBytes(candidate);
      }

      if (bytes <= file.size || file.size > targetMaxOutputBytes) {
        return {
          dataUrl: bestUrl,
          mimeType: 'image/webp',
          originalBytes: file.size,
          outputBytes: bytes,
          width: targetW,
          height: targetH,
          compressed: true,
        };
      }
    }

    // Fallback: keep original if WebP export isn't supported or produced a larger file.
    const originalDataUrl = await readFileAsDataUrl(file);
    return {
      dataUrl: originalDataUrl,
      mimeType: mime,
      originalBytes: file.size,
      outputBytes: estimateDataUrlBytes(originalDataUrl),
      width: origW,
      height: origH,
      compressed: false,
    };
  } finally {
    decoded.cleanup();
  }
}

/**
 * Determines the appropriate file extension when downloading media from a
 * data: URI or HTTP(S) URL (prevents saving WebP/AVIF/PNG files as .jpg).
 */
export function getImageExtensionFromUrl(
  url: string,
  fallbackType: 'image' | 'video' = 'image'
): string {
  const trimmed = (url || '').trim();
  const dataMatch = /^data:([a-z0-9.+-]+\/[a-z0-9.+-]+);/i.exec(trimmed);
  if (dataMatch) {
    const ext = MIME_TO_EXT[dataMatch[1].toLowerCase()];
    if (ext) return ext;
  }
  try {
    const parsed = new URL(trimmed, 'https://example.com');
    const fm = parsed.searchParams.get('fm')?.toLowerCase();
    if (fm && ['webp', 'avif', 'png', 'jpg', 'jpeg', 'gif', 'mp4', 'webm'].includes(fm)) {
      return fm === 'jpeg' ? 'jpg' : fm;
    }
    const extMatch = /\.([a-z0-9]{2,5})$/i.exec(parsed.pathname);
    if (extMatch) {
      const ext = extMatch[1].toLowerCase();
      if (['webp', 'avif', 'png', 'jpg', 'jpeg', 'gif', 'bmp', 'mp4', 'webm', 'ogg', 'mov'].includes(ext)) {
        return ext === 'jpeg' ? 'jpg' : ext;
      }
    }
  } catch {
    // ignore URL parse failures and fall back
  }
  return fallbackType === 'video' ? 'mp4' : 'jpg';
}
