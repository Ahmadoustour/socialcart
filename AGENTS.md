# AGENTS.md — Mandatory Repository Rules (Read Before Making Any Changes)

> **CRITICAL / قواعد إلزامية صارمة لكل مطور ووكيل ذكاء اصطناعي (AI)**

## 1. Strict 3-File Test Policy (سياسة ملفات الاختبار الثلاثة فقط)

This repository **STRICTLY ALLOWS EXACTLY 3 TEST FILES** inside `tests/`:

| # | File | Purpose | Command |
|---|------|---------|---------|
| 1 | `tests/mock-and-unit.mjs` | Unit tests, static wiring checks, runtime preload spies & emulated external integrations (Stripe, VirusTotal, Gmail SMTP, Firestore `runTransaction`) | `npm run test:mock` |
| 2 | `tests/real-api.mjs` | Real HTTP/API, server restart, rate-limit, proxy precedence & production-mode integration tests | `npm run test:api` |
| 3 | `tests/playwright-e2e.mjs` | Real Chromium Playwright E2E browser tests | `npm run test:e2e` |

### Forbidden Actions (ممنوع منعاً باتاً)
- **DO NOT** create any new test file inside `tests/` (only the 3 files above may exist).
- **DO NOT** create `*.test.*`, `*.spec.*`, or ad-hoc test scripts anywhere else in the repository (except temporary files outside the repo in `/tmp/` that are never committed).
- **DO NOT** add `skip()` calls or silently bypass any test assertion. Missing UI elements or failed checks must **FAIL loudly**.
- **DO NOT** add backdoor test headers or mock branches into production application code (`server.ts`, `serverAuthSecurity.ts`, `src/`). Use Node preload spies or `esbuild` virtual stubs strictly inside `tests/mock-and-unit.mjs`.
- **DO NOT** remove or weaken the CI guard step in `.github/workflows/ci-e2e.yml`.

### Where to Add New Tests
- Pure function, validation, static wiring, or mocked external-service test → append to **`tests/mock-and-unit.mjs`**.
- Real Express HTTP/API, auth, persistence, rate-limit, or restart test → append to **`tests/real-api.mjs`**.
- Real browser UI/DOM/Playwright E2E test → append to **`tests/playwright-e2e.mjs`**.

> ⚠️ CI automatically enforces this rule on every `push` and `pull_request` and **fails the build** if any extra test file is detected.

---

## الملخص بالعربية (إلزامي قبل تعديل أي ملف)
- **يُمنع منعاً باتاً** إنشاء أي ملف اختبار خارج الملفات الثلاثة التالية داخل `tests/`:
  1. `tests/mock-and-unit.mjs` (الاختبارات التجريبية والوحدات والمحاكيات).
  2. `tests/real-api.mjs` (اختبارات الـ API والخادم الحقيقية).
  3. `tests/playwright-e2e.mjs` (اختبارات Playwright في المتصفح الحقيقي).
- أي اختبار جديد يُضاف **داخل الملف المناسب من الثلاثة فقط**.
- يُمنع إضافة أي `skip()` صامت أو أي ترويسات خلفية/محاكاة داخل كود التطبيق نفسه.
- يفحص GitHub Actions هذا الشرط تلقائياً عند كل `push` ويُفشل البناء إذا وُجد أي ملف اختبار إضافي.
