# GitHub Copilot Instructions

**MANDATORY:** Read `AGENTS.md` before editing or adding any file.

- **STRICTLY FORBIDDEN** to create any test/spec file outside these exact 3 files:
  1. `tests/mock-and-unit.mjs` — Unit, static wiring, spies & emulated integrations
  2. `tests/real-api.mjs` — Real HTTP/API, restart, rate-limit & production server tests
  3. `tests/playwright-e2e.mjs` — Real Chromium Playwright E2E tests
- Never add `skip()` calls or mock/backdoor headers in production code.
- CI enforces this policy automatically on every `push` and `pull_request`.
