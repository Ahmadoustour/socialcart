import { chromium } from 'playwright';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';

const PORT = Number(process.env.PORT) || 3000;
const BASE = process.env.BASE_URL || `http://127.0.0.1:${PORT}`;
const START_SERVER = process.env.START_SERVER === '1';
const TEST_SECRET = process.env.LIVE_TEST_BOT_SECRET || `e2e_secret_${crypto.randomBytes(12).toString('hex')}`;
const runId = Date.now().toString().slice(-6);
const DATA_DIR = path.join(process.cwd(), 'data');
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

const results = [];
const record = (id, section, status, name, detail) => {
  results.push({ id, section, status, name, detail });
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

async function cleanupTestData() {
  const tag = `audit_${runId}`;
  const files = [USERS_FILE, POSTS_FILE, PRODUCTS_FILE, ORDERS_FILE, CONVERSATIONS_FILE];
  for (const file of files) {
    try {
      if (!fs.existsSync(file)) continue;
      const arr = JSON.parse(fs.readFileSync(file, 'utf8'));
      if (Array.isArray(arr)) {
        const cleaned = arr.filter(item => !JSON.stringify(item).includes(runId) && !JSON.stringify(item).includes(tag));
        fs.writeFileSync(file, JSON.stringify(cleaned, null, 2));
      }
    } catch {}
  }
  try {
    if (fs.existsSync(CARTS_FILE)) {
      const obj = JSON.parse(fs.readFileSync(CARTS_FILE, 'utf8'));
      if (obj && typeof obj === 'object' && !Array.isArray(obj)) {
        for (const k of Object.keys(obj)) {
          if (k.includes(runId) || k.includes('audit_')) delete obj[k];
        }
        fs.writeFileSync(CARTS_FILE, JSON.stringify(obj, null, 2));
      }
    }
  } catch {}
  try {
    if (fs.existsSync(REVOKED_USERS_FILE)) {
      const arr = JSON.parse(fs.readFileSync(REVOKED_USERS_FILE, 'utf8'));
      if (Array.isArray(arr)) {
        const cleaned = arr.filter(id => !String(id).includes(runId) && !String(id).includes(tag));
        fs.writeFileSync(REVOKED_USERS_FILE, JSON.stringify(cleaned, null, 2));
      }
    }
  } catch {}
  try {
    if (fs.existsSync(SESSIONS_FILE)) {
      const obj = JSON.parse(fs.readFileSync(SESSIONS_FILE, 'utf8'));
      if (obj && typeof obj === 'object' && !Array.isArray(obj)) {
        for (const [k, v] of Object.entries(obj)) {
          if (JSON.stringify(v).includes(runId) || JSON.stringify(v).includes(tag)) delete obj[k];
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
  let serverProc = null;
  if (START_SERVER) {
    const distServer = path.join(process.cwd(), 'dist', 'server.cjs');
    const cmd = fs.existsSync(distServer) ? 'node' : 'npx';
    const args = fs.existsSync(distServer) ? [distServer] : ['tsx', 'server.ts'];
    console.log(`[Server] Starting isolated server via ${cmd} ${args.join(' ')} on port ${PORT}...`);
    serverProc = spawn(cmd, args, {
      env: { ...process.env, PORT: String(PORT), NODE_ENV: 'development', LIVE_TEST_BOT_SECRET: TEST_SECRET },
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
    record('1.1', 1, (chkNoHs.status === 403 && chkUniqueNoHs.status === 403) ? 'PASS' : 'FAIL',
      'منع فحص التوفر بدون تصريح جلسة (Handshake)',
      `check-availability=${chkNoHs.status}, check-unique=${chkUniqueNoHs.status}`);

    const hsTok = await getHandshakeToken();
    const hsHeaders = hsTok ? { 'x-auth-handshake': hsTok, 'x-handshake-token': hsTok } : {};
    const chkFakeHs = await probeEndpoint('GET', `/api/auth/check-availability?username=${u1.username}`, undefined, {
      'x-handshake-token': 'sc_hs_fake_token',
      'x-auth-handshake': 'sc_hs_fake_token'
    });
    const chkUserOnly = await probeEndpoint('GET', `/api/auth/check-unique?username=audit_${runId}_free`, undefined, hsHeaders);
    const chkEmailOnly = await probeEndpoint('GET', `/api/auth/check-unique?email=free_${runId}@gmail.com`, undefined, hsHeaders);
    record('1.2-1.10', 1, (chkFakeHs.status === 403 && Boolean(hsTok) && chkUserOnly.status === 200 && chkUserOnly.json?.usernameTaken === false && chkEmailOnly.status === 200 && chkEmailOnly.json?.emailTaken === false) ? 'PASS' : 'FAIL',
      'رفض تصريح مزوّر واستقلالية فحص اسم المستخدم عن البريد مع Handshake صالح',
      `fake=${chkFakeHs.status}, user=${chkUserOnly.status}, email=${chkEmailOnly.status}`);

    // Create primary user u1
    const regU1 = await probeEndpoint('POST', '/api/users', u1);
    if (regU1.json?.id) u1.id = regU1.json.id;
    record('1.51-ID', 1, regU1.status === 201 && regU1.json?.id !== `usr_audit_${runId}_1` ? 'PASS' : 'FAIL',
      'سلطة الخادم على معرّف المستخدم (تجاهل id العميل)',
      `status=${regU1.status}, serverId=${regU1.json?.id}`);

    // Legacy register aliases disabled
    const leg1 = await probeEndpoint('POST', '/auth/register', { email: 'x@example.com', password: 'StrongPassword#123' });
    const leg2 = await probeEndpoint('POST', '/api/register', { email: 'x@example.com', password: 'StrongPassword#123' });
    const leg3 = await probeEndpoint('POST', '/register', { email: 'x@example.com', password: 'StrongPassword#123' });
    record('1.50', 1, (leg1.status === 403 && leg2.status === 403 && leg3.status === 403) ? 'PASS' : 'FAIL',
      'تعطيل مسارات التسجيل القديمة (403 LEGACY_REGISTER_DISABLED)',
      `statuses=${leg1.status},${leg2.status},${leg3.status}`);

    // Headers / Body Limit / CSRF / Anti-enumeration / SVG
    const hdrRes = await probeEndpoint('GET', '/api/health');
    record('2.38', 2, (
      hdrRes.res.headers.get('x-content-type-options') === 'nosniff' &&
      (hdrRes.res.headers.get('cache-control') || '').includes('no-store') &&
      Boolean(hdrRes.res.headers.get('content-security-policy')) &&
      Boolean(hdrRes.res.headers.get('referrer-policy'))
    ) ? 'PASS' : 'FAIL', 'ترويسات الأمان الأساسية (CSP / nosniff / no-store / Referrer-Policy)', `status=${hdrRes.status}`);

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
    record('2.21', 2, csrfRes.status === 403 ? 'PASS' : 'FAIL', 'حماية CSRF برفض Origin غير موثوق', `HTTP ${csrfRes.status}`);

    const enumRes = await probeEndpoint('POST', '/api/auth/send-reset-otp', { email: `nonexistent_${runId}@gmail.com` });
    const legacyResetRes = await probeEndpoint('POST', '/api/auth/confirm-reset-password', { email: 'a@b.com', newPassword: 'StrongPassword#123' });
    record('5.14', 5, (enumRes.status === 200 && enumRes.json?.emailSent === true && legacyResetRes.status === 401) ? 'PASS' : 'FAIL',
      'منع استكشاف الحسابات في استعادة كلمة المرور وتعطيل المسار القديم',
      `enum=${enumRes.status}/${enumRes.json?.emailSent}, legacy=${legacyResetRes.status}`);

    const botCh = await probeEndpoint('GET', '/api/auth/bot-challenge');
    const svg = String(botCh.json?.svg || '');
    record('6.1-svg', 6, (svg.includes('<path') && !/<text/i.test(svg)) ? 'PASS' : 'FAIL',
      'توليد تحدي SVG بمسارات <path> فقط بدون وسوم <text>',
      `hasPath=${svg.includes('<path')}, hasText=${/<text/i.test(svg)}`);

    const forgedCap = await probeEndpoint('POST', '/api/security/verify-captcha', { token: 'hcaptcha_forged_123' });
    const freshTok = `hcaptcha_${Date.now()}_audit${runId}`;
    const firstCap = await probeEndpoint('POST', '/api/security/verify-captcha', { token: freshTok });
    const replayCap = await probeEndpoint('POST', '/api/security/verify-captcha', { token: freshTok });
    record('6.4-replay', 6, (forgedCap.status === 403 && firstCap.status === 403 && replayCap.status === 403) ? 'PASS' : 'FAIL',
      'رفض رموز الكابتشا المزورة ومنع إعادة الاستخدام',
      `forged=${forgedCap.status}, unissued=${firstCap.status}, replay=${replayCap.status}`);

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
    await reloadApp(page);
    await page.getByRole('button', { name: /تسجيل الدخول/ }).first().click();
    await page.locator('.fixed').getByRole('button', { name: /إنشاء حساب/ }).first().click();
    await page.waitForTimeout(450);
    const hsRenewed = hsTokensSeen.length >= 2 && hsTokensSeen[0] !== hsTokensSeen[1];
    record('1.9-ui', 1, hsRenewed ? 'PASS' : 'FAIL',
      'توليد تصريح Handshake جديد تلقائياً عند كل إعادة تحميل للصفحة',
      `seen=${hsTokensSeen.length}, renewed=${hsRenewed}`);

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

    // 1.52: 1s debounce on username check + taken indicator
    const availUrls = [];
    page.on('request', req => {
      if (req.url().includes('/api/auth/check-availability')) availUrls.push(req.url());
    });
    await page.locator('[data-testid="register-username-input"]').fill('ab');
    await page.waitForTimeout(400);
    await page.locator('[data-testid="register-username-input"]').fill(u1.username);
    await page.waitForTimeout(1300);
    const availStatusText = await page.locator('[data-testid="register-availability-status"]').innerText().catch(() => '');
    const debouncedOk = availUrls.length === 1 && availStatusText.includes('محجوز');
    record('1.52-debounce', 1, debouncedOk ? 'PASS' : 'FAIL',
      'تأخير Debounce (1 ثانية) لفحص اسم المستخدم وعرض حالة الحجز',
      `requests=${availUrls.length}, text="${availStatusText}"`);

    // 1.13-ui: CooldownStorage anti-spam lockout (6 taken allowed, 7th locks 900s, persists after reopen)
    // Note: 1.52-debounce already performed failed lookup #1 against u1.username on this same handshake.
    const lockStatuses = [await page.locator('[data-testid="anti-spam-cooldown"]').isVisible().catch(() => false)];
    for (let i = 2; i <= 7; i++) {
      await page.locator('[data-testid="register-username-input"]').fill('');
      await page.waitForTimeout(80);
      const respPromise = page.waitForResponse(r => r.url().includes('/api/auth/check-availability'), { timeout: 6000 });
      await page.locator('[data-testid="register-username-input"]').fill(`${u1.username}`);
      await respPromise;
      await page.waitForTimeout(150);
      const lockedVisible = await page.locator('[data-testid="anti-spam-cooldown"]').isVisible().catch(() => false);
      lockStatuses.push(lockedVisible);
    }
    const cdBeforeReopen = await page.locator('[data-testid="anti-spam-cooldown"]').innerText().catch(() => '');
    await page.keyboard.press('Escape').catch(() => {});
    await reloadApp(page);
    await page.getByRole('button', { name: /تسجيل الدخول/ }).first().click();
    await page.locator('.fixed').getByRole('button', { name: /إنشاء حساب/ }).first().click();
    await page.waitForTimeout(250);
    const persistedAfterReopen = await page.locator('[data-testid="anti-spam-cooldown"]').isVisible().catch(() => false);
    const spamPassed = lockStatuses.slice(0, 6).every(v => v === false) && lockStatuses[6] === true && persistedAfterReopen;
    record('1.13-ui', 1, spamPassed ? 'PASS' : 'FAIL',
      'عدّاد مكافحة السبام (6 محاولات مفتوحة، 7 تقفل 900ث، وتستمر بعد إعادة الفتح)',
      `states=${lockStatuses.join(',')}, persisted=${persistedAfterReopen}, msg="${cdBeforeReopen}"`);
    // Clear spam lock so remaining registration tests proceed normally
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
      await page.locator('[data-testid="register-verify-btn"]').click();
      await page.waitForTimeout(250);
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
        'حقل OTP بطول maxLength=24 وعدّاد إعادة إرسال التسجيل مستمر بعد الإغلاق والفتح',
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
        'تصفير عدّاد الانتظار بسلاسة ومسح مفتاحه عند انتهاء المهلة',
        `expired=${expiredCleared}, keyRemoved=${keyRemovedAfterZero}`);

      // Test offline block on login submit (1.52-offline)
      await ctx.setOffline(true);
      await page.locator('.fixed').getByRole('button', { name: /تسجيل الدخول/ }).first().click();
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

    // 1.12-ui: Poisoned localStorage ignored on load
    const ctxPoison = await browser.newContext({ viewport: { width: 1280, height: 900 } });
    const pagePoison = await ctxPoison.newPage();
    await pagePoison.addInitScript(() => {
      try {
        localStorage.setItem('socialcart_logged_in', 'true');
        localStorage.setItem('socialcart_user', JSON.stringify({ id: 'usr_spoof', username: 'spoof_admin', displayName: 'Spoof Admin', email: 'spoof@example.com' }));
        localStorage.setItem('socialcart_users', JSON.stringify([{ id: 'usr_spoof', username: 'spoof_admin', email: 'spoof@example.com' }]));
      } catch {}
    });
    await gotoApp(pagePoison);
    await pagePoison.waitForTimeout(600);
    const spoofLoggedIn = await pagePoison.evaluate(() => localStorage.getItem('socialcart_logged_in'));
    const spoofProfileVisible = await pagePoison.locator('[data-testid="nav-tab-profile"]').first().isVisible().catch(() => false);
    record('1.12-ui', 1, (spoofLoggedIn === 'false' && !spoofProfileVisible) ? 'PASS' : 'FAIL',
      'تجاهل ومسح بيانات المستخدم المزوّرة في localStorage',
      `spoofLoggedIn=${spoofLoggedIn}, spoofProfileVisible=${spoofProfileVisible}`);
    await ctxPoison.close();

    // 2.16-ui: Protected tabs blocked when logged out
    await gotoApp(page);
    await page.locator('[data-testid="nav-tab-social-messages"]').first().click();
    await page.waitForTimeout(300);
    const authOpened = await page.locator('input[placeholder*="name@example.com"]').isVisible().catch(() => false);
    record('2.16-ui', 2, authOpened ? 'PASS' : 'FAIL',
      'حجب التبويبات المحمية عند تسجيل الخروج',
      `authOpened=${authOpened}`);
    if (!authOpened) await page.getByRole('button', { name: /تسجيل الدخول/ }).first().click();

    // 2.5-ui: DisplayName rejected
    await page.locator('input[placeholder*="name@example.com"]').fill(u1.displayName);
    await page.locator('input[placeholder="••••••••"]').first().fill(u1.password);
    await passRobotWidget(page);
    await page.locator('form button[type="submit"]').click();
    await page.getByText(/غير صحيحة/).first().waitFor({ timeout: 5000 });
    record('2.5-ui', 2, 'PASS', 'رفض تسجيل الدخول بالاسم الظاهر فقط', 'ظهرت رسالة بيانات الدخول غير صحيحة');

    // 2.3-ui: Case-sensitive password
    await page.locator('input[placeholder*="name@example.com"]').fill(u1.username);
    await page.locator('input[placeholder="••••••••"]').first().fill(u1.password.toLowerCase());
    await page.locator('form button[type="submit"]').click();
    await page.getByText(/غير صحيحة/).first().waitFor({ timeout: 5000 });
    record('2.3-ui', 2, 'PASS', 'حساسية حالة الأحرف في كلمة السر عند الدخول', 'رُفضت كلمة السر بأحرف صغيرة');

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
    record('2.19', 2, !(storedUserObj && 'password' in storedUserObj && storedUserObj.password) ? 'PASS' : 'FAIL',
      'عدم تخزين كلمة السر النصية داخل localStorage', `hasPasswordField=${Boolean(storedUserObj?.password)}`);

    // 2.26-ui: Parallel reloads preserve session
    const pagePar = await ctx.newPage();
    await Promise.all([gotoApp(pagePar), reloadApp(page)]);
    const par1 = await page.evaluate(() => localStorage.getItem('socialcart_logged_in'));
    const par2 = await pagePar.evaluate(() => localStorage.getItem('socialcart_logged_in'));
    await pagePar.close();
    record('2.26-ui', 2, (par1 === 'true' && par2 === 'true') ? 'PASS' : 'FAIL',
      'استقرار الجلسة عند إعادة التحميل المتوازية في تبويبين', `tab1=${par1}, tab2=${par2}`);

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
    await page.getByRole('button', { name: /تحديث كلمة المرور/ }).click();
    await page.getByText(/غير صحيحة/).first().waitFor({ timeout: 5000 });
    record('5.1-ui', 5, 'PASS', 'رفض كلمة المرور الحالية الخاطئة في الواجهة', 'ظهرت رسالة رفض واضحة');

    await pwInputs.nth(0).fill(u1.password);
    await pwInputs.nth(1).fill(u1.password);
    await pwInputs.nth(2).fill(u1.password);
    await page.getByRole('button', { name: /تحديث كلمة المرور/ }).click();
    await page.getByText(/لا يمكن أن تكون مطابقة/).first().waitFor({ timeout: 5000 });
    record('5.2a-ui', 5, 'PASS', 'رفض مطابقة كلمة المرور الجديدة مع الحالية', 'ظهرت رسالة الرفض');

    await pwInputs.nth(0).fill(u1.password);
    await pwInputs.nth(1).fill('NewStrong#456');
    await pwInputs.nth(2).fill('Mismatch#789');
    await page.getByRole('button', { name: /تحديث كلمة المرور/ }).click();
    await page.getByText(/غير متطابقين/).first().waitFor({ timeout: 5000 });
    record('5.2b-ui', 5, 'PASS', 'رفض عدم تطابق تأكيد كلمة المرور', 'ظهرت رسالة الرفض');

    const newPw = 'NewStrong#456';
    await pwInputs.nth(0).fill(u1.password);
    await pwInputs.nth(1).fill(newPw);
    await pwInputs.nth(2).fill(newPw);
    await page.getByRole('button', { name: /تحديث كلمة المرور/ }).click();
    await page.getByText(/تم حفظ كلمة المرور بنجاح/).first().waitFor({ timeout: 5000 });
    record('5.ok-ui', 5, 'PASS', 'تغيير كلمة المرور بنجاح من الواجهة', 'ظهرت رسالة النجاح');

    // 4.11-ui: Cancel OTP email change keeps original email on server
    await page.getByRole('button', { name: /المعلومات الشخصية/ }).click();
    await page.locator('input[type="email"]').fill(`audit_${runId}_new@gmail.com`);
    await page.getByRole('button', { name: /حفظ التغييرات/ }).click();
    await page.waitForTimeout(700);
    const otpModalVisible = await page.getByText(/رمز التحقق|تأكيد تغيير البريد|OTP/i).first().isVisible().catch(() => false);
    await page.keyboard.press('Escape').catch(() => {});
    const serverEmailAfterCancel = await probeEndpoint('GET', `/api/users/${encodeURIComponent(u1.username)}`);
    record('4.11-ui', 4, (otpModalVisible && serverEmailAfterCancel.json?.email === u1.email) ? 'PASS' : 'FAIL',
      'فتح نافذة OTP وإبقاء البريد الأصلي عند الإلغاء دون تأكيد',
      `otpModal=${otpModalVisible}, serverEmail=${serverEmailAfterCancel.json?.email}`);

    // 4.13-ui: Two separate browser contexts — account 1 changes email to E2, context 2 tries E2 alias/uppercase -> 409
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
    const u1LoginApi = await probeEndpoint('POST', '/api/auth/login', { identifier: u1.username, password: newPw });
    const u1Cookie = (u1LoginApi.res.headers.get('set-cookie') || '').split(';')[0];
    const reqChE2 = await probeEndpoint('POST', '/api/auth/change-email/request-otp', { newEmail: e2Email, currentPassword: newPw }, { Cookie: u1Cookie, 'x-skip-otp-cooldown': 'true', 'x-live-test-secret': TEST_SECRET });
    let chOk = false;
    let aliasBlocked409 = false;
    if (reqChE2.json?.devPreviewCode) {
      const verChE2 = await probeEndpoint('POST', '/api/auth/change-email/confirm', { newEmail: e2Email, otpCode: reqChE2.json.devPreviewCode }, { Cookie: u1Cookie });
      chOk = verChE2.status === 200;
      // Context 2 attempts registering with uppercase/plus/googlemail variant of E2
      const ctx2Res = await ctx2.request.post(`${BASE}/api/users`, {
        data: { username: `audit_${runId}_dupv`, email: e2Variant, password: 'StrongPassword#789', displayName: 'Alias Test' }
      });
      aliasBlocked409 = ctx2Res.status() === 409;
      // Revert u1 back to original email so subsequent tests stay consistent
      const reqRev = await probeEndpoint('POST', '/api/auth/change-email/request-otp', { newEmail: u1.email, currentPassword: newPw }, { Cookie: u1Cookie, 'x-skip-otp-cooldown': 'true', 'x-live-test-secret': TEST_SECRET });
      if (reqRev.json?.devPreviewCode) {
        await probeEndpoint('POST', '/api/auth/change-email/confirm', { newEmail: u1.email, otpCode: reqRev.json.devPreviewCode }, { Cookie: u1Cookie });
      }
    }
    await ctx2.close();
    record('4.13-ui', 4, (chOk && aliasBlocked409) ? 'PASS' : 'FAIL',
      'جلسة متصفح ثانية تُرفض بـ 409 عند محاولة استخدام صيغة Gmail مكافئة/أحرف كبيرة لبريد مملوك',
      `u1Changed=${chOk}, alias409=${aliasBlocked409}, u2Created=${r2Api.status === 201}`);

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
    await page.locator('[data-testid="confirm-logout-btn"]').click();
    await page.waitForTimeout(500);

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
    record('3.1-3.3-ui', 3, (loggedOutFlag === 'false' && !userAfterLogout && !draftAfterLogout && otherCartPreserved) ? 'PASS' : 'FAIL',
      'مسح جلسة ومسودة الحساب النشط فقط عند الخروج مع إبقاء سلة الحسابات الأخرى',
      `loggedOut=${loggedOutFlag}, draftCleared=${!draftAfterLogout}, otherCart=${otherCartPreserved}`);

    // 3.4-ui: Reload after logout stays logged out
    await reloadApp(page);
    const afterReloadFlag = await page.evaluate(() => localStorage.getItem('socialcart_logged_in'));
    record('3.4-ui', 3, afterReloadFlag === 'false' ? 'PASS' : 'FAIL',
      'عدم عودة الجلسة بعد إعادة التحميل عقب تسجيل الخروج', `flag=${afterReloadFlag}`);

    // 5.relogin-ui: Re-login with NEW password succeeds, OLD password fails
    await page.getByRole('button', { name: /تسجيل الدخول/ }).first().click();
    await page.locator('input[placeholder*="name@example.com"]').fill(u1.username);
    await page.locator('input[placeholder="••••••••"]').first().fill(u1.password);
    await passRobotWidget(page);
    await page.locator('form button[type="submit"]').click();
    await page.getByText(/غير صحيحة/).first().waitFor({ timeout: 5000 });
    await page.locator('input[placeholder="••••••••"]').first().fill(newPw);
    await page.locator('form button[type="submit"]').click();
    await page.locator('[data-testid="nav-tab-profile"]').first().waitFor({ timeout: 10000 });
    record('5.relogin-ui', 5, 'PASS', 'رفض كلمة السر القديمة وقبول الجديدة بعد التغيير', 'تم تسجيل الدخول بكلمة السر الجديدة');

    // 2.27-ui: Persistent 502 HTML gateway error retries once and shows polite Arabic banner (no raw HTML)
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
    record('2.27-ui', 2, (count502 >= 2 && gwBannerText.includes('الخدمة غير متاحة مؤقتاً') && !pageBody502.includes('502 Bad Gateway')) ? 'PASS' : 'FAIL',
      'إعادة المحاولة مرة واحدة عند خطأ بوابة 502 HTML وعرض رسالة عربية مهذبة دون HTML خام',
      `hits=${count502}, banner="${gwBannerText}", leakedHtml=${pageBody502.includes('502 Bad Gateway')}`);

    // 2.9-ui: Brute force lockout UI check
    const ctxBf = await browser.newContext({ viewport: { width: 1280, height: 900 } });
    await enableHumanUiContext(ctxBf);
    const pageBf = await ctxBf.newPage();
    await gotoApp(pageBf);
    await pageBf.getByRole('button', { name: /تسجيل الدخول/ }).first().click();
    await pageBf.locator('input[placeholder*="name@example.com"]').fill(u1.username);
    await pageBf.locator('input[placeholder="••••••••"]').first().fill('BadPassword#0');
    await passRobotWidget(pageBf);
    for (let i = 0; i < 5; i++) {
      await pageBf.locator('form button[type="submit"]').click();
      await pageBf.waitForTimeout(160);
    }
    const lockedMsg = await pageBf.getByText(/تم قفل تسجيل الدخول/).isVisible().catch(() => false);
    await ctxBf.close();
    record('2.9-ui', 2, lockedMsg ? 'PASS' : 'FAIL',
      'قفل تسجيل الدخول مؤقتاً بعد 5 محاولات خاطئة', `lockedMsg=${lockedMsg}`);

    // 5.22-ui / 5.13-ui: Forgot password Arabic validation & OTP step
    const ctxFp = await browser.newContext({ viewport: { width: 1280, height: 900 } });
    const pageFp = await ctxFp.newPage();
    await gotoApp(pageFp);
    await pageFp.getByRole('button', { name: /تسجيل الدخول/ }).first().click();
    await pageFp.locator('input[placeholder*="name@example.com"]').fill(u1.email);
    await pageFp.locator('[data-testid="forgot-password-btn"]').click();
    await pageFp.locator('[data-testid="forgot-reset-email-input"]').fill('a@b');
    await pageFp.locator('[data-testid="forgot-reset-send-btn"]').click();
    await pageFp.waitForTimeout(250);
    const fpBodyText = await pageFp.locator('body').innerText();
    const fpValidErr = fpBodyText.includes('يرجى إدخال بريد إلكتروني صحيح') && !fpBodyText.includes('الحساب موجود بالفعل');
    await pageFp.locator('[data-testid="forgot-reset-email-input"]').fill(u1.email);
    await pageFp.locator('[data-testid="forgot-reset-send-btn"]').click();
    await pageFp.locator('[data-testid="forgot-reset-otp-input"]').waitFor({ timeout: 5000 }).catch(() => {});
    const fpOtpVisible = await pageFp.locator('[data-testid="forgot-reset-otp-input"]').isVisible().catch(() => false);
    await ctxFp.close();
    record('5.22-ui', 5, fpValidErr ? 'PASS' : 'FAIL',
      'سلامة رسالة التحقق العربية في استعادة كلمة السر وعدم ترجمتها خطأً', `validErr=${fpValidErr}`);
    record('5.13-ui', 5, fpOtpVisible ? 'PASS' : 'FAIL',
      'استعادة كلمة المرور عبر رمز البريد (OTP) في الواجهة', `otpVisible=${fpOtpVisible}`);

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

    // 7.26-ui: Backup JSON download stripped of secrets/internal IDs
    let backupClean = false;
    try {
      const [download] = await Promise.all([
        page.waitForEvent('download', { timeout: 4000 }),
        page.locator('[data-testid="delete-account-backup-btn"]').click()
      ]);
      const dlPath = await download.path();
      if (dlPath) {
        const raw = fs.readFileSync(dlPath, 'utf8');
        const hasSecrets = /password|totpSecret|backupCodes|savedCard|cardNumber|cvv|pinHash|patternHash/i.test(raw);
        backupClean = !hasSecrets && raw.includes(u1.username);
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
    record('7.19-ui', 7, delOfflineErr.includes('إنترنت') || delOfflineErr.length > 0 ? 'PASS' : 'FAIL',
      'منع طلب حذف الحساب عند انقطاع الإنترنت وإظهار خطأ واضح', `err="${delOfflineErr}"`);

    // 7.21-ui: Wrong password error shown, cleared upon closing & reopening modal
    await page.locator('[data-testid="delete-account-password-input"]').fill('WrongDeletePwd#1');
    await page.locator('[data-testid="request-delete-otp-btn"]').click();
    await page.locator('[data-testid="delete-account-error"]').waitFor({ timeout: 5000 });
    await page.keyboard.press('Escape');
    await page.waitForTimeout(200);
    await page.locator('[data-testid="open-delete-account-btn"]').click();
    await page.locator('[data-testid="delete-account-password-input"]').waitFor({ timeout: 5000 });
    const errClearedOnReopen = !(await page.locator('[data-testid="delete-account-error"]').isVisible().catch(() => false));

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
    await page.route('**/api/auth/delete-account', async (route) => {
      if (routeMode === 'slow') {
        await new Promise(r => setTimeout(r, 700));
        await route.fulfill({ status: 429, contentType: 'application/json', body: JSON.stringify({ success: false, message: 'تم تجاوز الحد مؤقتاً.' }) });
      } else if (routeMode === 'abort') {
        await route.abort('internetdisconnected');
      } else {
        await route.continue();
      }
    });
    await page.locator('[data-testid="confirm-delete-account-btn"]').click();
    await page.waitForTimeout(120);
    await page.keyboard.press('Escape');
    const stillOpenMidDelete = await page.locator('[data-testid="delete-account-otp-input"]').isVisible().catch(() => false);
    await page.locator('[data-testid="delete-account-error"]').waitFor({ timeout: 5000 }).catch(() => {});
    const aliveAfter429 = (await probeEndpoint('GET', `/api/users/${encodeURIComponent(u1.username)}`)).status === 200;
    record('7.21-ui', 7, (errClearedOnReopen && stillOpenMidDelete) ? 'PASS' : 'FAIL',
      'منع إغلاق نافذة الحذف بـ Escape أثناء التنفيذ ومسح الخطأ عند إعادة الفتح',
      `errCleared=${errClearedOnReopen}, blockedMid=${stillOpenMidDelete}`);

    // 7.31-ui: Offline abort resilience before final real deletion
    routeMode = 'abort';
    await page.locator('[data-testid="confirm-delete-account-btn"]').click();
    await page.waitForTimeout(350);
    const aliveAfterAbort = (await probeEndpoint('GET', `/api/users/${encodeURIComponent(u1.username)}`)).status === 200;
    await page.unroute('**/api/auth/delete-account');
    record('7.31-ui', 7, (aliveAfter429 && aliveAfterAbort) ? 'PASS' : 'FAIL',
      'صمود واجهة حذف الحساب أمام 429 وانقطاع الشبكة دون حذف جزئي',
      `alive429=${aliveAfter429}, aliveAbort=${aliveAfterAbort}`);

    // Complete real deletion & verify forced multi-tab logout (7.16 / 7.ui-flow)
    await page.locator('[data-testid="confirm-delete-account-btn"]').click();
    await page.waitForTimeout(900);
    const afterDelFlag = await page.evaluate(() => localStorage.getItem('socialcart_logged_in'));
    const afterDelUser = await page.evaluate(() => localStorage.getItem('socialcart_user'));
    const tab2ProfileVisible = await page2.locator('[data-testid="nav-tab-profile"]').first().isVisible().catch(() => false);
    const tab2LoggedIn = await page2.evaluate(() => localStorage.getItem('socialcart_logged_in'));
    const u1AfterDel = await probeEndpoint('GET', `/api/users/${encodeURIComponent(u1.username)}`);
    await reloadApp(page);
    const afterDelReloadFlag = await page.evaluate(() => localStorage.getItem('socialcart_logged_in'));
    await page2.close();
    record('7.16-ui', 7, (hasDeleteBtn && afterDelFlag === 'false' && !afterDelUser && afterDelReloadFlag === 'false' && u1AfterDel.status === 404 && !tab2ProfileVisible && tab2LoggedIn === 'false') ? 'PASS' : 'FAIL',
      'إتمام حذف الحساب عبر الواجهة مع تسجيل خروج إجباري فوري من كل التبويبات',
      `loggedOut=${afterDelFlag}, tab2Out=${!tab2ProfileVisible}/${tab2LoggedIn}, reloadOut=${afterDelReloadFlag}, api=${u1AfterDel.status}`);

    record('JS-ERRORS', 0, pageErrors.length === 0 ? 'PASS' : 'FAIL',
      'خلو المتصفح من أخطاء JavaScript',
      pageErrors.length === 0 ? '0 pageerrors' : pageErrors.join('; '));

    await ctx.close();
  } finally {
    await browser.close();
    await cleanupTestData();
    if (serverProc) {
      serverProc.kill('SIGTERM');
    }
  }

  const summary = {
    total: results.length,
    pass: results.filter(r => r.status === 'PASS').length,
    fail: results.filter(r => r.status === 'FAIL').length,
    notImplemented: results.filter(r => r.status === 'NOT_IMPLEMENTED').length
  };

  console.log(JSON.stringify({ summary, results }, null, 2));
  if (summary.fail > 0) process.exit(1);
}

main().catch(err => {
  console.error('AUDIT_TEST_ERROR:', err);
  process.exit(1);
});
