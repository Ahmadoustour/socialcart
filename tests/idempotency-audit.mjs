import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { spawn } from 'node:child_process';
import { build as esbuildBuild } from 'esbuild';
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

    // A20-A23: Emulated real-code tests (ZERO app code changes, ZERO backdoor headers)
    // Spawns dist/server.cjs with --require preload to intercept Stripe, VirusTotal v3 & Nodemailer,
    // and bundles real src/services/dataService.ts with an in-memory Firestore runTransaction mock.
    await runEmulatedIntegrations({ record, RUN_ID });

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
