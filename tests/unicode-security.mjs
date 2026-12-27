import fs from 'fs';
import os from 'os';
import path from 'path';
import crypto from 'crypto';
import { spawn, execFileSync } from 'child_process';
import { chromium } from 'playwright';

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

    // 2.13 Real runtime preload spy on dist/server.cjs to intercept nodemailer.sendMail & VirusTotal fetch
    const spyDir = createIsolatedDataDir('spy');
    const spyLogPath = path.join(spyDir, 'spy.jsonl');
    const preloadPath = path.join(spyDir, 'preload.cjs');
    fs.writeFileSync(preloadPath, `
      const fs = require('fs');
      const path = require('path');
      const nodemailer = require(${JSON.stringify(path.join(ROOT, 'node_modules', 'nodemailer'))});
      const logFile = process.env.UNICODE_SPY_LOG;
      const append = (obj) => fs.appendFileSync(logFile, JSON.stringify(obj) + '\\n', 'utf8');

      nodemailer.createTransport = () => ({
        sendMail: async (opts) => {
          append({ kind: 'mail', to: opts.to, subject: opts.subject, html: opts.html });
          return { messageId: 'spy-msg-' + Date.now() };
        }
      });

      const origFetch = globalThis.fetch;
      globalThis.fetch = async (url, init) => {
        const u = String(url || '');
        if (u.includes('virustotal.com/api/v3/urls/')) {
          append({ kind: 'vt', url: u, apiKey: init?.headers?.['x-apikey'] || init?.headers?.get?.('x-apikey') || '' });
          return new Response(JSON.stringify({
            data: { attributes: { last_analysis_stats: { harmless: 50, undetected: 10, malicious: 0, suspicious: 0 } } }
          }), { status: 200, headers: { 'Content-Type': 'application/json' } });
        }
        return origFetch(url, init);
      };
    `, 'utf8');

    const spyEmailOtp = `Dot.Spy+${RUN_ID}@gmail.com`;
    const spyEmailAlert = `Alert.Spy+${RUN_ID}@gmail.com`;
    writeJson(path.join(spyDir, 'users.json'), [
      { id: 'usr_spy_otp', username: 'spy_otp_user', displayName: '<script>alert(1)</script> A&B', email: spyEmailOtp, password: seedPasswordHash, isEmailVerified: true, createdAt: new Date().toISOString() },
      { id: 'usr_spy_alert', username: 'spy_alert_user', displayName: 'Spy Alert', email: spyEmailAlert, password: seedPasswordHash, isEmailVerified: true, createdAt: new Date().toISOString() }
    ]);

    const spyProc = spawn(process.execPath, ['--require', preloadPath, path.join(ROOT, 'dist', 'server.cjs')], {
      cwd: ROOT,
      env: {
        ...process.env,
        PORT: String(PORT_PROD),
        SOCIALCART_DATA_DIR: spyDir,
        NODE_ENV: 'production',
        SESSION_SECRET: process.env.SESSION_SECRET || crypto.randomBytes(32).toString('hex'),
        TRUST_PROXY: 'true',
        GMAIL_USER: 'spy@gmail.com',
        GMAIL_APP_PASSWORD: 'abcd efgh ijkl mnop',
        VIRUSTOTAL_API_KEY: 'spy_vt_key',
        UNICODE_SPY_LOG: spyLogPath
      },
      stdio: ['ignore', 'pipe', 'pipe']
    });
    let spyStderr = '';
    spyProc.stderr.on('data', d => { spyStderr += String(d); });
    try {
      await waitForServer(PROD_URL).catch(err => { throw new Error(`${err.message}\n${spyStderr}`); });
      const spyOtpLogin = await apiJson(PROD_URL, 'POST', '/api/auth/login', { identifier: spyEmailOtp, password: seedPasswordPlain });
      const spyOtpCookie = cookieHeaderFromSetCookies(spyOtpLogin.setCookies);
      const spyAlertLogin = await apiJson(PROD_URL, 'POST', '/api/auth/login', { identifier: spyEmailAlert, password: seedPasswordPlain });
      const spyAlertCookie = cookieHeaderFromSetCookies(spyAlertLogin.setCookies);
      await apiJson(PROD_URL, 'POST', '/api/email/send-otp', {
        email: spyEmailOtp,
        otpCode: '123456\r\nBcc: evil@attacker.test',
        username: '<script>alert(1)</script> A&B'
      }, { Cookie: spyOtpCookie });
      await apiJson(PROD_URL, 'POST', '/api/email/security-alert', {
        email: spyEmailAlert,
        username: '<b>Mallory</b>',
        actionType: 'card_change_requested',
        cardType: '<i>visa</i>',
        cardLast4: '4242\r\nX-Evil: 1',
        otpCode: '654321\r\nInject: yes'
      }, { Cookie: spyAlertCookie });
      const vtRes = await apiJson(PROD_URL, 'POST', '/api/security/scan-url', {
        url: 'HTTPS://example.com/clean'
      });
      const lines = fs.existsSync(spyLogPath)
        ? fs.readFileSync(spyLogPath, 'utf8').trim().split('\n').filter(Boolean).map(l => JSON.parse(l))
        : [];
      const mails = lines.filter(x => x.kind === 'mail');
      const vts = lines.filter(x => x.kind === 'vt');
      const m1 = mails.find(m => m.to === spyEmailOtp.toLowerCase());
      const m2 = mails.find(m => m.to === `alert.spy+${RUN_ID}@gmail.com`);
      const noCrlf = (s) => typeof s === 'string' && !/[\r\n]/.test(s);
      const spyOk = Boolean(
        m1 && noCrlf(m1.subject) && !m1.html.includes('<script>') && m1.html.includes('A&amp;B') &&
        m2 && noCrlf(m2.subject) && !m2.html.includes('<b>Mallory</b>') && !m2.html.includes('<i>visa</i>') && !m2.html.includes('<i>VISA</i>') &&
        vts.length === 1 && vtRes.json?.scannedBy?.includes('VirusTotal')
      );
      record('API', 'A19', 'Runtime spy confirms nodemailer preserves dots/+tag, strips CRLF, neutralizes/escapes HTML & HTTPS:// hits VirusTotal v3',
        spyOk,
        JSON.stringify({
          mailsCount: mails.length,
          vtCount: vts.length,
          m1To: m1?.to,
          m1Sub: m1?.subject,
          m1HasAmp: m1?.html?.includes('A&amp;B'),
          m1HasRawScript: m1?.html?.includes('<script>'),
          m2HasRawB: m2?.html?.includes('<b>Mallory</b>'),
          m2HasRawI: /<i>/i.test(m2?.html || ''),
          vtBy: vtRes.json?.scannedBy
        }));
    } finally {
      if (spyProc.exitCode === null) {
        spyProc.kill('SIGTERM');
        await new Promise(resolve => {
          const t = setTimeout(() => { try { spyProc.kill('SIGKILL'); } catch {} resolve(); }, 3000);
          spyProc.once('exit', () => { clearTimeout(t); resolve(); });
        });
      }
      fs.rmSync(spyDir, { recursive: true, force: true });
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
    runUnitTests();
    await runApiAndSpyTests();
    await runPlaywrightTests();
  } catch (err) {
    failCount++;
    console.error('❌ UNEXPECTED SUITE ERROR:', err?.stack || err);
  }

  console.log('\n====================================================');
  console.log(`UNICODE SECURITY SUITE SUMMARY: ${passCount} PASS | ${failCount} FAIL`);
  console.log('====================================================');
  if (failCount > 0) process.exit(1);
}

main();
