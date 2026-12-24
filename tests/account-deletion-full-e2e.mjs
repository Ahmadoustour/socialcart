import { chromium } from 'playwright';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';

const PORT = Number(process.env.DEL_E2E_PORT) || 3250;
const BASE_URL = `http://127.0.0.1:${PORT}`;
const DIST_SERVER = path.join(process.cwd(), 'dist', 'server.cjs');
const DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'socialcart-del-e2e-'));
const TEST_SECRET = `del_e2e_${crypto.randomBytes(12).toString('hex')}`;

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

const USE_COLOR = !process.env.NO_COLOR;
const ANSI = {
  green: (s) => (USE_COLOR ? `\x1b[32m${s}\x1b[0m` : String(s)),
  red: (s) => (USE_COLOR ? `\x1b[31m${s}\x1b[0m` : String(s)),
  cyan: (s) => (USE_COLOR ? `\x1b[36m${s}\x1b[0m` : String(s)),
  boldGreen: (s) => (USE_COLOR ? `\x1b[1;32m${s}\x1b[0m` : String(s)),
  boldRed: (s) => (USE_COLOR ? `\x1b[1;31m${s}\x1b[0m` : String(s))
};

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const results = [];

function record(id, ok, name, detail = '') {
  results.push({ id, status: ok ? 'PASS' : 'FAIL', name, detail });
  const tag = ok ? ANSI.green('✅ [PASS]') : ANSI.red('❌ [FAIL]');
  console.log(`${tag} ${id} ${name}${detail ? ` — ${detail}` : ''}`);
}

function writeCleanDataDir() {
  if (!fs.existsSync(DATA_DIR)) fs.mkdirSync(DATA_DIR, { recursive: true });
  for (const f of ['users.json', 'revoked_users.json', 'posts.json', 'products.json', 'orders.json', 'conversations.json']) {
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

async function waitForHealth(baseUrl, timeoutMs = 25000) {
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

function startServerInstance() {
  if (!fs.existsSync(DIST_SERVER)) {
    throw new Error(`Built server not found at ${DIST_SERVER}. Run "npm run build" first.`);
  }
  const child = spawn('node', [DIST_SERVER], {
    env: {
      ...process.env,
      PORT: String(PORT),
      NODE_ENV: 'development',
      TRUST_PROXY: 'true',
      SOCIALCART_DATA_DIR: DATA_DIR,
      LIVE_TEST_BOT_SECRET: TEST_SECRET,
      GMAIL_USER: '',
      GMAIL_APP_PASSWORD: '',
      RESEND_API_KEY: '',
      STRIPE_SECRET_KEY: '',
      TURNSTILE_SECRET_KEY: '',
      TURNSTILE_SITE_KEY: ''
    },
    stdio: ['ignore', 'pipe', 'pipe']
  });
  let logs = '';
  child.stdout.on('data', (d) => { logs += d.toString(); });
  child.stderr.on('data', (d) => { logs += d.toString(); });
  return {
    base: BASE_URL,
    getLogs: () => logs,
    stop: async () => {
      if (child.exitCode !== null) return;
      child.kill('SIGTERM');
      await new Promise((resolve) => {
        const t = setTimeout(() => { try { child.kill('SIGKILL'); } catch {} resolve(); }, 4000);
        child.once('exit', () => { clearTimeout(t); resolve(); });
      });
    }
  };
}

function extractCookie(res, name) {
  const rawList = typeof res.headers.getSetCookie === 'function'
    ? res.headers.getSetCookie()
    : (res.headers.get('set-cookie') ? [res.headers.get('set-cookie')] : []);
  for (const raw of rawList) {
    const m = raw.match(new RegExp(`(?:^|,\\s*)${name}=([^;]+)`));
    if (m) return `${name}=${m[1]}`;
  }
  return '';
}

function extractCookieValue(cookieStr) {
  const idx = cookieStr.indexOf('=');
  return idx >= 0 ? cookieStr.slice(idx + 1) : cookieStr;
}

async function req(method, endpoint, body = undefined, headers = {}) {
  const res = await fetch(`${BASE_URL}${endpoint}`, {
    method,
    headers: {
      ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}),
      'User-Agent': 'Mozilla/5.0 SocialCartDelE2E/1.0',
      ...headers
    },
    ...(body !== undefined ? { body: JSON.stringify(body) } : {})
  });
  const text = await res.text();
  let json = null;
  try { json = JSON.parse(text); } catch {}
  return { res, status: res.status, text, json };
}

async function registerApiUser(u) {
  const res = await req('POST', '/api/users', u, {
    'x-live-test-secret': TEST_SECRET
  });
  const createdUser = res.json?.user || res.json;
  if ((res.status !== 200 && res.status !== 201) || !createdUser?.id) {
    throw new Error(`Failed to register ${u.username}: ${res.status} ${res.text}`);
  }
  const loginRes = await req('POST', '/api/auth/login', {
    identifier: u.email || u.username,
    password: u.password
  }, {
    'x-live-test-secret': TEST_SECRET
  });
  if (loginRes.status !== 200) {
    throw new Error(`Failed to login ${u.username} after registration: ${loginRes.status} ${loginRes.text}`);
  }
  return {
    ...loginRes,
    cookie: extractCookie(loginRes.res, 'sc_session'),
    keyring: extractCookie(loginRes.res, 'sc_keyring'),
    user: loginRes.json?.user || createdUser
  };
}

async function setSessionInContext(context, sessionCookie, user) {
  const cookieVal = extractCookieValue(sessionCookie);
  await context.addCookies([
    {
      name: 'sc_session',
      value: cookieVal,
      url: BASE_URL,
      httpOnly: true,
      sameSite: 'Lax'
    }
  ]);
  await context.addInitScript((u) => {
    try {
      Object.defineProperty(navigator, 'webdriver', { get: () => false, configurable: true });
      if (!localStorage.getItem('socialcart_user')) {
        localStorage.setItem('socialcart_logged_in', 'true');
        localStorage.setItem('socialcart_user', JSON.stringify(u));
      }
    } catch {}
  }, user);
}

async function openTabAndSyncUser(page, user, seedExtraLocalStorage = null) {
  await page.goto(BASE_URL, { waitUntil: 'domcontentloaded' });
  await page.evaluate(({ u, extra }) => {
    localStorage.setItem('socialcart_logged_in', 'true');
    localStorage.setItem('socialcart_user', JSON.stringify(u));
    if (extra) {
      for (const [k, v] of Object.entries(extra)) {
        localStorage.setItem(k, typeof v === 'string' ? v : JSON.stringify(v));
      }
    }
  }, { u: user, extra: seedExtraLocalStorage });
  await page.reload({ waitUntil: 'domcontentloaded' });
  await page.locator('[data-testid="nav-section-social"]').waitFor({ state: 'visible', timeout: 15000 });
  await page.waitForTimeout(1000);
}

async function countOccurrences(page, text) {
  return page.evaluate((needle) => {
    const bodyText = document.body?.innerText || '';
    if (!needle) return 0;
    return bodyText.split(needle).length - 1;
  }, text);
}

async function main() {
  writeCleanDataDir();

  const runId = crypto.randomBytes(4).toString('hex');
  const unameA = `dela_${runId}`;
  const emailA1 = `dela_old_${runId}@gmail.com`;
  const emailA2 = `dela_new_${runId}@gmail.com`;
  const passA = 'DelA#StrongPass1';
  const passA2 = 'DelA2#StrongPass1';

  const unameB = `delb_${runId}`;
  const emailB = `delb_${runId}@gmail.com`;
  const passB = 'DelB#StrongPass1';

  const unameC = `delc_${runId}`;
  const emailC = `delc_${runId}@gmail.com`;
  const passC = 'DelC#StrongPass1';

  const statePath = path.join(DATA_DIR, 'auth_security_state.json');

  let server = startServerInstance();
  let browser = null;

  try {
    await waitForHealth(server.base);
    console.log(ANSI.cyan(`🚀 Isolated E2E server started at ${BASE_URL} (runId=${runId})`));

    // 1. Register A, B, C
    const userA = await registerApiUser({ displayName: 'Account Alpha', username: unameA, email: emailA1, password: passA });
    const userB = await registerApiUser({ displayName: 'Account Bravo', username: unameB, email: emailB, password: passB });
    const userC = await registerApiUser({ displayName: 'Account Charlie', username: unameC, email: emailC, password: passC });

    // 1b. Change A's email from E1 -> E2 so E1 is recorded inside retiredEmailsStore pointing to A.id
    const reqEmailChg = await req('POST', '/api/auth/change-email/request-otp', {
      newEmail: emailA2,
      password: passA
    }, { Cookie: userA.cookie, 'x-live-test-secret': TEST_SECRET, 'x-skip-otp-cooldown': '1' });
    let activeEmailA = emailA1;
    let emailRetiredVerified = false;
    if (reqEmailChg.status === 200 && reqEmailChg.json?.devPreviewCode) {
      const confEmailChg = await req('POST', '/api/auth/change-email/confirm', {
        newEmail: emailA2,
        otpCode: reqEmailChg.json.devPreviewCode
      }, { Cookie: userA.cookie });
      if (confEmailChg.status === 200) {
        activeEmailA = emailA2;
        const stAfterChg = JSON.parse(fs.readFileSync(statePath, 'utf8'));
        emailRetiredVerified = stAfterChg.retiredEmails?.[emailA1] === userA.user.id;
      }
    }
    record('1.retired-email-setup', emailRetiredVerified, 'تغيير بريد A من E1 إلى E2 وتسجيل E1 في قائمة البريد المتقاعد', `status=${reqEmailChg.status}, activeEmail=${activeEmailA}, retired=${emailRetiredVerified}`);

    // 1c. Seed ALL user activities for A, B, C
    const nowIso = new Date().toISOString();
    const postAId = `post_e2e_a_${runId}`;
    const postBId = `post_e2e_b_${runId}`;
    const cmtAOnBId = `cmt_e2e_a_${runId}`;
    const cmtBOnBId = `cmt_e2e_b_${runId}`;
    const prodAId = `prod_e2e_a_${runId}`;
    const prodBId = `prod_e2e_b_${runId}`;
    const revAOnBId = `rev_e2e_a_${runId}`;
    const revCOnBId = `rev_e2e_c_${runId}`;
    const ordBFromAId = `ord_e2e_ba_${runId}`;
    const ordAFromBId = `ord_e2e_ab_${runId}`;
    const convSocialId = `conv_e2e_soc_${runId}`;
    const convMarketId = `conv_e2e_mkt_${runId}`;

    await req('POST', '/api/posts', {
      id: postAId,
      userId: userA.user.id,
      author: { id: userA.user.id, username: unameA, displayName: 'Account Alpha', avatar: '' },
      title: `ALPHA_POST_${runId}`,
      description: `منشور من A للاختبار ${runId}`,
      category: 'general',
      media: [],
      createdAt: nowIso,
      comments: [],
      likedUserIds: [userA.user.id, userB.user.id],
      likesCount: 2
    });

    await req('POST', '/api/posts', {
      id: postBId,
      userId: userB.user.id,
      author: { id: userB.user.id, username: unameB, displayName: 'Account Bravo', avatar: '' },
      title: `BRAVO_POST_${runId}`,
      description: `منشور من B يجب أن يبقى ${runId}`,
      category: 'general',
      media: [],
      createdAt: nowIso,
      comments: [
        { id: cmtAOnBId, userId: userA.user.id, username: unameA, text: `ALPHA_COMMENT_${runId}`, createdAt: nowIso },
        { id: cmtBOnBId, userId: userB.user.id, username: unameB, text: `BRAVO_COMMENT_${runId}`, createdAt: nowIso }
      ],
      likedUserIds: [userA.user.id, userB.user.id],
      likesCount: 2
    });

    await req('POST', '/api/products', {
      id: prodAId,
      sellerId: userA.user.id,
      seller: { username: unameA, displayName: 'Account Alpha', avatar: '', rating: 5, reviewsCount: 0, totalSales: 1, isVerified: true },
      title: `ALPHA_PRODUCT_${runId}`,
      description: 'منتج من الحساب المحذوف',
      category: 'قوالب برمجية',
      price: 20,
      media: [],
      fileUrl: 'https://example.com/a.zip',
      salesCount: 1,
      reviews: [],
      likedUserIds: [userA.user.id, userB.user.id],
      likesCount: 2,
      createdAt: nowIso
    });

    await req('POST', '/api/products', {
      id: prodBId,
      sellerId: userB.user.id,
      seller: { username: unameB, displayName: 'Account Bravo', avatar: '', rating: 3, reviewsCount: 2, totalSales: 1, isVerified: true },
      title: `BRAVO_PRODUCT_${runId}`,
      description: 'منتج من B يجب أن يبقى',
      category: 'قوالب برمجية',
      price: 30,
      media: [],
      fileUrl: 'https://example.com/b.zip',
      salesCount: 1,
      reviews: [
        { id: revAOnBId, buyerId: userA.user.id, buyerUsername: unameA, rating: 1, comment: `ALPHA_REVIEW_${runId}`, date: nowIso, productTitle: `BRAVO_PRODUCT_${runId}` },
        { id: revCOnBId, buyerId: userC.user.id, buyerUsername: unameC, rating: 5, comment: `CHARLIE_REVIEW_${runId}`, date: nowIso, productTitle: `BRAVO_PRODUCT_${runId}` }
      ],
      likedUserIds: [userA.user.id, userB.user.id],
      likesCount: 2,
      createdAt: nowIso
    });

    // B's cart contains BOTH A's product (must vanish!) and B's product (must remain!)
    await req('POST', '/api/cart', {
      userId: userB.user.id,
      items: [
        { product: { id: prodAId, title: `ALPHA_PRODUCT_${runId}`, price: 20, sellerId: userA.user.id, seller: { username: unameA, displayName: 'Account Alpha' }, media: [] }, quantity: 1 },
        { product: { id: prodBId, title: `BRAVO_PRODUCT_${runId}`, price: 30, sellerId: userB.user.id, seller: { username: unameB, displayName: 'Account Bravo' }, media: [] }, quantity: 2 }
      ]
    });
    // A's own cart
    await req('POST', '/api/cart', {
      userId: userA.user.id,
      items: [
        { product: { id: prodBId, title: `BRAVO_PRODUCT_${runId}`, price: 30, sellerId: userB.user.id, seller: { username: unameB, displayName: 'Account Bravo' }, media: [] }, quantity: 1 }
      ]
    });
    // C's own cart (must stay untouched after deleting A)
    await req('POST', '/api/cart', {
      userId: userC.user.id,
      items: [
        { product: { id: prodBId, title: `BRAVO_PRODUCT_${runId}`, price: 30, sellerId: userB.user.id, seller: { username: unameB, displayName: 'Account Bravo' }, media: [] }, quantity: 1 }
      ]
    });

    // Orders: B buys A's product AND A buys B's product
    await req('POST', '/api/orders', [
      {
        id: ordBFromAId,
        productId: prodAId,
        productTitle: `ALPHA_PRODUCT_${runId}`,
        productImage: 'https://images.unsplash.com/photo-1551288049-bebda4e38f71?w=400&auto=format&fit=crop&q=60',
        category: 'قوالب برمجية',
        sellerId: userA.user.id,
        sellerUsername: unameA,
        sellerDisplayName: 'Account Alpha',
        buyerId: userB.user.id,
        buyerUsername: unameB,
        buyerDisplayName: 'Account Bravo',
        buyerEmail: emailB,
        unitPrice: 20,
        quantity: 1,
        totalPaid: 20,
        purchasedAt: nowIso,
        downloadUrl: 'https://example.com/a.zip',
        isEscrowReleased: false,
        escrowReleaseDate: 'متبقي 14 يوماً بحماية الضمان Escrow',
        status: 'completed',
        hasRatedSeller: false
      },
      {
        id: ordAFromBId,
        productId: prodBId,
        productTitle: `BRAVO_PRODUCT_${runId}`,
        productImage: 'https://images.unsplash.com/photo-1551288049-bebda4e38f71?w=400&auto=format&fit=crop&q=60',
        category: 'قوالب برمجية',
        sellerId: userB.user.id,
        sellerUsername: unameB,
        sellerDisplayName: 'Account Bravo',
        buyerId: userA.user.id,
        buyerUsername: unameA,
        buyerDisplayName: 'Account Alpha',
        buyerEmail: activeEmailA,
        unitPrice: 30,
        quantity: 1,
        totalPaid: 30,
        purchasedAt: nowIso,
        downloadUrl: 'https://example.com/b.zip',
        isEscrowReleased: false,
        escrowReleaseDate: 'متبقي 14 يوماً بحماية الضمان Escrow',
        status: 'completed',
        hasRatedSeller: false
      }
    ]);

    // Social & Market conversations between A and B
    await req('POST', '/api/conversations', {
      id: convSocialId,
      type: 'social',
      userId: userA.user.id,
      creatorId: userA.user.id,
      creatorUsername: unameA,
      creatorDisplayName: 'Account Alpha',
      creatorAvatar: '',
      participantId: userB.user.id,
      participantUsername: unameB,
      participantDisplayName: 'Account Bravo',
      participantAvatar: '',
      isVerified: true,
      lastMessage: `SOC_MSG_FROM_B_${runId}`,
      lastMessageTime: nowIso,
      unreadCount: 0,
      unreadCountBy: { [unameA]: 0, [unameB]: 0 },
      unreadCountById: { [userA.user.id]: 0, [userB.user.id]: 0 },
      messages: [
        { id: `m_soc_a_${runId}`, senderId: userA.user.id, senderUsername: unameA, text: `SOC_MSG_FROM_A_${runId}`, createdAt: nowIso, readBy: [unameA, unameB], readByIds: [userA.user.id, userB.user.id] },
        { id: `m_soc_b_${runId}`, senderId: userB.user.id, senderUsername: unameB, text: `SOC_MSG_FROM_B_${runId}`, createdAt: new Date(Date.now() + 1000).toISOString(), readBy: [unameA, unameB], readByIds: [userA.user.id, userB.user.id] }
      ]
    });
    await req('POST', '/api/conversations', {
      id: convMarketId,
      type: 'market',
      relatedProductTitle: `ALPHA_PRODUCT_${runId}`,
      userId: userB.user.id,
      creatorId: userB.user.id,
      creatorUsername: unameB,
      creatorDisplayName: 'Account Bravo',
      creatorAvatar: '',
      participantId: userA.user.id,
      participantUsername: unameA,
      participantDisplayName: 'Account Alpha',
      participantAvatar: '',
      isVerified: true,
      lastMessage: `MKT_MSG_FROM_A_${runId}`,
      lastMessageTime: nowIso,
      unreadCount: 0,
      unreadCountBy: { [unameA]: 0, [unameB]: 0 },
      unreadCountById: { [userA.user.id]: 0, [userB.user.id]: 0 },
      messages: [
        { id: `m_mkt_b_${runId}`, senderId: userB.user.id, senderUsername: unameB, text: `MKT_MSG_FROM_B_${runId}`, createdAt: nowIso, readBy: [unameA, unameB], readByIds: [userA.user.id, userB.user.id] },
        { id: `m_mkt_a_${runId}`, senderId: userA.user.id, senderUsername: unameA, text: `MKT_MSG_FROM_A_${runId}`, createdAt: new Date(Date.now() + 1000).toISOString(), readBy: [unameA, unameB], readByIds: [userA.user.id, userB.user.id] }
      ]
    });

    // Seed pending OTPs (verify, reset, email-change) keyed by userId AND canonicalEmail
    // Shift A's email-change OTP lastSentAt back 120s so we can immediately request delete OTP without sleeping 60s,
    // while keeping the otpRates record in place to verify it gets purged on deletion.
    const stSeed = JSON.parse(fs.readFileSync(statePath, 'utf8'));
    if (stSeed.otpRates && typeof stSeed.otpRates === 'object') {
      for (const [rk, rv] of Object.entries(stSeed.otpRates)) {
        if (rv && (rk.includes(userA.user.id) || rk.includes(activeEmailA))) {
          rv.lastSentAt = Date.now() - 120000;
          if (Array.isArray(rv.timestamps)) {
            rv.timestamps = rv.timestamps.map(t => t - 120000);
          }
        }
      }
    }
    stSeed.pendingVerifyOtps = stSeed.pendingVerifyOtps || {};
    stSeed.pendingVerifyOtps[userA.user.id] = { code: '111222', userId: userA.user.id, email: activeEmailA, canonicalEmail: activeEmailA, createdAt: Date.now(), expiresAt: Date.now() + 600000, attempts: 0 };
    stSeed.pendingVerifyOtps[activeEmailA] = { code: '111222', userId: userA.user.id, email: activeEmailA, canonicalEmail: activeEmailA, createdAt: Date.now(), expiresAt: Date.now() + 600000, attempts: 0 };
    stSeed.pendingResetOtps = stSeed.pendingResetOtps || {};
    stSeed.pendingResetOtps[userA.user.id] = { code: '333444', userId: userA.user.id, email: activeEmailA, canonicalEmail: activeEmailA, createdAt: Date.now(), expiresAt: Date.now() + 600000, attempts: 0 };
    stSeed.pendingResetOtps[activeEmailA] = { code: '333444', userId: userA.user.id, email: activeEmailA, canonicalEmail: activeEmailA, createdAt: Date.now(), expiresAt: Date.now() + 600000, attempts: 0 };
    stSeed.pendingEmailChanges = stSeed.pendingEmailChanges || {};
    stSeed.pendingEmailChanges[userA.user.id] = { code: '555666', userId: userA.user.id, email: activeEmailA, pendingNewEmail: `pending_${runId}@gmail.com`, canonicalEmail: `pending_${runId}@gmail.com`, createdAt: Date.now(), expiresAt: Date.now() + 600000, attempts: 0 };
    stSeed.pendingRegistrations = stSeed.pendingRegistrations || {};
    stSeed.pendingRegistrations[activeEmailA] = { code: '777888', userId: userA.user.id, email: activeEmailA, canonicalEmail: activeEmailA, createdAt: Date.now(), expiresAt: Date.now() + 600000, attempts: 0 };
    stSeed.otpRates = stSeed.otpRates || {};
    stSeed.otpRates[`verify:${activeEmailA}`] = { timestamps: [Date.now() - 120000], lastSentAt: Date.now() - 120000 };
    stSeed.otpRates[`chgemail:${emailA1}`] = { timestamps: [Date.now() - 120000], lastSentAt: Date.now() - 120000 };
    stSeed.throttles = stSeed.throttles || {};
    stSeed.throttles[`login_acct:${unameA}`] = { count: 2, lastAttemptAt: Date.now(), lockedUntil: 0 };
    stSeed.throttles[`login_pair:${activeEmailA}:127.0.0.1`] = { count: 2, lastAttemptAt: Date.now(), lockedUntil: 0 };
    stSeed.throttles[`prof_pwd:${userA.user.id}:127.0.0.1`] = { count: 2, lastAttemptAt: Date.now(), lockedUntil: 0 };
    stSeed.throttles[`reg_otp:${emailA1}:127.0.0.1`] = { count: 2, lastAttemptAt: Date.now(), lockedUntil: 0 };
    fs.writeFileSync(statePath, JSON.stringify(stSeed, null, 2), 'utf8');

    // Restart server so in-memory OTP/throttle maps load seeded entries cleanly
    await server.stop();
    server = startServerInstance();
    await waitForHealth(server.base);

    // Populate live in-memory lastOtpSentTimes for A's active AND retired emails (otp: and sec-otp: prefixes)
    await req('POST', '/api/email/send-otp', { email: activeEmailA, username: unameA });
    await req('POST', '/api/email/send-otp', { email: emailA1, username: unameA });
    await req('POST', '/api/email/security-alert', { email: activeEmailA, username: unameA, actionType: 'card_change_requested', otpCode: '123456' });
    const preDelCdActive = await req('POST', '/api/email/send-otp', { email: activeEmailA, username: unameA });
    const preDelCdSec = await req('POST', '/api/email/security-alert', { email: activeEmailA, username: unameA, actionType: 'card_change_requested', otpCode: '123456' });
    record('1.last-otp-cooldown-seeded', preDelCdActive.status === 429 && preDelCdSec.status === 429,
      'تأكيد تفعيل عدّاد التبريد (lastOtpSentTimes) لبريد A قبل الحذف',
      `otp=${preDelCdActive.status}, secOtp=${preDelCdSec.status}`);

    // Issue live stepUpTokens for A before deletion:
    // - CHANGE_PASSWORD token must be purged & rejected AFTER deletion
    // - DELETE_ACCOUNT token authorizes deleting A since PIN is enabled
    let preDelStepUpToken = '';
    let deleteStepUpToken = '';
    const setPinRes = await req('POST', '/api/auth/update-profile', {
      userId: userA.user.id,
      currentPassword: passA,
      pinCode: '2580'
    }, { Cookie: userA.cookie });
    if (setPinRes.status === 200) {
      const suRes = await req('POST', '/api/auth/verify-step-up', {
        userId: userA.user.id,
        action: 'CHANGE_PASSWORD',
        pinCode: '2580'
      }, { Cookie: userA.cookie });
      preDelStepUpToken = suRes.json?.stepUpToken || '';
      const delSuRes = await req('POST', '/api/auth/verify-step-up', {
        userId: userA.user.id,
        action: 'DELETE_ACCOUNT',
        pinCode: '2580'
      }, { Cookie: userA.cookie });
      deleteStepUpToken = delSuRes.json?.stepUpToken || '';
    }
    record('1.step-up-token-seeded', Boolean(preDelStepUpToken && deleteStepUpToken),
      'إصدار رموز تحقق إضافي (stepUpToken) حية لحساب A قبل الحذف',
      `setPin=${setPinRes.status}, hasPwToken=${Boolean(preDelStepUpToken)}, hasDelToken=${Boolean(deleteStepUpToken)}`);

    // 2. Launch REAL headless Chromium with separate contexts for A (2 tabs!), B, C, and A2
    const executablePath = resolveExecutablePath();
    browser = await chromium.launch({
      headless: true,
      ...(executablePath ? { executablePath } : {})
    });

    const ctxA = await browser.newContext({ viewport: { width: 1280, height: 800 } });
    const ctxB = await browser.newContext({ viewport: { width: 1280, height: 800 } });
    const ctxC = await browser.newContext({ viewport: { width: 1280, height: 800 } });

    await setSessionInContext(ctxA, userA.cookie, { ...userA.user, email: activeEmailA });
    await setSessionInContext(ctxB, userB.cookie, userB.user);
    await setSessionInContext(ctxC, userC.cookie, userC.user);

    const pageA1 = await ctxA.newPage();
    const pageA2 = await ctxA.newPage();
    const pageB = await ctxB.newPage();
    const pageC = await ctxC.newPage();

    const safeIdA = userA.user.id.toLowerCase().replace(/[^a-z0-9_]/g, '_');
    const safeIdB = userB.user.id.toLowerCase().replace(/[^a-z0-9_]/g, '_');
    await openTabAndSyncUser(pageA1, { ...userA.user, email: activeEmailA }, {
      [`socialcart_cart_${safeIdA}`]: [{ product: { id: prodBId }, quantity: 1 }],
      [`socialcart_orders_${safeIdA}`]: [{ id: ordAFromBId, buyerId: userA.user.id }],
      [`socialcart_conversations_${safeIdA}`]: [{ id: convSocialId }],
      [`socialcart_notifications_${safeIdA}`]: [{ id: 'n1', text: 'test' }],
      [`socialcart_deleted_convs_${safeIdA}`]: ['old_conv'],
      [`socialcart_draft_${safeIdA}`]: 'draft text',
      'socialcart_shared_conversations_pool': [{ id: convSocialId, creatorId: userA.user.id, participantId: userB.user.id }],
      'socialcart_registered_users': [{ id: userA.user.id, username: unameA, email: activeEmailA }, { id: userB.user.id, username: unameB, email: emailB }],
      'sc_cd_reg_otp_resend': String(Date.now() + 60000),
      'sc_fail_user_test': '3'
    });
    await openTabAndSyncUser(pageA2, { ...userA.user, email: activeEmailA });
    await openTabAndSyncUser(pageB, userB.user);
    await openTabAndSyncUser(pageC, userC.user);

    // Warm B's UI across Feed, Market, Cart, Purchases, Messages BEFORE deletion so B has stale localStorage caches!
    const bPreHasPostA = await pageB.locator(`[data-post-id="${postAId}"]`).count() > 0;
    await pageB.locator('[data-testid="nav-section-market"]').click();
    await pageB.waitForTimeout(400);
    const bPreHasProdA = await pageB.locator(`[data-testid="product-card-${prodAId}"]`).count() > 0;
    await pageB.locator('[data-testid="nav-tab-cart"]').click();
    await pageB.waitForTimeout(400);
    const bPreCartHasProdA = await pageB.locator(`[data-testid="cart-item-${prodAId}"]`).count() > 0;
    await pageB.locator('[data-testid="nav-tab-purchases"]').click();
    await pageB.waitForTimeout(400);
    const bPreHasOrdBA = await pageB.locator(`[data-testid="order-card-${ordBFromAId}"]`).count() > 0;
    await pageB.locator('[data-testid="nav-tab-market-messages"]').click();
    await pageB.waitForTimeout(400);
    const bPreHasMktConv = await pageB.locator(`[data-testid="conv-card-${convMarketId}"]`).count() > 0;
    await pageB.locator('[data-testid="nav-section-social"]').click();
    await pageB.locator('[data-testid="nav-tab-social-messages"]').click();
    await pageB.waitForTimeout(400);
    const bPreHasSocConv = await pageB.locator(`[data-testid="conv-card-${convSocialId}"]`).count() > 0;

    const bPreStorage = await pageB.evaluate((sId) => ({
      posts: Boolean(localStorage.getItem('socialcart_posts')),
      products: Boolean(localStorage.getItem('socialcart_products')),
      cart: Boolean(localStorage.getItem(`socialcart_cart_${sId}`)),
      orders: Boolean(localStorage.getItem(`socialcart_orders_${sId}`)),
      convs: Boolean(localStorage.getItem(`socialcart_conversations_${sId}`))
    }), safeIdB);

    record('1.pre-delete-b-loaded',
      bPreHasPostA && bPreHasProdA && bPreCartHasProdA && bPreHasOrdBA && bPreHasMktConv && bPreHasSocConv &&
      bPreStorage.posts && bPreStorage.products && bPreStorage.cart && bPreStorage.orders && bPreStorage.convs,
      'تحقق من ظهور كل بيانات A داخل متصفح B وتخزينها في localStorage قبل الحذف',
      `dom=${bPreHasPostA}/${bPreHasProdA}/${bPreCartHasProdA}/${bPreHasOrdBA}/${bPreHasMktConv}/${bPreHasSocConv}, ls=${JSON.stringify(bPreStorage)}`);

    // 3. Delete Account A (using secondary keyring cookie of C so C remains active!)
    const issueDelStepUp = async () => {
      const r = await req('POST', '/api/auth/verify-step-up', {
        userId: userA.user.id,
        action: 'DELETE_ACCOUNT',
        pinCode: '2580'
      }, { Cookie: userA.cookie });
      return r.json?.stepUpToken || '';
    };
    let delARes = await req('POST', '/api/auth/delete-account', {
      userId: userA.user.id,
      password: passA,
      ...(deleteStepUpToken ? { stepUpToken: deleteStepUpToken } : {})
    }, { Cookie: userC.cookie, ...(deleteStepUpToken ? { 'X-Step-Up-Token': deleteStepUpToken } : {}) });
    if (delARes.status === 400 && delARes.json?.otpRequired) {
      const otpStepUp = deleteStepUpToken ? await issueDelStepUp() : '';
      const otpReq = await req('POST', '/api/auth/delete-account/request-otp', {
        userId: userA.user.id,
        password: passA,
        ...(otpStepUp ? { stepUpToken: otpStepUp } : {})
      }, { Cookie: userC.cookie, 'x-live-test-secret': TEST_SECRET, 'x-skip-otp-cooldown': '1', ...(otpStepUp ? { 'X-Step-Up-Token': otpStepUp } : {}) });
      console.log(ANSI.cyan(`📧 Delete A OTP req: status=${otpReq.status} body=${JSON.stringify(otpReq.json)}`));
      const otpCode = otpReq.json?.devPreviewCode || otpReq.json?.previewCode;
      const finalStepUp = deleteStepUpToken ? await issueDelStepUp() : '';
      delARes = await req('POST', '/api/auth/delete-account', {
        userId: userA.user.id,
        password: passA,
        otpCode,
        ...(finalStepUp ? { stepUpToken: finalStepUp } : {})
      }, { Cookie: userC.cookie, ...(finalStepUp ? { 'X-Step-Up-Token': finalStepUp } : {}) });
    }
    console.log(ANSI.cyan(`🗑️ Delete A response: status=${delARes.status} body=${JSON.stringify(delARes.json)}`));

    // Also broadcast ACCOUNT_DELETED from pageA1 to simulate A's UI deletion triggering Tab 2 cleanup
    await pageA1.evaluate((delInfo) => {
      const payload = { type: 'ACCOUNT_DELETED', userId: delInfo.id, email: delInfo.email, username: delInfo.username, at: Date.now() };
      try {
        const ch = new BroadcastChannel('socialcart_auth_events');
        ch.postMessage(payload);
        ch.close();
      } catch {}
      localStorage.setItem('socialcart_force_logout_event', JSON.stringify(payload));
    }, { id: userA.user.id, email: activeEmailA, username: unameA });
    await pageA2.waitForTimeout(900);

    const a2LoggedOutAndCleaned = await pageA2.evaluate(({ delId, safeId, prodB }) => {
      const loggedIn = localStorage.getItem('socialcart_logged_in');
      const userObj = localStorage.getItem('socialcart_user');
      const cartA = localStorage.getItem(`socialcart_cart_${safeId}`);
      const ordersA = localStorage.getItem(`socialcart_orders_${safeId}`);
      const convsA = localStorage.getItem(`socialcart_conversations_${safeId}`);
      const notifsA = localStorage.getItem(`socialcart_notifications_${safeId}`);
      const delConvsA = localStorage.getItem(`socialcart_deleted_convs_${safeId}`);
      const draft = localStorage.getItem(`socialcart_draft_${safeId}`);
      const cdLeft = Object.keys(localStorage).some(k => k.startsWith('sc_cd_') || k.startsWith('sc_fail_user_'));
      const poolRaw = localStorage.getItem('socialcart_shared_conversations_pool');
      let poolClean = true;
      if (poolRaw) {
        try {
          const pool = JSON.parse(poolRaw);
          poolClean = Array.isArray(pool) && !pool.some(c => c && (c.userId === delId || c.creatorId === delId || c.participantId === delId));
        } catch {}
      }
      const regRaw = localStorage.getItem('socialcart_registered_users');
      let regClean = true;
      if (regRaw) {
        try {
          const reg = JSON.parse(regRaw);
          regClean = Array.isArray(reg) && !reg.some(u => u && u.id === delId);
        } catch {}
      }
      const postsRaw = localStorage.getItem('socialcart_posts');
      let postsClean = true;
      if (postsRaw) {
        try {
          const arr = JSON.parse(postsRaw);
          postsClean = Array.isArray(arr) && !arr.some(p => p && ((p.userId || p.author?.id) === delId || (p.comments || []).some(c => c?.userId === delId) || (p.likedUserIds || []).includes(delId)));
        } catch {}
      }
      const prodsRaw = localStorage.getItem('socialcart_products');
      let prodsClean = true;
      if (prodsRaw) {
        try {
          const arr = JSON.parse(prodsRaw);
          const pB = arr.find(p => p && p.id === prodB);
          prodsClean = Array.isArray(arr) &&
            !arr.some(p => p && (p.sellerId === delId || (p.reviews || []).some(r => r?.buyerId === delId) || (p.likedUserIds || []).includes(delId))) &&
            (!pB || pB.rating === 5);
        } catch {}
      }
      return {
        loggedIn,
        userObj,
        perUserCleared: !cartA && !ordersA && !convsA && !notifsA && !delConvsA && !draft,
        cdLeft,
        poolClean,
        regClean,
        postsClean,
        prodsClean
      };
    }, { delId: userA.user.id, safeId: safeIdA, prodB: prodBId });

    record('2.tab2-forced-logout-cleanup',
      delARes.status === 200 &&
      a2LoggedOutAndCleaned.loggedIn === 'false' &&
      !a2LoggedOutAndCleaned.userObj &&
      a2LoggedOutAndCleaned.perUserCleared &&
      !a2LoggedOutAndCleaned.cdLeft &&
      a2LoggedOutAndCleaned.poolClean &&
      a2LoggedOutAndCleaned.regClean &&
      a2LoggedOutAndCleaned.postsClean &&
      a2LoggedOutAndCleaned.prodsClean,
      'تسجيل خروج قسري في التبويب الثاني لحساب A ومسح كل مفاتيح التخزين المحلي والمشاركات والمنتجات والمسودة والعدّادات',
      JSON.stringify(a2LoggedOutAndCleaned));

    // Check C is alive & untouched (session, cart, review on B's product)
    const cMe = await req('GET', '/api/auth/me', undefined, { Cookie: userC.cookie });
    const cCartRes = await req('GET', `/api/cart?userId=${encodeURIComponent(userC.user.id)}`);
    const prodsAfterA = (await req('GET', '/api/products')).json || [];
    const prodBAfterA = prodsAfterA.find(p => p.id === prodBId);
    const cReviewIntact = Boolean(prodBAfterA && (prodBAfterA.reviews || []).some(r => r.id === revCOnBId));
    const cCartIntact = Array.isArray(cCartRes.json) && cCartRes.json.some(i => i?.product?.id === prodBId);
    record('2.secondary-c-alive', cMe.status === 200 && cMe.json?.user?.id === userC.user.id && cReviewIntact && cCartIntact,
      'بقاء جلسة الحساب الثالث C وسلته وتقييمه نشطة وسليمة بعد حذف A',
      `status=${cMe.status}, cRev=${cReviewIntact}, cCart=${cCartIntact}`);

    // Check server security stores purged (including revoked_users, sessions, pendingRegistrations, otpRates, throttles, lastOtpSentTimes)
    const stAfterDel = JSON.parse(fs.readFileSync(statePath, 'utf8'));
    const usersDisk = JSON.parse(fs.readFileSync(path.join(DATA_DIR, 'users.json'), 'utf8'));
    const cartsDisk = JSON.parse(fs.readFileSync(path.join(DATA_DIR, 'carts.json'), 'utf8'));
    const revokedDisk = JSON.parse(fs.readFileSync(path.join(DATA_DIR, 'revoked_users.json'), 'utf8'));
    const sessionsDisk = JSON.parse(fs.readFileSync(path.join(DATA_DIR, 'sessions.json'), 'utf8'));

    const aInRevoked = Array.isArray(revokedDisk) && revokedDisk.includes(userA.user.id);
    const aSessionsLeft = Object.values(sessionsDisk || {}).some((s) => s && s.userId === userA.user.id);
    const retiredHasA = Object.entries(stAfterDel.retiredEmails || {}).some(([k, v]) => v === userA.user.id || k === emailA1 || k === activeEmailA);
    const pendingVerifyHasA = Boolean(stAfterDel.pendingVerifyOtps?.[userA.user.id] || stAfterDel.pendingVerifyOtps?.[activeEmailA]);
    const pendingResetHasA = Boolean(stAfterDel.pendingResetOtps?.[userA.user.id] || stAfterDel.pendingResetOtps?.[activeEmailA]);
    const pendingChgHasA = Boolean(stAfterDel.pendingEmailChanges?.[userA.user.id]);
    const pendingRegHasA = Boolean(stAfterDel.pendingRegistrations?.[activeEmailA]);
    const otpRatesHasA = Object.keys(stAfterDel.otpRates || {}).some(k => k.includes(userA.user.id) || k.includes(activeEmailA) || k.includes(emailA1));
    const throttlesHasA = Object.keys(stAfterDel.throttles || {}).some(k => k.includes(userA.user.id) || k.includes(activeEmailA) || k.includes(emailA1) || k.includes(unameA));
    const aUserGone = !usersDisk.some(u => u && u.id === userA.user.id);
    const aCartGone = !cartsDisk[userA.user.id] && !cartsDisk[safeIdA];
    const bCartProdAGone = Array.isArray(cartsDisk[userB.user.id]) && !cartsDisk[userB.user.id].some(i => i?.product?.id === prodAId) && cartsDisk[userB.user.id].some(i => i?.product?.id === prodBId);

    // Confirm lastOtpSentTimes was purged for BOTH activeEmailA, retired emailA1, and sec-otp:<activeEmailA>:*
    const postDelOtpActive = await req('POST', '/api/email/send-otp', { email: activeEmailA, username: unameA });
    const postDelOtpE1 = await req('POST', '/api/email/send-otp', { email: emailA1, username: unameA });
    const postDelSecOtp = await req('POST', '/api/email/security-alert', { email: activeEmailA, username: unameA, actionType: 'card_change_requested', otpCode: '123456' });
    const lastOtpCleared = postDelOtpActive.status === 200 && postDelOtpE1.status === 200 && postDelSecOtp.status === 200;
    const stepUpAfterDel = preDelStepUpToken
      ? await req('POST', '/api/auth/consume-step-up', { stepUpToken: preDelStepUpToken, action: 'CHANGE_PASSWORD' }, { Cookie: userA.cookie })
      : { status: 401 };
    const stepUpRejected = stepUpAfterDel.status === 401 || stepUpAfterDel.status === 403 || stepUpAfterDel.status === 400;

    record('2.security-stores-purged',
      aInRevoked && !aSessionsLeft && aUserGone && aCartGone && bCartProdAGone &&
      !retiredHasA && !pendingVerifyHasA && !pendingResetHasA && !pendingChgHasA &&
      !pendingRegHasA && !otpRatesHasA && !throttlesHasA && lastOtpCleared && stepUpRejected,
      'تنظيف كامل لمخازن الخادم الأمنية (revoked_users، الجلسات، المستخدم، السلال، البريد المتقاعد E1/E2، OTP، pendingRegistrations، otpRates، throttles، stepUpToken، وlastOtpSentTimes)',
      `rev=${aInRevoked}, sessLeft=${aSessionsLeft}, userGone=${aUserGone}, aCartGone=${aCartGone}, bCartClean=${bCartProdAGone}, retired=${retiredHasA}, pv=${pendingVerifyHasA}, pr=${pendingResetHasA}, pc=${pendingChgHasA}, preg=${pendingRegHasA}, rates=${otpRatesHasA}, thr=${throttlesHasA}, su=${stepUpAfterDel.status}, lastOtp=${postDelOtpActive.status}/${postDelOtpE1.status}/${postDelSecOtp.status}`);

    // Check user lookup endpoints do NOT return deleted A
    const allUsersRes = await req('GET', '/api/users');
    const getByIdRes = await req('GET', `/api/users/${encodeURIComponent(userA.user.id)}`);
    const getByUnameRes = await req('GET', `/api/users/${encodeURIComponent(unameA)}`);
    const getByEmailRes = await req('GET', `/api/users/${encodeURIComponent(activeEmailA)}`);
    const resolveRes = await req('GET', `/api/auth/resolve-identifier?identifier=${encodeURIComponent(unameA)}`);
    record('2.user-lookups-hidden',
      !(allUsersRes.json || []).some(u => u && u.id === userA.user.id) &&
      getByIdRes.status >= 400 && getByUnameRes.status === 404 && getByEmailRes.status === 404 && resolveRes.status === 404,
      'إخفاء الحساب المحذوف A من جميع مسارات البحث (/api/users و /api/users/:id|username|email و resolve-identifier)',
      `allHasA=${(allUsersRes.json||[]).some(u=>u?.id===userA.user.id)}, id=${getByIdRes.status}, uname=${getByUnameRes.status}, email=${getByEmailRes.status}, resolve=${resolveRes.status}`);

    // Check delayed zombie overwrite/send locks + buyerEmail anti-restore + cart anti-revive
    await req('POST', '/api/orders', {
      id: ordBFromAId,
      sellerId: 'hijacked_id',
      sellerDeleted: false,
      sellerDisplayName: 'Hijacked'
    });
    await req('POST', '/api/orders', {
      id: ordAFromBId,
      buyerDeleted: false,
      buyerEmail: 'restored_leak@gmail.com'
    });
    await req('POST', '/api/cart', {
      userId: userB.user.id,
      items: [
        { product: { id: prodAId, title: `ALPHA_PRODUCT_${runId}`, price: 20, sellerId: userA.user.id, seller: { username: unameA, displayName: 'Account Alpha' }, media: [] }, quantity: 1 },
        { product: { id: prodBId, title: `BRAVO_PRODUCT_${runId}`, price: 30, sellerId: userB.user.id, seller: { username: unameB, displayName: 'Account Bravo' }, media: [] }, quantity: 2 }
      ]
    });
    const bCartAfterReviveAttempt = (await req('GET', `/api/cart?userId=${encodeURIComponent(userB.user.id)}`)).json || [];
    const cartAntiReviveOk = !bCartAfterReviveAttempt.some(i => i?.product?.id === prodAId) && bCartAfterReviveAttempt.some(i => i?.product?.id === prodBId);
    const ordCheckAfterHijack = ((await req('GET', `/api/orders?buyerId=${encodeURIComponent(userB.user.id)}`)).json || []).find(o => o.id === ordBFromAId);
    const ordABAfterEmailSpoof = ((await req('GET', `/api/orders?sellerId=${encodeURIComponent(userB.user.id)}`)).json || []).find(o => o.id === ordAFromBId);
    const sendSocBlocked = await req('POST', `/api/conversations/${encodeURIComponent(convSocialId)}/messages`, {
      message: { id: `m_blk_soc_${runId}`, senderId: userB.user.id, senderUsername: unameB, text: 'blocked', createdAt: new Date().toISOString() }
    });
    const sendMktBlocked = await req('POST', `/api/conversations/${encodeURIComponent(convMarketId)}/messages`, {
      message: { id: `m_blk_mkt_${runId}`, senderId: userB.user.id, senderUsername: unameB, text: 'blocked', createdAt: new Date().toISOString() }
    });
    const overwriteConvBlocked = await req('POST', '/api/conversations', {
      id: convSocialId,
      type: 'social',
      creatorId: userA.user.id,
      participantId: userB.user.id,
      creatorDeleted: false
    });
    record('2.frozen-locks-and-anti-hijack',
      Boolean(ordCheckAfterHijack?.sellerDeleted && ordCheckAfterHijack?.sellerId === userA.user.id && String(ordCheckAfterHijack?.sellerDisplayName || '').includes('الحساب محذوف')) &&
      Boolean(ordABAfterEmailSpoof?.buyerDeleted && ordABAfterEmailSpoof?.buyerEmail === '') &&
      cartAntiReviveOk &&
      sendSocBlocked.status === 403 && sendSocBlocked.json?.error === 'CONVERSATION_PARTICIPANT_DELETED' &&
      sendMktBlocked.status === 403 && sendMktBlocked.json?.error === 'CONVERSATION_PARTICIPANT_DELETED' &&
      overwriteConvBlocked.status === 409 && overwriteConvBlocked.json?.error === 'CONVERSATION_PARTICIPANT_DELETED',
      'منع إزالة وسم «الحساب محذوف» أو اختطاف الملكية أو إعادة بريد المشتري المحذوف في الطلبات، ومنع إعادة إحياء منتج محذوف بالسلة، وقفل الإرسال (403) والتعديل (409)',
      `ordSafe=${ordCheckAfterHijack?.sellerDeleted}/${ordCheckAfterHijack?.sellerId === userA.user.id}, emailSafe=${ordABAfterEmailSpoof?.buyerEmail === ''}, cartSafe=${cartAntiReviveOk}, sendSoc=${sendSocBlocked.status}, sendMkt=${sendMktBlocked.status}, overwrite=${overwriteConvBlocked.status}`);

    // 4. REAL BROWSER 15-SECOND RELOAD LOOP FROM B (every 2.5s × 6 reloads!)
    console.log(ANSI.cyan('🔄 Starting B real-browser reload loop: 6 reloads every 2.5s (15s total)...'));
    let allSixReloadsPassed = true;
    const reloadSummaries = [];

    for (let i = 1; i <= 6; i++) {
      await sleep(2500);
      await pageB.reload({ waitUntil: 'domcontentloaded' });
      await pageB.locator('[data-testid="nav-section-social"]').waitFor({ state: 'visible', timeout: 15000 });
      await pageB.waitForTimeout(900);

      // Feed checks
      await pageB.locator('[data-testid="nav-section-social"]').click();
      await pageB.locator('[data-testid="nav-tab-feed"]').click();
      await pageB.waitForTimeout(250);
      const hasPostA = await pageB.locator(`[data-post-id="${postAId}"]`).count() > 0;
      const hasPostB = await pageB.locator(`[data-post-id="${postBId}"]`).count() > 0;
      const postBText = hasPostB ? await pageB.locator(`[data-post-id="${postBId}"]`).innerText() : '';
      const likesBText = hasPostB ? await pageB.locator(`[data-testid="likes-count-${postBId}"]`).innerText() : '';
      const commentsBText = hasPostB ? await pageB.locator(`[data-testid="comments-count-${postBId}"]`).innerText() : '';
      const feedOk = !hasPostA && hasPostB && !postBText.includes(`ALPHA_COMMENT_${runId}`) && likesBText.includes('1') && commentsBText.includes('1');

      // Social messages checks
      await pageB.locator('[data-testid="nav-tab-social-messages"]').click();
      await pageB.waitForTimeout(250);
      const socCard = pageB.locator(`[data-testid="conv-card-${convSocialId}"]`);
      const hasSocCard = await socCard.count() > 0;
      let socOk = false;
      if (hasSocCard) {
        await socCard.click();
        await pageB.waitForTimeout(200);
        const delBadge = await pageB.locator('[data-testid="chat-partner-deleted-badge"]').count() === 1;
        const lockBanner = await pageB.locator('[data-testid="chat-deleted-locked-banner"]').count() === 1;
        const composerGone = await pageB.locator('[data-testid="chat-message-input"]').count() === 0;
        const headerContainer = pageB.locator('[data-testid="chat-partner-deleted-badge"]').locator('..');
        const headerDupCheck = delBadge
          ? (await headerContainer.innerText()).split('الحساب محذوف').length - 1 === 1
          : false;
        const noVerifyBadge = delBadge ? await headerContainer.locator('svg.lucide-badge-check').count() === 0 : false;
        socOk = delBadge && lockBanner && composerGone && headerDupCheck && noVerifyBadge;
      }

      // Marketplace + Cart checks
      await pageB.locator('[data-testid="nav-section-market"]').click();
      await pageB.locator('[data-testid="nav-tab-marketplace"]').click();
      await pageB.waitForTimeout(250);
      const hasProdA = await pageB.locator(`[data-testid="product-card-${prodAId}"]`).count() > 0;
      const hasProdB = await pageB.locator(`[data-testid="product-card-${prodBId}"]`).count() > 0;

      // Check recalculated rating of B's product (only C's 5-star review should remain!)
      let ratingOk = false;
      const prodsApi = await req('GET', '/api/products');
      const prodBApi = (prodsApi.json || []).find(p => p.id === prodBId);
      ratingOk = Boolean(
        prodBApi &&
        !(prodBApi.reviews || []).some(r => r.id === revAOnBId) &&
        (prodBApi.reviews || []).length === 1 &&
        prodBApi.rating === 5 &&
        prodBApi.seller?.rating === 5 &&
        !(prodBApi.likedUserIds || []).includes(userA.user.id)
      );

      await pageB.locator('[data-testid="nav-tab-cart"]').click();
      await pageB.waitForTimeout(250);
      const cartHasProdA = await pageB.locator(`[data-testid="cart-item-${prodAId}"]`).count() > 0;
      const cartHasProdB = await pageB.locator(`[data-testid="cart-item-${prodBId}"]`).count() > 0;
      const cartLsClean = await pageB.evaluate(({ sId, pA, pB }) => {
        try {
          const arr = JSON.parse(localStorage.getItem(`socialcart_cart_${sId}`) || '[]');
          return Array.isArray(arr) && !arr.some(i => i?.product?.id === pA) && arr.some(i => i?.product?.id === pB);
        } catch {
          return false;
        }
      }, { sId: safeIdB, pA: prodAId, pB: prodBId });
      const cartOk = !cartHasProdA && cartHasProdB && cartLsClean;

      // Purchases page checks
      await pageB.locator('[data-testid="nav-tab-purchases"]').click();
      await pageB.waitForTimeout(250);
      const ordCard = pageB.locator(`[data-testid="order-card-${ordBFromAId}"]`);
      const hasOrdBA = await ordCard.count() > 0;
      let purOk = false;
      if (hasOrdBA) {
        const ordText = await ordCard.innerText();
        const badgeCount = ordText.split('الحساب محذوف').length - 1;
        const msgBtnDisabled = await pageB.locator(`[data-testid="order-chat-${ordBFromAId}"]`).count() === 0 && await pageB.locator(`[data-testid="order-chat-deleted-${ordBFromAId}"]`).count() === 1;
        const rateBtnDisabled = await pageB.locator(`[data-testid="order-rate-${ordBFromAId}"]`).isDisabled();
        // Inside order card there is 1 badge next to seller + 1 replaced chat span ("الحساب محذوف"), so max 2 occurrences (never duplicated inside parentheses!)
        const noDupInParens = !ordText.includes('(Account Alpha (الحساب محذوف))') && !ordText.includes('الحساب محذوف)');
        purOk = badgeCount === 2 && msgBtnDisabled && rateBtnDisabled && noDupInParens;
      }

      // Market messages checks
      await pageB.locator('[data-testid="nav-tab-market-messages"]').click();
      await pageB.waitForTimeout(250);
      const mktCard = pageB.locator(`[data-testid="conv-card-${convMarketId}"]`);
      const hasMktCard = await mktCard.count() > 0;
      let mktOk = false;
      if (hasMktCard) {
        await mktCard.click();
        await pageB.waitForTimeout(200);
        const delBadge = await pageB.locator('[data-testid="chat-partner-deleted-badge"]').count() === 1;
        const lockBanner = await pageB.locator('[data-testid="chat-deleted-locked-banner"]').count() === 1;
        const composerGone = await pageB.locator('[data-testid="chat-message-input"]').count() === 0;
        const headerContainer = pageB.locator('[data-testid="chat-partner-deleted-badge"]').locator('..');
        const noVerifyBadge = delBadge ? await headerContainer.locator('svg.lucide-badge-check').count() === 0 : false;
        mktOk = delBadge && lockBanner && composerGone && noVerifyBadge;
      }

      // Seller orders check (B as seller sees deleted buyer A with empty email)
      const sellerOrdsApi = await req('GET', `/api/orders?sellerId=${encodeURIComponent(userB.user.id)}`);
      const ordAB = (sellerOrdsApi.json || []).find(o => o.id === ordAFromBId);
      const sellerOrdOk = Boolean(ordAB && ordAB.buyerDeleted === true && ordAB.buyerEmail === '' && String(ordAB.buyerDisplayName || '').includes('الحساب محذوف'));

      const cycleOk = feedOk && socOk && !hasProdA && hasProdB && ratingOk && cartOk && purOk && mktOk && sellerOrdOk;
      if (!cycleOk) allSixReloadsPassed = false;
      const summary = `r${i}:feed=${feedOk},soc=${socOk},prod=${!hasProdA && hasProdB},rate=${ratingOk},cart=${cartOk}(a=${cartHasProdA},b=${cartHasProdB}),pur=${purOk},mkt=${mktOk},sOrd=${sellerOrdOk}`;
      reloadSummaries.push(summary);
      console.log(`   ${cycleOk ? ANSI.green('✓') : ANSI.red('✗')} Reload ${i}/6 (${(i * 2.5).toFixed(1)}s): ${summary}`);
    }

    record('3.b-reload-loop-15s', allSixReloadsPassed,
      'دورة إعادة التحميل المتكرر من متصفح B (كل 2.5ث × 6 مرات = 15ث) والتحقق من اختفاء بيانات A وبقاء «الحساب محذوف» في كل دورة',
      reloadSummaries.join(' | '));

    // 5. Full server restart test (clears postsMemoryCache and all in-memory stores)
    await server.stop();
    server = startServerInstance();
    await waitForHealth(server.base);
    const postsRestart = (await req('GET', '/api/posts')).json || [];
    const prodsRestart = (await req('GET', '/api/products')).json || [];
    const bCartRestart = (await req('GET', `/api/cart?userId=${encodeURIComponent(userB.user.id)}`)).json || [];
    const bBuyerOrdsRestart = (await req('GET', `/api/orders?buyerId=${encodeURIComponent(userB.user.id)}`)).json || [];
    const sendAfterRestart = await req('POST', `/api/conversations/${encodeURIComponent(convSocialId)}/messages`, {
      message: { id: `m_rst_${runId}`, senderId: userB.user.id, senderUsername: unameB, text: 'after restart', createdAt: new Date().toISOString() }
    });
    const overwriteAfterRestart = await req('POST', '/api/conversations', {
      id: convSocialId,
      type: 'social',
      creatorId: userA.user.id,
      participantId: userB.user.id,
      creatorDeleted: false
    });
    const bPostRestart = postsRestart.find(p => p.id === postBId);
    const bProdRestart = prodsRestart.find(p => p.id === prodBId);
    const bOrdRestart = bBuyerOrdsRestart.find(o => o.id === ordBFromAId);
    record('4.server-restart-persistence',
      !postsRestart.some(p => p.id === postAId) &&
      Boolean(bPostRestart && !(bPostRestart.comments || []).some(c => c.id === cmtAOnBId) && !(bPostRestart.likedUserIds || []).includes(userA.user.id)) &&
      !prodsRestart.some(p => p.id === prodAId) &&
      Boolean(bProdRestart && bProdRestart.rating === 5 && !(bProdRestart.reviews || []).some(r => r.id === revAOnBId)) &&
      Array.isArray(bCartRestart) && !bCartRestart.some(i => i?.product?.id === prodAId) &&
      Boolean(bOrdRestart?.sellerDeleted && String(bOrdRestart?.sellerDisplayName || '').includes('الحساب محذوف')) &&
      sendAfterRestart.status === 403 && overwriteAfterRestart.status === 409,
      'ثبات الحذف الشامل وقفل الإرسال (403) والتعديل (409) بعد إعادة تشغيل الخادم الكاملة وتصفير الذاكرة المؤقتة',
      `postAGone=${!postsRestart.some(p=>p.id===postAId)}, prodAGone=${!prodsRestart.some(p=>p.id===prodAId)}, cartClean=${!bCartRestart.some(i=>i?.product?.id===prodAId)}, send=${sendAfterRestart.status}, overwrite=${overwriteAfterRestart.status}`);

    // 6. Re-register A2 with SAME username and SAME email (and verify retired E1 is also freed/unblocked!)
    const userA2 = await registerApiUser({ displayName: 'Account Alpha Reborn', username: unameA, email: activeEmailA, password: passA2 });
    const hsRes = await req('POST', '/api/auth/handshake', {});
    const e1Avail = await req('GET', `/api/auth/check-availability?email=${encodeURIComponent(emailA1)}`, undefined, {
      'x-handshake-token': hsRes.json?.handshakeToken || ''
    });
    const a2NewUid = userA2.user.id !== userA.user.id;
    const a2BuyerOrds = (await req('GET', `/api/orders?buyerId=${encodeURIComponent(userA2.user.id)}`)).json || [];
    const a2SellerOrds = (await req('GET', `/api/orders?sellerId=${encodeURIComponent(userA2.user.id)}`)).json || [];
    const a2Convs = (await req('GET', `/api/conversations?userId=${encodeURIComponent(userA2.user.id)}`)).json || [];
    const a2LegacyConvs = (await req('GET', `/api/conversations?username=${encodeURIComponent(unameA)}`)).json || [];

    // Strict ID permissions check (post, product, comment, review)
    const a2DelBPost = await req('DELETE', `/api/posts/${encodeURIComponent(postBId)}?requesterUserId=${encodeURIComponent(userA2.user.id)}`);
    const a2DelBComment = await req('DELETE', `/api/posts/${encodeURIComponent(postBId)}/comments/${encodeURIComponent(cmtBOnBId)}?requesterUserId=${encodeURIComponent(userA2.user.id)}`);
    const a2DelBProd = await req('DELETE', `/api/products/${encodeURIComponent(prodBId)}?requesterUserId=${encodeURIComponent(userA2.user.id)}`);
    const a2DelCRev = await req('DELETE', `/api/products/${encodeURIComponent(prodBId)}/reviews/${encodeURIComponent(revCOnBId)}?requesterUserId=${encodeURIComponent(userA2.user.id)}`);
    const bDelCRev = await req('DELETE', `/api/products/${encodeURIComponent(prodBId)}/reviews/${encodeURIComponent(revCOnBId)}?requesterUserId=${encodeURIComponent(userB.user.id)}`);

    // Log A2 into browser pre-seeded with stale shared_conversations_pool & old A keys -> must NOT leak old data!
    const ctxA2 = await browser.newContext({ viewport: { width: 1280, height: 800 } });
    await setSessionInContext(ctxA2, userA2.cookie, userA2.user);
    const pageA2New = await ctxA2.newPage();
    await openTabAndSyncUser(pageA2New, userA2.user, {
      'socialcart_shared_conversations_pool': [{
        id: convSocialId,
        type: 'social',
        creatorId: userA.user.id,
        creatorUsername: unameA,
        participantId: userB.user.id,
        participantUsername: unameB,
        creatorDeleted: true,
        messages: [{ id: 'old_m', senderId: userA.user.id, text: 'STALE_SECRET_MSG', createdAt: nowIso }]
      }]
    });
    await pageA2New.locator('[data-testid="nav-tab-social-messages"]').click();
    await pageA2New.waitForTimeout(300);
    const a2NoStalePoolLeak = await pageA2New.locator(`[data-testid="conv-card-${convSocialId}"]`).count() === 0;

    // Fire delayed ACCOUNT_DELETED signal for old A's userId -> must NOT log out A2!
    await pageA2New.evaluate((oldDel) => {
      const payload = { type: 'ACCOUNT_DELETED', userId: oldDel.id, email: oldDel.email, username: oldDel.username, at: Date.now() };
      const ch = new BroadcastChannel('socialcart_auth_events');
      ch.postMessage(payload);
      ch.close();
      localStorage.setItem('socialcart_force_logout_event', JSON.stringify(payload));
    }, { id: userA.user.id, email: activeEmailA, username: unameA });
    await pageA2New.waitForTimeout(600);
    const a2StillLoggedIn = await pageA2New.evaluate((expectedId) => {
      const u = JSON.parse(localStorage.getItem('socialcart_user') || 'null');
      return localStorage.getItem('socialcart_logged_in') === 'true' && u?.id === expectedId;
    }, userA2.user.id);

    // New Social & Market chats + NEW order between B and A2 -> completely separate IDs; old chats stay locked & marked deleted!
    const newSocConvId = `conv_new_soc_a2b_${runId}`;
    const newMktConvId = `conv_new_mkt_a2b_${runId}`;
    const newOrdA2BId = `ord_new_a2b_${runId}`;
    const createNewOrd = await req('POST', '/api/orders', {
      id: newOrdA2BId,
      productId: prodBId,
      productTitle: `BRAVO_PRODUCT_${runId}`,
      category: 'قوالب برمجية',
      sellerId: userB.user.id,
      sellerUsername: unameB,
      sellerDisplayName: 'Account Bravo',
      buyerId: userA2.user.id,
      buyerUsername: unameA,
      buyerDisplayName: 'Account Alpha Reborn',
      buyerEmail: activeEmailA,
      unitPrice: 30,
      quantity: 1,
      totalPaid: 30,
      purchasedAt: new Date().toISOString(),
      status: 'completed'
    });
    const createNewSoc = await req('POST', '/api/conversations', {
      id: newSocConvId, type: 'social',
      creatorId: userB.user.id, creatorUsername: unameB, creatorDisplayName: 'Account Bravo',
      participantId: userA2.user.id, participantUsername: unameA, participantDisplayName: 'Account Alpha Reborn',
      unreadCountById: { [userB.user.id]: 0, [userA2.user.id]: 1 },
      messages: [{ id: `m_ns_${runId}`, senderId: userB.user.id, senderUsername: unameB, text: 'FRESH_SOC', createdAt: new Date().toISOString() }],
      lastMessage: 'FRESH_SOC', lastMessageTime: new Date().toISOString()
    });
    const createNewMkt = await req('POST', '/api/conversations', {
      id: newMktConvId, type: 'market', relatedProductTitle: `BRAVO_PRODUCT_${runId}`,
      creatorId: userB.user.id, creatorUsername: unameB, creatorDisplayName: 'Account Bravo',
      participantId: userA2.user.id, participantUsername: unameA, participantDisplayName: 'Account Alpha Reborn',
      unreadCountById: { [userB.user.id]: 0, [userA2.user.id]: 1 },
      messages: [{ id: `m_nm_${runId}`, senderId: userB.user.id, senderUsername: unameB, text: 'FRESH_MKT', createdAt: new Date().toISOString() }],
      lastMessage: 'FRESH_MKT', lastMessageTime: new Date().toISOString()
    });
    const bConvsCheck = (await req('GET', `/api/conversations?userId=${encodeURIComponent(userB.user.id)}`)).json || [];
    const oldSocStillDeleted = bConvsCheck.find(c => c.id === convSocialId)?.creatorDeleted === true;
    const oldMktStillDeleted = bConvsCheck.find(c => c.id === convMarketId)?.participantDeleted === true;
    const a2ConvsAfterNew = (await req('GET', `/api/conversations?userId=${encodeURIComponent(userA2.user.id)}`)).json || [];
    const a2OnlySeesNew = a2ConvsAfterNew.length === 2 && a2ConvsAfterNew.every(c => (c.id === newSocConvId || c.id === newMktConvId) && c.unreadCount === 1);
    const a2OrdsAfterNew = (await req('GET', `/api/orders?buyerId=${encodeURIComponent(userA2.user.id)}`)).json || [];
    const a2OnlySeesNewOrd = a2OrdsAfterNew.length === 1 && a2OrdsAfterNew[0]?.id === newOrdA2BId;

    record('5.re-register-a2-isolation',
      a2NewUid &&
      (e1Avail.json?.emailAvailable === true || e1Avail.json?.available === true) &&
      a2BuyerOrds.length === 0 && a2SellerOrds.length === 0 &&
      a2Convs.length === 0 && !a2LegacyConvs.some(c => c.id === convSocialId || c.id === convMarketId) &&
      a2DelBPost.status === 403 && a2DelBComment.status === 403 && a2DelBProd.status === 403 && a2DelCRev.status === 403 && bDelCRev.status === 200 &&
      a2NoStalePoolLeak && a2StillLoggedIn &&
      createNewOrd.status === 200 && a2OnlySeesNewOrd &&
      createNewSoc.status === 200 && createNewMkt.status === 200 &&
      oldSocStillDeleted && oldMktStillDeleted && a2OnlySeesNew,
      'إعادة التسجيل بنفس اسم المستخدم والبريد (A2): معرّف جديد، تحرير E1 المتقاعد، عزل كامل، عدم تسرب مجمع المحادثات المحلي القديم، مناعة ضد إشارة الخروج، صلاحيات صارمة، طلب ومحادثات جديدة منفصلة',
      `newUid=${a2NewUid}, e1Avail=${e1Avail.json?.available}, a2Ords=${a2BuyerOrds.length}/${a2SellerOrds.length}, a2Convs=${a2Convs.length}, perms=${a2DelBPost.status}/${a2DelBComment.status}/${a2DelBProd.status}/${a2DelCRev.status}/${bDelCRev.status}, noPoolLeak=${a2NoStalePoolLeak}, stayIn=${a2StillLoggedIn}, newOrd=${a2OnlySeesNewOrd}, oldDel=${oldSocStillDeleted}/${oldMktStillDeleted}, a2New=${a2OnlySeesNew}`);

    // 7. Delete B too -> verify both-party deleted old orders & conversations are permanently purged from disk
    const delBRes = await req('POST', '/api/auth/delete-account', {
      userId: userB.user.id,
      password: passB
    }, { Cookie: userB.cookie });
    const ordersAllDisk = JSON.parse(fs.readFileSync(path.join(DATA_DIR, 'orders.json'), 'utf8'));
    const convsAllDisk = JSON.parse(fs.readFileSync(path.join(DATA_DIR, 'conversations.json'), 'utf8'));
    const oldOrdsPurged = !ordersAllDisk.some(o => o.id === ordBFromAId || o.id === ordAFromBId);
    const oldConvsPurged = !convsAllDisk.some(c => c.id === convSocialId || c.id === convMarketId);
    const newA2ConvsPreserved =
      convsAllDisk.some(c => c.id === newSocConvId && c.creatorDeleted === true) &&
      convsAllDisk.some(c => c.id === newMktConvId && c.creatorDeleted === true);

    record('6.both-deleted-final-purge',
      delBRes.status === 200 && oldOrdsPurged && oldConvsPurged && newA2ConvsPreserved,
      'حذف الطلبات والمحادثات القديمة نهائياً بعد حذف الطرفين (A و B) مع إبقاء المحادثات الجديدة لـ A2 موسومة بـ «الحساب محذوف»',
      `delB=${delBRes.status}, oldOrdsPurged=${oldOrdsPurged}, oldConvsPurged=${oldConvsPurged}, newA2ConvsPreserved=${newA2ConvsPreserved}`);

    await ctxA.close();
    await ctxB.close();
    await ctxC.close();
    await ctxA2.close();
  } finally {
    if (browser) await browser.close();
    await server.stop();
    try { fs.rmSync(DATA_DIR, { recursive: true, force: true }); } catch {}
  }

  const passCount = results.filter(r => r.status === 'PASS').length;
  const failCount = results.filter(r => r.status === 'FAIL').length;
  console.log('\n' + ANSI.cyan('===================================================================='));
  console.log(`ACCOUNT DELETION FULL E2E SUMMARY (${results.length}): ${ANSI.boldGreen(`✅ ${passCount} PASS`)} | ${failCount > 0 ? ANSI.boldRed(`❌ ${failCount} FAIL`) : ANSI.green(`✅ ${failCount} FAIL`)}`);
  console.log(ANSI.cyan('NOTE: Old client-only notifications in B localStorage (socialcart_notifications_<B>) have no server table and are not retroactively mutated by design.'));
  if (failCount > 0) process.exit(1);
}

main().catch((err) => {
  console.error(ANSI.boldRed('❌ ACCOUNT_DELETION_E2E_FATAL:'), err);
  process.exit(1);
});
