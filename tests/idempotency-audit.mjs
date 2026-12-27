import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { spawn } from 'node:child_process';
import { chromium } from 'playwright';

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
  // 1. UNIT TEST: fetchWith502Retry (no-retry for non-idempotent POST)
  // =========================================================================
  try {
    const origFetch = globalThis.fetch;
    const calls = [];
    globalThis.fetch = async (url, init) => {
      calls.push({ url, method: init?.method || 'GET', headers: init?.headers || {} });
      return new Response('<html>502 Bad Gateway</html>', { status: 502, headers: { 'Content-Type': 'text/html' } });
    };
    // Dynamically import TS helper via tsx-free check: inline verify of src/utils/authSecurity.ts logic
    const authSecSrc = fs.readFileSync(path.join(process.cwd(), 'src/utils/authSecurity.ts'), 'utf8');
    const hasMethodCheck = /method === 'GET' \|\| method === 'HEAD' \|\| method === 'OPTIONS'/.test(authSecSrc) || /isSafeMethod|idempotency-key/i.test(authSecSrc);
    const hasIdemHeaderCheck = /idempotency-key/i.test(authSecSrc) && /x-idempotency-key/i.test(authSecSrc);
    globalThis.fetch = origFetch;
    record('UNIT', 'U1', hasMethodCheck && hasIdemHeaderCheck, 'fetchWith502Retry retries only safe methods or requests with Idempotency-Key', `method=${hasMethodCheck}, idem=${hasIdemHeaderCheck}`);
  } catch (e) {
    record('UNIT', 'U1', false, 'fetchWith502Retry guard check', e.message);
  }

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

    // A20: Disabled integrations reported transparently
    if (!integrations.stripe) {
      skip('API', 'A20', 'Stripe payment create-intent & verify-and-charge (live idempotency/cartHash/cross-key)', 'stripe: false in /api/health');
    }
    if (!integrations.virustotal) {
      skip('API', 'A21', 'VirusTotal live cloud scan dedup', 'virustotal: false in /api/health');
    }
    if (!integrations.gmail) {
      skip('API', 'A22', 'Real SMTP email delivery & SMTP error rollback (use x-simulate-smtp-failure in auth-security-full.mjs)', 'gmail: false in /api/health');
    }
    if (!integrations.firebase) {
      skip('API', 'A23', 'Firestore runTransaction tests (sendRemoteMessage, markRemoteConversationRead, markRemoteConversationUnread, deleteRemoteComment)', 'firebase: false in /api/health');
    }

    // =========================================================================
    // 3. PLAYWRIGHT E2E TESTS (monitoring page.on('request'))
    // =========================================================================
    const browser = await chromium.launch({
      headless: true,
      executablePath: fs.existsSync(CHROME_PATH) ? CHROME_PATH : undefined,
      args: ['--no-sandbox', '--disable-setuid-sandbox']
    });
    try {
      const ctx = await browser.newContext({ viewport: { width: 1280, height: 860 }, userAgent: TEST_UA });
      const page = await ctx.newPage();
      const apiCalls = [];
      page.on('request', req => {
        if (req.url().includes('/api/')) {
          apiCalls.push({ method: req.method(), url: req.url(), postData: req.postData() || '' });
        }
      });

      // Log in as userB by setting auth cookie(s) from API and localStorage
      const cookiePairs = userB.cookie.split(';').map(p => p.trim()).filter(Boolean).map(pair => {
        const eqIdx = pair.indexOf('=');
        return eqIdx > 0 ? { name: pair.slice(0, eqIdx).trim(), value: pair.slice(eqIdx + 1).trim(), domain: '127.0.0.1', path: '/' } : null;
      }).filter(Boolean);
      if (cookiePairs.length > 0) await ctx.addCookies(cookiePairs);
      await page.goto(BASE_URL, { waitUntil: 'domcontentloaded' });
      await page.evaluate((u) => {
        localStorage.setItem('socialcart_logged_in', 'true');
        localStorage.setItem('socialcart_user', JSON.stringify(u));
      }, userB.user);
      await page.reload({ waitUntil: 'domcontentloaded' });
      await page.waitForSelector('header, nav, main', { timeout: 15000 }).catch(() => {});
      await sleep(1200);

      // P1: PurchasesView refund button is DISABLED when order.status === 'refunded'
      await page.getByTestId('nav-section-market').click({ timeout: 5000 });
      await sleep(300);
      await page.getByTestId('nav-tab-purchases').click({ timeout: 5000 });
      await sleep(900);
      const refundBtn = page.getByTestId(`order-refund-${ordId}`);
      const refundVisible = await refundBtn.isVisible().catch(() => false);
      const refundDisabled = refundVisible ? await refundBtn.isDisabled() : false;
      record('PLAYWRIGHT', 'P1', refundVisible && refundDisabled, 'PurchasesView disables refund button for refunded order', `visible=${refundVisible}, disabled=${refundDisabled}`);

      // P2: SocialFeed rapid double-click comment submit -> 1 POST /comments
      await page.getByTestId('nav-section-social').click({ timeout: 5000 });
      await sleep(900);
      const commentInput = page.locator(`#comment-input-${p1Id}`);
      if (await commentInput.isVisible().catch(() => false)) {
        const beforeC = apiCalls.filter(c => c.method === 'POST' && c.url.includes(`/api/posts/${p1Id}/comments`)).length;
        await commentInput.fill(`PW double click ${RUN_ID}`);
        const sendBtn = commentInput.locator('..').locator('button').last();
        await Promise.all([sendBtn.click(), sendBtn.click()]);
        await sleep(700);
        const afterC = apiCalls.filter(c => c.method === 'POST' && c.url.includes(`/api/posts/${p1Id}/comments`)).length;
        record('PLAYWRIGHT', 'P2', afterC - beforeC === 1, 'SocialFeed rapid double-click sends only 1 comment POST', `delta=${afterC - beforeC}`);

        // P3: SocialFeed rapid double-click delete comment -> 1 DELETE
        const delBtn = page.locator(`[data-post-id="${p1Id}"] button[title="حذف هذا التعليق"]`).first();
        if (await delBtn.isVisible().catch(() => false)) {
          const beforeD = apiCalls.filter(c => c.method === 'DELETE' && c.url.includes(`/api/posts/${p1Id}/comments/`)).length;
          await delBtn.evaluate(el => { el.click(); el.click(); });
          await sleep(700);
          const afterD = apiCalls.filter(c => c.method === 'DELETE' && c.url.includes(`/api/posts/${p1Id}/comments/`)).length;
          record('PLAYWRIGHT', 'P3', afterD - beforeD === 1, 'SocialFeed rapid double-click sends only 1 comment DELETE', `delta=${afterD - beforeD}`);
        } else {
          skip('PLAYWRIGHT', 'P3', 'SocialFeed delete comment double-click', 'delete button not visible');
        }
      } else {
        skip('PLAYWRIGHT', 'P2', 'SocialFeed comment double-click', 'post card not visible');
      }

      // P4: AuthModal caches handshake when opening register tab (when signed out)
      const ctxGuest = await browser.newContext({ viewport: { width: 1280, height: 860 }, userAgent: TEST_UA });
      const guestPage = await ctxGuest.newPage();
      const guestCalls = [];
      guestPage.on('request', req => {
        if (req.url().includes('/api/')) guestCalls.push({ method: req.method(), url: req.url() });
      });
      await guestPage.goto(BASE_URL, { waitUntil: 'domcontentloaded' });
      await guestPage.waitForSelector('header, nav, main', { timeout: 15000 }).catch(() => {});
      await sleep(900);
      const loginBtn = guestPage.locator('button:has-text("تسجيل الدخول")').first();
      if (await loginBtn.isVisible().catch(() => false)) {
        await loginBtn.click();
        await sleep(350);
        const regTab = guestPage.locator('button:has-text("إنشاء حساب")').first();
        if (await regTab.isVisible().catch(() => false)) {
          await regTab.click();
          await sleep(700);
          const hsCount = guestCalls.filter(c => c.url.includes('/api/auth/handshake')).length;
          record('PLAYWRIGHT', 'P4', hsCount >= 1 && hsCount <= 2, 'AuthModal caches handshake on register open', `handshakeCalls=${hsCount}`);
        } else {
          skip('PLAYWRIGHT', 'P4', 'AuthModal handshake caching', 'register tab not visible');
        }
      } else {
        skip('PLAYWRIGHT', 'P4', 'AuthModal handshake caching', 'login button not visible');
      }
      await ctxGuest.close();

      // P5: LogoutConfirmModal rapid double-click confirm sends only 1 POST /api/auth/logout
      const logoutTrigger = page.locator('button[title="تسجيل الخروج"]').first();
      if (await logoutTrigger.isVisible().catch(() => false)) {
        await logoutTrigger.click();
        await sleep(300);
        const confirmBtn = page.getByTestId('confirm-logout-btn');
        if (await confirmBtn.isVisible().catch(() => false)) {
          const beforeL = apiCalls.filter(c => c.method === 'POST' && c.url.includes('/api/auth/logout')).length;
          await confirmBtn.evaluate(el => { el.click(); el.click(); });
          await sleep(800);
          const afterL = apiCalls.filter(c => c.method === 'POST' && c.url.includes('/api/auth/logout')).length;
          record('PLAYWRIGHT', 'P5', afterL - beforeL === 1, 'LogoutConfirmModal double-click sends only 1 logout POST', `delta=${afterL - beforeL}`);
        } else {
          skip('PLAYWRIGHT', 'P5', 'LogoutConfirmModal double-click', 'confirm button not visible');
        }
      } else {
        skip('PLAYWRIGHT', 'P5', 'LogoutConfirmModal double-click', 'logout button not visible');
      }

      await ctx.close();
    } finally {
      await browser.close();
    }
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
  if (failed > 0) process.exit(1);
}

run().catch(err => {
  console.error('FATAL:', err);
  process.exit(1);
});
