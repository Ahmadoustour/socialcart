import { chromium } from 'playwright';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

const PORT = Number(process.env.PORT) || 3000;
const BASE_URL = process.env.BASE_URL || `http://localhost:${PORT}`;
const START_SERVER = process.env.START_SERVER === '1';
const USERS_FILE = path.join(process.cwd(), 'data', 'users.json');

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

function assert(cond, msg) {
  if (!cond) {
    throw new Error(`ASSERTION FAILED: ${msg}`);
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
    errors.push(`[${label} pageerror] ${err.message}`);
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

async function registerUser(page, user, trackers) {
  trackers.createdUsernames.add(user.username.toLowerCase());
  trackers.createdEmails.add(user.email.toLowerCase());

  await page.getByRole('button', { name: /تسجيل الدخول/ }).first().click();
  await page.getByRole('button', { name: 'إنشاء حساب' }).first().click();

  await page.locator('input[placeholder*="عبد الله السعيد"]').fill(user.displayName);
  await page.locator('input[placeholder="abdullah_dev"]').fill(user.username);
  await page.locator('input[type="email"]').fill(user.email);
  const pwInputs = page.locator('input[placeholder="••••••••"]');
  await pwInputs.nth(0).fill(user.password);
  await pwInputs.nth(1).fill(user.password);

  await page.getByText('أنا لست برنامج روبوت').click();
  await page.getByText('تم التحقق بنجاح (أنت بشري)').waitFor({ timeout: 5000 });

  await page.getByRole('button', { name: /إنشاء الحساب وبدء التجربة/ }).click();
  await page.locator('button:has-text("منشور جديد")').first().waitFor({ timeout: 10000 });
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

  const ctxA = await browser.newContext({ viewport: { width: 1280, height: 900 } });
  const ctxB = await browser.newContext({ viewport: { width: 1280, height: 900 } });
  const ctxC = await browser.newContext({ viewport: { width: 1280, height: 900 } });

  const pageA = await ctxA.newPage();
  const pageB = await ctxB.newPage();
  const pageC = await ctxC.newPage();

  attachErrorListeners(pageA, 'Edge-CtxA', errors);
  attachErrorListeners(pageB, 'Edge-CtxB', errors);
  attachErrorListeners(pageC, 'Edge-CtxC', errors);

  try {
    await pageA.goto(BASE_URL, { waitUntil: 'networkidle' });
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
    await pageB.goto(BASE_URL, { waitUntil: 'networkidle' });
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
    await pageC.goto(BASE_URL, { waitUntil: 'networkidle' });
    await registerUser(pageC, userC, trackers);
    await pageC.locator(`[data-testid="like-btn-${post1Id}"]`).click();
    await pageC.waitForTimeout(600);
    assert((await getPostCountsFromDOM(pageC, post1Id)).likes === 1, 'Expected 1 like from C');

    // Account B registers, rapidly toggles like 4x (ends unliked), submits 5 rapid comments, deletes #3
    await registerUser(pageB, userB, trackers);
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
    assert(srvPost1.comments.length === 4, `Profile sync resurrected deleted comments (${srvPost1.comments.length})`);

    // Observe Context B across 8.5s poll window for zero flicker + updated author name
    const startSample = Date.now();
    while (Date.now() - startSample < 8500) {
      const counts = await getPostCountsFromDOM(pageB, post1Id);
      assert(counts.likes === 1 && counts.comments === 4, `Flicker detected: ${JSON.stringify(counts)}`);
      await pageB.waitForTimeout(300);
    }
    assert((await pageB.locator(`[data-post-id="${post1Id}"]`).innerText()).includes(updatedName), 'Updated author name did not sync to Context B');

    // Delete post2 on Account A -> verify Account B auto-removes it via poll
    await pageA.getByRole('button', { name: /منشوراتي/ }).first().click();
    await pageA.locator(`div.rounded-2xl:has-text("تحقق حذف ثاني ${runId}") button[title="حذف هذا المنشور"]`).first().click();
    await pageA.getByRole('button', { name: 'نعم، احذف نهائياً' }).click();
    await pageB.locator(`[data-post-id="${post2Id}"]`).waitFor({ state: 'detached', timeout: 11000 });

    // Delete post1 as well so Suite B starts cleanly without edge-case posts
    await pageA.locator(`div.rounded-2xl:has-text("تحقق تزامن أول ${runId}") button[title="حذف هذا المنشور"]`).first().click();
    await pageA.getByRole('button', { name: 'نعم، احذف نهائياً' }).click();
    await pageB.locator(`[data-post-id="${post1Id}"]`).waitFor({ state: 'detached', timeout: 11000 });
    trackers.createdPostIds.delete(post1Id);
    trackers.createdPostIds.delete(post2Id);

    console.log('Suite A passed!');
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

  // Step 1: 10 accounts each register and publish 10 posts
  for (let a = 0; a < ACCOUNTS_COUNT; a++) {
    const ctx = await browser.newContext({ viewport: { width: 1280, height: 900 } });
    const page = await ctx.newPage();
    attachErrorListeners(page, `Scale-Create-${a + 1}`, errors);
    try {
      await page.goto(BASE_URL, { waitUntil: 'networkidle' });
      await registerUser(page, accounts[a], trackers);
      for (let p = 0; p < POSTS_PER_ACCOUNT; p++) {
        const pid = await createPost(page, {
          title: `منشور_مقياس_${runId}_u${a + 1}_p${p + 1}`,
          description: `تفاصيل منشور رقم ${p + 1} للحساب رقم ${a + 1}.`,
          tags: `مقياس_${a + 1}`
        }, trackers);
        postIds.push(pid);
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
    const ctx = await browser.newContext({ viewport: { width: 1280, height: 900 } });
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
      // Login existing account
      await page.getByRole('button', { name: /تسجيل الدخول/ }).first().click();
      await page.locator('input[placeholder*="name@example.com"]').fill(accounts[a].username);
      await page.locator('input[placeholder="••••••••"]').first().fill(accounts[a].password);
      await page.getByText('أنا لست برنامج روبوت').click();
      await page.getByText('تم التحقق بنجاح (أنت بشري)').waitFor({ timeout: 5000 });
      await page.locator('form button[type="submit"]').click();
      await page.locator('button:has-text("منشور جديد")').first().waitFor({ timeout: 10000 });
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
      await page.waitForTimeout(400);
    } finally {
      await ctx.close();
    }
    console.log(`[Suite B] Account ${a + 1}/10 completed 100 likes + 100 comments`);
  }

  // Step 3: Fresh verifier account checks all 100 posts have 10 likes and 10 comments, and zero flicker over 8.5s
  const verifierUser = {
    displayName: `المدقق_العام_${runId}`,
    username: `e2e_verifier_${runId}`,
    email: `e2e_verifier_${runId}@example.com`,
    password: 'StrongPassword#123'
  };
  const ctxV = await browser.newContext({ viewport: { width: 1280, height: 900 } });
  const pageV = await ctxV.newPage();
  attachErrorListeners(pageV, 'Scale-Verifier', errors);
  try {
    await pageV.goto(BASE_URL, { waitUntil: 'networkidle' });
    await registerUser(pageV, verifierUser, trackers);

    for (const pid of postIds) {
      const counts = await getPostCountsFromDOM(pageV, pid);
      assert(counts.likes === 10, `Post ${pid} expected 10 likes in DOM, got ${counts.likes}`);
      assert(counts.comments === 10, `Post ${pid} expected 10 comments in DOM, got ${counts.comments}`);
    }

    // Anti-flicker 8.5s poll check across sample of posts
    const sampleIds = [postIds[0], postIds[Math.floor(postIds.length / 2)], postIds[postIds.length - 1]];
    const startPoll = Date.now();
    while (Date.now() - startPoll < 8500) {
      for (const pid of sampleIds) {
        const counts = await getPostCountsFromDOM(pageV, pid);
        assert(counts.likes === 10 && counts.comments === 10, `Flicker on ${pid}: ${JSON.stringify(counts)}`);
      }
      await pageV.waitForTimeout(400);
    }

    // Verify server JSON counts match 100%
    const srvPosts = await (await fetch(`${BASE_URL}/api/posts`)).json();
    for (const pid of postIds) {
      const sp = srvPosts.find(x => x.id === pid);
      assert(sp, `Post ${pid} missing on server`);
      assert(sp.likesCount === 10, `Server likesCount mismatch for ${pid}: ${sp.likesCount}`);
      assert((sp.comments || []).length === 10, `Server comments mismatch for ${pid}: ${(sp.comments || []).length}`);
    }
    console.log('Suite B passed: 100 posts, 1000 likes, 1000 comments verified with 0 flicker!');
  } finally {
    await ctxV.close();
  }
}

async function cleanupTestData(trackers) {
  console.log(`[Cleanup] Removing ${trackers.createdPostIds.size} test posts and ${trackers.createdUsernames.size} test accounts ONLY...`);
  for (const postId of trackers.createdPostIds) {
    try {
      await fetch(`${BASE_URL}/api/posts/${encodeURIComponent(postId)}`, { method: 'DELETE' });
    } catch {
      // ignore
    }
  }

  try {
    if (fs.existsSync(USERS_FILE)) {
      const raw = fs.readFileSync(USERS_FILE, 'utf8');
      const users = JSON.parse(raw);
      if (Array.isArray(users)) {
        const filtered = users.filter(u => {
          const uname = (u?.username || '').toLowerCase().trim();
          const email = (u?.email || '').toLowerCase().trim();
          return !trackers.createdUsernames.has(uname) && !trackers.createdEmails.has(email);
        });
        fs.writeFileSync(USERS_FILE, JSON.stringify(filtered, null, 2));
      }
    }
  } catch (err) {
    console.warn('[Cleanup] Users file cleanup warning:', err.message);
  }
  console.log('[Cleanup] Surgical test cleanup completed.');
}

async function main() {
  const runId = `${Date.now().toString().slice(-6)}`;
  const errors = [];
  const trackers = {
    createdPostIds: new Set(),
    createdUsernames: new Set(),
    createdEmails: new Set()
  };

  let serverProc = null;
  if (START_SERVER) {
    const distServer = path.join(process.cwd(), 'dist', 'server.cjs');
    const cmd = fs.existsSync(distServer) ? 'node' : 'npx';
    const args = fs.existsSync(distServer) ? [distServer] : ['tsx', 'server.ts'];
    console.log(`[Server] Starting isolated server via ${cmd} ${args.join(' ')} on port ${PORT}...`);
    serverProc = spawn(cmd, args, {
      env: { ...process.env, PORT: String(PORT), NODE_ENV: fs.existsSync(distServer) ? 'production' : 'development' },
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
    await runEdgeCaseSuite(browser, trackers, errors, runId);
    await runScale10x10x10Suite(browser, trackers, errors, runId);
    assert(errors.length === 0, `Browser/API errors captured:\n${errors.join('\n')}`);
    console.log('ALL_E2E_SUITES_PASSED');
  } finally {
    await browser.close();
    await cleanupTestData(trackers);
    if (serverProc) {
      serverProc.kill('SIGTERM');
    }
  }
}

main().catch(err => {
  console.error('E2E_FAILED:', err);
  process.exit(1);
});
