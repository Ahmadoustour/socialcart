<div align="center">
<img width="1200" height="475" alt="GHBanner" src="https://ai.google.dev/static/site-assets/images/share-ais-513315318.png" />
</div>

# Run and deploy your AI Studio app

> **⚠️ سياسة اختبارات إلزامية (Mandatory Test Policy — see `AGENTS.md`):**
> **يُمنع منعاً باتاً** إنشاء أي ملف اختبار خارج الملفات الثلاثة التالية داخل `tests/`:
> 1. `tests/mock-and-unit.mjs` — الاختبارات التجريبية والوحدات والمحاكيات (`npm run test:mock`)
> 2. `tests/real-api.mjs` — اختبارات الـ API والخادم الحقيقية (`npm run test:api`)
> 3. `tests/playwright-e2e.mjs` — اختبارات Playwright في المتصفح الحقيقي (`npm run test:e2e`)
>
> يفشل GitHub Actions تلقائياً عند كل `push` إذا وُجد أي ملف اختبار إضافي خارج هذه الملفات الثلاثة.

This contains everything you need to run your app locally.

View your app in AI Studio: https://ai.studio/apps/a5f2c5af-6e75-48d4-80c2-28ea8157985b

## Run Locally

**Prerequisites:**  Node.js


1. Install dependencies:
   `npm install`
2. Set the `GEMINI_API_KEY` in [.env.local](.env.local) to your Gemini API key
3. Run the app:
   `npm run dev`
