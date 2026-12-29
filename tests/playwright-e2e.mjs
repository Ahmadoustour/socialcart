/**
 * ============================================================================
 * STRICT TEST FILE POLICY — FILE 3 OF 3 (REAL PLAYWRIGHT BROWSER E2E)
 * ============================================================================
 * This repository enforces EXACTLY 3 test files inside tests/:
 *   1. tests/mock-and-unit.mjs   (Unit, Static Wiring, Spies & Emulated Integrations)
 *   2. tests/real-api.mjs        (Real HTTP API, Restart, Rate-Limit & Prod Server)
 *   3. tests/playwright-e2e.mjs  (Real Chromium Playwright E2E Suites)
 *
 * DO NOT create any new test/spec files anywhere in this repository.
 * Add new Playwright browser E2E tests ONLY to this file.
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
// SUITE: suite_social_e2e
// ============================================================================
async function suite_social_e2e(__suiteExit) {
  const __prev_START_SERVER = process.env.START_SERVER; process.env.START_SERVER = "1";
  const __prev_PORT = process.env.PORT; process.env.PORT = "3100";
  const __prev_GLOBAL_RATE_LIMIT_MAX_REQUESTS = process.env.GLOBAL_RATE_LIMIT_MAX_REQUESTS; process.env.GLOBAL_RATE_LIMIT_MAX_REQUESTS = "5000";
  try {
    
    
    
    
    
    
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
    
        await verifyFn(reloadIdx, 'after-reload');
    
        const targetElapsedMs = Math.round((reloadIdx / TOTAL_RELOADS) * MIN_SPAN_MS);
        const remainingMs = targetElapsedMs - (Date.now() - startTime);
        if (remainingMs > 0) {
          await page.waitForTimeout(remainingMs);
          // Re-run verification at end of interval to catch background poll flicker
          await verifyFn(reloadIdx, 'after-interval');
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
      const assertAll100PostsInDOM = async (targetPage, stageLabel, waitForHydration = true) => {
        if (waitForHydration) {
          try {
            await targetPage.waitForFunction(
              (ids) => ids.every(id => Boolean(document.querySelector(`[data-post-id="${id}"]`))),
              postIds,
              { timeout: 15000 }
            );
          } catch {
            // Fall through to full assertion below so exact missing/mismatched posts are reported
          }
        }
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
        await verifyAcrossSixReloads(pageV, async (reloadIdx, phase) => {
          await assertAll100PostsInDOM(pageV, `SuiteB-Reload#${reloadIdx}`, phase !== 'after-interval');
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
    
    await main().catch(err => {
      console.error(ANSI.boldRed('❌ E2E_FAILED:'), err);
      __suiteExit(1);
    });
    
  } finally {
  if (__prev_START_SERVER === undefined) delete process.env.START_SERVER; else process.env.START_SERVER = __prev_START_SERVER;
  if (__prev_PORT === undefined) delete process.env.PORT; else process.env.PORT = __prev_PORT;
  if (__prev_GLOBAL_RATE_LIMIT_MAX_REQUESTS === undefined) delete process.env.GLOBAL_RATE_LIMIT_MAX_REQUESTS; else process.env.GLOBAL_RATE_LIMIT_MAX_REQUESTS = __prev_GLOBAL_RATE_LIMIT_MAX_REQUESTS;
  }
}


// ============================================================================
// SUITE: suite_auth_audit_e2e
// ============================================================================
async function suite_auth_audit_e2e(__suiteExit) {
  const __prev_START_SERVER = process.env.START_SERVER; process.env.START_SERVER = "1";
  const __prev_PORT = process.env.PORT; process.env.PORT = "3101";
  try {
    
    
    
    
    
    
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
      if (summary.fail > 0) __suiteExit(1);
    }
    
    await main().catch(err => {
      console.error(ANSI.boldRed('❌ AUDIT_TEST_ERROR:'), err);
      __suiteExit(1);
    });
    
  } finally {
  if (__prev_START_SERVER === undefined) delete process.env.START_SERVER; else process.env.START_SERVER = __prev_START_SERVER;
  if (__prev_PORT === undefined) delete process.env.PORT; else process.env.PORT = __prev_PORT;
  }
}


// ============================================================================
// SUITE: suite_account_deletion_e2e
// ============================================================================
async function suite_account_deletion_e2e(__suiteExit) {
  const __prev_DEL_E2E_PORT = process.env.DEL_E2E_PORT; process.env.DEL_E2E_PORT = "3250";
  const __prev_GLOBAL_RATE_LIMIT_MAX_REQUESTS = process.env.GLOBAL_RATE_LIMIT_MAX_REQUESTS; process.env.GLOBAL_RATE_LIMIT_MAX_REQUESTS = "5000";
  try {
    
    
    
    
    
    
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
    
        // 1c. Seed ALL user activities for A, B, C using valid UUIDs and authenticated session cookies
        const nowIso = new Date().toISOString();
        const postAId = `post_${crypto.randomUUID()}`;
        const postBId = `post_${crypto.randomUUID()}`;
        const cmtAOnBId = `c_${crypto.randomUUID()}`;
        const cmtBOnBId = `c_${crypto.randomUUID()}`;
        const prodAId = `prod_${crypto.randomUUID()}`;
        const prodBId = `prod_${crypto.randomUUID()}`;
        const revAOnBId = `rev_${crypto.randomUUID()}`;
        const revCOnBId = `rev_${crypto.randomUUID()}`;
        const ordBFromAId = `ord_${crypto.randomUUID()}`;
        const ordAFromBId = `ord_${crypto.randomUUID()}`;
        const ordCFromBId = `ord_${crypto.randomUUID()}`;
        const convSocialId = `conv_${crypto.randomUUID()}`;
        const convMarketId = `conv_${crypto.randomUUID()}`;
    
        await req('POST', '/api/posts', {
          id: postAId,
          title: `ALPHA_POST_${runId}`,
          description: `منشور من A للاختبار ${runId}`,
          category: 'general',
          media: []
        }, { Cookie: userA.cookie });
        await req('POST', `/api/posts/${encodeURIComponent(postAId)}/like`, { desiredLiked: true }, { Cookie: userA.cookie });
        await req('POST', `/api/posts/${encodeURIComponent(postAId)}/like`, { desiredLiked: true }, { Cookie: userB.cookie });
    
        await req('POST', '/api/posts', {
          id: postBId,
          title: `BRAVO_POST_${runId}`,
          description: `منشور من B يجب أن يبقى ${runId}`,
          category: 'general',
          media: []
        }, { Cookie: userB.cookie });
        await req('POST', `/api/posts/${encodeURIComponent(postBId)}/comments`, {
          id: cmtAOnBId,
          text: `ALPHA_COMMENT_${runId}`
        }, { Cookie: userA.cookie });
        await req('POST', `/api/posts/${encodeURIComponent(postBId)}/comments`, {
          id: cmtBOnBId,
          text: `BRAVO_COMMENT_${runId}`
        }, { Cookie: userB.cookie });
        await req('POST', `/api/posts/${encodeURIComponent(postBId)}/like`, { desiredLiked: true }, { Cookie: userA.cookie });
        await req('POST', `/api/posts/${encodeURIComponent(postBId)}/like`, { desiredLiked: true }, { Cookie: userB.cookie });
    
        await req('POST', '/api/products', {
          id: prodAId,
          title: `ALPHA_PRODUCT_${runId}`,
          description: 'منتج من الحساب المحذوف',
          category: 'قوالب برمجية',
          price: 20,
          media: [],
          fileUrl: 'https://example.com/a.zip'
        }, { Cookie: userA.cookie });
    
        await req('POST', '/api/products', {
          id: prodBId,
          title: `BRAVO_PRODUCT_${runId}`,
          description: 'منتج من B يجب أن يبقى',
          category: 'قوالب برمجية',
          price: 30,
          media: [],
          fileUrl: 'https://example.com/b.zip'
        }, { Cookie: userB.cookie });
    
        // B's cart contains BOTH A's product (must vanish!) and B's product (must remain!)
        await req('POST', '/api/cart', {
          userId: userB.user.id,
          items: [
            { product: { id: prodAId, title: `ALPHA_PRODUCT_${runId}`, price: 20, sellerId: userA.user.id, seller: { username: unameA, displayName: 'Account Alpha' }, media: [] }, quantity: 1 },
            { product: { id: prodBId, title: `BRAVO_PRODUCT_${runId}`, price: 30, sellerId: userB.user.id, seller: { username: unameB, displayName: 'Account Bravo' }, media: [] }, quantity: 2 }
          ]
        }, { Cookie: userB.cookie });
        // A's own cart
        await req('POST', '/api/cart', {
          userId: userA.user.id,
          items: [
            { product: { id: prodBId, title: `BRAVO_PRODUCT_${runId}`, price: 30, sellerId: userB.user.id, seller: { username: unameB, displayName: 'Account Bravo' }, media: [] }, quantity: 1 }
          ]
        }, { Cookie: userA.cookie });
        // C's own cart (must stay untouched after deleting A)
        await req('POST', '/api/cart', {
          userId: userC.user.id,
          items: [
            { product: { id: prodBId, title: `BRAVO_PRODUCT_${runId}`, price: 30, sellerId: userB.user.id, seller: { username: unameB, displayName: 'Account Bravo' }, media: [] }, quantity: 1 }
          ]
        }, { Cookie: userC.cookie });
    
        // Orders: B buys A's product, A buys B's product, and C buys B's product (enabling verified reviews)
        await req('POST', '/api/orders', {
          id: ordBFromAId,
          productId: prodAId,
          quantity: 1
        }, { Cookie: userB.cookie });
        await req('POST', '/api/orders', {
          id: ordAFromBId,
          productId: prodBId,
          quantity: 1
        }, { Cookie: userA.cookie });
        await req('POST', '/api/orders', {
          id: ordCFromBId,
          productId: prodBId,
          quantity: 1
        }, { Cookie: userC.cookie });
    
        // Verified reviews on B's product from A (1 star) and C (5 stars)
        await req('POST', '/api/products', {
          id: prodBId,
          reviews: [
            { id: revAOnBId, buyerId: userA.user.id, rating: 1, comment: `ALPHA_REVIEW_${runId}` }
          ]
        }, { Cookie: userA.cookie });
        await req('POST', '/api/products', {
          id: prodBId,
          reviews: [
            { id: revCOnBId, buyerId: userC.user.id, rating: 5, comment: `CHARLIE_REVIEW_${runId}` }
          ]
        }, { Cookie: userC.cookie });
    
        // Social & Market conversations between A and B
        await req('POST', '/api/conversations', {
          id: convSocialId,
          type: 'social',
          participantId: userB.user.id,
          participantUsername: unameB,
          participantDisplayName: 'Account Bravo',
          messages: [
            { id: `msg_${crypto.randomUUID()}`, text: `SOC_MSG_FROM_A_${runId}` }
          ]
        }, { Cookie: userA.cookie });
        await req('POST', `/api/conversations/${encodeURIComponent(convSocialId)}/messages`, {
          message: { id: `msg_${crypto.randomUUID()}`, text: `SOC_MSG_FROM_B_${runId}` }
        }, { Cookie: userB.cookie });
    
        await req('POST', '/api/conversations', {
          id: convMarketId,
          type: 'market',
          relatedProductTitle: `ALPHA_PRODUCT_${runId}`,
          participantId: userA.user.id,
          participantUsername: unameA,
          participantDisplayName: 'Account Alpha',
          messages: [
            { id: `msg_${crypto.randomUUID()}`, text: `MKT_MSG_FROM_B_${runId}` }
          ]
        }, { Cookie: userB.cookie });
        await req('POST', `/api/conversations/${encodeURIComponent(convMarketId)}/messages`, {
          message: { id: `msg_${crypto.randomUUID()}`, text: `MKT_MSG_FROM_A_${runId}` }
        }, { Cookie: userA.cookie });
    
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
    
        // Populate live in-memory lastOtpSentTimes for A's active email (otp: and sec-alert: prefixes) using A's authenticated session
        await req('POST', '/api/email/send-otp', {}, { Cookie: userA.cookie });
        await req('POST', '/api/email/security-alert', { actionType: 'card_change_requested' }, { Cookie: userA.cookie });
        const preDelCdActive = await req('POST', '/api/email/send-otp', {}, { Cookie: userA.cookie });
        const preDelCdSec = await req('POST', '/api/email/security-alert', { actionType: 'card_change_requested' }, { Cookie: userA.cookie });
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
        const cCartRes = await req('GET', `/api/cart?userId=${encodeURIComponent(userC.user.id)}`, undefined, { Cookie: userC.cookie });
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
    
        // Revoked session of deleted A must be rejected on email OTP endpoints (lastOtpSentTimes purge is also verified live on A2 below)
        const postDelOtpActive = await req('POST', '/api/email/send-otp', {}, { Cookie: userA.cookie });
        const postDelSecOtp = await req('POST', '/api/email/security-alert', { actionType: 'card_change_requested' }, { Cookie: userA.cookie });
        const revokedEmailBlocked = postDelOtpActive.status === 401 && postDelSecOtp.status === 401;
        const stepUpAfterDel = preDelStepUpToken
          ? await req('POST', '/api/auth/consume-step-up', { stepUpToken: preDelStepUpToken, action: 'CHANGE_PASSWORD' }, { Cookie: userA.cookie })
          : { status: 401 };
        const stepUpRejected = stepUpAfterDel.status === 401 || stepUpAfterDel.status === 403 || stepUpAfterDel.status === 400;
    
        record('2.security-stores-purged',
          aInRevoked && !aSessionsLeft && aUserGone && aCartGone && bCartProdAGone &&
          !retiredHasA && !pendingVerifyHasA && !pendingResetHasA && !pendingChgHasA &&
          !pendingRegHasA && !otpRatesHasA && !throttlesHasA && revokedEmailBlocked && stepUpRejected,
          'تنظيف كامل لمخازن الخادم الأمنية (revoked_users، الجلسات، المستخدم، السلال، البريد المتقاعد E1/E2، OTP، pendingRegistrations، otpRates، throttles، stepUpToken، ورفض جلسة A المحذوفة)',
          `rev=${aInRevoked}, sessLeft=${aSessionsLeft}, userGone=${aUserGone}, aCartGone=${aCartGone}, bCartClean=${bCartProdAGone}, retired=${retiredHasA}, pv=${pendingVerifyHasA}, pr=${pendingResetHasA}, pc=${pendingChgHasA}, preg=${pendingRegHasA}, rates=${otpRatesHasA}, thr=${throttlesHasA}, su=${stepUpAfterDel.status}, revokedOtp=${postDelOtpActive.status}/${postDelSecOtp.status}`);
    
        // Check user lookup endpoints do NOT return deleted A (authenticated B for /api/users list)
        const allUsersRes = await req('GET', '/api/users', undefined, { Cookie: userB.cookie });
        const allUsersArr = Array.isArray(allUsersRes.json) ? allUsersRes.json : [];
        const getByIdRes = await req('GET', `/api/users/${encodeURIComponent(userA.user.id)}`);
        const getByUnameRes = await req('GET', `/api/users/${encodeURIComponent(unameA)}`);
        const getByEmailRes = await req('GET', `/api/users/${encodeURIComponent(activeEmailA)}`);
        const resolveRes = await req('GET', `/api/auth/resolve-identifier?identifier=${encodeURIComponent(unameA)}`);
        record('2.user-lookups-hidden',
          allUsersRes.status === 200 && Array.isArray(allUsersRes.json) &&
          !allUsersArr.some(u => u && u.id === userA.user.id) &&
          getByIdRes.status >= 400 && getByUnameRes.status === 404 && getByEmailRes.status === 404 && resolveRes.status === 404,
          'إخفاء الحساب المحذوف A من جميع مسارات البحث (/api/users و /api/users/:id|username|email و resolve-identifier)',
          `allStatus=${allUsersRes.status}, allHasA=${allUsersArr.some(u=>u?.id===userA.user.id)}, id=${getByIdRes.status}, uname=${getByUnameRes.status}, email=${getByEmailRes.status}, resolve=${resolveRes.status}`);
    
        // Check delayed zombie overwrite/send locks + buyerEmail anti-restore + cart anti-revive (authenticated as B)
        await req('POST', '/api/orders', {
          id: ordBFromAId,
          sellerId: 'hijacked_id',
          sellerDeleted: false,
          sellerDisplayName: 'Hijacked'
        }, { Cookie: userB.cookie });
        await req('POST', '/api/orders', {
          id: ordAFromBId,
          buyerDeleted: false,
          buyerEmail: 'restored_leak@gmail.com'
        }, { Cookie: userB.cookie });
        await req('POST', '/api/cart', {
          userId: userB.user.id,
          items: [
            { product: { id: prodAId, title: `ALPHA_PRODUCT_${runId}`, price: 20, sellerId: userA.user.id, seller: { username: unameA, displayName: 'Account Alpha' }, media: [] }, quantity: 1 },
            { product: { id: prodBId, title: `BRAVO_PRODUCT_${runId}`, price: 30, sellerId: userB.user.id, seller: { username: unameB, displayName: 'Account Bravo' }, media: [] }, quantity: 2 }
          ]
        }, { Cookie: userB.cookie });
        const bCartAfterReviveAttempt = (await req('GET', `/api/cart?userId=${encodeURIComponent(userB.user.id)}`, undefined, { Cookie: userB.cookie })).json || [];
        const cartAntiReviveOk = Array.isArray(bCartAfterReviveAttempt) && !bCartAfterReviveAttempt.some(i => i?.product?.id === prodAId) && bCartAfterReviveAttempt.some(i => i?.product?.id === prodBId);
        const ordCheckAfterHijack = ((await req('GET', `/api/orders?buyerId=${encodeURIComponent(userB.user.id)}`, undefined, { Cookie: userB.cookie })).json || []).find(o => o.id === ordBFromAId);
        const ordABAfterEmailSpoof = ((await req('GET', `/api/orders?sellerId=${encodeURIComponent(userB.user.id)}`, undefined, { Cookie: userB.cookie })).json || []).find(o => o.id === ordAFromBId);
        const sendSocBlocked = await req('POST', `/api/conversations/${encodeURIComponent(convSocialId)}/messages`, {
          message: { id: `msg_${crypto.randomUUID()}`, text: 'blocked', createdAt: new Date().toISOString() }
        }, { Cookie: userB.cookie });
        const sendMktBlocked = await req('POST', `/api/conversations/${encodeURIComponent(convMarketId)}/messages`, {
          message: { id: `msg_${crypto.randomUUID()}`, text: 'blocked', createdAt: new Date().toISOString() }
        }, { Cookie: userB.cookie });
        const overwriteConvBlocked = await req('POST', '/api/conversations', {
          id: convSocialId,
          type: 'social',
          creatorId: userA.user.id,
          participantId: userB.user.id,
          creatorDeleted: false
        }, { Cookie: userB.cookie });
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
          const sellerOrdsApi = await req('GET', `/api/orders?sellerId=${encodeURIComponent(userB.user.id)}`, undefined, { Cookie: userB.cookie });
          const ordAB = (Array.isArray(sellerOrdsApi.json) ? sellerOrdsApi.json : []).find(o => o.id === ordAFromBId);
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
        const bCartRestart = (await req('GET', `/api/cart?userId=${encodeURIComponent(userB.user.id)}`, undefined, { Cookie: userB.cookie })).json || [];
        const bBuyerOrdsRestart = (await req('GET', `/api/orders?buyerId=${encodeURIComponent(userB.user.id)}`, undefined, { Cookie: userB.cookie })).json || [];
        const sendAfterRestart = await req('POST', `/api/conversations/${encodeURIComponent(convSocialId)}/messages`, {
          message: { id: `msg_${crypto.randomUUID()}`, text: 'after restart', createdAt: new Date().toISOString() }
        }, { Cookie: userB.cookie });
        const overwriteAfterRestart = await req('POST', '/api/conversations', {
          id: convSocialId,
          type: 'social',
          creatorId: userA.user.id,
          participantId: userB.user.id,
          creatorDeleted: false
        }, { Cookie: userB.cookie });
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
        const hsRes = await req('POST', '/api/auth/handshake', {}, { 'x-live-test-secret': TEST_SECRET });
        const e1Avail = await req('GET', `/api/auth/check-availability?email=${encodeURIComponent(emailA1)}`, undefined, {
          'x-handshake-token': hsRes.json?.handshakeToken || '',
          'x-live-test-secret': TEST_SECRET
        });
        const a2NewUid = userA2.user.id !== userA.user.id;
        const a2OtpFresh = await req('POST', '/api/email/send-otp', {}, { Cookie: userA2.cookie });
        const a2SecOtpFresh = await req('POST', '/api/email/security-alert', { actionType: 'card_change_requested' }, { Cookie: userA2.cookie });
        const a2BuyerOrds = (await req('GET', `/api/orders?buyerId=${encodeURIComponent(userA2.user.id)}`, undefined, { Cookie: userA2.cookie })).json || [];
        const a2SellerOrds = (await req('GET', `/api/orders?sellerId=${encodeURIComponent(userA2.user.id)}`, undefined, { Cookie: userA2.cookie })).json || [];
        const a2Convs = (await req('GET', `/api/conversations?userId=${encodeURIComponent(userA2.user.id)}`, undefined, { Cookie: userA2.cookie })).json || [];
        const a2LegacyConvs = (await req('GET', `/api/conversations?username=${encodeURIComponent(unameA)}`, undefined, { Cookie: userA2.cookie })).json || [];
    
        // Strict ID permissions check (post, product, comment, review)
        const a2DelBPost = await req('DELETE', `/api/posts/${encodeURIComponent(postBId)}`, undefined, { Cookie: userA2.cookie });
        const a2DelBComment = await req('DELETE', `/api/posts/${encodeURIComponent(postBId)}/comments/${encodeURIComponent(cmtBOnBId)}`, undefined, { Cookie: userA2.cookie });
        const a2DelBProd = await req('DELETE', `/api/products/${encodeURIComponent(prodBId)}`, undefined, { Cookie: userA2.cookie });
        const a2DelCRev = await req('DELETE', `/api/products/${encodeURIComponent(prodBId)}/reviews/${encodeURIComponent(revCOnBId)}`, undefined, { Cookie: userA2.cookie });
        const bDelCRev = await req('DELETE', `/api/products/${encodeURIComponent(prodBId)}/reviews/${encodeURIComponent(revCOnBId)}`, undefined, { Cookie: userB.cookie });
    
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
        const newSocConvId = `conv_${crypto.randomUUID()}`;
        const newMktConvId = `conv_${crypto.randomUUID()}`;
        const newOrdA2BId = `ord_${crypto.randomUUID()}`;
        const createNewOrd = await req('POST', '/api/orders', {
          id: newOrdA2BId,
          productId: prodBId,
          quantity: 1
        }, { Cookie: userA2.cookie });
        const createNewSoc = await req('POST', '/api/conversations', {
          id: newSocConvId, type: 'social',
          participantId: userA2.user.id, participantUsername: unameA, participantDisplayName: 'Account Alpha Reborn',
          messages: [{ id: `msg_${crypto.randomUUID()}`, text: 'FRESH_SOC' }]
        }, { Cookie: userB.cookie });
        const createNewMkt = await req('POST', '/api/conversations', {
          id: newMktConvId, type: 'market', relatedProductTitle: `BRAVO_PRODUCT_${runId}`,
          participantId: userA2.user.id, participantUsername: unameA, participantDisplayName: 'Account Alpha Reborn',
          messages: [{ id: `msg_${crypto.randomUUID()}`, text: 'FRESH_MKT' }]
        }, { Cookie: userB.cookie });
        const bConvsCheck = (await req('GET', `/api/conversations?userId=${encodeURIComponent(userB.user.id)}`, undefined, { Cookie: userB.cookie })).json || [];
        const oldSocStillDeleted = bConvsCheck.find(c => c.id === convSocialId)?.creatorDeleted === true;
        const oldMktStillDeleted = bConvsCheck.find(c => c.id === convMarketId)?.participantDeleted === true;
        const a2ConvsAfterNew = (await req('GET', `/api/conversations?userId=${encodeURIComponent(userA2.user.id)}`, undefined, { Cookie: userA2.cookie })).json || [];
        const a2OnlySeesNew = a2ConvsAfterNew.length === 2 && a2ConvsAfterNew.every(c => (c.id === newSocConvId || c.id === newMktConvId) && c.unreadCount === 1);
        const a2OrdsAfterNew = (await req('GET', `/api/orders?buyerId=${encodeURIComponent(userA2.user.id)}`, undefined, { Cookie: userA2.cookie })).json || [];
        const a2OnlySeesNewOrd = a2OrdsAfterNew.length === 1 && a2OrdsAfterNew[0]?.id === newOrdA2BId;
    
        record('5.re-register-a2-isolation',
          a2NewUid &&
          a2OtpFresh.status === 200 && a2SecOtpFresh.status === 200 &&
          (e1Avail.json?.emailAvailable === true || e1Avail.json?.available === true) &&
          a2BuyerOrds.length === 0 && a2SellerOrds.length === 0 &&
          a2Convs.length === 0 && !a2LegacyConvs.some(c => c.id === convSocialId || c.id === convMarketId) &&
          a2DelBPost.status === 403 && a2DelBComment.status === 403 && a2DelBProd.status === 403 && a2DelCRev.status === 403 && bDelCRev.status === 200 &&
          a2NoStalePoolLeak && a2StillLoggedIn &&
          createNewOrd.status === 200 && a2OnlySeesNewOrd &&
          createNewSoc.status === 200 && createNewMkt.status === 200 &&
          oldSocStillDeleted && oldMktStillDeleted && a2OnlySeesNew,
          'إعادة التسجيل بنفس اسم المستخدم والبريد (A2): معرّف جديد، تصفير تبريد OTP، تحرير E1 المتقاعد، عزل كامل، عدم تسرب مجمع المحادثات المحلي القديم، مناعة ضد إشارة الخروج، صلاحيات صارمة، طلب ومحادثات جديدة منفصلة',
          `newUid=${a2NewUid}, otpFresh=${a2OtpFresh.status}/${a2SecOtpFresh.status}, e1Avail=${e1Avail.json?.available}, a2Ords=${a2BuyerOrds.length}/${a2SellerOrds.length}, a2Convs=${a2Convs.length}, perms=${a2DelBPost.status}/${a2DelBComment.status}/${a2DelBProd.status}/${a2DelCRev.status}/${bDelCRev.status}, noPoolLeak=${a2NoStalePoolLeak}, stayIn=${a2StillLoggedIn}, newOrd=${a2OnlySeesNewOrd}, oldDel=${oldSocStillDeleted}/${oldMktStillDeleted}, a2New=${a2OnlySeesNew}`);
    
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
      if (failCount > 0) __suiteExit(1);
    }
    
    await main().catch((err) => {
      console.error(ANSI.boldRed('❌ ACCOUNT_DELETION_E2E_FATAL:'), err);
      __suiteExit(1);
    });
    
  } finally {
  if (__prev_DEL_E2E_PORT === undefined) delete process.env.DEL_E2E_PORT; else process.env.DEL_E2E_PORT = __prev_DEL_E2E_PORT;
  if (__prev_GLOBAL_RATE_LIMIT_MAX_REQUESTS === undefined) delete process.env.GLOBAL_RATE_LIMIT_MAX_REQUESTS; else process.env.GLOBAL_RATE_LIMIT_MAX_REQUESTS = __prev_GLOBAL_RATE_LIMIT_MAX_REQUESTS;
  }
}


// ============================================================================
// SUITE: suite_image_e2e
// ============================================================================
async function suite_image_e2e(__suiteExit) {
  const __prev_IMAGE_E2E_PORT = process.env.IMAGE_E2E_PORT; process.env.IMAGE_E2E_PORT = "3205";
  const __prev_DEV_VITE_URL = process.env.DEV_VITE_URL; process.env.DEV_VITE_URL = "http://127.0.0.1:3999";
  try {
    
    
    
    
    
    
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
      __suiteExit(failed > 0 ? 1 : 0);
    }
    
    await main();
  } finally {
  if (__prev_IMAGE_E2E_PORT === undefined) delete process.env.IMAGE_E2E_PORT; else process.env.IMAGE_E2E_PORT = __prev_IMAGE_E2E_PORT;
  if (__prev_DEV_VITE_URL === undefined) delete process.env.DEV_VITE_URL; else process.env.DEV_VITE_URL = __prev_DEV_VITE_URL;
  }
}


// ============================================================================
// SUITE: suite_unicode_pw
// ============================================================================
async function suite_unicode_pw(__suiteExit) {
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
        await runPlaywrightTests();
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
// SUITE: suite_idempotency_pw
// ============================================================================
async function suite_idempotency_pw(__suiteExit) {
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
              record('PLAYWRIGHT', 'P3', false, 'SocialFeed delete comment double-click', 'delete button not visible');
            }
          } else {
            record('PLAYWRIGHT', 'P2', false, 'SocialFeed comment double-click', 'post card not visible');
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
              record('PLAYWRIGHT', 'P4', false, 'AuthModal handshake caching', 'register tab not visible');
            }
          } else {
            record('PLAYWRIGHT', 'P4', false, 'AuthModal handshake caching', 'login button not visible');
          }
          await ctxGuest.close();
    
          // P6: SocialFeed search debounce (250ms) + instant clear
          const sfSearch = page.locator('input[placeholder*="ابحث في المنشورات"]').first();
          const sfCard = page.locator(`[data-post-id="${p1Id}"]`);
          if (await sfSearch.isVisible().catch(() => false) && await sfCard.isVisible().catch(() => false)) {
            const noMatch = `__nomatch_sf_${RUN_ID}__`;
            await sfSearch.fill(noMatch);
            const inputVal = await sfSearch.inputValue();
            const stillVisibleImmediately = await sfCard.isVisible().catch(() => false);
            await sleep(400);
            const hiddenAfterDebounce = !(await sfCard.isVisible().catch(() => false));
            await page.locator('button[title="مسح البحث"]').first().click();
            await sleep(100);
            const restoredAfterClear = await sfCard.isVisible().catch(() => false);
            record('PLAYWRIGHT', 'P6',
              inputVal === noMatch && stillVisibleImmediately && hiddenAfterDebounce && restoredAfterClear,
              'SocialFeed debounces search filtering (250ms) while keeping input & clear instant',
              `inputOk=${inputVal === noMatch}, immediate=${stillVisibleImmediately}, hidden=${hiddenAfterDebounce}, restored=${restoredAfterClear}`);
          } else {
            record('PLAYWRIGHT', 'P6', false, 'SocialFeed search debounce', 'search input or post card not visible');
          }

          // P9a: Genuine pending debounced write flush on pagehide (in-place like toggle on p1Id keeps posts.length unchanged)
          const likeBtnP9 = page.getByTestId(`like-btn-${p1Id}`);
          let pagehideFlushResult = { ok: false, detail: 'like button not visible' };
          if (await likeBtnP9.isVisible().catch(() => false)) {
            await page.evaluate(() => localStorage.removeItem('socialcart_posts'));
            await likeBtnP9.click();
            const flushed = await page.evaluate(() => new Promise((resolve) => {
              requestAnimationFrame(() => requestAnimationFrame(() => {
                const before = localStorage.getItem('socialcart_posts');
                window.dispatchEvent(new Event('pagehide'));
                const after = localStorage.getItem('socialcart_posts');
                resolve({ beforeNull: before === null, afterSaved: Boolean(after) });
              }));
            }));
            pagehideFlushResult = {
              ok: flushed.beforeNull && flushed.afterSaved,
              detail: `beforeNull=${flushed.beforeNull}, afterSaved=${flushed.afterSaved}`
            };
          }

          // P7: Marketplace search debounce (250ms) + instant clear
          await page.getByTestId('nav-section-market').click({ timeout: 5000 });
          await sleep(250);
          await page.getByTestId('nav-tab-marketplace').click({ timeout: 5000 });
          await sleep(800);
          const mpSearch = page.getByTestId('market-search-input');
          const mpCard = page.getByTestId(`product-card-${pr1Id}`);
          if (await mpSearch.isVisible().catch(() => false) && await mpCard.isVisible().catch(() => false)) {
            const noMatch = `__nomatch_mp_${RUN_ID}__`;
            await mpSearch.fill(noMatch);
            const inputVal = await mpSearch.inputValue();
            const stillVisibleImmediately = await mpCard.isVisible().catch(() => false);
            await sleep(400);
            const hiddenAfterDebounce = !(await mpCard.isVisible().catch(() => false));
            await page.locator('button[title="مسح البحث"]').first().click();
            await sleep(100);
            const restoredAfterClear = await mpCard.isVisible().catch(() => false);
            record('PLAYWRIGHT', 'P7',
              inputVal === noMatch && stillVisibleImmediately && hiddenAfterDebounce && restoredAfterClear,
              'Marketplace debounces search filtering (250ms) while keeping input & clear instant',
              `inputOk=${inputVal === noMatch}, immediate=${stillVisibleImmediately}, hidden=${hiddenAfterDebounce}, restored=${restoredAfterClear}`);
          } else {
            record('PLAYWRIGHT', 'P7', false, 'Marketplace search debounce', 'search input or product card not visible');
          }

          // P8: MessagesHub search debounce (200ms) + instant clear
          const convDebounceId = uuid('conv');
          createdConvIds.push(convDebounceId);
          const convDebounceRes = await api('POST', '/api/conversations', {
            id: convDebounceId,
            participantId: userA.user.id,
            type: 'social',
            messages: [{ id: uuid('msg_init'), text: `Debounce conv ${RUN_ID}` }]
          }, { Cookie: userB.cookie });
          const actualConvId = convDebounceRes.json?.id || convDebounceId;
          if (!createdConvIds.includes(actualConvId)) createdConvIds.push(actualConvId);
          await page.getByTestId('nav-section-social').click({ timeout: 5000 });
          await sleep(250);
          await page.getByTestId('nav-tab-social-messages').click({ timeout: 5000 });
          const mhSearch = page.getByTestId('messages-search-social');
          const mhCard = page.getByTestId(`conv-card-${actualConvId}`);
          await mhSearch.waitFor({ state: 'visible', timeout: 5000 }).catch(() => {});
          await mhCard.waitFor({ state: 'visible', timeout: 6000 }).catch(() => {});
          const mhSearchVis = await mhSearch.isVisible().catch(() => false);
          const mhCardVis = await mhCard.isVisible().catch(() => false);
          if (mhSearchVis && mhCardVis) {
            const noMatch = `__nomatch_mh_${RUN_ID}__`;
            await mhSearch.fill(noMatch);
            const inputVal = await mhSearch.inputValue();
            const stillVisibleImmediately = await mhCard.isVisible().catch(() => false);
            await sleep(350);
            const hiddenAfterDebounce = !(await mhCard.isVisible().catch(() => false));
            await page.locator('button[title="مسح البحث"]').first().click();
            await sleep(100);
            const restoredAfterClear = await mhCard.isVisible().catch(() => false);
            record('PLAYWRIGHT', 'P8',
              inputVal === noMatch && stillVisibleImmediately && hiddenAfterDebounce && restoredAfterClear,
              'MessagesHub debounces search filtering (200ms + useMemo) while keeping input & clear instant',
              `inputOk=${inputVal === noMatch}, immediate=${stillVisibleImmediately}, hidden=${hiddenAfterDebounce}, restored=${restoredAfterClear}`);
          } else {
            record('PLAYWRIGHT', 'P8', false, 'MessagesHub search debounce', `searchVis=${mhSearchVis}, cardVis=${mhCardVis}, createStatus=${convDebounceRes.status}, actualId=${actualConvId}`);
          }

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
              record('PLAYWRIGHT', 'P5', false, 'LogoutConfirmModal double-click', 'confirm button not visible');
            }
          } else {
            record('PLAYWRIGHT', 'P5', false, 'LogoutConfirmModal double-click', 'logout button not visible');
          }

          // P9: Verify genuine pagehide debounce flush AND post-logout timer cleanup preventing guest bleed
          await sleep(350);
          const guestAfterLogout = await page.evaluate(() => ({
            loggedIn: localStorage.getItem('socialcart_logged_in'),
            user: localStorage.getItem('socialcart_user'),
            guestConvs: localStorage.getItem('socialcart_conversations_guest')
          }));
          const noGuestBleed = !guestAfterLogout.guestConvs || (!guestAfterLogout.guestConvs.includes(actualConvId) && !guestAfterLogout.guestConvs.includes(convDebounceId));
          record('PLAYWRIGHT', 'P9',
            pagehideFlushResult.ok &&
            guestAfterLogout.loggedIn === 'false' && !guestAfterLogout.user && noGuestBleed,
            'pagehide flushes pending debounced write and logout cancels timers without leaking into guest storage',
            `flush=(${pagehideFlushResult.detail}), loggedIn=${guestAfterLogout.loggedIn}, noGuestBleed=${noGuestBleed}`);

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
// SUITE: suite_pagination_e2e
// ============================================================================
async function suite_pagination_e2e(__suiteExit) {
  const PORT = Number(process.env.TEST_PG_E2E_PORT) || 3199;
  const BASE = `http://localhost:${PORT}`;
  const TEST_SECRET = `pg_e2e_secret_${crypto.randomBytes(12).toString('hex')}`;
  const SESSION_SECRET = crypto.randomBytes(32).toString('hex');
  const TMP_DATA = fs.mkdtempSync(path.join(os.tmpdir(), 'sc-pg-e2e-'));
  const results = [];
  let serverProc = null;
  let browser = null;

  const record = (id, ok, name, detail = '') => {
    results.push({ id, ok, name, detail });
    console.log(`${ok ? '✅ [PASS]' : '❌ [FAIL]'} ${id} ${name}${detail ? ` — ${detail}` : ''}`);
  };

  const resolveExecutablePath = () => {
    if (process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH) return process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH;
    try {
      const def = chromium.executablePath();
      if (def && fs.existsSync(def)) return undefined;
    } catch {}
    for (const c of ['/ms-playwright/chrome-headless-shell-linux64/chrome-headless-shell', '/usr/bin/chromium', '/usr/bin/chromium-browser', '/usr/bin/google-chrome']) {
      if (fs.existsSync(c)) return c;
    }
    return undefined;
  };

  const extractNamedCookies = (res) => {
    const raw = typeof res.headers.getSetCookie === 'function'
      ? res.headers.getSetCookie()
      : (res.headers.get('set-cookie') ? [res.headers.get('set-cookie')] : []);
    return raw
      .map(c => {
        const pair = c.split(';')[0];
        const eq = pair.indexOf('=');
        return eq > 0 ? { name: pair.slice(0, eq).trim(), value: pair.slice(eq + 1).trim(), url: BASE } : null;
      })
      .filter(Boolean);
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
        COOKIE_SAMESITE: 'lax',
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

  const createUser = async (tag) => {
    const res = await fetch(`${BASE}/api/users`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-live-test-secret': TEST_SECRET },
      body: JSON.stringify({
        displayName: `E2E ${tag}`,
        username: `e2e_${tag}`,
        email: `e2e_${tag}@example.com`,
        password: 'StrongPassword#123',
      }),
    });
    const json = await res.json();
    if (!res.ok) throw new Error(`Create user ${tag} failed: ${res.status}`);
    return { user: json.user || json, cookies: [] };
  };

  const loginUserApi = async (username) => {
    const res = await fetch(`${BASE}/api/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-live-test-secret': TEST_SECRET },
      body: JSON.stringify({ identifier: username, password: 'StrongPassword#123' }),
    });
    if (!res.ok) throw new Error(`Login failed for ${username}: ${res.status} ${await res.text()}`);
    const cookies = extractNamedCookies(res);
    if (!cookies.some(c => c.name === 'sc_session')) throw new Error(`Missing sc_session for ${username}`);
    return cookies;
  };

  try {
    for (const f of ['users.json', 'posts.json', 'products.json', 'orders.json', 'conversations.json', 'revoked_users.json', 'sessions.json', 'revoked_tokens.json']) {
      fs.writeFileSync(path.join(TMP_DATA, f), '[]');
    }
    fs.writeFileSync(path.join(TMP_DATA, 'carts.json'), '{}');

    await startServer();
    const seller = await createUser('seller');
    const buyer = await createUser('buyer');
    const other = await createUser('other');

    await stopServer();

    const baseMs = Date.UTC(2026, 1, 1, 12, 0, 0);
    const isoAt = (min) => new Date(baseMs + min * 60_000).toISOString();

    const posts = Array.from({ length: 25 }, (_, i) => {
      const n = i + 1;
      return {
        id: `post_e2e_${String(n).padStart(2, '0')}`,
        authorId: buyer.user.id,
        userId: buyer.user.id,
        authorUsername: buyer.user.username,
        authorDisplayName: buyer.user.displayName,
        authorAvatar: '',
        title: n === 1 ? 'OLDER_PAGE2_POST_MARKER' : `E2E Post ${n}`,
        description: `Desc ${n}`,
        tags: n === 1 ? ['tag_from_page2'] : ['general'],
        createdAt: isoAt(n),
        likes: [],
        comments: n === 25
          ? Array.from({ length: 3 }, (__, c) => ({
              id: `c_e2e_${c + 1}`,
              authorId: other.user.id,
              authorUsername: other.user.username,
              text: `C${c + 1}`,
              createdAt: isoAt(100 + c),
            }))
          : [],
      };
    });
    fs.writeFileSync(path.join(TMP_DATA, 'posts.json'), JSON.stringify(posts, null, 2));

    const products = Array.from({ length: 25 }, (_, i) => {
      const n = i + 1;
      return {
        id: `prod_e2e_${String(n).padStart(2, '0')}`,
        sellerId: buyer.user.id,
        sellerUsername: buyer.user.username,
        seller: { id: buyer.user.id, username: buyer.user.username, displayName: buyer.user.displayName, rating: 0, reviewsCount: 0 },
        title: n === 1
          ? 'OLDER_PAGE2_PRODUCT_MARKER'
          : (n === 3 ? 'OLD_UNRATED_PRODUCT_SEARCH_MARKER' : `E2E Product ${n}`),
        description: `Prod Desc ${n}`,
        category: 'templates',
        price: 10 + n,
        salesCount: n,
        rating: n === 2 ? 4.8 : 0,
        reviewsCount: n === 2 ? 12 : 0,
        reviews: [],
        createdAt: isoAt(n),
      };
    });
    products[0].sellerId = seller.user.id;
    products[0].sellerUsername = seller.user.username;
    products[0].seller = { id: seller.user.id, username: seller.user.username, displayName: seller.user.displayName, rating: 0, reviewsCount: 0 };
    fs.writeFileSync(path.join(TMP_DATA, 'products.json'), JSON.stringify(products, null, 2));

    const orders = [
      ...Array.from({ length: 22 }, (_, i) => ({
        id: `ord_e2e_sale_${i + 1}`,
        buyerId: other.user.id,
        sellerId: buyer.user.id,
        productId: 'prod_e2e_25',
        productTitle: 'Sale Item',
        quantity: 1,
        unitPrice: 20,
        totalPaid: 20,
        status: 'completed',
        purchasedAt: isoAt(500 + i),
      })),
      {
        id: 'ord_e2e_buy_01',
        buyerId: buyer.user.id,
        sellerId: seller.user.id,
        productId: 'prod_e2e_01',
        productTitle: 'OLDER_PAGE2_PRODUCT_MARKER',
        quantity: 1,
        unitPrice: 11,
        totalPaid: 11,
        status: 'completed',
        hasRatedSeller: false,
        purchasedAt: isoAt(10),
      },
      {
        id: 'ord_e2e_buy_02',
        buyerId: buyer.user.id,
        sellerId: seller.user.id,
        productId: 'prod_e2e_01',
        productTitle: 'OLDER_PAGE2_PRODUCT_MARKER_ROLLBACK',
        quantity: 1,
        unitPrice: 12,
        totalPaid: 12,
        status: 'completed',
        hasRatedSeller: false,
        purchasedAt: isoAt(5),
      },
      ...Array.from({ length: 20 }, (_, i) => ({
        id: `ord_e2e_buy_recent_${i + 1}`,
        buyerId: buyer.user.id,
        sellerId: seller.user.id,
        productId: 'prod_e2e_25',
        productTitle: `Recent Purchase ${i + 1}`,
        quantity: 1,
        unitPrice: 5,
        totalPaid: 5,
        status: 'completed',
        hasRatedSeller: true,
        purchasedAt: isoAt(400 + i),
      })),
      {
        id: 'ord_e2e_buy_oldest',
        buyerId: buyer.user.id,
        sellerId: seller.user.id,
        productId: 'prod_e2e_01',
        productTitle: 'OLDER_PAGE2_ORDER_SEARCH_MARKER',
        quantity: 1,
        unitPrice: 15,
        totalPaid: 15,
        status: 'completed',
        hasRatedSeller: false,
        purchasedAt: isoAt(1),
      },
    ];
    fs.writeFileSync(path.join(TMP_DATA, 'orders.json'), JSON.stringify(orders, null, 2));

    const conversations = Array.from({ length: 25 }, (_, i) => {
      const n = i + 1;
      const isUnreadSocialP2 = n === 1;
      return {
        id: `conv_e2e_${String(n).padStart(2, '0')}`,
        type: 'social',
        creatorId: isUnreadSocialP2 ? seller.user.id : buyer.user.id,
        creatorUsername: isUnreadSocialP2 ? seller.user.username : buyer.user.username,
        participantId: isUnreadSocialP2 ? buyer.user.id : other.user.id,
        participantUsername: isUnreadSocialP2 ? buyer.user.username : other.user.username,
        lastMessage: isUnreadSocialP2 ? 'OLDER_PAGE2_CONV_MARKER' : `Chat ${n}`,
        lastMessageTime: isoAt(n),
        unreadCount: isUnreadSocialP2 ? 3 : 0,
        lastSenderId: isUnreadSocialP2 ? seller.user.id : buyer.user.id,
        messages: isUnreadSocialP2
          ? [
              { id: 'me_1_old', senderId: seller.user.id, text: 'SECRET_OLD_INNER_MSG', createdAt: isoAt(0) },
              { id: 'me_1', senderId: seller.user.id, text: 'OLDER_PAGE2_CONV_MARKER', createdAt: isoAt(n) },
            ]
          : [{ id: `me_${n}`, senderId: buyer.user.id, text: `Msg ${n}`, createdAt: isoAt(n), readByIds: [other.user.id] }],
      };
    });
    fs.writeFileSync(path.join(TMP_DATA, 'conversations.json'), JSON.stringify(conversations, null, 2));

    await startServer();
    buyer.cookies = await loginUserApi('e2e_buyer');
    other.cookies = await loginUserApi('e2e_other');
    browser = await chromium.launch({ headless: true, executablePath: resolveExecutablePath() });

    const context = await browser.newContext({ viewport: { width: 1280, height: 900 }, acceptDownloads: true });
    await context.addCookies(buyer.cookies);
    await context.addInitScript((u) => {
      if (!sessionStorage.getItem('__pg_e2e_seeded')) {
        sessionStorage.setItem('__pg_e2e_seeded', '1');
        localStorage.setItem('socialcart_user', JSON.stringify(u));
        localStorage.setItem('socialcart_logged_in', 'true');
      }
    }, buyer.user);
    const page = await context.newPage();
    await page.goto(BASE, { waitUntil: 'domcontentloaded' });

    // PG-E01: SocialFeed shows serverTags, loads page 2, survives >8s polling (isPartialPage)
    const meStatus = await page.evaluate(() => fetch('/api/auth/me', { credentials: 'include' }).then(r => r.status).catch(() => -1));
    let tagVisible = false;
    try {
      await page.locator('button', { hasText: 'tag_from_page2' }).first().waitFor({ timeout: 10000 });
      tagVisible = true;
    } catch {}
    const loadMorePostsBtn = page.locator('[data-testid="load-more-posts"]');
    await loadMorePostsBtn.waitFor({ timeout: 10000 });
    await loadMorePostsBtn.click();
    await page.getByText('OLDER_PAGE2_POST_MARKER').waitFor({ timeout: 10000 });
    await page.waitForTimeout(8500);
    const survivedPollPosts = await page.getByText('OLDER_PAGE2_POST_MARKER').isVisible();
    const btnsDump = tagVisible ? '' : await page.evaluate(() => Array.from(document.querySelectorAll('button')).map(b => b.textContent?.trim()).filter(Boolean).slice(0, 20).join('|'));
    record('PG-E01', tagVisible && survivedPollPosts, 'SocialFeed shows serverTags, loads page 2, and survives polling', `me=${meStatus} tag=${tagVisible} survived=${survivedPollPosts}${btnsDump ? ` btns=${btnsDump}` : ''}`);

    // PG-E02: Marketplace loads page 2 products and survives >8s polling
    await page.locator('[data-testid="nav-section-market"]').click();
    await page.locator('[data-testid="nav-tab-marketplace"]').click();
    const loadMoreProdsBtn = page.locator('[data-testid="load-more-products"]');
    await loadMoreProdsBtn.waitFor({ timeout: 10000 });
    await loadMoreProdsBtn.click();
    await page.getByText('OLDER_PAGE2_PRODUCT_MARKER').waitFor({ timeout: 10000 });
    await page.waitForTimeout(8500);
    const survivedPollProds = await page.getByText('OLDER_PAGE2_PRODUCT_MARKER').isVisible();
    record('PG-E02', survivedPollProds, 'Marketplace loads page 2 products and survives polling');

    // PG-E03: PurchasesView shows buyer orders (role=buyer) & atomic rating for off-page-1 product
    await page.goto(BASE, { waitUntil: 'domcontentloaded' });
    await page.locator('[data-testid="nav-section-market"]').click();
    await page.locator('[data-testid="nav-tab-purchases"]').click();
    await page.locator('[data-testid="load-more-orders"]').waitFor({ timeout: 10000 });
    await page.locator('[data-testid="load-more-orders"]').click();
    await page.locator('[data-testid="order-card-ord_e2e_buy_01"]').waitFor({ timeout: 10000 });
    await page.locator('[data-testid="order-rate-ord_e2e_buy_01"]').click();
    await page.locator('[data-testid="review-star-5"]').click();
    await page.locator('[data-testid="review-comment-input"]').fill('Great off-page-1 product!');
    await page.locator('[data-testid="review-submit-btn"]').click();
    await page.locator('[data-testid="review-submitted-success"]').waitFor({ timeout: 10000 });
    await page.reload({ waitUntil: 'domcontentloaded' });
    await page.locator('[data-testid="nav-section-market"]').click();
    await page.locator('[data-testid="nav-tab-purchases"]').click();
    await page.locator('[data-testid="load-more-orders"]').waitFor({ timeout: 10000 });
    await page.locator('[data-testid="load-more-orders"]').click();
    await page.locator('[data-testid="order-card-ord_e2e_buy_01"]').waitFor({ timeout: 10000 });
    const rateDisabledAfterReload = await page.locator('[data-testid="order-rate-ord_e2e_buy_01"]').isDisabled();
    record('PG-E03', rateDisabledAfterReload, 'PurchasesView shows buyer orders (role=buyer) and atomically rates product not on page 1');

    // PG-E04: Explicit 409 from review endpoint rolls back optimistic order state in UI
    await page.route('**/api/products/*/reviews', async route => {
      if (route.request().method() === 'POST') {
        await route.fulfill({ status: 409, contentType: 'application/json', body: JSON.stringify({ error: 'ALREADY_RATED', message: 'already rated' }) });
        return;
      }
      await route.continue();
    });
    await page.locator('[data-testid="order-rate-ord_e2e_buy_02"]').click();
    await page.locator('[data-testid="review-star-4"]').click();
    await page.locator('[data-testid="review-submit-btn"]').click();
    await page.waitForTimeout(800);
    await page.unroute('**/api/products/*/reviews');
    const rollbackBtn = page.locator('[data-testid="order-rate-ord_e2e_buy_02"]');
    const reviewModal = page.locator('[data-testid="review-modal"]');
    if (await reviewModal.isVisible().catch(() => false)) {
      await reviewModal.locator('button').first().click();
      await reviewModal.waitFor({ state: 'hidden', timeout: 5000 }).catch(() => {});
    }
    const rolledBackEnabled = await rollbackBtn.isEnabled();
    record('PG-E04', rolledBackEnabled, 'PurchasesView rolls back optimistic rating state when server responds 409');

    // PG-E05: MessagesHub counts page-2 unread sender, loads older conversations, and clears badge on mark-all-read
    await page.locator('[data-testid="nav-section-social"]').click();
    const socialBadge = page.locator('[data-testid="nav-unread-social-badge"]');
    await socialBadge.waitFor({ timeout: 10000 });
    const badgeBefore = (await socialBadge.textContent() || '').trim();
    await page.locator('[data-testid="nav-tab-social-messages"]').click();
    await page.locator('[data-testid="load-more-conversations"]').click();
    await page.getByText('OLDER_PAGE2_CONV_MARKER').waitFor({ timeout: 10000 });
    await page.locator('[data-testid="messages-mark-all-read-social"]').click();
    await page.waitForTimeout(500);
    const badgeAfterCount = await socialBadge.count();
    record('PG-E05', badgeBefore === '1' && badgeAfterCount === 0, 'MessagesHub counts page-2 unread sender, loads older conversations, and clears badge on mark-all-read', `before=${badgeBefore} afterCount=${badgeAfterCount}`);

    // PG-E06: ProfileView backup downloads full server records beyond page 1 with commentsCount
    await page.locator('[data-testid="nav-tab-profile"]').click();
    await page.getByRole('button', { name: /الأمان وكلمة المرور/ }).first().click();
    await page.getByRole('button', { name: /حذف الحساب نهائياً/ }).first().click();
    const dlPromise1 = page.waitForEvent('download', { timeout: 15000 });
    await page.locator('[data-testid="delete-account-backup-btn"]').click();
    const dl1 = await dlPromise1;
    const backup = JSON.parse(fs.readFileSync(await dl1.path(), 'utf8'));
    const hasCommentsCount = Array.isArray(backup.posts) && backup.posts.some(p => p.title === 'E2E Post 25' && p.commentsCount === 3);
    record(
      'PG-E06',
      Array.isArray(backup.posts) && backup.posts.length === 25 &&
        Array.isArray(backup.products) && backup.products.length === 24 &&
        Array.isArray(backup.orders) && backup.orders.length === 45 &&
        hasCommentsCount,
      'ProfileView backup downloads full server records beyond page 1 with commentsCount',
      `posts=${backup.posts?.length} products=${backup.products?.length} orders=${backup.orders?.length} cmtCnt=${hasCommentsCount}`
    );

    // PG-E07: Fresh user session resets/isolates unread badge state
    const otherCtx = await browser.newContext({ viewport: { width: 1280, height: 900 } });
    await otherCtx.addCookies(other.cookies);
    await otherCtx.addInitScript((u) => {
      if (!sessionStorage.getItem('__pg_e2e_seeded')) {
        sessionStorage.setItem('__pg_e2e_seeded', '1');
        localStorage.setItem('socialcart_user', JSON.stringify(u));
        localStorage.setItem('socialcart_logged_in', 'true');
      }
    }, other.user);
    const otherPage = await otherCtx.newPage();
    await otherPage.goto(BASE, { waitUntil: 'domcontentloaded' });
    await otherPage.locator('[data-testid="nav-section-social"]').click();
    const otherBadgeCount = await otherPage.locator('[data-testid="nav-unread-social-badge"]').count();
    record('PG-E07', otherBadgeCount === 0, 'Other user session has isolated/reset unread badge state');
    await otherCtx.close();

    // PG-E08..PG-E13: Server-Side Search E2E (fresh page 1 without clicking Load More)
    const searchCtx = await browser.newContext({ viewport: { width: 1280, height: 900 } });
    await searchCtx.addCookies(buyer.cookies);
    await searchCtx.addInitScript((u) => {
      if (!sessionStorage.getItem('__pg_e2e_search_seeded')) {
        sessionStorage.setItem('__pg_e2e_search_seeded', '1');
        localStorage.setItem('socialcart_user', JSON.stringify(u));
        localStorage.setItem('socialcart_logged_in', 'true');
      }
    }, buyer.user);
    const sp = await searchCtx.newPage();
    await sp.goto(BASE, { waitUntil: 'domcontentloaded' });

    // PG-E08: SocialFeed finds off-page-1 post via server search, survives >8s polling, keeps serverTags, and clears cleanly
    const postSearchInput = sp.locator('[data-testid="social-search-input"]');
    await postSearchInput.waitFor({ timeout: 10000 });
    await postSearchInput.fill('OLDER_PAGE2_POST_MARKER');
    await sp.getByText('OLDER_PAGE2_POST_MARKER').first().waitFor({ timeout: 10000 });
    await sp.waitForTimeout(8500);
    const postSearchSurvived = await sp.getByText('OLDER_PAGE2_POST_MARKER').first().isVisible();
    const postSearchNoLeak = (await sp.getByText('E2E Post 25').count()) === 0;
    const tagStillVisible = await sp.locator('button', { hasText: 'tag_from_page2' }).first().isVisible();
    await sp.locator('[data-testid="social-search-clear"]').click();
    await sp.getByText('E2E Post 25').first().waitFor({ timeout: 10000 });
    record('PG-E08', postSearchSurvived && postSearchNoLeak && tagStillVisible, 'SocialFeed searches off-page-1 post directly, survives polling without mixing, keeps serverTags, and clears');

    // PG-E09: Marketplace finds off-page-1 unrated product via server search without clicking Load More
    const marketCtx = await browser.newContext({ viewport: { width: 1280, height: 900 } });
    await marketCtx.addCookies(buyer.cookies);
    await marketCtx.addInitScript((u) => {
      if (!sessionStorage.getItem('__pg_e2e_market_seeded')) {
        sessionStorage.setItem('__pg_e2e_market_seeded', '1');
        localStorage.setItem('socialcart_user', JSON.stringify(u));
        localStorage.setItem('socialcart_logged_in', 'true');
      }
    }, buyer.user);
    const mp = await marketCtx.newPage();
    await mp.goto(BASE, { waitUntil: 'domcontentloaded' });
    await mp.locator('[data-testid="nav-section-market"]').click();
    await mp.locator('[data-testid="nav-tab-marketplace"]').click();
    const marketSearchInput = mp.locator('[data-testid="market-search-input"]');
    await marketSearchInput.waitFor({ timeout: 10000 });
    await mp.getByText('E2E Product 25').first().waitFor({ timeout: 10000 });
    const initiallyAbsent = (await mp.getByText('OLD_UNRATED_PRODUCT_SEARCH_MARKER').count()) === 0;
    const marketResPromise = mp.waitForResponse(
      r => r.url().includes('/api/products') && r.url().includes('OLD_UNRATED_PRODUCT_SEARCH_MARKER') && r.status() === 200,
      { timeout: 10000 }
    );
    await marketSearchInput.fill('OLD_UNRATED_PRODUCT_SEARCH_MARKER');
    await marketResPromise;
    await mp.getByText('OLD_UNRATED_PRODUCT_SEARCH_MARKER').first().waitFor({ timeout: 10000 });
    await mp.getByText('E2E Product 25').first().waitFor({ state: 'detached', timeout: 5000 }).catch(() => {});
    const marketNoLeak = (await mp.getByText('E2E Product 25').count()) === 0;
    await mp.locator('[data-testid="market-search-clear"]').click();
    await mp.getByText('E2E Product 25').first().waitFor({ timeout: 10000 });
    await marketCtx.close();
    record('PG-E09', initiallyAbsent && marketNoLeak, 'Marketplace searches off-page-1 unrated product directly from server without Load More and clears', `initAbsent=${initiallyAbsent} noLeak=${marketNoLeak}`);

    // PG-E10: MessagesHub finds off-page-1 conversation matching OLD inner message text (SECRET_OLD_INNER_MSG)
    await sp.locator('[data-testid="nav-section-social"]').click();
    await sp.locator('[data-testid="nav-tab-social-messages"]').click();
    const convSearchInput = sp.locator('[data-testid="messages-search-social"]');
    await convSearchInput.waitFor({ timeout: 10000 });
    await convSearchInput.fill('SECRET_OLD_INNER_MSG');
    await sp.locator('[data-testid="conv-card-conv_e2e_01"]').waitFor({ timeout: 10000 });
    record('PG-E10', true, 'MessagesHub searches off-page-1 conversation by old inner message text directly from server');

    // PG-E11: PurchasesView finds off-page-1 purchase via purchases-search-input & clears cleanly
    await sp.locator('[data-testid="nav-section-market"]').click();
    await sp.locator('[data-testid="nav-tab-purchases"]').click();
    const purSearchInput = sp.locator('[data-testid="purchases-search-input"]');
    await purSearchInput.waitFor({ timeout: 10000 });
    await purSearchInput.fill('OLDER_PAGE2_ORDER_SEARCH_MARKER');
    await sp.locator('[data-testid="order-card-ord_e2e_buy_oldest"]').waitFor({ timeout: 10000 });
    const purNoLeak = (await sp.locator('[data-testid="order-card-ord_e2e_buy_recent_20"]').count()) === 0;
    await sp.locator('[data-testid="purchases-search-clear"]').click();
    await sp.locator('[data-testid="order-card-ord_e2e_buy_recent_20"]').waitFor({ timeout: 10000 });
    record('PG-E11', purNoLeak, 'PurchasesView searches off-page-1 purchase directly from server and clears back to main list');

    // PG-E12: Server 500 error during search renders explicit error state (NOT empty results)
    await sp.route('**/api/orders*q=*', async route => {
      await route.fulfill({ status: 500, contentType: 'application/json', body: JSON.stringify({ error: 'INTERNAL_ERROR' }) });
    });
    await purSearchInput.fill('TRIGGER_ERROR_500');
    await sp.locator('[data-testid="purchases-search-error"]').waitFor({ timeout: 10000 });
    const errNotEmpty = (await sp.locator('[data-testid="purchases-search-empty"]').count()) === 0;
    await sp.unroute('**/api/orders*q=*');
    await sp.locator('[data-testid="purchases-search-clear"]').click();
    record('PG-E12', errNotEmpty, 'Search 500 error shows explicit error banner instead of false empty results');

    // PG-E13: Delayed stale search response is ignored so newer query wins
    await sp.locator('[data-testid="nav-section-social"]').click();
    await sp.locator('[data-testid="nav-tab-feed"]').click();
    await sp.route('**/api/posts*q=*', async route => {
      const url = route.request().url();
      if (url.includes('STALE_FIRST_QUERY')) {
        await new Promise(r => setTimeout(r, 900));
        await route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify({
            items: [{ id: 'stale_fake', userId: seller.user.id, author: seller.user, title: 'STALE_WRONG_RESULT', description: 'bad', media: [], likesCount: 0, likedByMe: false, sharesCount: 0, comments: [], createdAt: isoAt(1), tags: [] }],
            nextCursor: null,
            hasMore: false,
          })
        });
        return;
      }
      await route.continue();
    });
    await sp.locator('[data-testid="social-search-input"]').fill('STALE_FIRST_QUERY');
    await sp.waitForTimeout(350);
    await sp.locator('[data-testid="social-search-input"]').fill('OLDER_PAGE2_POST_MARKER');
    await sp.getByText('OLDER_PAGE2_POST_MARKER').first().waitFor({ timeout: 10000 });
    await sp.waitForTimeout(1000);
    const staleAbsent = (await sp.getByText('STALE_WRONG_RESULT').count()) === 0;
    const latestVisible = await sp.getByText('OLDER_PAGE2_POST_MARKER').first().isVisible();
    await sp.unroute('**/api/posts*q=*');
    record('PG-E13', staleAbsent && latestVisible, 'Delayed stale search response is ignored and latest query result stays rendered');

    // PG-E14: Switching tabs resets ghost search results so returning shows main feed with empty input
    const tabCtx = await browser.newContext({ viewport: { width: 1280, height: 900 } });
    await tabCtx.addCookies(buyer.cookies);
    await tabCtx.addInitScript((u) => {
      if (!sessionStorage.getItem('__pg_e2e_tab_seeded')) {
        sessionStorage.setItem('__pg_e2e_tab_seeded', '1');
        localStorage.setItem('socialcart_user', JSON.stringify(u));
        localStorage.setItem('socialcart_logged_in', 'true');
      }
    }, buyer.user);
    const tp = await tabCtx.newPage();
    await tp.goto(BASE, { waitUntil: 'domcontentloaded' });
    await tp.locator('[data-testid="social-search-input"]').waitFor({ timeout: 10000 });
    await tp.locator('[data-testid="social-search-input"]').fill('OLDER_PAGE2_POST_MARKER');
    await tp.getByText('OLDER_PAGE2_POST_MARKER').first().waitFor({ timeout: 10000 });
    const post25HiddenDuringSearch = (await tp.getByText('E2E Post 25').count()) === 0;
    await tp.locator('[data-testid="nav-section-market"]').click();
    await tp.locator('[data-testid="nav-tab-marketplace"]').click();
    await tp.locator('[data-testid="market-search-input"]').waitFor({ timeout: 8000 });
    await tp.locator('[data-testid="nav-section-social"]').click();
    await tp.locator('[data-testid="nav-tab-feed"]').click();
    const feedInputVal = await tp.locator('[data-testid="social-search-input"]').inputValue();
    await tp.getByText('E2E Post 25').first().waitFor({ timeout: 5000 }).catch(() => {});
    const markerCnt = await tp.getByText('OLDER_PAGE2_POST_MARKER').count();
    const post25Cnt = await tp.getByText('E2E Post 25').count();
    const mainFeedRestored = post25HiddenDuringSearch && markerCnt === 0 && post25Cnt > 0;
    await tabCtx.close();
    record('PG-E14', feedInputVal === '' && mainFeedRestored, 'Switching tabs clears previous search state instead of showing ghost filtered results', `input="${feedInputVal}" hiddenDuring=${post25HiddenDuringSearch} marker=${markerCnt} post25=${post25Cnt}`);

    // PG-E15: Clicking X clear then immediately clicking a hashtag pill triggers tag search without dropping it
    let tagRequested = false;
    await sp.route('**/api/posts*tag=*', async route => {
      tagRequested = true;
      await route.continue();
    });
    await sp.locator('[data-testid="social-search-input"]').fill('OLDER_PAGE2_POST_MARKER');
    await sp.getByText('OLDER_PAGE2_POST_MARKER').first().waitFor({ timeout: 10000 });
    await sp.locator('[data-testid="social-search-clear"]').click();
    const tagBtn = sp.locator('button', { hasText: 'general' }).first();
    await tagBtn.waitFor({ timeout: 5000 });
    await tagBtn.click();
    await sp.waitForTimeout(500);
    await sp.unroute('**/api/posts*tag=*');
    record('PG-E15', tagRequested, 'Clicking X clear then immediately clicking a hashtag pill emits tag search cleanly without race drop', `tagRequested=${tagRequested}`);

    // Reset back to default feed
    await sp.locator('[data-testid="social-search-reset"]').click().catch(() => {});
    await sp.waitForTimeout(300);

    // PG-E16: Load-more HTTP 500 during active search keeps page-1 results visible with compact inline error banner
    await sp.route('**/api/posts*q=*', async route => {
      const url = route.request().url();
      if (url.includes('INLINE_ERR_QUERY') && url.includes('cursor=')) {
        await route.fulfill({
          status: 500,
          contentType: 'application/json',
          body: JSON.stringify({ error: 'LOAD_MORE_FAIL' })
        });
        return;
      }
      if (url.includes('INLINE_ERR_QUERY')) {
        await route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify({
            items: [{ id: 'p_err_1', userId: seller.user.id, author: seller.user, title: 'INLINE_PAGE1_VISIBLE_POST', description: 'page1 ok', media: [], likesCount: 0, likedByMe: false, sharesCount: 0, comments: [], createdAt: isoAt(1), tags: [] }],
            nextCursor: 'fake_cursor_p2',
            hasMore: true,
          })
        });
        return;
      }
      await route.continue();
    });
    await sp.locator('[data-testid="social-search-input"]').fill('INLINE_ERR_QUERY');
    await sp.getByText('INLINE_PAGE1_VISIBLE_POST').first().waitFor({ timeout: 10000 });
    await sp.locator('[data-testid="load-more-posts"]').click();
    await sp.locator('[data-testid="social-search-inline-error"]').waitFor({ timeout: 8000 });
    const page1Kept = await sp.getByText('INLINE_PAGE1_VISIBLE_POST').first().isVisible();
    const inlineVisible = await sp.locator('[data-testid="social-search-inline-error"]').isVisible();
    const fullErrorAbsent = (await sp.locator('[data-testid="social-search-error"]').count()) === 0;
    await sp.unroute('**/api/posts*q=*');
    record('PG-E16', page1Kept && inlineVisible && fullErrorAbsent, 'Load-more search 500 keeps page-1 results visible and shows compact inline error banner');

    await searchCtx.close();
    await context.close();
  } finally {
    if (browser) await browser.close().catch(() => {});
    await stopServer();
    try { fs.rmSync(TMP_DATA, { recursive: true, force: true }); } catch {}
  }

  const failed = results.filter(r => !r.ok).length;
  console.log(`\nPAGINATION E2E SUMMARY: ${results.length - failed} PASS | ${failed} FAIL`);
  if (failed > 0) __suiteExit(1);
}

__runAll('PLAYWRIGHT E2E TESTS', [
  ['social-e2e', suite_social_e2e],
  ['auth-audit-e2e', suite_auth_audit_e2e],
  ['account-deletion-e2e', suite_account_deletion_e2e],
  ['image-e2e', suite_image_e2e],
  ['unicode-pw', suite_unicode_pw],
  ['idempotency-pw', suite_idempotency_pw],
  ['pagination-e2e', suite_pagination_e2e]
]);
