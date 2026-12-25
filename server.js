import express from "express";
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import {
  validateLeadAlertPayload,
  dispatchLeadAlert,
  getAlertConfigSummary,
  runWhatsAppDiagnostic,
  verifyMetaWebhookChallenge,
  verifyMetaWebhookSignature,
  processWhatsAppStatusWebhook,
} from "./lib/lead-alert.js";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const rootDir = path.resolve(__dirname);
const rootPrefix = rootDir.endsWith(path.sep) ? rootDir : rootDir + path.sep;

const app = express();
const port = Number(process.env.PORT) || 3000;
const host = "0.0.0.0";

const blockedPaths = /^\/(server\.js|package(-lock)?\.json|metadata\.json|firebase-blueprint\.json|security_spec\.md|firestore\.rules|DRAFT_firestore\.rules|eslint\.config\.js|render\.yaml|cname|lib|scripts|node_modules|\.github|\.env|.*\.mjs)(\/|$)/i;
const allowedMethods = new Set(["GET", "HEAD"]);
const notFoundFile = path.join(rootDir, "404.html");

app.disable("x-powered-by");
app.set("trust proxy", 1);

const DEFAULT_ALLOWED_ALERT_ORIGINS = [
  "https://heritageautofinance.in",
  "https://www.heritageautofinance.in",
];

function buildAllowedAlertOrigins() {
  const allowed = new Set(DEFAULT_ALLOWED_ALERT_ORIGINS);
  const raw = String(process.env.ALLOWED_ALERT_ORIGINS || "").trim();
  if (raw) {
    for (const entry of raw.split(",")) {
      const candidate = entry.trim();
      if (!candidate || candidate === "*") continue;
      try {
        const parsed = new URL(candidate);
        if (parsed.protocol === "https:") {
          allowed.add(parsed.origin.toLowerCase());
        }
      } catch {
        // Ignore malformed origin entries safely.
      }
    }
  }
  return allowed;
}

const allowedAlertOrigins = buildAllowedAlertOrigins();

function resolveAllowedAlertOrigin(originHeader, req) {
  if (!originHeader) return { allowed: true, corsOrigin: "" };
  let parsed;
  try {
    parsed = new URL(originHeader);
  } catch {
    return { allowed: false, corsOrigin: "" };
  }
  const normalizedOrigin = parsed.origin.toLowerCase();
  const originHost = parsed.host.toLowerCase();
  const rawHost = String(req.get("x-forwarded-host") || req.get("host") || "")
    .split(",")[0]
    .trim()
    .toLowerCase();
  if (rawHost && originHost === rawHost) {
    return { allowed: true, corsOrigin: "" };
  }
  if (allowedAlertOrigins.has(normalizedOrigin)) {
    return { allowed: true, corsOrigin: parsed.origin };
  }
  return { allowed: false, corsOrigin: "" };
}

// Enforce read-only HTTP methods for static routes; allow POST/OPTIONS on /api/lead-alert
// and GET/OPTIONS on the temporary admin-only /api/admin/whatsapp-diagnostic route.
app.use((req, res, next) => {
  const isLeadAlertPath = /^\/api\/lead-alert\/?$/.test(req.path);
  if (isLeadAlertPath) {
    if (req.method === "POST" || req.method === "OPTIONS") return next();
    res.set("Allow", "POST, OPTIONS");
    return res.status(405).json({ ok: false, error: "Method Not Allowed" });
  }
  const isWaDiagPath = /^\/api\/admin\/whatsapp-diagnostic\/?$/.test(req.path);
  if (isWaDiagPath) {
    if (req.method === "GET" || req.method === "OPTIONS") return next();
    res.set("Allow", "GET, OPTIONS");
    return res.status(405).json({ ok: false, error: "Method Not Allowed" });
  }
  const isWaWebhookPath = /^\/api\/webhooks\/whatsapp\/?$/.test(req.path);
  if (isWaWebhookPath) {
    if (req.method === "GET" || req.method === "POST") return next();
    res.set("Allow", "GET, POST");
    return res.status(405).json({ ok: false, error: "Method Not Allowed" });
  }
  if (!allowedMethods.has(req.method)) {
    res.set("Allow", "GET, HEAD");
    return res.status(405).type("text/plain").send("Method Not Allowed");
  }
  next();
});

// Apply browser security headers (keeping iframe preview embedding intact).
app.use((req, res, next) => {
  const isHttps = req.secure || req.get("x-forwarded-proto") === "https";
  const cspDirectives = [
    "default-src 'self'",
    "script-src 'self' https://www.gstatic.com https://apis.google.com",
    "style-src 'self' 'unsafe-inline' https://fonts.googleapis.com",
    "font-src 'self' https://fonts.gstatic.com",
    "img-src 'self' data: https:",
    "connect-src 'self' https://*.googleapis.com https://*.firebaseio.com https://firestore.googleapis.com https://identitytoolkit.googleapis.com https://securetoken.googleapis.com https://www.gstatic.com",
    "frame-src 'self' https://*.firebaseapp.com https://accounts.google.com",
    "base-uri 'self'",
    "form-action 'self' https://wa.me",
    "object-src 'none'",
  ];
  if (isHttps) {
    cspDirectives.push("upgrade-insecure-requests");
    res.set("Strict-Transport-Security", "max-age=31536000; includeSubDomains");
  }

  res.set({
    "Content-Security-Policy": cspDirectives.join("; "),
    "X-Content-Type-Options": "nosniff",
    "Referrer-Policy": "strict-origin-when-cross-origin",
    "Permissions-Policy": "camera=(), microphone=(), geolocation=(), payment=(), usb=(), interest-cohort=()",
    "Cross-Origin-Opener-Policy": "same-origin-allow-popups",
    "Cross-Origin-Resource-Policy": "same-origin",
    "X-Permitted-Cross-Domain-Policies": "none",
  });
  next();
});

// Decode, validate, and confine requested paths before serving files.
app.use((req, res, next) => {
  let decodedPath;
  try {
    decodedPath = decodeURIComponent(req.path);
  } catch {
    return res.status(400).type("text/plain").send("Bad Request");
  }

  if (decodedPath.includes("\0") || decodedPath.includes("\\")) {
    return res.status(400).type("text/plain").send("Bad Request");
  }

  const normalizedPosix = path.posix.normalize(decodedPath);
  if (normalizedPosix.includes("..") || blockedPaths.test(normalizedPosix)) {
    return res.status(404).sendFile(notFoundFile);
  }

  const resolvedPath = path.resolve(rootDir, "." + normalizedPosix);
  if (resolvedPath !== rootDir && !resolvedPath.startsWith(rootPrefix)) {
    return res.status(404).sendFile(notFoundFile);
  }

  next();
});

// Serve only required Three.js core ES modules locally (keeps strict CSP script-src 'self').
const allowedThreeFiles = new Set(["three.module.js", "three.core.js"]);
app.get("/vendor/three/build/:file", (req, res) => {
  const file = String(req.params.file || "");
  if (!allowedThreeFiles.has(file)) {
    return res.status(404).sendFile(notFoundFile);
  }
  const fullPath = path.join(rootDir, "node_modules", "three", "build", file);
  res.set({
    "Content-Type": "application/javascript; charset=utf-8",
    "Cache-Control": "public, max-age=604800, immutable",
  });
  return res.sendFile(fullPath);
});

// Lightweight public health check for Render (zero secrets or internal details).
app.get("/health", (_req, res) => {
  res.set("Cache-Control", "no-store");
  return res.status(200).json({
    ok: true,
    service: "heritage-auto-finance",
    uptimeSeconds: Math.floor(process.uptime()),
  });
});

// Instant Email / WhatsApp / Webhook lead alert endpoint (non-blocking trigger from enquiry form).
const leadAlertJsonParser = express.json({ limit: "8kb", strict: true });

app.options("/api/lead-alert", (req, res) => {
  const originHeader = req.get("origin");
  const check = resolveAllowedAlertOrigin(originHeader, req);
  if (!check.allowed) {
    return res.status(403).end();
  }
  res.set({
    "Vary": "Origin",
    "Access-Control-Allow-Methods": "POST, OPTIONS",
    "Access-Control-Allow-Headers": "Content-Type",
    "Access-Control-Max-Age": "86400",
    "Cache-Control": "no-store",
  });
  if (check.corsOrigin) {
    res.set("Access-Control-Allow-Origin", check.corsOrigin);
  }
  return res.status(204).end();
});

app.post("/api/lead-alert", leadAlertJsonParser, async (req, res) => {
  res.set("Cache-Control", "no-store");

  // Enforce strict same-origin or explicit ALLOWED_ALERT_ORIGINS allowlist.
  const originHeader = req.get("origin");
  const originCheck = resolveAllowedAlertOrigin(originHeader, req);
  if (!originCheck.allowed) {
    return res.status(403).json({ ok: false, error: "Forbidden origin." });
  }
  if (originCheck.corsOrigin) {
    res.set({
      "Access-Control-Allow-Origin": originCheck.corsOrigin,
      "Vary": "Origin",
    });
  }

  const parsed = validateLeadAlertPayload(req.body);
  if (!parsed.ok) {
    console.warn("[lead-alert] validation rejected:", parsed.error);
    return res.status(400).json({ ok: false, error: parsed.error });
  }
  if (parsed.honeypot) {
    return res.status(200).json({ ok: true });
  }

  try {
    const clientIp = String(req.ip || req.socket?.remoteAddress || "unknown").slice(0, 64);
    const result = await dispatchLeadAlert(parsed.lead, clientIp);
    const configured = Boolean(result && result.configured);
    const sent = result && Array.isArray(result.sent)
      ? result.sent.filter(item => typeof item === "string")
      : [];
    const failedCount = result && Number.isFinite(result.failedCount) ? result.failedCount : 0;
    const skipped = result && typeof result.skipped === "string" ? result.skipped : null;
    console.info(
      "[lead-alert] dispatch outcome:",
      JSON.stringify({ configured, sent, failedCount, skipped })
    );
    return res.status(200).json({
      ok: true,
      configured,
      sent,
    });
  } catch (err) {
    console.error("[lead-alert error]", err && err.message ? err.message : err);
    return res.status(500).json({ ok: false, error: "Alert dispatch error." });
  }
});

// Meta WhatsApp Cloud API delivery status webhook (GET verification + signed POST callbacks).
const waWebhookRawParser = express.raw({ type: "application/json", limit: "64kb" });

app.get("/api/webhooks/whatsapp", (req, res) => {
  res.set("Cache-Control", "no-store");
  const check = verifyMetaWebhookChallenge(req.query, process.env.WHATSAPP_WEBHOOK_VERIFY_TOKEN);
  if (!check.ok) {
    return res.status(check.status).type("text/plain").send(check.error);
  }
  return res.status(200).type("text/plain").send(check.challenge);
});

app.post("/api/webhooks/whatsapp", waWebhookRawParser, (req, res) => {
  res.set("Cache-Control", "no-store");
  const sigCheck = verifyMetaWebhookSignature(
    req.body,
    req.get("x-hub-signature-256"),
    process.env.WHATSAPP_APP_SECRET
  );
  if (!sigCheck.ok) {
    return res.status(sigCheck.status).json({ ok: false, error: sigCheck.error });
  }
  let payload;
  try {
    payload = JSON.parse(req.body.toString("utf8"));
  } catch {
    return res.status(400).json({ ok: false, error: "Invalid JSON." });
  }
  const summary = processWhatsAppStatusWebhook(payload);
  console.info("[lead-alert] whatsapp_webhook_batch:", JSON.stringify(summary));
  return res.status(200).json({ ok: true });
});

// --- Temporary admin-only WhatsApp Cloud API diagnostic (remove after verification) ---
const FIREBASE_GOOGLE_CERTS_URL =
  "https://www.googleapis.com/robot/v1/metadata/x509/securetoken@system.gserviceaccount.com";
const BOOTSTRAP_ADMIN_EMAIL = "cbprajapati663@gmail.com";
const DIAGNOSTIC_RATE_WINDOW_MS = 60 * 1000;
const DIAGNOSTIC_MAX_PER_WINDOW = 6;
const diagnosticHitsByIp = new Map();
let firebaseCertCache = { certs: null, expiresAt: 0 };

function getFirebaseProjectId() {
  if (process.env.FIREBASE_PROJECT_ID) {
    return String(process.env.FIREBASE_PROJECT_ID).trim();
  }
  try {
    const raw = fs.readFileSync(
      path.join(rootDir, "firebase-applet-config.json"),
      "utf8"
    );
    const parsed = JSON.parse(raw);
    if (parsed && typeof parsed.projectId === "string" && parsed.projectId) {
      return parsed.projectId.trim();
    }
  } catch {
    // Fall back safely if config file is unavailable.
  }
  return "";
}

async function fetchFirebasePublicCerts() {
  const now = Date.now();
  if (firebaseCertCache.certs && now < firebaseCertCache.expiresAt) {
    return firebaseCertCache.certs;
  }
  const res = await fetch(FIREBASE_GOOGLE_CERTS_URL, {
    method: "GET",
    signal: AbortSignal.timeout(8000),
  });
  if (!res.ok) throw new Error(`firebase_certs_${res.status}`);
  const certs = await res.json();
  const cc = String(res.headers.get("cache-control") || "");
  const maxAgeMatch = cc.match(/max-age=(\d+)/i);
  const ttlMs = maxAgeMatch ? Math.max(60, Math.min(21600, Number(maxAgeMatch[1]))) * 1000 : 300000;
  firebaseCertCache = { certs, expiresAt: now + ttlMs };
  return certs;
}

function base64UrlDecode(segment) {
  const normalized = String(segment || "").replace(/-/g, "+").replace(/_/g, "/");
  const pad = (4 - (normalized.length % 4)) % 4;
  return Buffer.from(normalized + "=".repeat(pad), "base64");
}

async function verifyAdminFirebaseToken(authHeader, options = {}) {
  const match = String(authHeader || "").match(/^Bearer\s+([A-Za-z0-9\-_]+\.[A-Za-z0-9\-_]+\.[A-Za-z0-9\-_]+)$/);
  if (!match) return { ok: false, status: 401, error: "Admin authentication required." };

  const projectId = options.projectId || getFirebaseProjectId();
  if (!projectId) return { ok: false, status: 503, error: "Auth configuration unavailable." };

  const parts = match[1].split(".");
  let header;
  let payload;
  try {
    header = JSON.parse(base64UrlDecode(parts[0]).toString("utf8"));
    payload = JSON.parse(base64UrlDecode(parts[1]).toString("utf8"));
  } catch {
    return { ok: false, status: 401, error: "Invalid authentication token." };
  }

  if (!header || header.alg !== "RS256" || typeof header.kid !== "string" || !header.kid) {
    return { ok: false, status: 401, error: "Invalid authentication token." };
  }

  let certs;
  try {
    certs = options.certs || (await fetchFirebasePublicCerts());
  } catch {
    return { ok: false, status: 503, error: "Unable to verify authentication token." };
  }

  const certPem = certs && typeof certs === "object" ? certs[header.kid] : null;
  if (typeof certPem !== "string" || !certPem.includes("BEGIN CERTIFICATE")) {
    return { ok: false, status: 401, error: "Invalid authentication token." };
  }

  const verifier = crypto.createVerify("RSA-SHA256");
  verifier.update(`${parts[0]}.${parts[1]}`);
  verifier.end();
  const signatureOk = verifier.verify(certPem, base64UrlDecode(parts[2]));
  if (!signatureOk) {
    return { ok: false, status: 401, error: "Invalid authentication token." };
  }

  const nowSec = Math.floor(Date.now() / 1000);
  const expectedIssuer = `https://securetoken.google.com/${projectId}`;
  if (
    !payload ||
    payload.aud !== projectId ||
    payload.iss !== expectedIssuer ||
    typeof payload.sub !== "string" ||
    payload.sub.length < 1 ||
    payload.sub.length > 128 ||
    typeof payload.exp !== "number" ||
    payload.exp <= nowSec ||
    typeof payload.iat !== "number" ||
    payload.iat > nowSec + 60
  ) {
    return { ok: false, status: 401, error: "Expired or invalid authentication token." };
  }

  const email = typeof payload.email === "string" ? payload.email.trim().toLowerCase() : "";
  if (payload.email_verified !== true || email !== BOOTSTRAP_ADMIN_EMAIL) {
    return { ok: false, status: 403, error: "Forbidden: administrator access required." };
  }

  return { ok: true, uid: payload.sub };
}

function allowDiagnosticRate(clientIp) {
  const now = Date.now();
  const existing = (diagnosticHitsByIp.get(clientIp) || []).filter(
    ts => now - ts < DIAGNOSTIC_RATE_WINDOW_MS
  );
  if (existing.length >= DIAGNOSTIC_MAX_PER_WINDOW) {
    diagnosticHitsByIp.set(clientIp, existing);
    return false;
  }
  existing.push(now);
  diagnosticHitsByIp.set(clientIp, existing);
  return true;
}

app.options("/api/admin/whatsapp-diagnostic", (req, res) => {
  if (process.env.DISABLE_WHATSAPP_DIAGNOSTIC === "true") {
    return res.status(404).end();
  }
  const check = resolveAllowedAlertOrigin(req.get("origin"), req);
  if (!check.allowed) return res.status(403).end();
  res.set({
    "Vary": "Origin",
    "Access-Control-Allow-Methods": "GET, OPTIONS",
    "Access-Control-Allow-Headers": "Authorization, Content-Type",
    "Access-Control-Max-Age": "600",
    "Cache-Control": "no-store",
  });
  if (check.corsOrigin) {
    res.set("Access-Control-Allow-Origin", check.corsOrigin);
  }
  return res.status(204).end();
});

app.get("/api/admin/whatsapp-diagnostic", async (req, res) => {
  res.set("Cache-Control", "no-store");
  if (process.env.DISABLE_WHATSAPP_DIAGNOSTIC === "true") {
    return res.status(404).json({ ok: false, error: "Not Found" });
  }

  const originCheck = resolveAllowedAlertOrigin(req.get("origin"), req);
  if (!originCheck.allowed) {
    return res.status(403).json({ ok: false, error: "Forbidden origin." });
  }
  if (originCheck.corsOrigin) {
    res.set({
      "Access-Control-Allow-Origin": originCheck.corsOrigin,
      "Vary": "Origin",
    });
  }

  const clientIp = String(req.ip || req.socket?.remoteAddress || "unknown").slice(0, 64);
  if (!allowDiagnosticRate(clientIp)) {
    return res.status(429).json({ ok: false, error: "Too many diagnostic requests." });
  }

  const authCheck = await verifyAdminFirebaseToken(req.get("authorization"));
  if (!authCheck.ok) {
    return res.status(authCheck.status).json({ ok: false, error: authCheck.error });
  }

  try {
    const report = await runWhatsAppDiagnostic();
    console.info("[lead-alert] whatsapp_diagnostic:", JSON.stringify(report));
    return res.status(200).json(report);
  } catch (err) {
    console.error("[whatsapp-diagnostic error]", err && err.message ? err.message : "error");
    return res.status(500).json({ ok: false, error: "Diagnostic check failed." });
  }
});

app.use(
  express.static(rootDir, {
    dotfiles: "ignore",
    extensions: ["html"],
    index: "index.html",
    setHeaders(res, filePath) {
      if (filePath.endsWith("sw.js")) {
        res.set({
          "Content-Type": "application/javascript; charset=utf-8",
          "Cache-Control": "no-cache",
          "Service-Worker-Allowed": "/",
        });
      } else if (filePath.endsWith(".webmanifest")) {
        res.set({
          "Content-Type": "application/manifest+json; charset=utf-8",
          "Cache-Control": "no-cache",
        });
      } else if (filePath.endsWith(".html")) {
        res.set("Cache-Control", "no-cache");
      } else if (/\.(css|js|svg|png|jpe?g|webp|woff2?)$/i.test(filePath)) {
        res.set("Cache-Control", "public, max-age=86400");
      }
    },
  })
);

app.use((req, res) => {
  res.status(404).sendFile(notFoundFile);
});

// Never expose stack traces or internal details to clients.
app.use((err, req, res, _next) => {
  if (err && (err.type === "entity.too.large" || err.status === 413)) {
    return res.status(413).json({ ok: false, error: "Payload too large." });
  }
  if (err && err instanceof SyntaxError && err.status === 400) {
    return res.status(400).json({ ok: false, error: "Invalid JSON." });
  }
  console.error("[server error]", err && err.message ? err.message : err);
  if (res.headersSent) return;
  if (req.path.startsWith("/api/")) {
    return res.status(500).json({ ok: false, error: "Internal Server Error" });
  }
  res.status(500).type("text/plain").send("Internal Server Error");
});

app.listen(port, host, () => {
  const alertSummary = getAlertConfigSummary();
  console.log(`Heritage Auto Finance listening on http://${host}:${port}`);
  console.log(
    "[lead-alert] startup config:",
    JSON.stringify({
      configuredChannels: alertSummary.configuredChannels,
      channels: alertSummary.channels,
      allowedAlertOriginsCount: allowedAlertOrigins.size,
    })
  );
  for (const warning of alertSummary.warnings) {
    console.warn("[lead-alert] config warning:", warning);
  }
});
