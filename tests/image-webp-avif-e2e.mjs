import { chromium } from 'playwright';
import { spawn } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

// Real Playwright E2E test suite for WebP/AVIF support, client-side Canvas compression,
// upload UX/error states, Lightbox download/isFileName, Vite .avif MIME, localStorage quota resilience,
// and RobotVerification SVG CAPTCHA regression check.
// Runs against an isolated temp SOCIALCART_DATA_DIR on port 3205 so /data is never touched.

const PORT = Number(process.env.IMAGE_E2E_PORT) || 3205;
const BASE_URL = `http://127.0.0.1:${PORT}`;
const DEV_VITE_URL = process.env.DEV_VITE_URL || 'http://127.0.0.1:3000';
const DIST_SERVER = path.join(process.cwd(), 'dist', 'server.cjs');
const TEMP_DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'socialcart-img-e2e-'));
const TEST_BOT_SECRET = 'socialcart_img_e2e_secret_0123456789abcdef';
const SESSION_SECRET = crypto.randomBytes(32).toString('hex');

const FALLBACK_CHROMIUM_PATHS = [
  '/ms-playwright/chrome-headless-shell-linux64/chrome-headless-shell',
  '/ms-playwright/chromium_headless_shell-1247/chrome-headless-shell-linux64/chrome-headless-shell',
  '/usr/bin/chromium',
  '/usr/bin/chromium-browser',
  '/usr/bin/google-chrome',
];

function resolveExecutablePath() {
  if (process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH) {
    return process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH;
  }
  try {
    const defaultPath = chromium.executablePath();
    if (defaultPath && fs.existsSync(defaultPath)) return undefined;
  } catch {}
  for (const candidate of FALLBACK_CHROMIUM_PATHS) {
    if (fs.existsSync(candidate)) return candidate;
  }
  return undefined;
}

let passed = 0;
let failed = 0;
function check(name, ok, detail = '') {
  if (ok) {
    passed += 1;
    console.log(`✅ [PASS] ${name}`);
  } else {
    failed += 1;
    console.error(`❌ [FAIL] ${name}${detail ? ` — ${detail}` : ''}`);
  }
}

async function waitForServer(url, timeoutMs = 20000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    try {
      const res = await fetch(`${url}/api/health`);
      if (res.ok) return;
    } catch {}
    await new Promise((r) => setTimeout(r, 200));
  }
  throw new Error(`Server did not start at ${url}`);
}

async function apiReq(method, route, body, headers = {}) {
  const res = await fetch(`${BASE_URL}${route}`, {
    method,
    headers: {
      ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}),
      ...headers,
    },
    body: body !== undefined ? JSON.stringify(body) : undefined,
  });
  let json = null;
  try { json = await res.json(); } catch {}
  return { status: res.status, json, headers: res.headers };
}

function extractCookieValue(headers, name = 'sc_session') {
  const raw = typeof headers.getSetCookie === 'function'
    ? headers.getSetCookie()
    : (headers.get('set-cookie') ? [headers.get('set-cookie')] : []);
  for (const c of raw) {
    const pair = c.split(';')[0].trim();
    if (pair.startsWith(`${name}=`)) return pair.slice(name.length + 1);
  }
  return '';
}

async function createAccount(tag) {
  const runId = `${tag}_${Date.now().toString().slice(-6)}`;
  const email = `e2e_${runId}@gmail.com`;
  const username = `e2e_${runId}`.slice(0, 20);
  const password = 'StrongE2EPassword#123';
  const hdrs = {
    'X-Live-Test-Secret': TEST_BOT_SECRET,
    'User-Agent': 'Mozilla/5.0 SocialCart-ImageE2E/1.0',
    'Accept-Language': 'ar,en;q=0.9',
  };
  const reg = await apiReq('POST', '/api/users', {
    displayName: `مختبر صور ${tag}`,
    username,
    email,
    password,
  }, hdrs);
  const user = reg.json?.user || reg.json;
  let sessionVal = extractCookieValue(reg.headers, 'sc_session');
  if (!sessionVal) {
    const login = await apiReq('POST', '/api/auth/login', { identifier: email, password }, hdrs);
    sessionVal = extractCookieValue(login.headers, 'sc_session');
  }
  if (!user?.id || !sessionVal) {
    throw new Error(`Account setup failed for ${tag}: ${reg.status} ${JSON.stringify(reg.json)}`);
  }
  return { user, sessionVal, email, username, password };
}

function makeMinimalGifBuffer(extraBytes = 0) {
  // Valid 1x1 GIF89a header + optional comment extension padding + trailer (0x3B)
  const header = Buffer.from([
    0x47, 0x49, 0x46, 0x38, 0x39, 0x61, // GIF89a
    0x01, 0x00, 0x01, 0x00,             // 1x1
    0x80, 0x00, 0x00,                   // GCT flag
    0xff, 0x00, 0x00, 0x00, 0x00, 0x00, // 2 colors
    0x2c, 0x00, 0x00, 0x00, 0x00, 0x01, 0x00, 0x01, 0x00, 0x00, // Image desc
    0x02, 0x02, 0x44, 0x01, 0x00,       // LZW data
  ]);
  const chunks = [header];
  if (extraBytes > 0) {
    chunks.push(Buffer.from([0x21, 0xfe])); // Comment extension
    let rem = extraBytes;
    while (rem > 0) {
      const sz = Math.min(255, rem);
      chunks.push(Buffer.from([sz]));
      chunks.push(Buffer.alloc(sz, 0x41));
      rem -= sz;
    }
    chunks.push(Buffer.from([0x00])); // block terminator
  }
  chunks.push(Buffer.from([0x3b])); // trailer
  return Buffer.concat(chunks);
}

async function generateFixtures(page) {
  const generated = await page.evaluate(async () => {
    const noisyCanvas = (w, h, mime, q) => {
      const c = document.createElement('canvas');
      c.width = w;
      c.height = h;
      const ctx = c.getContext('2d');
      const img = ctx.createImageData(w, h);
      let s = 1337;
      for (let i = 0; i < img.data.length; i += 4) {
        s = (s * 1664525 + 1013904223) >>> 0;
        const x = (i / 4) % w;
        const y = Math.floor((i / 4) / w);
        img.data[i] = ((x ^ y) + (s & 63)) & 255;
        img.data[i + 1] = ((x * 2 + y) + ((s >> 8) & 63)) & 255;
        img.data[i + 2] = ((y * 2) + ((s >> 16) & 63)) & 255;
        img.data[i + 3] = 255;
      }
      ctx.putImageData(img, 0, 0);
      return c.toDataURL(mime, q);
    };
    const solidCanvas = (w, h, mime, q) => {
      const c = document.createElement('canvas');
      c.width = w;
      c.height = h;
      const ctx = c.getContext('2d');
      const grad = ctx.createLinearGradient(0, 0, w, h);
      grad.addColorStop(0, '#4f46e5');
      grad.addColorStop(1, '#06b6d4');
      ctx.fillStyle = grad;
      ctx.fillRect(0, 0, w, h);
      return c.toDataURL(mime, q);
    };

    const bigPng = noisyCanvas(2000, 1400, 'image/png');
    const medJpg = noisyCanvas(1200, 900, 'image/jpeg', 0.92);
    const tinyPng = solidCanvas(12, 12, 'image/png');
    const avatarPng = noisyCanvas(1200, 1200, 'image/png');
    const smallWebp = solidCanvas(64, 64, 'image/webp', 0.9);
    const canWebp = smallWebp.startsWith('data:image/webp');
    return { bigPng, medJpg, tinyPng, avatarPng, smallWebp, canWebp };
  });

  const b64ToBuf = (uri) => Buffer.from(uri.split(',')[1], 'base64');
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'socialcart-img-fixtures-'));
  const write = (name, buf) => {
    const p = path.join(tmpDir, name);
    fs.writeFileSync(p, buf);
    return p;
  };

  return {
    tmpDir,
    canWebp: generated.canWebp,
    bigPngBuf: b64ToBuf(generated.bigPng),
    bigPngPath: write('big_photo.png', b64ToBuf(generated.bigPng)),
    medJpgPath: write('med_photo.jpg', b64ToBuf(generated.medJpg)),
    tinyPngPath: write('tiny_dot.png', b64ToBuf(generated.tinyPng)),
    tinyPngSize: b64ToBuf(generated.tinyPng).length,
    avatarPngPath: write('avatar_large.png', b64ToBuf(generated.avatarPng)),
    smallWebpPath: write('sample.webp', b64ToBuf(generated.smallWebp)),
    smallWebpBuf: b64ToBuf(generated.smallWebp),
    smallGifPath: write('anim_ok.gif', makeMinimalGifBuffer(2048)),
    bigGifPath: write('anim_too_big.gif', makeMinimalGifBuffer(750 * 1024)),
    svgPath: write('evil.svg', Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>')),
    heicPath: write('photo.heic', Buffer.from('FAKE_HEIC_DATA')),
    doubleExtPath: write('photo.avif.exe', Buffer.from('MZ_FAKE_EXEC')),
    corruptWebpPath: write('corrupt.webp', Buffer.from('NOT_A_VALID_WEBP_HEADER_12345')),
    over6MbPngPath: write('over_6mb.png', Buffer.concat([b64ToBuf(generated.tinyPng), Buffer.alloc(6.5 * 1024 * 1024, 0x00)])),
    over10MbPngPath: write('over_10mb.png', Buffer.concat([b64ToBuf(generated.tinyPng), Buffer.alloc(10.5 * 1024 * 1024, 0x00)])),
  };
}

async function getImgMeta(page, dataUrl) {
  return page.evaluate((src) => new Promise((resolve) => {
    const img = new Image();
    img.onload = () => resolve({ ok: true, w: img.naturalWidth, h: img.naturalHeight, len: src.length });
    img.onerror = () => resolve({ ok: false, w: 0, h: 0, len: src.length });
    img.src = src;
  }), dataUrl);
}

async function main() {
  if (!fs.existsSync(DIST_SERVER)) {
    throw new Error('dist/server.cjs not found. Run npm run build first.');
  }

  const serverProc = spawn('node', [DIST_SERVER], {
    env: {
      ...process.env,
      NODE_ENV: 'production',
      PORT: String(PORT),
      SOCIALCART_DATA_DIR: TEMP_DATA_DIR,
      SESSION_SECRET,
      LIVE_TEST_BOT_SECRET: TEST_BOT_SECRET,
    },
    stdio: ['ignore', 'pipe', 'pipe'],
  });

  let browser;
  let fixtures;
  const pageErrors = [];
  const tempAvifPublicPath = path.join(process.cwd(), 'public', 'assets', 'aistudio', '__tmp_e2e_avif_test.avif');

  try {
    await waitForServer(BASE_URL);
    const userA = await createAccount('a');
    const userB = await createAccount('b');

    const executablePath = resolveExecutablePath();
    browser = await chromium.launch({
      headless: true,
      ...(executablePath ? { executablePath } : {}),
      args: ['--no-sandbox', '--disable-setuid-sandbox'],
    });

    const context = await browser.newContext({
      viewport: { width: 1440, height: 900 },
      acceptDownloads: true,
    });

    // Authenticate browser context cleanly
    await context.addCookies([{
      name: 'sc_session',
      value: userA.sessionVal,
      domain: '127.0.0.1',
      path: '/',
      httpOnly: true,
      sameSite: 'Lax',
    }]);

    await context.addInitScript(({ user }) => {
      try {
        if (!localStorage.getItem('socialcart_logged_in')) {
          localStorage.setItem('socialcart_logged_in', 'true');
        }
        if (!localStorage.getItem('socialcart_user')) {
          localStorage.setItem('socialcart_user', JSON.stringify(user));
        }
      } catch {}
    }, { user: userA.user });

    const page = await context.newPage();
    const lastDialogs = [];
    page.on('dialog', async (d) => {
      lastDialogs.push(d.message());
      await d.dismiss().catch(() => {});
    });
    page.on('pageerror', (err) => {
      if (!String(err?.message || '').includes('WebSocket')) {
        pageErrors.push(err.message);
      }
    });

    // Track scan-url and scan-content calls
    let scanUrlCalls = [];
    let scanContentCalls = [];
    page.on('request', (r) => {
      const u = r.url();
      if (u.includes('/api/security/scan-url')) {
        scanUrlCalls.push({ url: u, postData: r.postData() || '' });
      }
      if (u.includes('/api/security/scan-content')) {
        scanContentCalls.push({ url: u, postData: r.postData() || '' });
      }
    });

    await page.goto(BASE_URL, { waitUntil: 'domcontentloaded' });
    await page.getByRole('button', { name: 'منشور جديد' }).first().waitFor({ state: 'visible', timeout: 15000 });
    fixtures = await generateFixtures(page);
    check('browser: Chromium natively supports Canvas WebP export', fixtures.canWebp);

    // ------------------------------------------------------------------
    // 1. CreatePostModal: accept attr, real compression, skipRemoteScan, errors, submit, reload
    // ------------------------------------------------------------------
    await page.getByRole('button', { name: 'منشور جديد' }).first().click();
    const postModalHeading = page.getByText('إنشاء منشور جديد في المجتمع');
    await postModalHeading.waitFor({ state: 'visible' });

    const postFileInput = page.locator('input[type="file"]').first();
    const postAccept = await postFileInput.getAttribute('accept');
    check('e2e: CreatePostModal file input accepts image/avif & image/webp',
      Boolean(postAccept && postAccept.includes('image/avif') && postAccept.includes('image/webp')),
      `accept=${postAccept}`);

    // Double extension rejected before compression
    await postFileInput.setInputFiles(fixtures.doubleExtPath);
    await page.waitForTimeout(300);
    const hasDoubleExtErr = await page.getByText(/تمويه|Double Extension|امتداد/i).first().isVisible().catch(() => false);
    check('e2e: CreatePostModal blocks photo.avif.exe before compression', hasDoubleExtErr);

    // SVG rejected
    await postFileInput.setInputFiles(fixtures.svgPath);
    await page.waitForTimeout(300);
    const hasSvgErr = await page.getByText(/SVG|غير مدعوم|مدعومة/i).first().isVisible().catch(() => false);
    check('e2e: CreatePostModal rejects SVG upload', hasSvgErr);

    // HEIC rejected
    await postFileInput.setInputFiles(fixtures.heicPath);
    await page.waitForTimeout(300);
    const hasHeicErr = await page.getByText(/ملف صورة صالح بتنسيق|غير مدعوم|مدعومة/i).first().isVisible().catch(() => false);
    check('e2e: CreatePostModal rejects HEIC upload', hasHeicErr);

    // Oversized GIF (>700KB) rejected
    await postFileInput.setInputFiles(fixtures.bigGifPath);
    await page.waitForTimeout(400);
    const hasBigGifErr = await page.getByText(/700|GIF/i).first().isVisible().catch(() => false);
    check('e2e: CreatePostModal rejects GIF > 700KB', hasBigGifErr);

    // Oversized image (>10MB) rejected
    await postFileInput.setInputFiles(fixtures.over10MbPngPath);
    await page.waitForTimeout(400);
    const hasBigPngErr = await page.getByText(/10|حجم|ميغابايت|ميجابايت/i).first().isVisible().catch(() => false);
    check('e2e: CreatePostModal rejects image > 10MB', hasBigPngErr);

    // Corrupted WebP rejected and spinner cleared
    await postFileInput.setInputFiles(fixtures.corruptWebpPath);
    await page.waitForTimeout(500);
    const postInputEnabledAfterCorrupt = await postFileInput.isEnabled();
    const hasCorruptErr = await page.getByText(/تعذر|تالف|معالجة/i).first().isVisible().catch(() => false);
    check('e2e: CreatePostModal rejects corrupt WebP and clears isCompressing', hasCorruptErr && postInputEnabledAfterCorrupt);

    // Manual spoofed data URI pasted in URL input MUST hit scanUrlLive and get blocked
    scanUrlCalls = [];
    const spoofedB64 = Buffer.from('FAKE_WEBP_MANUAL_PASTE_PAYLOAD_123').toString('base64');
    const urlInput = page.locator('input[placeholder*="https://"]').first();
    await urlInput.fill(`data:image/webp;base64,${spoofedB64}`);
    await page.getByRole('button', { name: 'إضافة', exact: true }).first().click();
    await page.waitForTimeout(700);
    const manualSpoofHitServer = scanUrlCalls.length > 0;
    const manualSpoofErrVisible = await page.getByText(/غير صالحة|مزيفة|مضلل|غير آمن|فحص|بصمة|بيانات/i).first().isVisible().catch(() => false);
    check('e2e: CreatePostModal manually pasted spoofed WebP hits scan-url and is rejected',
      manualSpoofHitServer && manualSpoofErrVisible,
      `calls=${scanUrlCalls.length} errVisible=${manualSpoofErrVisible}`);

    // Real large PNG compression -> WebP, <=1600px, smaller than original, NO scan-url call
    scanUrlCalls = [];
    await postFileInput.setInputFiles(fixtures.bigPngPath);
    await page.waitForTimeout(1800);
    const postPreviews = await page.locator('img[src^="data:image/"]').evaluateAll((els) => els.map((e) => e.getAttribute('src') || ''));
    const bigPngOut = postPreviews[0] || '';
    const bigPngMeta = await getImgMeta(page, bigPngOut);
    const bigPngBytes = bigPngOut ? Buffer.from(bigPngOut.split(',')[1], 'base64').length : 0;
    check('e2e: CreatePostModal compresses 2000x1400 PNG to WebP <=1600px smaller than original without scan-url',
      bigPngOut.startsWith('data:image/webp;base64,') &&
      bigPngMeta.ok && bigPngMeta.w <= 1600 && bigPngMeta.h <= 1600 &&
      bigPngBytes < fixtures.bigPngBuf.length &&
      scanUrlCalls.length === 0,
      `prefix=${bigPngOut.slice(0, 26)} ${bigPngMeta.w}x${bigPngMeta.h} outBytes=${bigPngBytes} origBytes=${fixtures.bigPngBuf.length} scanCalls=${scanUrlCalls.length}`);

    // Same file re-selection test (after clearing value, uploading again adds a 2nd preview)
    const countBeforeReselect = postPreviews.length;
    await postFileInput.setInputFiles(fixtures.smallGifPath);
    await page.waitForTimeout(500);
    const afterGifPreviews = await page.locator('img[src^="data:image/"]').evaluateAll((els) => els.map((e) => e.getAttribute('src') || ''));
    const gifPreserved = afterGifPreviews.some((u) => u.startsWith('data:image/gif;base64,'));
    check('e2e: CreatePostModal keeps GIF <=700KB intact as data:image/gif', gifPreserved);

    // Tiny PNG should NOT inflate beyond original size
    await postFileInput.setInputFiles(fixtures.tinyPngPath);
    await page.waitForTimeout(500);
    const afterTinyPreviews = await page.locator('img[src^="data:image/"]').evaluateAll((els) => els.map((e) => e.getAttribute('src') || ''));
    const tinyOut = afterTinyPreviews[afterTinyPreviews.length - 1] || '';
    const tinyOutBytes = tinyOut ? Buffer.from(tinyOut.split(',')[1], 'base64').length : 0;
    check('e2e: CreatePostModal does not inflate tiny PNG beyond original size',
      tinyOutBytes > 0 && tinyOutBytes <= fixtures.tinyPngSize,
      `outBytes=${tinyOutBytes} origBytes=${fixtures.tinyPngSize} prefix=${tinyOut.slice(0, 24)}`);

    // Empty MIME .webp upload via DataTransfer inside real browser
    const webpB64 = fixtures.smallWebpBuf.toString('base64');
    await page.evaluate((b64) => {
      const bin = atob(b64);
      const bytes = new Uint8Array(bin.length);
      for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
      const f = new File([bytes], 'empty_mime.webp', { type: '' });
      const dt = new DataTransfer();
      dt.items.add(f);
      const inp = document.querySelector('input[type="file"]');
      inp.files = dt.files;
      inp.dispatchEvent(new Event('change', { bubbles: true }));
    }, webpB64);
    await page.waitForTimeout(600);
    const afterEmptyMimeCount = await page.locator('img[src^="data:image/"]').count();
    check('e2e: CreatePostModal accepts .webp with empty file.type',
      afterEmptyMimeCount === afterTinyPreviews.length + 1,
      `before=${afterTinyPreviews.length} after=${afterEmptyMimeCount}`);

    // Re-select the exact same tinyPngPath -> confirms e.target.value was reset
    await postFileInput.setInputFiles(fixtures.tinyPngPath);
    await page.waitForTimeout(500);
    const afterReselectCount = await page.locator('img[src^="data:image/"]').count();
    check('e2e: CreatePostModal allows re-selecting the exact same file (value reset)',
      afterReselectCount === afterEmptyMimeCount + 1 && countBeforeReselect >= 1,
      `before=${afterEmptyMimeCount} after=${afterReselectCount}`);

    // Canvas WebP-unsupported fallback simulation
    const fallbackOut = await page.evaluate(async (pngBytesB64) => {
      const origToDataURL = HTMLCanvasElement.prototype.toDataURL;
      HTMLCanvasElement.prototype.toDataURL = function(type, q) {
        if (type === 'image/webp') return 'data:image/png;base64,iVBORw0KGgo=';
        return origToDataURL.call(this, type, q);
      };
      try {
        const bin = atob(pngBytesB64);
        const bytes = new Uint8Array(bin.length);
        for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
        const f = new File([bytes], 'fallback.png', { type: 'image/png' });
        const dt = new DataTransfer();
        dt.items.add(f);
        const inp = document.querySelector('input[type="file"]');
        inp.files = dt.files;
        inp.dispatchEvent(new Event('change', { bubbles: true }));
        await new Promise((r) => setTimeout(r, 600));
        const imgs = Array.from(document.querySelectorAll('img[src^="data:image/"]'));
        return imgs[imgs.length - 1]?.getAttribute('src') || '';
      } finally {
        HTMLCanvasElement.prototype.toDataURL = origToDataURL;
      }
    }, Buffer.from(fs.readFileSync(fixtures.tinyPngPath)).toString('base64'));
    check('e2e: fallback keeps original PNG when browser lacks Canvas WebP export',
      fallbackOut.startsWith('data:image/png;base64,'),
      `prefix=${fallbackOut.slice(0, 26)}`);

    // Submit post and verify scan-content excludes safe inline data:image/* URIs
    scanContentCalls = [];
    await page.locator('input[placeholder*="تجربتي"]').fill('منشور اختبار WebP حقيقي');
    await page.locator('textarea[placeholder*="اكتب ما يدور"]').fill('وصف اختبار الضغط والتحميل.');
    await page.getByRole('button', { name: 'نشر المنشور الآن' }).click();
    await page.waitForTimeout(1500);

    const scanContentHadDataImg = scanContentCalls.some((c) => c.postData.includes('data:image/webp'));
    check('e2e: CreatePostModal excludes verified inline WebP from scan-content payload',
      !scanContentHadDataImg,
      `scanContentCalls=${scanContentCalls.length} hadDataImg=${scanContentHadDataImg}`);

    // Wait for post to appear in feed & check decoding="async"
    await page.getByText('منشور اختبار WebP حقيقي').first().waitFor({ state: 'visible', timeout: 8000 });
    const feedWebpImg = page.locator('img[src^="data:image/webp;base64,"]').first();
    const decodingAttr = await feedWebpImg.getAttribute('decoding');
    check('e2e: ImageWithSkeleton renders decoding="async" on feed image', decodingAttr === 'async', `decoding=${decodingAttr}`);

    // Open MediaLightboxModal & test download extension (.webp) + hidden external-link button for data: URI
    await feedWebpImg.click();
    await page.waitForTimeout(400);
    const dlBtn = page.locator('button[title="تحميل / فتح الرابط المباشر"]');
    await dlBtn.waitFor({ state: 'visible' });
    const [download] = await Promise.all([
      page.waitForEvent('download', { timeout: 5000 }).catch(() => null),
      dlBtn.click(),
    ]);
    const dlFilename = download ? download.suggestedFilename() : '';
    const externalLinkCount = await page.locator('a[target="_blank"][rel="noopener noreferrer"]').count();
    check('e2e: MediaLightboxModal downloads WebP data URI with .webp extension',
      dlFilename.endsWith('.webp'),
      `suggestedFilename=${dlFilename}`);
    check('e2e: MediaLightboxModal hides external link button for data: URI', externalLinkCount === 0, `count=${externalLinkCount}`);
    await page.keyboard.press('Escape');
    await page.waitForTimeout(250);

    // Reload page and confirm WebP post persisted
    await page.reload({ waitUntil: 'domcontentloaded' });
    await page.getByRole('button', { name: 'منشور جديد' }).first().waitFor({ state: 'visible', timeout: 15000 });
    await page.waitForTimeout(800);
    const postAfterReload = await page.getByText('منشور اختبار WebP حقيقي').first().isVisible().catch(() => false);
    check('e2e: compressed WebP post persists after page reload', postAfterReload);

    // ------------------------------------------------------------------
    // 2. CreateProductModal: ACCEPTED_MEDIA_TYPES, compression, SVG reject, submit
    // ------------------------------------------------------------------
    await page.getByRole('button', { name: 'المتجر' }).first().click();
    await page.waitForTimeout(400);
    const sellBtn = page.getByRole('button', { name: /بيع منتج|ابدأ بيع منتجاتك/ }).first();
    await sellBtn.click();
    await page.waitForTimeout(300);

    const prodFileInput = page.locator('input[type="file"]').first();
    const prodAccept = await prodFileInput.getAttribute('accept');
    check('e2e: CreateProductModal file input accepts image/avif & image/webp',
      Boolean(prodAccept && prodAccept.includes('image/avif') && prodAccept.includes('image/webp')));

    await prodFileInput.setInputFiles(fixtures.medJpgPath);
    await page.waitForTimeout(1000);
    const prodImgSrc = await page.locator('img[src^="data:image/webp;base64,"]').first().getAttribute('src').catch(() => '');
    check('e2e: CreateProductModal compresses JPEG to WebP',
      Boolean(prodImgSrc && prodImgSrc.startsWith('data:image/webp;base64,')));

    await page.locator('input[placeholder*="حزمة أيقونات"]').fill('منتج اختبار WebP');
    await page.locator('textarea[placeholder*="اشرح للمشتري"]').fill('وصف منتج اختبار.');
    await page.locator('input[placeholder="25"]').fill('15');
    await page.locator('input[placeholder*="drive.google"]').fill('https://example.com/product.zip');
    await page.getByRole('button', { name: 'إدراج المنتج في الماركت الآن' }).click();
    await page.waitForTimeout(1200);
    const prodVisible = await page.getByText('منتج اختبار WebP').first().isVisible().catch(() => false);
    check('e2e: CreateProductModal creates and displays product with WebP cover', prodVisible);

    // ------------------------------------------------------------------
    // 3. MessagesHub: chat attachment compression & rejection
    // ------------------------------------------------------------------
    await page.locator('[data-testid="nav-section-social"]').click();
    await page.waitForTimeout(250);
    await page.locator('[data-testid="nav-tab-social-messages"]').click();
    await page.waitForTimeout(400);
    await page.getByRole('button', { name: /محادثة جديدة|استفسار جديد/ }).first().click();
    await page.waitForTimeout(300);
    await page.locator('input[placeholder*="اسم المستخدم"]').fill(userB.username);
    await page.locator('textarea[placeholder*="رسالتك"]').fill('مرحباً اختبار وسائط');
    await page.getByRole('button', { name: /إرسال وبدء/ }).click();
    await page.waitForTimeout(800);

    const chatFileInput = page.locator('input[type="file"]').first();
    const chatAccept = await chatFileInput.getAttribute('accept');
    check('e2e: MessagesHub file input accepts image/avif & image/webp',
      Boolean(chatAccept && chatAccept.includes('image/avif') && chatAccept.includes('image/webp')));

    lastDialogs.length = 0;
    await chatFileInput.setInputFiles(fixtures.svgPath);
    await page.waitForTimeout(400);
    const chatSvgErr = lastDialogs.some((m) => /SVG|غير مدعوم|صورة صالح/i.test(m)) ||
      await page.getByText(/SVG|غير مدعوم|صورة صالح/i).first().isVisible().catch(() => false);
    check('e2e: MessagesHub rejects SVG attachment', chatSvgErr, `dialogs=${JSON.stringify(lastDialogs)}`);

    await chatFileInput.setInputFiles(fixtures.medJpgPath);
    await page.locator('img[src^="data:image/webp;base64,"]').first().waitFor({ state: 'visible', timeout: 8000 }).catch(() => {});
    const chatPreviewWebp = await page.locator('img[src^="data:image/webp;base64,"]').count();
    check('e2e: MessagesHub compresses attached JPEG to WebP preview', chatPreviewWebp > 0, `count=${chatPreviewWebp}`);

    await page.locator('button[title="إرسال"]').click();
    await page.waitForTimeout(1000);
    const sentWebpInChat = await page.locator('img[src^="data:image/webp;base64,"]').count();
    check('e2e: MessagesHub sends and renders compressed WebP message', sentWebpInChat > 0);

    // ------------------------------------------------------------------
    // 4. ProfileView: direct + modal accept attrs, caption, inline error, <=512px WebP compression, persist
    // ------------------------------------------------------------------
    await page.locator('[data-testid="nav-tab-profile"]').click();
    await page.waitForTimeout(400);
    await page.getByRole('button', { name: 'المعلومات الشخصية' }).click();
    await page.waitForTimeout(300);

    const directFileInput = page.locator('input[type="file"]').first();
    const directAccept = await directFileInput.getAttribute('accept');
    check('e2e: ProfileView direct upload accepts image/avif & image/webp',
      Boolean(directAccept && directAccept.includes('image/avif') && directAccept.includes('image/webp') && !directAccept.includes('video/')));

    // Direct upload SVG -> inline error visible while modal is closed
    await directFileInput.setInputFiles(fixtures.svgPath);
    await page.waitForTimeout(400);
    const directSvgErr = await page.getByText(/غير مدعوم|مدعومة|SVG/i).first().isVisible().catch(() => false);
    check('e2e: ProfileView direct upload shows inline error for rejected SVG', directSvgErr);

    // Direct upload large 1200x1200 PNG -> compressed WebP <=512px
    await directFileInput.setInputFiles(fixtures.avatarPngPath);
    await page.waitForTimeout(1500);
    const avatarSrc = await page.evaluate(() => {
      try {
        const u = JSON.parse(localStorage.getItem('socialcart_user') || '{}');
        return u.avatar || '';
      } catch { return ''; }
    });
    const avatarMeta = await getImgMeta(page, avatarSrc);
    check('e2e: ProfileView compresses 1200x1200 avatar to WebP <=512px',
      avatarSrc.startsWith('data:image/webp;base64,') && avatarMeta.ok && avatarMeta.w <= 512 && avatarMeta.h <= 512,
      `prefix=${avatarSrc.slice(0, 26)} ${avatarMeta.w}x${avatarMeta.h}`);

    // Open avatar modal & verify updated caption (700KB GIF & AVIF)
    await page.locator('[title="تغيير الصورة الشخصية"]').first().click();
    await page.waitForTimeout(300);
    const captionVisible = await page.getByText('صيغ مدعومة: JPG, PNG, WEBP, AVIF (حتى 6 ميغابايت) وGIF (حتى 700 كيلوبايت)').isVisible().catch(() => false);
    check('e2e: ProfileView avatar modal shows accurate AVIF & 700KB GIF caption', captionVisible);

    // Save/close modal
    await page.getByRole('button', { name: 'حفظ واعتماد الصورة الشخصية' }).click();
    await page.waitForTimeout(700);
    await page.reload({ waitUntil: 'domcontentloaded' });
    await page.getByRole('button', { name: 'الملف الشخصي' }).first().waitFor({ state: 'visible', timeout: 15000 });
    await page.waitForTimeout(600);
    const persistedAvatar = await page.evaluate(() => {
      try { return JSON.parse(localStorage.getItem('socialcart_user') || '{}').avatar || ''; } catch { return ''; }
    });
    check('e2e: compressed WebP avatar persists after reload', persistedAvatar.startsWith('data:image/webp;base64,'));

    // ------------------------------------------------------------------
    // 5. localStorage QuotaExceededError resilience (no crash)
    // ------------------------------------------------------------------
    const quotaErrorsBefore = pageErrors.length;
    await page.evaluate(() => {
      const origSet = Storage.prototype.setItem;
      Storage.prototype.setItem = function(k, v) {
        if (String(k).startsWith('socialcart_')) {
          throw new DOMException('Quota exceeded', 'QuotaExceededError');
        }
        return origSet.call(this, k, v);
      };
    });
    const quotaConsoleErrors = [];
    const onQuotaConsole = (m) => { if (m.type() === 'error') quotaConsoleErrors.push(m.text()); };
    page.on('console', onQuotaConsole);
    await page.locator('[data-testid="nav-section-market"]').click();
    await page.waitForTimeout(300);
    await page.locator('[data-testid="nav-section-social"]').click();
    await page.waitForTimeout(300);
    const profileTabVisible = await page.locator('[data-testid="nav-tab-profile"]').isVisible().catch(() => false);
    if (!profileTabVisible) {
      const diag = await page.evaluate(() => ({
        bodyLen: document.body.innerText.length,
        bodySnippet: document.body.innerText.slice(0, 180),
        hasSocial: !!document.querySelector('[data-testid="nav-section-social"]'),
        loggedIn: localStorage.getItem('socialcart_logged_in'),
        btns: Array.from(document.querySelectorAll('header [data-testid]')).map((e) => e.getAttribute('data-testid')),
      }));
      console.log('DIAG_AFTER_QUOTA:', JSON.stringify({ diag, quotaConsoleErrors }));
    } else {
      await page.locator('[data-testid="nav-tab-profile"]').click();
      await page.waitForTimeout(300);
    }
    page.off('console', onQuotaConsole);
    check('e2e: app survives localStorage QuotaExceededError without crashing',
      profileTabVisible && pageErrors.length === quotaErrorsBefore,
      `profileTabVisible=${profileTabVisible} newPageErrors=${pageErrors.slice(quotaErrorsBefore).join(' | ')}`);

    // ------------------------------------------------------------------
    // 6. Vite dev server serves .avif with Content-Type: image/avif
    // ------------------------------------------------------------------
    let tempViteServer = null;
    try {
      fs.mkdirSync(path.dirname(tempAvifPublicPath), { recursive: true });
      fs.writeFileSync(tempAvifPublicPath, Buffer.from('\x00\x00\x00\x1cftypavif\x00\x00\x00\x00avifmif1', 'binary'));
      let targetViteUrl = DEV_VITE_URL;
      let avifRes = null;
      try {
        avifRes = await fetch(`${targetViteUrl}/assets/aistudio/__tmp_e2e_avif_test.avif`);
      } catch {
        const { createServer: createViteServer } = await import('vite');
        tempViteServer = await createViteServer({
          server: { port: 0, host: '127.0.0.1', strictPort: false },
          logLevel: 'silent'
        });
        await tempViteServer.listen();
        const addr = tempViteServer.httpServer?.address();
        const vitePort = typeof addr === 'object' && addr ? addr.port : 0;
        targetViteUrl = `http://127.0.0.1:${vitePort}`;
        avifRes = await fetch(`${targetViteUrl}/assets/aistudio/__tmp_e2e_avif_test.avif`);
      }
      const ct = avifRes.headers.get('content-type') || '';
      check('vite: serves .avif with Content-Type: image/avif',
        avifRes.status === 200 && ct.toLowerCase().includes('image/avif'),
        `status=${avifRes.status} content-type=${ct}`);
    } finally {
      if (tempViteServer) {
        try { await tempViteServer.close(); } catch {}
      }
      try { fs.rmSync(tempAvifPublicPath, { force: true }); } catch {}
    }

    // ------------------------------------------------------------------
    // 7. RobotVerification SVG CAPTCHA regression check (unauth context)
    // ------------------------------------------------------------------
    const unauthCtx = await browser.newContext({ viewport: { width: 1280, height: 800 } });
    const unauthPage = await unauthCtx.newPage();
    await unauthPage.goto(BASE_URL, { waitUntil: 'domcontentloaded' });
    await unauthPage.waitForTimeout(1000);
    // Trigger auth modal / register tab where RobotVerification renders
    const authBtn = unauthPage.getByRole('button', { name: /إنشاء حساب|تسجيل الدخول/ }).first();
    if (await authBtn.isVisible().catch(() => false)) {
      await authBtn.click();
      await unauthPage.waitForTimeout(300);
    }
    const regTab = unauthPage.getByRole('button', { name: /حساب جديد|إنشاء حساب/ }).first();
    if (await regTab.isVisible().catch(() => false)) {
      await regTab.click();
      await unauthPage.waitForTimeout(600);
    }
    const captchaSvgVisible = await unauthPage.evaluate(() => {
      const imgs = Array.from(document.querySelectorAll('img[src^="data:image/svg+xml"]'));
      return imgs.some((img) => img.complete && img.naturalWidth > 0);
    });
    check('e2e: RobotVerification SVG CAPTCHA still renders without CSP blocking',
      captchaSvgVisible,
      `captchaSvgVisible=${captchaSvgVisible}`);
    await unauthCtx.close();

  } catch (err) {
    failed += 1;
    console.error('❌ [FATAL]', err?.message || err);
    if (pageErrors.length > 0) {
      console.error('   pageErrors:', pageErrors);
    }
  } finally {
    if (browser) await browser.close().catch(() => {});
    serverProc.kill('SIGTERM');
    await new Promise((r) => setTimeout(r, 250));
    try { fs.rmSync(TEMP_DATA_DIR, { recursive: true, force: true }); } catch {}
    if (fixtures?.tmpDir) {
      try { fs.rmSync(fixtures.tmpDir, { recursive: true, force: true }); } catch {}
    }
    try { fs.rmSync(tempAvifPublicPath, { force: true }); } catch {}
  }

  console.log(`\nImage WebP/AVIF Playwright E2E Summary: ${passed} passed, ${failed} failed (total ${passed + failed})`);
  process.exit(failed > 0 ? 1 : 0);
}

main();
