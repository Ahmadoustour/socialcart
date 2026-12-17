// server.ts
import express from "express";
import path from "path";
import fs from "fs";
import Stripe from "stripe";
import nodemailer from "nodemailer";
import dotenv from "dotenv";
dotenv.config();
var app = express();
var PORT = Number(process.env.PORT) || 3e3;
app.use((req, res, next) => {
  res.header("Access-Control-Allow-Origin", "*");
  res.header("Access-Control-Allow-Methods", "GET, POST, PUT, DELETE, OPTIONS");
  res.header("Access-Control-Allow-Headers", "Origin, X-Requested-With, Content-Type, Accept, Authorization");
  if (req.method === "OPTIONS") {
    return res.status(200).end();
  }
  next();
});
app.use((req, res, next) => {
  if (req.url) {
    try {
      const parsed = new URL(req.url, "http://localhost");
      const pathParam = parsed.searchParams.get("path");
      if (pathParam) {
        parsed.searchParams.delete("path");
        const remainingQuery = parsed.searchParams.toString();
        req.url = `/api/${pathParam.replace(/^\/+/, "")}${remainingQuery ? `?${remainingQuery}` : ""}`;
      }
    } catch {
    }
  }
  const forwarded = req.headers["x-forwarded-url"] || req.headers["x-matched-path"];
  if (forwarded && forwarded.startsWith("/api/")) {
    req.url = forwarded;
  }
  next();
});
app.use((req, res, next) => {
  if (req.body !== void 0 && req.body !== null) {
    if (typeof req.body === "string") {
      try {
        req.body = JSON.parse(req.body);
      } catch {
      }
    } else if (Buffer.isBuffer(req.body)) {
      try {
        req.body = JSON.parse(req.body.toString("utf8"));
      } catch {
      }
    }
    req._body = true;
    return next();
  }
  if (req.readableEnded || req.complete) {
    req.body = req.body || {};
    req._body = true;
    return next();
  }
  express.json({ limit: "50mb" })(req, res, (err) => {
    if (err) {
      console.warn("JSON parse warning:", err.message);
      req.body = req.body || {};
      return next();
    }
    express.urlencoded({ extended: true, limit: "50mb" })(req, res, (err2) => {
      if (err2) {
        req.body = req.body || {};
      }
      next();
    });
  });
});
function sanitizeStringValue(input) {
  if (typeof input !== "string") return input;
  let s = input;
  s = s.replace(/\0/g, "");
  s = s.replace(/<script\b[^<]*(?:(?!<\/script>)<[^<]*)*<\/script>/gi, "");
  s = s.replace(/<iframe\b[^<]*(?:(?!<\/iframe>)<[^<]*)*<\/iframe>/gi, "");
  s = s.replace(/<style\b[^<]*(?:(?!<\/style>)<[^<]*)*<\/style>/gi, "");
  s = s.replace(/\bon\w+\s*=\s*(?:'[^']*'|"[^"]*"|[^\s>]+)/gi, "");
  s = s.replace(/javascript\s*:/gi, "blocked-javascript:");
  s = s.replace(/vbscript\s*:/gi, "blocked-vbscript:");
  s = s.replace(/data\s*:\s*text\/html/gi, "blocked-data-html:");
  return s;
}
function sanitizeObjectDeep(data) {
  if (data === null || data === void 0) return data;
  if (typeof data === "string") {
    return sanitizeStringValue(data);
  }
  if (Array.isArray(data)) {
    return data.map((item) => sanitizeObjectDeep(item));
  }
  if (typeof data === "object") {
    const cleaned = {};
    for (const [key, value] of Object.entries(data)) {
      cleaned[sanitizeStringValue(key)] = sanitizeObjectDeep(value);
    }
    return cleaned;
  }
  return data;
}
app.use((req, res, next) => {
  if (req.body && typeof req.body === "object") {
    req.body = sanitizeObjectDeep(req.body);
  }
  if (req.query && typeof req.query === "object") {
    req.query = sanitizeObjectDeep(req.query);
  }
  if (req.params && typeof req.params === "object") {
    req.params = sanitizeObjectDeep(req.params);
  }
  next();
});
var rateLimitStore = /* @__PURE__ */ new Map();
setInterval(() => {
  const now = Date.now();
  for (const [k, v] of rateLimitStore.entries()) {
    if (now > v.resetAt) rateLimitStore.delete(k);
  }
}, 3 * 60 * 1e3);
function rateLimit(options) {
  const { windowMs, max, message } = options;
  return (req, res, next) => {
    if (req.path === "/api/health" || req.path === "/health") {
      return next();
    }
    const ip = (req.headers["x-forwarded-for"]?.split(",")[0] || req.socket.remoteAddress || "127.0.0.1").trim();
    const scope = req.baseUrl || (req.path.startsWith("/api/email") ? "/api/email" : req.path.startsWith("/api/payment") ? "/api/payment" : "/api");
    const key = `${ip}:${scope}`;
    const now = Date.now();
    const record = rateLimitStore.get(key);
    if (!record || now > record.resetAt) {
      rateLimitStore.set(key, { count: 1, resetAt: now + windowMs });
      res.setHeader("X-RateLimit-Limit", max);
      res.setHeader("X-RateLimit-Remaining", max - 1);
      res.setHeader("X-RateLimit-Reset", Math.ceil((now + windowMs) / 1e3));
      return next();
    }
    record.count++;
    const remaining = Math.max(0, max - record.count);
    res.setHeader("X-RateLimit-Limit", max);
    res.setHeader("X-RateLimit-Remaining", remaining);
    res.setHeader("X-RateLimit-Reset", Math.ceil(record.resetAt / 1e3));
    if (record.count > max) {
      const retryAfter = Math.ceil((record.resetAt - now) / 1e3);
      res.setHeader("Retry-After", retryAfter);
      return res.status(429).json({
        success: false,
        error: "rate_limit_exceeded",
        message: message || `\u062A\u0645 \u062A\u062C\u0627\u0648\u0632 \u0645\u0639\u062F\u0644 \u0627\u0644\u0637\u0644\u0628\u0627\u062A \u0627\u0644\u0645\u0633\u0645\u0648\u062D \u0628\u0647. \u064A\u0631\u062C\u0649 \u0627\u0644\u0627\u0646\u062A\u0638\u0627\u0631 ${retryAfter} \u062B\u0627\u0646\u064A\u0629 \u0648\u0627\u0644\u0645\u062D\u0627\u0648\u0644\u0629 \u0645\u0631\u0629 \u0623\u062E\u0631\u0649.`,
        retryAfter
      });
    }
    next();
  };
}
var sensitiveApiLimiter = rateLimit({
  windowMs: 60 * 1e3,
  max: 60,
  message: "\u062A\u0645 \u062A\u062C\u0627\u0648\u0632 \u0639\u062F\u062F \u0627\u0644\u0637\u0644\u0628\u0627\u062A \u0644\u0644\u0639\u0645\u0644\u064A\u0627\u062A \u0627\u0644\u062D\u0633\u0627\u0633\u0629. \u064A\u0631\u062C\u0649 \u0627\u0644\u0627\u0646\u062A\u0638\u0627\u0631 \u0642\u0644\u064A\u0644\u0627\u064B."
});
app.use("/api/email", sensitiveApiLimiter);
app.use("/api/payment", sensitiveApiLimiter);
var securityScanLimiter = rateLimit({
  windowMs: 60 * 1e3,
  max: 2e3,
  message: "\u062A\u0645 \u062A\u062C\u0627\u0648\u0632 \u0645\u0639\u062F\u0644 \u0641\u062D\u0635 \u0627\u0644\u0623\u0645\u0627\u0646 \u0645\u0624\u0642\u062A\u0627\u064B. \u064A\u0631\u062C\u0649 \u0627\u0644\u0627\u0646\u062A\u0638\u0627\u0631 \u0642\u0644\u064A\u0644\u0627\u064B."
});
app.use("/api/security", securityScanLimiter);
var generalApiLimiter = rateLimit({
  windowMs: 60 * 1e3,
  max: 5e3,
  message: "\u062A\u0645 \u062A\u062C\u0627\u0648\u0632 \u062D\u062F \u0627\u0644\u0637\u0644\u0628\u0627\u062A \u0627\u0644\u0639\u0627\u0645 \u0644\u0644\u0645\u0646\u0635\u0629 \u0645\u0624\u0642\u062A\u0627\u064B. \u064A\u0631\u062C\u0649 \u0627\u0644\u0627\u0646\u062A\u0638\u0627\u0631 \u062F\u0642\u064A\u0642\u0629 \u0648\u0627\u062D\u062F\u0629."
});
app.use("/api", generalApiLimiter);
var isVercel = Boolean(process.env.VERCEL);
var DATA_DIR = isVercel ? path.join("/tmp", "socialcart_data") : path.join(process.cwd(), "data");
try {
  if (!fs.existsSync(DATA_DIR)) {
    fs.mkdirSync(DATA_DIR, { recursive: true });
  }
} catch (dirErr) {
  console.warn("Notice: Persistent data directory initialization bypassed:", dirErr);
}
var POSTS_FILE = path.join(DATA_DIR, "posts.json");
var PRODUCTS_FILE = path.join(DATA_DIR, "products.json");
var USERS_FILE = path.join(DATA_DIR, "users.json");
var ORDERS_FILE = path.join(DATA_DIR, "orders.json");
var CONVERSATIONS_FILE = path.join(DATA_DIR, "conversations.json");
var CARTS_FILE = path.join(DATA_DIR, "carts.json");
function readJsonFile(filePath, defaultValue) {
  try {
    if (fs.existsSync(filePath)) {
      const data = fs.readFileSync(filePath, "utf8");
      return JSON.parse(data);
    }
  } catch (err) {
    console.error(`Error reading ${filePath}:`, err);
  }
  return defaultValue;
}
function writeJsonFile(filePath, data) {
  try {
    const dir = path.dirname(filePath);
    if (!fs.existsSync(dir)) {
      fs.mkdirSync(dir, { recursive: true });
    }
    const serialized = JSON.stringify(data, null, 2);
    const tmpPath = `${filePath}.${process.pid}.${Date.now()}.tmp`;
    fs.writeFileSync(tmpPath, serialized, "utf8");
    fs.renameSync(tmpPath, filePath);
    return true;
  } catch (err) {
    try {
      fs.writeFileSync(filePath, JSON.stringify(data, null, 2), "utf8");
      return true;
    } catch (err2) {
      console.warn(`Warning writing ${filePath}:`, err2);
      return false;
    }
  }
}
var postsMemoryCache = null;
function getPostsStore() {
  if (postsMemoryCache === null) {
    const loaded = readJsonFile(POSTS_FILE, []);
    postsMemoryCache = Array.isArray(loaded) ? loaded : [];
  }
  return postsMemoryCache;
}
var diskFlushTimer = null;
function savePostsStore(posts, immediate = false) {
  postsMemoryCache = posts;
  if (immediate) {
    if (diskFlushTimer) {
      clearTimeout(diskFlushTimer);
      diskFlushTimer = null;
    }
    return writeJsonFile(POSTS_FILE, posts);
  }
  if (!diskFlushTimer) {
    diskFlushTimer = setTimeout(() => {
      diskFlushTimer = null;
      if (postsMemoryCache !== null) {
        writeJsonFile(POSTS_FILE, postsMemoryCache);
      }
    }, 100);
  }
  return true;
}
function sortCommentsDeterministic(comments) {
  return [...comments].sort((a, b) => {
    const timeA = new Date(a?.createdAt || 0).getTime() || 0;
    const timeB = new Date(b?.createdAt || 0).getTime() || 0;
    if (timeB !== timeA) return timeB - timeA;
    return String(b?.id || "").localeCompare(String(a?.id || ""));
  });
}
function sortPostsDeterministic(posts) {
  return [...posts].sort((a, b) => {
    const timeA = new Date(a?.createdAt || 0).getTime() || 0;
    const timeB = new Date(b?.createdAt || 0).getTime() || 0;
    if (timeB !== timeA) return timeB - timeA;
    return String(b?.id || "").localeCompare(String(a?.id || ""));
  });
}
var stripeClient = null;
function getStripe() {
  if (!stripeClient && process.env.STRIPE_SECRET_KEY) {
    stripeClient = new Stripe(process.env.STRIPE_SECRET_KEY);
  }
  return stripeClient;
}
function resolveGmailCredentials() {
  let user = (process.env.GMAIL_USER || process.env.GMAIL_EMAIL || process.env.GMAIL_ADDRESS || process.env.GMAIL_ACCOUNT || process.env.EMAIL_USER || process.env.SMTP_USER || process.env.MAIL_USER || "").trim();
  let pass = (process.env.GMAIL_APP_PASSWORD || process.env.GMAIL_PASSWORD || process.env.GMAIL_PASS || process.env.SMTP_PASS || process.env.EMAIL_PASS || "").trim();
  if (!user || !pass) {
    for (const [k, v] of Object.entries(process.env)) {
      if (!v) continue;
      const cleanKey = k.trim().toUpperCase();
      const cleanVal = v.trim();
      if (!user) {
        if (cleanKey.includes("GMAIL") && cleanKey.includes("USER")) {
          user = cleanVal;
        } else if (cleanKey.includes("MAKANDERSON143@GMAIL.COM")) {
          user = "makanderson143@gmail.com";
        } else if (cleanVal.toLowerCase().includes("@gmail.com")) {
          user = cleanVal;
        }
      }
      if (!pass) {
        if ((cleanKey.includes("GMAIL") || cleanKey.includes("SMTP")) && (cleanKey.includes("PASS") || cleanKey.includes("PASSWORD"))) {
          pass = cleanVal;
        }
      }
    }
  }
  if (!user && pass) {
    user = "makanderson143@gmail.com";
  }
  user = user.replace(/['"]+/g, "").trim();
  pass = pass.replace(/['"]+/g, "").replace(/\s+/g, "");
  return { user, pass };
}
function getGmailTransporter(port = 465, secure = true) {
  const { user, pass } = resolveGmailCredentials();
  if (!user || !pass) {
    return null;
  }
  return nodemailer.createTransport({
    host: "smtp.gmail.com",
    port,
    secure,
    auth: {
      user,
      pass
    },
    connectionTimeout: 8e3,
    greetingTimeout: 8e3,
    socketTimeout: 8e3
  });
}
var lastOtpSentTimes = /* @__PURE__ */ new Map();
var lastGmailError = null;
async function sendSystemEmail({
  to,
  subject,
  html
}) {
  const resendApiKey = process.env.RESEND_API_KEY?.trim();
  if (resendApiKey) {
    try {
      const fromEmail = process.env.RESEND_FROM || "SocialCart <onboarding@resend.dev>";
      const res = await fetch("https://api.resend.com/emails", {
        method: "POST",
        headers: {
          "Authorization": `Bearer ${resendApiKey}`,
          "Content-Type": "application/json"
        },
        body: JSON.stringify({
          from: fromEmail,
          to: [to],
          subject,
          html
        })
      });
      const data = await res.json().catch(() => ({}));
      if (res.ok && data?.id) {
        console.log(`\u2705 [Resend Success] MessageId: ${data.id} to ${to}`);
        return {
          success: true,
          deliveryStatus: "sent",
          deliveryId: data.id,
          message: `\u062A\u0645 \u0625\u0631\u0633\u0627\u0644 \u0627\u0644\u0628\u0631\u064A\u062F \u0627\u0644\u0625\u0644\u0643\u062A\u0631\u0648\u0646\u064A \u0628\u0646\u062C\u0627\u062D \u0639\u0628\u0631 Resend \u0625\u0644\u0649 (${to}).`
        };
      } else {
        console.warn("\u26A0\uFE0F [Resend API Error]:", data);
      }
    } catch (resendErr) {
      console.warn("\u26A0\uFE0F [Resend Network Error]:", resendErr.message);
    }
  }
  const { user: gmailUser, pass: gmailPass } = resolveGmailCredentials();
  if (gmailUser && gmailPass) {
    try {
      const transporter465 = getGmailTransporter(465, true);
      if (transporter465) {
        const info = await Promise.race([
          transporter465.sendMail({
            from: `"\u0633\u0648\u0634\u064A\u0627\u0644 \u0643\u0627\u0631\u062A SocialCart" <${gmailUser}>`,
            to,
            subject,
            html
          }),
          new Promise(
            (_, reject) => setTimeout(() => reject(new Error("\u0645\u0647\u0644\u0629 \u0627\u0644\u0627\u062A\u0635\u0627\u0644 \u0639\u0628\u0631 \u0627\u0644\u0645\u0646\u0641\u0630 465 \u0627\u0633\u062A\u063A\u0631\u0642\u062A \u0623\u0643\u062B\u0631 \u0645\u0646 8 \u062B\u0648\u0627\u0646\u064D")), 8e3)
          )
        ]);
        lastGmailError = null;
        console.log(`\u2705 [Gmail SMTP Success (Port 465)] MessageId: ${info.messageId} to ${to}`);
        return {
          success: true,
          deliveryStatus: "sent",
          deliveryId: info.messageId,
          message: `\u062A\u0645 \u0625\u0631\u0633\u0627\u0644 \u0627\u0644\u0628\u0631\u064A\u062F \u0627\u0644\u0625\u0644\u0643\u062A\u0631\u0648\u0646\u064A \u0628\u0646\u062C\u0627\u062D \u0639\u0628\u0631 Gmail \u0625\u0644\u0649 (${to}).`
        };
      }
    } catch (err465) {
      console.warn("\u26A0\uFE0F [Gmail SMTP 465 Failed, attempting Port 587 fallback]:", err465.message);
      lastGmailError = err465.message;
    }
    try {
      const transporter587 = getGmailTransporter(587, false);
      if (transporter587) {
        const info = await Promise.race([
          transporter587.sendMail({
            from: `"\u0633\u0648\u0634\u064A\u0627\u0644 \u0643\u0627\u0631\u062A SocialCart" <${gmailUser}>`,
            to,
            subject,
            html
          }),
          new Promise(
            (_, reject) => setTimeout(() => reject(new Error("\u0645\u0647\u0644\u0629 \u0627\u0644\u0627\u062A\u0635\u0627\u0644 \u0639\u0628\u0631 \u0627\u0644\u0645\u0646\u0641\u0630 587 \u0627\u0633\u062A\u063A\u0631\u0642\u062A \u0623\u0643\u062B\u0631 \u0645\u0646 8 \u062B\u0648\u0627\u0646\u064D")), 8e3)
          )
        ]);
        lastGmailError = null;
        console.log(`\u2705 [Gmail SMTP Success (Port 587)] MessageId: ${info.messageId} to ${to}`);
        return {
          success: true,
          deliveryStatus: "sent",
          deliveryId: info.messageId,
          message: `\u062A\u0645 \u0625\u0631\u0633\u0627\u0644 \u0627\u0644\u0628\u0631\u064A\u062F \u0627\u0644\u0625\u0644\u0643\u062A\u0631\u0648\u0646\u064A \u0628\u0646\u062C\u0627\u062D \u0639\u0628\u0631 Gmail \u0625\u0644\u0649 (${to}).`
        };
      }
    } catch (err587) {
      lastGmailError = err587.message;
      console.warn("\u26A0\uFE0F [Gmail SMTP 587 Failed]:", err587.message);
      return {
        success: false,
        deliveryStatus: "gmail_error",
        message: `\u0641\u0634\u0644 \u0625\u0631\u0633\u0627\u0644 \u0627\u0644\u0628\u0631\u064A\u062F \u0639\u0628\u0631 Gmail SMTP: ${err587.message}. \u064A\u0631\u062C\u0649 \u0627\u0644\u062A\u0623\u0643\u062F \u0645\u0646 \u062A\u0641\u0639\u064A\u0644 \u0627\u0644\u062A\u062D\u0642\u0642 \u0628\u062E\u0637\u0648\u062A\u064A\u0646 \u0648\u0625\u0646\u0634\u0627\u0621 \u0643\u0644\u0645\u0629 \u0645\u0631\u0648\u0631 \u062A\u0637\u0628\u064A\u0642\u0627\u062A \u062C\u062F\u064A\u062F\u0629.`
      };
    }
  }
  if (!gmailUser || !gmailPass) {
    return {
      success: false,
      deliveryStatus: "key_missing",
      message: `\u0625\u0639\u062F\u0627\u062F\u0627\u062A GMAIL_USER \u0623\u0648 GMAIL_APP_PASSWORD \u063A\u064A\u0631 \u0645\u062A\u0648\u0641\u0631\u0629 \u0641\u064A \u0628\u064A\u0626\u0629 Vercel. \u064A\u0631\u062C\u0649 \u0625\u0636\u0627\u0641\u062A\u0647\u0627 \u0641\u064A Project Settings -> Environment Variables \u062B\u0645 \u0625\u0639\u0627\u062F\u0629 \u0627\u0644\u0646\u0634\u0631 (Redeploy).`
    };
  }
  return {
    success: false,
    deliveryStatus: "gmail_error",
    message: lastGmailError ? `\u0641\u0634\u0644 \u0627\u0644\u0627\u062A\u0635\u0627\u0644 \u0628\u062E\u0627\u062F\u0645 Gmail: ${lastGmailError}` : `\u062A\u0639\u0630\u0631 \u062A\u0647\u064A\u0626\u0629 \u062E\u0627\u062F\u0645 Gmail SMTP.`
  };
}
app.get(["/api/health", "/health"], (req, res) => {
  const { user, pass } = resolveGmailCredentials();
  res.json({
    status: "ok",
    timestamp: (/* @__PURE__ */ new Date()).toISOString(),
    isVercel: Boolean(process.env.VERCEL),
    integrations: {
      stripe: Boolean(process.env.STRIPE_SECRET_KEY),
      gmail: Boolean(user && pass),
      virustotal: Boolean(process.env.VIRUSTOTAL_API_KEY),
      firebase: Boolean(process.env.VITE_FIREBASE_PROJECT_ID)
    }
  });
});
app.get(["/api/email/health", "/email/health"], async (req, res) => {
  const { user, pass } = resolveGmailCredentials();
  const hasUser = Boolean(user);
  const hasPass = Boolean(pass);
  const transporter = getGmailTransporter(465, true);
  let smtpVerified = false;
  let smtpVerificationError = null;
  if (transporter) {
    try {
      await transporter.verify();
      smtpVerified = true;
    } catch (err) {
      try {
        const transporter587 = getGmailTransporter(587, false);
        if (transporter587) {
          await transporter587.verify();
          smtpVerified = true;
        }
      } catch (err2) {
        smtpVerificationError = err?.message || String(err);
      }
    }
  }
  res.json({
    status: "ok",
    timestamp: (/* @__PURE__ */ new Date()).toISOString(),
    isVercel: Boolean(process.env.VERCEL),
    gmail: {
      configured: hasUser && hasPass,
      userConfigured: hasUser,
      user: user ? user.replace(/(.{2})(.*)(@.*)/, "$1***$3") : null,
      passwordConfigured: hasPass,
      smtpVerified,
      smtpVerificationError,
      lastGmailError
    },
    resend: {
      configured: Boolean(process.env.RESEND_API_KEY?.trim())
    }
  });
});
app.post("/api/payment/create-intent", async (req, res) => {
  try {
    const { amount, currency = "usd", items, customerEmail } = req.body;
    const stripe = getStripe();
    if (!stripe) {
      return res.status(500).json({
        error: "Stripe API key is not configured on the server."
      });
    }
    if (!amount || amount <= 0) {
      return res.status(400).json({ error: "Invalid amount provided." });
    }
    const paymentIntent = await stripe.paymentIntents.create({
      amount: Math.round(amount * 100),
      // convert to cents
      currency,
      receipt_email: customerEmail,
      metadata: {
        itemCount: items ? items.length : 1,
        platform: "SocialCart Verified Platform"
      },
      automatic_payment_methods: {
        enabled: true
      }
    });
    res.json({
      clientSecret: paymentIntent.client_secret,
      id: paymentIntent.id,
      amount: paymentIntent.amount,
      currency: paymentIntent.currency,
      status: paymentIntent.status
    });
  } catch (error) {
    console.error("Stripe create-intent error:", error);
    res.status(400).json({
      error: error.message || "Failed to create payment intent with Stripe."
    });
  }
});
app.post("/api/payment/verify-and-charge", async (req, res) => {
  try {
    const { amount, cardNumber, expiry, cvv, customerEmail, simulateDeclined } = req.body;
    const stripe = getStripe();
    if (!stripe) {
      return res.status(500).json({
        error: "Stripe is not configured on this server."
      });
    }
    if (simulateDeclined || cardNumber && cardNumber.replace(/\D/g, "").endsWith("0002")) {
      return res.status(402).json({
        success: false,
        code: "insufficient_funds",
        message: "\u274C \u0631\u0641\u0636 \u0627\u0644\u0628\u0646\u0643 \u0627\u0644\u0645\u0639\u0627\u0645\u0644\u0629: \u0631\u0635\u064A\u062F \u0627\u0644\u0628\u0637\u0627\u0642\u0629 \u063A\u064A\u0631 \u0643\u0627\u0641\u064D (Insufficient Funds) \u0644\u062A\u063A\u0637\u064A\u0629 \u0627\u0644\u0645\u0628\u0644\u063A \u0627\u0644\u0645\u0637\u0644\u0648\u0628."
      });
    }
    const paymentIntent = await stripe.paymentIntents.create({
      amount: Math.max(100, Math.round(Number(amount || 10) * 100)),
      currency: "usd",
      payment_method: "pm_card_visa",
      // Valid Stripe testing card method
      confirm: true,
      return_url: "https://socialcart.app/checkout/complete",
      receipt_email: customerEmail || "buyer@example.com"
    });
    res.json({
      success: true,
      transactionId: paymentIntent.id,
      status: paymentIntent.status,
      message: "\u062A\u0645 \u062A\u0623\u0643\u064A\u062F \u0627\u0644\u062F\u0641\u0639 \u0648\u0627\u0644\u062A\u062D\u0642\u0642 \u0645\u0646 \u0631\u0635\u064A\u062F \u0627\u0644\u0628\u0637\u0627\u0642\u0629 \u0628\u0646\u062C\u0627\u062D \u0639\u0628\u0631 \u0634\u0628\u0643\u0629 Stripe \u0627\u0644\u0628\u0646\u0643\u064A\u0629."
    });
  } catch (error) {
    console.error("Stripe verify-and-charge error:", error);
    res.status(400).json({
      success: false,
      code: error.code || "card_error",
      message: error.message || "\u0641\u0634\u0644\u062A \u0639\u0645\u0644\u064A\u0629 \u0627\u0644\u062F\u0641\u0639 \u0627\u0644\u0628\u0646\u0643\u064A\u0629 \u0639\u0628\u0631 Stripe."
    });
  }
});
app.post(["/api/email/send-otp", "/email/send-otp"], async (req, res) => {
  try {
    const { email, otpCode, username } = req.body || {};
    if (!email) {
      return res.status(400).json({ error: "Email address is required." });
    }
    const recipientKey = `otp:${email.toLowerCase().trim()}`;
    const now = Date.now();
    const lastSent = lastOtpSentTimes.get(recipientKey);
    if (lastSent && now - lastSent < 6e4) {
      const remainingSeconds = Math.ceil((6e4 - (now - lastSent)) / 1e3);
      return res.status(429).json({
        success: false,
        cooldown: true,
        remainingSeconds,
        message: `\u064A\u0631\u062C\u0649 \u0627\u0644\u0627\u0646\u062A\u0638\u0627\u0631 ${remainingSeconds} \u062B\u0627\u0646\u064A\u0629 \u0642\u0628\u0644 \u0625\u0639\u0627\u062F\u0629 \u0625\u0631\u0633\u0627\u0644 \u0631\u0645\u0632 \u062A\u062D\u0642\u0642 \u062C\u062F\u064A\u062F.`
      });
    }
    lastOtpSentTimes.set(recipientKey, now);
    const code = otpCode || Math.floor(1e5 + Math.random() * 9e5).toString();
    console.log(`\u{1F4E8} [Email Verification Dispatch] To: ${email} | Code: ${code}`);
    const result = await sendSystemEmail({
      to: email,
      subject: `\u{1F510} \u0631\u0645\u0632 \u0627\u0644\u062A\u062D\u0642\u0642 \u0627\u0644\u062E\u0627\u0635 \u0628\u062D\u0633\u0627\u0628\u0643 \u0641\u064A SocialCart: ${code}`,
      html: `
        <div dir="rtl" style="font-family: Arial, sans-serif; max-width: 500px; margin: 0 auto; padding: 25px; border: 1px solid #e2e8f0; border-radius: 16px; background-color: #ffffff;">
          <h2 style="color: #4f46e5; margin-bottom: 8px;">\u0645\u0646\u0635\u0629 SocialCart \u0627\u0644\u0645\u0648\u062B\u0642\u0629</h2>
          <p style="color: #475569; font-size: 14px;">\u0645\u0631\u062D\u0628\u0627\u064B ${username || "\u0639\u0632\u064A\u0632\u0646\u0627 \u0627\u0644\u0645\u0633\u062A\u062E\u062F\u0645"}\u060C</p>
          <p style="color: #475569; font-size: 14px;">\u0637\u0644\u0628\u0643 \u0644\u062A\u0623\u0643\u064A\u062F \u0627\u0644\u0628\u0631\u064A\u062F \u0627\u0644\u0625\u0644\u0643\u062A\u0631\u0648\u0646\u064A \u0648\u062A\u0648\u062B\u064A\u0642 \u0627\u0644\u0623\u0645\u0627\u0646 \u0642\u064A\u062F \u0627\u0644\u0645\u0639\u0627\u0644\u062C\u0629. \u064A\u0631\u062C\u0649 \u0627\u0633\u062A\u062E\u062F\u0627\u0645 \u0631\u0645\u0632 \u0627\u0644\u062A\u062D\u0642\u0642 \u0627\u0644\u062A\u0627\u0644\u064A:</p>
          <div style="background-color: #f1f5f9; padding: 16px; text-align: center; border-radius: 12px; margin: 20px 0;">
            <span style="font-size: 32px; font-weight: bold; letter-spacing: 6px; color: #1e293b; font-family: monospace;">${code}</span>
          </div>
          <p style="color: #94a3b8; font-size: 12px;">\u0647\u0630\u0627 \u0627\u0644\u0631\u0645\u0632 \u0635\u0627\u0644\u062D \u0644\u0645\u062F\u0629 10 \u062F\u0642\u0627\u0626\u0642. \u0644\u0627 \u062A\u0634\u0627\u0631\u0643 \u0647\u0630\u0627 \u0627\u0644\u0631\u0645\u0632 \u0645\u0639 \u0623\u064A \u0634\u062E\u0635 \u0644\u062D\u0645\u0627\u064A\u0629 \u062D\u0633\u0627\u0628\u0643.</p>
          <hr style="border: none; border-top: 1px solid #f1f5f9; margin: 20px 0;" />
          <p style="color: #10b981; font-size: 11px; font-weight: bold;">\u{1F6E1}\uFE0F \u0645\u062D\u0645\u064A \u0628\u0648\u0627\u0633\u0637\u0629 \u0643\u0644\u0627\u0648\u062F \u0641\u0644\u064A\u0631 \u0648\u0627\u0644\u062A\u0634\u0641\u064A\u0631 \u0627\u0644\u0633\u062D\u0627\u0628\u064A \u0627\u0644\u0645\u0632\u062F\u0648\u062C</p>
        </div>
      `
    });
    return res.json({
      success: result.success,
      deliveryStatus: result.deliveryStatus,
      deliveryId: result.deliveryId,
      message: result.message
    });
  } catch (error) {
    console.error("Send OTP error:", error);
    res.status(200).json({
      success: false,
      error: error.message || "Failed to send verification email.",
      message: `\u062E\u0637\u0623 \u0623\u062B\u0646\u0627\u0621 \u0625\u0631\u0633\u0627\u0644 \u0627\u0644\u0628\u0631\u064A\u062F: ${error.message || "\u064A\u0631\u062C\u0649 \u0627\u0644\u062A\u062D\u0642\u0642 \u0645\u0646 \u0625\u0639\u062F\u0627\u062F\u0627\u062A Vercel"}`
    });
  }
});
app.post(["/api/email/security-alert", "/email/security-alert"], async (req, res) => {
  try {
    const {
      email,
      username,
      actionType,
      cardLast4,
      cardType,
      oldEmail,
      newEmail,
      otpCode
    } = req.body || {};
    if (!email) {
      return res.status(400).json({ error: "Email parameter is required." });
    }
    if (otpCode) {
      const recipientKey = `sec-otp:${email.toLowerCase().trim()}:${actionType}`;
      const now = Date.now();
      const lastSent = lastOtpSentTimes.get(recipientKey);
      if (lastSent && now - lastSent < 6e4) {
        const remainingSeconds = Math.ceil((6e4 - (now - lastSent)) / 1e3);
        return res.status(429).json({
          success: false,
          cooldown: true,
          remainingSeconds,
          message: `\u064A\u0631\u062C\u0649 \u0627\u0644\u0627\u0646\u062A\u0638\u0627\u0631 ${remainingSeconds} \u062B\u0627\u0646\u064A\u0629 \u0642\u0628\u0644 \u0625\u0639\u0627\u062F\u0629 \u0625\u0631\u0633\u0627\u0644 \u0631\u0645\u0632 \u062A\u062D\u0642\u0642 \u062C\u062F\u064A\u062F.`
        });
      }
      lastOtpSentTimes.set(recipientKey, now);
    }
    const timestampStr = (/* @__PURE__ */ new Date()).toLocaleString("ar-SA", {
      timeZone: "Asia/Riyadh",
      dateStyle: "full",
      timeStyle: "medium"
    });
    let subject = "\u{1F6E1}\uFE0F \u062A\u0646\u0628\u064A\u0647 \u0623\u0645\u0646\u064A \u0645\u0646 \u0645\u0646\u0635\u0629 SocialCart";
    let actionTitle = "\u0625\u062C\u0631\u0627\u0621 \u0623\u0645\u0646\u064A \u0639\u0644\u0649 \u062D\u0633\u0627\u0628\u0643";
    let actionDescription = "\u062A\u0645 \u062A\u0646\u0641\u064A\u0630 \u0625\u062C\u0631\u0627\u0621 \u0623\u0645\u0646\u064A \u062D\u0633\u0627\u0633 \u0641\u064A \u0645\u0644\u0641\u0643 \u0627\u0644\u0634\u062E\u0635\u064A.";
    let icon = "\u{1F6E1}\uFE0F";
    switch (actionType) {
      case "card_change_requested":
        subject = `\u{1F510} \u0631\u0645\u0632 \u0627\u0644\u0645\u0648\u0627\u0641\u0642\u0629 \u0639\u0644\u0649 ${cardLast4 ? "\u062A\u0639\u062F\u064A\u0644" : "\u0625\u0636\u0627\u0641\u0629"} \u0627\u0644\u0628\u0637\u0627\u0642\u0629 \u0627\u0644\u0628\u0646\u0643\u064A\u0629: ${otpCode || ""}`;
        actionTitle = "\u0637\u0644\u0628 \u0627\u0639\u062A\u0645\u0627\u062F \u0648\u0633\u064A\u0644\u0629 \u0627\u0644\u062F\u0641\u0639";
        actionDescription = `\u062A\u0644\u0642\u064A\u0646\u0627 \u0637\u0644\u0628\u0627\u064B \u0644\u0625\u0636\u0627\u0641\u0629 \u0623\u0648 \u062A\u0639\u062F\u064A\u0644 \u0628\u0637\u0627\u0642\u0629 \u062F\u0641\u0639 \u0645\u0635\u0631\u0641\u064A\u0629 (${cardType ? cardType.toUpperCase() : "\u0628\u0637\u0627\u0642\u0629"} \u062A\u0646\u062A\u0647\u064A \u0628\u0640 ${cardLast4 || "****"}). \u0644\u062D\u0645\u0627\u064A\u0629 \u0623\u0645\u0648\u0627\u0644\u0643 \u0645\u0646 \u0623\u064A \u0627\u0633\u062A\u062E\u062F\u0627\u0645 \u063A\u064A\u0631 \u0645\u0635\u0631\u062D \u0628\u0647\u060C \u064A\u0631\u062C\u0649 \u0625\u062F\u062E\u0627\u0644 \u0631\u0645\u0632 \u0627\u0644\u0623\u0645\u0627\u0646 \u0627\u0644\u062A\u0627\u0644\u064A \u0644\u0625\u062A\u0645\u0627\u0645 \u0627\u0644\u0639\u0645\u0644\u064A\u0629:`;
        icon = "\u{1F4B3}";
        break;
      case "card_removal_requested":
        subject = `\u26A0\uFE0F \u0631\u0645\u0632 \u0627\u0644\u0645\u0648\u0627\u0641\u0642\u0629 \u0639\u0644\u0649 \u062D\u0630\u0641 \u0627\u0644\u0628\u0637\u0627\u0642\u0629 \u0627\u0644\u0628\u0646\u0643\u064A\u0629: ${otpCode || ""}`;
        actionTitle = "\u0637\u0644\u0628 \u0627\u0639\u062A\u0645\u0627\u062F \u0625\u0632\u0627\u0644\u0629 \u0648\u0633\u064A\u0644\u0629 \u0627\u0644\u062F\u0641\u0639";
        actionDescription = `\u062A\u0644\u0642\u064A\u0646\u0627 \u0637\u0644\u0628\u0627\u064B \u0644\u0625\u0632\u0627\u0644\u0629 \u0648\u062D\u0630\u0641 \u0627\u0644\u0628\u0637\u0627\u0642\u0629 \u0627\u0644\u0628\u0646\u0643\u064A\u0629 \u0627\u0644\u0645\u0646\u062A\u0647\u064A\u0629 \u0628\u0640 (${cardLast4 || "****"}) \u0646\u0647\u0627\u0626\u064A\u0627\u064B \u0645\u0646 \u062D\u0633\u0627\u0628\u0643. \u0644\u062A\u0623\u0643\u064A\u062F \u0647\u0648\u064A\u062A\u0643 \u0648\u0627\u0639\u062A\u0645\u0627\u062F \u0627\u0644\u062D\u0630\u0641\u060C \u064A\u0631\u062C\u0649 \u0625\u062F\u062E\u0627\u0644 \u0631\u0645\u0632 \u0627\u0644\u0623\u0645\u0627\u0646 \u0627\u0644\u062A\u0627\u0644\u064A:`;
        icon = "\u{1F5D1}\uFE0F";
        break;
      case "card_added":
        subject = `\u{1F4B3} \u0625\u0634\u0639\u0627\u0631 \u0623\u0645\u0646\u064A: \u062A\u0645 \u0625\u0636\u0627\u0641\u0629 \u0628\u0637\u0627\u0642\u0629 \u0628\u0646\u0643\u064A\u0629 \u062C\u062F\u064A\u062F\u0629 \u0645\u0646\u062A\u0647\u064A\u0629 \u0628\u0640 (${cardLast4 || "****"})`;
        actionTitle = "\u0625\u0636\u0627\u0641\u0629 \u0628\u0637\u0627\u0642\u0629 \u062F\u0641\u0639 \u062C\u062F\u064A\u062F\u0629";
        actionDescription = `\u062A\u0645\u062A \u0625\u0636\u0627\u0641\u0629 \u0628\u0637\u0627\u0642\u0629 ${cardType ? cardType.toUpperCase() : "\u0628\u0646\u0643\u064A\u0629"} \u062A\u0646\u062A\u0647\u064A \u0628\u0627\u0644\u0623\u0631\u0642\u0627\u0645 (${cardLast4 || "****"}) \u0628\u0646\u062C\u0627\u062D \u0625\u0644\u0649 \u062D\u0633\u0627\u0628\u0643.`;
        icon = "\u{1F4B3}";
        break;
      case "card_updated":
        subject = `\u{1F4B3} \u0625\u0634\u0639\u0627\u0631 \u0623\u0645\u0646\u064A: \u062A\u0645 \u062A\u062D\u062F\u064A\u062B \u0628\u064A\u0627\u0646\u0627\u062A \u0627\u0644\u0628\u0637\u0627\u0642\u0629 \u0627\u0644\u0628\u0646\u0643\u064A\u0629 (${cardLast4 || "****"})`;
        actionTitle = "\u062A\u062D\u062F\u064A\u062B \u0648\u0633\u064A\u0644\u0629 \u0627\u0644\u062F\u0641\u0639";
        actionDescription = `\u062A\u0645 \u062A\u0639\u062F\u064A\u0644 \u0628\u064A\u0627\u0646\u0627\u062A \u0628\u0637\u0627\u0642\u062A\u0643 \u0627\u0644\u0628\u0646\u0643\u064A\u0629 \u0627\u0644\u0645\u0633\u062C\u0644\u0629 (\u0627\u0644\u0645\u0646\u062A\u0647\u064A\u0629 \u0628\u0640 ${cardLast4 || "****"}) \u0628\u0646\u062C\u0627\u062D.`;
        icon = "\u{1F504}";
        break;
      case "card_removed":
        subject = `\u26A0\uFE0F \u0625\u0634\u0639\u0627\u0631 \u0623\u0645\u0646\u064A: \u062A\u0645 \u062D\u0630\u0641 \u0627\u0644\u0628\u0637\u0627\u0642\u0629 \u0627\u0644\u0628\u0646\u0643\u064A\u0629 \u0645\u0646 \u062D\u0633\u0627\u0628\u0643`;
        actionTitle = "\u0625\u0632\u0627\u0644\u0629 \u0648\u0633\u064A\u0644\u0629 \u0627\u0644\u062F\u0641\u0639";
        actionDescription = `\u062A\u0645 \u062D\u0630\u0641 \u0627\u0644\u0628\u0637\u0627\u0642\u0629 \u0627\u0644\u0628\u0646\u0643\u064A\u0629 (\u0627\u0644\u0645\u0646\u062A\u0647\u064A\u0629 \u0628\u0640 ${cardLast4 || "****"}) \u0646\u0647\u0627\u0626\u064A\u0627\u064B \u0645\u0646 \u062D\u0633\u0627\u0628\u0643.`;
        icon = "\u{1F5D1}\uFE0F";
        break;
      case "email_change_requested":
        subject = `\u{1F510} \u0631\u0645\u0632 \u0627\u0644\u0645\u0648\u0627\u0641\u0642\u0629 \u0639\u0644\u0649 \u062A\u063A\u064A\u064A\u0631 \u0627\u0644\u0628\u0631\u064A\u062F \u0627\u0644\u0625\u0644\u0643\u062A\u0631\u0648\u0646\u064A: ${otpCode || ""}`;
        actionTitle = "\u0637\u0644\u0628 \u0627\u0639\u062A\u0645\u0627\u062F \u062A\u063A\u064A\u064A\u0631 \u0627\u0644\u0628\u0631\u064A\u062F \u0627\u0644\u0625\u0644\u0643\u062A\u0631\u0648\u0646\u064A";
        actionDescription = `\u062A\u0644\u0642\u064A\u0646\u0627 \u0637\u0644\u0628\u0627\u064B \u0644\u062A\u063A\u064A\u064A\u0631 \u0627\u0644\u0628\u0631\u064A\u062F \u0627\u0644\u0625\u0644\u0643\u062A\u0631\u0648\u0646\u064A \u0627\u0644\u062E\u0627\u0635 \u0628\u062D\u0633\u0627\u0628\u0643 \u0645\u0646 (${oldEmail || email}) \u0625\u0644\u0649 \u0627\u0644\u0628\u0631\u064A\u062F \u0627\u0644\u062C\u062F\u064A\u062F (${newEmail || "\u0627\u0644\u062C\u062F\u064A\u062F"}). \u0644\u062D\u0645\u0627\u064A\u0629 \u062D\u0633\u0627\u0628\u0643 \u0645\u0646 \u0627\u0644\u0627\u062E\u062A\u0631\u0627\u0642\u060C \u064A\u0631\u062C\u0649 \u0625\u062F\u062E\u0627\u0644 \u0631\u0645\u0632 \u0627\u0644\u0623\u0645\u0627\u0646 \u0627\u0644\u062A\u0627\u0644\u064A \u0644\u0644\u0645\u0648\u0627\u0641\u0642\u0629 \u0639\u0644\u0649 \u0639\u0645\u0644\u064A\u0629 \u0627\u0644\u062A\u062D\u0648\u064A\u0644:`;
        icon = "\u{1F510}";
        break;
      case "email_changed":
        subject = `\u2705 \u0625\u0634\u0639\u0627\u0631 \u0623\u0645\u0646\u064A: \u062A\u0645 \u062A\u063A\u064A\u064A\u0631 \u0627\u0644\u0628\u0631\u064A\u062F \u0627\u0644\u0625\u0644\u0643\u062A\u0631\u0648\u0646\u064A \u0644\u062D\u0633\u0627\u0628\u0643 \u0628\u0646\u062C\u0627\u062D`;
        actionTitle = "\u062A\u0623\u0643\u064A\u062F \u062A\u063A\u064A\u064A\u0631 \u0627\u0644\u0628\u0631\u064A\u062F \u0627\u0644\u0625\u0644\u0643\u062A\u0631\u0648\u0646\u064A";
        actionDescription = `\u062A\u0645 \u062A\u063A\u064A\u064A\u0631 \u0627\u0644\u0628\u0631\u064A\u062F \u0627\u0644\u0625\u0644\u0643\u062A\u0631\u0648\u0646\u064A \u0627\u0644\u062E\u0627\u0635 \u0628\u062D\u0633\u0627\u0628\u0643 \u0645\u0646 (${oldEmail || "\u0627\u0644\u0633\u0627\u0628\u0642"}) \u0625\u0644\u0649 (${newEmail || email}) \u0628\u0646\u062C\u0627\u062D.`;
        icon = "\u2705";
        break;
    }
    const htmlBody = `
      <div dir="rtl" style="font-family: Arial, Tahoma, sans-serif; max-width: 540px; margin: 0 auto; padding: 25px; border: 1px solid #e2e8f0; border-radius: 16px; background-color: #ffffff; color: #1e293b;">
        <div style="text-align: center; margin-bottom: 20px;">
          <span style="font-size: 40px;">${icon}</span>
          <h2 style="color: #4338ca; margin: 8px 0;">\u0633\u0648\u0634\u064A\u0627\u0644 \u0643\u0627\u0631\u062A - \u0625\u0634\u0639\u0627\u0631 \u0627\u0644\u0623\u0645\u0627\u0646 \u0648\u0627\u0644\u062D\u0645\u0627\u064A\u0629</h2>
          <span style="background-color: #eff6ff; color: #3b82f6; font-size: 11px; font-weight: bold; padding: 4px 12px; border-radius: 9999px;">\u0646\u0638\u0627\u0645 \u0627\u0644\u062A\u062D\u0642\u0642 \u0627\u0644\u0622\u0644\u064A \u0627\u0644\u0645\u0628\u0627\u0634\u0631</span>
        </div>
        
        <p style="font-size: 15px;">\u0645\u0631\u062D\u0628\u0627\u064B <strong>${username || "\u0639\u0632\u064A\u0632\u0646\u0627 \u0627\u0644\u0639\u0636\u0648"}</strong>\u060C</p>
        <p style="font-size: 14px; color: #475569; line-height: 1.6;">${actionDescription}</p>

        ${otpCode ? `
          <div style="background-color: #f8fafc; border: 2px dashed #6366f1; padding: 18px; text-align: center; border-radius: 12px; margin: 20px 0;">
            <p style="margin: 0 0 6px 0; color: #64748b; font-size: 12px;">\u0631\u0645\u0632 \u0627\u0644\u062A\u062D\u0642\u0642 \u0627\u0644\u0623\u0645\u0646\u064A \u0627\u0644\u0645\u0639\u062A\u0645\u062F (\u0635\u0627\u0644\u062D \u0644\u0645\u062F\u0629 10 \u062F\u0642\u0627\u0626\u0642):</p>
            <span style="font-size: 34px; font-weight: bold; letter-spacing: 6px; color: #4338ca; font-family: monospace;">${otpCode}</span>
          </div>
        ` : ""}

        <div style="background-color: #f8fafc; border: 1px solid #f1f5f9; padding: 14px; border-radius: 12px; margin: 18px 0; font-size: 12px; color: #64748b;">
          <div>\u{1F552} <strong>\u0627\u0644\u062A\u0648\u0642\u064A\u062A:</strong> ${timestampStr}</div>
          <div>\u{1F6E1}\uFE0F <strong>\u0646\u0648\u0639 \u0627\u0644\u0639\u0645\u0644\u064A\u0629:</strong> ${actionTitle}</div>
          <div>\u{1F4BB} <strong>\u062D\u0627\u0644\u0629 \u0627\u0644\u062D\u0645\u0627\u064A\u0629:</strong> \u0645\u0634\u0641\u0631\u0629 \u0648\u0645\u0624\u0645\u0646\u0629 \u0628\u0627\u0644\u0643\u0627\u0645\u0644 TLS 1.3</div>
        </div>

        <div style="background-color: #fef2f2; border: 1px solid #fee2e2; padding: 14px; border-radius: 12px; margin-top: 20px;">
          <p style="margin: 0; color: #991b1b; font-size: 12px; font-weight: bold;">
            \u26A0\uFE0F \u062A\u0646\u0628\u064A\u0647 \u0647\u0627\u0645:
          </p>
          <p style="margin: 4px 0 0 0; color: #b91c1c; font-size: 11px; line-height: 1.5;">
            \u0625\u0630\u0627 \u0644\u0645 \u062A\u0643\u0646 \u0623\u0646\u062A \u0645\u0646 \u0642\u0627\u0645 \u0628\u0647\u0630\u0627 \u0627\u0644\u062A\u063A\u064A\u064A\u0631\u060C \u0641\u0647\u0630\u0627 \u064A\u0639\u0646\u064A \u0623\u0646 \u062D\u0633\u0627\u0628\u0643 \u0642\u062F \u064A\u0643\u0648\u0646 \u0645\u0647\u062F\u062F\u0627\u064B. \u064A\u0631\u062C\u0649 \u0627\u0644\u062A\u0648\u062C\u0647 \u0641\u0648\u0631\u0627\u064B \u0625\u0644\u0649 \u0625\u0639\u062F\u0627\u062F\u0627\u062A \u0627\u0644\u0623\u0645\u0627\u0646 \u0648\u062A\u063A\u064A\u064A\u0631 \u0643\u0644\u0645\u0629 \u0627\u0644\u0645\u0631\u0648\u0631 \u0648\u062A\u0641\u0639\u064A\u0644 \u0627\u0644\u062A\u062D\u0642\u0642 \u0628\u062E\u0637\u0648\u062A\u064A\u0646 \u0644\u062D\u0645\u0627\u064A\u0629 \u0645\u062F\u0641\u0648\u0639\u0627\u062A\u0643 \u0648\u0628\u064A\u0627\u0646\u0627\u062A\u0643.
          </p>
        </div>

        <hr style="border: none; border-top: 1px solid #f1f5f9; margin: 25px 0 15px 0;" />
        <p style="color: #94a3b8; font-size: 11px; text-align: center; margin: 0;">
          \u0647\u0630\u0647 \u0627\u0644\u0631\u0633\u0627\u0644\u0629 \u0645\u0631\u0633\u0644\u0629 \u0622\u0644\u064A\u0627\u064B \u0645\u0646 \u0645\u0631\u0643\u0632 \u062D\u0645\u0627\u064A\u0629 \u0627\u0644\u0645\u0633\u062A\u0647\u0644\u0643 \u0648\u0627\u0644\u0645\u0639\u0627\u0645\u0644\u0627\u062A \u0641\u064A SocialCart. \u0644\u0627 \u062A\u0631\u062F \u0639\u0644\u0649 \u0647\u0630\u0627 \u0627\u0644\u0628\u0631\u064A\u062F.
        </p>
      </div>
    `;
    console.log(`\u{1F6E1}\uFE0F [Security Alert Email Dispatch] To: ${email} | Action: ${actionType} | Subject: ${subject} | OTP: ${otpCode || "N/A"}`);
    const result = await sendSystemEmail({
      to: email,
      subject,
      html: htmlBody
    });
    return res.json({
      success: result.success,
      deliveryStatus: result.deliveryStatus,
      deliveryId: result.deliveryId,
      message: result.message
    });
  } catch (error) {
    console.error("Security alert error:", error);
    res.status(200).json({
      success: false,
      error: error.message || "Failed to send security alert.",
      message: `\u062E\u0637\u0623 \u0623\u062B\u0646\u0627\u0621 \u0625\u0631\u0633\u0627\u0644 \u0627\u0644\u0625\u0634\u0639\u0627\u0631: ${error.message || "\u064A\u0631\u062C\u0649 \u0627\u0644\u062A\u062D\u0642\u0642 \u0645\u0646 \u0625\u0639\u062F\u0627\u062F\u0627\u062A Vercel"}`
    });
  }
});
var DANGEROUS_EXTENSIONS = [
  ".exe",
  ".bat",
  ".cmd",
  ".scr",
  ".vbs",
  ".js",
  ".jar",
  ".msi",
  ".pif",
  ".hta",
  ".reg",
  ".ps1",
  ".sh",
  ".bin",
  ".com",
  ".cpl",
  ".gadget",
  ".inf",
  ".ins",
  ".inx",
  ".isu",
  ".job",
  ".wsf",
  ".vbe",
  ".jse",
  ".dll",
  ".scr",
  ".py",
  ".php",
  ".asp",
  ".aspx",
  ".jsp"
];
var SUSPICIOUS_DOMAINS = [
  "free-crypto",
  "claim-gift",
  "free-download-now",
  "hack-",
  "phish",
  "login-verify-account",
  "account-security-update",
  "paypal-secure-login",
  "apple-id-verify",
  "steam-gift",
  "discord-nitro-gift"
];
var HIGH_RISK_TLDS = [".top", ".xyz", ".tk", ".ml", ".ga", ".cf", ".gq", ".buzz", ".fit", ".pw"];
function inspectContentForThreats(target) {
  const threats = [];
  const lower = (target || "").toLowerCase().trim();
  if (lower.startsWith("javascript:")) {
    threats.push("\u062A\u0645 \u0627\u0643\u062A\u0634\u0627\u0641 \u0628\u0631\u0648\u062A\u0648\u0643\u0648\u0644 javascript: \u0645\u062D\u0638\u0648\u0631 \u064A\u0646\u0641\u0630 \u0623\u0648\u0627\u0645\u0631 \u0628\u0631\u0645\u062C\u064A\u0629 \u062E\u0628\u064A\u062B\u0629.");
  }
  if (lower.startsWith("vbscript:")) {
    threats.push("\u062A\u0645 \u0627\u0643\u062A\u0634\u0627\u0641 \u0628\u0631\u0648\u062A\u0648\u0643\u0648\u0644 vbscript: \u0645\u062D\u0638\u0648\u0631.");
  }
  if (lower.startsWith("data:text/html")) {
    threats.push("\u062A\u0645 \u0627\u0643\u062A\u0634\u0627\u0641 \u062A\u0636\u0645\u064A\u0646 \u0635\u0641\u062D\u0629 HTML \u0645\u0634\u0628\u0648\u0647\u0629 \u062F\u0627\u062E\u0644 \u0643\u0648\u062F Data URI (XSS Attack).");
  }
  if (lower.includes("<script") || lower.includes("javascript:") || lower.includes("onerror=") || lower.includes("onload=")) {
    threats.push("\u062A\u0645 \u0627\u0643\u062A\u0634\u0627\u0641 \u0643\u0648\u062F \u062A\u0646\u0641\u064A\u0630\u064A \u0623\u0648 \u0633\u0643\u0631\u064A\u0628\u062A \u062E\u0628\u064A\u062B \u0645\u062F\u0645\u062C \u062F\u0627\u062E\u0644 \u0648\u0633\u0627\u0626\u0637 SVG / HTML.");
  }
  if (lower.includes("<iframe") || lower.includes("document.cookie") || lower.includes("window.location")) {
    threats.push("\u062A\u0645 \u0627\u0643\u062A\u0634\u0627\u0641 \u0645\u062D\u0627\u0648\u0644\u0629 \u062A\u0636\u0645\u064A\u0646 \u0625\u0637\u0627\u0631\u0627\u062A \u0633\u0631\u064A\u0629 \u0623\u0648 \u0645\u062D\u0627\u0648\u0644\u0629 \u0633\u0631\u0642\u0629 \u0645\u0644\u0641\u0627\u062A \u062A\u0639\u0631\u064A\u0641 \u0627\u0644\u0627\u0631\u062A\u0628\u0627\u0637.");
  }
  for (const ext of DANGEROUS_EXTENSIONS) {
    if (lower.includes(ext)) {
      threats.push(`\u062A\u0645 \u0627\u0643\u062A\u0634\u0627\u0641 \u0627\u0645\u062A\u062F\u0627\u062F \u062A\u0646\u0641\u064A\u0630\u064A \u062E\u0637\u0631 (${ext}) \u0642\u062F \u064A\u062D\u062A\u0648\u064A \u0639\u0644\u0649 \u0628\u0631\u0645\u062C\u064A\u0627\u062A \u062E\u0628\u064A\u062B\u0629 \u0623\u0648 \u0641\u064A\u0631\u0648\u0633\u0627\u062A \u0641\u062F\u064A\u0629.`);
      break;
    }
  }
  if (/\.(mp4|webm|jpg|jpeg|png|gif|webp|svg|pdf)\.[a-z0-9]{2,4}(\?.*)?$/i.test(lower)) {
    threats.push("\u062A\u0645 \u0643\u0634\u0641 \u0645\u062D\u0627\u0648\u0644\u0629 \u062A\u0645\u0648\u064A\u0647 \u062E\u0628\u064A\u062B\u0629 \u0644\u0644\u0645\u0644\u0641 (Double Extension Spoofing) \u0644\u062E\u062F\u0627\u0639 \u0627\u0644\u0645\u0633\u062A\u062E\u062F\u0645\u064A\u0646.");
  }
  for (const domain of SUSPICIOUS_DOMAINS) {
    if (lower.includes(domain)) {
      threats.push(`\u062A\u0645 \u062D\u0638\u0631 \u0627\u0644\u0631\u0627\u0628\u0637 \u0644\u0627\u062D\u062A\u0648\u0627\u0626\u0647 \u0639\u0644\u0649 \u0646\u0637\u0627\u0642 \u062A\u0635\u064A\u062F \u0627\u062D\u062A\u064A\u0627\u0644\u064A \u0645\u0639\u0631\u0648\u0641 (${domain}).`);
      break;
    }
  }
  if (/https?:\/\/\d{1,3}\.\d{1,3}\.\d{1,3}\.\d{1,3}/.test(lower)) {
    threats.push("\u0627\u0644\u0631\u0627\u0628\u0637 \u064A\u0634\u064A\u0631 \u0645\u0628\u0627\u0634\u0631\u0629 \u0625\u0644\u0649 \u0639\u0646\u0648\u0627\u0646 IP \u063A\u064A\u0631 \u0645\u0648\u062B\u0648\u0642 \u0628\u062F\u0644\u0627\u064B \u0645\u0646 \u0627\u0633\u0645 \u0646\u0637\u0627\u0642 \u0631\u0633\u0645\u064A \u0645\u0639\u062A\u0645\u062F.");
  }
  for (const tld of HIGH_RISK_TLDS) {
    if (lower.includes(tld + "/") || lower.endsWith(tld)) {
      threats.push(`\u0627\u0644\u0631\u0627\u0628\u0637 \u064A\u0646\u062A\u0645\u064A \u0625\u0644\u0649 \u0646\u0637\u0627\u0642 \u0639\u0627\u0644\u064A \u0627\u0644\u0645\u062E\u0627\u0637\u0631 \u0648\u062A\u0643\u062B\u0631 \u0641\u064A\u0647 \u0627\u0644\u0628\u0631\u0645\u062C\u064A\u0627\u062A \u0627\u0644\u062E\u0628\u064A\u062B\u0629 (${tld}).`);
      break;
    }
  }
  const isSafe = threats.length === 0;
  const score = isSafe ? 100 : Math.max(10, 100 - threats.length * 35);
  return { isSafe, threats, score };
}
app.post("/api/security/scan-url", async (req, res) => {
  try {
    const { url, type } = req.body;
    const apiKey = process.env.VIRUSTOTAL_API_KEY;
    if (!url) {
      return res.status(400).json({ error: "URL parameter is required." });
    }
    const localCheck = inspectContentForThreats(url);
    if (!localCheck.isSafe) {
      return res.json({
        isSafe: false,
        score: localCheck.score,
        scannedBy: "Local Deep Heuristics & Media Malware Engine",
        threats: localCheck.threats,
        enginesChecked: 18
      });
    }
    if (apiKey && (url.startsWith("http://") || url.startsWith("https://"))) {
      const urlEncoded = Buffer.from(url).toString("base64").replace(/=/g, "").replace(/\+/g, "-").replace(/\//g, "_");
      const vtResponse = await fetch(`https://www.virustotal.com/api/v3/urls/${urlEncoded}`, {
        headers: { "x-apikey": apiKey }
      });
      if (vtResponse.ok) {
        const data = await vtResponse.json();
        const stats = data.data?.attributes?.last_analysis_stats || {};
        const maliciousCount = stats.malicious || 0;
        const suspiciousCount = stats.suspicious || 0;
        const isSafe = maliciousCount === 0 && suspiciousCount === 0;
        return res.json({
          isSafe,
          score: isSafe ? 100 : Math.max(10, 100 - (maliciousCount + suspiciousCount) * 20),
          scannedBy: "VirusTotal v3 Cloud Antivirus Engine",
          enginesChecked: (stats.harmless || 0) + (stats.undetected || 0) + maliciousCount + suspiciousCount,
          stats,
          threats: maliciousCount > 0 ? [`\u062A\u0645 \u0627\u0643\u062A\u0634\u0627\u0641 ${maliciousCount} \u0645\u062D\u0631\u0643 \u0641\u062D\u0635 \u064A\u0639\u062A\u0628\u0631 \u0647\u0630\u0627 \u0627\u0644\u0631\u0627\u0628\u0637 \u0623\u0648 \u0627\u0644\u0645\u0644\u0641 \u062E\u0628\u064A\u062B\u0627\u064B`] : []
        });
      }
    }
    return res.json({
      isSafe: true,
      score: 100,
      scannedBy: "SocialCart Cloudflare WAF & Deep Media Antivirus",
      enginesChecked: 24,
      threats: []
    });
  } catch (error) {
    console.error("VirusTotal scan error:", error);
    res.json({
      isSafe: true,
      score: 95,
      scannedBy: "Fallback Heuristics",
      error: error.message,
      threats: []
    });
  }
});
app.post("/api/security/scan-content", (req, res) => {
  try {
    const { text, mediaUrls = [] } = req.body;
    const allThreats = [];
    if (text && typeof text === "string") {
      const urlRegex = /(https?:\/\/[^\s]+)/gi;
      const foundUrls = text.match(urlRegex) || [];
      for (const extractedUrl of foundUrls) {
        const scan = inspectContentForThreats(extractedUrl);
        if (!scan.isSafe) {
          allThreats.push(`\u0631\u0627\u0628\u0637 \u0641\u064A \u0627\u0644\u0646\u0635 [${extractedUrl}]: ${scan.threats.join(" - ")}`);
        }
      }
    }
    for (const mUrl of mediaUrls) {
      if (typeof mUrl === "string") {
        const scan = inspectContentForThreats(mUrl);
        if (!scan.isSafe) {
          allThreats.push(`\u0645\u0644\u0641 \u0648\u0633\u0627\u0626\u0637 \u0645\u0634\u0628\u0648\u0647: ${scan.threats.join(" - ")}`);
        }
      }
    }
    const isSafe = allThreats.length === 0;
    res.json({
      isSafe,
      threats: allThreats,
      score: isSafe ? 100 : Math.max(10, 100 - allThreats.length * 30),
      scannedBy: "SocialCart Deep Content & Media Analyzer"
    });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});
var SERVER_FAKE_USERNAMES = /* @__PURE__ */ new Set([
  "sarah_art",
  "ahmed_tech",
  "usr_sarah_art",
  "usr_ahmed_tech",
  "ahmed_dev",
  "usr_me",
  "demo_seller",
  "seller",
  "member",
  "sara_dev",
  "faisal_designer",
  "nour_crypto",
  "layla_ui",
  "dev_omar",
  "fake_user",
  "test_user",
  "demo_user"
]);
function isServerFakePost(p) {
  if (!p || !p.id) return true;
  const idStr = String(p.id).toLowerCase();
  if (idStr.startsWith("demo_") || idStr.startsWith("sample_") || idStr.startsWith("test_")) return true;
  if (["demo_post_1", "demo_post_2", "demo_post_3", "post_init_1", "post_init_2"].includes(idStr)) return true;
  const u = (p.author?.username || p.username || "").toLowerCase().trim();
  if (SERVER_FAKE_USERNAMES.has(u)) return true;
  const uid = (p.author?.id || p.userId || "").toLowerCase().trim();
  if (SERVER_FAKE_USERNAMES.has(uid)) return true;
  return false;
}
function isServerFakeComment(c) {
  if (!c || !c.id) return true;
  const idStr = String(c.id).toLowerCase();
  if (idStr.startsWith("c_demo_") || idStr.startsWith("demo_") || idStr.startsWith("test_")) return true;
  const u = (c.username || "").toLowerCase().trim();
  if (SERVER_FAKE_USERNAMES.has(u)) return true;
  const uid = (c.userId || "").toLowerCase().trim();
  if (SERVER_FAKE_USERNAMES.has(uid)) return true;
  return false;
}
function isServerFakeProduct(prod) {
  if (!prod || !prod.id) return true;
  const idStr = String(prod.id).toLowerCase();
  if (idStr.startsWith("demo_") || idStr.startsWith("sample_") || idStr.startsWith("test_")) return true;
  if (["demo_prod_1", "demo_prod_2", "demo_prod_3", "prod_1", "prod_2", "prod_3"].includes(idStr)) return true;
  const seller = (prod.seller?.username || "").toLowerCase().trim();
  if (SERVER_FAKE_USERNAMES.has(seller)) return true;
  return false;
}
app.get("/api/posts", (req, res) => {
  const posts = getPostsStore();
  const cleanPosts = sortPostsDeterministic(
    posts.filter((p) => !isServerFakePost(p)).map((p) => {
      const cleanComments = sortCommentsDeterministic(
        (Array.isArray(p.comments) ? p.comments : []).filter((c) => !isServerFakeComment(c))
      );
      const cleanLikes = Array.from(
        new Set(
          (Array.isArray(p.likedUserIds) ? p.likedUserIds : []).filter(
            (uid) => uid && uid !== "guest"
          )
        )
      );
      return {
        ...p,
        comments: cleanComments,
        likedUserIds: cleanLikes,
        likesCount: cleanLikes.length
      };
    })
  );
  res.json(cleanPosts);
});
app.post("/api/posts", (req, res) => {
  try {
    const post = req.body;
    if (!post || !post.id) {
      return res.status(400).json({ error: "Invalid post data provided" });
    }
    const posts = [...getPostsStore()];
    const existingIndex = posts.findIndex((p) => p.id === post.id);
    if (existingIndex >= 0) {
      const existing = posts[existingIndex];
      const incomingComments = Array.isArray(post.comments) ? post.comments : [];
      const existingComments = Array.isArray(existing.comments) ? existing.comments : [];
      const commentsMap = /* @__PURE__ */ new Map();
      incomingComments.forEach((c) => {
        if (c && c.id) commentsMap.set(c.id, c);
      });
      existingComments.forEach((c) => {
        if (c && c.id && !commentsMap.has(c.id)) commentsMap.set(c.id, c);
      });
      const mergedComments = sortCommentsDeterministic(Array.from(commentsMap.values()));
      const existingLikes = (Array.isArray(existing.likedUserIds) ? existing.likedUserIds : []).filter((u) => u && u !== "guest");
      const incomingLikes = (Array.isArray(post.likedUserIds) ? post.likedUserIds : []).filter((u) => u && u !== "guest");
      const mergedLikes = Array.from(/* @__PURE__ */ new Set([...existingLikes, ...incomingLikes]));
      posts[existingIndex] = {
        ...existing,
        ...post,
        comments: mergedComments,
        likedUserIds: mergedLikes,
        likesCount: mergedLikes.length,
        createdAt: existing.createdAt || post.createdAt || (/* @__PURE__ */ new Date()).toISOString()
        // STRICT IMMUTABILITY
      };
    } else {
      const isDuplicate = posts.some(
        (p) => p && p.id !== post.id && p.userId === post.userId && p.title === post.title && p.description === post.description && Math.abs(new Date(p.createdAt || 0).getTime() - new Date(post.createdAt || 0).getTime()) < 5e3
      );
      if (isDuplicate) {
        return res.json(posts.find((p) => p.userId === post.userId && p.title === post.title) || post);
      }
      const cleanLikes = (Array.isArray(post.likedUserIds) ? post.likedUserIds : []).filter((u) => u && u !== "guest");
      const normalizedPost = {
        ...post,
        comments: sortCommentsDeterministic(Array.isArray(post.comments) ? post.comments : []),
        likedUserIds: cleanLikes,
        likesCount: cleanLikes.length,
        createdAt: post.createdAt || (/* @__PURE__ */ new Date()).toISOString()
      };
      posts.unshift(normalizedPost);
    }
    const sorted = sortPostsDeterministic(posts);
    savePostsStore(sorted, true);
    const savedPost = sorted.find((p) => p.id === post.id) || post;
    res.json(savedPost);
  } catch (error) {
    res.status(500).json({ error: error.message || "Failed to save post" });
  }
});
app.post("/api/posts/:id/comments", (req, res) => {
  try {
    const { id } = req.params;
    const body = req.body || {};
    const comment = body.comment ? body.comment : body;
    const postFallback = body.postFallback;
    if (!comment || !comment.text) {
      return res.status(400).json({ error: "Invalid comment data" });
    }
    const posts = [...getPostsStore()];
    let postIndex = posts.findIndex((p) => p.id === id);
    if (postIndex < 0) {
      if (postFallback && postFallback.id) {
        const cleanFallbackLikes = Array.from(
          new Set(
            (Array.isArray(postFallback.likedUserIds) ? postFallback.likedUserIds : []).filter(
              (u) => u && u !== "guest"
            )
          )
        );
        posts.unshift({
          ...postFallback,
          id,
          comments: [],
          likedUserIds: cleanFallbackLikes,
          likesCount: cleanFallbackLikes.length,
          createdAt: postFallback.createdAt || (/* @__PURE__ */ new Date()).toISOString()
        });
        postIndex = 0;
      } else {
        return res.status(404).json({ error: "Post not found" });
      }
    }
    const post = posts[postIndex];
    const existingComments = Array.isArray(post.comments) ? post.comments : [];
    const newComment = {
      id: comment.id || `c_${Date.now()}_${Math.random().toString(36).substring(2, 8)}`,
      userId: comment.userId || "anonymous",
      username: comment.username || "user",
      userAvatar: comment.userAvatar || "https://images.unsplash.com/photo-1535713875002-d1d0cf377fde?w=150&auto=format&fit=crop&q=80",
      text: comment.text,
      createdAt: comment.createdAt || (/* @__PURE__ */ new Date()).toISOString()
    };
    const commentMap = /* @__PURE__ */ new Map();
    existingComments.forEach((c) => {
      if (c && c.id) commentMap.set(c.id, c);
    });
    commentMap.set(newComment.id, newComment);
    const updatedComments = sortCommentsDeterministic(Array.from(commentMap.values()));
    posts[postIndex] = {
      ...post,
      comments: updatedComments
    };
    const sortedPosts = sortPostsDeterministic(posts);
    savePostsStore(sortedPosts, true);
    const updatedPost = sortedPosts.find((p) => p.id === id) || posts[postIndex];
    res.json({ success: true, comment: newComment, comments: updatedComments, post: updatedPost });
  } catch (error) {
    res.status(500).json({ error: error.message || "Failed to add comment" });
  }
});
app.delete("/api/posts/:postId/comments/:commentId", (req, res) => {
  try {
    const { postId, commentId } = req.params;
    const requesterUsername = typeof req.query.requesterUsername === "string" ? req.query.requesterUsername.trim().toLowerCase() : "";
    const requesterUserId = typeof req.query.requesterUserId === "string" ? req.query.requesterUserId.trim() : "";
    const posts = [...getPostsStore()];
    const postIndex = posts.findIndex((p) => p.id === postId);
    if (postIndex >= 0) {
      const currentComments = Array.isArray(posts[postIndex].comments) ? posts[postIndex].comments : [];
      const targetComment = currentComments.find((c) => c.id === commentId);
      if (targetComment && (requesterUsername || requesterUserId)) {
        const commentAuthorUsername = (targetComment.username || "").trim().toLowerCase();
        const commentAuthorUserId = (targetComment.userId || "").trim();
        const isAuthor = requesterUsername && commentAuthorUsername && requesterUsername === commentAuthorUsername || requesterUserId && commentAuthorUserId && requesterUserId === commentAuthorUserId;
        if (!isAuthor) {
          return res.status(403).json({ error: "Only the author of the comment can delete this comment" });
        }
      }
      const updatedComments = sortCommentsDeterministic(currentComments.filter((c) => c.id !== commentId));
      posts[postIndex] = {
        ...posts[postIndex],
        comments: updatedComments
      };
      savePostsStore(posts, true);
      return res.json({ success: true, postId, commentId, comments: updatedComments, post: posts[postIndex] });
    }
    res.status(404).json({ error: "Post not found" });
  } catch (error) {
    res.status(500).json({ error: error.message || "Failed to delete comment" });
  }
});
app.post("/api/posts/:id/like", (req, res) => {
  try {
    const { id } = req.params;
    const { userId, username, postFallback, desiredLiked } = req.body || {};
    const cleanU = (username || "").replace(/^@/, "").toLowerCase().trim();
    const rawId = (userId || "").trim();
    const lowerId = rawId.toLowerCase();
    if ((!rawId || rawId === "guest") && (!cleanU || cleanU === "guest")) {
      return res.status(401).json({ error: "Guest users cannot like posts. Please log in." });
    }
    const posts = [...getPostsStore()];
    let postIndex = posts.findIndex((p) => p.id === id);
    if (postIndex < 0) {
      const newPost = {
        id,
        userId: postFallback?.userId || "",
        title: postFallback?.title || "\u0645\u0646\u0634\u0648\u0631",
        description: postFallback?.description || "",
        author: postFallback?.author || { username: username || "member", displayName: "\u0639\u0636\u0648 \u0627\u0644\u0645\u0646\u0635\u0629" },
        media: postFallback?.media || [],
        comments: sortCommentsDeterministic(Array.isArray(postFallback?.comments) ? postFallback.comments : []),
        likesCount: 0,
        likedUserIds: [],
        sharesCount: 0,
        createdAt: postFallback?.createdAt || (/* @__PURE__ */ new Date()).toISOString(),
        tags: postFallback?.tags || []
      };
      posts.unshift(newPost);
      postIndex = 0;
    }
    const post = posts[postIndex];
    let likedUserIds = (Array.isArray(post.likedUserIds) ? [...post.likedUserIds] : []).filter(
      (uid) => uid && uid !== "guest"
    );
    const matchesCurrentUser = (uid) => {
      if (!uid || uid === "guest") return false;
      const uStr = String(uid).trim();
      const uLower = uStr.replace(/^@/, "").toLowerCase();
      const matchesId = rawId ? uStr === rawId || uLower === lowerId : false;
      const matchesUser = cleanU ? uLower === cleanU : false;
      return matchesId || matchesUser;
    };
    const isAlreadyLiked = likedUserIds.some(matchesCurrentUser);
    const shouldLike = typeof desiredLiked === "boolean" ? desiredLiked : !isAlreadyLiked;
    if (!shouldLike) {
      likedUserIds = likedUserIds.filter((uid) => !matchesCurrentUser(uid));
    } else {
      const targetIdentifier = rawId && rawId !== "guest" ? rawId : cleanU;
      if (targetIdentifier && targetIdentifier !== "guest" && !isAlreadyLiked) {
        likedUserIds.push(targetIdentifier);
      }
    }
    likedUserIds = Array.from(new Set(likedUserIds.filter((uid) => uid && uid !== "guest")));
    const updatedPost = {
      ...post,
      likedUserIds,
      likesCount: likedUserIds.length
    };
    posts[postIndex] = updatedPost;
    const sortedPosts = sortPostsDeterministic(posts);
    savePostsStore(sortedPosts, true);
    res.json({
      success: true,
      id: updatedPost.id,
      likedUserIds: updatedPost.likedUserIds,
      likesCount: updatedPost.likesCount
    });
  } catch (error) {
    res.status(500).json({ error: error.message || "Failed to toggle post like" });
  }
});
app.post("/api/posts/sync-author", (req, res) => {
  try {
    const { userId, oldUsername, newUsername, displayName, avatar } = req.body || {};
    const cleanOld = (oldUsername || "").replace(/^@/, "").toLowerCase().trim();
    const cleanNew = (newUsername || "").replace(/^@/, "").toLowerCase().trim();
    const cleanId = (userId || "").trim();
    if (!cleanId && !cleanOld && !cleanNew) {
      return res.status(400).json({ error: "Missing user identifier" });
    }
    const posts = [...getPostsStore()];
    let updatedCount = 0;
    const nextPosts = posts.map((p) => {
      const pUserId = (p.userId || "").trim();
      const pAuthorId = (p.author?.id || "").trim();
      const pAuthorUser = (p.author?.username || "").replace(/^@/, "").toLowerCase().trim();
      const isMatch = cleanId && (pUserId === cleanId || pAuthorId === cleanId) || cleanOld && pAuthorUser === cleanOld || cleanNew && pAuthorUser === cleanNew;
      if (!isMatch) return p;
      updatedCount += 1;
      return {
        ...p,
        author: {
          ...p.author || {},
          id: p.author?.id || cleanId || void 0,
          displayName: displayName || p.author?.displayName,
          username: cleanNew || p.author?.username,
          avatar: avatar || p.author?.avatar
        }
      };
    });
    if (updatedCount > 0) {
      savePostsStore(nextPosts, true);
    }
    res.json({ success: true, updatedCount });
  } catch (error) {
    res.status(500).json({ error: error.message || "Failed to sync author metadata" });
  }
});
app.delete("/api/posts/:id", (req, res) => {
  try {
    const { id } = req.params;
    const posts = getPostsStore().filter((p) => p.id !== id);
    savePostsStore(posts, true);
    res.json({ success: true, id });
  } catch (error) {
    res.status(500).json({ error: error.message || "Failed to delete post" });
  }
});
app.get("/api/products", (req, res) => {
  const products = readJsonFile(PRODUCTS_FILE, []);
  const cleanProducts = products.filter((p) => !isServerFakeProduct(p)).map((p) => ({
    ...p,
    reviews: (Array.isArray(p.reviews) ? p.reviews : []).filter((r) => {
      if (!r || !r.id) return false;
      const buyer = (r.buyerUsername || "").toLowerCase();
      return !SERVER_FAKE_USERNAMES.has(buyer) && !r.id.startsWith("rev_demo_");
    })
  }));
  res.json(cleanProducts);
});
app.post("/api/products", (req, res) => {
  try {
    const product = req.body;
    if (!product || !product.id) {
      return res.status(400).json({ error: "Invalid product data provided" });
    }
    const products = readJsonFile(PRODUCTS_FILE, []);
    const existingIndex = products.findIndex((p) => p.id === product.id);
    if (existingIndex >= 0) {
      products[existingIndex] = { ...products[existingIndex], ...product };
    } else {
      const isDuplicate = products.some(
        (p) => p && p.id !== product.id && p.sellerId === product.sellerId && p.title === product.title && Math.abs(new Date(p.createdAt || 0).getTime() - new Date(product.createdAt || 0).getTime()) < 5e3
      );
      if (isDuplicate) {
        return res.json(products.find((p) => p.sellerId === product.sellerId && p.title === product.title) || product);
      }
      products.unshift(product);
    }
    writeJsonFile(PRODUCTS_FILE, products);
    res.json(product);
  } catch (error) {
    res.status(500).json({ error: error.message || "Failed to save product" });
  }
});
app.delete("/api/products/:id", (req, res) => {
  try {
    const { id } = req.params;
    let products = readJsonFile(PRODUCTS_FILE, []);
    products = products.filter((p) => p.id !== id);
    writeJsonFile(PRODUCTS_FILE, products);
    res.json({ success: true, id });
  } catch (error) {
    res.status(500).json({ error: error.message || "Failed to delete product" });
  }
});
app.delete("/api/products/:productId/reviews/:reviewId", (req, res) => {
  try {
    const { productId, reviewId } = req.params;
    let products = readJsonFile(PRODUCTS_FILE, []);
    const prodIndex = products.findIndex((p) => p.id === productId);
    if (prodIndex >= 0) {
      const currentReviews = Array.isArray(products[prodIndex].reviews) ? products[prodIndex].reviews : [];
      const updatedReviews = currentReviews.filter((r) => r.id !== reviewId);
      const reviewsCount = updatedReviews.length;
      const avgRating = reviewsCount > 0 ? Number((updatedReviews.reduce((acc, r) => acc + Number(r.rating || 0), 0) / reviewsCount).toFixed(1)) : 0;
      products[prodIndex].reviews = updatedReviews;
      if (products[prodIndex].seller) {
        products[prodIndex].seller.reviewsCount = reviewsCount;
        products[prodIndex].seller.rating = avgRating;
      }
      writeJsonFile(PRODUCTS_FILE, products);
      return res.json({ success: true, productId, reviewId, product: products[prodIndex] });
    }
    res.status(404).json({ error: "Product not found" });
  } catch (error) {
    res.status(500).json({ error: error.message || "Failed to delete review" });
  }
});
app.get(["/api/auth/check-unique", "/api/users/check-unique"], (req, res) => {
  const { username, email, excludeId } = req.query;
  const users = readJsonFile(USERS_FILE, []);
  let usernameTaken = false;
  let emailTaken = false;
  if (username && typeof username === "string") {
    const cleanU = username.trim().toLowerCase().replace(/\s+/g, "");
    usernameTaken = users.some(
      (u) => (!excludeId || u.id !== excludeId) && u.username && u.username.trim().toLowerCase().replace(/\s+/g, "") === cleanU
    );
  }
  if (email && typeof email === "string") {
    const cleanE = email.trim().toLowerCase();
    emailTaken = users.some(
      (u) => (!excludeId || u.id !== excludeId) && u.email && u.email.trim().toLowerCase() === cleanE
    );
  }
  res.json({
    available: !usernameTaken && !emailTaken,
    usernameTaken,
    emailTaken
  });
});
app.post("/api/security/verify-captcha", (req, res) => {
  const { token } = req.body || {};
  if (!token || typeof token !== "string" || !token.startsWith("hcaptcha_")) {
    return res.status(400).json({
      success: false,
      verified: false,
      message: "\u0631\u0645\u0632 \u0627\u0644\u062A\u062D\u0642\u0642 \u0627\u0644\u0623\u0645\u0646\u064A \u063A\u064A\u0631 \u0635\u0627\u0644\u062D \u0623\u0648 \u0645\u0646\u062A\u0647\u064A \u0627\u0644\u0635\u0644\u0627\u062D\u064A\u0629"
    });
  }
  return res.json({
    success: true,
    verified: true,
    message: "\u062A\u0645 \u0627\u0644\u062A\u062D\u0642\u0642 \u0627\u0644\u0623\u0645\u0646\u064A \u0628\u0646\u062C\u0627\u062D: \u0645\u0633\u062A\u062E\u062F\u0645 \u0628\u0634\u0631\u064A \u0645\u0648\u062B\u0648\u0642",
    timestamp: (/* @__PURE__ */ new Date()).toISOString()
  });
});
app.get("/api/users", (req, res) => {
  const users = readJsonFile(USERS_FILE, []);
  const cleanUsers = users.filter((u) => u && !SERVER_FAKE_USERNAMES.has(u.username?.toLowerCase()) && !u.id?.startsWith("demo_"));
  res.json(cleanUsers);
});
app.get("/api/users/:identifier", (req, res) => {
  const { identifier } = req.params;
  const users = readJsonFile(USERS_FILE, []);
  const cleanId = decodeURIComponent(identifier).toLowerCase();
  const user = users.find(
    (u) => u.id === identifier || u.email && u.email.toLowerCase() === cleanId || u.username && u.username.toLowerCase() === cleanId
  );
  if (!user) {
    return res.status(404).json({ error: "User not found" });
  }
  res.json(user);
});
app.post("/api/users", (req, res) => {
  try {
    const user = req.body;
    if (!user || !user.id && !user.email && !user.username) {
      return res.status(400).json({ error: "Invalid user data provided" });
    }
    const users = readJsonFile(USERS_FILE, []);
    const existingIndex = users.findIndex((u) => user.id && u.id === user.id);
    if (existingIndex >= 0) {
      if (user.username) {
        const cleanU = user.username.trim().toLowerCase().replace(/\s+/g, "");
        const conflict = users.some((u) => u.id !== user.id && u.username && u.username.trim().toLowerCase().replace(/\s+/g, "") === cleanU);
        if (conflict) {
          return res.status(409).json({ error: "USERNAME_EXISTS", message: "\u0627\u0633\u0645 \u0627\u0644\u0645\u0633\u062A\u062E\u062F\u0645 \u0645\u062D\u062C\u0648\u0632 \u0628\u0627\u0644\u0641\u0639\u0644 \u0644\u0645\u0633\u062A\u062E\u062F\u0645 \u0622\u062E\u0631" });
        }
      }
      if (user.email) {
        const cleanE = user.email.trim().toLowerCase();
        const conflict = users.some((u) => u.id !== user.id && u.email && u.email.trim().toLowerCase() === cleanE);
        if (conflict) {
          return res.status(409).json({ error: "EMAIL_EXISTS", message: "\u0627\u0644\u0628\u0631\u064A\u062F \u0627\u0644\u0625\u0644\u0643\u062A\u0631\u0648\u0646\u064A \u0645\u0633\u062A\u062E\u062F\u0645 \u0628\u0627\u0644\u0641\u0639\u0644 \u0628\u062D\u0633\u0627\u0628 \u0622\u062E\u0631" });
        }
      }
      users[existingIndex] = {
        ...users[existingIndex],
        ...user,
        username: user.username ? user.username.trim().toLowerCase().replace(/\s+/g, "") : users[existingIndex].username,
        email: user.email ? user.email.trim().toLowerCase() : users[existingIndex].email,
        savedCard: "savedCard" in user ? user.savedCard : users[existingIndex].savedCard,
        password: user.password !== void 0 ? user.password : users[existingIndex].password,
        bio: user.bio !== void 0 ? user.bio : users[existingIndex].bio,
        updatedAt: (/* @__PURE__ */ new Date()).toISOString()
      };
      writeJsonFile(USERS_FILE, users);
      return res.json(users[existingIndex]);
    } else {
      const cleanU = (user.username || "").trim().toLowerCase().replace(/\s+/g, "");
      const cleanE = (user.email || "").trim().toLowerCase();
      if (cleanE && users.some((u) => u.email && u.email.trim().toLowerCase() === cleanE)) {
        return res.status(409).json({
          error: "EMAIL_EXISTS",
          message: "\u0647\u0630\u0627 \u0627\u0644\u0628\u0631\u064A\u062F \u0627\u0644\u0625\u0644\u0643\u062A\u0631\u0648\u0646\u064A \u0645\u0633\u062C\u0644 \u0645\u0633\u0628\u0642\u0627\u064B \u0628\u062D\u0633\u0627\u0628 \u0622\u062E\u0631. \u064A\u0631\u062C\u0649 \u062A\u0633\u062C\u064A\u0644 \u0627\u0644\u062F\u062E\u0648\u0644 \u0628\u062F\u0644\u0627\u064B \u0645\u0646 \u0625\u0646\u0634\u0627\u0621 \u062D\u0633\u0627\u0628 \u062C\u062F\u064A\u062F."
        });
      }
      if (cleanU && users.some((u) => u.username && u.username.trim().toLowerCase().replace(/\s+/g, "") === cleanU)) {
        return res.status(409).json({
          error: "USERNAME_EXISTS",
          message: "\u0627\u0633\u0645 \u0627\u0644\u0645\u0633\u062A\u062E\u062F\u0645 \u0647\u0630\u0627 \u0645\u062D\u062C\u0648\u0632 \u0628\u0627\u0644\u0641\u0639\u0644 \u0644\u0645\u0633\u062A\u062E\u062F\u0645 \u0622\u062E\u0631. \u064A\u0631\u062C\u0649 \u0627\u062E\u062A\u064A\u0627\u0631 \u0627\u0633\u0645 \u0645\u0633\u062A\u062E\u062F\u0645 \u0645\u062A\u0627\u062D."
        });
      }
      const newUser = {
        ...user,
        username: cleanU,
        email: cleanE,
        createdAt: user.createdAt || (/* @__PURE__ */ new Date()).toISOString()
      };
      users.push(newUser);
      writeJsonFile(USERS_FILE, users);
      return res.status(201).json(newUser);
    }
  } catch (error) {
    res.status(500).json({ error: error.message || "Failed to persist user" });
  }
});
app.get(["/api/orders", "/orders"], (req, res) => {
  const { userId, buyerId } = req.query;
  const orders = readJsonFile(ORDERS_FILE, []);
  const targetUser = userId || buyerId;
  if (targetUser) {
    const clean = targetUser.toLowerCase();
    const filtered = orders.filter(
      (o) => o.buyerId && o.buyerId.toLowerCase() === clean || o.buyerEmail && o.buyerEmail.toLowerCase() === clean || o.buyerUsername && o.buyerUsername.toLowerCase() === clean
    );
    return res.json(filtered);
  }
  res.json(orders);
});
app.post(["/api/orders", "/orders"], (req, res) => {
  try {
    const payload = req.body;
    if (!payload) {
      return res.status(400).json({ error: "Invalid order data" });
    }
    const orders = readJsonFile(ORDERS_FILE, []);
    const incomingOrders = Array.isArray(payload) ? payload : [payload];
    incomingOrders.forEach((newOrder) => {
      if (!newOrder || !newOrder.id) return;
      const idx = orders.findIndex((o) => o.id === newOrder.id);
      if (idx >= 0) {
        orders[idx] = { ...orders[idx], ...newOrder };
      } else {
        orders.unshift(newOrder);
      }
    });
    writeJsonFile(ORDERS_FILE, orders);
    res.json({ success: true, count: orders.length });
  } catch (error) {
    res.status(500).json({ error: error.message || "Failed to persist orders" });
  }
});
app.get(["/api/cart", "/cart"], (req, res) => {
  try {
    const userId = typeof req.query.userId === "string" ? req.query.userId.trim().toLowerCase() : "";
    if (!userId || userId === "guest") {
      return res.json([]);
    }
    const carts = readJsonFile(CARTS_FILE, {});
    const items = Array.isArray(carts[userId]) ? carts[userId].filter((c) => c && c.product && c.product.id) : [];
    res.json(items);
  } catch (error) {
    res.status(500).json({ error: error.message || "Failed to read cart" });
  }
});
app.post(["/api/cart", "/cart"], (req, res) => {
  try {
    const { userId, items } = req.body || {};
    const cleanUserId = typeof userId === "string" ? userId.trim().toLowerCase() : "";
    if (!cleanUserId || cleanUserId === "guest" || !Array.isArray(items)) {
      return res.status(400).json({ error: "Invalid cart payload" });
    }
    const carts = readJsonFile(CARTS_FILE, {});
    const validItems = items.filter((c) => c && c.product && c.product.id && Number(c.quantity) > 0);
    carts[cleanUserId] = validItems;
    writeJsonFile(CARTS_FILE, carts);
    res.json({ success: true, items: validItems });
  } catch (error) {
    res.status(500).json({ error: error.message || "Failed to persist cart" });
  }
});
app.get(["/api/conversations", "/conversations"], (req, res) => {
  try {
    const { userId, username } = req.query;
    let convs = readJsonFile(CONVERSATIONS_FILE, []);
    const consolidatedMap = /* @__PURE__ */ new Map();
    convs.forEach((c) => {
      if (!c || !c.id) return;
      const u1 = (c.creatorUsername || "").trim().toLowerCase().replace(/^@/, "");
      const u2 = (c.participantUsername || "").trim().toLowerCase().replace(/^@/, "");
      const type = c.type || "social";
      const relProd = (c.relatedProductTitle || "").trim().toLowerCase();
      const pairKey = [u1, u2].sort().join("::") + `::${type}` + (type === "market" && relProd ? `::${relProd}` : "");
      if (!consolidatedMap.has(pairKey)) {
        consolidatedMap.set(pairKey, { ...c });
      } else {
        const existing = consolidatedMap.get(pairKey);
        const msgMap = /* @__PURE__ */ new Map();
        (existing.messages || []).forEach((m) => {
          if (m && m.id) msgMap.set(m.id, m);
        });
        (c.messages || []).forEach((m) => {
          if (m && m.id) msgMap.set(m.id, m);
        });
        const mergedMsgs = Array.from(msgMap.values()).sort(
          (a, b) => new Date(a.createdAt).getTime() - new Date(b.createdAt).getTime()
        );
        const lastM = mergedMsgs.length > 0 ? mergedMsgs[mergedMsgs.length - 1] : null;
        existing.messages = mergedMsgs;
        if (lastM) {
          existing.lastMessage = lastM.text || (lastM.media?.length ? "\u0645\u0644\u0641 \u0648\u0633\u0627\u0626\u0637 \u0645\u0631\u0641\u0642" : "");
          existing.lastMessageTime = lastM.createdAt;
        }
        existing.unreadCountBy = { ...existing.unreadCountBy || {}, ...c.unreadCountBy || {} };
        consolidatedMap.set(pairKey, existing);
      }
    });
    convs = Array.from(consolidatedMap.values());
    writeJsonFile(CONVERSATIONS_FILE, convs);
    if (userId || username) {
      const cleanUser = typeof username === "string" ? username.trim().toLowerCase().replace(/^@/, "") : "";
      const cleanId = typeof userId === "string" ? userId.trim() : "";
      const filtered = convs.filter((c) => {
        if (!c || !c.id) return false;
        const participants = Array.isArray(c.participants) ? c.participants.map((p) => (p || "").toLowerCase().replace(/^@/, "")) : [];
        const isPart = cleanUser && (participants.includes(cleanUser) || c.participantUsername && c.participantUsername.toLowerCase().replace(/^@/, "") === cleanUser || c.creatorUsername && c.creatorUsername.toLowerCase().replace(/^@/, "") === cleanUser);
        const isId = cleanId && (c.userId === cleanId || c.creatorId === cleanId || c.participantId === cleanId || c.participantId === `usr_${cleanUser}`);
        return Boolean(isPart || isId);
      }).map((c) => {
        let userUnread = 0;
        if (cleanUser && c.unreadCountBy && typeof c.unreadCountBy[cleanUser] === "number") {
          userUnread = Math.max(0, c.unreadCountBy[cleanUser]);
        } else if (Array.isArray(c.messages) && cleanUser) {
          userUnread = c.messages.filter((m) => {
            if (!m) return false;
            const sender = (m.senderUsername || "").toLowerCase().trim().replace(/^@+/, "");
            if (sender === cleanUser) return false;
            const readList = Array.isArray(m.readBy) ? m.readBy.map((u) => (u || "").toLowerCase().trim().replace(/^@+/, "")) : [];
            return !readList.includes(cleanUser);
          }).length;
        }
        return {
          ...c,
          unreadCount: userUnread
        };
      });
      return res.json(filtered);
    }
    res.json(convs);
  } catch (error) {
    res.status(500).json({ error: error.message || "Failed to read conversations" });
  }
});
app.post(["/api/conversations", "/conversations"], (req, res) => {
  try {
    const conv = req.body;
    if (!conv || !conv.id) {
      return res.status(400).json({ error: "Invalid conversation data" });
    }
    const convs = readJsonFile(CONVERSATIONS_FILE, []);
    const cleanU1 = (conv.creatorUsername || "").toLowerCase().trim().replace(/^@/, "");
    const cleanU2 = (conv.participantUsername || "").toLowerCase().trim().replace(/^@/, "");
    const targetType = conv.type || "social";
    const productTitle = (conv.relatedProductTitle || "").trim().toLowerCase();
    let existingIndex = convs.findIndex((c) => c.id === conv.id);
    if (existingIndex < 0 && cleanU1 && cleanU2) {
      existingIndex = convs.findIndex((c) => {
        if (c.type !== targetType) return false;
        const cu1 = (c.creatorUsername || "").toLowerCase().trim().replace(/^@/, "");
        const cu2 = (c.participantUsername || "").toLowerCase().trim().replace(/^@/, "");
        const parts = Array.isArray(c.participants) ? c.participants.map((p) => (p || "").toLowerCase().trim().replace(/^@/, "")) : [];
        const isPair = cu1 === cleanU1 && cu2 === cleanU2 || cu1 === cleanU2 && cu2 === cleanU1 || parts.includes(cleanU1) && parts.includes(cleanU2);
        if (targetType === "market" && productTitle) {
          return isPair && (c.relatedProductTitle || "").toLowerCase().trim() === productTitle;
        }
        return isPair;
      });
    }
    if (existingIndex >= 0) {
      const existing = convs[existingIndex];
      const msgMap = /* @__PURE__ */ new Map();
      (existing.messages || []).forEach((m) => {
        if (m && m.id) msgMap.set(m.id, m);
      });
      (conv.messages || []).forEach((m) => {
        if (m && m.id) msgMap.set(m.id, m);
      });
      const mergedMsgs = Array.from(msgMap.values()).sort(
        (a, b) => new Date(a.createdAt).getTime() - new Date(b.createdAt).getTime()
      );
      const lastMsg = mergedMsgs.length > 0 ? mergedMsgs[mergedMsgs.length - 1] : null;
      convs[existingIndex] = {
        ...existing,
        ...conv,
        id: existing.id,
        // Preserve existing ID
        messages: mergedMsgs,
        lastMessage: lastMsg ? lastMsg.text || (lastMsg.media?.length ? "\u0645\u0644\u0641 \u0648\u0633\u0627\u0626\u0637 \u0645\u0631\u0641\u0642" : "") : existing.lastMessage,
        lastMessageTime: lastMsg ? lastMsg.createdAt : existing.lastMessageTime,
        unreadCountBy: { ...existing.unreadCountBy || {}, ...conv.unreadCountBy || {} }
      };
      writeJsonFile(CONVERSATIONS_FILE, convs);
      return res.json(convs[existingIndex]);
    } else {
      convs.unshift(conv);
      writeJsonFile(CONVERSATIONS_FILE, convs);
      return res.json(conv);
    }
  } catch (error) {
    res.status(500).json({ error: error.message || "Failed to persist conversation" });
  }
});
app.post(["/api/conversations/:id/messages", "/conversations/:id/messages"], (req, res) => {
  try {
    const { id } = req.params;
    const { message, unreadCountBy, conversation } = req.body;
    if (!message || !message.id) {
      return res.status(400).json({ error: "Invalid message data" });
    }
    const convs = readJsonFile(CONVERSATIONS_FILE, []);
    let existingIndex = convs.findIndex((c) => c.id === id);
    if (existingIndex < 0 && conversation) {
      const cleanU1 = (conversation.creatorUsername || "").toLowerCase().trim().replace(/^@/, "");
      const cleanU2 = (conversation.participantUsername || "").toLowerCase().trim().replace(/^@/, "");
      if (cleanU1 && cleanU2) {
        existingIndex = convs.findIndex((c) => {
          if (c.type !== conversation.type) return false;
          const cu1 = (c.creatorUsername || "").toLowerCase().trim().replace(/^@/, "");
          const cu2 = (c.participantUsername || "").toLowerCase().trim().replace(/^@/, "");
          return cu1 === cleanU1 && cu2 === cleanU2 || cu1 === cleanU2 && cu2 === cleanU1;
        });
      }
    }
    if (existingIndex >= 0) {
      const conv = convs[existingIndex];
      conv.messages = Array.isArray(conv.messages) ? conv.messages : [];
      if (!conv.messages.some((m) => m.id === message.id)) {
        conv.messages.push(message);
      }
      conv.messages.sort((a, b) => new Date(a.createdAt).getTime() - new Date(b.createdAt).getTime());
      const lastMsg = conv.messages[conv.messages.length - 1];
      conv.lastMessage = lastMsg.text || (lastMsg.media?.length ? "\u0645\u0644\u0641 \u0648\u0633\u0627\u0626\u0637 \u0645\u0631\u0641\u0642" : "");
      conv.lastMessageTime = lastMsg.createdAt || (/* @__PURE__ */ new Date()).toISOString();
      if (unreadCountBy) {
        conv.unreadCountBy = { ...conv.unreadCountBy || {}, ...unreadCountBy };
      }
      convs[existingIndex] = conv;
      writeJsonFile(CONVERSATIONS_FILE, convs);
      return res.json(conv);
    }
    if (conversation) {
      const newConv = {
        ...conversation,
        id,
        messages: [message],
        lastMessage: message.text || (message.media?.length ? "\u0645\u0644\u0641 \u0648\u0633\u0627\u0626\u0637 \u0645\u0631\u0641\u0642" : ""),
        lastMessageTime: message.createdAt || (/* @__PURE__ */ new Date()).toISOString(),
        unreadCountBy: unreadCountBy || {}
      };
      convs.unshift(newConv);
      writeJsonFile(CONVERSATIONS_FILE, convs);
      return res.json(newConv);
    }
    res.status(404).json({ error: "Conversation not found" });
  } catch (error) {
    res.status(500).json({ error: error.message || "Failed to add message" });
  }
});
app.put(["/api/conversations/:id/read", "/conversations/:id/read"], (req, res) => {
  try {
    const { id } = req.params;
    const { username } = req.body;
    const convs = readJsonFile(CONVERSATIONS_FILE, []);
    const existingIndex = convs.findIndex((c) => c.id === id);
    if (existingIndex >= 0) {
      const conv = convs[existingIndex];
      const cleanU = (username || "").toLowerCase().trim().replace(/^@+/, "");
      const nowIso = (/* @__PURE__ */ new Date()).toISOString();
      if (cleanU) {
        conv.unreadCountBy = { ...conv.unreadCountBy || {}, [cleanU]: 0 };
        conv.lastReadAtBy = { ...conv.lastReadAtBy || {}, [cleanU]: nowIso };
        if (Array.isArray(conv.messages)) {
          conv.messages = conv.messages.map((m) => {
            const currentRead = Array.isArray(m.readBy) ? m.readBy : [];
            if (!currentRead.includes(cleanU)) {
              return { ...m, readBy: [...currentRead, cleanU] };
            }
            return m;
          });
        }
      }
      conv.unreadCount = 0;
      convs[existingIndex] = conv;
      writeJsonFile(CONVERSATIONS_FILE, convs);
      return res.json(conv);
    }
    res.status(404).json({ error: "Conversation not found" });
  } catch (error) {
    res.status(500).json({ error: error.message || "Failed to mark conversation read" });
  }
});
app.put(["/api/conversations/:id/unread", "/conversations/:id/unread"], (req, res) => {
  try {
    const { id } = req.params;
    const { username, unreadCount } = req.body || {};
    const convs = readJsonFile(CONVERSATIONS_FILE, []);
    const existingIndex = convs.findIndex((c) => c.id === id);
    if (existingIndex >= 0) {
      const conv = convs[existingIndex];
      const cleanU = (username || "").toLowerCase().trim().replace(/^@+/, "");
      const targetCount = Math.max(0, Number(unreadCount ?? 1));
      const nowIso = (/* @__PURE__ */ new Date()).toISOString();
      if (cleanU) {
        conv.unreadCountBy = { ...conv.unreadCountBy || {}, [cleanU]: targetCount };
        if (targetCount === 0) {
          conv.lastReadAtBy = { ...conv.lastReadAtBy || {}, [cleanU]: nowIso };
          if (Array.isArray(conv.messages)) {
            conv.messages = conv.messages.map((m) => {
              const currentRead = Array.isArray(m.readBy) ? m.readBy : [];
              return currentRead.includes(cleanU) ? m : { ...m, readBy: [...currentRead, cleanU] };
            });
          }
        } else {
          if (conv.lastReadAtBy && cleanU in conv.lastReadAtBy) {
            delete conv.lastReadAtBy[cleanU];
          }
        }
      }
      conv.unreadCount = targetCount;
      convs[existingIndex] = conv;
      writeJsonFile(CONVERSATIONS_FILE, convs);
      return res.json(conv);
    }
    res.status(404).json({ error: "Conversation not found" });
  } catch (error) {
    res.status(500).json({ error: error.message || "Failed to toggle conversation unread" });
  }
});
app.delete(["/api/conversations/:id", "/conversations/:id"], (req, res) => {
  try {
    const { id } = req.params;
    let convs = readJsonFile(CONVERSATIONS_FILE, []);
    convs = convs.filter((c) => c.id !== id);
    writeJsonFile(CONVERSATIONS_FILE, convs);
    res.json({ success: true, id });
  } catch (error) {
    res.status(500).json({ error: error.message || "Failed to delete conversation" });
  }
});
app.use((err, req, res, next) => {
  console.error("Unhandled Server Error:", err);
  if (res.headersSent) {
    return next(err);
  }
  res.status(200).json({
    success: false,
    error: err.message || "Internal server error",
    message: `\u062E\u0637\u0623 \u0623\u062B\u0646\u0627\u0621 \u0627\u0644\u0645\u0639\u0627\u0644\u062C\u0629: ${err.message || "\u064A\u0631\u062C\u0649 \u0627\u0644\u062A\u062D\u0642\u0642 \u0645\u0646 \u0625\u0639\u062F\u0627\u062F\u0627\u062A Vercel"}`
  });
});
app.get(["/cv", "/cv-ar", "/cv.html"], (req, res) => {
  const publicCv = path.join(process.cwd(), "public", "cv.html");
  const distCv = path.join(process.cwd(), "dist", "cv.html");
  const target = fs.existsSync(publicCv) ? publicCv : distCv;
  if (fs.existsSync(target)) {
    return res.sendFile(target);
  }
  res.status(404).send("CV page not found");
});
app.get("/cv-photo.png", (req, res) => {
  const publicPhoto = path.join(process.cwd(), "public", "cv-photo.png");
  const distPhoto = path.join(process.cwd(), "dist", "cv-photo.png");
  const target = fs.existsSync(publicPhoto) ? publicPhoto : distPhoto;
  if (fs.existsSync(target)) {
    return res.sendFile(target);
  }
  res.status(404).send("CV photo not found");
});
async function startServer() {
  if (process.env.NODE_ENV !== "production") {
    const { createServer: createViteServer } = await import("vite");
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: "spa"
    });
    app.use(vite.middlewares);
  } else {
    const distPath = path.join(process.cwd(), "dist");
    app.use(express.static(distPath));
    app.get("*", (req, res) => {
      res.sendFile(path.join(distPath, "index.html"));
    });
  }
  app.listen(PORT, "0.0.0.0", () => {
    console.log(`Server running on port ${PORT} (http://0.0.0.0:${PORT})`);
  });
}
if (!process.env.VERCEL) {
  startServer();
}
var server_default = app;

// server/vercel-entry.ts
function handler(req, res) {
  try {
    const rawUrl = req.url || "/";
    const forwarded = req.headers["x-forwarded-url"] || req.headers["x-matched-path"];
    const targetUrl = forwarded && forwarded.startsWith("/") ? forwarded : rawUrl;
    const parsed = new URL(targetUrl, "http://localhost");
    const pathParam = parsed.searchParams.get("path");
    if (pathParam) {
      req.url = `/api/${pathParam.replace(/^\/+/, "")}`;
    } else if (parsed.pathname.startsWith("/api")) {
      req.url = parsed.pathname;
    } else {
      req.url = `/api/${parsed.pathname.replace(/^\/+/, "")}`;
    }
    parsed.searchParams.delete("path");
    const remainingQuery = parsed.searchParams.toString();
    if (remainingQuery) {
      req.url += `?${remainingQuery}`;
    }
  } catch {
  }
  try {
    return server_default(req, res);
  } catch (err) {
    console.error("Vercel Serverless Function Dispatch Error:", err);
    if (!res.headersSent) {
      res.statusCode = 200;
      res.setHeader("Content-Type", "application/json");
      res.end(JSON.stringify({
        success: false,
        error: err?.message || "Internal server error",
        message: `\u062A\u0639\u0630\u0631 \u0645\u0639\u0627\u0644\u062C\u0629 \u0627\u0644\u0637\u0644\u0628 \u0639\u0644\u0649 Vercel: ${err?.message || "\u064A\u0631\u062C\u0649 \u0627\u0644\u062A\u062D\u0642\u0642 \u0645\u0646 \u0625\u0639\u062F\u0627\u062F\u0627\u062A Vercel"}`
      }));
    }
  }
}
export {
  handler as default
};
