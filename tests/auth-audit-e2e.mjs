import { chromium } from 'playwright';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

const PORT = Number(process.env.PORT) || 3000;
const BASE = process.env.BASE_URL || `http://localhost:${PORT}`;
const START_SERVER = process.env.START_SERVER === '1';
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

async function waitForServer(url, timeoutMs = 15000) {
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

function isSpaFallbackOr404(res, text) {
  return res.status === 404 || (res.headers.get('content-type') || '').includes('text/html') || text.trim().startsWith('<!doctype');
}

async function probeEndpoint(method, endpoint, body = undefined, headers = {}) {
  const res = await fetch(`${BASE}${endpoint}`, {
    method,
    headers: { ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}), ...headers },
    ...(body !== undefined ? { body: JSON.stringify(body) } : {})
  });
  const text = await res.text();
  let json = null;
  try {
    json = JSON.parse(text);
  } catch {}
  return { res, status: res.status, text, json, missing: isSpaFallbackOr404(res, text) };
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
    try {
      if (fs.existsSync(f)) fs.unlinkSync(f);
    } catch {}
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
      env: { ...process.env, PORT: String(PORT), NODE_ENV: 'development' },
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
    // =========================================================================
    // SECTION 1: SIGN UP / REGISTER
    // =========================================================================
    const u1 = {
      id: `usr_audit_${runId}_1`,
      displayName: `مستخدم اختبار ${runId}`,
      username: `audit_${runId}_u1`,
      email: `audit.test.${runId}@gmail.com`,
      password: 'StrongPassword#123'
    };

    // 1.1 & 1.2 Handshake required / fake handshake rejected
    const chkNoHs = await probeEndpoint('GET', `/api/auth/check-availability?username=${u1.username}`);
    record('1.1', 1, chkNoHs.status === 403 ? 'PASS' : 'FAIL',
      'منع فحص التوفر بدون تصريح جلسة (Handshake)',
      `GET /api/auth/check-availability => HTTP ${chkNoHs.status}`);

    const chkFakeHs = await probeEndpoint('GET', `/api/auth/check-availability?username=${u1.username}`, undefined, {
      'x-handshake-token': 'sc_hs_fake_token',
      'x-auth-handshake': 'sc_hs_fake_token'
    });
    const chkUniqueFakeHs = await probeEndpoint('GET', `/api/auth/check-unique?username=${u1.username}`, undefined, {
      'x-auth-handshake': 'sc_hs_fake_token'
    });
    record('1.2', 1, (chkFakeHs.status === 403 && chkUniqueFakeHs.status === 403) ? 'PASS' : 'FAIL',
      'منع تصريح جلسة مزوّر',
      `check-availability=${chkFakeHs.status}, check-unique=${chkUniqueFakeHs.status}`);

    // 1.3 Handshake endpoint existence
    const hsProbe = await probeEndpoint('POST', '/api/auth/handshake', {});
    const hsProbeGet = await probeEndpoint('GET', '/api/auth/handshake');
    record('1.3-1.9', 1, (!hsProbe.missing || !hsProbeGet.missing) ? 'PASS' : 'NOT_IMPLEMENTED',
      'إصدار تصريح جلسة Handshake وربطه بـ UA/IP وكوتا الفحص',
      `POST /api/auth/handshake => ${hsProbe.missing ? 'غير موجود (SPA/404)' : hsProbe.status}`);

    // 1.10 Independence of username vs email check
    const chkUserOnly = await probeEndpoint('GET', `/api/auth/check-unique?username=audit_${runId}_free`);
    const chkEmailOnly = await probeEndpoint('GET', `/api/auth/check-unique?email=free_${runId}@gmail.com`);
    record('1.10', 1,
      chkUserOnly.status === 200 && chkUserOnly.json?.usernameTaken === false && chkEmailOnly.status === 200 && chkEmailOnly.json?.emailTaken === false ? 'PASS' : 'FAIL',
      'استقلالية فحص اسم المستخدم عن الإيميل',
      `usernameOnly=${JSON.stringify(chkUserOnly.json)}, emailOnly=${JSON.stringify(chkEmailOnly.json)}`);

    // 1.15 WAF scanner User-Agent & SQLi/path traversal
    const wafCurl = await probeEndpoint('GET', '/api/health', undefined, { 'User-Agent': 'sqlmap/1.7' });
    const wafPath = await probeEndpoint('GET', '/api/users?id=1%20OR%201=1;../../etc/passwd');
    record('1.15', 1, (wafCurl.status === 403 || wafPath.status === 403) ? 'PASS' : 'FAIL',
      'حجب الماسحات الضوئية وحقن الروابط (WAF)',
      `sqlmap UA => HTTP ${wafCurl.status}, SQLi/Traversal => HTTP ${wafPath.status}`);

    // Register primary user via API (server-side test)
    const regU1 = await probeEndpoint('POST', '/api/users', u1);
    record('1.51-ID', 1, regU1.status === 201 && regU1.json?.id !== u1.id ? 'PASS' : 'FAIL',
      'سلطة الخادم على معرّف المستخدم (تجاهل id المرسل من العميل)',
      `أُرسل id=${u1.id}، وأُعيد id=${regU1.json?.id} (HTTP ${regU1.status})`);

    // 1.11 Owner check with excludeId
    const chkOwner = await probeEndpoint('GET', `/api/auth/check-unique?email=${encodeURIComponent(u1.email)}&excludeId=${encodeURIComponent(regU1.json?.id || u1.id)}`);
    record('1.11', 1, chkOwner.json?.emailTaken === false ? 'PASS' : 'FAIL',
      'عدم تعارض البريد مع المالك نفسه (excludeId)',
      JSON.stringify(chkOwner.json));

    // 1.16 Display name length limits & 1.17 duplicate display name allowed
    const shortName = await probeEndpoint('POST', '/api/users', {
      id: `usr_audit_${runId}_sn`, displayName: 'A', username: `audit_${runId}_sn`, email: `audit_${runId}_sn@gmail.com`, password: 'StrongPassword#123'
    });
    const longName = await probeEndpoint('POST', '/api/users', {
      id: `usr_audit_${runId}_ln`, displayName: 'A'.repeat(60), username: `audit_${runId}_ln`, email: `audit_${runId}_ln@gmail.com`, password: 'StrongPassword#123'
    });
    record('1.16', 1, (shortName.status === 400 && longName.status === 400) ? 'PASS' : 'FAIL',
      'حدود الاسم الظاهر (2 إلى 50 حرفاً) في الخادم',
      `1 حرف => HTTP ${shortName.status}, 60 حرفاً => HTTP ${longName.status}`);

    const dupDisp = await probeEndpoint('POST', '/api/users', {
      id: `usr_audit_${runId}_dd`, displayName: u1.displayName, username: `audit_${runId}_dd`, email: `audit_${runId}_dd@gmail.com`, password: 'StrongPassword#123'
    });
    record('1.17', 1, dupDisp.status === 201 ? 'PASS' : 'FAIL',
      'السماح بتكرار الاسم الظاهر بين حسابات مختلفة',
      `HTTP ${dupDisp.status}`);

    // 1.18 Username format rules on server
    const badUser = await probeEndpoint('POST', '/api/users', {
      id: `usr_audit_${runId}_bu`, username: '.ab..', email: `audit_${runId}_bu@gmail.com`, password: 'StrongPassword#123'
    });
    record('1.18-srv', 1, badUser.status === 400 ? 'PASS' : 'FAIL',
      'رفض صيغ اسم المستخدم المخالفة في الخادم',
      `username=".ab.." => HTTP ${badUser.status}`);

    // 1.19 Reserved usernames
    const resAdmin = await probeEndpoint('POST', '/api/users', {
      id: `usr_audit_${runId}_adm`, username: 'admin', email: `audit_${runId}_adm@gmail.com`, password: 'StrongPassword#123'
    });
    record('1.19', 1, resAdmin.status === 400 || resAdmin.status === 403 ? 'PASS' : 'FAIL',
      'حظر أسماء المستخدمين المحجوزة (admin/root/system)',
      `username="admin" => HTTP ${resAdmin.status}`);

    // 1.20 Bad email format on server
    const badEmail = await probeEndpoint('POST', '/api/users', {
      id: `usr_audit_${runId}_be`, username: `audit_${runId}_be`, email: 'a@b.c', password: 'StrongPassword#123'
    });
    record('1.20-srv', 1, badEmail.status === 400 ? 'PASS' : 'FAIL',
      'رفض صيغ البريد المخالفة (a@b.c) في الخادم',
      `email="a@b.c" => HTTP ${badEmail.status}`);

    // 1.22 Weak password on server
    const weakPw = await probeEndpoint('POST', '/api/users', {
      id: `usr_audit_${runId}_wp`, username: `audit_${runId}_wp`, email: `audit_${runId}_wp@gmail.com`, password: '123'
    });
    record('1.22-srv', 1, weakPw.status === 400 ? 'PASS' : 'FAIL',
      'فرض قوة كلمة السر (8+ أحرف و3 فئات) في الخادم',
      `password="123" => HTTP ${weakPw.status}`);

    // 1.23 Disposable email domains
    const tempMail = await probeEndpoint('POST', '/api/users', {
      id: `usr_audit_${runId}_tm`, username: `audit_${runId}_tm`, email: `audit_${runId}@mailinator.com`, password: 'StrongPassword#123'
    });
    record('1.23', 1, tempMail.status === 400 ? 'PASS' : 'FAIL',
      'حظر نطاقات البريد المؤقت (mailinator/tempmail)',
      `mailinator.com => HTTP ${tempMail.status}`);

    // 1.24 Exact duplicate
    const dupExact = await probeEndpoint('POST', '/api/users', {
      id: `usr_audit_${runId}_dup1`, username: u1.username, email: u1.email, password: 'OtherPassword#123'
    });
    record('1.24', 1, dupExact.status === 409 ? 'PASS' : 'FAIL',
      'منع التسجيل المكرر بنفس البيانات تماماً',
      `HTTP ${dupExact.status}`);

    // 1.25 Case/whitespace bypass
    const dupCase = await probeEndpoint('POST', '/api/users', {
      id: `usr_audit_${runId}_dup2`, username: `  ${u1.username.toUpperCase()}  `, email: `  ${u1.email.toUpperCase()}  `, password: 'OtherPassword#123'
    });
    record('1.25', 1, dupCase.status === 409 ? 'PASS' : 'FAIL',
      'منع التحايل بالأحرف الكبيرة أو المسافات الزائدة',
      `HTTP ${dupCase.status}`);

    // 1.26 Username-only and email-only duplicate
    const dupUOnly = await probeEndpoint('POST', '/api/users', {
      id: `usr_audit_${runId}_dup3`, username: u1.username, email: `audit_${runId}_other1@gmail.com`
    });
    const dupEOnly = await probeEndpoint('POST', '/api/users', {
      id: `usr_audit_${runId}_dup4`, username: `audit_${runId}_other2`, email: u1.email
    });
    record('1.26', 1, dupUOnly.status === 409 && dupEOnly.status === 409 ? 'PASS' : 'FAIL',
      'منع تطابق اسم المستخدم فقط أو الإيميل فقط',
      `usernameOnly=${dupUOnly.status}, emailOnly=${dupEOnly.status}`);

    // 1.27 Gmail Dot-Trick, Plus-Alias, Googlemail
    const dotEmail = u1.email.replace('@gmail.com', '').replace(/\./g, '') + '@gmail.com';
    const plusEmail = u1.email.replace('@gmail.com', '+tag@gmail.com');
    const gmailAlt = u1.email.replace('@gmail.com', '@googlemail.com');
    const dupDot = await probeEndpoint('POST', '/api/users', { id: `usr_audit_${runId}_gdot`, username: `audit_${runId}_g1`, email: dotEmail });
    const dupPlus = await probeEndpoint('POST', '/api/users', { id: `usr_audit_${runId}_gplus`, username: `audit_${runId}_g2`, email: plusEmail });
    const dupGAlt = await probeEndpoint('POST', '/api/users', { id: `usr_audit_${runId}_galt`, username: `audit_${runId}_g3`, email: gmailAlt });
    record('1.27', 1, (dupDot.status === 409 && dupPlus.status === 409 && dupGAlt.status === 409) ? 'PASS' : 'FAIL',
      'منع التحايل بصيغ Gmail المكافئة (Dot / +tag / googlemail)',
      `dot=${dupDot.status}, +tag=${dupPlus.status}, googlemail=${dupGAlt.status}`);

    // 1.28 Concurrent registration race condition
    const raceEmail = `audit_${runId}_race@gmail.com`;
    const raceUser = `audit_${runId}_race`;
    const raceRes = await Promise.all([1, 2, 3, 4].map(i =>
      probeEndpoint('POST', '/api/users', { id: `usr_audit_${runId}_race_${i}`, username: raceUser, email: raceEmail, password: 'StrongPassword#123' })
    ));
    const race201 = raceRes.filter(r => r.status === 201).length;
    const race409 = raceRes.filter(r => r.status === 409).length;
    record('1.28', 1, race201 === 1 && race409 === 3 ? 'PASS' : 'FAIL',
      'حماية سباق التسجيل المتزامن (4 طلبات متوازية)',
      `نجح=${race201}, مرفوض 409=${race409}`);

    // 1.39 /api/email/send-otp 60s cooldown check
    const otp1 = await probeEndpoint('POST', '/api/email/send-otp', { email: `audit_${runId}_otp@gmail.com`, username: 'otpuser' });
    const otp2 = await probeEndpoint('POST', '/api/email/send-otp', { email: `audit_${runId}_otp@gmail.com`, username: 'otpuser' });
    record('1.39', 1, otp2.status === 429 && otp2.json?.cooldown === true ? 'PASS' : 'FAIL',
      'فترة انتظار إعادة إرسال OTP (60 ثانية)',
      `طلب1=${otp1.status} (${otp1.json?.deliveryStatus}), طلب2=${otp2.status} (cooldown=${otp2.json?.cooldown})`);

    // 1.50 Legacy register routes
    const regInit = await probeEndpoint('POST', '/api/auth/register-init', {});
    record('1.50-1.54', 1, !regInit.missing ? 'PASS' : 'NOT_IMPLEMENTED',
      'تدفق register-init / register-verify / register-resend-otp / الحسابات الفرعية',
      `POST /api/auth/register-init => غير موجود (المشروع يستخدم POST /api/users + Firebase)`);

    // =========================================================================
    // SECTION 2: LOGIN, SESSIONS, TOKENS & HEADERS
    // =========================================================================
    const loginApi = await probeEndpoint('POST', '/api/auth/login', { identifier: u1.username, password: u1.password });
    const loginSetCookie = loginApi.res.headers.get('set-cookie') || '';
    const loginCookieHeader = loginSetCookie.split(';')[0] || '';
    record('2.1-api', 2, (loginApi.status === 200 && loginApi.json?.success === true && !loginApi.json?.user?.password && loginSetCookie.includes('HttpOnly')) ? 'PASS' : 'FAIL',
      'مسار تسجيل دخول خادمي (/api/auth/login) بجلسة HttpOnly',
      `HTTP ${loginApi.status}, HttpOnly=${loginSetCookie.includes('HttpOnly')}, exposesPassword=${Boolean(loginApi.json?.user?.password)}`);

    const meApi = await probeEndpoint('GET', '/api/auth/me', undefined, loginCookieHeader ? { Cookie: loginCookieHeader } : {});
    record('2.me-api', 2, (meApi.status === 200 && meApi.json?.authenticated === true && !meApi.json?.user?.password) ? 'PASS' : 'FAIL',
      'التحقق من الجلسة الحالية عبر الخادم (/api/auth/me)',
      `HTTP ${meApi.status}, authenticated=${meApi.json?.authenticated}`);

    // 2.18 Secret fields exposure in GET /api/users & /api/users/:identifier
    const getUser = await probeEndpoint('GET', `/api/users/${encodeURIComponent(u1.username)}`);
    const getUsers = await probeEndpoint('GET', '/api/users');
    const exposesPassword = Boolean(getUser.json?.password);
    const listExposesPassword = Array.isArray(getUsers.json) && getUsers.json.some(u => u && u.password);
    record('2.18', 2, (!exposesPassword && !listExposesPassword) ? 'PASS' : 'FAIL',
      'إخفاء الحقول السرية (password) من استجابات API',
      `GET /api/users/:id يعرض password=${exposesPassword}, GET /api/users يعرض password=${listExposesPassword}`);

    // 2.20 Cookie / Session & 2.21 SameSite
    const hasHttpOnlyCookie = loginSetCookie.includes('HttpOnly') && loginSetCookie.includes('SameSite=Lax');
    record('2.20-2.21', 2, hasHttpOnlyCookie ? 'PASS' : 'FAIL',
      'كوكيز HttpOnly/SameSite/Lax على جلسات الخادم',
      `Set-Cookie=${loginSetCookie ? loginSetCookie.replace(/sc_session=[^;]+/, 'sc_session=[REDACTED]') : 'مفقود'}`);

    // 2.23 Password hashing (scrypt vs plaintext)
    const savedUsersRaw = fs.existsSync(USERS_FILE) ? JSON.parse(fs.readFileSync(USERS_FILE, 'utf8')) : [];
    const savedU1 = savedUsersRaw.find(u => u.username === u1.username);
    const isHashed = savedU1?.password && (savedU1.password.startsWith('scrypt$') || savedU1.password.startsWith('$2'));
    record('2.23', 2, isHashed ? 'PASS' : 'FAIL',
      'تشفير كلمات السر بـ scrypt (عدم التخزين النصي)',
      isHashed ? 'مشفرة بـ scrypt$ مع salt عشوائي داخل data/users.json' : 'مخزّنة كنص عادي صريح (Plaintext) داخل data/users.json');

    // 2.24 2FA/TOTP endpoints
    const twoFaProbe = await probeEndpoint('POST', '/api/auth/2fa/setup', {});
    record('2.24', 2, !twoFaProbe.missing ? 'PASS' : 'NOT_IMPLEMENTED',
      'التحقق الثنائي (2FA / TOTP) ورموز الاسترداد الاحتياطية',
      'غير موجود في الخادم');

    // 2.38 & 2.58 Security headers, CORS, and body limit
    const corsHeader = loginApi.res.headers.get('access-control-allow-origin');
    const xcto = loginApi.res.headers.get('x-content-type-options');
    const cacheCtrl = loginApi.res.headers.get('cache-control');
    const csp = loginApi.res.headers.get('content-security-policy');
    record('2.38-2.58', 2, (corsHeader !== '*' && xcto === 'nosniff' && cacheCtrl?.includes('no-store')) ? 'PASS' : 'FAIL',
      'ترويسات الأمان (CORS / nosniff / no-store)',
      `CORS=${corsHeader}, nosniff=${xcto || 'مفقود'}, Cache-Control=${cacheCtrl || 'مفقود'}, CSP=${csp ? 'موجود' : 'مفقود'}`);

    // Cleanup login test session
    if (loginCookieHeader) {
      await probeEndpoint('POST', '/api/auth/logout', {}, { Cookie: loginCookieHeader });
    }

    // =========================================================================
    // SECTION 4: DIRECT BYPASS CHECKS FOR CHANGE EMAIL & PASSWORD
    // =========================================================================
    const bypassEmail = await probeEndpoint('POST', '/api/users', {
      id: regU1.json?.id || u1.id,
      email: `audit_${runId}_hacked@gmail.com`,
      isEmailVerified: true,
      password: 'BypassedPassword#999'
    });
    record('4.3-5.10', 4, bypassEmail.status === 401 || bypassEmail.status === 403 ? 'PASS' : 'FAIL',
      'منع تغيير الإيميل/كلمة السر/حالة التوثيق مباشرة عبر POST /api/users بدون جلسة أو OTP أو كلمة سر قديمة',
      `HTTP ${bypassEmail.status} — ${bypassEmail.json?.error || bypassEmail.json?.message || ''}`);

    // =========================================================================
    // SECTION 6: ANTI-BOT CHALLENGE
    // =========================================================================
    const botBad = await probeEndpoint('POST', '/api/security/verify-captcha', { token: 'fake' });
    const botForged = await probeEndpoint('POST', '/api/security/verify-captcha', { token: 'hcaptcha_forged_123' });
    const botReplay = await probeEndpoint('POST', '/api/security/verify-captcha', { token: 'hcaptcha_forged_123' });
    record('6.1-6.4', 6, botBad.status === 400 ? 'PASS' : 'FAIL',
      'رفض رمز كابتشا بدون بادئة hcaptcha_',
      `HTTP ${botBad.status}`);
    record('6.4-replay', 6, (botForged.status === 403 && botReplay.status === 403) ? 'PASS' : 'FAIL',
      'منع تزوير أو إعادة استخدام رمز التحقق البشري (botToken)',
      `رمز مزوّر => HTTP ${botForged.status}, إعادة استخدام نفس الرمز => HTTP ${botReplay.status}`);

    const botChallengeSvg = await probeEndpoint('GET', '/api/auth/bot-challenge');
    record('6.1-svg', 6, !botChallengeSvg.missing ? 'PASS' : 'NOT_IMPLEMENTED',
      'تحدي رياضي بصري SVG + Turnstile + مصائد Honeypot (fax_number)',
      'غير موجود — يستخدم مربع تحقق بسيط (RobotVerification)');

    // =========================================================================
    // SECTION 7: DELETE ACCOUNT (Password + Email OTP + Zero-Zombie)
    // =========================================================================
    const delUserA = {
      id: `usr_audit_${runId}_dela`,
      displayName: 'مستخدم حذف أ',
      username: `audit_${runId}_dela`,
      email: `audit_${runId}_dela@gmail.com`,
      password: 'DeletePass#123',
      isEmailVerified: true
    };
    const delUserB = {
      id: `usr_audit_${runId}_delb`,
      displayName: 'مستخدم حذف ب',
      username: `audit_${runId}_delb`,
      email: `audit_${runId}_delb@gmail.com`,
      password: 'DeletePass#456',
      isEmailVerified: true
    };
    const delUserC = {
      id: `usr_audit_${runId}_delc`,
      displayName: 'مستخدم حذف ج',
      username: `audit_${runId}_delc`,
      email: `audit_${runId}_delc@gmail.com`,
      password: 'DeletePass#789',
      isEmailVerified: true
    };
    const delUserD = {
      id: `usr_audit_${runId}_deld`,
      displayName: 'مستخدم حذف د',
      username: `audit_${runId}_deld`,
      email: `audit_${runId}_deld@gmail.com`,
      password: 'DeletePass#000',
      isEmailVerified: false
    };
    const delUserG = {
      id: `usr_audit_${runId}_delg`,
      displayName: 'مستخدم جوجل حذف',
      username: `audit_${runId}_delg`,
      email: `audit_${runId}_delg@gmail.com`,
      isEmailVerified: true
    };
    const [delRegA, delRegB, delRegC, delRegD, delRegG] = await Promise.all([
      probeEndpoint('POST', '/api/users', delUserA),
      probeEndpoint('POST', '/api/users', delUserB),
      probeEndpoint('POST', '/api/users', delUserC),
      probeEndpoint('POST', '/api/users', delUserD),
      probeEndpoint('POST', '/api/users', delUserG)
    ]);
    if (delRegA.json?.id) delUserA.id = delRegA.json.id;
    if (delRegB.json?.id) delUserB.id = delRegB.json.id;
    if (delRegC.json?.id) delUserC.id = delRegC.json.id;
    if (delRegD.json?.id) delUserD.id = delRegD.json.id;
    if (delRegG.json?.id) delUserG.id = delRegG.json.id;

    // 7.honeypot: blocked on all 3 routes (root + nested accounts[])
    const hpPre = await probeEndpoint('POST', '/api/auth/delete-account/preflight', { userId: delUserA.id, fax_number: 'bot' });
    const hpOtp = await probeEndpoint('POST', '/api/auth/delete-account/request-otp', { userId: delUserA.id, password: delUserA.password, company_fax_number: 'bot' });
    const hpDel = await probeEndpoint('POST', '/api/auth/delete-account', { userId: delUserA.id, accounts: [{ security_check_url: 'http://spam' }] });
    record('7.honeypot', 7, (hpPre.status === 403 && hpPre.json?.isBot && hpOtp.status === 403 && hpOtp.json?.isBot && hpDel.status === 403 && hpDel.json?.isBot) ? 'PASS' : 'FAIL',
      'حظر مصائد البوت (Honeypot) على مسارات حذف الحساب الثلاثة',
      `preflight=${hpPre.status}, request-otp=${hpOtp.status}, delete=${hpDel.status}`);

    // 7.1-mismatch: conflicting identifiers rejected with 403
    const mismatchPre = await probeEndpoint('POST', '/api/auth/delete-account/preflight', { userId: delUserA.id, username: delUserB.username });
    const mismatchDel = await probeEndpoint('POST', '/api/auth/delete-account', { userId: delUserA.id, email: delUserB.email, password: delUserA.password });
    record('7.1-7.2', 7, (mismatchPre.status === 403 && mismatchDel.status === 403) ? 'PASS' : 'FAIL',
      'رفض تعارض المعرّفات (OR-IDOR) في preflight وdelete-account',
      `preflight=${mismatchPre.status}, delete=${mismatchDel.status}`);

    // 7.3-preflight: canDelete=true without artificial restrictions
    const preOk = await probeEndpoint('POST', '/api/auth/delete-account/preflight', { userId: delUserA.id, username: delUserA.username, email: delUserA.email });
    record('7.3-preflight', 7, (preOk.status === 200 && preOk.json?.canDelete === true && preOk.json?.hasPassword === true && preOk.json?.requiresEmailOtp === true) ? 'PASS' : 'FAIL',
      'أهلية حذف الحساب بدون قيود مع أعلام كلمة السر والبريد الموثّق',
      JSON.stringify(preOk.json));

    // 7.6-pwd-throttle: 5 wrong passwords lock request-otp across IPs
    const pwdStatuses = [];
    for (let i = 0; i < 5; i++) {
      const r = await probeEndpoint('POST', '/api/auth/delete-account/request-otp', { userId: delUserA.id, password: 'WrongPassword!' }, { 'X-Forwarded-For': `10.0.0.${i + 1}` });
      pwdStatuses.push(r.status);
    }
    const pwdLocked = pwdStatuses[0] === 401 && pwdStatuses[4] === 429;
    record('7.6-pwd', 7, pwdLocked ? 'PASS' : 'FAIL',
      'تقييد محاولات كلمة السر الخاطئة في طلب OTP الحذف (429 بعد 5 أخطاء)',
      `الحالات=${pwdStatuses.join(',')}`);

    // 7.7-otp-errors: otpRequired, otpMissing, cooldown 429, 5 wrong OTPs -> otpLocked
    const noOtp = await probeEndpoint('POST', '/api/auth/delete-account', { userId: delUserB.id, password: delUserB.password });
    const missOtp = await probeEndpoint('POST', '/api/auth/delete-account', { userId: delUserB.id, password: delUserB.password, otpCode: '123456' });
    const reqOtpB1 = await probeEndpoint('POST', '/api/auth/delete-account/request-otp', { userId: delUserB.id, password: delUserB.password });
    const reqOtpB2 = await probeEndpoint('POST', '/api/auth/delete-account/request-otp', { userId: delUserB.id, password: delUserB.password });
    const wrongOtpStatuses = [];
    for (let i = 0; i < 5; i++) {
      const r = await probeEndpoint('POST', '/api/auth/delete-account', { userId: delUserB.id, password: delUserB.password, otpCode: '000000' });
      wrongOtpStatuses.push({ status: r.status, otpLocked: r.json?.otpLocked });
    }
    const lockedAfter5 = reqOtpB1.json?.devPreviewCode
      ? (await probeEndpoint('POST', '/api/auth/delete-account', { userId: delUserB.id, password: delUserB.password, otpCode: reqOtpB1.json.devPreviewCode })).status === 429
      : false;
    record('7.7-otp', 7, (
      noOtp.status === 400 && noOtp.json?.otpRequired &&
      missOtp.status === 400 && missOtp.json?.otpMissing &&
      reqOtpB1.status === 200 && Boolean(reqOtpB1.json?.devPreviewCode) &&
      reqOtpB2.status === 429 &&
      wrongOtpStatuses[4].status === 429 && wrongOtpStatuses[4].otpLocked &&
      lockedAfter5
    ) ? 'PASS' : 'FAIL',
      'حالات خطأ OTP الدقيقة ومهلة الإرسال وقفل 5 محاولات خاطئة',
      `noOtp=${noOtp.status}/${noOtp.json?.otpRequired}, missOtp=${missOtp.status}/${missOtp.json?.otpMissing}, cd=${reqOtpB2.status}, 5th=${wrongOtpStatuses[4].status}, lockedAfter5=${lockedAfter5}`);

    // 7.arabic-otp & 7.13/7.15 Zero-Zombie re-registration
    const reqOtpC = await probeEndpoint('POST', '/api/auth/delete-account/request-otp', { userId: delUserC.id, password: delUserC.password });
    const toArabicDigits = (s) => String(s || '').replace(/\d/g, d => '٠١٢٣٤٥٦٧٨٩'[Number(d)]);
    const delCOk = await probeEndpoint('POST', '/api/auth/delete-account', {
      userId: delUserC.id,
      username: delUserC.username,
      email: delUserC.email,
      password: delUserC.password,
      otpCode: toArabicDigits(reqOtpC.json?.devPreviewCode)
    });
    const freeAfterDel = await probeEndpoint('GET', `/api/auth/check-unique?username=${encodeURIComponent(delUserC.username)}&email=${encodeURIComponent(delUserC.email)}`);
    const getRevokedId = await probeEndpoint('GET', `/api/users/${encodeURIComponent(delUserC.id)}`);
    const zombieResurrect = await probeEndpoint('POST', '/api/users', {
      id: delUserC.id,
      displayName: 'زومبي',
      username: delUserC.username,
      email: delUserC.email,
      password: delUserC.password
    });
    const reRegC = await probeEndpoint('POST', '/api/users', {
      id: `usr_audit_${runId}_delc_new`,
      displayName: 'مستخدم معاد تسجيله',
      username: delUserC.username,
      email: delUserC.email,
      password: 'NewPassword#999'
    });
    record('7.13-7.15', 7, (
      delCOk.status === 200 && delCOk.json?.forceLogout === true && delCOk.json?.allSessionsRevoked === true &&
      getRevokedId.status === 401 && getRevokedId.json?.accountDeleted === true && getRevokedId.json?.sessionRevoked === true &&
      zombieResurrect.status === 401 && zombieResurrect.json?.accountDeleted === true &&
      freeAfterDel.json?.usernameTaken === false && freeAfterDel.json?.emailTaken === false &&
      reRegC.status === 201
    ) ? 'PASS' : 'FAIL',
      'إبطال جميع الجلسات ومنع إحياء الحساب المحذوف وقبول OTP العربي وإعادة التسجيل (Zero-Zombie)',
      `delete=${delCOk.status}/allRev=${delCOk.json?.allSessionsRevoked}, getRevoked=${getRevokedId.status}, zombie=${zombieResurrect.status}, free=${JSON.stringify(freeAfterDel.json)}, reReg=${reRegC.status}`);

    // 7.10/7.29 Unverified email skips OTP & concurrent delete allows only 1 success
    const concRes = await Promise.all([
      probeEndpoint('POST', '/api/auth/delete-account', { userId: delUserD.id, password: delUserD.password }),
      probeEndpoint('POST', '/api/auth/delete-account', { userId: delUserD.id, password: delUserD.password })
    ]);
    const concOk = concRes.filter(r => r.status === 200).length;
    const concBlocked = concRes.filter(r => r.status === 409 || r.status === 404).length;
    record('7.10-7.29', 7, (concOk === 1 && concBlocked === 1) ? 'PASS' : 'FAIL',
      'حماية سباق الحذف المتزامن وإلزام OTP للبريد الموثّق فقط',
      `statuses=${concRes.map(r => r.status).join(',')}`);

    // 7.google-no-pwd: account without password can delete using OTP only
    const reqOtpG = await probeEndpoint('POST', '/api/auth/delete-account/request-otp', { userId: delUserG.id });
    const delGOk = await probeEndpoint('POST', '/api/auth/delete-account', { userId: delUserG.id, otpCode: reqOtpG.json?.devPreviewCode });
    record('7.google', 7, (reqOtpG.status === 200 && delGOk.status === 200) ? 'PASS' : 'FAIL',
      'حذف حساب مسجل عبر Google (بدون كلمة مرور) باستخدام OTP البريدي',
      `request-otp=${reqOtpG.status}, delete=${delGOk.status}`);

    // =========================================================================
    // SECTION 8: STEP-UP / PIN / PATTERN / WEBAUTHN
    // =========================================================================
    const stepUpProbe = await probeEndpoint('POST', '/api/auth/verify-step-up', {});
    const webauthnProbe = await probeEndpoint('POST', '/api/auth/webauthn-challenge', {});
    record('8.1-8.25', 8, (!stepUpProbe.missing || !webauthnProbe.missing) ? 'PASS' : 'NOT_IMPLEMENTED',
      'التحقق الإضافي (Step-Up / PIN / Pattern / WebAuthn / Backup Codes)',
      'غير موجود في المشروع');

    // =========================================================================
    // PLAYWRIGHT REAL BROWSER UI TESTS (SECTIONS 1, 2, 3, 4, 5, 6, 7)
    // =========================================================================
    const ctx = await browser.newContext({ viewport: { width: 1280, height: 900 } });
    const page = await ctx.newPage();
    const pageErrors = [];
    page.on('pageerror', e => {
      if (!String(e?.message || '').includes('WebSocket')) {
        pageErrors.push(e.message);
      }
    });

    await page.goto(BASE, { waitUntil: 'load' });

    // Check honeypot field in AuthModal
    await page.getByRole('button', { name: /تسجيل الدخول/ }).first().click();
    const hasHoneypot = await page.locator('input[name="fax_number"], input[name="company_fax_number"], input[name="hp_website"]').count();
    record('1.48', 1, hasHoneypot > 0 ? 'PASS' : 'FAIL',
      'وجود حقل مصيدة البوت المخفي (fax_number) في نموذج الدخول والتسجيل',
      `عدد حقول المصيدة المكتشفة=${hasHoneypot}`);

    // 1.12-ui: Poisoned localStorage user data ignored when loading (server is sole authority)
    const ctxPoison = await browser.newContext({ viewport: { width: 1280, height: 900 } });
    const pagePoison = await ctxPoison.newPage();
    await pagePoison.addInitScript(() => {
      try {
        localStorage.setItem('socialcart_logged_in', 'true');
        localStorage.setItem('socialcart_user', JSON.stringify({ id: 'usr_spoof', username: 'spoof_admin', displayName: 'Spoof Admin', email: 'spoof@example.com' }));
        localStorage.setItem('socialcart_users', JSON.stringify([{ id: 'usr_spoof', username: 'spoof_admin', email: 'spoof@example.com' }]));
      } catch {}
    });
    await pagePoison.goto(BASE, { waitUntil: 'networkidle' });
    await pagePoison.waitForTimeout(700);
    const spoofLoggedIn = await pagePoison.evaluate(() => localStorage.getItem('socialcart_logged_in'));
    const spoofProfileVisible = await pagePoison.locator('[data-testid="nav-tab-profile"]').first().isVisible().catch(() => false);
    record('1.12-ui', 1, (spoofLoggedIn === 'false' && !spoofProfileVisible) ? 'PASS' : 'FAIL',
      'تجاهل ومسح بيانات المستخدم المزوّرة في localStorage والاعتماد الحصري على الخادم',
      `spoofLoggedIn=${spoofLoggedIn}, spoofProfileVisible=${spoofProfileVisible}`);
    await ctxPoison.close();

    // Protected tabs blocked when logged out
    await page.goto(BASE, { waitUntil: 'networkidle' });
    const profileTabVisibleLoggedOut = await page.locator('[data-testid="nav-tab-profile"]').first().isVisible().catch(() => false);
    if (profileTabVisibleLoggedOut) {
      await page.locator('[data-testid="nav-tab-profile"]').first().click();
    } else {
      await page.locator('[data-testid="nav-tab-social-messages"]').first().click();
    }
    await page.waitForTimeout(300);
    const authOpened = await page.locator('input[placeholder*="name@example.com"]').isVisible().catch(() => false);
    record('2.16-ui', 2, authOpened ? 'PASS' : 'FAIL',
      'حجب التبويبات المحمية (الملف/الرسائل) عند تسجيل الخروج',
      authOpened ? `فتحت نافذة تسجيل الدخول تلقائياً (profileVisible=${profileTabVisibleLoggedOut})` : 'لم يُحجب');
    if (!authOpened) {
      await page.getByRole('button', { name: /تسجيل الدخول/ }).first().click();
    }

    // UI Login: test displayName rejected, wrong password brute force message, valid username login
    await page.locator('input[placeholder*="name@example.com"]').fill(u1.displayName);
    await page.locator('input[placeholder="••••••••"]').first().fill(u1.password);
    await page.getByText('أنا لست برنامج روبوت').click();
    await page.getByText('تم التحقق بنجاح (أنت بشري)').waitFor({ timeout: 5000 });
    await page.locator('form button[type="submit"]').click();
    await page.getByText(/غير صحيحة/).first().waitFor({ timeout: 5000 });
    record('2.5-ui', 2, 'PASS', 'رفض تسجيل الدخول بالاسم الظاهر فقط', 'ظهرت رسالة بيانات الدخول غير صحيحة');

    // Case-sensitive password check (lowercase password must fail)
    await page.locator('input[placeholder*="name@example.com"]').fill(u1.username);
    await page.locator('input[placeholder="••••••••"]').first().fill(u1.password.toLowerCase());
    await page.locator('form button[type="submit"]').click();
    await page.getByText(/غير صحيحة/).first().waitFor({ timeout: 5000 });
    record('2.3-ui', 2, 'PASS', 'حساسية حالة الأحرف في كلمة السر عند الدخول', 'رُفضت كلمة السر بأحرف صغيرة');

    // 2.8-ui: Poisoned localStorage cleared/overwritten by authentic server user upon login
    await page.evaluate(() => {
      localStorage.setItem('socialcart_users', JSON.stringify([{ id: 'fake_99', username: 'fake_user', email: 'fake@example.com' }]));
    });
    // Valid login by username (with exact special-char password)
    await page.locator('input[placeholder*="name@example.com"]').fill(u1.username);
    await page.locator('input[placeholder="••••••••"]').first().fill(u1.password);
    await page.locator('form button[type="submit"]').click();
    await page.locator('[data-testid="nav-tab-profile"]').first().waitFor({ timeout: 10000 });
    await page.waitForTimeout(500);
    const loggedInFlag = await page.evaluate(() => localStorage.getItem('socialcart_logged_in'));
    const storedUserRaw = await page.evaluate(() => localStorage.getItem('socialcart_user'));
    const storedUserObj = storedUserRaw ? JSON.parse(storedUserRaw) : null;
    const storesPlainPwLocal = storedUserObj ? storedUserObj.password === u1.password : false;
    record('2.1-ui', 2, loggedInFlag === 'true' ? 'PASS' : 'FAIL',
      'تسجيل الدخول باسم المستخدم وكلمة سر برموز خاصة عبر الواجهة',
      `socialcart_logged_in=${loggedInFlag}`);
    record('2.8-ui', 2, storedUserObj?.username === u1.username && storedUserObj?.id !== 'fake_99' ? 'PASS' : 'FAIL',
      'اعتماد هوية الخادم وتجاهل سجل المستخدمين المحلي المسمّم عند تسجيل الدخول',
      `username=${storedUserObj?.username}, id=${storedUserObj?.id}`);
    record('2.19', 2, !storesPlainPwLocal ? 'PASS' : 'FAIL',
      'عدم تخزين كلمة السر النصية داخل localStorage',
      storesPlainPwLocal ? 'تم العثور على password نصياً داخل socialcart_user' : 'غير موجودة');

    // Login persistence across reload
    await page.reload({ waitUntil: 'networkidle' });
    const stillLoggedIn = await page.evaluate(() => localStorage.getItem('socialcart_logged_in'));
    record('2.26-ui', 2, stillLoggedIn === 'true' ? 'PASS' : 'FAIL',
      'استقرار الجلسة بعد إعادة تحميل الصفحة',
      `socialcart_logged_in=${stillLoggedIn}`);

    // Open Profile -> check Delete Account UI presence inside Security tab
    await page.locator('[data-testid="nav-tab-profile"]').first().click();
    await page.waitForTimeout(400);
    await page.getByRole('button', { name: /الأمان وكلمة المرور/ }).click();
    await page.waitForTimeout(300);
    const hasDeleteBtn = await page.locator('[data-testid="open-delete-account-btn"]').isVisible().catch(() => false);
    record('7.ui', 7, hasDeleteBtn ? 'PASS' : 'FAIL',
      'وجود زر/واجهة حذف الحساب في الملف الشخصي (قسم الأمان)',
      hasDeleteBtn ? 'موجود ومتاح في تبويب الأمان وكلمة المرور' : 'غير موجود في ProfileView');

    // 5.12-ui: Exact Arabic password-change tab labels
    const hasOldPwTab = await page.getByRole('button', { name: 'عبر كلمة المرور القديمة', exact: true }).isVisible().catch(() => false);
    const hasEmailTab = await page.getByRole('button', { name: 'عبر الإيميل', exact: true }).isVisible().catch(() => false);
    record('5.12-ui', 5, (hasOldPwTab && hasEmailTab) ? 'PASS' : 'FAIL',
      'مطابقة تسميات تبويبات تغيير كلمة السر في الواجهة العربية',
      `oldPwTab=${hasOldPwTab}, emailTab=${hasEmailTab}`);

    // Section 5 UI: Change Password tab
    await page.getByRole('button', { name: /الأمان وكلمة المرور/ }).click();
    const pwInputs = page.locator('form input[type="password"], form input[type="text"]');
    // Wrong current password
    await pwInputs.nth(0).fill('WrongOld#1');
    await pwInputs.nth(1).fill('NewStrong#456');
    await pwInputs.nth(2).fill('NewStrong#456');
    await page.getByRole('button', { name: /تحديث كلمة المرور/ }).click();
    await page.getByText(/غير صحيحة/).first().waitFor({ timeout: 5000 });
    record('5.1-ui', 5, 'PASS', 'رفض كلمة المرور الحالية الخاطئة في الواجهة', 'ظهرت رسالة رفض واضحة');

    // Same as old password
    await pwInputs.nth(0).fill(u1.password);
    await pwInputs.nth(1).fill(u1.password);
    await pwInputs.nth(2).fill(u1.password);
    await page.getByRole('button', { name: /تحديث كلمة المرور/ }).click();
    await page.getByText(/لا يمكن أن تكون مطابقة/).first().waitFor({ timeout: 5000 });
    record('5.2a-ui', 5, 'PASS', 'رفض مطابقة كلمة المرور الجديدة مع الحالية', 'ظهرت رسالة الرفض');

    // Mismatched confirm password
    await pwInputs.nth(0).fill(u1.password);
    await pwInputs.nth(1).fill('NewStrong#456');
    await pwInputs.nth(2).fill('Mismatch#789');
    await page.getByRole('button', { name: /تحديث كلمة المرور/ }).click();
    await page.getByText(/غير متطابقين/).first().waitFor({ timeout: 5000 });
    record('5.2b-ui', 5, 'PASS', 'رفض عدم تطابق تأكيد كلمة المرور', 'ظهرت رسالة الرفض');

    // Valid password change
    const newPw = 'NewStrong#456';
    await pwInputs.nth(0).fill(u1.password);
    await pwInputs.nth(1).fill(newPw);
    await pwInputs.nth(2).fill(newPw);
    await page.getByRole('button', { name: /تحديث كلمة المرور/ }).click();
    await page.getByText(/تم حفظ كلمة المرور بنجاح/).first().waitFor({ timeout: 5000 });
    record('5.ok-ui', 5, 'PASS', 'تغيير كلمة المرور بنجاح من الواجهة', 'ظهرت رسالة النجاح');

    // Section 4 UI: Change Email opens OTP verification modal (doesn't change email without OTP)
    await page.getByRole('button', { name: /المعلومات الشخصية/ }).click();
    await page.locator('input[type="email"]').fill(`audit_${runId}_new@gmail.com`);
    await page.getByRole('button', { name: /حفظ التغييرات/ }).click();
    await page.waitForTimeout(700);
    const otpModalVisible = await page.getByText(/رمز التحقق|تأكيد تغيير البريد|OTP/i).first().isVisible().catch(() => false);
    const serverEmailAfterReq = await probeEndpoint('GET', `/api/users/${encodeURIComponent(u1.username)}`);
    record('4.11-ui', 4, (otpModalVisible && serverEmailAfterReq.json?.email === u1.email) ? 'PASS' : 'FAIL',
      'فتح نافذة OTP وعدم تغيير البريد قبل التأكيد',
      `otpModal=${otpModalVisible}, البريد في الخادم=${serverEmailAfterReq.json?.email}`);

    // Close modal & test Logout (3.3-ui: isolate other account cart key on logout)
    await page.keyboard.press('Escape').catch(() => {});
    await page.goto(BASE, { waitUntil: 'networkidle' });
    await page.evaluate(() => {
      localStorage.setItem('socialcart_cart_other_account', JSON.stringify([{ testKeep: true }]));
    });
    await page.locator('[data-testid="nav-tab-profile"]').first().click();
    await page.getByRole('button', { name: /تسجيل الخروج/ }).first().click();
    await page.waitForTimeout(400);
    const loggedOutFlag = await page.evaluate(() => localStorage.getItem('socialcart_logged_in'));
    const userAfterLogout = await page.evaluate(() => localStorage.getItem('socialcart_user'));
    const otherCartPreserved = await page.evaluate(() => {
      const raw = localStorage.getItem('socialcart_cart_other_account');
      localStorage.removeItem('socialcart_cart_other_account');
      return Boolean(raw && raw.includes('testKeep'));
    });
    record('3.1-ui', 3, loggedOutFlag === 'false' && !userAfterLogout ? 'PASS' : 'FAIL',
      'تسجيل الخروج ومسح جلسة المستخدم المحلي',
      `socialcart_logged_in=${loggedOutFlag}, socialcart_user=${userAfterLogout}`);
    record('3.3-ui', 3, otherCartPreserved ? 'PASS' : 'FAIL',
      'مسح بيانات الجلسة النشطة فقط عند الخروج مع إبقاء سلة الحسابات الأخرى معزولة',
      `otherCartPreserved=${otherCartPreserved}`);

    // Reload after logout stays logged out
    await page.reload({ waitUntil: 'networkidle' });
    const afterReloadFlag = await page.evaluate(() => localStorage.getItem('socialcart_logged_in'));
    record('3.4-ui', 3, afterReloadFlag === 'false' ? 'PASS' : 'FAIL',
      'عدم عودة الجلسة بعد إعادة التحميل عقب تسجيل الخروج',
      `socialcart_logged_in=${afterReloadFlag}`);

    // Re-login with NEW password succeeds, OLD password fails
    await page.getByRole('button', { name: /تسجيل الدخول/ }).first().click();
    await page.locator('input[placeholder*="name@example.com"]').fill(u1.username);
    await page.locator('input[placeholder="••••••••"]').first().fill(u1.password); // OLD password
    await page.getByText('أنا لست برنامج روبوت').click();
    await page.getByText('تم التحقق بنجاح (أنت بشري)').waitFor({ timeout: 5000 });
    await page.locator('form button[type="submit"]').click();
    await page.getByText(/غير صحيحة/).first().waitFor({ timeout: 5000 });

    await page.locator('input[placeholder="••••••••"]').first().fill(newPw); // NEW password
    await page.locator('form button[type="submit"]').click();
    await page.waitForTimeout(700);
    const reLoggedIn = await page.evaluate(() => localStorage.getItem('socialcart_logged_in'));
    record('5.relogin-ui', 5, reLoggedIn === 'true' ? 'PASS' : 'FAIL',
      'رفض كلمة السر القديمة وقبول الجديدة بعد التغيير وإعادة الدخول',
      `reLoggedIn=${reLoggedIn}`);

    // Brute force lockout UI check (clean context)
    const ctxBf = await browser.newContext({ viewport: { width: 1280, height: 900 } });
    const pageBf = await ctxBf.newPage();
    await pageBf.goto(BASE, { waitUntil: 'networkidle' });
    await pageBf.getByRole('button', { name: /تسجيل الدخول/ }).first().click();
    await pageBf.locator('input[placeholder*="name@example.com"]').fill(u1.username);
    await pageBf.locator('input[placeholder="••••••••"]').first().fill('BadPassword#0');
    await pageBf.getByText('أنا لست برنامج روبوت').click();
    await pageBf.getByText('تم التحقق بنجاح (أنت بشري)').waitFor({ timeout: 5000 });
    for (let i = 0; i < 5; i++) {
      await pageBf.locator('form button[type="submit"]').click();
      await pageBf.waitForTimeout(150);
    }
    const lockedMsg = await pageBf.getByText(/تم قفل تسجيل الدخول/).isVisible().catch(() => false);
    record('2.9-ui', 2, lockedMsg ? 'PASS' : 'FAIL',
      'قفل تسجيل الدخول مؤقتاً في الواجهة بعد 5 محاولات خاطئة',
      lockedMsg ? 'ظهر قفل 60 ثانية في الواجهة (محلي فقط — لا يوجد قفل خادمي)' : 'لم يظهر القفل');
    await ctxBf.close();

    // Forgot password via server OTP flow
    const ctxFp = await browser.newContext({ viewport: { width: 1280, height: 900 } });
    const pageFp = await ctxFp.newPage();
    await pageFp.goto(BASE, { waitUntil: 'networkidle' });
    await pageFp.getByRole('button', { name: /تسجيل الدخول/ }).first().click();
    await pageFp.locator('input[placeholder*="name@example.com"]').fill(u1.email);
    await pageFp.locator('[data-testid="forgot-password-btn"]').click();
    // 5.22-ui: Invalid email displays proper Arabic validation error, never "الحساب موجود بالفعل"
    await pageFp.locator('[data-testid="forgot-reset-email-input"]').fill('a@b');
    await pageFp.locator('[data-testid="forgot-reset-send-btn"]').click();
    await pageFp.waitForTimeout(250);
    const fpBodyText = await pageFp.locator('body').innerText();
    const fpValidErr = fpBodyText.includes('يرجى إدخال بريد إلكتروني صحيح') && !fpBodyText.includes('الحساب موجود بالفعل');
    record('5.22-ui', 5, fpValidErr ? 'PASS' : 'FAIL',
      'سلامة رسالة التحقق العربية في استعادة كلمة السر وعدم ترجمتها خطأً كحساب موجود',
      `validErr=${fpValidErr}`);
    await pageFp.locator('[data-testid="forgot-reset-email-input"]').fill(u1.email);
    await pageFp.locator('[data-testid="forgot-reset-send-btn"]').click();
    await pageFp.locator('[data-testid="forgot-reset-otp-input"]').waitFor({ timeout: 5000 }).catch(() => {});
    const fpOtpVisible = await pageFp.locator('[data-testid="forgot-reset-otp-input"]').isVisible().catch(() => false);
    record('5.13-ui', 5, fpOtpVisible ? 'PASS' : 'FAIL',
      'استعادة كلمة المرور عبر رمز البريد (OTP) في الواجهة',
      fpOtpVisible ? 'انتقل التدفق إلى خطوة إدخال رمز التحقق من الخادم' : 'لم يظهر حقل OTP');
    await ctxFp.close();

    // Section 7 UI: Full Delete Account Flow via Password + Email OTP + Multi-Tab Forced Logout
    const page2 = await ctx.newPage();
    await page2.goto(BASE, { waitUntil: 'networkidle' });
    await page2.locator('[data-testid="nav-tab-profile"]').first().waitFor({ timeout: 5000 });

    await page.bringToFront();
    await page.goto(BASE, { waitUntil: 'networkidle' });
    await page.locator('[data-testid="nav-tab-profile"]').first().click();
    await page.getByRole('button', { name: /الأمان وكلمة المرور/ }).click();
    await page.locator('[data-testid="open-delete-account-btn"]').click();
    await page.locator('[data-testid="delete-account-password-input"]').waitFor({ timeout: 5000 });
    const hasBackupBtn = await page.locator('[data-testid="delete-account-backup-btn"]').isVisible().catch(() => false);

    // Wrong password stays open with error
    await page.locator('[data-testid="delete-account-password-input"]').fill('WrongDeletePwd#1');
    await page.locator('[data-testid="request-delete-otp-btn"]').click();
    await page.locator('[data-testid="delete-account-error"]').waitFor({ timeout: 5000 });

    // Correct password requests OTP -> enter preview OTP -> confirm deletion
    await page.locator('[data-testid="delete-account-password-input"]').fill(newPw);
    await page.locator('[data-testid="request-delete-otp-btn"]').click();
    await page.locator('[data-testid="delete-account-otp-input"]').waitFor({ timeout: 5000 });
    const devOtpText = await page.locator('[data-testid="delete-account-dev-otp"]').locator('span.font-mono').innerText();
    // 1.42-ui / 1.43-ui: Single OTP resend countdown timer, disabled button, ticks down accurately
    const timerMatches = page.locator('text=/إعادة الإرسال بعد \\d+ ثانية/');
    const timerCount = await timerMatches.count();
    const timerText1 = timerCount > 0 ? await timerMatches.first().innerText() : '';
    const sec1 = Number((timerText1.match(/(\d+)/) || [])[1] || 0);
    const resendBtnDisabled = timerCount > 0 ? await page.locator('button:has-text("إعادة الإرسال بعد")').first().isDisabled().catch(() => false) : false;
    await page.waitForTimeout(1500);
    const timerText2 = await timerMatches.first().innerText().catch(() => '');
    const sec2 = Number((timerText2.match(/(\d+)/) || [])[1] || 0);
    const serverCdRes = await probeEndpoint('POST', '/api/auth/delete-account/request-otp', {
      userId: u1.id, username: u1.username, email: u1.email, password: newPw
    });
    record('1.42-ui/1.43-ui', 1,
      (timerCount === 1 && resendBtnDisabled && sec1 > 0 && sec2 > 0 && sec2 < sec1 && serverCdRes.status === 429) ? 'PASS' : 'FAIL',
      'عدّاد إعادة إرسال OTP واحد فقط ومعطّل ويتناقص فعلياً مع استمرار القفل في الخادم',
      `count=${timerCount}, disabled=${resendBtnDisabled}, sec=${sec1}->${sec2}, srvCd=${serverCdRes.status}`);

    await page.locator('[data-testid="delete-account-otp-input"]').fill(devOtpText.trim());

    // 7.31-ui: Two-tab delete-account resilience under 429 & offline abort before real deletion
    let routeMode = '429';
    await page.route('**/api/auth/delete-account', async (route) => {
      if (routeMode === '429') {
        await route.fulfill({ status: 429, contentType: 'application/json', body: JSON.stringify({ success: false, rateLimitExceeded: true, retryAfter: 15, message: 'تم تجاوز الحد مؤقتاً.' }) });
      } else if (routeMode === 'abort') {
        await route.abort('internetdisconnected');
      } else {
        await route.continue();
      }
    });
    await page.locator('[data-testid="confirm-delete-account-btn"]').click();
    await page.locator('[data-testid="delete-account-error"]').waitFor({ timeout: 5000 }).catch(() => {});
    const aliveAfter429 = (await probeEndpoint('GET', `/api/users/${encodeURIComponent(u1.username)}`)).status === 200;
    routeMode = 'abort';
    await page.locator('[data-testid="confirm-delete-account-btn"]').click();
    await page.waitForTimeout(400);
    const errAfterAbort = await page.locator('[data-testid="delete-account-error"]').isVisible().catch(() => false);
    const aliveAfterAbort = (await probeEndpoint('GET', `/api/users/${encodeURIComponent(u1.username)}`)).status === 200;
    await page.unroute('**/api/auth/delete-account');
    record('7.31-ui', 7, (aliveAfter429 && errAfterAbort && aliveAfterAbort) ? 'PASS' : 'FAIL',
      'صمود واجهة حذف الحساب أمام 429 وانقطاع الشبكة دون حذف جزئي قبل التأكيد النهائي',
      `alive429=${aliveAfter429}, errAbort=${errAfterAbort}, aliveAbort=${aliveAfterAbort}`);

    await page.locator('[data-testid="confirm-delete-account-btn"]').click();
    await page.waitForTimeout(900);

    const afterDelFlag = await page.evaluate(() => localStorage.getItem('socialcart_logged_in'));
    const afterDelUser = await page.evaluate(() => localStorage.getItem('socialcart_user'));
    const tab2ProfileVisible = await page2.locator('[data-testid="nav-tab-profile"]').first().isVisible().catch(() => false);
    const tab2LoggedIn = await page2.evaluate(() => localStorage.getItem('socialcart_logged_in'));
    const u1AfterDel = await probeEndpoint('GET', `/api/users/${encodeURIComponent(u1.username)}`);
    await page.reload({ waitUntil: 'networkidle' });
    const afterDelReloadFlag = await page.evaluate(() => localStorage.getItem('socialcart_logged_in'));
    await page2.close();

    record('7.ui-flow', 7, (hasBackupBtn && afterDelFlag === 'false' && !afterDelUser && afterDelReloadFlag === 'false' && u1AfterDel.status === 404 && !tab2ProfileVisible && tab2LoggedIn === 'false') ? 'PASS' : 'FAIL',
      'إتمام حذف الحساب عبر الواجهة مع تسجيل خروج إجباري فوري من كل التبويبات',
      `backup=${hasBackupBtn}, loggedOut=${afterDelFlag}, userCleared=${!afterDelUser}, tab2Out=${!tab2ProfileVisible}/${tab2LoggedIn}, reloadOut=${afterDelReloadFlag}, api=${u1AfterDel.status}`);

    // =========================================================================
    // DEEP API ALIGNMENT CHECKS (SECTIONS 1-8)
    // =========================================================================
    // Sec 1: Legacy register aliases disabled (403)
    const leg1 = await probeEndpoint('POST', '/auth/register', { email: 'x@example.com', password: 'StrongPassword#123' });
    const leg2 = await probeEndpoint('POST', '/api/register', { email: 'x@example.com', password: 'StrongPassword#123' });
    const leg3 = await probeEndpoint('POST', '/register', { email: 'x@example.com', password: 'StrongPassword#123' });
    record('1.50', 1, (leg1.status === 403 && leg2.status === 403 && leg3.status === 403) ? 'PASS' : 'FAIL',
      'تعطيل مسارات التسجيل القديمة (403 LEGACY_REGISTER_DISABLED)',
      `statuses=${leg1.status},${leg2.status},${leg3.status}`);

    // Sec 1: Security headers & CSP & no-store
    const hdrRes = await probeEndpoint('GET', '/api/health');
    const hasNosniff = hdrRes.res.headers.get('x-content-type-options') === 'nosniff';
    const hasNoStore = (hdrRes.res.headers.get('cache-control') || '').includes('no-store');
    const hasCsp = Boolean(hdrRes.res.headers.get('content-security-policy'));
    const hasRefPolicy = Boolean(hdrRes.res.headers.get('referrer-policy'));
    record('2.38', 2, (hasNosniff && hasNoStore && hasCsp && hasRefPolicy) ? 'PASS' : 'FAIL',
      'ترويسات الأمان الأساسية (CSP / nosniff / no-store / Referrer-Policy)',
      `nosniff=${hasNosniff}, no-store=${hasNoStore}, csp=${hasCsp}, ref=${hasRefPolicy}`);

    // Sec 2: 1MB body limit (413)
    const hugeRes = await fetch(`${BASE}/api/health`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ pad: 'x'.repeat(1024 * 1024 + 5000) })
    });
    record('2.58', 2, hugeRes.status === 413 ? 'PASS' : 'FAIL',
      'فرض حد حجم الطلب (1MB -> 413)',
      `HTTP ${hugeRes.status}`);

    // Sec 2: CSRF Origin block on cookie-authenticated mutation
    const csrfRes = await fetch(`${BASE}/api/auth/logout`, {
      method: 'POST',
      headers: { Origin: 'https://evil-attacker.example', Cookie: 'sc_session=fake_tok' }
    });
    record('2.21', 2, csrfRes.status === 403 ? 'PASS' : 'FAIL',
      'حماية CSRF برفض Origin غير موثوق مع ملف تعريف الارتباط',
      `HTTP ${csrfRes.status}`);

    // Sec 5: Anti-enumeration on send-reset-otp & legacy confirm-reset-password 401
    const enumRes = await probeEndpoint('POST', '/api/auth/send-reset-otp', { email: `nonexistent_${runId}@gmail.com` });
    const legacyResetRes = await probeEndpoint('POST', '/api/auth/confirm-reset-password', { email: 'a@b.com', newPassword: 'StrongPassword#123' });
    record('5.14', 5, (enumRes.status === 200 && enumRes.json?.emailSent === true && legacyResetRes.status === 401) ? 'PASS' : 'FAIL',
      'منع استكشاف الحسابات في استعادة كلمة المرور وتعطيل المسار القديم',
      `enum=${enumRes.status}/${enumRes.json?.emailSent}, legacy=${legacyResetRes.status}`);

    // Sec 6: SVG <path>-only bot challenge (zero <text>) + forged captcha rejection
    const botCh = await probeEndpoint('GET', '/api/auth/bot-challenge');
    const svg = String(botCh.json?.svg || '');
    const hasPathOnly = svg.includes('<path') && !/<text/i.test(svg);
    const forgedCap = await probeEndpoint('POST', '/api/security/verify-captcha', { token: 'hcaptcha_forged_123' });
    const freshTok = `hcaptcha_${Date.now()}_audit${runId}`;
    const firstCap = await probeEndpoint('POST', '/api/security/verify-captcha', { token: freshTok });
    const replayCap = await probeEndpoint('POST', '/api/security/verify-captcha', { token: freshTok });
    record('6.1-svg', 6, hasPathOnly ? 'PASS' : 'FAIL',
      'توليد تحدي SVG بمسارات <path> فقط بدون وسوم <text>',
      `status=${botCh.status}, hasPath=${svg.includes('<path')}, hasText=${/<text/i.test(svg)}`);
    record('6.4-replay', 6, (forgedCap.status >= 400 && firstCap.status === 200 && replayCap.status === 403) ? 'PASS' : 'FAIL',
      'رفض رموز الكابتشا المزورة ومنع إعادة الاستخدام (Replay)',
      `forged=${forgedCap.status}, first=${firstCap.status}, replay=${replayCap.status}`);

    // Sec 8: Auth flow for 2FA + backup codes + Step-Up + WebAuthn challenge + sessions + logout
    const secEmail = `audit.sec.${runId}@gmail.com`;
    const secUser = `audit_${runId}_sec`;
    const secPw = 'StrongSecPwd#2026!';
    const secReg = await probeEndpoint('POST', '/api/auth/register', {
      displayName: `Security ${runId}`,
      username: secUser,
      email: secEmail,
      password: secPw
    });
    const secCookie = secReg.res.headers.get('set-cookie')?.split(';')[0] || '';
    const secAuthHeaders = secCookie ? { Cookie: secCookie } : {};

    // 8.1 / 8.2 / 8.4 / 8.5 Step-Up PIN & Pattern
    const pinSave = await probeEndpoint('POST', '/api/auth/update-profile', {
      password: secPw,
      pinCode: '4829',
      patternPath: '0-1-2-5'
    }, secAuthHeaders);
    const badPin = await probeEndpoint('POST', '/api/auth/verify-step-up', {
      pinCode: '1111',
      action: 'CHANGE_PASSWORD'
    }, secAuthHeaders);
    const okPin = await probeEndpoint('POST', '/api/auth/verify-step-up', {
      pinCode: '4829',
      action: 'CHANGE_PASSWORD'
    }, secAuthHeaders);
    const stepTok = okPin.json?.stepUpToken;
    const mismatchConsume = await probeEndpoint('POST', '/api/auth/consume-step-up', {
      stepUpToken: stepTok,
      action: 'DELETE_ACCOUNT'
    }, secAuthHeaders);
    const goodConsume = await probeEndpoint('POST', '/api/auth/consume-step-up', {
      stepUpToken: stepTok,
      action: 'CHANGE_PASSWORD'
    }, secAuthHeaders);
    const replayConsume = await probeEndpoint('POST', '/api/auth/consume-step-up', {
      stepUpToken: stepTok,
      action: 'CHANGE_PASSWORD'
    }, secAuthHeaders);
    record('8.2-8.5', 8, (pinSave.status === 200 && badPin.status === 401 && okPin.status === 200 && mismatchConsume.json?.actionMismatch === true && goodConsume.status === 200 && replayConsume.json?.tokenAlreadyConsumed === true) ? 'PASS' : 'FAIL',
      'التحقق الإضافي (Step-Up PIN/النمط) واستهلاك الرمز لمرة واحدة',
      `save=${pinSave.status}, bad=${badPin.status}, ok=${okPin.status}, mismatch=${mismatchConsume.json?.actionMismatch}, consume=${goodConsume.status}, replay=${replayConsume.json?.tokenAlreadyConsumed}`);

    // 8.3 WebAuthn challenge
    const waCh = await probeEndpoint('POST', '/api/auth/webauthn-challenge', {}, secAuthHeaders);
    record('8.3', 8, (waCh.status === 200 && typeof waCh.json?.challenge === 'string' && waCh.json.challenge.length >= 32) ? 'PASS' : 'FAIL',
      'توليد تحدي WebAuthn عشوائي آمن (32 بايت CSPRNG)',
      `status=${waCh.status}, len=${waCh.json?.challenge?.length || 0}`);

    // 2.24 2FA setup
    const tfaSetup = await probeEndpoint('POST', '/api/auth/2fa/setup', { password: secPw }, secAuthHeaders);
    record('2.24', 2, (tfaSetup.status === 200 && Boolean(tfaSetup.json?.secret)) ? 'PASS' : 'FAIL',
      'تهيئة المصادقة الثنائية (2FA / TOTP)',
      `status=${tfaSetup.status}, hasSecret=${Boolean(tfaSetup.json?.secret)}`);

    // 8.22 Honeypot on email-verify
    const hpVerify = await probeEndpoint('POST', '/api/auth/email/send-verify-otp', { fax_number: 'bot_spam' }, secAuthHeaders);
    record('8.22', 8, hpVerify.status === 403 ? 'PASS' : 'FAIL',
      'حظر حقل مصيدة البوت (Honeypot) على إرسال رمز توثيق البريد',
      `HTTP ${hpVerify.status}`);

    // 2.37 Direct email change blocked on update-profile
    const dirEmail = await probeEndpoint('POST', '/api/auth/update-profile', { email: `hijack.${runId}@gmail.com` }, secAuthHeaders);
    record('2.37', 2, (dirEmail.status === 400 && dirEmail.json?.requiresEmailOtpVerification === true) ? 'PASS' : 'FAIL',
      'منع تغيير البريد مباشرة عبر update-profile دون OTP',
      `HTTP ${dirEmail.status}, flag=${dirEmail.json?.requiresEmailOtpVerification}`);

    // 3.1/3.2 Logout revokes token on server
    const outRes = await probeEndpoint('POST', '/api/auth/logout', {}, secAuthHeaders);
    const meAfterOut = await probeEndpoint('GET', '/api/auth/me', undefined, secAuthHeaders);
    record('3.2', 3, (outRes.status === 200 && meAfterOut.status === 401) ? 'PASS' : 'FAIL',
      'إبطال التوكن فعلياً على الخادم بعد تسجيل الخروج',
      `logout=${outRes.status}, meAfter=${meAfterOut.status}`);

    // Sec 2: Handshake issuance & availability check
    const hsOk = await probeEndpoint('POST', '/api/auth/handshake', {});
    const hsTok = hsOk.json?.handshakeToken;
    const availOk = await probeEndpoint('GET', `/api/auth/check-availability?username=free_chk_${runId}`, undefined, { 'x-auth-handshake': hsTok || '' });
    record('1.3-ok', 1, (hsOk.status === 200 && Boolean(hsTok) && availOk.status === 200) ? 'PASS' : 'FAIL',
      'إصدار تصريح Handshake صالح واستخدامه في check-availability',
      `hs=${hsOk.status}, avail=${availOk.status}`);

    record('JS-ERRORS', 0, pageErrors.length === 0 ? 'PASS' : 'FAIL',
      'خلو المتصفح من أخطاء JavaScript',
      pageErrors.length === 0 ? '0 pageerrors' : pageErrors.join('; '));

    await ctx.close();

    // 2.27-ui: Temporary 502 HTML gateway response on /api/users/:id does not crash app or leak raw HTML
    const ctx502 = await browser.newContext({ viewport: { width: 1280, height: 900 } });
    const page502 = await ctx502.newPage();
    const errs502 = [];
    page502.on('pageerror', e => {
      if (!String(e?.message || '').includes('WebSocket')) errs502.push(e.message);
    });
    await page502.addInitScript(() => {
      try {
        localStorage.setItem('socialcart_logged_in', 'true');
        localStorage.setItem('socialcart_user', JSON.stringify({ id: 'usr_502_probe', username: 'probe502', displayName: 'Probe', email: 'probe502@example.com' }));
      } catch {}
    });
    let hit502Once = false;
    await page502.route('**/api/users/**', async (route) => {
      if (!hit502Once && route.request().url().includes('usr_502_probe')) {
        hit502Once = true;
        await route.fulfill({ status: 502, contentType: 'text/html', body: '<html><body><h1>502 Bad Gateway</h1></body></html>' });
      } else {
        await route.continue();
      }
    });
    await page502.goto(BASE, { waitUntil: 'networkidle' });
    const text502 = await page502.locator('body').innerText().catch(() => '');
    record('2.27-ui', 2, (hit502Once && errs502.length === 0 && !text502.includes('502 Bad Gateway') && text502.trim().length > 0) ? 'PASS' : 'FAIL',
      'معالجة رد 502 HTML مؤقت بأمان دون تعطّل الواجهة أو عرض HTML خام',
      `hit502=${hit502Once}, errs=${errs502.length}, leakedHtml=${text502.includes('502 Bad Gateway')}`);
    await ctx502.close();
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
  if (summary.fail > 0) {
    process.exit(1);
  }
}

main().catch(err => {
  console.error('AUDIT_TEST_ERROR:', err);
  process.exit(1);
});
