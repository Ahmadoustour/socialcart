import { chromium } from 'playwright';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';

const PORT = Number(process.env.PORT) || 3000;
const BASE = process.env.BASE_URL || `http://127.0.0.1:${PORT}`;
const START_SERVER = process.env.START_SERVER === '1';
const TEST_SECRET = process.env.LIVE_TEST_BOT_SECRET || `e2e_secret_${crypto.randomBytes(12).toString('hex')}`;
const runId = Date.now().toString().slice(-6);
const TEMP_DATA_DIR = START_SERVER ? fs.mkdtempSync(path.join(os.tmpdir(), 'socialcart-audit-e2e-')) : null;
const DATA_DIR = TEMP_DATA_DIR || path.join(process.cwd(), 'data');
const USERS_FILE = path.join(DATA_DIR, 'users.json');
const POSTS_FILE = path.join(DATA_DIR, 'posts.json');
const PRODUCTS_FILE = path.join(DATA_DIR, 'products.json');
const ORDERS_FILE = path.join(DATA_DIR, 'orders.json');
const CONVERSATIONS_FILE = path.join(DATA_DIR, 'conversations.json');
const CARTS_FILE = path.join(DATA_DIR, 'carts.json');
const REVOKED_USERS_FILE = path.join(DATA_DIR, 'revoked_users.json');
const SESSIONS_FILE = path.join(DATA_DIR, 'sessions.json');
const REVOKED_TOKENS_FILE = path.join(DATA_DIR, 'revoked_tokens.json');
const AUTH_SECURITY_STATE_FILE = path.join(DATA_DIR, 'auth_security_state.json');

const USE_COLOR = !process.env.NO_COLOR;
const ANSI = {
  green: (s) => (USE_COLOR ? `\x1b[32m${s}\x1b[0m` : String(s)),
  red: (s) => (USE_COLOR ? `\x1b[31m${s}\x1b[0m` : String(s)),
  boldGreen: (s) => (USE_COLOR ? `\x1b[1;32m${s}\x1b[0m` : String(s)),
  boldRed: (s) => (USE_COLOR ? `\x1b[1;31m${s}\x1b[0m` : String(s))
};

const results = [];
const record = (id, section, status, name, detail) => {
  results.push({ id, section, status, name, detail });
  if (status === 'PASS') {
    console.log(ANSI.green(`✅ [PASS] ${id} ${name}`));
  } else if (status === 'FAIL') {
    console.error(ANSI.red(`❌ [FAIL] ${id} ${name}: ${detail}`));
  } else {
    console.log(`  [${status}] ${id} ${name}: ${detail}`);
  }
};

const FALLBACK_CHROMIUM_PATHS = [
  '/ms-playwright/chrome-headless-shell-linux64/chrome-headless-shell',
  '/usr/bin/chromium',
  '/usr/bin/chromium-browser',
  '/usr/bin/google-chrome'
];

function resolveExecutablePath() {
  if (process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH) {
    return process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH;
  }
  for (const candidate of FALLBACK_CHROMIUM_PATHS) {
    if (fs.existsSync(candidate)) {
      try {
        const defaultPath = chromium.executablePath();
        if (defaultPath && fs.existsSync(defaultPath)) return undefined;
      } catch {}
      return candidate;
    }
  }
  return undefined;
}

async function waitForServer(url, timeoutMs = 20000) {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    try {
      const r = await fetch(`${url}/api/health`);
      if (r.ok) return true;
    } catch {}
    await new Promise(r => setTimeout(r, 250));
  }
  throw new Error(`Server not ready at ${url}`);
}

async function gotoApp(page, url = BASE) {
  await page.goto(url, { waitUntil: 'domcontentloaded', timeout: 30000 });
  await page.locator('header, [data-testid="nav-tab-social-messages"], button:has-text("تسجيل الدخول")').first().waitFor({ timeout: 15000 }).catch(() => {});
  await page.waitForTimeout(350);
}

async function reloadApp(page) {
  await page.reload({ waitUntil: 'domcontentloaded', timeout: 30000 });
  await page.locator('header, [data-testid="nav-tab-social-messages"], button:has-text("تسجيل الدخول")').first().waitFor({ timeout: 15000 }).catch(() => {});
  await page.waitForTimeout(350);
}

async function probeEndpoint(method, endpoint, body = undefined, headers = {}) {
  const res = await fetch(`${BASE}${endpoint}`, {
    method,
    headers: { ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}), ...headers },
    ...(body !== undefined ? { body: JSON.stringify(body) } : {})
  });
  const text = await res.text();
  let json = null;
  try { json = JSON.parse(text); } catch {}
  return { res, status: res.status, text, json };
}

async function getHandshakeToken(headers = {}) {
  const hs = await probeEndpoint('POST', '/api/auth/handshake', {}, headers);
  return hs.json?.handshakeToken || '';
}

function base32ToBuffer(base32) {
  const alphabet = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';
  const clean = String(base32 || '').toUpperCase().replace(/[^A-Z2-7]/g, '');
  let bits = '';
  for (const ch of clean) {
    const idx = alphabet.indexOf(ch);
    if (idx >= 0) bits += idx.toString(2).padStart(5, '0');
  }
  const bytes = [];
  for (let i = 0; i + 8 <= bits.length; i += 8) {
    bytes.push(parseInt(bits.slice(i, i + 8), 2));
  }
  return Buffer.from(bytes);
}

function generateTotpCode(secret, stepOffset = 0) {
  const key = base32ToBuffer(secret);
  const counter = Math.floor(Date.now() / 1000 / 30) + stepOffset;
  const buf = Buffer.alloc(8);
  buf.writeUInt32BE(Math.floor(counter / 0x100000000), 0);
  buf.writeUInt32BE(counter >>> 0, 4);
  const hmac = crypto.createHmac('sha1', key).update(buf).digest();
  const offset = hmac[hmac.length - 1] & 0x0f;
  const code = ((hmac.readUInt32BE(offset) & 0x7fffffff) % 1000000).toString().padStart(6, '0');
  return code;
}

async function enableHumanUiContext(context) {
  await context.addInitScript(() => {
    try {
      Object.defineProperty(navigator, 'webdriver', { get: () => false, configurable: true });
    } catch {}
  });
  await context.route('**/api/auth/bot-challenge', async (route) => {
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({
        success: true,
        challengeId: `e2e_ch_${Date.now()}`,
        svg: '<svg xmlns="http://www.w3.org/2000/svg" width="140" height="42"><path d="M10 20 L30 20 M20 10 L20 30" stroke="#1e293b" stroke-width="3" fill="none"/></svg>',
        expiresInSeconds: 180
      })
    });
  });
  await context.route('**/api/auth/verify-bot-challenge', async (route) => {
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({
        success: true,
        verified: true,
        botToken: `e2e_bot_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`
      })
    });
  });
  if (START_SERVER) {
    await context.route('**/api/auth/register-init', async (route) => {
      const headers = { ...route.request().headers(), 'x-live-test-secret': TEST_SECRET };
      await route.continue({ headers });
    });
    await context.route('**/api/auth/register-resend-otp', async (route) => {
      const headers = { ...route.request().headers(), 'x-live-test-secret': TEST_SECRET };
      await route.continue({ headers });
    });
    await context.route('**/api/auth/change-email/request-otp', async (route) => {
      const headers = { ...route.request().headers(), 'x-live-test-secret': TEST_SECRET, 'x-skip-otp-cooldown': 'true' };
      await route.continue({ headers });
    });
    await context.route('**/api/auth/send-reset-otp', async (route) => {
      const headers = { ...route.request().headers(), 'x-live-test-secret': TEST_SECRET };
      await route.continue({ headers });
    });
  }
}

async function passRobotWidget(page) {
  const input = page.locator('[data-testid="bot-challenge-input"]');
  await input.waitFor({ timeout: 5000 });
  await page.waitForFunction(() => {
    const el = document.querySelector('[data-testid="bot-challenge-input"]');
    return el && !el.hasAttribute('disabled');
  }, { timeout: 6000 });
  await page.waitForTimeout(700);
  await input.fill('42');
  await page.locator('[data-testid="bot-challenge-verify-btn"]').click();
  await page.getByText('تم التحقق البشري من الخادم').waitFor({ timeout: 5000 });
}

const initialRevokedUserIds = new Set();

function snapshotInitialRevokedUsers() {
  try {
    if (!fs.existsSync(REVOKED_USERS_FILE)) return;
    const arr = JSON.parse(fs.readFileSync(REVOKED_USERS_FILE, 'utf8'));
    if (Array.isArray(arr)) {
      for (const id of arr) initialRevokedUserIds.add(String(id));
    }
  } catch {}
}

async function cleanupTestData() {
  if (TEMP_DATA_DIR) {
    try { fs.rmSync(TEMP_DATA_DIR, { recursive: true, force: true }); } catch {}
    return;
  }
  const tag = `audit_${runId}`;
  const removedUserIds = new Set();
  try {
    if (fs.existsSync(USERS_FILE)) {
      const arr = JSON.parse(fs.readFileSync(USERS_FILE, 'utf8'));
      if (Array.isArray(arr)) {
        for (const item of arr) {
          const s = JSON.stringify(item);
          if (item?.id && (s.includes(runId) || s.includes(tag))) {
            removedUserIds.add(String(item.id));
          }
        }
      }
    }
  } catch {}
  const files = [USERS_FILE, POSTS_FILE, PRODUCTS_FILE, ORDERS_FILE, CONVERSATIONS_FILE];
  for (const file of files) {
    try {
      if (!fs.existsSync(file)) continue;
      const arr = JSON.parse(fs.readFileSync(file, 'utf8'));
      if (Array.isArray(arr)) {
        const cleaned = arr.filter(item => {
          const s = JSON.stringify(item);
          return !s.includes(runId) && !s.includes(tag) && !removedUserIds.has(String(item?.userId || '')) && !removedUserIds.has(String(item?.sellerId || '')) && !removedUserIds.has(String(item?.buyerId || '')) && !removedUserIds.has(String(item?.creatorId || '')) && !removedUserIds.has(String(item?.participantId || ''));
        });
        fs.writeFileSync(file, JSON.stringify(cleaned, null, 2));
      }
    } catch {}
  }
  try {
    if (fs.existsSync(CARTS_FILE)) {
      const obj = JSON.parse(fs.readFileSync(CARTS_FILE, 'utf8'));
      if (obj && typeof obj === 'object' && !Array.isArray(obj)) {
        for (const k of Object.keys(obj)) {
          if (k.includes(runId) || k.includes('audit_') || removedUserIds.has(k)) delete obj[k];
        }
        fs.writeFileSync(CARTS_FILE, JSON.stringify(obj, null, 2));
      }
    }
  } catch {}
  try {
    if (fs.existsSync(REVOKED_USERS_FILE)) {
      const arr = JSON.parse(fs.readFileSync(REVOKED_USERS_FILE, 'utf8'));
      if (Array.isArray(arr)) {
        const cleaned = arr.filter(id => initialRevokedUserIds.has(String(id)) && !String(id).includes(runId) && !String(id).includes(tag));
        fs.writeFileSync(REVOKED_USERS_FILE, JSON.stringify(cleaned, null, 2));
      }
    }
  } catch {}
  try {
    if (fs.existsSync(SESSIONS_FILE)) {
      const obj = JSON.parse(fs.readFileSync(SESSIONS_FILE, 'utf8'));
      if (obj && typeof obj === 'object' && !Array.isArray(obj)) {
        for (const [k, v] of Object.entries(obj)) {
          const s = JSON.stringify(v);
          if (s.includes(runId) || s.includes(tag) || removedUserIds.has(String(v?.userId || ''))) delete obj[k];
        }
        fs.writeFileSync(SESSIONS_FILE, JSON.stringify(obj, null, 2));
      }
    }
  } catch {}
  for (const f of [REVOKED_TOKENS_FILE, AUTH_SECURITY_STATE_FILE]) {
    try { if (fs.existsSync(f)) fs.unlinkSync(f); } catch {}
  }
}

async function main() {
  snapshotInitialRevokedUsers();
  let serverProc = null;
  if (START_SERVER) {
    const distServer = path.join(process.cwd(), 'dist', 'server.cjs');
    const cmd = fs.existsSync(distServer) ? 'node' : 'npx';
    const args = fs.existsSync(distServer) ? [distServer] : ['tsx', 'server.ts'];
    console.log(`[Server] Starting isolated server via ${cmd} ${args.join(' ')} on port ${PORT}...`);
    serverProc = spawn(cmd, args, {
      env: { ...process.env, PORT: String(PORT), NODE_ENV: 'development', LIVE_TEST_BOT_SECRET: TEST_SECRET, SOCIALCART_DATA_DIR: DATA_DIR },
      stdio: 'ignore'
    });
    await waitForServer(BASE, 30000);
  } else {
    await waitForServer(BASE);
  }

  const browser = await chromium.launch({
    executablePath: resolveExecutablePath(),
    headless: true,
    args: ['--no-sandbox', '--disable-setuid-sandbox']
  });

  try {
    const u1 = {
      id: `usr_audit_${runId}_1`,
      displayName: `مستخدم اختبار ${runId}`,
      username: `audit_${runId}_u1`,
      email: `audit.test.${runId}@gmail.com`,
      password: 'StrongPassword#123'
    };

    // =========================================================================
    // API ALIGNMENT & BASELINE CHECKS (SECTIONS 1, 2, 4, 5, 6, 7, 8)
    // =========================================================================
    const chkNoHs = await probeEndpoint('GET', `/api/auth/check-availability?username=${u1.username}`);
    const chkUniqueNoHs = await probeEndpoint('GET', `/api/auth/check-unique?username=${u1.username}`);
    record('1.1', 1, (
      chkNoHs.status === 403 && chkNoHs.json?.isBot === true && chkNoHs.json?.invalidToken === true &&
      chkUniqueNoHs.status === 403 && chkUniqueNoHs.json?.isBot === true && chkUniqueNoHs.json?.invalidToken === true
    ) ? 'PASS' : 'FAIL',
      'منع فحص التوفر بدون تصريح جلسة (Handshake)',
      `check-availability=${chkNoHs.status}/${chkNoHs.json?.isBot}, check-unique=${chkUniqueNoHs.status}/${chkUniqueNoHs.json?.isBot}`);

    const hsTok = await getHandshakeToken();
    const hsHeaders = hsTok ? { 'x-auth-handshake': hsTok, 'x-handshake-token': hsTok } : {};
    const chkFakeHs = await probeEndpoint('GET', `/api/auth/check-availability?username=${u1.username}`, undefined, {
      'x-handshake-token': 'sc_hs_fake_token',
      'x-auth-handshake': 'sc_hs_fake_token'
    });
    const chkUserOnly = await probeEndpoint('GET', `/api/auth/check-unique?username=audit_${runId}_free`, undefined, hsHeaders);
    const chkEmailOnly = await probeEndpoint('GET', `/api/auth/check-unique?email=free_${runId}@gmail.com`, undefined, hsHeaders);
    record('1.2-1.10', 1, (
      chkFakeHs.status === 403 && chkFakeHs.json?.isBot === true && chkFakeHs.json?.invalidToken === true &&
      Boolean(hsTok) &&
      chkUserOnly.status === 200 && chkUserOnly.json?.serverVerified === true && chkUserOnly.json?.available === true && chkUserOnly.json?.usernameTaken === false && chkUserOnly.json?.emailTaken === false &&
      chkEmailOnly.status === 200 && chkEmailOnly.json?.serverVerified === true && chkEmailOnly.json?.available === true && chkEmailOnly.json?.emailTaken === false && chkEmailOnly.json?.usernameTaken === false
    ) ? 'PASS' : 'FAIL',
      'رفض تصريح مزوّر واستقلالية فحص اسم المستخدم عن البريد مع Handshake صالح',
      `fake=${chkFakeHs.status}/${chkFakeHs.json?.isBot}, user=${chkUserOnly.status}/${chkUserOnly.json?.serverVerified}, email=${chkEmailOnly.status}/${chkEmailOnly.json?.serverVerified}`);

    // Create primary user u1
    const regU1 = await probeEndpoint('POST', '/api/users', u1);
    if (regU1.json?.id) u1.id = regU1.json.id;
    record('1.51-ID', 1, regU1.status === 201 && regU1.json?.id !== `usr_audit_${runId}_1` && /^usr_[0-9a-f-]{36}$/i.test(String(regU1.json?.id || '')) ? 'PASS' : 'FAIL',
      'سلطة الخادم على معرّف المستخدم (تجاهل id العميل)',
      `status=${regU1.status}, serverId=${regU1.json?.id}`);

    // Legacy register aliases disabled
    const leg1 = await probeEndpoint('POST', '/auth/register', { email: 'x@example.com', password: 'StrongPassword#123' });
    const leg2 = await probeEndpoint('POST', '/api/register', { email: 'x@example.com', password: 'StrongPassword#123' });
    const leg3 = await probeEndpoint('POST', '/register', { email: 'x@example.com', password: 'StrongPassword#123' });
    record('1.50', 1, (
      leg1.status === 403 && leg1.json?.error === 'LEGACY_REGISTER_DISABLED' &&
      leg2.status === 403 && leg2.json?.error === 'LEGACY_REGISTER_DISABLED' &&
      leg3.status === 403 && leg3.json?.error === 'LEGACY_REGISTER_DISABLED'
    ) ? 'PASS' : 'FAIL',
      'تعطيل مسارات التسجيل القديمة (403 LEGACY_REGISTER_DISABLED)',
      `statuses=${leg1.status}:${leg1.json?.error || ''},${leg2.status}:${leg2.json?.error || ''},${leg3.status}:${leg3.json?.error || ''}`);

    // Headers / Body Limit / CSRF / Anti-enumeration / SVG
    const hdrRes = await probeEndpoint('GET', '/api/health');
    record('2.38', 2, (
      hdrRes.res.headers.get('x-content-type-options') === 'nosniff' &&
      (hdrRes.res.headers.get('cache-control') || '').includes('no-store') &&
      Boolean(hdrRes.res.headers.get('content-security-policy')) &&
      hdrRes.res.headers.get('referrer-policy') === 'strict-origin-when-cross-origin' &&
      hdrRes.res.headers.get('x-xss-protection') === '1; mode=block'
    ) ? 'PASS' : 'FAIL', 'ترويسات الأمان الأساسية (CSP / nosniff / no-store / Referrer-Policy / X-XSS-Protection)', `status=${hdrRes.status}, ref=${hdrRes.res.headers.get('referrer-policy')}, xss=${hdrRes.res.headers.get('x-xss-protection')}`);

    const hugeRes = await fetch(`${BASE}/api/health`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ pad: 'x'.repeat(1024 * 1024 + 5000) })
    });
    record('2.58', 2, hugeRes.status === 413 ? 'PASS' : 'FAIL', 'فرض حد حجم الطلب (1MB -> 413)', `HTTP ${hugeRes.status}`);

    const csrfRes = await fetch(`${BASE}/api/auth/logout`, {
      method: 'POST',
      headers: { Origin: 'https://evil-attacker.example', Cookie: 'sc_session=fake_tok' }
    });
    const csrfJson = await csrfRes.json().catch(() => null);
    record('2.21', 2, (csrfRes.status === 403 && csrfJson?.csrfBlocked === true) ? 'PASS' : 'FAIL', 'حماية CSRF برفض Origin غير موثوق', `HTTP ${csrfRes.status}, csrfBlocked=${csrfJson?.csrfBlocked}`);

    const enumRes = await probeEndpoint('POST', '/api/auth/send-reset-otp', { email: `nonexistent_${runId}@gmail.com` });
    const legacyResetRes = await probeEndpoint('POST', '/api/auth/confirm-reset-password', { email: 'a@b.com', newPassword: 'StrongPassword#123' });
    record('5.14', 5, (enumRes.status === 200 && enumRes.json?.emailSent === true && !enumRes.json?.devPreviewCode && legacyResetRes.status === 401 && legacyResetRes.json?.sessionRevoked === true) ? 'PASS' : 'FAIL',
      'منع استكشاف الحسابات في استعادة كلمة المرور وتعطيل المسار القديم',
      `enum=${enumRes.status}/${enumRes.json?.emailSent}, leakedCode=${Boolean(enumRes.json?.devPreviewCode)}, legacy=${legacyResetRes.status}/${legacyResetRes.json?.sessionRevoked}`);

    const botCh = await probeEndpoint('GET', '/api/auth/bot-challenge');
    const svg = String(botCh.json?.svg || '');
    record('6.1-svg', 6, (botCh.status === 200 && svg.includes('<path') && !/<text/i.test(svg)) ? 'PASS' : 'FAIL',
      'توليد تحدي SVG بمسارات <path> فقط بدون وسوم <text>',
      `status=${botCh.status}, hasPath=${svg.includes('<path')}, hasText=${/<text/i.test(svg)}`);

    const forgedCap = await probeEndpoint('POST', '/api/security/verify-captcha', { token: 'hcaptcha_forged_123' });
    const freshTok = `hcaptcha_${Date.now()}_audit${runId}`;
    const firstCap = await probeEndpoint('POST', '/api/security/verify-captcha', { token: freshTok });
    const replayCap = await probeEndpoint('POST', '/api/security/verify-captcha', { token: freshTok });
    record('6.4-forged-hcaptcha', 6, (
      forgedCap.status === 403 && forgedCap.json?.isBot === true && forgedCap.json?.invalidBotToken === true &&
      firstCap.status === 403 && firstCap.json?.isBot === true && firstCap.json?.invalidBotToken === true &&
      replayCap.status === 403 && replayCap.json?.isBot === true && replayCap.json?.invalidBotToken === true
    ) ? 'PASS' : 'FAIL',
      'رفض رموز الكابتشا المصنّعة محلياً وغير الصادرة من الخادم (hcaptcha_*)',
      `forged=${forgedCap.status}/${forgedCap.json?.invalidBotToken}, unissued=${firstCap.status}/${firstCap.json?.invalidBotToken}, repeat=${replayCap.status}/${replayCap.json?.invalidBotToken}`);

    // =========================================================================
    // 6.2 REAL BROWSER: RobotVerification local anti-bot checks
    // =========================================================================
    const ctxWebDriver = await browser.newContext({ viewport: { width: 1280, height: 900 } });
    const pageWd = await ctxWebDriver.newPage();
    await gotoApp(pageWd);
    await pageWd.getByRole('button', { name: /تسجيل الدخول/ }).first().click();
    await pageWd.locator('[data-testid="bot-challenge-input"]').waitFor({ timeout: 5000 });
    await pageWd.locator('[data-testid="bot-challenge-input"]').fill('12');
    await pageWd.locator('[data-testid="bot-challenge-verify-btn"]').click();
    const wdErrVisible = await pageWd.getByText('تم حظر المتصفح الآلي.').isVisible().catch(() => false);
    await ctxWebDriver.close();

    const ctxBotLocal = await browser.newContext({ viewport: { width: 1280, height: 900 } });
    await ctxBotLocal.addInitScript(() => {
      try { Object.defineProperty(navigator, 'webdriver', { get: () => false, configurable: true }); } catch {}
    });
    const pageBl = await ctxBotLocal.newPage();
    await gotoApp(pageBl);
    await pageBl.getByRole('button', { name: /تسجيل الدخول/ }).first().click();
    await pageBl.locator('[data-testid="bot-challenge-input"]').waitFor({ timeout: 5000 });
    // Empty answer
    await pageBl.locator('[data-testid="bot-challenge-verify-btn"]').click();
    const emptyErr = await pageBl.getByText('يرجى إدخال ناتج العملية الحسابية.').isVisible().catch(() => false);
    // Untrusted synthetic click
    await pageBl.evaluate(() => {
      const btn = document.querySelector('[data-testid="bot-challenge-verify-btn"]');
      if (btn) btn.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }));
    });
    await pageBl.waitForTimeout(100);
    const untrustedErr = await pageBl.getByText('تم رصد نقرة غير موثوقة.').isVisible().catch(() => false);
    // Fast submission (<600ms after refresh)
    await pageBl.getByRole('button', { name: 'تحديث التحدي' }).click();
    await pageBl.locator('[data-testid="bot-challenge-input"]').fill('15');
    await pageBl.locator('[data-testid="bot-challenge-verify-btn"]').click();
    const fastErr = await pageBl.getByText('يرجى قراءة العملية وإدخال الإجابة يدوياً.').isVisible().catch(() => false);
    await ctxBotLocal.close();
    record('6.2-ui', 6, (wdErrVisible && emptyErr && untrustedErr && fastErr) ? 'PASS' : 'FAIL',
      'الفحوصات المحلية لأداة التحقق البشري (webdriver / فارغ / نقرة مصطنعة / إرسال فوري)',
      `wd=${wdErrVisible}, empty=${emptyErr}, untrusted=${untrustedErr}, fast=${fastErr}`);

    // 6.1-real-bot-ui: Unmocked real backend challenge SVG loads & wrong answer gets real 400 invalidAnswer from server
    const ctxRealBot = await browser.newContext({ viewport: { width: 1280, height: 900 } });
    await ctxRealBot.addInitScript(() => {
      try { Object.defineProperty(navigator, 'webdriver', { get: () => false, configurable: true }); } catch {}
    });
    const pageRb = await ctxRealBot.newPage();
    let realBotStatus = 0;
    let realBotInvalidAnswer = false;
    let realChallengeSvgOk = false;
    await gotoApp(pageRb);
    const [firstChallengeRes] = await Promise.all([
      pageRb.waitForResponse(r => r.url().includes('/api/auth/bot-challenge') && r.request().method() === 'GET' && r.status() === 200, { timeout: 6000 }),
      pageRb.getByRole('button', { name: /تسجيل الدخول/ }).first().click()
    ]);
    const firstChallengeJson = await firstChallengeRes.json().catch(() => ({}));
    realChallengeSvgOk = typeof firstChallengeJson?.svg === 'string' && firstChallengeJson.svg.includes('<path') && !/<text/i.test(firstChallengeJson.svg);
    await pageRb.locator('[data-testid="bot-challenge-input"]').waitFor({ timeout: 5000 });
    await pageRb.waitForTimeout(800);
    await pageRb.locator('[data-testid="bot-challenge-input"]').fill('999');
    const [verifyBotRes] = await Promise.all([
      pageRb.waitForResponse(r => r.url().includes('/api/auth/verify-bot-challenge'), { timeout: 6000 }),
      pageRb.locator('[data-testid="bot-challenge-verify-btn"]').click()
    ]);
    realBotStatus = verifyBotRes.status();
    const verifyBotJson = await verifyBotRes.json().catch(() => ({}));
    realBotInvalidAnswer = verifyBotJson?.invalidAnswer === true;
    await ctxRealBot.close();
    record('6.1-real-bot-ui', 6, (realChallengeSvgOk && realBotStatus === 400 && realBotInvalidAnswer) ? 'PASS' : 'FAIL',
      'تحقق حقيقي غير محاكى من تحدي SVG البشري ورفض الإجابة الخاطئة من الخادم بـ 400 (invalidAnswer)',
      `svgOk=${realChallengeSvgOk}, verifyStatus=${realBotStatus}, invalidAnswer=${realBotInvalidAnswer}`);

    // Pre-create & verify uEt and uFp early so the real 60s server OTP cooldown expires naturally before 5.email-tab-ui & 5.13-ui
    const uEt = {
      displayName: `تغيير بالايميل ${runId}`,
      username: `audit_${runId}_uet`,
      email: `audit.uet.${runId}@gmail.com`,
      password: 'EmailTab#StartPw1'
    };
    const uFp = {
      displayName: `استعادة ${runId}`,
      username: `audit_${runId}_ufp`,
      email: `audit.ufp.${runId}@gmail.com`,
      password: 'ForgotStart#2026!'
    };
    await probeEndpoint('POST', '/api/users', uEt);
    const etLoginPre = await probeEndpoint('POST', '/api/auth/login', { identifier: uEt.username, password: uEt.password });
    const etCookiePre = (etLoginPre.res.headers.get('set-cookie') || '').split(';')[0];
    const etVerReqPre = await probeEndpoint('POST', '/api/auth/email/send-verify-otp', {}, { Cookie: etCookiePre, 'x-live-test-secret': TEST_SECRET });
    if (etVerReqPre.json?.devPreviewCode) {
      await probeEndpoint('POST', '/api/auth/email/confirm-verify-otp', { otpCode: etVerReqPre.json.devPreviewCode }, { Cookie: etCookiePre });
    }
    await probeEndpoint('POST', '/api/users', uFp);
    const fpLoginPreInit = await probeEndpoint('POST', '/api/auth/login', { identifier: uFp.username, password: uFp.password });
    const fpCookiePreInit = (fpLoginPreInit.res.headers.get('set-cookie') || '').split(';')[0];
    const fpVerReqPre = await probeEndpoint('POST', '/api/auth/email/send-verify-otp', {}, { Cookie: fpCookiePreInit, 'x-live-test-secret': TEST_SECRET });
    if (fpVerReqPre.json?.devPreviewCode) {
      await probeEndpoint('POST', '/api/auth/email/confirm-verify-otp', { otpCode: fpVerReqPre.json.devPreviewCode }, { Cookie: fpCookiePreInit });
    }
    const preVerifiedAt = Date.now();

    // =========================================================================
    // MAIN REAL BROWSER CONTEXT (SECTIONS 1, 2, 3, 4, 5, 7)
    // =========================================================================
    const ctx = await browser.newContext({ viewport: { width: 1280, height: 900 } });
    await enableHumanUiContext(ctx);
    const page = await ctx.newPage();
    const pageErrors = [];
    page.on('pageerror', e => {
      if (!String(e?.message || '').includes('WebSocket')) pageErrors.push(e.message);
    });

    // 1.9: Reload renews handshake token & quota
    const hsTokensSeen = [];
    page.on('response', async (res) => {
      if (res.url().includes('/api/auth/handshake') && res.status() === 200) {
        try {
          const j = await res.json();
          if (j?.handshakeToken) hsTokensSeen.push(j.handshakeToken);
        } catch {}
      }
    });
    await gotoApp(page);
    await page.getByRole('button', { name: /تسجيل الدخول/ }).first().click();
    await page.locator('.fixed').getByRole('button', { name: /إنشاء حساب/ }).first().click();
    await page.waitForTimeout(450);
    const beforeReloadHsCount = hsTokensSeen.length;
    const beforeReloadLastTok = hsTokensSeen[beforeReloadHsCount - 1] || '';
    await reloadApp(page);
    await page.getByRole('button', { name: /تسجيل الدخول/ }).first().click();
    await page.locator('.fixed').getByRole('button', { name: /إنشاء حساب/ }).first().click();
    await page.waitForTimeout(450);
    const afterReloadLastTok = hsTokensSeen[hsTokensSeen.length - 1] || '';
    const hsRenewed = beforeReloadHsCount >= 1 && hsTokensSeen.length > beforeReloadHsCount && Boolean(afterReloadLastTok) && afterReloadLastTok !== beforeReloadLastTok;
    record('1.9-ui', 1, hsRenewed ? 'PASS' : 'FAIL',
      'توليد تصريح Handshake جديد تلقائياً عند كل إعادة تحميل للصفحة',
      `before=${beforeReloadHsCount}, after=${hsTokensSeen.length}, renewed=${hsRenewed}`);

    // 1.48: Honeypot in BOTH login and register forms
    const regHpCount = await page.locator('input[name="fax_number"]').count();
    await page.locator('.fixed').getByRole('button', { name: /تسجيل الدخول/ }).first().click();
    await page.waitForTimeout(150);
    const loginHpCount = await page.locator('input[name="fax_number"]').count();
    await page.locator('.fixed').getByRole('button', { name: /إنشاء حساب/ }).first().click();
    await page.waitForTimeout(150);
    record('1.48-ui', 1, (loginHpCount > 0 && regHpCount > 0) ? 'PASS' : 'FAIL',
      'وجود حقل مصيدة البوت (fax_number) في نموذجي الدخول والتسجيل',
      `loginHp=${loginHpCount}, regHp=${regHpCount}`);

    // 1.52: 1s debounce on username check + taken indicator (use >=3 valid chars first so debounce timer actually starts & gets cancelled)
    const availUrls = [];
    const onAvailReq = req => {
      if (req.url().includes('/api/auth/check-availability')) availUrls.push(req.url());
    };
    page.on('request', onAvailReq);
    await page.locator('[data-testid="register-username-input"]').fill('abc_deb');
    await page.waitForTimeout(400);
    await page.locator('[data-testid="register-username-input"]').fill(u1.username);
    await page.waitForTimeout(1300);
    page.off('request', onAvailReq);
    const availStatusText = await page.locator('[data-testid="register-availability-status"]').innerText().catch(() => '');
    const debouncedOk = availUrls.length === 1 && availUrls[0].includes(u1.username) && availStatusText.includes('محجوز');
    record('1.52-debounce', 1, debouncedOk ? 'PASS' : 'FAIL',
      'تأخير Debounce (1 ثانية) لفحص اسم المستخدم وعرض حالة الحجز',
      `requests=${availUrls.length}, matchesFinal=${Boolean(availUrls[0]?.includes(u1.username))}, text="${availStatusText}"`);

    // 1.13-ui: CooldownStorage anti-spam lockout (6 taken allowed, 7th locks 900s, persists after reopen)
    // Note: 1.52-debounce already performed failed lookup #1 against u1.username on this same handshake.
    // Use 6 distinct taken usernames so the client-side availabilityCacheRef stays intact without duplicate requests.
    const takenProbeUsernames = [uEt.username, uFp.username];
    for (let k = 4; k <= 7; k++) {
      const uname = `audit_${runId}_sp${k}`;
      await probeEndpoint('POST', '/api/users', {
        displayName: `سبام ${runId}_${k}`,
        username: uname,
        email: `audit.sp${k}.${runId}@gmail.com`,
        password: 'SpamProbe#Password1'
      });
      takenProbeUsernames.push(uname);
    }
    const lockStatuses = [await page.locator('[data-testid="anti-spam-cooldown"]').isVisible().catch(() => false)];
    for (let i = 2; i <= 7; i++) {
      const targetUname = takenProbeUsernames[i - 2];
      await page.locator('[data-testid="register-username-input"]').fill('');
      await page.waitForTimeout(80);
      const respPromise = page.waitForResponse(
        r => r.url().includes('/api/auth/check-availability') && r.url().includes(encodeURIComponent(targetUname)),
        { timeout: 6000 }
      );
      await page.locator('[data-testid="register-username-input"]').fill(targetUname);
      await respPromise;
      await page.waitForTimeout(150);
      const lockedVisible = await page.locator('[data-testid="anti-spam-cooldown"]').isVisible().catch(() => false);
      lockStatuses.push(lockedVisible);
    }
    const cdBeforeReopen = await page.locator('[data-testid="anti-spam-cooldown"]').innerText().catch(() => '');
    const cdRemBeforeReopen = await page.evaluate(() => {
      const expVal = Number(localStorage.getItem('sc_cd_anti_spam_reg_lookup') || 0);
      return Math.ceil((expVal - Date.now()) / 1000);
    });
    const cdHas900s = cdRemBeforeReopen >= 880 && cdRemBeforeReopen <= 905 && (cdBeforeReopen.includes('15:00') || cdBeforeReopen.includes('14:'));
    await page.keyboard.press('Escape').catch(() => {});
    await reloadApp(page);
    await page.getByRole('button', { name: /تسجيل الدخول/ }).first().click();
    await page.locator('.fixed').getByRole('button', { name: /إنشاء حساب/ }).first().click();
    await page.waitForTimeout(250);
    const persistedAfterReopen = await page.locator('[data-testid="anti-spam-cooldown"]').isVisible().catch(() => false);
    const cdExpAfterReopen = await page.evaluate(() => Number(localStorage.getItem('sc_cd_anti_spam_reg_lookup') || 0));
    const cdStillActiveAfterReopen = cdExpAfterReopen > Date.now() + 800_000;
    const spamPassed = lockStatuses.slice(0, 6).every(v => v === false) && lockStatuses[6] === true && cdHas900s && persistedAfterReopen && cdStillActiveAfterReopen;
    record('1.13-ui', 1, spamPassed ? 'PASS' : 'FAIL',
      'عدّاد مكافحة السبام (6 محاولات مفتوحة، 7 تقفل 900ث، وتستمر بعد إعادة الفتح)',
      `states=${lockStatuses.join(',')}, remSec=${cdRemBeforeReopen}, has900s=${cdHas900s}, persisted=${persistedAfterReopen}, expActive=${cdStillActiveAfterReopen}, msg="${cdBeforeReopen}"`);

    // 2.52-ui: CooldownStorage sc_cd_ & sc_fail_user_ persistence + in-memory fallback when localStorage throws
    const cdStorageState = await page.evaluate(() => {
      const failVal = localStorage.getItem('sc_fail_user_reg_lookup');
      const expVal = Number(localStorage.getItem('sc_cd_anti_spam_reg_lookup') || 0);
      const remSec = Math.ceil((expVal - Date.now()) / 1000);
      return { failVal, expVal, remSec };
    });
    const hasMemoryFallback = await page.evaluate(() => {
      const origGetItem = Storage.prototype.getItem;
      const origSetItem = Storage.prototype.setItem;
      window.__origGetItem = origGetItem;
      window.__origSetItem = origSetItem;
      try {
        Storage.prototype.getItem = function (k) {
          if (k === 'sc_cd_anti_spam_reg_lookup') throw new DOMException('Blocked', 'SecurityError');
          return origGetItem.apply(this, arguments);
        };
        Storage.prototype.setItem = function (k) {
          if (k === 'sc_cd_anti_spam_reg_lookup') throw new DOMException('Blocked', 'SecurityError');
          return origSetItem.apply(this, arguments);
        };
        return true;
      } catch {
        return false;
      }
    });
    let visibleWithStorageErr = false;
    try {
      const authOverlay = page.locator('.fixed.inset-0.z-50').first();
      await authOverlay.locator('button.absolute.top-4.left-4').first().click();
      await authOverlay.waitFor({ state: 'hidden', timeout: 5000 });
      await page.getByRole('button', { name: /تسجيل الدخول/ }).first().click();
      await page.locator('.fixed').getByRole('button', { name: /إنشاء حساب/ }).first().click();
      await page.waitForTimeout(250);
      visibleWithStorageErr = await page.locator('[data-testid="anti-spam-cooldown"]').isVisible().catch(() => false);
    } finally {
      await page.evaluate(() => {
        if (window.__origGetItem) Storage.prototype.getItem = window.__origGetItem;
        if (window.__origSetItem) Storage.prototype.setItem = window.__origSetItem;
        delete window.__origGetItem;
        delete window.__origSetItem;
        localStorage.removeItem('sc_fail_user_reg_lookup');
        localStorage.removeItem('sc_cd_anti_spam_reg_lookup');
      }).catch(() => {});
    }
    record('2.52-ui', 2, (cdStorageState.failVal === '7' && cdStorageState.remSec > 800 && hasMemoryFallback && visibleWithStorageErr) ? 'PASS' : 'FAIL',
      'استمرارية مؤقتات CooldownStorage (sc_cd_ / sc_fail_user_) والذاكرة البديلة عند تعطل localStorage',
      `fail=${cdStorageState.failVal}, remSec=${cdStorageState.remSec}, fallbackVisible=${visibleWithStorageErr}`);
    // Clear spam lock and reload so remaining registration tests proceed normally
    await reloadApp(page);
    await page.evaluate(() => {
      localStorage.removeItem('sc_fail_user_reg_lookup');
      localStorage.removeItem('sc_cd_anti_spam_reg_lookup');
    });

    // 1.52-offline & 1.42/1.43 register OTP flow (when START_SERVER=1 enables live test secret header)
    if (START_SERVER) {
      await reloadApp(page);
      await page.getByRole('button', { name: /تسجيل الدخول/ }).first().click();
      await page.getByRole('button', { name: /إنشاء حساب/ }).first().click();
      const otpEmailUi = `audit.otpui.${runId}@gmail.com`;
      const otpUserUi = `audit_${runId}_otpui`;
      await page.locator('input[placeholder*="عبد الله"]').fill('مستخدم OTP');
      await page.locator('[data-testid="register-username-input"]').fill(otpUserUi);
      await page.locator('input[type="email"]').fill(otpEmailUi);
      const regPwInputs = page.locator('form input[type="password"]');
      await regPwInputs.nth(0).fill('StrongOtp#2026');
      await regPwInputs.nth(1).fill('StrongOtp#2026');
      await passRobotWidget(page);
      await page.locator('form button[type="submit"]').click();
      await page.locator('[data-testid="register-otp-input"]').waitFor({ timeout: 8000 });
      const regOtpMaxLen = await page.locator('[data-testid="register-otp-input"]').getAttribute('maxlength');
      const regTimer1 = await page.locator('[data-testid="register-resend-timer"]').innerText().catch(() => '');
      const regResendDisabled = await page.locator('[data-testid="register-resend-otp-btn"]').isDisabled().catch(() => false);

      // 1.52-otp-cleanup: Dirty Arabic digits + spaces + dashes normalize to 6 digits before POST /api/auth/register-verify
      let capturedCleanOtp = '';
      await page.route('**/api/auth/register-verify', async (route) => {
        try {
          const body = JSON.parse(route.request().postData() || '{}');
          capturedCleanOtp = String(body.otpCode || '');
        } catch {}
        await route.fulfill({
          status: 400,
          contentType: 'application/json',
          body: JSON.stringify({ success: false, message: 'رمز التحقق غير صحيح.' })
        });
      });
      await page.locator('[data-testid="register-otp-input"]').fill(' ١٢-٣٤ ٥٦ ');
      await Promise.all([
        page.waitForResponse(r => r.url().includes('/api/auth/register-verify'), { timeout: 6000 }),
        page.locator('[data-testid="register-verify-btn"]').click()
      ]);
      await page.unroute('**/api/auth/register-verify');
      record('1.52-otp-cleanup', 1, (regOtpMaxLen === '24' && capturedCleanOtp === '123456') ? 'PASS' : 'FAIL',
        'تنظيف رمز OTP الملصق بأرقام عربية ومسافات وشرطات إلى 6 أرقام إنجليزية (maxLength=24)',
        `maxLen=${regOtpMaxLen}, cleaned="${capturedCleanOtp}"`);

      // Close and reopen -> timer persists via CooldownStorage!
      await page.locator('button:has(svg.lucide-x)').first().click().catch(() => {});
      await page.waitForTimeout(1200);
      await page.getByRole('button', { name: /تسجيل الدخول/ }).first().click();
      await page.locator('.fixed').getByRole('button', { name: /إنشاء حساب/ }).first().click();
      await page.waitForTimeout(200);
      const cdRemStored = await page.evaluate(() => Number(localStorage.getItem('sc_cd_reg_otp_resend') || 0));
      const regSec1 = Number((regTimer1.match(/(\d+)/) || [])[1] || 0);
      const timerPersisted = regResendDisabled && regSec1 > 0 && cdRemStored > Date.now();
      record('1.42-1.43-reg', 1, (regOtpMaxLen === '24' && timerPersisted) ? 'PASS' : 'FAIL',
        'حقل OTP بطول maxLength=24 وبقاء مفتاح مهلة إعادة الإرسال (sc_cd_reg_otp_resend) بعد الإغلاق والفتح',
        `maxLen=${regOtpMaxLen}, timer1="${regTimer1}", disabled=${regResendDisabled}, persisted=${cdRemStored > Date.now()}`);

      // 1.52-timer-zero: Verify countdown timer zeros cleanly and clears expired key
      await page.evaluate(() => {
        localStorage.setItem('sc_cd_reg_otp_resend', String(Date.now() + 900));
      });
      await page.waitForTimeout(1150);
      const expiredCleared = await page.evaluate(() => {
        const raw = Number(localStorage.getItem('sc_cd_reg_otp_resend') || 0);
        return raw === 0 || raw <= Date.now();
      });
      // Re-open register modal to trigger CooldownStorage.getRemainingSeconds('reg_otp_resend') cleanup
      await page.locator('button:has(svg.lucide-x)').first().click().catch(() => {});
      await page.waitForTimeout(100);
      await page.getByRole('button', { name: /تسجيل الدخول/ }).first().click();
      await page.locator('.fixed').getByRole('button', { name: /إنشاء حساب/ }).first().click();
      await page.waitForTimeout(150);
      const keyRemovedAfterZero = await page.evaluate(() => localStorage.getItem('sc_cd_reg_otp_resend') === null);
      record('1.52-timer-zero', 1, (expiredCleared && keyRemovedAfterZero) ? 'PASS' : 'FAIL',
        'حذف مفتاح مهلة إعادة الإرسال تلقائياً عبر CooldownStorage عند انتهاء المهلة وإعادة الفتح',
        `expired=${expiredCleared}, keyRemoved=${keyRemovedAfterZero}`);

      // 1.43-resend-verify-ui: Register a fresh account (since closing/reopening above reset regStep to 'form'),
      // shorten local cooldown so resend button unlocks, click resend, then complete real OTP verification & login.
      const otpEmailUi2 = `audit.otpui2.${runId}@gmail.com`;
      const otpUserUi2 = `audit_${runId}_otpui2`;
      await page.locator('input[placeholder*="عبد الله"]').fill('مستخدم OTP 2');
      await page.locator('[data-testid="register-username-input"]').fill(otpUserUi2);
      await page.locator('input[type="email"]').fill(otpEmailUi2);
      const regPwInputs2 = page.locator('form input[type="password"]');
      await regPwInputs2.nth(0).fill('StrongOtp#2026');
      await regPwInputs2.nth(1).fill('StrongOtp#2026');
      await passRobotWidget(page);
      await page.locator('form button[type="submit"]').click();
      await page.locator('[data-testid="register-otp-input"]').waitFor({ timeout: 8000 });
      const realOtpCode = await page.locator('[data-testid="register-dev-otp"] span.font-mono').innerText().catch(() => '');
      // Let AuthModal's 1s interval drop regResendCooldown to 0 so the resend button becomes clickable
      await page.evaluate(() => {
        localStorage.setItem('sc_cd_reg_otp_resend', String(Date.now() + 250));
      });
      await page.waitForFunction(() => {
        const btn = document.querySelector('[data-testid="register-resend-otp-btn"]');
        return btn && !btn.disabled;
      }, { timeout: 6000 }).catch(() => {});
      const resendBtnEnabled = await page.locator('[data-testid="register-resend-otp-btn"]').isEnabled().catch(() => false);
      let resendCalled = false;
      let resendStatus = 0;
      let resendJson = {};
      if (resendBtnEnabled) {
        const resendResP = page.waitForResponse(r => r.url().includes('/api/auth/register-resend-otp'), { timeout: 6000 }).catch(() => null);
        await page.locator('[data-testid="register-resend-otp-btn"]').click({ timeout: 4000 }).catch(() => {});
        const resendRes = await resendResP;
        resendCalled = Boolean(resendRes);
        resendStatus = resendRes ? resendRes.status() : 0;
        resendJson = resendRes ? await resendRes.json().catch(() => ({})) : {};
      }
      const resendHitCooldownOrOk = resendStatus === 200 || (resendStatus === 429 && (resendJson?.reason === 'COOLDOWN' || resendJson?.rateLimitExceeded === true));
      await page.waitForTimeout(250);
      const codeAfterResend = (await page.locator('[data-testid="register-dev-otp"] span.font-mono').innerText().catch(() => realOtpCode)).trim();
      let regVerifyStatus = 0;
      if (codeAfterResend.length === 6) {
        await page.locator('[data-testid="register-otp-input"]').fill(codeAfterResend);
        const [regVerifyRes] = await Promise.all([
          page.waitForResponse(r => r.url().includes('/api/auth/register-verify') && r.request().method() === 'POST', { timeout: 8000 }).catch(() => null),
          page.locator('[data-testid="register-verify-btn"]').click()
        ]);
        regVerifyStatus = regVerifyRes ? regVerifyRes.status() : 0;
        await page.locator('[data-testid="nav-tab-profile"]').first().waitFor({ timeout: 10000 }).catch(() => {});
      }
      const regOtpLoggedIn = await page.evaluate(() => localStorage.getItem('socialcart_logged_in') === 'true');
      record('1.43-resend-verify-ui', 1, (resendCalled && resendHitCooldownOrOk && regVerifyStatus === 201 && regOtpLoggedIn) ? 'PASS' : 'FAIL',
        'إرسال طلب إعادة إرسال OTP عند انتهاء العداد المحلي (مع احترام مهلة الخادم 60ث أو 200) وإكمال التسجيل بالرمز',
        `btnEnabled=${resendBtnEnabled}, resendCalled=${resendCalled}, resendStatus=${resendStatus}/${resendJson?.reason || ''}, verifyStatus=${regVerifyStatus}, loggedIn=${regOtpLoggedIn}`);
      if (regOtpLoggedIn) {
        await page.locator('[data-testid="nav-tab-profile"]').first().click();
        await page.getByRole('button', { name: /تسجيل الخروج/ }).first().click();
        await page.locator('[data-testid="confirm-logout-btn"]').click().catch(() => {});
        await page.locator('[data-testid="logout-confirm-modal"]').waitFor({ state: 'hidden', timeout: 5000 }).catch(() => {});
        await page.waitForTimeout(300);
      }

      // Test offline block on login submit (1.52-offline)
      await ctx.setOffline(true);
      // Avoid matching the sr-only honeypot input on the register form by checking the modal close button directly
      const loginFieldVisible = await page.locator('input[placeholder*="name@example.com"]').isVisible().catch(() => false);
      if (!loginFieldVisible) {
        const authModalOpen = await page.locator('.fixed.inset-0 button:has(svg.lucide-x)').first().isVisible().catch(() => false);
        if (authModalOpen) {
          await page.locator('.fixed.inset-0').getByRole('button', { name: /تسجيل الدخول/ }).first().click().catch(async () => {
            await page.locator('.fixed.inset-0 button:has(svg.lucide-x)').first().click().catch(() => {});
            await page.waitForTimeout(200);
            await page.getByRole('button', { name: /تسجيل الدخول/ }).first().click();
          });
        } else {
          await page.getByRole('button', { name: /تسجيل الدخول/ }).first().click();
        }
      }
      await page.locator('input[placeholder*="name@example.com"]').fill(u1.username);
      await page.locator('input[placeholder="••••••••"]').first().fill(u1.password);
      await page.locator('form button[type="submit"]').click();
      await page.waitForTimeout(250);
      const offlineMsg = await page.getByText(/لا يوجد اتصال بالإنترنت/).isVisible().catch(() => false);
      await ctx.setOffline(false);
      record('1.52-offline', 1, offlineMsg ? 'PASS' : 'FAIL',
        'حظر الإرسال وإظهار رسالة واضحة عند انقطاع الإنترنت',
        `offlineMsg=${offlineMsg}`);
    }

    // 1.12-ui: Poisoned localStorage (BOTH socialcart_users AND socialcart_registered_users) ignored on load
    const ctxPoison = await browser.newContext({ viewport: { width: 1280, height: 900 } });
    const pagePoison = await ctxPoison.newPage();
    await pagePoison.addInitScript(() => {
      try {
        localStorage.setItem('socialcart_logged_in', 'true');
        localStorage.setItem('socialcart_user', JSON.stringify({ id: 'usr_spoof', username: 'spoof_admin', displayName: 'Spoof Admin', email: 'spoof@example.com' }));
        localStorage.setItem('socialcart_users', JSON.stringify([{ id: 'usr_spoof', username: 'spoof_admin', email: 'spoof@example.com' }]));
        localStorage.setItem('socialcart_registered_users', JSON.stringify([{ id: 'usr_spoof_reg', username: 'spoof_reg', email: 'spoofreg@example.com' }]));
      } catch {}
    });
    await gotoApp(pagePoison);
    await pagePoison.waitForTimeout(600);
    const spoofLoggedIn = await pagePoison.evaluate(() => localStorage.getItem('socialcart_logged_in'));
    const spoofProfileVisible = await pagePoison.locator('[data-testid="nav-tab-profile"]').first().isVisible().catch(() => false);
    record('1.12-ui', 1, (spoofLoggedIn === 'false' && !spoofProfileVisible) ? 'PASS' : 'FAIL',
      'تجاهل بيانات المستخدم المزوّرة في localStorage وعدم فتح جلسة (شاملاً socialcart_registered_users)',
      `spoofLoggedIn=${spoofLoggedIn}, spoofProfileVisible=${spoofProfileVisible}`);
    await ctxPoison.close();

    // 1.12-restricted-storage: App boots without crashing when localStorage throws SecurityError (iframe/private mode)
    const ctxRestr = await browser.newContext({ viewport: { width: 1280, height: 900 } });
    const pageRestr = await ctxRestr.newPage();
    const restrErrors = [];
    pageRestr.on('pageerror', e => {
      if (!String(e?.message || '').includes('WebSocket')) restrErrors.push(e.message);
    });
    await pageRestr.addInitScript(() => {
      Object.defineProperty(window, 'localStorage', {
        get() { throw new DOMException('Access denied', 'SecurityError'); },
        configurable: true
      });
    });
    await gotoApp(pageRestr);
    await pageRestr.waitForTimeout(500);
    const restrBooted = await pageRestr.locator('header').first().isVisible().catch(() => false);
    await ctxRestr.close();
    record('1.12-restricted-storage', 1, (restrBooted && restrErrors.length === 0) ? 'PASS' : 'FAIL',
      'إقلاع التطبيق بسلاسة عند تقييد localStorage (وضع التصفح الخاص أو iframe)',
      `booted=${restrBooted}, errors=${restrErrors.length}${restrErrors.length ? ', err=' + restrErrors.join(' | ') : ''}`);

    // 2.16-ui: Protected tabs blocked / hidden when logged out
    await gotoApp(page);
    const profileHiddenLoggedOut = !(await page.locator('[data-testid="nav-tab-profile"]').first().isVisible().catch(() => false));
    const purchasesHiddenLoggedOut = !(await page.locator('[data-testid="nav-tab-purchases"]').first().isVisible().catch(() => false));
    await page.locator('[data-testid="nav-section-market"]').first().click();
    await page.locator('[data-testid="nav-tab-cart"]').first().click();
    await page.waitForTimeout(250);
    const cartOpenedAuth = await page.locator('input[placeholder*="name@example.com"]').isVisible().catch(() => false);
    if (cartOpenedAuth) {
      const authOverlayCart = page.locator('.fixed.inset-0.z-50').first();
      await authOverlayCart.locator('button.absolute.top-4.left-4').first().click().catch(() => {});
      await authOverlayCart.waitFor({ state: 'hidden', timeout: 4000 }).catch(() => {});
    }
    await page.locator('[data-testid="nav-section-social"]').first().click();
    await page.locator('[data-testid="nav-tab-social-messages"]').first().click();
    await page.waitForTimeout(300);
    const authOpened = await page.locator('input[placeholder*="name@example.com"]').isVisible().catch(() => false);
    record('2.16-ui', 2, (profileHiddenLoggedOut && purchasesHiddenLoggedOut && cartOpenedAuth && authOpened) ? 'PASS' : 'FAIL',
      'حجب التبويبات المحمية (الرسائل والسلة) وإخفاء الملف والمشتريات عند تسجيل الخروج',
      `profileHidden=${profileHiddenLoggedOut}, purchasesHidden=${purchasesHiddenLoggedOut}, cartAuth=${cartOpenedAuth}, msgAuth=${authOpened}`);
    if (!authOpened) await page.getByRole('button', { name: /تسجيل الدخول/ }).first().click();

    // 2.5-ui: DisplayName rejected
    await page.locator('input[placeholder*="name@example.com"]').fill(u1.displayName);
    await page.locator('input[placeholder="••••••••"]').first().fill(u1.password);
    await passRobotWidget(page);
    const dnLoginResP = page.waitForResponse(r => r.url().includes('/api/auth/login') && r.request().method() === 'POST', { timeout: 6000 });
    await page.locator('form button[type="submit"]').click();
    const dnLoginRes = await dnLoginResP;
    const dnErrVisible = await page.getByText(/غير صحيحة/).first().waitFor({ timeout: 5000 }).then(() => true).catch(() => false);
    const dnFlag = await page.evaluate(() => localStorage.getItem('socialcart_logged_in'));
    record('2.5-ui', 2, (dnLoginRes.status() === 401 && dnErrVisible && dnFlag !== 'true') ? 'PASS' : 'FAIL',
      'رفض تسجيل الدخول بالاسم الظاهر فقط (رفض الخادم بـ 401)',
      `status=${dnLoginRes.status()}, errVisible=${dnErrVisible}, flag=${dnFlag}`);

    // 2.3-ui: Case-sensitive password (wait for fresh 401 response so stale text from 2.5-ui cannot false-pass)
    await page.locator('input[placeholder*="name@example.com"]').fill(u1.username);
    await page.locator('input[placeholder="••••••••"]').first().fill(u1.password.toLowerCase());
    const caseLoginResP = page.waitForResponse(r => r.url().includes('/api/auth/login') && r.request().method() === 'POST', { timeout: 6000 });
    await page.locator('form button[type="submit"]').click();
    const caseLoginRes = await caseLoginResP;
    const caseLoginJson = await caseLoginRes.json().catch(() => ({}));
    const caseErrVisible = await page.getByText(/غير صحيحة/).first().waitFor({ timeout: 5000 }).then(() => true).catch(() => false);
    record('2.3-ui', 2, (caseLoginRes.status() === 401 && String(caseLoginJson?.message || '').includes('غير صحيحة') && caseErrVisible) ? 'PASS' : 'FAIL',
      'حساسية حالة الأحرف في كلمة السر عند الدخول (رفض الخادم بـ 401)',
      `status=${caseLoginRes.status()}, msgOk=${String(caseLoginJson?.message || '').includes('غير صحيحة')}, errVisible=${caseErrVisible}`);

    // 2.8-ui / 2.1-ui / 2.19: Valid login ignores poisoned localStorage & stores no password
    await page.evaluate(() => {
      localStorage.setItem('socialcart_users', JSON.stringify([{ id: 'fake_99', username: 'fake_user', email: 'fake@example.com' }]));
    });
    await page.locator('input[placeholder*="name@example.com"]').fill(u1.username);
    await page.locator('input[placeholder="••••••••"]').first().fill(u1.password);
    await page.locator('form button[type="submit"]').click();
    await page.locator('[data-testid="nav-tab-profile"]').first().waitFor({ timeout: 10000 });
    await page.waitForTimeout(500);
    const loggedInFlag = await page.evaluate(() => localStorage.getItem('socialcart_logged_in'));
    const storedUserRaw = await page.evaluate(() => localStorage.getItem('socialcart_user'));
    const storedUserObj = storedUserRaw ? JSON.parse(storedUserRaw) : null;
    record('2.1-ui', 2, loggedInFlag === 'true' ? 'PASS' : 'FAIL',
      'تسجيل الدخول باسم المستخدم وكلمة سر برموز خاصة عبر الواجهة', `loggedIn=${loggedInFlag}`);
    record('2.8-ui', 2, storedUserObj?.username === u1.username && storedUserObj?.id !== 'fake_99' ? 'PASS' : 'FAIL',
      'اعتماد هوية الخادم وتجاهل سجل المستخدمين المحلي المسمّم', `username=${storedUserObj?.username}, id=${storedUserObj?.id}`);
    const storageScan = await page.evaluate((pw) => {
      const secretKeys = ['password', 'passwordHash', 'passwordHistory', 'twoFactorSecret', 'pendingTwoFactorSecret', 'twoFactorBackupCodes', 'pinCode', 'pinHash', 'patternPath', 'patternHash', 'webauthnPublicKey'];
      let leakedPlainPw = false;
      let leakedSecretKey = '';
      for (let i = 0; i < localStorage.length; i++) {
        const k = localStorage.key(i);
        const v = String(localStorage.getItem(k) || '');
        if (pw && v.includes(pw)) leakedPlainPw = true;
      }
      try {
        const u = JSON.parse(localStorage.getItem('socialcart_user') || '{}');
        for (const sk of secretKeys) {
          if (sk in u && u[sk]) { leakedSecretKey = sk; break; }
        }
      } catch {}
      return { leakedPlainPw, leakedSecretKey };
    }, u1.password);
    record('2.19', 2, (!storageScan.leakedPlainPw && !storageScan.leakedSecretKey) ? 'PASS' : 'FAIL',
      'عدم تخزين كلمة السر النصية أو أي حقل سري داخل localStorage بالكامل',
      `plainPw=${storageScan.leakedPlainPw}, secretKey=${storageScan.leakedSecretKey || 'none'}`);

    // 2.26-ui: Parallel reloads preserve session
    const pagePar = await ctx.newPage();
    await Promise.all([gotoApp(pagePar), reloadApp(page)]);
    const par1 = await page.evaluate(() => localStorage.getItem('socialcart_logged_in'));
    const par2 = await pagePar.evaluate(() => localStorage.getItem('socialcart_logged_in'));
    const par1ProfileVisible = await page.locator('[data-testid="nav-tab-profile"]').first().isVisible().catch(() => false);
    const par2ProfileVisible = await pagePar.locator('[data-testid="nav-tab-profile"]').first().isVisible().catch(() => false);
    await pagePar.close();
    record('2.26-ui', 2, (par1 === 'true' && par2 === 'true' && par1ProfileVisible && par2ProfileVisible) ? 'PASS' : 'FAIL',
      'استقرار الجلسة عند إعادة التحميل المتوازية في تبويبين',
      `tab1=${par1}/${par1ProfileVisible}, tab2=${par2}/${par2ProfileVisible}`);

    // 5.12-ui + Change password flow
    await page.locator('[data-testid="nav-tab-profile"]').first().click();
    await page.waitForTimeout(350);
    await page.getByRole('button', { name: /الأمان وكلمة المرور/ }).click();
    await page.waitForTimeout(250);
    const hasDeleteBtn = await page.locator('[data-testid="open-delete-account-btn"]').isVisible().catch(() => false);
    const hasOldPwTab = await page.getByRole('button', { name: 'عبر كلمة المرور القديمة', exact: true }).isVisible().catch(() => false);
    const hasEmailTab = await page.getByRole('button', { name: 'عبر الإيميل', exact: true }).isVisible().catch(() => false);
    record('5.12-ui', 5, (hasOldPwTab && hasEmailTab) ? 'PASS' : 'FAIL',
      'مطابقة تسميات تبويبات تغيير كلمة السر في الواجهة العربية', `old=${hasOldPwTab}, email=${hasEmailTab}`);

    const pwInputs = page.locator('form input[type="password"], form input[type="text"]');
    await pwInputs.nth(0).fill('WrongOld#1');
    await pwInputs.nth(1).fill('NewStrong#456');
    await pwInputs.nth(2).fill('NewStrong#456');
    const pwWrongResP = page.waitForResponse(r => r.url().includes('/api/auth/change-password') && r.request().method() === 'POST', { timeout: 6000 }).catch(() => null);
    await page.getByRole('button', { name: /تحديث كلمة المرور/ }).click();
    const pwWrongRes = await pwWrongResP;
    const pwWrongErr = await page.getByText(/غير صحيحة/).first().waitFor({ timeout: 5000 }).then(() => true).catch(() => false);
    record('5.1-ui', 5, (pwWrongRes && pwWrongRes.status() === 401 && pwWrongErr) ? 'PASS' : 'FAIL',
      'رفض كلمة المرور الحالية الخاطئة في الواجهة (رفض الخادم بـ 401)',
      `status=${pwWrongRes ? pwWrongRes.status() : 0}, errVisible=${pwWrongErr}`);

    let pwClientGuardCalls = 0;
    const countPwCalls = req => {
      if (req.url().includes('/api/auth/change-password') && req.method() === 'POST') pwClientGuardCalls++;
    };
    page.on('request', countPwCalls);
    await pwInputs.nth(0).fill(u1.password);
    await pwInputs.nth(1).fill(u1.password);
    await pwInputs.nth(2).fill(u1.password);
    await page.getByRole('button', { name: /تحديث كلمة المرور/ }).click();
    const pwSameErr = await page.getByText(/لا يمكن أن تكون مطابقة/).first().waitFor({ timeout: 5000 }).then(() => true).catch(() => false);
    await page.waitForTimeout(200);
    const pwSameNoServer = pwClientGuardCalls === 0;
    record('5.2a-ui', 5, (pwSameErr && pwSameNoServer) ? 'PASS' : 'FAIL',
      'رفض مطابقة كلمة المرور الجديدة مع الحالية محلياً دون إرسال للخادم',
      `errVisible=${pwSameErr}, serverCalls=${pwClientGuardCalls}`);

    pwClientGuardCalls = 0;
    await pwInputs.nth(0).fill(u1.password);
    await pwInputs.nth(1).fill('NewStrong#456');
    await pwInputs.nth(2).fill('Mismatch#789');
    await page.getByRole('button', { name: /تحديث كلمة المرور/ }).click();
    const pwMismatchErr = await page.getByText(/غير متطابقين/).first().waitFor({ timeout: 5000 }).then(() => true).catch(() => false);
    await page.waitForTimeout(200);
    const pwMismatchNoServer = pwClientGuardCalls === 0;
    page.off('request', countPwCalls);
    record('5.2b-ui', 5, (pwMismatchErr && pwMismatchNoServer) ? 'PASS' : 'FAIL',
      'رفض عدم تطابق تأكيد كلمة المرور محلياً دون إرسال للخادم',
      `errVisible=${pwMismatchErr}, serverCalls=${pwClientGuardCalls}`);

    const newPw = 'NewStrong#456';
    await pwInputs.nth(0).fill(u1.password);
    await pwInputs.nth(1).fill(newPw);
    await pwInputs.nth(2).fill(newPw);
    const pwOkResP = page.waitForResponse(r => r.url().includes('/api/auth/change-password') && r.request().method() === 'POST', { timeout: 6000 }).catch(() => null);
    await page.getByRole('button', { name: /تحديث كلمة المرور/ }).click();
    const pwOkRes = await pwOkResP;
    const pwOkToast = await page.getByText(/تم حفظ كلمة المرور بنجاح/).first().waitFor({ timeout: 5000 }).then(() => true).catch(() => false);
    record('5.ok-ui', 5, (pwOkRes && pwOkRes.status() === 200 && pwOkToast) ? 'PASS' : 'FAIL',
      'تغيير كلمة المرور بنجاح من الواجهة (تأكيد الخادم 200)',
      `status=${pwOkRes ? pwOkRes.status() : 0}, toast=${pwOkToast}`);

    // 4.11-ui: Cancel OTP email change modal via its actual button & confirm modal closed + email unchanged on server
    await page.getByRole('button', { name: /المعلومات الشخصية/ }).click();
    await page.locator('input[type="email"]').fill(`audit_${runId}_new@gmail.com`);
    await page.getByRole('button', { name: /حفظ التغييرات/ }).click();
    const otpHeading = page.getByText('تأكيد تغيير البريد الإلكتروني');
    const otpModalVisible = await otpHeading.waitFor({ timeout: 5000 }).then(() => true).catch(() => false);
    const cancelBtn = page.locator('.fixed').getByRole('button', { name: 'إلغاء', exact: true }).first();
    let otpModalClosed = false;
    if (otpModalVisible && await cancelBtn.isVisible().catch(() => false)) {
      await cancelBtn.click();
      otpModalClosed = await otpHeading.waitFor({ state: 'hidden', timeout: 4000 }).then(() => true).catch(() => false);
    }
    const serverEmailAfterCancelRes = await page.request.get(`${BASE}/api/users/${encodeURIComponent(u1.username)}`);
    const serverEmailAfterCancel = { status: serverEmailAfterCancelRes.status(), json: await serverEmailAfterCancelRes.json().catch(() => null) };
    record('4.11-ui', 4, (otpModalVisible && otpModalClosed && serverEmailAfterCancel.json?.email === u1.email) ? 'PASS' : 'FAIL',
      'فتح نافذة OTP وإغلاقها بزر الإلغاء مع إبقاء البريد الأصلي على الخادم',
      `otpModal=${otpModalVisible}, closed=${otpModalClosed}, serverEmail=${serverEmailAfterCancel.json?.email}`);

    // Helper to log in via UI in an isolated context (keeps u1 state & cooldowns 100% clean)
    async function uiLoginFresh(identifier, password, viewport = { width: 1280, height: 900 }) {
      const c = await browser.newContext({ viewport });
      await enableHumanUiContext(c);
      const p = await c.newPage();
      await gotoApp(p);
      await p.getByRole('button', { name: /تسجيل الدخول/ }).first().click();
      await p.locator('input[placeholder*="name@example.com"]').fill(identifier);
      await p.locator('input[placeholder="••••••••"]').first().fill(password);
      await passRobotWidget(p);
      const loginResP = p.waitForResponse(r => r.url().includes('/api/auth/login') && r.request().method() === 'POST', { timeout: 6000 }).catch(() => null);
      await p.locator('form button[type="submit"]').click();
      const loginRes = await loginResP;
      await p.locator('[data-testid="nav-tab-profile"]').first().waitFor({ timeout: 10000 }).catch(() => {});
      return { ctx: c, page: p, loginStatus: loginRes ? loginRes.status() : 0 };
    }

    // 4.username-ui + 4.email-verify-ui + 4.11b-email-change-confirm-ui + 4.14-retired-ui on dedicated account
    const uEm = {
      displayName: `مستخدم البريد ${runId}`,
      username: `audit_${runId}_uem`,
      email: `audit.uem.${runId}@gmail.com`,
      password: 'EmailFlow#Password1'
    };
    await probeEndpoint('POST', '/api/users', uEm);
    const sEm = await uiLoginFresh(uEm.username, uEm.password);
    try {
      await sEm.page.locator('[data-testid="nav-tab-profile"]').first().click();
      await sEm.page.getByRole('button', { name: /المعلومات الشخصية/ }).click();
      const updatedUsername = `audit_${runId}_uemn`;
      await sEm.page.locator('input.font-mono').first().fill(updatedUsername);
      const saveUserResP = sEm.page.waitForResponse(r => r.url().endsWith('/api/users') && r.request().method() === 'POST', { timeout: 6000 }).catch(() => null);
      await sEm.page.getByRole('button', { name: /حفظ التغييرات/ }).click();
      const saveUserRes = await saveUserResP;
      const saveUserStatus = saveUserRes ? saveUserRes.status() : 0;
      await sEm.page.getByText(/تم حفظ وتحديث بيانات الملف الشخصي/).first().waitFor({ timeout: 5000 }).catch(() => {});
      const afterRenameSrv = await probeEndpoint('GET', `/api/users/${encodeURIComponent(updatedUsername)}`);
      const renameOk = saveUserStatus === 200 && afterRenameSrv.status === 200 && afterRenameSrv.json?.username === updatedUsername;
      if (renameOk) uEm.username = updatedUsername;
      record('4.username-ui', 4, renameOk ? 'PASS' : 'FAIL',
        'تغيير اسم المستخدم (@username) فعلياً عبر الواجهة وتحديثه على الخادم',
        `postStatus=${saveUserStatus}, getStatus=${afterRenameSrv.status}, serverUser=${afterRenameSrv.json?.username}`);

      // 4.email-verify-ui
      await sEm.page.getByRole('button', { name: /الأمان وكلمة المرور/ }).click();
      await sEm.page.waitForTimeout(250);
      let emailVerUiOk = false;
      let emailVerServerOk = false;
      const sendVerBtn = sEm.page.getByRole('button', { name: /إرسال كود التفعيل/ });
      if (await sendVerBtn.isVisible().catch(() => false)) {
        await sendVerBtn.click();
        await sEm.page.locator('[data-testid="email-verify-dev-otp"]').waitFor({ timeout: 6000 }).catch(() => {});
        const vCode = await sEm.page.locator('[data-testid="email-verify-dev-otp"] span.font-mono').innerText().catch(() => '');
        if (vCode.trim().length === 6) {
          await sEm.page.locator('input[placeholder*="أدخل الرمز (6 أرقام)"]').first().fill(vCode.trim());
          await sEm.page.getByRole('button', { name: 'تأكيد وتفعيل' }).click();
          await sEm.page.getByText(/تم توثيق البريد الإلكتروني بنجاح/).waitFor({ timeout: 6000 }).catch(() => {});
          emailVerUiOk = await sEm.page.getByText(/موثق ومفعل/).isVisible().catch(() => false);
          const afterEmailVerSrv = await probeEndpoint('GET', `/api/users/${encodeURIComponent(uEm.username)}`);
          emailVerServerOk = afterEmailVerSrv.status === 200 && afterEmailVerSrv.json?.isEmailVerified === true;
        }
      }
      record('4.email-verify-ui', 4, (emailVerUiOk && emailVerServerOk) ? 'PASS' : 'FAIL',
        'توثيق البريد الإلكتروني لحساب قائم بالكامل عبر نافذة OTP في الواجهة والتحقق من الخادم',
        `uiVerified=${emailVerUiOk}, serverVerified=${emailVerServerOk}`);

      // 4.11b-email-change-confirm-ui
      const uiNewEmail = `audit.uichg.${runId}@gmail.com`;
      await sEm.page.getByRole('button', { name: /المعلومات الشخصية/ }).click();
      await sEm.page.locator('input[type="email"]').fill(uiNewEmail);
      await sEm.page.getByRole('button', { name: /حفظ التغييرات/ }).click();
      await sEm.page.locator('[data-testid="email-change-dev-otp"]').waitFor({ timeout: 6000 }).catch(() => {});
      const chgDevCode = await sEm.page.locator('[data-testid="email-change-dev-otp"] span.font-mono').innerText().catch(() => '');
      let chgUiConfirmed = false;
      let chgNewEmailUnverified = false;
      let chgModalClosed = false;
      let chgConfirmHttpOk = false;
      if (chgDevCode.trim().length === 6) {
        await sEm.page.locator('input[placeholder*="أدخل الرمز (6 أرقام)"]').last().fill(chgDevCode.trim());
        const [chgConfirmRes] = await Promise.all([
          sEm.page.waitForResponse(r => r.url().includes('/api/auth/change-email/confirm') && r.request().method() === 'POST', { timeout: 6000 }),
          sEm.page.getByRole('button', { name: 'تأكيد تغيير البريد' }).click()
        ]);
        chgConfirmHttpOk = chgConfirmRes.status() === 200;
        chgModalClosed = await sEm.page.getByText('تأكيد تغيير البريد الإلكتروني').waitFor({ state: 'hidden', timeout: 5000 }).then(() => true).catch(() => false);
        const afterChgSrvRes = await sEm.page.request.get(`${BASE}/api/users/${encodeURIComponent(uEm.username)}`);
        const afterChgSrv = { status: afterChgSrvRes.status(), json: await afterChgSrvRes.json().catch(() => null) };
        chgUiConfirmed = afterChgSrv.status === 200 && afterChgSrv.json?.email === uiNewEmail;
        chgNewEmailUnverified = afterChgSrv.json?.isEmailVerified === false;
      }
      record('4.11b-email-change-confirm-ui', 4, (chgConfirmHttpOk && chgUiConfirmed && chgNewEmailUnverified && chgModalClosed) ? 'PASS' : 'FAIL',
        'إكمال تأكيد تغيير البريد الإلكتروني بإدخال رمز OTP في الواجهة وإغلاق النافذة وإعادة حالة التوثيق إلى غير موثّق',
        `httpOk=${chgConfirmHttpOk}, confirmed=${chgUiConfirmed}, modalClosed=${chgModalClosed}, newEmailUnverified=${chgNewEmailUnverified}, newEmail=${uiNewEmail}`);

      // 4.14-retired-ui
      const sRet = await uiLoginFresh(uEm.email, uEm.password);
      const retiredUiErr = await sRet.page.getByText(/غير صحيحة/).first().waitFor({ timeout: 5000 }).then(() => true).catch(() => false);
      const retiredFlag = await sRet.page.evaluate(() => localStorage.getItem('socialcart_logged_in'));
      const retiredProfileVisible = await sRet.page.locator('[data-testid="nav-tab-profile"]').first().isVisible().catch(() => false);
      const retiredUiRejected = sRet.loginStatus === 401 && retiredUiErr && retiredFlag !== 'true' && !retiredProfileVisible;
      await sRet.ctx.close();
      record('4.14-retired-ui', 4, (chgUiConfirmed && retiredUiRejected) ? 'PASS' : 'FAIL',
        'رفض تسجيل الدخول بالبريد القديم المتقاعد عبر واجهة المتصفح (HTTP 401)',
        `emailChanged=${chgUiConfirmed}, loginStatus=${sRet.loginStatus}, err=${retiredUiErr}, flag=${retiredFlag}, profileVisible=${retiredProfileVisible}`);
    } finally {
      await sEm.ctx.close();
    }

    // 5.email-tab-ui on pre-verified dedicated account uEt (wait out any remaining real 60s global OTP cooldown)
    const etCooldownWait = Math.max(0, 61500 - (Date.now() - preVerifiedAt));
    if (etCooldownWait > 0) await new Promise(r => setTimeout(r, etCooldownWait));
    const sEt = await uiLoginFresh(uEt.username, uEt.password);
    try {
      await sEt.page.locator('[data-testid="nav-tab-profile"]').first().click();
      await sEt.page.getByRole('button', { name: /الأمان وكلمة المرور/ }).click();
      await sEt.page.getByRole('button', { name: 'عبر الإيميل', exact: true }).click();
      const pwViaEmailResP = sEt.page.waitForResponse(r => r.url().includes('/api/auth/send-reset-otp'), { timeout: 6000 }).catch(() => null);
      await sEt.page.getByRole('button', { name: 'إرسال الرمز' }).click();
      const pwViaEmailRes = await pwViaEmailResP;
      const pwEmailJson = pwViaEmailRes ? await pwViaEmailRes.json().catch(() => ({})) : {};
      let emailTabPwOk = false;
      let etNewStatus = 0;
      let etOldStatus = 0;
      const emailTabNewPw = 'EmailTab#NewPw2';
      if (pwEmailJson?.devPreviewCode) {
        await sEt.page.locator('input[placeholder="000000"]').first().fill(String(pwEmailJson.devPreviewCode));
        await sEt.page.locator('input[placeholder*="8 أحرف على الأقل"]').fill(emailTabNewPw);
        await sEt.page.locator('input[placeholder="أعد كتابة كلمة المرور الجديدة"]').fill(emailTabNewPw);
        await sEt.page.getByRole('button', { name: /تحديث كلمة المرور/ }).click();
        emailTabPwOk = await sEt.page.getByText(/تم حفظ كلمة المرور بنجاح/).first().waitFor({ timeout: 6000 }).then(() => true).catch(() => false);
        if (emailTabPwOk) {
          const etLoginNew = await probeEndpoint('POST', '/api/auth/login', { identifier: uEt.username, password: emailTabNewPw });
          const etLoginOld = await probeEndpoint('POST', '/api/auth/login', { identifier: uEt.username, password: uEt.password });
          etNewStatus = etLoginNew.status;
          etOldStatus = etLoginOld.status;
        }
      }
      record('5.email-tab-ui', 5, (emailTabPwOk && etNewStatus === 200 && etOldStatus === 401) ? 'PASS' : 'FAIL',
        'تغيير كلمة المرور عبر تبويب «عبر الإيميل» وإدخال OTP فعلياً في الواجهة والتحقق من الخادم',
        `status=${pwViaEmailRes ? pwViaEmailRes.status() : 0}, otpIssued=${Boolean(pwEmailJson?.devPreviewCode)}, saved=${emailTabPwOk}, newLogin=${etNewStatus}, oldLogin=${etOldStatus}`);
    } finally {
      await sEt.ctx.close();
    }

    // 2.28-ui: Special-char XSS password preserved verbatim via UI change-password & login (dedicated account)
    const uSp = {
      displayName: `رموز خاصة ${runId}`,
      username: `audit_${runId}_usp`,
      email: `audit.usp.${runId}@gmail.com`,
      password: 'SpecialStart#123'
    };
    const xssSpecialPw = `P@ss<script>"'&9!`;
    await probeEndpoint('POST', '/api/users', uSp);
    const sSp = await uiLoginFresh(uSp.username, uSp.password);
    let spSaved = false;
    let spLoginStatus = 0;
    let spLoggedIn = false;
    let spStrippedRejected = false;
    try {
      await sSp.page.locator('[data-testid="nav-tab-profile"]').first().click();
      await sSp.page.getByRole('button', { name: /الأمان وكلمة المرور/ }).click();
      const spInputs = sSp.page.locator('form input[type="password"], form input[type="text"]');
      await spInputs.nth(0).fill(uSp.password);
      await spInputs.nth(1).fill(xssSpecialPw);
      await spInputs.nth(2).fill(xssSpecialPw);
      await sSp.page.getByRole('button', { name: /تحديث كلمة المرور/ }).click();
      spSaved = await sSp.page.getByText(/تم حفظ كلمة المرور بنجاح/).first().waitFor({ timeout: 6000 }).then(() => true).catch(() => false);
      if (spSaved) {
        const sSp2 = await uiLoginFresh(uSp.username, xssSpecialPw);
        spLoginStatus = sSp2.loginStatus;
        spLoggedIn = sSp2.loginStatus === 200 && (await sSp2.page.locator('[data-testid="nav-tab-profile"]').first().isVisible().catch(() => false));
        await sSp2.ctx.close();
        // Ensure stripped variant is rejected (guards against false-pass if <script> were stripped on both save & login)
        const spStrippedRes = await probeEndpoint('POST', '/api/auth/login', { identifier: uSp.username, password: `P@ss"'&9!` });
        spStrippedRejected = spStrippedRes.status === 401;
      }
    } finally {
      await sSp.ctx.close();
    }
    record('2.28-ui', 2, (spSaved && spLoggedIn && spStrippedRejected) ? 'PASS' : 'FAIL',
      'حفظ وتمرير كلمة مرور تحتوي رموز <script> الخاصة حرفياً عبر واجهة التغيير والدخول (HTTP 200) ورفض الصيغة المجردة منها',
      `saved=${spSaved}, loginStatus=${spLoginStatus}, loggedIn=${spLoggedIn}, stripped401=${spStrippedRejected}`);

    // 8.2fa-ui + 3.sessions-logout-all-ui on dedicated account
    const u2fa = {
      displayName: `ثنائي ${runId}`,
      username: `audit_${runId}_2fa`,
      email: `audit.2fa.${runId}@gmail.com`,
      password: 'TwoFaUi#Password1'
    };
    await probeEndpoint('POST', '/api/users', u2fa);
    const s2fa = await uiLoginFresh(u2fa.username, u2fa.password);
    let twoFaEnabledUi = false;
    let twoFaLoginUi = false;
    let twoFaDisabledUi = false;
    let backupCodesCount = 0;
    let logoutAllMsg = false;
    let sessionsCountShown = 0;
    let otherLoggedOut = false;
    try {
      await s2fa.page.locator('[data-testid="nav-tab-profile"]').first().click();
      await s2fa.page.getByRole('button', { name: /الأمان وكلمة المرور/ }).click();
      await s2fa.page.locator('input[placeholder="كلمة المرور الحالية لتهيئة 2FA"]').fill(u2fa.password);
      await s2fa.page.getByRole('button', { name: 'إعداد المصادقة الثنائية' }).click();
      await s2fa.page.getByText(/المفتاح السري/).waitFor({ timeout: 6000 }).catch(() => {});
      const totpSecretText = (await s2fa.page.locator('div.select-all.break-all').first().innerText().catch(() => '')).trim();
      if (totpSecretText.length >= 16) {
        await s2fa.page.locator('input[placeholder="أدخل رمز 6 أرقام من التطبيق"]').fill(generateTotpCode(totpSecretText));
        const enable2faResP = s2fa.page.waitForResponse(r => r.url().includes('/api/auth/2fa/enable') && r.request().method() === 'POST', { timeout: 6000 }).catch(() => null);
        await s2fa.page.getByRole('button', { name: 'تفعيل 2FA' }).click();
        const enable2faRes = await enable2faResP;
        const enable2faJson = enable2faRes ? await enable2faRes.json().catch(() => ({})) : {};
        const twoFaEnabledToast = await s2fa.page.getByText(/تم تفعيل المصادقة الثنائية بنجاح/).waitFor({ timeout: 6000 }).then(() => true).catch(() => false);
        twoFaEnabledUi = Boolean(twoFaEnabledToast && enable2faRes?.status() === 200 && enable2faJson?.twoFactorEnabled === true);
        if (twoFaEnabledUi) {
          // Read one-time backup codes rendered on enable (avoids TOTP replay rejection on same 30s window AND verifies backup codes in real UI)
          const backupCodes = await s2fa.page.locator('div[dir="ltr"].grid.grid-cols-2.font-mono span').allInnerTexts().catch(() => []);
          backupCodesCount = backupCodes.length;
          const bc1 = (backupCodes[0] || '').trim();
          const bc2 = (backupCodes[1] || '').trim();
          const ctx2fa = await browser.newContext({ viewport: { width: 1280, height: 900 } });
          await enableHumanUiContext(ctx2fa);
          const page2fa = await ctx2fa.newPage();
          await gotoApp(page2fa);
          await page2fa.getByRole('button', { name: /تسجيل الدخول/ }).first().click();
          await page2fa.locator('input[placeholder*="name@example.com"]').fill(u2fa.username);
          await page2fa.locator('input[placeholder="••••••••"]').first().fill(u2fa.password);
          await passRobotWidget(page2fa);
          await page2fa.locator('form button[type="submit"]').click();
          await page2fa.locator('[data-testid="login-totp-input"]').waitFor({ timeout: 6000 }).catch(() => {});
          if (bc1 && await page2fa.locator('[data-testid="login-totp-input"]').isVisible().catch(() => false)) {
            await page2fa.locator('[data-testid="login-totp-input"]').fill(bc1);
            await page2fa.locator('form button[type="submit"]').click();
            twoFaLoginUi = await page2fa.locator('[data-testid="nav-tab-profile"]').first().waitFor({ timeout: 8000 }).then(() => true).catch(() => false);
          }
          // Disable 2FA using the second rendered backup code while s2fa.page is still authenticated (before logout-all unmounts ProfileView)
          if (bc2) {
            await s2fa.page.locator('input[placeholder="كلمة المرور الحالية"]').first().fill(u2fa.password);
            await s2fa.page.locator('input[placeholder="رمز 2FA أو استرداد"]').fill(bc2);
            const disable2faResP = s2fa.page.waitForResponse(r => r.url().includes('/api/auth/2fa/disable') && r.request().method() === 'POST', { timeout: 6000 }).catch(() => null);
            await s2fa.page.getByRole('button', { name: 'تعطيل المصادقة الثنائية' }).click();
            const disable2faRes = await disable2faResP;
            const disable2faJson = disable2faRes ? await disable2faRes.json().catch(() => ({})) : {};
            const twoFaDisabledToast = await s2fa.page.getByText(/تم تعطيل المصادقة الثنائية بنجاح/).waitFor({ timeout: 6000 }).then(() => true).catch(() => false);
            twoFaDisabledUi = Boolean(twoFaDisabledToast && disable2faRes?.status() === 200 && disable2faJson?.twoFactorEnabled === false);
          }

          // 3.sessions-logout-all-ui: Re-open security tab to fetch updated sessions list (now includes page2fa), then verify logout-all revokes BOTH
          await s2fa.page.getByRole('button', { name: /المعلومات الشخصية/ }).click();
          const [sessionsRefreshRes] = await Promise.all([
            s2fa.page.waitForResponse(r => r.url().includes('/api/auth/sessions') && r.request().method() === 'GET' && r.status() === 200, { timeout: 6000 }).catch(() => null),
            s2fa.page.getByRole('button', { name: /الأمان وكلمة المرور/ }).click()
          ]);
          if (sessionsRefreshRes) {
            await s2fa.page.getByText(/الجلسات النشطة \([2-9]\d*\)/).first().waitFor({ timeout: 5000 }).catch(() => {});
          }
          const sessionsHeadingText = await s2fa.page.getByText(/الجلسات النشطة \(\d+\)/).first().innerText().catch(() => '');
          sessionsCountShown = Number((sessionsHeadingText.match(/\((\d+)\)/) || [])[1] || 0);
          const currentBadgeVisible = await s2fa.page.getByText('الجلسة الحالية', { exact: true }).first().isVisible().catch(() => false);
          const sessionsListShown = Boolean(sessionsRefreshRes) && sessionsCountShown >= 2 && currentBadgeVisible;
          const logoutAllResP = s2fa.page.waitForResponse(r => r.url().includes('/api/auth/logout-all') && r.request().method() === 'POST', { timeout: 6000 }).catch(() => null);
          await s2fa.page.getByRole('button', { name: 'تسجيل الخروج من جميع الأجهزة' }).click();
          const logoutAllRes = await logoutAllResP;
          await s2fa.page.waitForFunction(() => localStorage.getItem('socialcart_logged_in') === 'false', { timeout: 6000 }).catch(() => {});
          const currentLoggedOut = await s2fa.page.evaluate(() => localStorage.getItem('socialcart_logged_in') === 'false');
          logoutAllMsg = Boolean(sessionsListShown && logoutAllRes && logoutAllRes.status() === 200 && currentLoggedOut);
          await reloadApp(page2fa);
          await page2fa.waitForFunction(() => localStorage.getItem('socialcart_logged_in') === 'false', { timeout: 8000 }).catch(() => {});
          const otherFlag = await page2fa.evaluate(() => localStorage.getItem('socialcart_logged_in'));
          const otherMeRes = await page2fa.evaluate(async () => {
            const r = await fetch('/api/auth/me', { credentials: 'include' });
            return { status: r.status, body: await r.json().catch(() => ({})) };
          }).catch(() => ({ status: 0, body: {} }));
          otherLoggedOut = otherFlag === 'false' && otherMeRes.status === 401 && otherMeRes.body?.authenticated === false;
          await ctx2fa.close();
        }
      }
    } finally {
      await s2fa.ctx.close();
    }
    record('8.2fa-ui', 8, (twoFaEnabledUi && backupCodesCount === 8 && twoFaLoginUi && twoFaDisabledUi) ? 'PASS' : 'FAIL',
      'دورة حياة المصادقة الثنائية (2FA) ورموز الاسترداد الثمانية بالواجهة: تهيئة، تفعيل، دخول برمز استرداد، وتعطيل برمز استرداد',
      `enabled=${twoFaEnabledUi}, backupCodes=${backupCodesCount}, login=${twoFaLoginUi}, disabled=${twoFaDisabledUi}`);
    record('3.sessions-logout-all-ui', 3, (logoutAllMsg && otherLoggedOut) ? 'PASS' : 'FAIL',
      'عرض الجلسات النشطة (جلسة المتصفحين على الأقل) وخروج جميع الأجهزة فعلياً عبر الواجهة',
      `sessions=${sessionsCountShown}, listAndCurrent=${logoutAllMsg}, otherLoggedOut=${otherLoggedOut}`);

    // ui-mobile-bottomnav-login: Mobile viewport (390x844) BottomNavBar & login check
    const ctxMob = await browser.newContext({ viewport: { width: 390, height: 844 } });
    await enableHumanUiContext(ctxMob);
    const pageMob = await ctxMob.newPage();
    await gotoApp(pageMob);
    const mobLoginVisible = await pageMob.getByRole('button', { name: 'دخول' }).last().isVisible().catch(() => false);
    await pageMob.getByRole('button', { name: /دخول/ }).last().click();
    await pageMob.locator('input[placeholder*="name@example.com"]').fill(u2fa.username);
    await pageMob.locator('input[placeholder="••••••••"]').first().fill(u2fa.password);
    await passRobotWidget(pageMob);
    await pageMob.locator('form button[type="submit"]').click();
    await pageMob.getByRole('button', { name: 'الملف' }).last().waitFor({ timeout: 8000 }).catch(() => {});
    const mobProfileTabOk = await pageMob.getByRole('button', { name: 'الملف' }).last().isVisible().catch(() => false);
    await ctxMob.close();
    record('ui-mobile-bottomnav-login', 0, (mobLoginVisible && mobProfileTabOk) ? 'PASS' : 'FAIL',
      'التأكد من عمل شريط التنقل السفلي (BottomNavBar) وتسجيل الدخول على شاشة الجوال (390×844)',
      `loginBtn=${mobLoginVisible}, profileTab=${mobProfileTabOk}`);

    // 4.13-ui: Two separate authenticated browser contexts — account 1 changes email to E2, logged-in account 2 tries E2 alias/uppercase -> 409
    const e2Email = `audit.alias.${runId}@gmail.com`;
    const e2Variant = `Audit.Alias.${runId}+tag@googlemail.com`;
    const ctx2 = await browser.newContext({ viewport: { width: 1280, height: 900 } });
    const reg2User = {
      displayName: `حساب منافس ${runId}`,
      username: `audit_${runId}_u2`,
      email: `audit.u2.${runId}@gmail.com`,
      password: 'OtherPassword#456'
    };
    const r2Api = await probeEndpoint('POST', '/api/users', reg2User);
    const u2LoginCtx2 = await ctx2.request.post(`${BASE}/api/auth/login`, {
      data: { identifier: reg2User.username, password: reg2User.password }
    });
    const u1LoginApi = await probeEndpoint('POST', '/api/auth/login', { identifier: u1.username, password: newPw });
    const u1Cookie = (u1LoginApi.res.headers.get('set-cookie') || '').split(';')[0];
    const reqChE2 = await probeEndpoint('POST', '/api/auth/change-email/request-otp', { newEmail: e2Email, currentPassword: newPw }, { Cookie: u1Cookie, 'x-skip-otp-cooldown': 'true', 'x-live-test-secret': TEST_SECRET });
    let chOk = false;
    let aliasBlocked409 = false;
    let ctx2Error = '';
    if (reqChE2.json?.devPreviewCode) {
      const verChE2 = await probeEndpoint('POST', '/api/auth/change-email/confirm', { newEmail: e2Email, otpCode: reqChE2.json.devPreviewCode }, { Cookie: u1Cookie });
      chOk = verChE2.status === 200;
      // Authenticated Context 2 (reg2User) attempts changing its email to uppercase/plus/googlemail variant of E2
      const ctx2Res = await ctx2.request.post(`${BASE}/api/auth/change-email/request-otp`, {
        data: { newEmail: e2Variant, currentPassword: reg2User.password }
      });
      const ctx2Json = await ctx2Res.json().catch(() => ({}));
      ctx2Error = String(ctx2Json?.error || '');
      aliasBlocked409 = u2LoginCtx2.status() === 200 && ctx2Res.status() === 409 && ctx2Json?.error === 'EMAIL_EXISTS';
      // Revert u1 back to original email so subsequent tests stay consistent
      const reqRev = await probeEndpoint('POST', '/api/auth/change-email/request-otp', { newEmail: u1.email, currentPassword: newPw }, { Cookie: u1Cookie, 'x-skip-otp-cooldown': 'true', 'x-live-test-secret': TEST_SECRET });
      if (reqRev.json?.devPreviewCode) {
        await probeEndpoint('POST', '/api/auth/change-email/confirm', { newEmail: u1.email, otpCode: reqRev.json.devPreviewCode }, { Cookie: u1Cookie });
      }
    }
    await ctx2.close();
    record('4.13-ui', 4, (chOk && aliasBlocked409) ? 'PASS' : 'FAIL',
      'جلسة متصفح ثانية مسجّلة (عبر API داخل سياق المتصفح الثاني) تُرفض بـ 409 EMAIL_EXISTS عند محاولة استخدام صيغة Gmail مكافئة/أحرف كبيرة لبريد مملوك',
      `u1Changed=${chOk}, u2Login=${u2LoginCtx2.status()}, alias409=${aliasBlocked409}, error=${ctx2Error}, u2Created=${r2Api.status === 201}`);

    // 3.5-ui + 3.7-ui + 3.3-ui + 3.4-ui: LogoutConfirmModal, cancel safety, sync abort, draft isolation
    await gotoApp(page);
    const safeU1DraftKey = `socialcart_draft_${u1.id.trim().toLowerCase().replace(/[^a-z0-9_]/g, '_')}`;
    await page.evaluate((draftKey) => {
      localStorage.setItem('socialcart_cart_other_account', JSON.stringify([{ testKeep: true }]));
      localStorage.setItem(draftKey, JSON.stringify({ note: 'active_draft' }));
    }, safeU1DraftKey);

    // Delay a background /api/users/:id check and observe its AbortSignal directly on logout (3.7)
    await page.evaluate((uid) => {
      window.__e2eSyncSignals = [];
      const origFetch = window.fetch.bind(window);
      window.__e2eOrigFetch = origFetch;
      window.fetch = (input, init) => {
        const url = typeof input === 'string' ? input : (input && input.url ? input.url : '');
        if (url.includes('/api/users/' + uid) && init && init.signal) {
          window.__e2eSyncSignals.push(init.signal);
        }
        return origFetch(input, init);
      };
    }, u1.id);
    await page.route(`**/api/users/${u1.id}**`, async (route) => {
      try {
        await new Promise(r => setTimeout(r, 2500));
        await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ id: u1.id, username: u1.username, displayName: 'STALE_OVERWRITE' }) });
      } catch {}
    });
    await page.evaluate(() => window.dispatchEvent(new Event('focus')));
    await page.waitForTimeout(150);

    await page.locator('[data-testid="nav-tab-profile"]').first().click();
    await page.getByRole('button', { name: /تسجيل الخروج/ }).first().click();
    await page.locator('[data-testid="logout-confirm-modal"]').waitFor({ timeout: 5000 });
    const modalText = await page.locator('[data-testid="logout-confirm-username"]').innerText().catch(() => '');
    const showsUser = modalText.includes(u1.username) || modalText.includes(u1.displayName);

    // Test backdrop click does NOT logout
    await page.locator('[data-testid="logout-confirm-modal"]').click({ position: { x: 10, y: 10 } });
    await page.waitForTimeout(150);
    const stillInAfterBackdrop = await page.evaluate(() => localStorage.getItem('socialcart_logged_in') === 'true');
    // Test X close button does NOT logout
    await page.getByRole('button', { name: /تسجيل الخروج/ }).first().click();
    await page.locator('[data-testid="logout-confirm-modal"]').waitFor({ timeout: 5000 });
    await page.locator('[data-testid="logout-confirm-close-btn"]').click();
    await page.waitForTimeout(150);
    const stillInAfterX = await page.evaluate(() => localStorage.getItem('socialcart_logged_in') === 'true');
    // Re-open & test Escape does NOT logout
    await page.getByRole('button', { name: /تسجيل الخروج/ }).first().click();
    await page.locator('[data-testid="logout-confirm-modal"]').waitFor({ timeout: 5000 });
    await page.keyboard.press('Escape');
    await page.waitForTimeout(150);
    const stillInAfterEsc = await page.evaluate(() => localStorage.getItem('socialcart_logged_in') === 'true');
    // Re-open & confirm logout
    await page.getByRole('button', { name: /تسجيل الخروج/ }).first().click();
    const [logoutRes] = await Promise.all([
      page.waitForResponse(r => r.url().includes('/api/auth/logout') && r.request().method() === 'POST', { timeout: 6000 }),
      page.locator('[data-testid="confirm-logout-btn"]').click()
    ]);
    await page.waitForFunction(() => localStorage.getItem('socialcart_logged_in') === 'false', { timeout: 5000 }).catch(() => {});

    const loggedOutFlag = await page.evaluate(() => localStorage.getItem('socialcart_logged_in'));
    const userAfterLogout = await page.evaluate(() => localStorage.getItem('socialcart_user'));
    const draftAfterLogout = await page.evaluate((draftKey) => localStorage.getItem(draftKey), safeU1DraftKey);
    const delayedUserAborted = await page.evaluate(() => {
      const sigs = window.__e2eSyncSignals || [];
      if (window.__e2eOrigFetch) window.fetch = window.__e2eOrigFetch;
      return sigs.length > 0 && sigs.every(s => s.aborted === true);
    });
    const otherCartPreserved = await page.evaluate(() => {
      const raw = localStorage.getItem('socialcart_cart_other_account');
      localStorage.removeItem('socialcart_cart_other_account');
      return Boolean(raw && raw.includes('testKeep'));
    });
    await page.unroute(`**/api/users/${u1.id}**`);
    // Wait past delayed response to verify guest state wasn't overwritten
    await page.waitForTimeout(400);
    const notOverwritten = await page.evaluate(() => localStorage.getItem('socialcart_logged_in') === 'false' && !localStorage.getItem('socialcart_user'));
    record('3.5-ui', 3, (showsUser && stillInAfterBackdrop && stillInAfterX && stillInAfterEsc && loggedOutFlag === 'false') ? 'PASS' : 'FAIL',
      'نافذة تأكيد تسجيل الخروج (تعرض الحساب ولا تُخرج بالنقر خارجاً أو X أو Escape)',
      `showsUser=${showsUser}, backdrop=${stillInAfterBackdrop}, x=${stillInAfterX}, esc=${stillInAfterEsc}`);
    record('3.7-ui', 3, (delayedUserAborted && notOverwritten) ? 'PASS' : 'FAIL',
      'إلغاء طلبات المزامنة الخلفية المعلّقة عند تسجيل الخروج وعدم استعادة حالة قديمة',
      `aborted=${delayedUserAborted}, guestClean=${notOverwritten}`);
    record('3.1-3.3-ui', 3, (logoutRes.status() === 200 && loggedOutFlag === 'false' && !userAfterLogout && !draftAfterLogout && otherCartPreserved) ? 'PASS' : 'FAIL',
      'مسح جلسة ومسودة الحساب النشط فقط عند الخروج مع إبقاء سلة الحسابات الأخرى',
      `logoutHttp=${logoutRes.status()}, loggedOut=${loggedOutFlag}, draftCleared=${!draftAfterLogout}, otherCart=${otherCartPreserved}`);

    // 3.4-ui: Reload after logout stays logged out
    await reloadApp(page);
    const afterReloadFlag = await page.evaluate(() => localStorage.getItem('socialcart_logged_in'));
    const afterReloadProfileHidden = !(await page.locator('[data-testid="nav-tab-profile"]').first().isVisible().catch(() => false));
    record('3.4-ui', 3, (afterReloadFlag === 'false' && afterReloadProfileHidden) ? 'PASS' : 'FAIL',
      'عدم عودة الجلسة بعد إعادة التحميل عقب تسجيل الخروج', `flag=${afterReloadFlag}`);

    // 5.relogin-ui: Re-login with NEW password succeeds (200), OLD password fails (401)
    await page.getByRole('button', { name: /تسجيل الدخول/ }).first().click();
    await page.locator('input[placeholder*="name@example.com"]').fill(u1.username);
    await page.locator('input[placeholder="••••••••"]').first().fill(u1.password);
    await passRobotWidget(page);
    const oldReloginResP = page.waitForResponse(r => r.url().includes('/api/auth/login') && r.request().method() === 'POST', { timeout: 6000 }).catch(() => null);
    await page.locator('form button[type="submit"]').click();
    const oldReloginRes = await oldReloginResP;
    const oldReloginErr = await page.getByText(/غير صحيحة/).first().waitFor({ timeout: 5000 }).then(() => true).catch(() => false);
    await page.locator('input[placeholder="••••••••"]').first().fill(newPw);
    const newReloginResP = page.waitForResponse(r => r.url().includes('/api/auth/login') && r.request().method() === 'POST', { timeout: 6000 }).catch(() => null);
    await page.locator('form button[type="submit"]').click();
    const newReloginRes = await newReloginResP;
    const newReloginOk = await page.locator('[data-testid="nav-tab-profile"]').first().waitFor({ timeout: 10000 }).then(() => true).catch(() => false);
    record('5.relogin-ui', 5, (oldReloginRes?.status() === 401 && oldReloginErr && newReloginRes?.status() === 200 && newReloginOk) ? 'PASS' : 'FAIL',
      'رفض كلمة السر القديمة (401) وقبول الجديدة (200) بعد التغيير',
      `old=${oldReloginRes?.status() || 0}, oldErr=${oldReloginErr}, new=${newReloginRes?.status() || 0}, uiIn=${newReloginOk}`);

    // 2.27-ui: Persistent 502 HTML gateway error retries EXACTLY once (2 hits) and shows polite Arabic banner (no raw HTML)
    let count502 = 0;
    await page.route(`**/api/users/${u1.id}**`, async (route) => {
      count502 += 1;
      await route.fulfill({ status: 502, contentType: 'text/html', body: '<html><body><h1>502 Bad Gateway</h1></body></html>' });
    });
    await reloadApp(page);
    await page.waitForTimeout(900);
    const gwBannerText = await page.locator('[data-testid="gateway-error-banner"]').innerText().catch(() => '');
    const pageBody502 = await page.locator('body').innerText().catch(() => '');
    await page.unroute(`**/api/users/${u1.id}**`);
    record('2.27-ui', 2, (count502 === 2 && gwBannerText.includes('الخدمة غير متاحة مؤقتاً') && !pageBody502.includes('502 Bad Gateway')) ? 'PASS' : 'FAIL',
      'إعادة المحاولة مرة واحدة فقط عند خطأ بوابة 502 HTML وعرض رسالة عربية مهذبة دون HTML خام',
      `hits=${count502}, banner="${gwBannerText}", leakedHtml=${pageBody502.includes('502 Bad Gateway')}`);

    // 2.9-ui: Brute force lockout UI + real server 429 check (dedicated account so u1 stays unlocked for 3.6-ui/7.12-ui)
    const uBf = {
      displayName: `اختبار قفل ${runId}`,
      username: `audit_${runId}_ubf`,
      email: `audit.ubf.${runId}@gmail.com`,
      password: 'LockoutTarget#123'
    };
    await probeEndpoint('POST', '/api/users', uBf);
    const ctxBf = await browser.newContext({ viewport: { width: 1280, height: 900 } });
    await enableHumanUiContext(ctxBf);
    const pageBf = await ctxBf.newPage();
    await gotoApp(pageBf);
    await pageBf.getByRole('button', { name: /تسجيل الدخول/ }).first().click();
    await pageBf.locator('input[placeholder*="name@example.com"]').fill(uBf.username);
    await pageBf.locator('input[placeholder="••••••••"]').first().fill('BadPassword#0');
    await passRobotWidget(pageBf);
    const bfStatuses = [];
    let bfLockedFlag = false;
    for (let i = 0; i < 5; i++) {
      const submitBtn = pageBf.locator('form button[type="submit"]');
      await pageBf.waitForFunction(() => {
        const b = document.querySelector('form button[type="submit"]');
        return b && !b.hasAttribute('disabled');
      }, { timeout: 5000 }).catch(() => {});
      const loginResP = pageBf.waitForResponse(r => r.url().includes('/api/auth/login') && r.request().method() === 'POST', { timeout: 6000 }).catch(() => null);
      await submitBtn.click();
      const loginRes = await loginResP;
      if (loginRes) {
        bfStatuses.push(loginRes.status());
        if (loginRes.status() === 429) {
          const j = await loginRes.json().catch(() => ({}));
          if (j?.locked === true) bfLockedFlag = true;
        }
      }
    }
    const serverReturned429 = bfStatuses.length === 5 && bfStatuses.slice(0, 4).every(s => s === 401) && bfStatuses[4] === 429 && bfLockedFlag;
    const lockedMsg = await pageBf.getByText(/تم قفل تسجيل الدخول/).isVisible().catch(() => false);
    await ctxBf.close();
    record('2.9-ui', 2, (serverReturned429 && lockedMsg) ? 'PASS' : 'FAIL',
      'قفل تسجيل الدخول مؤقتاً في المحاولة الـ 5 بالضبط (4×401 ثم 429، تحقق الخادم والواجهة معاً)',
      `statuses=${bfStatuses.join(',')}, lockedFlag=${bfLockedFlag}, lockedMsg=${lockedMsg}`);

    // 5.22-ui / 5.13-ui: Forgot password Arabic validation & complete OTP reset on pre-verified dedicated account uFp
    const fpCooldownWait = Math.max(0, 61500 - (Date.now() - preVerifiedAt));
    if (fpCooldownWait > 0) await new Promise(r => setTimeout(r, fpCooldownWait));
    const ctxFp = await browser.newContext({ viewport: { width: 1280, height: 900 } });
    await enableHumanUiContext(ctxFp);
    const pageFp = await ctxFp.newPage();
    await gotoApp(pageFp);
    await pageFp.getByRole('button', { name: /تسجيل الدخول/ }).first().click();
    await pageFp.locator('input[placeholder*="name@example.com"]').fill(uFp.email);
    await pageFp.locator('[data-testid="forgot-password-btn"]').click();
    await pageFp.locator('[data-testid="forgot-reset-email-input"]').fill('a@b');
    await pageFp.locator('[data-testid="forgot-reset-send-btn"]').click();
    await pageFp.waitForTimeout(250);
    const fpBodyText = await pageFp.locator('body').innerText();
    const fpValidErr = fpBodyText.includes('يرجى إدخال بريد إلكتروني صحيح') && !fpBodyText.includes('الحساب موجود بالفعل');
    await pageFp.locator('[data-testid="forgot-reset-email-input"]').fill(uFp.email);
    const fpSendResP = pageFp.waitForResponse(r => r.url().includes('/api/auth/send-reset-otp'), { timeout: 6000 }).catch(() => null);
    await pageFp.locator('[data-testid="forgot-reset-send-btn"]').click();
    const fpSendRes = await fpSendResP;
    const fpSendStatus = fpSendRes ? fpSendRes.status() : 0;
    await pageFp.locator('[data-testid="forgot-reset-otp-input"]').waitFor({ timeout: 5000 }).catch(() => {});
    const fpOtpVisible = await pageFp.locator('[data-testid="forgot-reset-otp-input"]').isVisible().catch(() => false);
    const fpDevOtp = await pageFp.locator('[data-testid="forgot-reset-dev-otp"] span.font-mono').innerText().catch(() => '');
    let fpResetCompleted = false;
    let fpNewStatus = 0;
    let fpOldStatus = 0;
    const fpNewPw = 'ForgotReset#2026!';
    if (fpOtpVisible && fpDevOtp.trim().length === 6) {
      await pageFp.locator('[data-testid="forgot-reset-otp-input"]').fill(fpDevOtp.trim());
      await pageFp.locator('[data-testid="forgot-reset-new-password-input"]').fill(fpNewPw);
      await pageFp.locator('[data-testid="forgot-reset-confirm-password-input"]').fill(fpNewPw);
      await pageFp.locator('[data-testid="forgot-reset-submit-btn"]').click();
      fpResetCompleted = await pageFp.getByText(/تم تغيير كلمة المرور بنجاح/).first().waitFor({ timeout: 6000 }).then(() => true).catch(() => false);
      if (fpResetCompleted) {
        const loginCheck = await probeEndpoint('POST', '/api/auth/login', { identifier: uFp.username, password: fpNewPw });
        const oldLoginCheck = await probeEndpoint('POST', '/api/auth/login', { identifier: uFp.username, password: uFp.password });
        fpNewStatus = loginCheck.status;
        fpOldStatus = oldLoginCheck.status;
        fpResetCompleted = fpNewStatus === 200 && fpOldStatus === 401;
      }
    }
    await ctxFp.close();
    record('5.22-ui', 5, fpValidErr ? 'PASS' : 'FAIL',
      'سلامة رسالة التحقق العربية في استعادة كلمة السر وعدم ترجمتها خطأً', `validErr=${fpValidErr}`);
    record('5.13-ui', 5, (fpOtpVisible && fpResetCompleted) ? 'PASS' : 'FAIL',
      'إكمال استعادة كلمة المرور عبر رمز البريد (OTP) وتفعيل الكلمة الجديدة ورفض القديمة (401)',
      `sendStatus=${fpSendStatus}, otpVisible=${fpOtpVisible}, completed=${fpResetCompleted}, new=${fpNewStatus}, old=${fpOldStatus}`);

    // =========================================================================
    // SECTION 7 UI: 7.16, 7.19, 7.21, 7.26, 7.31, 1.42/1.43, full delete + multi-tab logout
    // =========================================================================
    const page2 = await ctx.newPage();
    await gotoApp(page2);
    await page2.locator('[data-testid="nav-tab-profile"]').first().waitFor({ timeout: 8000 });

    await page.bringToFront();
    await gotoApp(page);
    await page.locator('[data-testid="nav-tab-profile"]').first().click();
    await page.getByRole('button', { name: /الأمان وكلمة المرور/ }).click();
    await page.locator('[data-testid="open-delete-account-btn"]').click();
    await page.locator('[data-testid="delete-account-password-input"]').waitFor({ timeout: 5000 });
    const hasBackupBtn = await page.locator('[data-testid="delete-account-backup-btn"]').isVisible().catch(() => false);

    // 7.26-ui: Backup JSON download stripped of secrets & card data
    let backupClean = false;
    try {
      const [download] = await Promise.all([
        page.waitForEvent('download', { timeout: 4000 }),
        page.locator('[data-testid="delete-account-backup-btn"]').click()
      ]);
      const dlPath = await download.path();
      if (dlPath) {
        const raw = fs.readFileSync(dlPath, 'utf8');
        let parsedValidJson = false;
        try {
          const parsed = JSON.parse(raw);
          parsedValidJson = Boolean(parsed && typeof parsed === 'object' && !Array.isArray(parsed));
        } catch {}
        const hasSecrets = /password|passwordHash|passwordHistory|totpSecret|twoFactorSecret|pendingTwoFactorSecret|backupCodes|twoFactorBackupCodes|savedCard|cardNumber|cardHolder|last4|expiry|cvv|pinCode|pinHash|patternPath|patternHash|webauthnPublicKey|\bemail\b/i.test(raw);
        backupClean = parsedValidJson && !hasSecrets && raw.includes(u1.username);
      }
    } catch {}
    record('7.26-ui', 7, (hasBackupBtn && backupClean) ? 'PASS' : 'FAIL',
      'تنزيل النسخة الاحتياطية JSON خالية من كلمات السر والأسرار وبيانات البطاقة',
      `hasBtn=${hasBackupBtn}, backupClean=${backupClean}`);

    // 7.19-ui: Offline block on delete OTP request
    await ctx.setOffline(true);
    await page.locator('[data-testid="delete-account-password-input"]').fill(newPw);
    await page.locator('[data-testid="request-delete-otp-btn"]').click();
    await page.waitForTimeout(250);
    const delOfflineErr = await page.locator('[data-testid="delete-account-error"]').innerText().catch(() => '');
    await ctx.setOffline(false);
    record('7.19-ui', 7, delOfflineErr.includes('إنترنت') ? 'PASS' : 'FAIL',
      'منع طلب حذف الحساب عند انقطاع الإنترنت وإظهار خطأ واضح', `err="${delOfflineErr}"`);

    // 7.21-ui: Wrong password error shown (fresh 401 response, not stale offline error from 7.19-ui), cleared upon closing & reopening modal
    await page.locator('[data-testid="delete-account-password-input"]').fill('WrongDeletePwd#1');
    const delWrongPwdResP = page.waitForResponse(r => r.url().includes('/api/auth/delete-account/request-otp') && r.request().method() === 'POST', { timeout: 6000 }).catch(() => null);
    await page.locator('[data-testid="request-delete-otp-btn"]').click();
    const delWrongPwdRes = await delWrongPwdResP;
    const delWrongPwdErrShown = await page.waitForFunction(() => {
      const el = document.querySelector('[data-testid="delete-account-error"]');
      return el && el.textContent && el.textContent.includes('غير صحيحة');
    }, { timeout: 5000 }).then(() => true).catch(() => false);
    await page.keyboard.press('Escape');
    await page.waitForTimeout(200);
    await page.locator('[data-testid="open-delete-account-btn"]').click();
    await page.locator('[data-testid="delete-account-password-input"]').waitFor({ timeout: 5000 });
    const errClearedOnReopen = Boolean(delWrongPwdRes?.status() === 401 && delWrongPwdErrShown) && !(await page.locator('[data-testid="delete-account-error"]').isVisible().catch(() => false));

    // Request OTP cleanly
    await page.locator('[data-testid="delete-account-password-input"]').fill(newPw);
    await page.locator('[data-testid="request-delete-otp-btn"]').click();
    await page.locator('[data-testid="delete-account-otp-input"]').waitFor({ timeout: 5000 });
    const devOtpText = await page.locator('[data-testid="delete-account-dev-otp"]').locator('span.font-mono').innerText();

    // 1.42-ui / 1.43-ui: Single OTP resend timer ticks down accurately
    const timerMatches = page.locator('text=/إعادة الإرسال بعد \\d+ ثانية/');
    const timerCount = await timerMatches.count();
    const timerText1 = timerCount > 0 ? await timerMatches.first().innerText() : '';
    const sec1 = Number((timerText1.match(/(\d+)/) || [])[1] || 0);
    const resendBtnDisabled = timerCount > 0 ? await page.locator('button:has-text("إعادة الإرسال بعد")').first().isDisabled().catch(() => false) : false;
    await page.waitForTimeout(1400);
    const timerText2 = await timerMatches.first().innerText().catch(() => '');
    const sec2 = Number((timerText2.match(/(\d+)/) || [])[1] || 0);
    record('1.42-ui/1.43-ui', 1, (timerCount === 1 && resendBtnDisabled && sec1 > 0 && sec2 > 0 && sec2 < sec1) ? 'PASS' : 'FAIL',
      'عدّاد إعادة إرسال OTP واحد فقط ومعطّل ويتناقص فعلياً',
      `count=${timerCount}, disabled=${resendBtnDisabled}, sec=${sec1}->${sec2}`);

    await page.locator('[data-testid="delete-account-otp-input"]').fill(devOtpText.trim());

    // 7.21-ui (cont): Block Escape & backdrop click while deleting
    let routeMode = 'slow';
    let delSlowInFlight = false;
    await page.route('**/api/auth/delete-account', async (route) => {
      if (routeMode === 'slow') {
        delSlowInFlight = true;
        await new Promise(r => setTimeout(r, 1500));
        delSlowInFlight = false;
        await route.fulfill({ status: 429, contentType: 'application/json', body: JSON.stringify({ success: false, message: 'تم تجاوز الحد مؤقتاً.' }) });
      } else if (routeMode === '503html') {
        await route.fulfill({ status: 503, contentType: 'text/html', body: '<!doctype html><html><body>503 Service Unavailable</body></html>' });
      } else if (routeMode === 'abort') {
        await route.abort('internetdisconnected');
      } else {
        await route.continue();
      }
    });
    await page.locator('[data-testid="confirm-delete-account-btn"]').click();
    await page.waitForTimeout(150);
    const inFlightWhenBlocked = delSlowInFlight;
    await page.keyboard.press('Escape');
    const stillOpenAfterEscMid = await page.locator('[data-testid="delete-account-otp-input"]').isVisible().catch(() => false);
    await page.locator('[role="dialog"][aria-labelledby="delete-account-modal-title"]').click({ position: { x: 10, y: 10 } }).catch(() => {});
    const stillOpenAfterBackdropMid = await page.locator('[data-testid="delete-account-otp-input"]').isVisible().catch(() => false);
    await page.locator('[data-testid="delete-account-error"]').waitFor({ timeout: 5000 }).catch(() => {});
    const err429Text = await page.locator('[data-testid="delete-account-error"]').innerText().catch(() => '');
    const stillOpenAfter429 = await page.locator('[data-testid="delete-account-otp-input"]').isVisible().catch(() => false);
    const aliveAfter429 = (await probeEndpoint('GET', `/api/users/${encodeURIComponent(u1.username)}`)).status === 200;
    record('7.21-ui', 7, (errClearedOnReopen && inFlightWhenBlocked && stillOpenAfterEscMid && stillOpenAfterBackdropMid) ? 'PASS' : 'FAIL',
      'منع إغلاق نافذة الحذف بـ Escape والنقر خارجاً أثناء التنفيذ ومسح الخطأ عند إعادة الفتح',
      `errCleared=${errClearedOnReopen}, inFlight=${inFlightWhenBlocked}, escBlockedMid=${stillOpenAfterEscMid}, backdropBlockedMid=${stillOpenAfterBackdropMid}`);

    // 7.11-ui: Transient 503 HTML response during delete keeps account intact and modal open
    routeMode = '503html';
    const del503ResP = page.waitForResponse(r => r.url().includes('/api/auth/delete-account'), { timeout: 5000 }).catch(() => null);
    await page.locator('[data-testid="confirm-delete-account-btn"]').click();
    await del503ResP;
    await page.waitForTimeout(200);
    const err503Text = await page.locator('[data-testid="delete-account-error"]').innerText().catch(() => '');
    const err503Matches = err503Text.includes('تعذر حذف الحساب') && !err503Text.includes('تم تجاوز الحد');
    const stillOpenAfter503 = await page.locator('[data-testid="delete-account-otp-input"]').isVisible().catch(() => false);
    const aliveAfter503 = (await probeEndpoint('GET', `/api/users/${encodeURIComponent(u1.username)}`)).status === 200;
    record('7.11-ui', 7, (err503Matches && stillOpenAfter503 && aliveAfter503) ? 'PASS' : 'FAIL',
      'بقاء الحساب سليماً ونافذة الحذف مفتوحة عند فشل الحذف بخطأ خادم مؤقت (503 HTML)',
      `err503="${err503Text}", matched=${err503Matches}, modalOpen=${stillOpenAfter503}, alive=${aliveAfter503}`);

    // 7.31-ui: Offline abort resilience before final real deletion
    routeMode = 'abort';
    await page.locator('[data-testid="confirm-delete-account-btn"]').click();
    await page.waitForFunction(() => {
      const el = document.querySelector('[data-testid="delete-account-error"]');
      return el && el.textContent && el.textContent.includes('لم يتم حذف حسابك');
    }, { timeout: 5000 }).catch(() => {});
    const abortErrText = await page.locator('[data-testid="delete-account-error"]').innerText().catch(() => '');
    const modalOpenAfterAbort = await page.locator('[data-testid="delete-account-otp-input"]').isVisible().catch(() => false);
    const aliveAfterAbort = (await probeEndpoint('GET', `/api/users/${encodeURIComponent(u1.username)}`)).status === 200;
    await page.unroute('**/api/auth/delete-account');
    record('7.31-ui', 7, (err429Text.includes('تم تجاوز الحد') && stillOpenAfter429 && aliveAfter429 && aliveAfterAbort && modalOpenAfterAbort && abortErrText.includes('لم يتم حذف حسابك')) ? 'PASS' : 'FAIL',
      'صمود واجهة حذف الحساب أمام 429 وانقطاع الشبكة مع إبقاء النافذة وإظهار خطأ واضح دون حذف جزئي',
      `err429="${err429Text}", open429=${stillOpenAfter429}, alive429=${aliveAfter429}, aliveAbort=${aliveAfterAbort}, modalOpen=${modalOpenAfterAbort}, err="${abortErrText}"`);

    // Capture old u1 identity & open an ISOLATED second BrowserContext (simulating a second physical device) for 3.6/7.12
    const oldU1Obj = await page.evaluate(() => {
      try { return JSON.parse(localStorage.getItem('socialcart_user') || 'null'); } catch { return null; }
    });
    const oldU1Id = oldU1Obj?.id || '';
    const ctxDevice2 = await browser.newContext({ viewport: { width: 1280, height: 800 } });
    let device2OldCookieHeader = '';
    try {
      await enableHumanUiContext(ctxDevice2);
      const pageDevice2 = await ctxDevice2.newPage();
      await gotoApp(pageDevice2);
      await pageDevice2.getByRole('button', { name: /تسجيل الدخول/ }).first().click();
      await pageDevice2.locator('input[placeholder*="name@example.com"]').fill(u1.username);
      await pageDevice2.locator('input[placeholder="••••••••"]').first().fill(newPw);
      await passRobotWidget(pageDevice2);
      await pageDevice2.locator('form button[type="submit"]').click();
      const device2LoggedInBefore = await pageDevice2.locator('[data-testid="nav-tab-profile"]').first().waitFor({ timeout: 10000 }).then(() => true).catch(() => false);
      // Capture Device 2's active session cookie BEFORE deletion & BEFORE validate-session clears it
      const device2CookiesBeforeDelete = await ctxDevice2.cookies();
      device2OldCookieHeader = device2CookiesBeforeDelete.map(c => `${c.name}=${c.value}`).join('; ');

      // Complete real deletion on Device 1 & verify forced multi-tab + multi-device logout (7.16 / 3.6 / 7.12)
      await page.bringToFront();
      const [delAccRes] = await Promise.all([
        page.waitForResponse(r => r.url().includes('/api/auth/delete-account') && r.request().method() === 'POST', { timeout: 6000 }),
        page.locator('[data-testid="confirm-delete-account-btn"]').click()
      ]);
      const delAccHttpOk = delAccRes.status() === 200;
      await page.waitForFunction(() => localStorage.getItem('socialcart_logged_in') === 'false', { timeout: 5000 }).catch(() => {});
      await page2.waitForFunction(() => localStorage.getItem('socialcart_logged_in') === 'false', { timeout: 5000 }).catch(() => {});
      await page2.locator('[data-testid="nav-tab-profile"]').first().waitFor({ state: 'detached', timeout: 5000 }).catch(() => {});
      const afterDelFlag = await page.evaluate(() => localStorage.getItem('socialcart_logged_in'));
      const afterDelUser = await page.evaluate(() => localStorage.getItem('socialcart_user'));
      const tab2ProfileVisible = await page2.locator('[data-testid="nav-tab-profile"]').first().isVisible().catch(() => false);
      const tab2LoggedIn = await page2.evaluate(() => localStorage.getItem('socialcart_logged_in'));
      const u1AfterDel = await probeEndpoint('GET', `/api/users/${encodeURIComponent(u1.username)}`);
      await reloadApp(page);
      const afterDelReloadFlag = await page.evaluate(() => localStorage.getItem('socialcart_logged_in'));
      await page2.close();
      record('7.16-ui', 7, (hasDeleteBtn && delAccHttpOk && afterDelFlag === 'false' && !afterDelUser && afterDelReloadFlag === 'false' && u1AfterDel.status === 404 && !tab2ProfileVisible && tab2LoggedIn === 'false') ? 'PASS' : 'FAIL',
        'إتمام حذف الحساب عبر الواجهة مع تسجيل خروج إجباري فوري من كل التبويبات',
        `httpOk=${delAccHttpOk}, loggedOut=${afterDelFlag}, tab2Out=${!tab2ProfileVisible}/${tab2LoggedIn}, reloadOut=${afterDelReloadFlag}, api=${u1AfterDel.status}`);

      // 3.6-ui / 7.12-ui: Second independent BrowserContext (Device 2) must be forcefully logged out with 401
      const device2ValidateStatus = await pageDevice2.evaluate(async () => {
        try {
          const r = await fetch('/api/auth/validate-session', { method: 'POST', credentials: 'include' });
          return r.status;
        } catch {
          return 0;
        }
      });
      await reloadApp(pageDevice2);
      const device2LoginBtnAfterReload = await pageDevice2.getByRole('button', { name: /تسجيل الدخول/ }).first().waitFor({ timeout: 6000 }).then(() => true).catch(() => false);
      const device2ProfileAfterReload = await pageDevice2.locator('[data-testid="nav-tab-profile"]').first().isVisible().catch(() => false);
      const device2UserAfterReload = await pageDevice2.evaluate(() => localStorage.getItem('socialcart_user'));
      const device2LoggedFlagAfterReload = await pageDevice2.evaluate(() => localStorage.getItem('socialcart_logged_in'));
      record('3.6-ui/7.12-ui', 7, (device2LoggedInBefore && Boolean(device2OldCookieHeader) && device2ValidateStatus === 401 && !device2ProfileAfterReload && device2LoginBtnAfterReload && !device2UserAfterReload && device2LoggedFlagAfterReload === 'false') ? 'PASS' : 'FAIL',
        'تسجيل الخروج الإجباري متعدد الأجهزة وإبطال جلسة المتصفح الثاني (401) عند حذف الحساب',
        `before=${device2LoggedInBefore}, hasCookie=${Boolean(device2OldCookieHeader)}, validateStatus=${device2ValidateStatus}, profileAfter=${device2ProfileAfterReload}, loginBtn=${device2LoginBtnAfterReload}, flag=${device2LoggedFlagAfterReload}`);
    } finally {
      await ctxDevice2.close();
    }

    // 7.15-ui: Re-register with the exact same email + username + displayName in the same browser -> brand new userId, zero zombie
    if (START_SERVER) {
      await page.route('**/api/auth/handshake', async (route) => {
        const headers = { ...route.request().headers(), 'x-live-test-secret': TEST_SECRET };
        await route.continue({ headers });
      });
      await page.route('**/api/auth/check-availability*', async (route) => {
        const headers = { ...route.request().headers(), 'x-live-test-secret': TEST_SECRET };
        await route.continue({ headers });
      });
    }
    await page.bringToFront();
    await gotoApp(page);
    await page.getByRole('button', { name: /تسجيل الدخول/ }).first().click();
    await page.locator('.fixed').getByRole('button', { name: /إنشاء حساب/ }).first().click();
    await page.locator('input[placeholder*="عبد الله السعيد"]').fill(u1.displayName);
    await page.locator('[data-testid="register-username-input"]').fill(u1.username);
    await page.locator('input[type="email"]').fill(u1.email);
    const reregPwInputs = page.locator('form input[type="password"]');
    await reregPwInputs.nth(0).fill('ReRegStrong#789');
    await reregPwInputs.nth(1).fill('ReRegStrong#789');
    await passRobotWidget(page);
    await page.locator('form button[type="submit"]').click();
    const reregOtpVisible = await page.locator('[data-testid="register-otp-input"]').waitFor({ timeout: 10000 }).then(() => true).catch(() => false);
    let reregNewId = '';
    let reregReloadId = '';
    let oldDev2CookieStillRejected = false;
    if (reregOtpVisible) {
      const reregDevOtp = (await page.locator('[data-testid="register-dev-otp"] span.font-mono').innerText()).trim();
      await page.locator('[data-testid="register-otp-input"]').fill(reregDevOtp);
      await page.locator('[data-testid="register-verify-btn"]').click();
      await page.locator('[data-testid="nav-tab-profile"], [data-testid="nav-tab-purchases"]').first().waitFor({ timeout: 10000 }).catch(() => {});
      reregNewId = await page.evaluate(() => {
        try { return JSON.parse(localStorage.getItem('socialcart_user') || '{}').id || ''; } catch { return ''; }
      });
      await reloadApp(page);
      reregReloadId = await page.evaluate(() => {
        try { return JSON.parse(localStorage.getItem('socialcart_user') || '{}').id || ''; } catch { return ''; }
      });
      if (device2OldCookieHeader) {
        const oldCheck = await probeEndpoint('POST', '/api/auth/validate-session', {}, { Cookie: device2OldCookieHeader });
        oldDev2CookieStillRejected = oldCheck.status === 401;
      }
    }
    record('7.15-ui', 7, (reregOtpVisible && Boolean(reregNewId) && reregNewId !== oldU1Id && reregReloadId === reregNewId && Boolean(device2OldCookieHeader) && oldDev2CookieStillRejected) ? 'PASS' : 'FAIL',
      'إعادة التسجيل بنفس البريد واسم المستخدم بعد الحذف بمعرّف جديد تماماً وعزل الجلسة القديمة',
      `otpVisible=${reregOtpVisible}, oldId=${oldU1Id}, newId=${reregNewId}, reloadId=${reregReloadId}, hasOldCookie=${Boolean(device2OldCookieHeader)}, oldCookie401=${oldDev2CookieStillRejected}`);

    record('JS-ERRORS', 0, pageErrors.length === 0 ? 'PASS' : 'FAIL',
      'خلو التبويب الرئيسي في المتصفح من أخطاء JavaScript',
      pageErrors.length === 0 ? '0 pageerrors' : pageErrors.join('; '));

    await ctx.close();
  } finally {
    await browser.close();
    if (serverProc) {
      serverProc.kill('SIGTERM');
    }
    await cleanupTestData();
  }

  const summary = {
    total: results.length,
    pass: results.filter(r => r.status === 'PASS').length,
    fail: results.filter(r => r.status === 'FAIL').length,
    notImplemented: results.filter(r => r.status === 'NOT_IMPLEMENTED').length
  };

  console.log(JSON.stringify({ summary, results }, null, 2));
  const passText = ANSI.boldGreen(`✅ ${summary.pass} PASS`);
  const failText = summary.fail > 0 ? ANSI.boldRed(`❌ ${summary.fail} FAIL`) : ANSI.green(`✅ ${summary.fail} FAIL`);
  console.log(`SUMMARY (${summary.total}): ${passText} | ${failText}`);
  if (summary.fail > 0) process.exit(1);
}

main().catch(err => {
  console.error(ANSI.boldRed('❌ AUDIT_TEST_ERROR:'), err);
  process.exit(1);
});
