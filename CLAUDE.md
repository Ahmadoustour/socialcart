# CLAUDE.md

**MANDATORY:** Read and obey `AGENTS.md` before creating or modifying any file.

- **STRICTLY FORBIDDEN** to create any test/spec file outside these exact 3 files:
  1. `tests/mock-and-unit.mjs` (unit, static wiring, spies & emulated integrations)
  2. `tests/real-api.mjs` (real HTTP/API, restart, rate-limit & prod server tests)
  3. `tests/playwright-e2e.mjs` (real Chromium Playwright E2E tests)
- Never add `skip()` calls or production backdoor headers.
- Run `npm run test:mock`, `npm run test:api`, and `npm run test:e2e` (all enforced in `.github/workflows/ci-e2e.yml`).
