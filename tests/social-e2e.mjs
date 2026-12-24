import { chromium } from 'playwright';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';

const PORT = Number(process.env.PORT) || 3000;
const BASE_URL = process.env.BASE_URL || `http://localhost:${PORT}`;
const START_SERVER = process.env.START_SERVER === '1';
const TEST_SECRET = process.env.LIVE_TEST_BOT_SECRET || `e2e_social_${crypto.randomBytes(12).toString('hex')}`;
const TEMP_DATA_DIR = START_SERVER ? fs.mkdtempSync(path.join(os.tmpdir(), 'socialcart-social-e2e-')) : null;
const DATA_DIR = TEMP_DATA_DIR || path.join(process.cwd(), 'data');
const POSTS_FILE = path.join(DATA_DIR, 'posts.json');
const PRODUCTS_FILE = path.join(DATA_DIR, 'products.json');
const ORDERS_FILE = path.join(DATA_DIR, 'orders.json');
const CONVERSATIONS_FILE = path.join(DATA_DIR, 'conversations.json');
const CARTS_FILE = path.join(DATA_DIR, 'carts.json');
const USERS_FILE = path.join(DATA_DIR, 'users.json');
const REVOKED_USERS_FILE = path.join(DATA_DIR, 'revoked_users.json');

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
      // Only use container fallback if Playwright's default downloaded browser is absent
      try {
        const defaultPath = chromium.executablePath();
        if (defaultPath && fs.existsSync(defaultPath)) {
          return undefined;
        }
      } catch {
        // ignore
      }
      return candidate;
    }
  }
  return undefined;
}

const USE_COLOR = !process.env.NO_COLOR;
const ANSI = {
  green: (s) => (USE_COLOR ? `\x1b[32m${s}\x1b[0m` : String(s)),
  red: (s) => (USE_COLOR ? `\x1b[31m${s}\x1b[0m` : String(s)),
  boldGreen: (s) => (USE_COLOR ? `\x1b[1;32m${s}\x1b[0m` : String(s)),
  boldRed: (s) => (USE_COLOR ? `\x1b[1;31m${s}\x1b[0m` : String(s))
};

function assert(cond, msg) {
  if (!cond) {
    throw new Error(ANSI.red(`❌ ASSERTION FAILED: ${msg}`));
  }
}

async function waitForServerReady(url, timeoutMs = 30000) {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    try {
      const res = await fetch(`${url}/api/health`);
      if (res.ok) return;
    } catch {
      // server still starting
    }
    await new Promise(r => setTimeout(r, 300));
  }
  throw new Error(`Server at ${url} did not become ready within ${timeoutMs}ms`);
}

function attachErrorListeners(page, label, errors) {
  page.on('pageerror', err => {
    if (!String(err?.message || '').includes('WebSocket')) {
      errors.push(`[${label} pageerror] ${err.message}`);
    }
  });
  page.on('console', msg => {
    if (msg.type() === 'error') {
      const txt = msg.text();
      if (!txt.includes('WebSocket')) {
        errors.push(`[${label} console.error] ${txt}`);
      }
    }
  });
  page.on('response', res => {
    const url = res.url();
    if (url.includes('/api/') && res.status() >= 400) {
      errors.push(`[${label} HTTP ${res.status()}] ${res.request().method()} ${url}`);
    }
  });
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
  await context.route('**/api/auth/register-init', async (route) => {
    const headers = { ...route.request().headers(), 'x-live-test-secret': TEST_SECRET };
    await route.continue({ headers });
  });
  await context.route('**/api/auth/handshake', async (route) => {
    const headers = { ...route.request().headers(), 'x-live-test-secret': TEST_SECRET };
    await route.continue({ headers });
  });
  await context.route('**/api/auth/check-availability*', async (route) => {
    const headers = { ...route.request().headers(), 'x-live-test-secret': TEST_SECRET };
    await route.continue({ headers });
  });
}

async function newHumanContext(browser, opts = { viewport: { width: 1280, height: 900 } }) {
  const ctx = await browser.newContext(opts);
  await enableHumanUiContext(ctx);
  return ctx;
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

async function registerUser(page, user, trackers) {
  trackers.createdUsernames.add(user.username.toLowerCase());
  trackers.createdEmails.add(user.email.toLowerCase());

  const signupTab = page.getByRole('button', { name: 'إنشاء حساب' }).first();
  if (!(await signupTab.isVisible().catch(() => false))) {
    await page.getByRole('button', { name: /تسجيل الدخول/ }).first().click();
  }
  await signupTab.click();

  await page.locator('input[placeholder*="عبد الله السعيد"]').fill(user.displayName);
  await page.locator('[data-testid="register-username-input"]').fill(user.username);
  await page.locator('input[type="email"]').fill(user.email);
  const pwInputs = page.locator('form input[type="password"]');
  await pwInputs.nth(0).fill(user.password);
  await pwInputs.nth(1).fill(user.password);

  await passRobotWidget(page);
  await page.locator('form button[type="submit"]').click();
  await page.locator('[data-testid="register-otp-input"]').waitFor({ timeout: 10000 });
  const devOtp = (await page.locator('[data-testid="register-dev-otp"] span.font-mono').innerText()).trim();
  assert(devOtp.length === 6, `Expected 6-digit dev OTP for ${user.email}, got "${devOtp}"`);
  await page.locator('[data-testid="register-otp-input"]').fill(devOtp);
  await page.locator('[data-testid="register-verify-btn"]').click();
  await page.locator('[data-testid="nav-tab-profile"], [data-testid="nav-tab-purchases"]').first().waitFor({ timeout: 10000 });

  const registeredUid = await page.evaluate(() => {
    try {
      return JSON.parse(localStorage.getItem('socialcart_user') || '{}').id || '';
    } catch {
      return '';
    }
  });
  if (registeredUid) {
    trackers.createdUserIds.add(registeredUid);
    trackers.createdCartUserIds.add(registeredUid);
  }
}

async function loginUser(page, user) {
  await page.getByRole('button', { name: /تسجيل الدخول/ }).first().click();
  await page.locator('input[placeholder*="name@example.com"]').fill(user.username);
  await page.locator('input[placeholder="••••••••"]').first().fill(user.password);
  await passRobotWidget(page);
  await page.locator('form button[type="submit"]').click();
  await page.locator('[data-testid="nav-tab-profile"], [data-testid="nav-tab-purchases"]').first().waitFor({ timeout: 10000 });
}

async function verifyAcrossSixReloads(page, verifyFn, label = 'ReloadCheck') {
  const TOTAL_RELOADS = 6;
  const MIN_SPAN_MS = 15000;
  const startTime = Date.now();

  for (let reloadIdx = 1; reloadIdx <= TOTAL_RELOADS; reloadIdx++) {
    await page.reload({ waitUntil: 'domcontentloaded' });

    // Every reload must preserve logged-in session without falling back to guest state
    await page.locator('[data-testid="nav-section-social"]').first().waitFor({ timeout: 10000 });
    const loginBtns = await page.getByRole('button', { name: /تسجيل الدخول/ }).count();
    assert(loginBtns === 0, `[${label}] Session lost on reload ${reloadIdx}/${TOTAL_RELOADS}`);

    await verifyFn(reloadIdx);

    const targetElapsedMs = Math.round((reloadIdx / TOTAL_RELOADS) * MIN_SPAN_MS);
    const remainingMs = targetElapsedMs - (Date.now() - startTime);
    if (remainingMs > 0) {
      await page.waitForTimeout(remainingMs);
      // Re-run verification at end of interval to catch background poll flicker
      await verifyFn(reloadIdx);
    }
  }

  const totalElapsed = Date.now() - startTime;
  assert(totalElapsed >= MIN_SPAN_MS - 100, `[${label}] 6-reload window finished too fast (${totalElapsed}ms)`);
  console.log(ANSI.green(`✅ [${label}] Verified 6 reloads across ${(totalElapsed / 1000).toFixed(1)}s with zero flicker!`));
}

async function verifyInCleanContext(browser, user, verifyFn, errors, label = 'CleanContext') {
  const ctx = await newHumanContext(browser);
  const page = await ctx.newPage();
  attachErrorListeners(page, label, errors);
  try {
    await page.goto(BASE_URL, { waitUntil: 'domcontentloaded' });
    const hasPriorStorage = await page.evaluate(() => Boolean(localStorage.getItem('socialcart_user')));
    assert(!hasPriorStorage, `[${label}] Expected empty localStorage in fresh BrowserContext`);
    await loginUser(page, user);
    await verifyFn(page);
    console.log(ANSI.green(`✅ [${label}] Verified 100% server persistence in fresh BrowserContext!`));
  } finally {
    await ctx.close();
  }
}

async function createPost(page, { title, description, tags }, trackers) {
  await page.getByRole('button', { name: /منشور جديد/ }).first().click();
  await page.locator('input[placeholder*="تجربتي في بناء"]').fill(title);
  await page.locator('textarea').first().fill(description);
  if (tags) {
    await page.locator('input[placeholder*="تصميم برمجة"]').fill(tags);
  }
  await page.getByRole('button', { name: /نشر المنشور|إرسال المنشور|نشر في المجتمع/ }).first().click();
  const article = page.locator(`article:has-text("${title}")`).first();
  await article.waitFor({ timeout: 10000 });
  const postId = await article.getAttribute('data-post-id');
  assert(postId, `Post "${title}" missing data-post-id`);
  trackers.createdPostIds.add(postId);
  return postId;
}

async function createProduct(page, { title, description, price, category, fileUrl }, trackers) {
  await page.locator('[data-testid="nav-section-market"]').first().click();
  await page.locator('[data-testid="nav-sell-product-btn"]').first().click();

  await page.locator('input[placeholder*="حزمة أيقونات 3D"]').fill(title);
  await page.locator('textarea[placeholder*="اشرح للمشتري"]').fill(description);
  if (category) {
    await page.locator('form select').first().selectOption(category);
  }
  await page.locator('input[type="number"][placeholder="25"]').fill(String(price));
  await page.locator('input[placeholder*="drive.google.com"]').fill(fileUrl || 'https://files.socialcart.org/assets/digital-pack.zip');

  await page.getByRole('button', { name: /إدراج المنتج في الماركت الآن/ }).click();
  const card = page.locator(`[data-testid^="product-card-"]:has-text("${title}")`).first();
  await card.waitFor({ timeout: 10000 });
  const prodId = await card.getAttribute('data-product-id');
  assert(prodId, `Product "${title}" missing data-product-id`);
  trackers.createdProductIds.add(prodId);
  return prodId;
}

async function getPostCountsFromDOM(page, postId) {
  const likesTxt = await page.locator(`[data-testid="likes-count-${postId}"]`).innerText();
  const commentsTxt = await page.locator(`[data-testid="comments-count-${postId}"]`).innerText();
  return {
    likes: parseInt(likesTxt.replace(/\D/g, ''), 10),
    comments: parseInt(commentsTxt.replace(/\D/g, ''), 10)
  };
}

async function runEdgeCaseSuite(browser, trackers, errors, runId) {
  console.log('=== Suite A: Deep Edge-Case Checks ===');
  const userA = {
    displayName: `الكاتب الموثق ${runId}`,
    username: `e2e_author_${runId}`,
    email: `e2e_author_${runId}@example.com`,
    password: 'StrongPassword#123'
  };
  const userB = {
    displayName: `المراجع الثاني ${runId}`,
    username: `e2e_viewer_${runId}`,
    email: `e2e_viewer_${runId}@example.com`,
    password: 'StrongPassword#123'
  };
  const userC = {
    displayName: `المعجب الثالث ${runId}`,
    username: `e2e_liker_${runId}`,
    email: `e2e_liker_${runId}@example.com`,
    password: 'StrongPassword#123'
  };

  const ctxA = await newHumanContext(browser);
  const ctxB = await newHumanContext(browser);
  const ctxC = await newHumanContext(browser);

  const pageA = await ctxA.newPage();
  const pageB = await ctxB.newPage();
  const pageC = await ctxC.newPage();

  attachErrorListeners(pageA, 'Edge-CtxA', errors);
  attachErrorListeners(pageB, 'Edge-CtxB', errors);
  attachErrorListeners(pageC, 'Edge-CtxC', errors);

  try {
    await pageA.goto(BASE_URL, { waitUntil: 'domcontentloaded' });
    await registerUser(pageA, userA, trackers);

    const post1Id = await createPost(pageA, {
      title: `تحقق تزامن أول ${runId}`,
      description: 'فحص حفظ مسودة الزائر وتحديث الملف الشخصي بدون إحياء الإعجابات الملغاة.',
      tags: 'تحقق'
    }, trackers);

    const post2Id = await createPost(pageA, {
      title: `تحقق حذف ثاني ${runId}`,
      description: 'فحص تزامن الحذف التلقائي عبر الحسابات.',
      tags: 'جودة'
    }, trackers);

    await pageA.waitForTimeout(700);

    // Guest comment guard & draft preservation
    await pageB.goto(BASE_URL, { waitUntil: 'domcontentloaded' });
    await pageB.locator(`[data-post-id="${post1Id}"]`).waitFor({ timeout: 10000 });
    const guestDraft = `مسودة زائر ${runId}`;
    const commentInputB = pageB.locator(`#comment-input-${post1Id}`);
    await commentInputB.fill(guestDraft);
    await commentInputB.press('Enter');
    await pageB.getByText('تسجيل الدخول إلى حسابك').waitFor({ timeout: 5000 });
    await pageB.locator('.fixed.inset-0.z-50 button').first().click();
    await pageB.waitForTimeout(250);
    assert((await commentInputB.inputValue()) === guestDraft, 'Guest comment draft was lost!');

    let srvPosts = await (await fetch(`${BASE_URL}/api/posts`)).json();
    let srvPost1 = srvPosts.find(p => p.id === post1Id);
    assert(srvPost1 && srvPost1.comments.length === 0, 'Guest comment leaked to server!');

    // Account C likes post1 (1 like)
    await pageC.goto(BASE_URL, { waitUntil: 'domcontentloaded' });
    await registerUser(pageC, userC, trackers);
    const userCId = await pageC.evaluate(() => JSON.parse(localStorage.getItem('socialcart_user') || '{}').id || '');
    await pageC.locator(`[data-testid="like-btn-${post1Id}"]`).click();
    await pageC.waitForTimeout(600);
    assert((await getPostCountsFromDOM(pageC, post1Id)).likes === 1, 'Expected 1 like from C');

    // Account B registers, rapidly toggles like 4x (ends unliked), submits 5 rapid comments, deletes #3
    await registerUser(pageB, userB, trackers);
    const userBId = await pageB.evaluate(() => JSON.parse(localStorage.getItem('socialcart_user') || '{}').id || '');
    const likeBtnB = pageB.locator(`[data-testid="like-btn-${post1Id}"]`);
    await likeBtnB.click();
    await likeBtnB.click();
    await likeBtnB.click();
    await likeBtnB.click();
    await pageB.waitForTimeout(800);
    assert((await getPostCountsFromDOM(pageB, post1Id)).likes === 1, 'Expected 1 like after rapid even toggles');

    for (let i = 1; i <= 5; i++) {
      await pageB.locator(`#comment-input-${post1Id}`).fill(`تعليق_${i}_${runId}`);
      await pageB.locator(`#comment-input-${post1Id}`).press('Enter');
    }
    await pageB.waitForTimeout(1000);
    assert((await getPostCountsFromDOM(pageB, post1Id)).comments === 5, 'Expected 5 rapid comments');

    const comment3Card = pageB.locator(`[data-post-id="${post1Id}"] div.group:has-text("تعليق_3_${runId}")`).first();
    await comment3Card.locator('button[title="حذف هذا التعليق"]').click();
    await pageB.waitForTimeout(800);
    assert((await getPostCountsFromDOM(pageB, post1Id)).comments === 4, 'Expected 4 comments after delete');

    // Account A edits profile displayName -> must NOT resurrect unlikes or deleted comment #3
    await pageA.getByRole('button', { name: 'الملف الشخصي' }).first().click();
    await pageA.getByRole('button', { name: 'المعلومات الشخصية' }).first().click();
    const updatedName = `الكاتب_المحدث_${runId}`;
    await pageA.locator('form input[type="text"]').first().fill(updatedName);
    await pageA.getByRole('button', { name: /حفظ التغييرات/ }).click();
    await pageA.getByText('تم حفظ وتحديث بيانات الملف الشخصي بنجاح!').waitFor({ timeout: 5000 });
    await pageA.waitForTimeout(700);

    srvPosts = await (await fetch(`${BASE_URL}/api/posts`)).json();
    srvPost1 = srvPosts.find(p => p.id === post1Id);
    assert(srvPost1.author.displayName === updatedName, 'Profile sync did not update server author displayName');
    assert(srvPost1.likesCount === 1, `Profile sync resurrected likes (${srvPost1.likesCount})`);
    assert(
      Boolean(userBId) && Boolean(userCId) &&
      Array.isArray(srvPost1.likedUserIds) && srvPost1.likedUserIds.length === 1 &&
      srvPost1.likedUserIds.some(uid => uid === userCId || String(uid || '').toLowerCase() === userC.username.toLowerCase()) &&
      !srvPost1.likedUserIds.some(uid => uid === userBId || String(uid || '').toLowerCase() === userB.username.toLowerCase()),
      `Expected only Account C (${userCId}) in likedUserIds, not B (${userBId}), got: ${JSON.stringify(srvPost1.likedUserIds)}`
    );
    assert(srvPost1.comments.length === 4, `Profile sync resurrected deleted comments (${srvPost1.comments.length})`);
    assert(!srvPost1.comments.some(c => String(c?.text || '').includes(`تعليق_3_${runId}`)), 'Profile sync resurrected deleted comment #3 on server!');

    // Verify across 6 consecutive reloads over 15s (zero flicker + updated author name + no resurrected deleted comment)
    await verifyAcrossSixReloads(pageB, async (reloadIdx) => {
      await pageB.locator(`[data-post-id="${post1Id}"]`).waitFor({ timeout: 10000 });
      const counts = await getPostCountsFromDOM(pageB, post1Id);
      assert(counts.likes === 1 && counts.comments === 4, `Flicker on reload #${reloadIdx}: ${JSON.stringify(counts)}`);
      const postText = await pageB.locator(`[data-post-id="${post1Id}"]`).innerText();
      assert(postText.includes(updatedName), `Updated author name missing on reload #${reloadIdx}`);
      assert(!postText.includes(`تعليق_3_${runId}`), `Deleted comment resurrected on reload #${reloadIdx}`);
    }, 'SuiteA-ContextB');

    // Verify same state in a brand-new clean BrowserContext (no localStorage)
    await verifyInCleanContext(browser, userB, async (cleanPage) => {
      await cleanPage.locator(`[data-post-id="${post1Id}"]`).waitFor({ timeout: 10000 });
      const counts = await getPostCountsFromDOM(cleanPage, post1Id);
      assert(counts.likes === 1 && counts.comments === 4, `CleanContext mismatch: ${JSON.stringify(counts)}`);
      const postText = await cleanPage.locator(`[data-post-id="${post1Id}"]`).innerText();
      assert(postText.includes(updatedName), 'Updated author name missing in clean BrowserContext');
      assert(!postText.includes(`تعليق_3_${runId}`), 'Deleted comment resurrected in clean BrowserContext');
    }, errors, 'SuiteA-CleanCtxB');

    // Delete post2 on Account A -> verify Account B auto-removes it via poll and stays deleted after reload
    await pageA.getByRole('button', { name: /منشوراتي/ }).first().click();
    await pageA.locator(`div.rounded-2xl:has-text("تحقق حذف ثاني ${runId}") button[title="حذف هذا المنشور"]`).first().click();
    await pageA.getByRole('button', { name: 'نعم، احذف نهائياً' }).click();
    await pageB.locator(`[data-post-id="${post2Id}"]`).waitFor({ state: 'detached', timeout: 11000 });
    await pageB.reload({ waitUntil: 'domcontentloaded' });
    assert((await pageB.locator(`[data-post-id="${post2Id}"]`).count()) === 0, 'Deleted post2 resurrected after reload!');

    // Delete post1 as well so Suite B starts cleanly without edge-case posts
    await pageA.locator(`div.rounded-2xl:has-text("تحقق تزامن أول ${runId}") button[title="حذف هذا المنشور"]`).first().click();
    await pageA.getByRole('button', { name: 'نعم، احذف نهائياً' }).click();
    await pageB.locator(`[data-post-id="${post1Id}"]`).waitFor({ state: 'detached', timeout: 11000 });
    const postsAfterSuiteADel = await (await fetch(`${BASE_URL}/api/posts`)).json();
    assert(
      Array.isArray(postsAfterSuiteADel) &&
      !postsAfterSuiteADel.some(p => p.id === post1Id) &&
      !postsAfterSuiteADel.some(p => p.id === post2Id),
      `Deleted Suite A posts still exist on server: ${post1Id}, ${post2Id}`
    );
    trackers.createdPostIds.delete(post1Id);
    trackers.createdPostIds.delete(post2Id);

    console.log(ANSI.boldGreen('✅ Suite A passed!'));
  } finally {
    await ctxA.close();
    await ctxB.close();
    await ctxC.close();
  }
}

async function runScale10x10x10Suite(browser, trackers, errors, runId) {
  console.log('=== Suite B: 10 Accounts x 10 Posts x 10 Likes x 10 Comments ===');
  const ACCOUNTS_COUNT = 10;
  const POSTS_PER_ACCOUNT = 10;
  const totalExpectedPosts = ACCOUNTS_COUNT * POSTS_PER_ACCOUNT;

  const accounts = Array.from({ length: ACCOUNTS_COUNT }, (_, idx) => ({
    displayName: `ناشر_${idx + 1}_${runId}`,
    username: `e2e_scale_${runId}_${idx + 1}`,
    email: `e2e_scale_${runId}_${idx + 1}@example.com`,
    password: 'StrongPassword#123'
  }));

  const postIds = [];
  const postMetaList = [];

  // Step 1: 10 accounts each register and publish 10 posts
  for (let a = 0; a < ACCOUNTS_COUNT; a++) {
    const ctx = await newHumanContext(browser);
    const page = await ctx.newPage();
    attachErrorListeners(page, `Scale-Create-${a + 1}`, errors);
    try {
      await page.goto(BASE_URL, { waitUntil: 'domcontentloaded' });
      await registerUser(page, accounts[a], trackers);
      for (let p = 0; p < POSTS_PER_ACCOUNT; p++) {
        const title = `منشور_مقياس_${runId}_u${a + 1}_p${p + 1}`;
        const pid = await createPost(page, {
          title,
          description: `تفاصيل منشور رقم ${p + 1} للحساب رقم ${a + 1}.`,
          tags: `مقياس_${a + 1}`
        }, trackers);
        postIds.push(pid);
        const meta = {
          id: pid,
          title,
          authorDisplayName: accounts[a].displayName,
          expectedLikes: 10,
          expectedComments: 10
        };
        postMetaList.push(meta);
        trackers.activePosts.set(pid, meta);
      }
      // Let final saveRemotePost settle
      await page.waitForTimeout(500);
    } finally {
      await ctx.close();
    }
    console.log(`[Suite B] Account ${a + 1}/10 created 10 posts (total: ${postIds.length})`);
  }

  assert(postIds.length === totalExpectedPosts, `Expected ${totalExpectedPosts} posts, got ${postIds.length}`);

  // Step 2: Same 10 accounts each log in and add 1 like + 1 comment on every single post (1000 likes + 1000 comments)
  for (let a = 0; a < ACCOUNTS_COUNT; a++) {
    const ctx = await newHumanContext(browser);
    const page = await ctx.newPage();
    attachErrorListeners(page, `Scale-Interact-${a + 1}`, errors);

    let inFlightMutations = 0;
    const isMutationReq = req => {
      const u = req.url();
      return req.method() === 'POST' && (u.includes('/api/posts/') && (u.endsWith('/like') || u.endsWith('/comments')));
    };
    page.on('request', req => { if (isMutationReq(req)) inFlightMutations++; });
    page.on('requestfinished', req => { if (isMutationReq(req)) inFlightMutations = Math.max(0, inFlightMutations - 1); });
    page.on('requestfailed', req => { if (isMutationReq(req)) inFlightMutations = Math.max(0, inFlightMutations - 1); });

    try {
      await page.goto(BASE_URL, { waitUntil: 'domcontentloaded' });
      await loginUser(page, accounts[a]);
      await page.locator(`[data-post-id="${postIds[0]}"]`).waitFor({ timeout: 10000 });

      for (let i = 0; i < postIds.length; i++) {
        const pid = postIds[i];
        await page.locator(`[data-testid="like-btn-${pid}"]`).click();
        const input = page.locator(`#comment-input-${pid}`);
        await input.fill(`تفاعل_${a + 1}_${i + 1}_${runId}`);
        await input.press('Enter');
      }

      // Wait deterministically until all queued like/comment POSTs finish
      const flushStart = Date.now();
      while (inFlightMutations > 0 && Date.now() - flushStart < 20000) {
        await page.waitForTimeout(100);
      }
      assert(inFlightMutations === 0, `[Suite B] Account ${a + 1}/10 still had ${inFlightMutations} in-flight mutations after 20s`);
      await page.waitForTimeout(400);
    } finally {
      await ctx.close();
    }
    console.log(`[Suite B] Account ${a + 1}/10 completed 100 likes + 100 comments`);
  }

  // Step 3: Fresh verifier account checks ALL 100 posts (10 likes + 10 comments + rendered comment DOM) across ALL 6 reloads + clean context
  const assertAll100PostsInDOM = async (targetPage, stageLabel) => {
    await targetPage.locator(`[data-post-id="${postIds[0]}"]`).waitFor({ timeout: 10000 });
    const result = await targetPage.evaluate((expected) => {
      const failures = [];
      for (const item of expected) {
        const article = document.querySelector(`[data-post-id="${item.id}"]`);
        if (!article) {
          failures.push(`Missing post ${item.id} (${item.title})`);
          continue;
        }
        const txt = article.textContent || '';
        if (!txt.includes(item.title)) {
          failures.push(`Post ${item.id} missing title ${item.title}`);
        }
        if (!txt.includes(item.authorDisplayName)) {
          failures.push(`Post ${item.id} missing author ${item.authorDisplayName}`);
        }
        const likesEl = article.querySelector(`[data-testid="likes-count-${item.id}"]`);
        const commentsEl = article.querySelector(`[data-testid="comments-count-${item.id}"]`);
        const likesNum = likesEl ? parseInt((likesEl.textContent || '').replace(/\D/g, ''), 10) : -1;
        const commentsNum = commentsEl ? parseInt((commentsEl.textContent || '').replace(/\D/g, ''), 10) : -1;
        if (likesNum !== item.expectedLikes) {
          failures.push(`Post ${item.id} likes expected ${item.expectedLikes}, got ${likesNum}`);
        }
        if (commentsNum !== item.expectedComments) {
          failures.push(`Post ${item.id} comments count expected ${item.expectedComments}, got ${commentsNum}`);
        }
        const renderedCommentNodes = article.querySelectorAll('div.space-y-2 > div.group');
        if (renderedCommentNodes.length !== item.expectedComments) {
          failures.push(`Post ${item.id} rendered comment nodes expected ${item.expectedComments}, got ${renderedCommentNodes.length}`);
        }
      }
      return failures;
    }, postMetaList);
    assert(result.length === 0, `[${stageLabel}] DOM verification failures:\n${result.slice(0, 10).join('\n')}`);
  };

  const verifierUser = {
    displayName: `المدقق_العام_${runId}`,
    username: `e2e_verifier_${runId}`,
    email: `e2e_verifier_${runId}@example.com`,
    password: 'StrongPassword#123'
  };
  const ctxV = await newHumanContext(browser);
  const pageV = await ctxV.newPage();
  attachErrorListeners(pageV, 'Scale-Verifier', errors);
  try {
    await pageV.goto(BASE_URL, { waitUntil: 'domcontentloaded' });
    await registerUser(pageV, verifierUser, trackers);

    await assertAll100PostsInDOM(pageV, 'SuiteB-Initial');

    // Anti-flicker check across ALL 6 reloads / 15s inspecting ALL 100 posts on EVERY reload
    await verifyAcrossSixReloads(pageV, async (reloadIdx) => {
      await assertAll100PostsInDOM(pageV, `SuiteB-Reload#${reloadIdx}`);
    }, 'SuiteB-Verifier');

    // Also verify ALL 100 posts + 1000 likes + 1000 comments in a brand-new clean BrowserContext (0 localStorage)
    await verifyInCleanContext(browser, verifierUser, async (cleanPage) => {
      await assertAll100PostsInDOM(cleanPage, 'SuiteB-CleanContext');
    }, errors, 'SuiteB-CleanVerifier');

    // Verify server JSON counts match 100%
    const srvPosts = await (await fetch(`${BASE_URL}/api/posts`)).json();
    for (const pid of postIds) {
      const sp = srvPosts.find(x => x.id === pid);
      assert(sp, `Post ${pid} missing on server`);
      assert(sp.likesCount === 10, `Server likesCount mismatch for ${pid}: ${sp.likesCount}`);
      assert(Array.isArray(sp.likedUserIds) && new Set(sp.likedUserIds).size === 10, `Unique likedUserIds mismatch for ${pid}: ${Array.isArray(sp.likedUserIds) ? new Set(sp.likedUserIds).size : 'missing'}/10`);
      assert((sp.comments || []).length === 10, `Server comments mismatch for ${pid}: ${(sp.comments || []).length}`);
      const uniqueCommentTexts = new Set((sp.comments || []).map(c => String(c?.text || '').trim()).filter(Boolean));
      assert(uniqueCommentTexts.size === 10, `Duplicate or blank comments detected on server for ${pid}: unique=${uniqueCommentTexts.size}/10`);
    }
    console.log(ANSI.boldGreen('✅ Suite B passed: 100 posts, 1000 likes, 1000 comments verified across all 6 reloads & clean context with 0 flicker!'));
  } finally {
    await ctxV.close();
  }
}

async function runMessagesE2ESuite(browser, trackers, errors, runId) {
  console.log('=== Suite C: Social + Market Messages (Dual Channel, Unread Toggle, 6 Reloads / 15s, Clean Context) ===');
  const sellerUser = {
    displayName: `بائع_الرسائل_${runId}`,
    username: `e2e_msg_seller_${runId}`,
    email: `e2e_msg_seller_${runId}@example.com`,
    password: 'StrongPassword#123'
  };
  const buyerUser = {
    displayName: `مشتري_الرسائل_${runId}`,
    username: `e2e_msg_buyer_${runId}`,
    email: `e2e_msg_buyer_${runId}@example.com`,
    password: 'StrongPassword#123'
  };

  const ctxSeller = await newHumanContext(browser);
  const ctxBuyer = await newHumanContext(browser);
  const pageSeller = await ctxSeller.newPage();
  const pageBuyer = await ctxBuyer.newPage();

  attachErrorListeners(pageSeller, 'Messages-Seller', errors);
  attachErrorListeners(pageBuyer, 'Messages-Buyer', errors);

  const postTitle = `منشور_مراسلة_اجتماعية_${runId}`;
  const productTitle = `حزمة_استفسار_متجر_${runId}`;
  const buyerSocialMsg = `رسالة_اجتماعية_اولى_${runId}`;
  const sellerSocialReply = `رد_اجتماعي_من_البائع_${runId}`;
  const buyerMarketMsg = `استفسار_منتج_رقمي_${runId}`;
  const sellerMarketReply = `رد_المتجر_من_البائع_${runId}`;

  try {
    // 1. Seller creates 1 Social post + 1 Marketplace product
    await pageSeller.goto(BASE_URL, { waitUntil: 'domcontentloaded' });
    await registerUser(pageSeller, sellerUser, trackers);
    const postId = await createPost(pageSeller, {
      title: postTitle,
      description: 'منشور للتأكد من أن المراسلة الاجتماعية لا تختلط بمراسلات المتجر.',
      tags: 'تواصل'
    }, trackers);
    trackers.activePosts.set(postId, {
      id: postId,
      title: postTitle,
      authorDisplayName: sellerUser.displayName,
      expectedLikes: 0,
      expectedComments: 0
    });

    const prodId = await createProduct(pageSeller, {
      title: productTitle,
      description: 'منتج لاختبار استفسارات المتجر وشارة عدم القراءة.',
      price: 35,
      category: 'برمجة وتطوير',
      fileUrl: `https://files.socialcart.org/assets/msg_item_${runId}.zip`
    }, trackers);
    trackers.activeProducts.set(prodId, {
      id: prodId,
      title: productTitle,
      price: 35,
      expectedSales: 0,
      expectedReviewsCount: 0
    });
    await pageSeller.waitForTimeout(500);

    // Return seller to Social Feed home so unread badges for both sections are observable cleanly
    await pageSeller.locator('[data-testid="nav-section-social"]').first().click();

    // 2. Buyer registers, opens Social chat directly from Seller's post
    await pageBuyer.goto(BASE_URL, { waitUntil: 'domcontentloaded' });
    await registerUser(pageBuyer, buyerUser, trackers);
    const postCardBuyer = pageBuyer.locator(`[data-post-id="${postId}"]`).first();
    await postCardBuyer.waitFor({ timeout: 10000 });
    await postCardBuyer.getByRole('button', { name: 'مراسلة' }).click();

    await pageBuyer.locator('[data-testid="messages-hub-social"]').waitFor({ timeout: 8000 });
    assert((await pageBuyer.locator('[data-testid="chat-active-product-banner"]').count()) === 0, 'Social chat unexpectedly showed product banner!');

    const socialCardBuyer = pageBuyer.locator(`[data-testid^="conv-card-"]:has-text("${sellerUser.displayName}")`).first();
    await socialCardBuyer.waitFor({ timeout: 8000 });
    const socialConvId = await socialCardBuyer.getAttribute('data-conv-id');
    assert(socialConvId, 'Missing socialConvId');
    trackers.createdConvIds.add(socialConvId);

    await pageBuyer.locator('[data-testid="chat-message-input"]').fill(buyerSocialMsg);
    await pageBuyer.locator('[data-testid="chat-send-btn"]').click();
    await pageBuyer.locator(`[data-testid^="chat-msg-"]:has-text("${buyerSocialMsg}")`).waitFor({ timeout: 8000 });

    // 3. Same Buyer navigates to Marketplace & opens Market inquiry chat on Seller's product
    await pageBuyer.locator('[data-testid="nav-section-market"]').first().click();
    await pageBuyer.locator(`[data-testid="product-card-${prodId}"]`).waitFor({ timeout: 10000 });
    await pageBuyer.locator(`[data-testid="contact-seller-${prodId}"]`).click();

    await pageBuyer.locator('[data-testid="messages-hub-market"]').waitFor({ timeout: 8000 });
    const bannerText = await pageBuyer.locator('[data-testid="chat-active-product-banner"]').innerText();
    assert(bannerText.includes(productTitle), `Market inquiry banner missing product title (${bannerText})`);

    const marketCardBuyer = pageBuyer.locator(`[data-testid^="conv-card-"]:has-text("${productTitle}")`).first();
    await marketCardBuyer.waitFor({ timeout: 8000 });
    const marketConvId = await marketCardBuyer.getAttribute('data-conv-id');
    assert(marketConvId && marketConvId !== socialConvId, 'Market chat collided with Social chat ID!');
    trackers.createdConvIds.add(marketConvId);

    await pageBuyer.locator('[data-testid="chat-message-input"]').fill(buyerMarketMsg);
    await pageBuyer.locator('[data-testid="chat-send-btn"]').click();
    await pageBuyer.locator(`[data-testid^="chat-msg-"]:has-text("${buyerMarketMsg}")`).waitFor({ timeout: 8000 });

    // 4. Seller verifies unread badges in BOTH sections, channel isolation, reads & replies in both
    await pageSeller.locator('[data-testid="nav-unread-social-badge"]').waitFor({ timeout: 8000 });
    await pageSeller.locator('[data-testid="nav-tab-social-messages"]').click();
    await pageSeller.locator('[data-testid="messages-hub-social"]').waitFor({ timeout: 8000 });

    // Strictly isolated: Social hub must contain socialConvId and NOT marketConvId
    await pageSeller.locator(`[data-testid="conv-card-${socialConvId}"]`).waitFor({ timeout: 8000 });
    assert((await pageSeller.locator(`[data-testid="conv-card-${marketConvId}"]`).count()) === 0, 'Market conversation leaked into Social MessagesHub!');
    await pageSeller.locator(`[data-testid="conv-unread-${socialConvId}"]`).waitFor({ timeout: 5000 });

    // Open Social chat -> unread badge clears -> reply back
    await pageSeller.locator(`[data-testid="conv-card-${socialConvId}"]`).click();
    await pageSeller.locator(`[data-testid="conv-unread-${socialConvId}"]`).waitFor({ state: 'detached', timeout: 5000 });
    await pageSeller.locator(`[data-testid^="chat-msg-"]:has-text("${buyerSocialMsg}")`).waitFor({ timeout: 8000 });
    await pageSeller.locator('[data-testid="chat-message-input"]').fill(sellerSocialReply);
    await pageSeller.locator('[data-testid="chat-send-btn"]').click();
    await pageSeller.locator(`[data-testid^="chat-msg-"]:has-text("${sellerSocialReply}")`).waitFor({ timeout: 8000 });

    // Switch Seller to Market -> verify Market unread badge & product pill -> read & reply
    await pageSeller.locator('[data-testid="nav-section-market"]').first().click();
    await pageSeller.locator('[data-testid="nav-unread-market-badge"]').waitFor({ timeout: 8000 });
    await pageSeller.locator('[data-testid="nav-tab-market-messages"]').click();
    await pageSeller.locator('[data-testid="messages-hub-market"]').waitFor({ timeout: 8000 });

    await pageSeller.locator(`[data-testid="conv-card-${marketConvId}"]`).waitFor({ timeout: 8000 });
    assert((await pageSeller.locator(`[data-testid="conv-card-${socialConvId}"]`).count()) === 0, 'Social conversation leaked into Market MessagesHub!');
    const pillText = await pageSeller.locator(`[data-testid="conv-product-pill-${marketConvId}"]`).innerText();
    assert(pillText.includes(productTitle), `Product pill mismatch: ${pillText}`);
    await pageSeller.locator(`[data-testid="conv-unread-${marketConvId}"]`).waitFor({ timeout: 5000 });

    await pageSeller.locator(`[data-testid="conv-card-${marketConvId}"]`).click();
    await pageSeller.locator(`[data-testid="conv-unread-${marketConvId}"]`).waitFor({ state: 'detached', timeout: 5000 });
    await pageSeller.locator(`[data-testid^="chat-msg-"]:has-text("${buyerMarketMsg}")`).waitFor({ timeout: 8000 });
    await pageSeller.locator('[data-testid="chat-message-input"]').fill(sellerMarketReply);
    await pageSeller.locator('[data-testid="chat-send-btn"]').click();
    await pageSeller.locator(`[data-testid^="chat-msg-"]:has-text("${sellerMarketReply}")`).waitFor({ timeout: 8000 });

    // 5. Buyer receives both replies live via poll
    await pageBuyer.locator(`[data-testid^="chat-msg-"]:has-text("${sellerMarketReply}")`).waitFor({ timeout: 8000 });
    await pageBuyer.locator('[data-testid="nav-section-social"]').first().click();
    await pageBuyer.locator('[data-testid="nav-tab-social-messages"]').click();
    await pageBuyer.locator(`[data-testid="conv-card-${socialConvId}"]`).click();
    await pageBuyer.locator(`[data-testid^="chat-msg-"]:has-text("${sellerSocialReply}")`).waitFor({ timeout: 8000 });

    // 6. Seller toggles Market conversation UNREAD -> verify unread server persistence across 6 reloads / 15s + clean context!
    await pageSeller.locator(`[data-testid="conv-toggle-unread-${marketConvId}"]`).click();
    await pageSeller.locator(`[data-testid="conv-unread-${marketConvId}"]`).waitFor({ timeout: 5000 });
    await pageSeller.locator('[data-testid="nav-unread-market-badge"]').waitFor({ timeout: 5000 });
    await pageSeller.waitForTimeout(500);

    await verifyAcrossSixReloads(pageSeller, async (reloadIdx) => {
      // Check Social isolation + full two-way social messages
      await pageSeller.locator('[data-testid="nav-tab-social-messages"]').click();
      await pageSeller.locator('[data-testid="messages-hub-social"]').waitFor({ timeout: 8000 });
      await pageSeller.locator(`[data-testid="conv-card-${socialConvId}"]`).waitFor({ timeout: 8000 });
      assert((await pageSeller.locator(`[data-testid="conv-card-${marketConvId}"]`).count()) === 0, `[Reload #${reloadIdx}] Market chat leaked into Social!`);
      await pageSeller.locator(`[data-testid="conv-card-${socialConvId}"]`).click();
      await pageSeller.locator(`[data-testid^="chat-msg-"]:has-text("${buyerSocialMsg}")`).waitFor({ timeout: 8000 });
      await pageSeller.locator(`[data-testid^="chat-msg-"]:has-text("${sellerSocialReply}")`).waitFor({ timeout: 8000 });

      // Check Market unread state persisted (do NOT click card so unread badge stays observable across all 6 reloads)
      await pageSeller.locator('[data-testid="nav-section-market"]').first().click();
      await pageSeller.locator('[data-testid="nav-unread-market-badge"]').waitFor({ timeout: 8000 });
      await pageSeller.locator('[data-testid="nav-tab-market-messages"]').click();
      await pageSeller.locator(`[data-testid="conv-card-${marketConvId}"]`).waitFor({ timeout: 8000 });
      await pageSeller.locator(`[data-testid="conv-unread-${marketConvId}"]`).waitFor({ timeout: 5000 });
      assert((await pageSeller.locator(`[data-testid="conv-card-${socialConvId}"]`).count()) === 0, `[Reload #${reloadIdx}] Social chat leaked into Market!`);

      // Return to social header for next reload baseline
      await pageSeller.locator('[data-testid="nav-section-social"]').first().click();
    }, 'SuiteC-Seller6Reloads');

    // Verify Seller unread toggle + full thread messages in a clean BrowserContext (no localStorage)
    await verifyInCleanContext(browser, sellerUser, async (cleanSeller) => {
      await cleanSeller.locator('[data-testid="nav-section-market"]').first().click();
      await cleanSeller.locator('[data-testid="nav-unread-market-badge"]').waitFor({ timeout: 8000 });
      await cleanSeller.locator('[data-testid="nav-tab-market-messages"]').click();
      await cleanSeller.locator(`[data-testid="conv-unread-${marketConvId}"]`).waitFor({ timeout: 5000 });
      assert((await cleanSeller.locator(`[data-testid="conv-card-${socialConvId}"]`).count()) === 0, 'CleanContext Social chat leaked into Market!');
      // Click card in clean context -> clears unread and renders both Market messages from server
      await cleanSeller.locator(`[data-testid="conv-card-${marketConvId}"]`).click();
      await cleanSeller.locator(`[data-testid="conv-unread-${marketConvId}"]`).waitFor({ state: 'detached', timeout: 5000 });
      await cleanSeller.locator(`[data-testid^="chat-msg-"]:has-text("${buyerMarketMsg}")`).waitFor({ timeout: 8000 });
      await cleanSeller.locator(`[data-testid^="chat-msg-"]:has-text("${sellerMarketReply}")`).waitFor({ timeout: 8000 });
      assert((await cleanSeller.locator('[data-testid="chat-active-product-banner"]').innerText()).includes(productTitle), 'CleanContext Market banner mismatch');
    }, errors, 'SuiteC-CleanSeller');

    // Also verify Buyer's both conversations & full message threads across 6 reloads / 15s
    await verifyAcrossSixReloads(pageBuyer, async (reloadIdx) => {
      await pageBuyer.locator('[data-testid="nav-tab-social-messages"]').click();
      await pageBuyer.locator('[data-testid="messages-hub-social"]').waitFor({ timeout: 8000 });
      await pageBuyer.locator(`[data-testid="conv-card-${socialConvId}"]`).waitFor({ timeout: 8000 });
      assert((await pageBuyer.locator(`[data-testid="conv-card-${marketConvId}"]`).count()) === 0, `[Buyer Reload #${reloadIdx}] Market chat leaked into Social!`);
      await pageBuyer.locator(`[data-testid="conv-card-${socialConvId}"]`).click();
      await pageBuyer.locator(`[data-testid^="chat-msg-"]:has-text("${buyerSocialMsg}")`).waitFor({ timeout: 8000 });
      await pageBuyer.locator(`[data-testid^="chat-msg-"]:has-text("${sellerSocialReply}")`).waitFor({ timeout: 8000 });

      await pageBuyer.locator('[data-testid="nav-section-market"]').first().click();
      await pageBuyer.locator('[data-testid="nav-tab-market-messages"]').click();
      await pageBuyer.locator('[data-testid="messages-hub-market"]').waitFor({ timeout: 8000 });
      await pageBuyer.locator(`[data-testid="conv-card-${marketConvId}"]`).waitFor({ timeout: 8000 });
      assert((await pageBuyer.locator(`[data-testid="conv-card-${socialConvId}"]`).count()) === 0, `[Buyer Reload #${reloadIdx}] Social chat leaked into Market!`);
      await pageBuyer.locator(`[data-testid="conv-card-${marketConvId}"]`).click();
      await pageBuyer.locator(`[data-testid^="chat-msg-"]:has-text("${buyerMarketMsg}")`).waitFor({ timeout: 8000 });
      await pageBuyer.locator(`[data-testid^="chat-msg-"]:has-text("${sellerMarketReply}")`).waitFor({ timeout: 8000 });

      await pageBuyer.locator('[data-testid="nav-section-social"]').first().click();
    }, 'SuiteC-Buyer6Reloads');

    // 7. Seller deletes Social conversation -> verify per-user hiding for Seller, preservation for Buyer, and permanent deletion once both delete
    await pageSeller.locator('[data-testid="nav-section-social"]').first().click();
    await pageSeller.locator('[data-testid="nav-tab-social-messages"]').click();
    await pageSeller.locator(`[data-testid="conv-delete-${socialConvId}"]`).click();
    await pageSeller.locator('[data-testid="confirm-delete-chat-btn"]').click();
    await pageSeller.locator(`[data-testid="conv-card-${socialConvId}"]`).waitFor({ state: 'detached', timeout: 8000 });
    await pageSeller.waitForTimeout(500);

    await pageSeller.reload({ waitUntil: 'domcontentloaded' });
    await pageSeller.locator('[data-testid="nav-tab-social-messages"]').click();
    await pageSeller.locator('[data-testid="messages-hub-social"]').waitFor({ timeout: 8000 });
    assert((await pageSeller.locator(`[data-testid="conv-card-${socialConvId}"]`).count()) === 0, 'Deleted social conversation resurrected after reload!');

    const sellerId = await pageSeller.evaluate(() => {
      try { return JSON.parse(localStorage.getItem('socialcart_user') || 'null')?.id || ''; } catch { return ''; }
    });
    const buyerId = await pageBuyer.evaluate(() => {
      try { return JSON.parse(localStorage.getItem('socialcart_user') || 'null')?.id || ''; } catch { return ''; }
    });
    assert(sellerId && buyerId, `Missing sellerId (${sellerId}) or buyerId (${buyerId}) for conversation deletion check`);

    const srvConvsSellerRes = await pageSeller.request.get(`${BASE_URL}/api/conversations?userId=${encodeURIComponent(sellerId)}`);
    assert(srvConvsSellerRes.ok(), `Expected authenticated Seller GET /api/conversations to succeed, got ${srvConvsSellerRes.status()}`);
    const srvConvsSeller = await srvConvsSellerRes.json();
    assert(Array.isArray(srvConvsSeller) && srvConvsSeller.some(c => c.id === marketConvId) && !srvConvsSeller.some(c => c.id === socialConvId), 'Seller server conversations missing marketConvId or still contain deleted socialConvId!');

    // Buyer retains their copy until Buyer also deletes it (per-user hiding)
    const srvConvsBuyerBeforeRes = await pageBuyer.request.get(`${BASE_URL}/api/conversations?userId=${encodeURIComponent(buyerId)}`);
    assert(srvConvsBuyerBeforeRes.ok(), `Expected authenticated Buyer GET /api/conversations to succeed, got ${srvConvsBuyerBeforeRes.status()}`);
    const srvConvsBuyerBefore = await srvConvsBuyerBeforeRes.json();
    assert(Array.isArray(srvConvsBuyerBefore) && srvConvsBuyerBefore.some(c => c.id === marketConvId) && srvConvsBuyerBefore.some(c => c.id === socialConvId), 'Buyer server conversations unexpectedly lost socialConvId when only Seller deleted it!');

    // Buyer now deletes their copy -> conversation should be permanently purged for both sides while marketConvId remains
    await pageBuyer.locator('[data-testid="nav-section-social"]').first().click();
    await pageBuyer.locator('[data-testid="nav-tab-social-messages"]').click();
    await pageBuyer.locator(`[data-testid="conv-card-${socialConvId}"]`).waitFor({ timeout: 8000 });
    await pageBuyer.locator(`[data-testid="conv-delete-${socialConvId}"]`).click();
    await pageBuyer.locator('[data-testid="confirm-delete-chat-btn"]').click();
    await pageBuyer.locator(`[data-testid="conv-card-${socialConvId}"]`).waitFor({ state: 'detached', timeout: 8000 });
    await pageBuyer.waitForTimeout(500);

    const srvConvsBuyerAfterRes = await pageBuyer.request.get(`${BASE_URL}/api/conversations?userId=${encodeURIComponent(buyerId)}`);
    assert(srvConvsBuyerAfterRes.ok(), `Expected authenticated Buyer GET /api/conversations after delete to succeed, got ${srvConvsBuyerAfterRes.status()}`);
    const srvConvsBuyerAfter = await srvConvsBuyerAfterRes.json();
    assert(Array.isArray(srvConvsBuyerAfter) && srvConvsBuyerAfter.some(c => c.id === marketConvId) && !srvConvsBuyerAfter.some(c => c.id === socialConvId), 'Buyer server conversations missing marketConvId or still contain deleted socialConvId!');

    const unauthConvsRes = await fetch(`${BASE_URL}/api/conversations`);
    assert(unauthConvsRes.status === 401, `Expected unauthenticated GET /api/conversations to return 401, got ${unauthConvsRes.status}`);
    if (fs.existsSync(CONVERSATIONS_FILE)) {
      const srvConvsAllAfter = JSON.parse(fs.readFileSync(CONVERSATIONS_FILE, 'utf8'));
      assert(Array.isArray(srvConvsAllAfter) && srvConvsAllAfter.some(c => c.id === marketConvId) && !srvConvsAllAfter.some(c => c.id === socialConvId), 'socialConvId was not permanently removed from server after both parties deleted it!');
    }

    console.log(ANSI.boldGreen('✅ Suite C passed: Social & Market messages verified across 6 reloads / 15s + clean BrowserContext + per-user & both-party deletion!'));
  } finally {
    await ctxSeller.close();
    await ctxBuyer.close();
  }
}

async function runMarketplaceAndCartE2ESuite(browser, trackers, errors, runId) {
  console.log('=== Suite D: Marketplace Products, Self-Purchase Guard & Cart Sync (6 Reloads / 15s, Clean Context) ===');
  const sellerUser = {
    displayName: `بائع_المتجر_${runId}`,
    username: `e2e_mkt_seller_${runId}`,
    email: `e2e_mkt_seller_${runId}@example.com`,
    password: 'StrongPassword#123'
  };
  const buyerUser = {
    displayName: `مشتري_السلة_${runId}`,
    username: `e2e_mkt_buyer_${runId}`,
    email: `e2e_mkt_buyer_${runId}@example.com`,
    password: 'StrongPassword#123'
  };

  const ctxSeller = await newHumanContext(browser);
  const ctxBuyer = await newHumanContext(browser);
  const pageSeller = await ctxSeller.newPage();
  const pageBuyer = await ctxBuyer.newPage();

  attachErrorListeners(pageSeller, 'MarketCart-Seller', errors);
  attachErrorListeners(pageBuyer, 'MarketCart-Buyer', errors);

  const prod1Title = `قالب_تجاري_${runId}`;
  const prod2Title = `حزمة_برمجية_${runId}`;

  try {
    // 1. Seller registers and creates 2 distinct products (past the 1500ms submit guard) + verifies exact count 1 each & self-purchase prevention
    await pageSeller.goto(BASE_URL, { waitUntil: 'domcontentloaded' });
    await registerUser(pageSeller, sellerUser, trackers);

    const prod1Id = await createProduct(pageSeller, {
      title: prod1Title,
      description: 'قالب واجهات احترافي جاهز للتشغيل مع ملفات التصميم.',
      price: 25,
      category: 'تصاميم وجرافيك',
      fileUrl: `https://files.socialcart.org/assets/template_${runId}.zip`
    }, trackers);
    trackers.activeProducts.set(prod1Id, {
      id: prod1Id,
      title: prod1Title,
      price: 25,
      expectedSales: 0,
      expectedReviewsCount: 0
    });

    // Wait past 1500ms submit guard before creating second product
    await pageSeller.waitForTimeout(1600);

    const prod2Id = await createProduct(pageSeller, {
      title: prod2Title,
      description: 'حزمة أدوات برمجية متكاملة للمطورين.',
      price: 40,
      category: 'برمجة وتطوير',
      fileUrl: `https://files.socialcart.org/assets/devpack_${runId}.zip`
    }, trackers);
    trackers.activeProducts.set(prod2Id, {
      id: prod2Id,
      title: prod2Title,
      price: 40,
      expectedSales: 0,
      expectedReviewsCount: 0
    });
    await pageSeller.waitForTimeout(600);

    // Verify no duplicate products on server
    const initialSrvProds = await (await fetch(`${BASE_URL}/api/products`)).json();
    assert(initialSrvProds.filter(p => p.title === prod1Title).length === 1, 'Expected exact count 1 for prod1');
    assert(initialSrvProds.filter(p => p.title === prod2Title).length === 1, 'Expected exact count 1 for prod2');

    // Self-purchase prevention: Seller must see own-product badge and NO Add to Cart / Direct Buy buttons
    await pageSeller.locator(`[data-testid="own-product-badge-${prod1Id}"]`).waitFor({ timeout: 5000 });
    await pageSeller.locator(`[data-testid="own-product-badge-${prod2Id}"]`).waitFor({ timeout: 5000 });
    assert((await pageSeller.locator(`[data-testid="add-to-cart-${prod1Id}"]`).count()) === 0, 'Seller saw Add to Cart on own product!');
    assert((await pageSeller.locator(`[data-testid="direct-buy-${prod1Id}"]`).count()) === 0, 'Seller saw Direct Buy on own product!');

    // 2. Guest Buyer verifies Auth Guard on Add-to-Cart, seeds guest cart, then registers -> verifies Guest-to-User Cart Merge
    await pageBuyer.goto(BASE_URL, { waitUntil: 'domcontentloaded' });
    await pageBuyer.locator('[data-testid="nav-section-market"]').first().click();
    await pageBuyer.locator(`[data-testid="product-card-${prod1Id}"]`).waitFor({ timeout: 10000 });
    await pageBuyer.locator(`[data-testid="add-to-cart-${prod1Id}"]`).click();
    await pageBuyer.getByRole('button', { name: 'إنشاء حساب' }).first().waitFor({ timeout: 5000 });

    const prod1Obj = initialSrvProds.find(p => p.id === prod1Id);
    assert(prod1Obj, 'Missing prod1Obj from server products');
    await pageBuyer.evaluate((p) => {
      localStorage.setItem('socialcart_cart_guest', JSON.stringify([{ product: p, quantity: 1 }]));
    }, prod1Obj);

    // Register Buyer -> merged guest cart must remain and sync to server
    await registerUser(pageBuyer, buyerUser, trackers);
    const buyerUserId = await pageBuyer.evaluate(() => {
      try {
        return JSON.parse(localStorage.getItem('socialcart_user') || '{}').id || '';
      } catch {
        return '';
      }
    });
    assert(buyerUserId, 'Missing buyerUserId after registration');
    trackers.createdCartUserIds.add(buyerUserId);

    await pageBuyer.locator('[data-testid="nav-section-market"]').first().click();
    await pageBuyer.locator(`[data-testid="product-card-${prod2Id}"]`).waitFor({ timeout: 10000 });
    await pageBuyer.locator('[data-testid="nav-cart-badge"]').waitFor({ timeout: 5000 });
    assert((await pageBuyer.locator('[data-testid="nav-cart-badge"]').innerText()).trim() === '1', 'Guest cart item did not merge on login');

    // Add prod2 to cart as authenticated buyer
    await pageBuyer.locator(`[data-testid="add-to-cart-${prod2Id}"]`).click();
    await pageBuyer.locator('[data-testid="nav-tab-cart"]').click();

    await pageBuyer.locator(`[data-testid="cart-item-${prod1Id}"]`).waitFor({ timeout: 5000 });
    await pageBuyer.locator(`[data-testid="cart-item-${prod2Id}"]`).waitFor({ timeout: 5000 });
    assert(/\$\s*65(?![\d.])/.test(await pageBuyer.locator('[data-testid="cart-total"]').innerText()), 'Expected initial cart total $65');

    // 3. Cart +/-/Remove math operations
    // Increment prod1 twice -> qty = 3, subtotal = $75
    await pageBuyer.locator(`[data-testid="cart-inc-${prod1Id}"]`).click();
    await pageBuyer.locator(`[data-testid="cart-inc-${prod1Id}"]`).click();
    assert((await pageBuyer.locator(`[data-testid="cart-qty-${prod1Id}"]`).innerText()).trim() === '3', 'Expected prod1 qty 3');
    assert(/\$\s*75(?![\d.])/.test(await pageBuyer.locator(`[data-testid="cart-item-subtotal-${prod1Id}"]`).innerText()), 'Expected prod1 subtotal $75');

    // Increment prod2 once (qty=2, $80), then decrement once (qty=1, $40)
    await pageBuyer.locator(`[data-testid="cart-inc-${prod2Id}"]`).click();
    assert((await pageBuyer.locator(`[data-testid="cart-qty-${prod2Id}"]`).innerText()).trim() === '2', 'Expected prod2 qty 2');
    assert(/\$\s*80(?![\d.])/.test(await pageBuyer.locator(`[data-testid="cart-item-subtotal-${prod2Id}"]`).innerText()), 'Expected prod2 subtotal $80');

    await pageBuyer.locator(`[data-testid="cart-dec-${prod2Id}"]`).click();
    assert((await pageBuyer.locator(`[data-testid="cart-qty-${prod2Id}"]`).innerText()).trim() === '1', 'Expected prod2 qty 1 after decrement');
    assert(/\$\s*115(?![\d.])/.test(await pageBuyer.locator('[data-testid="cart-total"]').innerText()), 'Expected combined cart total $115');
    assert(parseInt((await pageBuyer.locator('[data-testid="cart-summary-count"]').innerText()).replace(/\D/g, ''), 10) === 4, 'Expected summary count 4');

    // Remove prod2 -> total becomes $75 (prod1 x 3)
    await pageBuyer.locator(`[data-testid="cart-remove-${prod2Id}"]`).click();
    await pageBuyer.locator(`[data-testid="cart-item-${prod2Id}"]`).waitFor({ state: 'detached', timeout: 5000 });
    assert(/\$\s*75(?![\d.])/.test(await pageBuyer.locator('[data-testid="cart-total"]').innerText()), 'Expected cart total $75 after removing prod2');
    assert(parseInt((await pageBuyer.locator('[data-testid="cart-summary-count"]').innerText()).replace(/\D/g, ''), 10) === 3, 'Expected summary count 3 after removing prod2');
    await pageBuyer.waitForTimeout(600);

    // 4. Verify across 6 reloads over 15s (Products + Cart persist on server without flicker or resurrection of removed item)
    await verifyAcrossSixReloads(pageBuyer, async (reloadIdx) => {
      await pageBuyer.locator('[data-testid="nav-section-market"]').first().click();
      await pageBuyer.locator(`[data-testid="product-card-${prod1Id}"]`).waitFor({ timeout: 10000 });
      await pageBuyer.locator(`[data-testid="product-card-${prod2Id}"]`).waitFor({ timeout: 10000 });
      assert(/\$\s*25(?![\d.])/.test(await pageBuyer.locator(`[data-testid="product-price-${prod1Id}"]`).innerText()), `[Reload #${reloadIdx}] prod1 price mismatch`);
      assert(/\$\s*40(?![\d.])/.test(await pageBuyer.locator(`[data-testid="product-price-${prod2Id}"]`).innerText()), `[Reload #${reloadIdx}] prod2 price mismatch`);

      await pageBuyer.locator('[data-testid="nav-tab-cart"]').click();
      await pageBuyer.locator(`[data-testid="cart-item-${prod1Id}"]`).waitFor({ timeout: 8000 });
      assert((await pageBuyer.locator(`[data-testid="cart-item-${prod2Id}"]`).count()) === 0, `[Reload #${reloadIdx}] Removed cart item prod2 resurrected!`);
      assert((await pageBuyer.locator(`[data-testid="cart-qty-${prod1Id}"]`).innerText()).trim() === '3', `[Reload #${reloadIdx}] Cart qty mismatch`);
      assert(/\$\s*75(?![\d.])/.test(await pageBuyer.locator(`[data-testid="cart-item-subtotal-${prod1Id}"]`).innerText()), `[Reload #${reloadIdx}] Cart subtotal mismatch`);
      assert(/\$\s*75(?![\d.])/.test(await pageBuyer.locator('[data-testid="cart-total"]').innerText()), `[Reload #${reloadIdx}] Cart total mismatch`);

      await pageBuyer.locator('[data-testid="nav-section-social"]').first().click();
    }, 'SuiteD-Buyer6Reloads');

    // Verify server JSON directly (/api/cart + /api/products)
    const srvCartRes = await pageBuyer.request.get(`${BASE_URL}/api/cart?userId=${encodeURIComponent(buyerUserId)}`);
    assert(srvCartRes.ok(), `Expected authenticated GET /api/cart to succeed, got ${srvCartRes.status()}`);
    const srvCart = await srvCartRes.json();
    assert(Array.isArray(srvCart) && srvCart.length === 1, `Expected 1 server cart item, got ${JSON.stringify(srvCart)}`);
    assert(srvCart[0].product?.id === prod1Id && srvCart[0].quantity === 3, `Server cart mismatch: ${JSON.stringify(srvCart)}`);

    // Verify in Clean BrowserContext (zero localStorage)
    await verifyInCleanContext(browser, buyerUser, async (cleanBuyer) => {
      await cleanBuyer.locator('[data-testid="nav-section-market"]').first().click();
      await cleanBuyer.locator(`[data-testid="product-card-${prod1Id}"]`).waitFor({ timeout: 10000 });
      await cleanBuyer.locator('[data-testid="nav-tab-cart"]').click();
      await cleanBuyer.locator(`[data-testid="cart-item-${prod1Id}"]`).waitFor({ timeout: 8000 });
      assert((await cleanBuyer.locator(`[data-testid="cart-item-${prod2Id}"]`).count()) === 0, 'CleanContext showed removed prod2 in cart!');
      assert((await cleanBuyer.locator(`[data-testid="cart-qty-${prod1Id}"]`).innerText()).trim() === '3', 'CleanContext cart qty mismatch');
      assert(/\$\s*75(?![\d.])/.test(await cleanBuyer.locator('[data-testid="cart-total"]').innerText()), 'CleanContext cart total mismatch');
    }, errors, 'SuiteD-CleanBuyer');

    // 5. Seller deletes prod2 -> Buyer's Marketplace auto-removes it & stays deleted after reload and on /api/products
    await pageBuyer.locator('[data-testid="nav-section-market"]').first().click();
    await pageBuyer.locator(`[data-testid="product-card-${prod2Id}"]`).waitFor({ timeout: 10000 });

    await pageSeller.locator('[data-testid="nav-section-social"]').first().click();
    await pageSeller.locator('[data-testid="nav-tab-profile"]').click();
    await pageSeller.getByRole('button', { name: /منتجاتي المعروضة/ }).first().click();
    await pageSeller.locator(`div.rounded-2xl:has-text("${prod2Title}") button[title="حذف هذا المنتج من المتجر"]`).first().click();
    await pageSeller.getByRole('button', { name: 'نعم، احذف نهائياً' }).click();

    await pageBuyer.locator(`[data-testid="product-card-${prod2Id}"]`).waitFor({ state: 'detached', timeout: 11000 });
    await pageBuyer.reload({ waitUntil: 'domcontentloaded' });
    await pageBuyer.locator('[data-testid="nav-section-market"]').first().click();
    await pageBuyer.locator(`[data-testid="product-card-${prod1Id}"]`).waitFor({ timeout: 10000 });
    assert((await pageBuyer.locator(`[data-testid="product-card-${prod2Id}"]`).count()) === 0, 'Deleted prod2 resurrected after reload!');

    const afterDeleteProds = await (await fetch(`${BASE_URL}/api/products`)).json();
    assert(!afterDeleteProds.some(p => p.id === prod2Id), 'Deleted prod2 still present in /api/products');
    trackers.createdProductIds.delete(prod2Id);
    trackers.activeProducts.delete(prod2Id);

    console.log(ANSI.boldGreen('✅ Suite D passed: Marketplace, self-purchase guard, cart merge/math, 6 reloads / 15s, clean context & deletion verified!'));
  } finally {
    await ctxSeller.close();
    await ctxBuyer.close();
  }
}

async function runCheckoutPurchasesReviewsSuite(browser, trackers, errors, runId) {
  console.log('=== Suite E: Checkout (Stubbed Gateway Decline 0002 & Simulated Client-Side 3DS Step), Purchases, Reviews (Clean Context before Delete) & Refund Sync (6 Reloads / 15s) ===');
  const sellerUser = {
    displayName: `بائع_الشراء_${runId}`,
    username: `e2e_chk_seller_${runId}`,
    email: `e2e_chk_seller_${runId}@example.com`,
    password: 'StrongPassword#123'
  };
  const buyerUser = {
    displayName: `مشتري_التقييم_${runId}`,
    username: `e2e_chk_buyer_${runId}`,
    email: `e2e_chk_buyer_${runId}@example.com`,
    password: 'StrongPassword#123'
  };

  const ctxSeller = await newHumanContext(browser);
  const ctxBuyer = await newHumanContext(browser);
  const pageSeller = await ctxSeller.newPage();
  const pageBuyer = await ctxBuyer.newPage();

  attachErrorListeners(pageSeller, 'Checkout-Seller', errors);
  attachErrorListeners(pageBuyer, 'Checkout-Buyer', errors);

  const prodTitle = `باقة_دفع_ومراجعة_${runId}`;
  const reviewComment = `مراجعة_شراء_ممتازة_${runId}`;

  try {
    // 1. Seller creates digital product ($30)
    await pageSeller.goto(BASE_URL, { waitUntil: 'domcontentloaded' });
    await registerUser(pageSeller, sellerUser, trackers);
    const prodId = await createProduct(pageSeller, {
      title: prodTitle,
      description: 'باقة رقمية متكاملة لاختبار الدفع، الفواتير، التنزيل، والتقييمات.',
      price: 30,
      category: 'قوالب وأدوات',
      fileUrl: `https://files.socialcart.org/assets/checkout_bundle_${runId}.zip`
    }, trackers);
    trackers.activeProducts.set(prodId, {
      id: prodId,
      title: prodTitle,
      price: 30,
      expectedSales: 3,
      expectedReviewsCount: 0
    });
    await pageSeller.waitForTimeout(500);

    // 2. Buyer registers + intercepts /api/payment/verify-and-charge for deterministic decline & success testing
    await pageBuyer.route('**/api/payment/verify-and-charge', async (route) => {
      let body = {};
      try {
        body = route.request().postDataJSON() || {};
      } catch {}
      const digits = String(body.cardNumber || '').replace(/\D/g, '');
      if (digits.endsWith('0002')) {
        await route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify({ success: false, message: 'رفض البنك المعاملة (بطاقة اختبار مرفوضة 0002)' })
        });
        return;
      }
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({ success: true, chargeId: `ch_e2e_${runId}` })
      });
    });

    await pageBuyer.goto(BASE_URL, { waitUntil: 'domcontentloaded' });
    await registerUser(pageBuyer, buyerUser, trackers);
    const buyerUserId = await pageBuyer.evaluate(() => {
      try {
        return JSON.parse(localStorage.getItem('socialcart_user') || '{}').id || '';
      } catch {
        return '';
      }
    });
    assert(buyerUserId, 'Missing buyerUserId in Suite E');
    trackers.createdCartUserIds.add(buyerUserId);

    // 3. Buyer adds product to cart, increments quantity to 3 ($90), starts checkout
    await pageBuyer.locator('[data-testid="nav-section-market"]').first().click();
    await pageBuyer.locator(`[data-testid="product-card-${prodId}"]`).waitFor({ timeout: 10000 });
    await pageBuyer.locator(`[data-testid="add-to-cart-${prodId}"]`).click();
    await pageBuyer.locator('[data-testid="nav-tab-cart"]').click();

    await pageBuyer.locator(`[data-testid="cart-inc-${prodId}"]`).click();
    await pageBuyer.locator(`[data-testid="cart-inc-${prodId}"]`).click();
    assert((await pageBuyer.locator(`[data-testid="cart-qty-${prodId}"]`).innerText()).trim() === '3', 'Expected cart qty 3');
    assert(/\$\s*90(?![\d.])/.test(await pageBuyer.locator('[data-testid="cart-total"]').innerText()), 'Expected cart total $90');
    await pageBuyer.waitForTimeout(400);

    await pageBuyer.locator('[data-testid="cart-checkout-btn"]').click();
    await pageBuyer.locator('[data-testid="checkout-modal"]').waitFor({ timeout: 5000 });
    assert(/\$\s*90(?![\d.])/.test(await pageBuyer.locator('[data-testid="checkout-step1-total"]').innerText()), 'Checkout Step 1 total mismatch');
    await pageBuyer.locator('[data-testid="checkout-step1-next"]').click();

    // 4. Test bank decline (0002) -> returns to Step 2 with error and zero orders created
    await pageBuyer.locator('[data-testid="checkout-card-number"]').fill('4532891034580002');
    await pageBuyer.locator('[data-testid="checkout-card-expiry"]').fill('12/28');
    await pageBuyer.locator('[data-testid="checkout-card-cvv"]').fill('123');
    await pageBuyer.locator('[data-testid="checkout-step2-next"]').click();

    await pageBuyer.locator('[data-testid="checkout-otp-input"]').fill('1234');
    await pageBuyer.locator('[data-testid="checkout-confirm-btn"]').click();
    await pageBuyer.locator('[data-testid="checkout-card-error"]').waitFor({ timeout: 8000 });
    const declineErrText = await pageBuyer.locator('[data-testid="checkout-card-error"]').innerText();
    assert(declineErrText.includes('0002'), `Expected 0002 decline error message, got: ${declineErrText}`);

    const ordersAfterDeclineRes = await pageBuyer.request.get(`${BASE_URL}/api/orders?userId=${encodeURIComponent(buyerUserId)}`);
    assert(ordersAfterDeclineRes.ok(), `Expected authenticated GET /api/orders after decline to succeed, got ${ordersAfterDeclineRes.status()}`);
    const ordersAfterDecline = await ordersAfterDeclineRes.json();
    assert(Array.isArray(ordersAfterDecline) && ordersAfterDecline.length === 0, 'Declined card unexpectedly created an order!');

    // 5. Complete checkout with valid Visa + simulated client-side 3DS code '1234' -> Step 4 Success -> Cart clears & salesCount = 3
    await pageBuyer.locator('[data-testid="checkout-card-number"]').fill('4532891034567892');
    await pageBuyer.locator('[data-testid="checkout-card-expiry"]').fill('12/28');
    await pageBuyer.locator('[data-testid="checkout-card-cvv"]').fill('123');
    await pageBuyer.locator('[data-testid="checkout-step2-next"]').click();

    await pageBuyer.locator('[data-testid="checkout-otp-input"]').fill('1234');
    await pageBuyer.locator('[data-testid="checkout-confirm-btn"]').click();
    await pageBuyer.locator('[data-testid="checkout-success"]').waitFor({ timeout: 8000 });
    await pageBuyer.locator('[data-testid="checkout-done-btn"]').click();

    // Cart must be auto-cleared (checkout redirects to purchases, so open cart tab to assert empty)
    await pageBuyer.locator('[data-testid="nav-tab-cart"]').click();
    await pageBuyer.locator('[data-testid="cart-empty"]').waitFor({ timeout: 8000 });

    // Product salesCount must increment by 3
    await pageBuyer.locator('[data-testid="nav-tab-marketplace"]').click();
    const salesTxt = await pageBuyer.locator(`[data-testid="product-sales-${prodId}"]`).innerText();
    assert(parseInt(salesTxt.replace(/\D/g, ''), 10) === 3, `Expected salesCount 3 on marketplace card, got: ${salesTxt}`);

    // 6. PurchasesView math (3 x $30 = $90), download alert, direct chat, and Seller Review
    await pageBuyer.locator('[data-testid="nav-tab-purchases"]').click();
    const orderCard = pageBuyer.locator(`[data-testid^="order-card-"]:has-text("${prodTitle}")`).first();
    await orderCard.waitFor({ timeout: 8000 });
    const orderId = await orderCard.getAttribute('data-order-id');
    assert(orderId, 'Missing orderId on PurchasesView card');
    trackers.createdOrderIds.add(orderId);

    assert((await pageBuyer.locator(`[data-testid="order-qty-${orderId}"]`).innerText()).trim() === '3', 'Order qty mismatch');
    assert(/\$\s*30(?![\d.])/.test(await pageBuyer.locator(`[data-testid="order-unit-price-${orderId}"]`).innerText()), 'Order unit price mismatch');
    assert(/\$\s*90(?![\d.])/.test(await pageBuyer.locator(`[data-testid="order-total-${orderId}"]`).innerText()), 'Order total paid mismatch');
    assert((await pageBuyer.locator(`[data-testid="order-status-${orderId}"]`).innerText()).includes('مكتمل'), 'Order initial status mismatch');

    // Download alert check (accept immediately inside listener so synchronous alert() cannot deadlock click())
    let downloadDialogMsg = null;
    let dlTimer = null;
    let onDlDialog = null;
    const dlDialogSeen = new Promise((resolve, reject) => {
      dlTimer = setTimeout(() => {
        if (onDlDialog) pageBuyer.off('dialog', onDlDialog);
        reject(new Error('Download alert dialog did not appear within 5000ms'));
      }, 5000);
      onDlDialog = async (dialog) => {
        clearTimeout(dlTimer);
        try {
          downloadDialogMsg = dialog.message();
          await dialog.accept();
          resolve(downloadDialogMsg);
        } catch (err) {
          reject(err);
        }
      };
      pageBuyer.once('dialog', onDlDialog);
    });
    try {
      await Promise.all([
        dlDialogSeen,
        pageBuyer.locator(`[data-testid="order-download-${orderId}"]`).click()
      ]);
    } finally {
      clearTimeout(dlTimer);
      if (onDlDialog) pageBuyer.off('dialog', onDlDialog);
    }
    assert(typeof downloadDialogMsg === 'string' && downloadDialogMsg.includes(orderId), `Download alert did not include order ID (${downloadDialogMsg})`);

    // Direct chat shortcut from PurchasesView
    await pageBuyer.locator(`[data-testid="order-chat-${orderId}"]`).click();
    await pageBuyer.locator('[data-testid="messages-hub-market"]').waitFor({ timeout: 8000 });
    assert((await pageBuyer.locator('[data-testid="chat-active-product-banner"]').innerText()).includes(prodTitle), 'Purchases direct chat missing product banner');
    const purchaseConvCard = pageBuyer.locator(`[data-testid^="conv-card-"]:has-text("${prodTitle}")`).first();
    await purchaseConvCard.waitFor({ timeout: 5000 });
    const cid = await purchaseConvCard.getAttribute('data-conv-id');
    assert(cid, 'Missing data-conv-id on purchase conversation card');
    trackers.createdConvIds.add(cid);

    // Back to Purchases -> Rate seller 4 stars
    await pageBuyer.locator('[data-testid="nav-tab-purchases"]').click();
    await pageBuyer.locator(`[data-testid="order-rate-${orderId}"]`).click();
    await pageBuyer.locator('[data-testid="review-modal"]').waitFor({ timeout: 5000 });
    await pageBuyer.locator('[data-testid="review-star-4"]').click();
    await pageBuyer.locator('[data-testid="review-comment-input"]').fill(reviewComment);
    await pageBuyer.locator('[data-testid="review-submit-btn"]').click();
    await pageBuyer.locator('[data-testid="review-submitted-success"]').waitFor({ timeout: 5000 });
    await pageBuyer.locator('[data-testid="review-modal"]').waitFor({ state: 'detached', timeout: 5000 });

    const rateBtnDisabled = await pageBuyer.locator(`[data-testid="order-rate-${orderId}"]`).isDisabled();
    assert(rateBtnDisabled, 'Rate seller button should be disabled after submitting review');

    // Open ProductReviewsModal and check avgRating = 4
    await pageBuyer.locator('[data-testid="nav-tab-marketplace"]').click();
    await pageBuyer.locator(`[data-testid="product-reviews-btn-${prodId}"]`).click();
    await pageBuyer.locator('[data-testid="product-reviews-modal"]').waitFor({ timeout: 5000 });
    assert((await pageBuyer.locator('[data-testid="reviews-avg-rating"]').innerText()).trim() === '4', 'Expected avgRating 4');
    assert((await pageBuyer.locator('[data-testid="product-reviews-modal"]').innerText()).includes(reviewComment), 'Review comment missing in ProductReviewsModal');
    await pageBuyer.locator('[data-testid="reviews-modal-close"]').click();
    await pageBuyer.waitForTimeout(600);

    // 7. Verify across 6 reloads over 15s + Clean BrowserContext
    await verifyAcrossSixReloads(pageBuyer, async (reloadIdx) => {
      await pageBuyer.locator('[data-testid="nav-section-market"]').first().click();
      await pageBuyer.locator(`[data-testid="product-card-${prodId}"]`).waitFor({ timeout: 10000 });
      assert(parseInt((await pageBuyer.locator(`[data-testid="product-sales-${prodId}"]`).innerText()).replace(/\D/g, ''), 10) === 3, `[Reload #${reloadIdx}] salesCount flickered`);
      await pageBuyer.locator(`[data-testid="product-reviews-btn-${prodId}"]`).click();
      await pageBuyer.locator('[data-testid="product-reviews-modal"]').waitFor({ timeout: 5000 });
      assert((await pageBuyer.locator('[data-testid="reviews-avg-rating"]').innerText()).trim() === '4', `[Reload #${reloadIdx}] avgRating mismatch`);
      assert((await pageBuyer.locator('[data-testid="product-reviews-modal"]').innerText()).includes(reviewComment), `[Reload #${reloadIdx}] review missing`);
      await pageBuyer.locator('[data-testid="reviews-modal-close"]').click();

      await pageBuyer.locator('[data-testid="nav-tab-cart"]').click();
      await pageBuyer.locator('[data-testid="cart-empty"]').waitFor({ timeout: 5000 });

      await pageBuyer.locator('[data-testid="nav-tab-purchases"]').click();
      await pageBuyer.locator(`[data-testid="order-card-${orderId}"]`).waitFor({ timeout: 8000 });
      assert((await pageBuyer.locator(`[data-testid="order-qty-${orderId}"]`).innerText()).trim() === '3', `[Reload #${reloadIdx}] Order qty mismatch`);
      assert(/\$\s*90(?![\d.])/.test(await pageBuyer.locator(`[data-testid="order-total-${orderId}"]`).innerText()), `[Reload #${reloadIdx}] Order total mismatch`);
      assert(await pageBuyer.locator(`[data-testid="order-rate-${orderId}"]`).isDisabled(), `[Reload #${reloadIdx}] hasRatedSeller reverted!`);

      await pageBuyer.locator('[data-testid="nav-section-social"]').first().click();
    }, 'SuiteE-Buyer6Reloads');

    await verifyInCleanContext(browser, buyerUser, async (cleanBuyer) => {
      await cleanBuyer.locator('[data-testid="nav-section-market"]').first().click();
      await cleanBuyer.locator(`[data-testid="product-card-${prodId}"]`).waitFor({ timeout: 10000 });
      assert(parseInt((await cleanBuyer.locator(`[data-testid="product-sales-${prodId}"]`).innerText()).replace(/\D/g, ''), 10) === 3, 'CleanContext salesCount mismatch');
      await cleanBuyer.locator(`[data-testid="product-reviews-btn-${prodId}"]`).click();
      await cleanBuyer.locator('[data-testid="product-reviews-modal"]').waitFor({ timeout: 5000 });
      assert((await cleanBuyer.locator('[data-testid="reviews-avg-rating"]').innerText()).trim() === '4', 'CleanContext avgRating mismatch');
      assert((await cleanBuyer.locator('[data-testid="product-reviews-modal"]').innerText()).includes(reviewComment), 'CleanContext review missing');
      await cleanBuyer.locator('[data-testid="reviews-modal-close"]').click();

      await cleanBuyer.locator('[data-testid="nav-tab-cart"]').click();
      await cleanBuyer.locator('[data-testid="cart-empty"]').waitFor({ timeout: 5000 });

      await cleanBuyer.locator('[data-testid="nav-tab-purchases"]').click();
      await cleanBuyer.locator(`[data-testid="order-card-${orderId}"]`).waitFor({ timeout: 8000 });
      assert(/\$\s*90(?![\d.])/.test(await cleanBuyer.locator(`[data-testid="order-total-${orderId}"]`).innerText()), 'CleanContext order total mismatch');
      assert(await cleanBuyer.locator(`[data-testid="order-rate-${orderId}"]`).isDisabled(), 'CleanContext hasRatedSeller not persisted');
    }, errors, 'SuiteE-CleanBuyer');

    // 8. Delete review & test Escrow Refund persistence across 6 reloads / 15s & server
    await pageBuyer.locator('[data-testid="nav-section-market"]').first().click();
    await pageBuyer.locator(`[data-testid="product-reviews-btn-${prodId}"]`).click();
    await pageBuyer.locator('[data-testid^="delete-review-"]').first().click();
    await pageBuyer.locator('[data-testid="reviews-empty"]').waitFor({ timeout: 5000 });
    await pageBuyer.locator('[data-testid="reviews-modal-close"]').click();
    await pageBuyer.waitForTimeout(600);

    const srvProdsAfterDelRev = await (await fetch(`${BASE_URL}/api/products`)).json();
    const srvProd = srvProdsAfterDelRev.find(p => p.id === prodId);
    assert(srvProd && (!srvProd.reviews || srvProd.reviews.length === 0), 'Deleted review still persisted on server!');
    assert(Number(srvProd.seller?.reviewsCount ?? -1) === 0 && Number(srvProd.seller?.rating ?? -1) === 0, `Seller rating/reviewsCount not reset after deleting only review: reviewsCount=${srvProd.seller?.reviewsCount}, rating=${srvProd.seller?.rating}`);

    // Refund request on PurchasesView -> status changes to refunded & persists across 6 reloads / 15s and /api/orders
    await pageBuyer.locator('[data-testid="nav-tab-purchases"]').click();
    await pageBuyer.locator(`[data-testid="order-refund-${orderId}"]`).click();
    await pageBuyer.locator('textarea[placeholder*="اذكر ما حدث بالتفصيل"]').fill(`طلب استرجاع تجريبي ${runId}`);
    await pageBuyer.getByRole('button', { name: /إرسال البلاغ وتفعيل حماية الضمان/ }).click();
    await pageBuyer.locator(`[data-testid="order-status-${orderId}"]:has-text("تم استرجاع الأموال")`).waitFor({ timeout: 8000 });
    await pageBuyer.waitForTimeout(600);

    await verifyAcrossSixReloads(pageBuyer, async (reloadIdx) => {
      await pageBuyer.locator('[data-testid="nav-section-market"]').first().click();
      await pageBuyer.locator(`[data-testid="product-reviews-btn-${prodId}"]`).click();
      await pageBuyer.locator('[data-testid="reviews-empty"]').waitFor({ timeout: 5000 });
      await pageBuyer.locator('[data-testid="reviews-modal-close"]').click();

      await pageBuyer.locator('[data-testid="nav-tab-purchases"]').click();
      await pageBuyer.locator(`[data-testid="order-status-${orderId}"]:has-text("تم استرجاع الأموال")`).waitFor({ timeout: 8000 });
      assert(await pageBuyer.locator(`[data-testid="order-rate-${orderId}"]`).isDisabled(), `[Reload #${reloadIdx}] hasRatedSeller reverted after refund!`);

      await pageBuyer.locator('[data-testid="nav-section-social"]').first().click();
    }, 'SuiteE-DeleteReviewAndRefund6Reloads');

    const finalSrvOrdersRes = await pageBuyer.request.get(`${BASE_URL}/api/orders?userId=${encodeURIComponent(buyerUserId)}`);
    assert(finalSrvOrdersRes.ok(), `Expected authenticated GET /api/orders to succeed, got ${finalSrvOrdersRes.status()}`);
    const finalSrvOrders = await finalSrvOrdersRes.json();
    const finalOrder = finalSrvOrders.find(o => o.id === orderId);
    assert(finalOrder && finalOrder.status === 'refunded' && finalOrder.hasRatedSeller === true, `Server order refund/rated mismatch: ${JSON.stringify(finalOrder)}`);

    console.log(ANSI.boldGreen('✅ Suite E passed: Checkout, 0002 decline, simulated 3DS step, PurchasesView, Review avg (clean context), delete & Refund verified across 6 reloads / 15s!'));
  } finally {
    await ctxSeller.close();
    await ctxBuyer.close();
  }
}

async function runGlobalInspectorSuite(browser, trackers, errors, runId) {
  console.log('=== Suite F: Global Inspector Account Auditing ALL Active Posts, Comments, Likes & Products in DOM (+ Reviews on Server) Across 6 Reloads / 15s ===');
  let postsToVerify = Array.from(trackers.activePosts.values());
  let productsToVerify = Array.from(trackers.activeProducts.values());

  // Fallback when Suite F is invoked standalone via E2E_SUITES=F
  if (postsToVerify.length === 0 && productsToVerify.length === 0) {
    const seedUser = {
      displayName: `مجهز_التفقد_${runId}`,
      username: `e2e_seed_insp_${runId}`,
      email: `e2e_seed_insp_${runId}@example.com`,
      password: 'StrongPassword#123'
    };
    const ctxSeed = await newHumanContext(browser);
    const pageSeed = await ctxSeed.newPage();
    attachErrorListeners(pageSeed, 'Inspector-Seed', errors);
    try {
      await pageSeed.goto(BASE_URL, { waitUntil: 'domcontentloaded' });
      await registerUser(pageSeed, seedUser, trackers);
      const pid = await createPost(pageSeed, {
        title: `منشور_فحص_شامل_${runId}`,
        description: 'منشور للتأكد من أن حساب المدقق يرى جميع المحتويات بدون تذبذب.',
        tags: 'تدقيق'
      }, trackers);
      const prodId = await createProduct(pageSeed, {
        title: `منتج_فحص_شامل_${runId}`,
        description: 'منتج للتأكد من أن حساب المدقق يرى المنتجات بدون تذبذب.',
        price: 19,
        category: 'قوالب وأدوات',
        fileUrl: `https://files.socialcart.org/assets/inspector_${runId}.zip`
      }, trackers);
      postsToVerify = [{ id: pid, title: `منشور_فحص_شامل_${runId}`, authorDisplayName: seedUser.displayName, expectedLikes: 0, expectedComments: 0 }];
      productsToVerify = [{ id: prodId, title: `منتج_فحص_شامل_${runId}`, price: 19, expectedSales: 0, expectedReviewsCount: 0 }];
      await pageSeed.waitForTimeout(500);
    } finally {
      await ctxSeed.close();
    }
  }

  const inspectorUser = {
    displayName: `الحساب_المتفقد_${runId}`,
    username: `e2e_inspector_${runId}`,
    email: `e2e_inspector_${runId}@example.com`,
    password: 'StrongPassword#123'
  };

  // Fresh BrowserContext (zero localStorage) so 100% of data comes from server
  const ctxInsp = await newHumanContext(browser);
  const pageInsp = await ctxInsp.newPage();
  attachErrorListeners(pageInsp, 'Global-Inspector', errors);

  const inspectEverythingInDOM = async (stageLabel) => {
    // 1. Inspect ALL posts, authors, likes counts, comments counts, and rendered comment nodes in Social Feed
    if (postsToVerify.length > 0) {
      await pageInsp.locator('[data-testid="nav-section-social"]').first().click();
      await pageInsp.locator(`[data-post-id="${postsToVerify[0].id}"]`).waitFor({ timeout: 10000 });
      const postFailures = await pageInsp.evaluate((expectedPosts) => {
        const issues = [];
        for (const item of expectedPosts) {
          const article = document.querySelector(`[data-post-id="${item.id}"]`);
          if (!article) {
            issues.push(`Missing post ${item.id} (${item.title})`);
            continue;
          }
          const txt = article.textContent || '';
          if (!txt.includes(item.title)) {
            issues.push(`Post ${item.id} missing title ${item.title}`);
          }
          if (!txt.includes(item.authorDisplayName)) {
            issues.push(`Post ${item.id} missing author ${item.authorDisplayName}`);
          }
          const likesEl = article.querySelector(`[data-testid="likes-count-${item.id}"]`);
          const commentsEl = article.querySelector(`[data-testid="comments-count-${item.id}"]`);
          const likesNum = likesEl ? parseInt((likesEl.textContent || '').replace(/\D/g, ''), 10) : -1;
          const commentsNum = commentsEl ? parseInt((commentsEl.textContent || '').replace(/\D/g, ''), 10) : -1;
          if (likesNum !== item.expectedLikes) {
            issues.push(`Post ${item.id} likes expected ${item.expectedLikes}, got ${likesNum}`);
          }
          if (commentsNum !== item.expectedComments) {
            issues.push(`Post ${item.id} comments count expected ${item.expectedComments}, got ${commentsNum}`);
          }
          const commentNodes = article.querySelectorAll('div.space-y-2 > div.group');
          if (commentNodes.length !== item.expectedComments) {
            issues.push(`Post ${item.id} rendered comments expected ${item.expectedComments}, got ${commentNodes.length}`);
          }
        }
        return issues;
      }, postsToVerify);
      assert(postFailures.length === 0, `[${stageLabel}] Global Inspector post failures:\n${postFailures.slice(0, 10).join('\n')}`);
    }

    // 2. Inspect ALL active Marketplace products, prices, and sales counts in DOM (reviews count verified against /api/products below)
    if (productsToVerify.length > 0) {
      await pageInsp.locator('[data-testid="nav-section-market"]').first().click();
      await pageInsp.locator(`[data-testid="product-card-${productsToVerify[0].id}"]`).waitFor({ timeout: 10000 });
      const prodFailures = await pageInsp.evaluate((expectedProds) => {
        const issues = [];
        for (const item of expectedProds) {
          const card = document.querySelector(`[data-testid="product-card-${item.id}"]`);
          if (!card) {
            issues.push(`Missing product ${item.id} (${item.title})`);
            continue;
          }
          const txt = card.textContent || '';
          if (!txt.includes(item.title)) {
            issues.push(`Product ${item.id} missing title ${item.title}`);
          }
          const priceEl = card.querySelector(`[data-testid="product-price-${item.id}"]`);
          const priceTxt = priceEl ? (priceEl.textContent || '') : '';
          const digits = priceTxt.replace(/[^0-9.]/g, '');
          const parsedPrice = Number(digits);
          if (digits.length === 0 || !Number.isFinite(parsedPrice) || parsedPrice !== Number(item.price)) {
            issues.push(`Product ${item.id} price expected $${item.price}, got ${priceTxt}`);
          }
          const salesEl = card.querySelector(`[data-testid="product-sales-${item.id}"]`);
          const salesNum = salesEl ? parseInt((salesEl.textContent || '').replace(/\D/g, ''), 10) : -1;
          if (salesNum !== item.expectedSales) {
            issues.push(`Product ${item.id} sales expected ${item.expectedSales}, got ${salesNum}`);
          }
        }
        return issues;
      }, productsToVerify);
      assert(prodFailures.length === 0, `[${stageLabel}] Global Inspector product failures:\n${prodFailures.join('\n')}`);
    }

    // Return to Social Feed before next reload baseline
    await pageInsp.locator('[data-testid="nav-section-social"]').first().click();
  };

  try {
    await pageInsp.goto(BASE_URL, { waitUntil: 'domcontentloaded' });
    const hasPriorStorage = await pageInsp.evaluate(() => Boolean(localStorage.getItem('socialcart_user')));
    assert(!hasPriorStorage, '[SuiteF] Expected completely clean BrowserContext');
    await registerUser(pageInsp, inspectorUser, trackers);

    await inspectEverythingInDOM('SuiteF-Initial');

    await verifyAcrossSixReloads(pageInsp, async (reloadIdx) => {
      await inspectEverythingInDOM(`SuiteF-Reload#${reloadIdx}`);
    }, 'SuiteF-GlobalInspector6Reloads');

    // Final server parity verification against /api/posts and /api/products
    const [srvPosts, srvProds] = await Promise.all([
      (await fetch(`${BASE_URL}/api/posts`)).json(),
      (await fetch(`${BASE_URL}/api/products`)).json()
    ]);

    for (const p of postsToVerify) {
      const sp = srvPosts.find(x => x.id === p.id);
      assert(sp, `[SuiteF-Server] Missing post ${p.id}`);
      assert(sp.likesCount === p.expectedLikes, `[SuiteF-Server] Post ${p.id} likes mismatch`);
      assert((sp.comments || []).length === p.expectedComments, `[SuiteF-Server] Post ${p.id} comments mismatch`);
    }
    for (const pr of productsToVerify) {
      const spr = srvProds.find(x => x.id === pr.id);
      assert(spr, `[SuiteF-Server] Missing product ${pr.id}`);
      assert(Number(spr.salesCount || 0) === pr.expectedSales, `[SuiteF-Server] Product ${pr.id} sales mismatch`);
      assert((spr.reviews || []).length === pr.expectedReviewsCount, `[SuiteF-Server] Product ${pr.id} reviews mismatch`);
    }

    console.log(ANSI.boldGreen(`✅ Suite F passed: Inspector account verified ALL ${postsToVerify.length} posts & ALL ${productsToVerify.length} products in clean BrowserContext across 6 reloads / 15s with 0 flicker!`));
  } finally {
    await ctxInsp.close();
  }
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

async function cleanupTestData(trackers) {
  if (TEMP_DATA_DIR) {
    try { fs.rmSync(TEMP_DATA_DIR, { recursive: true, force: true }); } catch {}
    console.log('[Cleanup] Removed isolated temp E2E data directory.');
    return;
  }
  console.log(`[Cleanup] Removing ${trackers.createdPostIds.size} posts, ${trackers.createdProductIds.size} products, ${trackers.createdOrderIds.size} orders, ${trackers.createdConvIds.size} conversations, ${trackers.createdUserIds.size} accounts/carts...`);

  const isE2ETestUsername = (uname) => /^e2e_/.test(String(uname || '').toLowerCase().trim());

  // 1. Delete via server APIs FIRST so in-memory caches (postsMemoryCache) are also flushed!
  try {
    const srvPosts = await (await fetch(`${BASE_URL}/api/posts`)).json();
    const postIdsToDelete = new Set(trackers.createdPostIds);
    for (const p of (Array.isArray(srvPosts) ? srvPosts : [])) {
      const au = (p?.author?.username || '').toLowerCase().trim();
      if (trackers.createdUsernames.has(au) || isE2ETestUsername(au)) {
        postIdsToDelete.add(p.id);
      }
    }
    for (const postId of postIdsToDelete) {
      await fetch(`${BASE_URL}/api/posts/${encodeURIComponent(postId)}`, { method: 'DELETE' }).catch(() => {});
    }
  } catch {
    for (const postId of trackers.createdPostIds) {
      await fetch(`${BASE_URL}/api/posts/${encodeURIComponent(postId)}`, { method: 'DELETE' }).catch(() => {});
    }
  }

  try {
    const srvProds = await (await fetch(`${BASE_URL}/api/products`)).json();
    const prodIdsToDelete = new Set(trackers.createdProductIds);
    for (const p of (Array.isArray(srvProds) ? srvProds : [])) {
      const su = (p?.seller?.username || '').toLowerCase().trim();
      if (trackers.createdUsernames.has(su) || isE2ETestUsername(su)) {
        prodIdsToDelete.add(p.id);
      }
    }
    for (const prodId of prodIdsToDelete) {
      await fetch(`${BASE_URL}/api/products/${encodeURIComponent(prodId)}`, { method: 'DELETE' }).catch(() => {});
    }
  } catch {
    for (const prodId of trackers.createdProductIds) {
      await fetch(`${BASE_URL}/api/products/${encodeURIComponent(prodId)}`, { method: 'DELETE' }).catch(() => {});
    }
  }

  // Conversations are protected by session auth; step 3 removes test records directly from CONVERSATIONS_FILE.

  // 2. Collect user IDs of any deleted test users from users.json BEFORE removing them so carts.json is cleaned too
  const remainingRealUserIds = new Set();
  try {
    if (fs.existsSync(USERS_FILE)) {
      const users = JSON.parse(fs.readFileSync(USERS_FILE, 'utf8'));
      if (Array.isArray(users)) {
        for (const u of users) {
          if (!u) continue;
          const uname = (u.username || '').toLowerCase().trim();
          const email = (u.email || '').toLowerCase().trim();
          const isTestUser = trackers.createdUsernames.has(uname) || trackers.createdEmails.has(email) || isE2ETestUsername(uname) || trackers.createdUserIds.has(u.id);
          if (isTestUser && u.id) {
            trackers.createdCartUserIds.add(String(u.id).toLowerCase().trim());
          } else if (u.id) {
            remainingRealUserIds.add(String(u.id).toLowerCase().trim());
          }
        }
      }
    }
  } catch (err) {
    console.warn('[Cleanup] pre-scan users.json warning:', err.message);
  }

  // 3. Surgical cleanup across all 6 data/*.json files
  const cleanJsonArrayFile = (filePath, keepPredicate, label) => {
    try {
      if (!fs.existsSync(filePath)) return;
      const parsed = JSON.parse(fs.readFileSync(filePath, 'utf8'));
      if (!Array.isArray(parsed)) return;
      const filtered = parsed.filter(keepPredicate);
      if (filtered.length !== parsed.length) {
        fs.writeFileSync(filePath, JSON.stringify(filtered, null, 2));
      }
    } catch (err) {
      console.warn(`[Cleanup] ${label} cleanup warning:`, err.message);
    }
  };

  cleanJsonArrayFile(POSTS_FILE, p => {
    if (!p) return true;
    const au = (p.author?.username || '').toLowerCase().trim();
    return !trackers.createdPostIds.has(p.id) && !trackers.createdUsernames.has(au) && !isE2ETestUsername(au);
  }, 'posts.json');

  cleanJsonArrayFile(PRODUCTS_FILE, p => {
    if (!p) return true;
    const su = (p.seller?.username || '').toLowerCase().trim();
    return !trackers.createdProductIds.has(p.id) && !trackers.createdUsernames.has(su) && !isE2ETestUsername(su);
  }, 'products.json');

  cleanJsonArrayFile(ORDERS_FILE, o => {
    if (!o) return true;
    const bu = (o.buyerUsername || '').toLowerCase().trim();
    const su = (o.sellerUsername || '').toLowerCase().trim();
    const be = (o.buyerEmail || '').toLowerCase().trim();
    return !trackers.createdOrderIds.has(o.id) && !trackers.createdUsernames.has(bu) && !trackers.createdUsernames.has(su) && !trackers.createdEmails.has(be) && !isE2ETestUsername(bu) && !isE2ETestUsername(su);
  }, 'orders.json');

  cleanJsonArrayFile(CONVERSATIONS_FILE, c => {
    if (!c) return true;
    const cu = (c.creatorUsername || '').toLowerCase().trim();
    const pu = (c.participantUsername || '').toLowerCase().trim();
    const parts = Array.isArray(c.participants) ? c.participants.map(x => String(x || '').toLowerCase().trim()) : [];
    const touchesTestUser = trackers.createdUsernames.has(cu) || trackers.createdUsernames.has(pu) || isE2ETestUsername(cu) || isE2ETestUsername(pu) || parts.some(x => trackers.createdUsernames.has(x) || isE2ETestUsername(x));
    return !trackers.createdConvIds.has(c.id) && !touchesTestUser;
  }, 'conversations.json');

  cleanJsonArrayFile(USERS_FILE, u => {
    if (!u) return true;
    const uname = (u.username || '').toLowerCase().trim();
    const email = (u.email || '').toLowerCase().trim();
    return !trackers.createdUsernames.has(uname) && !trackers.createdEmails.has(email) && !trackers.createdUserIds.has(u.id) && !isE2ETestUsername(uname);
  }, 'users.json');

  try {
    if (fs.existsSync(CARTS_FILE)) {
      const cartsObj = JSON.parse(fs.readFileSync(CARTS_FILE, 'utf8'));
      if (cartsObj && typeof cartsObj === 'object' && !Array.isArray(cartsObj)) {
        let changed = false;
        for (const uid of trackers.createdCartUserIds) {
          const cleanUid = String(uid || '').trim().toLowerCase();
          if (cleanUid && cleanUid in cartsObj) {
            delete cartsObj[cleanUid];
            changed = true;
          }
        }
        // Remove orphaned test/empty carts for non-existent users
        for (const key of Object.keys(cartsObj)) {
          const cleanKey = String(key || '').trim().toLowerCase();
          if (!remainingRealUserIds.has(cleanKey)) {
            delete cartsObj[key];
            changed = true;
          }
        }
        if (changed) {
          fs.writeFileSync(CARTS_FILE, JSON.stringify(cartsObj, null, 2));
        }
      }
    }
  } catch (err) {
    console.warn('[Cleanup] carts.json cleanup warning:', err.message);
  }

  try {
    const sessionsFile = path.join(DATA_DIR, 'sessions.json');
    if (fs.existsSync(sessionsFile)) {
      const sessionsObj = JSON.parse(fs.readFileSync(sessionsFile, 'utf8'));
      if (sessionsObj && typeof sessionsObj === 'object' && !Array.isArray(sessionsObj)) {
        let changed = false;
        for (const [tokenHash, session] of Object.entries(sessionsObj)) {
          const uid = String(session?.userId || '').trim().toLowerCase();
          if (!uid || trackers.createdUserIds.has(uid) || !remainingRealUserIds.has(uid)) {
            delete sessionsObj[tokenHash];
            changed = true;
          }
        }
        if (changed) {
          fs.writeFileSync(sessionsFile, JSON.stringify(sessionsObj, null, 2));
        }
      }
    }
  } catch (err) {
    console.warn('[Cleanup] sessions.json cleanup warning:', err.message);
  }

  for (const secFile of ['revoked_tokens.json', 'auth_security_state.json']) {
    try {
      const fullPath = path.join(DATA_DIR, secFile);
      if (fs.existsSync(fullPath)) {
        fs.unlinkSync(fullPath);
      }
    } catch (err) {
      console.warn(`[Cleanup] ${secFile} cleanup warning:`, err.message);
    }
  }

  try {
    if (fs.existsSync(REVOKED_USERS_FILE)) {
      const revoked = JSON.parse(fs.readFileSync(REVOKED_USERS_FILE, 'utf8'));
      if (Array.isArray(revoked)) {
        const cleaned = revoked.filter(id => initialRevokedUserIds.has(String(id)));
        if (cleaned.length !== revoked.length) {
          fs.writeFileSync(REVOKED_USERS_FILE, JSON.stringify(cleaned, null, 2));
        }
      }
    }
  } catch (err) {
    console.warn('[Cleanup] revoked_users.json cleanup warning:', err.message);
  }

  console.log('[Cleanup] Surgical test cleanup across all data/*.json files completed.');
}

async function runSecurityAndUniquenessSuite(browser, trackers, errors, runId) {
  console.log('=== Suite G: Security, Captcha, URL Extensions & Duplicate Email/Username Guard ===');

  // 1. Health & Captcha checks
  const healthRes = await fetch(`${BASE_URL}/api/health`);
  assert(healthRes.ok, '[SuiteG] /api/health failed');
  const healthData = await healthRes.json();
  assert(healthData.status === 'ok', '[SuiteG] Expected status ok from /api/health');

  const badCaptcha = await fetch(`${BASE_URL}/api/security/verify-captcha`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ token: 'invalid_captcha_token' })
  });
  assert(badCaptcha.status === 403, `[SuiteG] Expected 403 for invalid captcha, got ${badCaptcha.status}`);
  const badCaptchaData = await badCaptcha.json().catch(() => ({}));
  assert(badCaptchaData.isBot === true && badCaptchaData.invalidBotToken === true, `[SuiteG] Invalid captcha missing bot rejection flags: ${JSON.stringify(badCaptchaData)}`);

  const unissuedCaptcha = await fetch(`${BASE_URL}/api/security/verify-captcha`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ token: `hcaptcha_${Date.now()}` })
  });
  assert(unissuedCaptcha.status === 403, `[SuiteG] Expected 403 for unissued captcha token, got ${unissuedCaptcha.status}`);
  const unissuedCaptchaData = await unissuedCaptcha.json().catch(() => ({}));
  assert(unissuedCaptchaData.isBot === true && unissuedCaptchaData.invalidBotToken === true, `[SuiteG] Unissued captcha missing bot rejection flags: ${JSON.stringify(unissuedCaptchaData)}`);

  // 1b. Security content scanner (/api/security/scan-content)
  const safeContentRes = await fetch(`${BASE_URL}/api/security/scan-content`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ text: 'مرحباً بكم في سوشيال كارت https://images.unsplash.com/photo-1535713875002-d1d0cf377fde' })
  });
  const safeContentData = await safeContentRes.json();
  assert(safeContentRes.ok && safeContentData.isSafe === true, `[SuiteG] Safe content falsely flagged: ${JSON.stringify(safeContentData)}`);

  const badContentRes = await fetch(`${BASE_URL}/api/security/scan-content`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ text: 'اضغط هنا للتحميل https://example.com/setup.exe' })
  });
  const badContentData = await badContentRes.json();
  assert(badContentRes.ok && badContentData.isSafe === false && Array.isArray(badContentData.threats) && badContentData.threats.length > 0, `[SuiteG] Malicious content link was not flagged: ${JSON.stringify(badContentData)}`);

  // 2. Security URL scanner: safe .com URLs must pass, dangerous files/protocols must be blocked
  const safeUrls = [
    'https://images.unsplash.com/photo-1535713875002-d1d0cf377fde',
    'https://drive.google.com/file/d/abc123/view?usp=sharing'
  ];
  for (const safeUrl of safeUrls) {
    const scanRes = await fetch(`${BASE_URL}/api/security/scan-url`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ url: safeUrl })
    });
    const scanData = await scanRes.json();
    assert(scanRes.ok && scanData.isSafe === true, `[SuiteG] Safe URL falsely blocked (${safeUrl}): HTTP ${scanRes.status} ${JSON.stringify(scanData)}`);
  }

  const dangerousUrls = [
    'javascript:alert(1)',
    'https://example.com/setup.exe',
    'https://example.com/payload.com',
    'https://example.com/photo.png.exe',
    'http://192.168.1.55/payload.zip'
  ];
  for (const badUrl of dangerousUrls) {
    const scanRes = await fetch(`${BASE_URL}/api/security/scan-url`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ url: badUrl })
    });
    const scanData = await scanRes.json();
    assert(scanRes.ok && scanData.isSafe === false && Array.isArray(scanData.threats) && scanData.threats.length > 0, `[SuiteG] Dangerous URL was not blocked: HTTP ${scanRes.status} ${badUrl}`);
  }

  // 3. Unauthenticated POST /api/posts must return 401; XSS sanitization runs under authenticated session below
  const unauthXssRes = await fetch(`${BASE_URL}/api/posts`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      id: `post_${crypto.randomUUID()}`,
      title: `Unauth Check ${runId}`,
      description: 'Should be rejected'
    })
  });
  assert(unauthXssRes.status === 401, `[SuiteG] Expected unauthenticated POST /api/posts to return 401, got ${unauthXssRes.status}`);

  // 4. Duplicate Gmail & Username Protection (Playwright UI + Server API)
  const userPrimary = {
    displayName: `حساب اساسي ${runId}`,
    username: `e2e_uniq1_${runId}`,
    email: `e2e_uniq1_${runId}@gmail.com`,
    password: 'StrongPassword#123'
  };
  const userAlt = {
    displayName: `حساب بديل ${runId}`,
    username: `e2e_uniq2_${runId}`,
    email: `e2e_uniq2_${runId}@gmail.com`,
    password: 'StrongPassword#123'
  };

  const ctx1 = await newHumanContext(browser);
  const page1 = await ctx1.newPage();
  attachErrorListeners(page1, 'SuiteG-Primary', errors);
  let suiteGProdId = '';
  let suiteGPostId = '';
  try {
    await page1.goto(BASE_URL, { waitUntil: 'domcontentloaded' });
    await registerUser(page1, userPrimary, trackers);

    // 3b. Authenticated XSS Sanitization on POST /api/posts (title, description) + anti-spoofing on author.displayName
    const xssPostId = `post_${crypto.randomUUID()}`;
    trackers.createdPostIds.add(xssPostId);
    const xssRes = await page1.request.post(`${BASE_URL}/api/posts`, {
      data: {
        id: xssPostId,
        title: `XSS <SCRIPT>alert(1)</SCRIPT> Check ${runId}`,
        description: 'Body <img src=x onerror=alert(1)> javascript:alert(2)',
        author: { id: `e2e_u_${runId}`, username: `e2e_xss_${runId}`, displayName: 'XSS <iframe src="x"></iframe> Test' }
      }
    });
    const xssSaved = await xssRes.json();
    const hasUnsafeMarkup = (postObj) => {
      const combined = `${postObj?.title || ''}\n${postObj?.description || ''}\n${postObj?.author?.displayName || ''}`;
      return /<script|<iframe|onerror\s*=|javascript\s*:/i.test(combined);
    };
    const hasSafeXssText = (postObj) =>
      String(postObj?.title || '').includes(`Check ${runId}`) &&
      String(postObj?.description || '').includes('Body') &&
      String(postObj?.author?.displayName || '') === userPrimary.displayName;
    assert(xssRes.ok() && !hasUnsafeMarkup(xssSaved) && hasSafeXssText(xssSaved), `[SuiteG] XSS sanitization or author anti-spoofing failed in response: ${JSON.stringify(xssSaved)}`);
    const xssPersistedPosts = await (await fetch(`${BASE_URL}/api/posts`)).json();
    const xssPersisted = Array.isArray(xssPersistedPosts) ? xssPersistedPosts.find(p => p.id === xssPostId) : null;
    assert(xssPersisted && !hasUnsafeMarkup(xssPersisted) && hasSafeXssText(xssPersisted), `[SuiteG] XSS payload leaked or author spoofing occurred in persisted /api/posts: ${JSON.stringify(xssPersisted)}`);

    // 3c. Verify displayName XSS sanitization on authenticated POST /api/users, then restore original displayName
    const primaryId = await page1.evaluate(() => JSON.parse(localStorage.getItem('socialcart_user') || '{}').id || '');
    const xssUserRes = await page1.request.post(`${BASE_URL}/api/users`, {
      data: { id: primaryId, displayName: 'XSS <iframe src="x"></iframe> Test' }
    });
    const xssUser = await xssUserRes.json();
    assert(
      xssUserRes.ok() && !/<iframe/i.test(String(xssUser?.displayName || '')) && String(xssUser?.displayName || '').includes('Test'),
      `[SuiteG] displayName XSS sanitization failed: ${JSON.stringify(xssUser)}`
    );
    const restoreUserRes = await page1.request.post(`${BASE_URL}/api/users`, {
      data: { id: primaryId, displayName: userPrimary.displayName }
    });
    assert(restoreUserRes.ok(), `[SuiteG] Failed to restore primary user displayName: HTTP ${restoreUserRes.status()}`);

    // UI Check: MediaLightboxModal on a post with image
    suiteGPostId = `post_${crypto.randomUUID()}`;
    trackers.createdPostIds.add(suiteGPostId);
    const createdMediaPost = await page1.evaluate(async (pid) => {
      const u = JSON.parse(localStorage.getItem('socialcart_user') || '{}');
      const r = await fetch('/api/posts', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          id: pid,
          title: `منشور صورة اختبار ${pid}`,
          description: 'فحص عارض الصور ونموذج الإبلاغ.',
          media: [{ id: `m_${pid}`, type: 'image', url: 'https://images.unsplash.com/photo-1535713875002-d1d0cf377fde?w=600' }],
          author: { id: u.id, username: u.username, displayName: u.displayName, avatar: u.avatar }
        })
      });
      return r.ok;
    }, suiteGPostId);
    assert(createdMediaPost, '[SuiteG] Failed to create media post for Lightbox check');
    await page1.reload({ waitUntil: 'domcontentloaded' });
    const mediaArticle = page1.locator(`[data-post-id="${suiteGPostId}"]`).first();
    await mediaArticle.waitFor({ timeout: 10000 });
    await mediaArticle.locator('button[title="تكبير وعرض بالحجم الكامل"]').click();
    await page1.locator('button[title="تكبير"]').waitFor({ timeout: 5000 });
    await page1.keyboard.press('Escape');
    await page1.locator('button[title="تكبير"]').waitFor({ state: 'detached', timeout: 5000 });

    // UI Check: ReportModal open & submit (UI confirmation toast only; no /api/reports server route)
    await mediaArticle.locator('button[title="إبلاغ عن محتوى أو شبهة احتيال"]').click();
    await page1.locator('textarea[placeholder*="اذكر ما حدث بالتفصيل"]').fill('اختبار نموذج الإبلاغ التلقائي');
    await page1.getByRole('button', { name: 'إرسال البلاغ وتفعيل حماية الضمان' }).click();
    await page1.getByText(/تم استلام البلاغ وتجميد المعاملة بنجاح/).waitFor({ timeout: 5000 });

    // UI Check: Seller Product Deletion via ProfileView (delete-product-*) + server verification
    suiteGProdId = await createProduct(page1, {
      title: `منتج_للحذف_${runId}`,
      description: 'منتج مخصص للتحقق من الحذف عبر الملف الشخصي.',
      price: 15,
      category: 'تصاميم وجرافيك',
      fileUrl: `https://files.socialcart.org/assets/del_${runId}.zip`
    }, trackers);
    await page1.locator('[data-testid="nav-section-social"]').first().click();
    await page1.locator('[data-testid="nav-tab-profile"]').first().click();
    await page1.getByRole('button', { name: /منتجاتي/ }).first().click();
    await page1.locator(`[data-testid="delete-product-${suiteGProdId}"]`).click();
    await page1.getByRole('button', { name: 'نعم، احذف نهائياً' }).click();
    await page1.locator(`[data-testid="delete-product-${suiteGProdId}"]`).waitFor({ state: 'detached', timeout: 8000 });
    const prodsAfterDel = await (await fetch(`${BASE_URL}/api/products`)).json();
    assert(Array.isArray(prodsAfterDel) && !prodsAfterDel.some(p => p.id === suiteGProdId), `[SuiteG] Product ${suiteGProdId} still exists on server after UI deletion!`);
    trackers.createdProductIds.delete(suiteGProdId);
  } finally {
    await ctx1.close();
  }

  // Server check-unique (with Handshake) & POST /api/users 409 checks
  const hsRes = await fetch(`${BASE_URL}/api/auth/handshake`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'x-live-test-secret': TEST_SECRET },
    body: '{}'
  });
  const hsJson = await hsRes.json();
  const hsTok = hsJson?.handshakeToken || '';
  assert(Boolean(hsTok), '[SuiteG] Failed to obtain handshake token for check-unique');
  const uniqCheck = await (await fetch(
    `${BASE_URL}/api/auth/check-unique?username=${encodeURIComponent(userPrimary.username.toUpperCase())}&email=${encodeURIComponent(userPrimary.email.toUpperCase())}`,
    { headers: { 'x-handshake-token': hsTok, 'x-live-test-secret': TEST_SECRET } }
  )).json();
  assert(uniqCheck.serverVerified === true && uniqCheck.emailTaken === true && uniqCheck.usernameTaken === true && uniqCheck.available === false, '[SuiteG] /api/auth/check-unique failed to detect case-insensitive duplicates');

  const dupEmailApi = await fetch(`${BASE_URL}/api/users`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ id: `e2e_dup_e_${runId}`, username: userAlt.username, email: userPrimary.email })
  });
  const dupEmailJson = await dupEmailApi.json().catch(() => ({}));
  assert(dupEmailApi.status === 409 && dupEmailJson.error === 'EMAIL_EXISTS', `[SuiteG] Expected 409 EMAIL_EXISTS for duplicate email, got ${dupEmailApi.status}/${dupEmailJson.error}`);

  const dupUserApi = await fetch(`${BASE_URL}/api/users`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ id: `e2e_dup_u_${runId}`, username: userPrimary.username, email: userAlt.email })
  });
  const dupUserJson = await dupUserApi.json().catch(() => ({}));
  assert(dupUserApi.status === 409 && dupUserJson.error === 'USERNAME_EXISTS', `[SuiteG] Expected 409 USERNAME_EXISTS for duplicate username, got ${dupUserApi.status}/${dupUserJson.error}`);

  // Playwright clean context trying duplicate Gmail & duplicate Username in Registration UI
  const ctx2 = await newHumanContext(browser);
  const page2 = await ctx2.newPage();
  page2.on('pageerror', err => {
    if (!String(err?.message || '').includes('WebSocket')) {
      errors.push(`[SuiteG-DupCheck pageerror] ${err.message}`);
    }
  });
  try {
    await page2.goto(BASE_URL, { waitUntil: 'domcontentloaded' });
    await page2.getByRole('button', { name: /تسجيل الدخول/ }).first().click();
    await page2.getByRole('button', { name: 'إنشاء حساب' }).first().click();

    await page2.locator('input[placeholder*="عبد الله السعيد"]').fill(userAlt.displayName);
    await page2.locator('[data-testid="register-username-input"]').fill(userAlt.username);
    await page2.locator('input[type="email"]').fill(userPrimary.email); // duplicate Gmail
    const pwInputs = page2.locator('form input[type="password"]');
    await pwInputs.nth(0).fill(userAlt.password);
    await pwInputs.nth(1).fill(userAlt.password);

    await passRobotWidget(page2);
    await page2.locator('form button[type="submit"]').click();
    await page2.getByText(/مسجل مسبقاً|لا يمكن تكرار البريد/).first().waitFor({ timeout: 5000 });
    await page2.waitForTimeout(400);
    assert(!(await page2.locator('[data-testid="register-otp-input"]').isVisible().catch(() => false)), '[SuiteG] OTP step opened despite duplicate email');

    // Now switch email to unique and try duplicate username
    await page2.locator('input[type="email"]').fill(userAlt.email);
    await page2.locator('[data-testid="register-username-input"]').fill(userPrimary.username); // duplicate username
    await page2.locator('form button[type="submit"]').click();
    await page2.getByText(/محجوز بالفعل|محجوز ومستخدم/).first().waitFor({ timeout: 5000 });
    await page2.waitForTimeout(400);
    assert(!(await page2.locator('[data-testid="register-otp-input"]').isVisible().catch(() => false)), '[SuiteG] OTP step opened despite duplicate username');
    const altCheckRes = await fetch(`${BASE_URL}/api/users/${encodeURIComponent(userAlt.username)}`);
    assert(altCheckRes.status === 404, `[SuiteG] Duplicate registration UI unexpectedly created ${userAlt.username} (HTTP ${altCheckRes.status})`);
  } finally {
    await ctx2.close();
  }

  console.log(ANSI.boldGreen('✅ Suite G passed: Captcha, scan-content, safe/dangerous URLs, XSS, Lightbox, ReportModal, delete-product & duplicate Gmail/username guards verified!'));
}

async function main() {
  const runId = `${Date.now().toString().slice(-6)}`;
  const errors = [];
  const trackers = {
    createdPostIds: new Set(),
    createdProductIds: new Set(),
    createdOrderIds: new Set(),
    createdConvIds: new Set(),
    createdUserIds: new Set(),
    createdCartUserIds: new Set(),
    createdUsernames: new Set(),
    createdEmails: new Set(),
    activePosts: new Map(),
    activeProducts: new Map()
  };

  snapshotInitialRevokedUsers();
  let serverProc = null;
  if (START_SERVER) {
    const distServer = path.join(process.cwd(), 'dist', 'server.cjs');
    const cmd = fs.existsSync(distServer) ? 'node' : 'npx';
    const args = fs.existsSync(distServer) ? [distServer] : ['tsx', 'server.ts'];
    console.log(`[Server] Starting isolated server via ${cmd} ${args.join(' ')} on port ${PORT}...`);
    serverProc = spawn(cmd, args, {
      env: {
        ...process.env,
        PORT: String(PORT),
        NODE_ENV: 'development',
        LIVE_TEST_BOT_SECRET: TEST_SECRET,
        SOCIALCART_DATA_DIR: DATA_DIR,
        GLOBAL_RATE_LIMIT_MAX_REQUESTS: process.env.GLOBAL_RATE_LIMIT_MAX_REQUESTS || '5000'
      },
      stdio: 'ignore'
    });
    await waitForServerReady(BASE_URL, 30000);
  } else {
    await waitForServerReady(BASE_URL, 10000);
  }

  const executablePath = resolveExecutablePath();
  const browser = await chromium.launch({
    ...(executablePath ? { executablePath } : {}),
    headless: true,
    args: ['--no-sandbox', '--disable-setuid-sandbox']
  });

  try {
    const only = (process.env.E2E_SUITES || 'A,B,C,D,E,F,G').split(',').map(s => s.trim().toUpperCase());
    if (only.includes('A')) await runEdgeCaseSuite(browser, trackers, errors, runId);
    if (only.includes('B')) await runScale10x10x10Suite(browser, trackers, errors, runId);
    if (only.includes('C')) await runMessagesE2ESuite(browser, trackers, errors, runId);
    if (only.includes('D')) await runMarketplaceAndCartE2ESuite(browser, trackers, errors, runId);
    if (only.includes('E')) await runCheckoutPurchasesReviewsSuite(browser, trackers, errors, runId);
    if (only.includes('F')) await runGlobalInspectorSuite(browser, trackers, errors, runId);
    if (only.includes('G')) await runSecurityAndUniquenessSuite(browser, trackers, errors, runId);
    assert(errors.length === 0, `Browser/API errors captured:\n${errors.join('\n')}`);
    console.log(ANSI.boldGreen('✅ ALL_E2E_SUITES_PASSED'));
  } finally {
    await browser.close();
    if (serverProc && TEMP_DATA_DIR) {
      serverProc.kill('SIGTERM');
    }
    await cleanupTestData(trackers);
    if (serverProc && !TEMP_DATA_DIR) {
      serverProc.kill('SIGTERM');
    }
  }
}

main().catch(err => {
  console.error(ANSI.boldRed('❌ E2E_FAILED:'), err);
  process.exit(1);
});
