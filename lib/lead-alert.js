/* Heritage Auto Finance — Server-side Instant Lead Alert Dispatcher
   Supports Email (Resend), WhatsApp Cloud API / CallMeBot and HTTPS webhook.
   All credentials are read from server-side environment variables.
*/

import crypto from "node:crypto";

const PHONE_RE = /^[+0-9 ()\-]{8,20}$/;
const OBVIOUS_FAKE_PHONES = new Set([
  "1234567890",
  "0123456789",
  "9876543210",
  "0987654321",
]);

const ALLOWED_ENQUIRY_TYPES = new Set([
  "New Car Finance",
  "Used Car Finance",
  "Vehicle Refinance",
  "Commercial Vehicle Finance",
  "Home Loan",
  "Motor Insurance",
  "Health Insurance",
  "Life Insurance",
  "Property & Home Insurance",
  "Travel Insurance",
  "Business & Commercial Insurance",
  "Personal & Other Insurance",
  "Insurance Services",
  "All Types of Insurance",
  "Other enquiry",
]);

const ALLOWED_ENQUIRY_TYPES_MAP = new Map(
  Array.from(ALLOWED_ENQUIRY_TYPES, type => [type.toLowerCase(), type])
);

const IP_COOLDOWN_MS = 30 * 1000;
const MOBILE_COOLDOWN_MS = 2 * 60 * 1000;
const HOURLY_WINDOW_MS = 60 * 60 * 1000;
const MAX_ALERTS_PER_HOUR = 30;
const OUTBOUND_TIMEOUT_MS = 8000;

const ipCooldowns = new Map();
const mobileCooldowns = new Map();
let hourlyTimestamps = [];

function cleanText(val, max) {
  return String(val || "")
    .replace(/[\u0000-\u001F\u007F]/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, max);
}

function escapeHtml(val) {
  return String(val || "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

function extractMobile10(phone) {
  const digits = String(phone || "").replace(/\D/g, "");
  return digits.length > 10 ? digits.slice(-10) : digits;
}

function getIndiaTimestamp() {
  try {
    return new Intl.DateTimeFormat("en-IN", {
      timeZone: "Asia/Kolkata",
      dateStyle: "medium",
      timeStyle: "short",
    }).format(new Date()) + " IST";
  } catch {
    return new Date().toISOString();
  }
}

function isPrivateOrLoopbackHost(hostname) {
  let host = String(hostname || "")
    .toLowerCase()
    .replace(/^\[|\]$/g, "");

  if (host.startsWith("::ffff:")) host = host.slice(7);

  if (
    !host ||
    host === "localhost" ||
    host === "::1" ||
    host.endsWith(".local")
  ) {
    return true;
  }

  if (
    /^127\./.test(host) ||
    /^10\./.test(host) ||
    /^192\.168\./.test(host) ||
    /^169\.254\./.test(host) ||
    /^0\./.test(host)
  ) {
    return true;
  }

  const match172 = host.match(/^172\.(\d{1,3})\./);

  if (match172) {
    const second = Number(match172[1]);
    if (second >= 16 && second <= 31) return true;
  }

  if (/^fc|^fd|^fe80:/i.test(host)) return true;

  return false;
}

function parseSafeHttpsUrl(rawUrl) {
  const trimmed = String(rawUrl || "").trim();

  if (!trimmed) return null;

  try {
    const parsed = new URL(trimmed);

    if (parsed.protocol !== "https:") return null;
    if (isPrivateOrLoopbackHost(parsed.hostname)) return null;

    return parsed;
  } catch {
    return null;
  }
}

function pruneMap(map, ttlMs, now) {
  if (map.size < 200) return;

  for (const [key, ts] of map.entries()) {
    if (now - ts >= ttlMs) map.delete(key);
  }
}

function checkRateLimit(clientIp, mobile10, now) {
  pruneMap(ipCooldowns, IP_COOLDOWN_MS, now);
  pruneMap(mobileCooldowns, MOBILE_COOLDOWN_MS, now);

  hourlyTimestamps = hourlyTimestamps.filter(
    ts => now - ts < HOURLY_WINDOW_MS
  );

  const lastIp = ipCooldowns.get(clientIp) || 0;

  if (lastIp > 0 && now - lastIp < IP_COOLDOWN_MS) {
    return { allowed: false, reason: "cooldown_ip" };
  }

  const lastMobile = mobileCooldowns.get(mobile10) || 0;

  if (lastMobile > 0 && now - lastMobile < MOBILE_COOLDOWN_MS) {
    return { allowed: false, reason: "cooldown_mobile" };
  }

  if (hourlyTimestamps.length >= MAX_ALERTS_PER_HOUR) {
    return { allowed: false, reason: "hourly_cap" };
  }

  return { allowed: true };
}

function recordRateLimit(clientIp, mobile10, now) {
  ipCooldowns.set(clientIp, now);
  mobileCooldowns.set(mobile10, now);
  hourlyTimestamps.push(now);
}

export function validateLeadAlertPayload(body) {
  if (!body || typeof body !== "object" || Array.isArray(body)) {
    return { ok: false, error: "Invalid request payload." };
  }

  if (
    typeof body.website === "string" &&
    body.website.trim().length > 0
  ) {
    return { ok: true, honeypot: true };
  }

  const name = cleanText(body.name, 80);
  const rawPhone = cleanText(body.phone, 20);
  const mobile10 = extractMobile10(rawPhone);
  const city = cleanText(body.city, 60);

  const enquiryTypeRaw = cleanText(body.enquiryType, 50);

  const enquiryType =
    ALLOWED_ENQUIRY_TYPES_MAP.get(enquiryTypeRaw.toLowerCase()) || "";

  const loanAmount = Math.max(
    0,
    Math.min(1000000000, Math.round(Number(body.loanAmount) || 0))
  );

  const message = cleanText(body.message, 500);
  const isDuplicate = Boolean(body.isDuplicate);

  if (name.length < 2) {
    return { ok: false, error: "Invalid name." };
  }

  if (
    !PHONE_RE.test(rawPhone) ||
    mobile10.length !== 10 ||
    /^(\d)\1+$/.test(mobile10) ||
    OBVIOUS_FAKE_PHONES.has(mobile10)
  ) {
    return { ok: false, error: "Invalid mobile number." };
  }

  if (!enquiryType) {
    return { ok: false, error: "Invalid enquiry type." };
  }

  const hasSensitive =
    /\b\d{4}[\s-]?\d{4}[\s-]?\d{4}\b/.test(message) ||
    /\b[A-Z]{5}\d{4}[A-Z]\b/i.test(message) ||
    /\b(otp|password|pin|cvv|netbanking)\b/i.test(message);

  return {
    ok: true,
    honeypot: false,
    lead: {
      name,
      mobile10,
      city,
      enquiryType,
      loanAmount,
      message: hasSensitive ? "[Redacted for privacy]" : message,
      isDuplicate,
      receivedAt: getIndiaTimestamp(),
      source: "heritageautofinance.in",
    },
  };
}

function buildAlertContent(lead) {
  const isInsurance = lead.enquiryType.toLowerCase().includes("insurance");

  const amountFieldLabel = isInsurance
    ? "Sum Insured / Coverage"
    : "Approx. Loan";

  const amountText =
    lead.loanAmount > 0
      ? `₹ ${lead.loanAmount.toLocaleString("en-IN")}`
      : "Not specified";

  const prefix = lead.isDuplicate ? "[REPEAT LEAD]" : "[NEW LEAD]";

  const subject =
    `${prefix} ${lead.enquiryType} — ${lead.name}` +
    `${lead.city ? " (" + lead.city + ")" : ""}`;

  const lines = [
    `${prefix} Heritage Auto Finance Website`,
    `Name: ${lead.name}`,
    `Mobile: ${lead.mobile10}`,
    `Service: ${lead.enquiryType}`,
    `City: ${lead.city || "Not specified"}`,
    `${amountFieldLabel}: ${amountText}`,
  ];

  if (lead.message) lines.push(`Note: ${lead.message}`);

  if (lead.isDuplicate) {
    lines.push("Flag: Possible repeat enquiry from same mobile within 24h");
  }

  lines.push(`Time: ${lead.receivedAt}`);
  lines.push(`Call: tel:+91${lead.mobile10}`);
  lines.push(`WhatsApp: https://wa.me/91${lead.mobile10}`);

  const text = lines.join("\n");

  const safeName = escapeHtml(lead.name);
  const safeMobile = escapeHtml(lead.mobile10);
  const safeService = escapeHtml(lead.enquiryType);
  const safeCity = escapeHtml(lead.city || "Not specified");
  const safeAmount = escapeHtml(amountText);
  const safeMsg = escapeHtml(lead.message || "—");
  const safeTime = escapeHtml(lead.receivedAt);

  const badgeHtml = lead.isDuplicate
    ? `<span style="display:inline-block;padding:4px 10px;border-radius:999px;background:#fef3c7;color:#92400e;font-size:12px;font-weight:700;margin-left:8px;">Repeat (24h)</span>`
    : `<span style="display:inline-block;padding:4px 10px;border-radius:999px;background:#dcfce7;color:#166534;font-size:12px;font-weight:700;margin-left:8px;">New Lead</span>`;

  const html = `<!DOCTYPE html>
<html lang="en">
<body style="margin:0;padding:24px;background:#f5f3f7;font-family:Arial,Helvetica,sans-serif;color:#1a1523;">
  <div style="max-width:540px;margin:0 auto;background:#ffffff;border-radius:14px;overflow:hidden;border:1px solid #e7dfee;">
    <div style="background:#0f081a;padding:18px 22px;border-bottom:3px solid #f4b41a;">
      <div style="font-size:12px;letter-spacing:1.2px;color:#f4b41a;font-weight:700;text-transform:uppercase;">Heritage Auto Finance</div>
      <div style="font-size:19px;font-weight:700;color:#ffffff;margin-top:4px;">Website Enquiry Alert ${badgeHtml}</div>
    </div>
    <div style="padding:20px 22px;">
      <table style="width:100%;border-collapse:collapse;font-size:14px;line-height:1.5;">
        <tr><td style="padding:7px 0;color:#665c75;width:130px;">Customer</td><td style="padding:7px 0;font-weight:700;">${safeName}</td></tr>
        <tr><td style="padding:7px 0;color:#665c75;">Mobile</td><td style="padding:7px 0;font-weight:700;"><a href="tel:+91${safeMobile}" style="color:#0f081a;text-decoration:none;">+91 ${safeMobile}</a></td></tr>
        <tr><td style="padding:7px 0;color:#665c75;">Service</td><td style="padding:7px 0;font-weight:600;">${safeService}</td></tr>
        <tr><td style="padding:7px 0;color:#665c75;">City</td><td style="padding:7px 0;">${safeCity}</td></tr>
        <tr><td style="padding:7px 0;color:#665c75;">${escapeHtml(amountFieldLabel)}</td><td style="padding:7px 0;">${safeAmount}</td></tr>
        <tr><td style="padding:7px 0;color:#665c75;vertical-align:top;">Message</td><td style="padding:7px 0;">${safeMsg}</td></tr>
        <tr><td style="padding:7px 0;color:#665c75;">Received</td><td style="padding:7px 0;color:#665c75;">${safeTime}</td></tr>
      </table>
      <div style="margin-top:20px;">
        <a href="tel:+91${safeMobile}" style="display:inline-block;background:#f4b41a;color:#0f081a;text-decoration:none;font-weight:700;padding:10px 18px;border-radius:8px;margin-right:8px;font-size:14px;">Call Customer</a>
        <a href="https://wa.me/91${safeMobile}" style="display:inline-block;background:#16a34a;color:#ffffff;text-decoration:none;font-weight:700;padding:10px 18px;border-radius:8px;font-size:14px;">WhatsApp Chat</a>
      </div>
    </div>
    <div style="padding:12px 22px;background:#faf8fc;font-size:12px;color:#7a7088;border-top:1px solid #eee8f4;">
      Saved to CRM tenant: <strong>heritage auto finance</strong> · Mehsana &amp; North Gujarat
    </div>
  </div>
</body>
</html>`;

  return { subject, text, html };
}

async function sendResendEmail(content) {
  const apiKey = String(process.env.RESEND_API_KEY || "").trim();
  const toRaw = String(process.env.ALERT_EMAIL_TO || "").trim();

  const from =
    String(process.env.ALERT_EMAIL_FROM || "").trim() ||
    "Heritage Auto Finance <onboarding@resend.dev>";

  if (!apiKey || !toRaw) return null;

  const recipients = toRaw
    .split(",")
    .map(s => s.trim())
    .filter(Boolean)
    .slice(0, 5);

  if (recipients.length === 0) return null;

  const res = await fetch("https://api.resend.com/emails", {
    method: "POST",
    headers: {
      Authorization: `Bearer ${apiKey}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({
      from,
      to: recipients,
      subject: content.subject,
      html: content.html,
      text: content.text,
    }),
    signal: AbortSignal.timeout(OUTBOUND_TIMEOUT_MS),
  });

  if (!res.ok) throw new Error(`email_provider_${res.status}`);

  return "email_resend";
}

function getWhatsAppRecipientDigits() {
  const digits = String(process.env.ALERT_WHATSAPP_TO || "").replace(/\D/g, "");
  return /^\d{10,15}$/.test(digits) ? digits : "";
}

function hasWhatsAppCloudCredentials() {
  const token = String(process.env.WHATSAPP_CLOUD_TOKEN || "").trim();
  const phoneId = String(process.env.WHATSAPP_PHONE_NUMBER_ID || "").trim();

  return Boolean(
    token &&
    /^\d{5,25}$/.test(phoneId) &&
    getWhatsAppRecipientDigits()
  );
}

function getWhatsAppTemplateConfig() {
  const name = String(process.env.WHATSAPP_TEMPLATE_NAME || "").trim();
  const language = String(process.env.WHATSAPP_TEMPLATE_LANG || "").trim();

  const validName = /^[a-z0-9_]{1,512}$/.test(name);
  const validLanguage = /^[a-z]{2,3}(?:_[A-Z]{2})?$/.test(language);

  return {
    name,
    language,
    valid: validName && validLanguage,
  };
}

function escapeRegExp(str) {
  return str.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function sanitizeMetaErrorType(raw) {
  if (typeof raw !== "string") return null;
  const cleaned = raw.replace(/[^a-zA-Z0-9_.-]/g, "").slice(0, 64);
  return cleaned || null;
}

function sanitizeMetaErrorMessage(raw, sensitiveValues) {
  if (typeof raw !== "string") return null;

  let text = raw
    .replace(/[\u0000-\u001F\u007F]/g, " ")
    .replace(/\s+/g, " ")
    .trim();

  if (!text) return null;

  for (const entry of sensitiveValues) {
    const val = typeof entry?.value === "string" ? entry.value.trim() : "";
    if (!val || val.length < (entry.minLength || 3)) continue;

    if (entry.caseInsensitive) {
      text = text.replace(new RegExp(escapeRegExp(val), "gi"), "[redacted]");
    } else {
      text = text.split(val).join("[redacted]");
    }
  }

  // Redact Bearer / Meta Graph tokens, emails, and 7+ digit phone/ID sequences.
  // 1-6 digit Meta error codes (e.g. 100, 132001) remain readable.
  text = text
    .replace(/Bearer\s+\S+/gi, "Bearer [redacted]")
    .replace(/\bEAA[A-Za-z0-9_-]{8,}\b/g, "[redacted-token]")
    .replace(/[^\s@]+@[^\s@]+\.[^\s@]+/g, "[redacted-email]")
    .replace(/\+?\d[\d\s\-()]{5,}\d/g, "[redacted-number]");

  return text.slice(0, 220);
}

function sanitizeMetaErrorValue(value, sensitiveValues, keyName = "", depth = 0) {
  if (depth > 4) return "[truncated]";
  if (value === null || value === undefined) return value ?? null;
  if (typeof value === "boolean") return value;
  if (typeof value === "number") {
    if (!Number.isFinite(value)) return null;
    const asStr = String(value);
    const isCodeKey =
      keyName === "code" || keyName === "error_subcode" || keyName === "status";
    if (!isCodeKey && Math.abs(value) >= 1000000000) {
      return "[redacted-number]";
    }
    for (const entry of sensitiveValues) {
      const val = typeof entry?.value === "string" ? entry.value.trim() : "";
      if (val && val.length >= 5 && asStr === val) {
        return "[redacted-number]";
      }
    }
    return value;
  }
  if (typeof value === "string") {
    if (keyName === "type") return sanitizeMetaErrorType(value);
    return sanitizeMetaErrorMessage(value, sensitiveValues);
  }
  if (Array.isArray(value)) {
    return value
      .slice(0, 20)
      .map(item => sanitizeMetaErrorValue(item, sensitiveValues, keyName, depth + 1));
  }
  if (typeof value === "object") {
    const out = {};
    for (const [k, v] of Object.entries(value).slice(0, 20)) {
      const safeKey = String(k).replace(/[^a-zA-Z0-9_.-]/g, "").slice(0, 48);
      if (!safeKey) continue;
      out[safeKey] = sanitizeMetaErrorValue(v, sensitiveValues, safeKey, depth + 1);
    }
    return out;
  }
  return null;
}

function buildRedactedWhatsAppRequestDiagnostic(phoneId, toDigits, body) {
  const firstComponent = body?.template?.components?.[0] || {};
  const params = Array.isArray(firstComponent.parameters)
    ? firstComponent.parameters
    : [];

  return {
    endpoint: "https://graph.facebook.com/v21.0/[redacted-phone-id]/messages",
    phoneIdLength: String(phoneId || "").length,
    phoneIdIsDigits: /^\d+$/.test(String(phoneId || "")),
    recipientLength: String(toDigits || "").length,
    recipientHasIndiaPrefix:
      String(toDigits || "").startsWith("91") &&
      String(toDigits || "").length === 12,
    payload: {
      messaging_product: body?.messaging_product ?? null,
      to: "[redacted]",
      type: body?.type ?? null,
      template: {
        name: body?.template?.name ?? null,
        language: { code: body?.template?.language?.code ?? null },
        components: [
          {
            type: firstComponent.type ?? null,
            parameters: params.map(p => ({
              type: p?.type ?? null,
              ...(p?.parameter_name ? { parameter_name: p.parameter_name } : {}),
              text: `[redacted:${typeof p?.text},len=${String(p?.text || "").length}]`,
            })),
          },
        ],
      },
    },
  };
}

async function readMetaErrorDiagnostic(res, sensitiveValues) {
  const diagnostic = {
    httpStatus: res.status,
    code: null,
    errorSubcode: null,
    type: null,
    message: null,
    details: null,
    errorResponse: null,
  };

  try {
    const rawBody = (await res.text()).slice(0, 4096);
    if (!rawBody) return diagnostic;

    const parsed = JSON.parse(rawBody);
    const errObj = parsed && typeof parsed === "object" ? parsed.error : null;
    if (!errObj || typeof errObj !== "object") return diagnostic;

    if (typeof errObj.code === "number" && Number.isFinite(errObj.code)) {
      diagnostic.code = errObj.code;
    }

    if (
      typeof errObj.error_subcode === "number" &&
      Number.isFinite(errObj.error_subcode)
    ) {
      diagnostic.errorSubcode = errObj.error_subcode;
    }

    diagnostic.type = sanitizeMetaErrorType(errObj.type);
    diagnostic.message = sanitizeMetaErrorMessage(
      errObj.message,
      sensitiveValues
    );

    const rawDetails =
      errObj.error_data && typeof errObj.error_data === "object"
        ? errObj.error_data.details
        : null;
    diagnostic.details = sanitizeMetaErrorMessage(rawDetails, sensitiveValues);
    diagnostic.errorResponse = sanitizeMetaErrorValue(errObj, sensitiveValues);
  } catch {
    // Ignore non-JSON or unreadable error bodies safely.
  }

  return diagnostic;
}

const WAMID_RE = /^wamid\.[A-Za-z0-9+/=_-]{8,512}$/;

function sanitizeWhatsAppResponseDiagnostic(parsed, httpStatus, sensitiveValues) {
  const messages = Array.isArray(parsed?.messages) ? parsed.messages : [];
  const firstMessage =
    messages.length > 0 && messages[0] && typeof messages[0] === "object"
      ? messages[0]
      : null;
  const rawId = typeof firstMessage?.id === "string" ? firstMessage.id.trim() : "";
  const validWamid = WAMID_RE.test(rawId) ? rawId : null;
  const messageStatus = sanitizeMetaErrorType(firstMessage?.message_status);
  const errorObj =
    parsed && typeof parsed === "object" && parsed.error && typeof parsed.error === "object"
      ? parsed.error
      : null;

  return {
    httpStatus,
    hasMessages: messages.length > 0,
    messagesCount: messages.length,
    hasMessageId: Boolean(rawId),
    validWamid: Boolean(validWamid),
    wamid: validWamid,
    messageStatus,
    hasError: Boolean(errorObj),
    error: errorObj ? sanitizeMetaErrorValue(errorObj, sensitiveValues) : null,
  };
}

async function sendWhatsAppCloud(lead) {
  const token = String(process.env.WHATSAPP_CLOUD_TOKEN || "").trim();
  const phoneId = String(process.env.WHATSAPP_PHONE_NUMBER_ID || "").trim();
  const toDigits = getWhatsAppRecipientDigits();

  if (!hasWhatsAppCloudCredentials()) return null;

  const template = getWhatsAppTemplateConfig();

  if (!template.valid) {
    throw new Error("whatsapp_cloud_template_configuration_required");
  }

  const body = {
    messaging_product: "whatsapp",
    to: toDigits,
    type: "template",
    template: {
      name: template.name,
      language: { code: template.language },
      components: [
        {
          type: "body",
          parameters: [
            {
              type: "text",
              parameter_name: "customer_name",
              text: lead.name.slice(0, 60),
            },
            {
              type: "text",
              parameter_name: "mobile_number",
              text: lead.mobile10,
            },
            {
              type: "text",
              parameter_name: "enquiry_type",
              text: lead.enquiryType.slice(0, 50),
            },
          ],
        },
      ],
    },
  };

  const res = await fetch(
    `https://graph.facebook.com/v21.0/${encodeURIComponent(phoneId)}/messages`,
    {
      method: "POST",
      headers: {
        Authorization: `Bearer ${token}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(OUTBOUND_TIMEOUT_MS),
    }
  );

  const sensitiveValues = [
    { value: token, minLength: 4 },
    { value: phoneId, minLength: 5 },
    { value: toDigits, minLength: 6 },
    { value: lead.mobile10, minLength: 6 },
    { value: lead.name, minLength: 2, caseInsensitive: true },
    { value: lead.enquiryType, minLength: 3, caseInsensitive: true },
  ];

  const requestStructure = buildRedactedWhatsAppRequestDiagnostic(
    phoneId,
    toDigits,
    body
  );

  if (!res.ok) {
    const diagnostic = await readMetaErrorDiagnostic(res, sensitiveValues);

    // Log only non-sensitive diagnostic fields and redacted request structure.
    console.warn(
      "[lead-alert] whatsapp_cloud error:",
      JSON.stringify({ ...diagnostic, request: requestStructure })
    );

    throw new Error(`whatsapp_cloud_${res.status}`);
  }

  let parsed = null;
  try {
    const rawBody = (await res.text()).slice(0, 8192);
    parsed = rawBody ? JSON.parse(rawBody) : null;
  } catch {
    console.warn(
      "[lead-alert] whatsapp_cloud rejected:",
      JSON.stringify({
        httpStatus: res.status,
        reason: "invalid_json",
        request: requestStructure,
      })
    );
    throw new Error("whatsapp_cloud_invalid_json");
  }

  const responseDiagnostic = sanitizeWhatsAppResponseDiagnostic(
    parsed,
    res.status,
    sensitiveValues
  );

  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
    console.warn(
      "[lead-alert] whatsapp_cloud rejected:",
      JSON.stringify({
        ...responseDiagnostic,
        reason: "invalid_response_body",
        request: requestStructure,
      })
    );
    throw new Error("whatsapp_cloud_invalid_response");
  }

  if (responseDiagnostic.hasError) {
    console.warn(
      "[lead-alert] whatsapp_cloud rejected:",
      JSON.stringify({
        ...responseDiagnostic,
        reason: "error_in_body",
        request: requestStructure,
      })
    );
    throw new Error("whatsapp_cloud_error_in_body");
  }

  if (!responseDiagnostic.hasMessages || !responseDiagnostic.hasMessageId) {
    console.warn(
      "[lead-alert] whatsapp_cloud rejected:",
      JSON.stringify({
        ...responseDiagnostic,
        reason: "missing_wamid",
        request: requestStructure,
      })
    );
    throw new Error("whatsapp_cloud_missing_wamid");
  }

  if (!responseDiagnostic.validWamid) {
    console.warn(
      "[lead-alert] whatsapp_cloud rejected:",
      JSON.stringify({
        ...responseDiagnostic,
        reason: "invalid_wamid",
        request: requestStructure,
      })
    );
    throw new Error("whatsapp_cloud_invalid_wamid");
  }

  if (
    responseDiagnostic.messageStatus === "failed" ||
    responseDiagnostic.messageStatus === "rejected"
  ) {
    console.warn(
      "[lead-alert] whatsapp_cloud rejected:",
      JSON.stringify({
        ...responseDiagnostic,
        reason: "message_status_rejected",
        request: requestStructure,
      })
    );
    throw new Error("whatsapp_cloud_status_rejected");
  }

  // Note: Meta HTTP 2xx + wamid confirms API acceptance/queuing, not final handset delivery.
  console.info(
    "[lead-alert] whatsapp_cloud accepted:",
    JSON.stringify({
      httpStatus: res.status,
      wamid: responseDiagnostic.wamid,
      messageStatus: responseDiagnostic.messageStatus,
      request: requestStructure,
    })
  );

  return "whatsapp_cloud";
}

function isResendConfigured() {
  return Boolean(
    String(process.env.RESEND_API_KEY || "").trim() &&
    String(process.env.ALERT_EMAIL_TO || "").trim()
  );
}

function isWhatsAppCloudConfigured() {
  return (
    hasWhatsAppCloudCredentials() &&
    getWhatsAppTemplateConfig().valid
  );
}

function isCallMeBotConfigured() {
  return Boolean(
    String(process.env.CALLMEBOT_API_KEY || "").trim() &&
    getWhatsAppRecipientDigits()
  );
}

function isWebhookConfigured() {
  return Boolean(parseSafeHttpsUrl(process.env.LEAD_ALERT_WEBHOOK_URL));
}

async function sendCallMeBotWhatsApp(content) {
  const apiKey = String(process.env.CALLMEBOT_API_KEY || "").trim();
  const toDigits = getWhatsAppRecipientDigits();

  if (!apiKey || !toDigits) return null;

  const url = new URL("https://api.callmebot.com/whatsapp.php");

  url.searchParams.set("phone", toDigits);
  url.searchParams.set("apikey", apiKey);
  url.searchParams.set("text", content.text.slice(0, 1200));

  const res = await fetch(url.toString(), {
    method: "GET",
    signal: AbortSignal.timeout(OUTBOUND_TIMEOUT_MS),
  });

  if (!res.ok) throw new Error(`callmebot_${res.status}`);

  const rawBody = (await res.text()).slice(0, 500);

  if (
    /(apikey\s+is\s+invalid|invalid\s+api\s*key|invalid\s+phone|wrong\s+phone|not\s+authorized)/i.test(rawBody)
  ) {
    throw new Error("callmebot_invalid_credentials");
  }

  if (/(limit\s+exceeded|too\s+many\s+requests|rate\s+limit)/i.test(rawBody)) {
    throw new Error("callmebot_rate_limited");
  }

  if (
    /(error:|failed\s+to\s+send|message\s+not\s+sent|please\s+activate|missing\s+parameter|service\s+unavailable|blocked|banned)/i.test(rawBody)
  ) {
    throw new Error("callmebot_body_error");
  }

  return "whatsapp_callmebot";
}

async function sendWhatsAppWithFallback(lead, content) {
  // Cloud API credentials present means Cloud API is authoritative.
  // Do not hide template or Cloud API errors by switching providers.
  if (hasWhatsAppCloudCredentials()) {
    return await sendWhatsAppCloud(lead);
  }

  // CallMeBot is used only when Cloud API credentials are not configured.
  if (isCallMeBotConfigured()) {
    return await sendCallMeBotWhatsApp(content);
  }

  return null;
}

async function sendWebhookAlert(lead, content) {
  const safeUrl = parseSafeHttpsUrl(process.env.LEAD_ALERT_WEBHOOK_URL);

  if (!safeUrl) return null;

  const headers = {
    "Content-Type": "application/json",
  };

  const secret = String(process.env.LEAD_ALERT_WEBHOOK_SECRET || "").trim();

  if (secret) {
    headers["X-Webhook-Secret"] = secret;
  }

  const res = await fetch(safeUrl.toString(), {
    method: "POST",
    headers,
    body: JSON.stringify({
      event: "new_lead",
      subject: content.subject,
      text: content.text,
      lead,
    }),
    signal: AbortSignal.timeout(OUTBOUND_TIMEOUT_MS),
  });

  if (!res.ok) throw new Error(`webhook_${res.status}`);

  return "webhook";
}

export function getConfiguredAlertChannels() {
  const channels = [];

  if (isResendConfigured()) {
    channels.push("email_resend");
  }

  if (hasWhatsAppCloudCredentials()) {
    if (isWhatsAppCloudConfigured()) {
      channels.push("whatsapp_cloud");
    }
  } else if (isCallMeBotConfigured()) {
    channels.push("whatsapp_callmebot");
  }

  if (isWebhookConfigured()) {
    channels.push("webhook");
  }

  return channels;
}

export function getAlertConfigSummary() {
  const hasCloudToken = Boolean(
    String(process.env.WHATSAPP_CLOUD_TOKEN || "").trim()
  );

  const hasCloudCredentials = hasWhatsAppCloudCredentials();
  const templateConfig = getWhatsAppTemplateConfig();

  const hasValidPhoneId = /^\d{5,25}$/.test(
    String(process.env.WHATSAPP_PHONE_NUMBER_ID || "").trim()
  );

  const hasCallMeBotKey = Boolean(
    String(process.env.CALLMEBOT_API_KEY || "").trim()
  );

  const hasValidWaTo = Boolean(getWhatsAppRecipientDigits());

  const hasRawWebhook = Boolean(
    String(process.env.LEAD_ALERT_WEBHOOK_URL || "").trim()
  );

  const channels = {
    email_resend: isResendConfigured(),
    whatsapp_cloud: isWhatsAppCloudConfigured(),
    whatsapp_callmebot: isCallMeBotConfigured(),
    webhook: isWebhookConfigured(),
  };

  const warnings = [];

  if (hasCloudToken && !hasValidPhoneId) {
    warnings.push(
      "WHATSAPP_CLOUD_TOKEN is set without a valid WHATSAPP_PHONE_NUMBER_ID."
    );
  }

  if (hasCloudCredentials && !templateConfig.valid) {
    warnings.push(
      "WhatsApp Cloud API credentials are present, but valid WHATSAPP_TEMPLATE_NAME and WHATSAPP_TEMPLATE_LANG are required."
    );
  }

  if ((hasCloudToken || hasCallMeBotKey) && !hasValidWaTo) {
    warnings.push(
      "WhatsApp credentials are set without a valid ALERT_WHATSAPP_TO (10-15 digits with country code)."
    );
  }

  if (hasRawWebhook && !channels.webhook) {
    warnings.push(
      "LEAD_ALERT_WEBHOOK_URL is set but rejected (must be a public HTTPS URL)."
    );
  }

  return {
    configuredChannels: getConfiguredAlertChannels(),
    channels,
    warnings,
  };
}

export async function dispatchLeadAlert(lead, clientIp) {
  const now = Date.now();

  const limit = checkRateLimit(clientIp, lead.mobile10, now);

  if (!limit.allowed) {
    return {
      ok: true,
      skipped: limit.reason,
      configured: getConfiguredAlertChannels().length > 0,
      sent: [],
    };
  }

  const configuredChannels = getConfiguredAlertChannels();

  if (configuredChannels.length === 0) {
    return {
      ok: true,
      configured: false,
      sent: [],
    };
  }

  // Reserve cooldown slot immediately to prevent concurrent duplicate alerts.
  recordRateLimit(clientIp, lead.mobile10, now);

  const content = buildAlertContent(lead);

  const tasks = [
    sendResendEmail(content),
    sendWhatsAppWithFallback(lead, content),
    sendWebhookAlert(lead, content),
  ];

  const results = await Promise.allSettled(tasks);

  const sent = [];
  let failedCount = 0;

  for (const result of results) {
    if (result.status === "fulfilled" && result.value) {
      sent.push(result.value);
    } else if (result.status === "rejected") {
      failedCount += 1;

      // Do not log lead details, tokens, or provider response bodies.
      console.warn(
        "[lead-alert] channel delivery failed:",
        result.reason?.message || "error"
      );
    }
  }

  return {
    ok: true,
    configured: true,
    sent,
    failedCount,
  };
}

function maskDiagnosticId(raw) {
  const value = String(raw || "").trim();
  if (!value) {
    return { configured: false, length: 0, isDigits: false, last4: null };
  }
  return {
    configured: true,
    length: value.length,
    isDigits: /^\d+$/.test(value),
    last4: value.length >= 4 ? value.slice(-4) : null,
  };
}

function maskDiagnosticPhone(raw) {
  const digits = String(raw || "").replace(/\D/g, "");
  if (!digits) {
    return { configured: false, length: 0, startsWith91: false, last2: null };
  }
  return {
    configured: true,
    length: digits.length,
    startsWith91: digits.startsWith("91"),
    last2: digits.length >= 2 ? digits.slice(-2) : null,
  };
}

// Temporary read-only diagnostic (GET-only Meta Graph API v21.0, sends zero messages).
// Remove once heritage_lead_alert mismatch is resolved.
export async function runWhatsAppDiagnostic() {
  const token = String(process.env.WHATSAPP_CLOUD_TOKEN || "").trim();
  const phoneId = String(process.env.WHATSAPP_PHONE_NUMBER_ID || "").trim();

  const wabaSources = [
    ["WABA_ID", String(process.env.WABA_ID || "").trim()],
    ["WHATSAPP_WABA_ID", String(process.env.WHATSAPP_WABA_ID || "").trim()],
    [
      "WHATSAPP_BUSINESS_ACCOUNT_ID",
      String(process.env.WHATSAPP_BUSINESS_ACCOUNT_ID || "").trim(),
    ],
  ];
  const matchedWaba = wabaSources.find(([, v]) => Boolean(v)) || [null, ""];
  const configuredWabaSource = matchedWaba[0];
  const wabaId = matchedWaba[1];

  const toDigits = getWhatsAppRecipientDigits();
  const templateName = String(process.env.WHATSAPP_TEMPLATE_NAME || "").trim();
  const templateLang = String(process.env.WHATSAPP_TEMPLATE_LANG || "").trim();
  const expectedParams = ["customer_name", "mobile_number", "enquiry_type"];

  const sensitiveValues = [
    { value: token, minLength: 4 },
    { value: phoneId, minLength: 5 },
    { value: wabaId, minLength: 5 },
    { value: toDigits, minLength: 6 },
  ];

  const report = {
    ok: true,
    apiVersion: "v21.0",
    readOnly: true,
    messagesSent: 0,
    templateLookupSucceeded: false,
    config: {
      tokenConfigured: Boolean(token),
      phoneNumberId: maskDiagnosticId(phoneId),
      wabaId: maskDiagnosticId(wabaId),
      configuredWabaSource,
      wabaMatchesPhoneNumberId: Boolean(wabaId && phoneId && wabaId === phoneId),
      recipient: maskDiagnosticPhone(toDigits),
      templateName: templateName || null,
      templateLang: templateLang || null,
      expectedBodyParams: expectedParams,
    },
    tokenPermissions: null,
    phoneCheck: null,
    templateCheck: null,
    mismatches: [],
  };

  if (!token) {
    report.mismatches.push("WHATSAPP_CLOUD_TOKEN_MISSING");
    return report;
  }

  // Always pass token in Authorization header (never URL query params).
  const metaGet = async url => {
    const res = await fetch(url, {
      method: "GET",
      headers: { Authorization: `Bearer ${token}` },
      signal: AbortSignal.timeout(OUTBOUND_TIMEOUT_MS),
    });
    if (res.ok) {
      const json = await res.json().catch(() => null);
      return { ok: true, status: res.status, json, error: null };
    }
    const error = await readMetaErrorDiagnostic(res, sensitiveValues);
    return { ok: false, status: res.status, json: null, error };
  };

  const inspectTemplates = (rawList, lookupName) => {
    const templates = rawList.slice(0, 10).map(item => {
      const components = Array.isArray(item.components)
        ? item.components.map(c => {
            const placeholders =
              typeof c.text === "string"
                ? c.text.match(/\{\{[^}]+\}\}/g) || []
                : [];
            const bodyNamedParams = Array.isArray(
              c.example?.body_text_named_params
            )
              ? c.example.body_text_named_params
                  .map(p => String(p?.param_name || ""))
                  .filter(Boolean)
              : [];
            const headerNamedParams = Array.isArray(
              c.example?.header_text_named_params
            )
              ? c.example.header_text_named_params
                  .map(p => String(p?.param_name || ""))
                  .filter(Boolean)
              : [];
            const buttons = Array.isArray(c.buttons)
              ? c.buttons.map(b => ({
                  type: typeof b?.type === "string" ? b.type : null,
                  urlHasVar: Boolean(
                    typeof b?.url === "string" && /\{\{/.test(b.url)
                  ),
                }))
              : undefined;
            return {
              type: typeof c?.type === "string" ? c.type : null,
              format: typeof c?.format === "string" ? c.format : null,
              placeholders,
              bodyNamedParams,
              headerNamedParams,
              ...(buttons ? { buttons } : {}),
            };
          })
        : [];

      const bodyComp = components.find(c => c.type === "BODY");
      const headerComp = components.find(c => c.type === "HEADER");
      const btnComp = components.find(c => c.type === "BUTTONS");

      if (item.status !== "APPROVED") {
        report.mismatches.push(`TEMPLATE_STATUS_${item.status || "UNKNOWN"}`);
      }
      if (templateLang && item.language !== templateLang) {
        report.mismatches.push(
          `LANGUAGE_MISMATCH: template=${item.language}, env=${templateLang}`
        );
      }
      if (item.parameter_format !== "NAMED") {
        report.mismatches.push(
          `PARAMETER_FORMAT_MISMATCH: template=${item.parameter_format ?? "POSITIONAL"}, code=NAMED`
        );
      }
      if (
        headerComp &&
        (headerComp.placeholders.length > 0 ||
          headerComp.headerNamedParams.length > 0 ||
          (headerComp.format && headerComp.format !== "TEXT"))
      ) {
        report.mismatches.push(
          `HEADER_REQUIRES_PARAMETER: format=${headerComp.format}, vars=${headerComp.placeholders.length}`
        );
      }
      if (btnComp && (btnComp.buttons || []).some(b => b.urlHasVar)) {
        report.mismatches.push("BUTTON_URL_REQUIRES_PARAMETER");
      }
      const actualVars = bodyComp?.bodyNamedParams?.length
        ? bodyComp.bodyNamedParams
        : (bodyComp?.placeholders || []).map(v =>
            v.replace(/[{}]/g, "").trim()
          );
      if (
        JSON.stringify([...actualVars].sort()) !==
        JSON.stringify([...expectedParams].sort())
      ) {
        report.mismatches.push(
          `BODY_VARS_MISMATCH: template=${JSON.stringify(actualVars)}, code=${JSON.stringify(expectedParams)}`
        );
      }

      return {
        name: item.name ?? null,
        status: item.status ?? null,
        language: item.language ?? null,
        category: item.category ?? null,
        parameter_format: item.parameter_format ?? null,
        components,
      };
    });

    if (templates.length === 0) {
      report.mismatches.push(`TEMPLATE_NOT_FOUND_IN_WABA: ${lookupName}`);
    }
    return templates;
  };

  // 1. Verify token permissions (GET /v21.0/me/permissions — permission names only, no token in URL).
  try {
    const permRes = await metaGet("https://graph.facebook.com/v21.0/me/permissions");
    if (permRes.ok && permRes.json) {
      const granted = (Array.isArray(permRes.json.data) ? permRes.json.data : [])
        .filter(p => p?.status === "granted" && typeof p?.permission === "string")
        .map(p => p.permission.replace(/[^a-z0-9_]/gi, "").slice(0, 64))
        .filter(Boolean)
        .slice(0, 30);
      const hasManagement = granted.includes("whatsapp_business_management");
      const hasMessaging = granted.includes("whatsapp_business_messaging");
      if (!hasManagement) {
        report.mismatches.push("TOKEN_MISSING_PERMISSION: whatsapp_business_management");
      }
      if (!hasMessaging) {
        report.mismatches.push("TOKEN_MISSING_PERMISSION: whatsapp_business_messaging");
      }
      report.tokenPermissions = {
        ok: true,
        httpStatus: permRes.status,
        hasManagement,
        hasMessaging,
        grantedPermissions: granted,
      };
    } else {
      report.tokenPermissions = {
        ok: false,
        httpStatus: permRes.status,
        error: permRes.error,
      };
    }
  } catch (err) {
    report.tokenPermissions = {
      ok: false,
      httpStatus: null,
      error: sanitizeMetaErrorMessage(err?.message || "network_error", sensitiveValues),
    };
  }

  // 2. Verify WHATSAPP_PHONE_NUMBER_ID (GET only).
  if (!phoneId) {
    report.mismatches.push("WHATSAPP_PHONE_NUMBER_ID_MISSING");
  } else if (!/^\d{5,25}$/.test(phoneId)) {
    report.mismatches.push("WHATSAPP_PHONE_NUMBER_ID_NOT_NUMERIC");
  } else {
    try {
      const phoneRes = await metaGet(
        `https://graph.facebook.com/v21.0/${encodeURIComponent(phoneId)}?fields=id,display_phone_number,verified_name,status,quality_rating`
      );
      if (phoneRes.ok && phoneRes.json) {
        const displayDigits = String(
          phoneRes.json.display_phone_number || ""
        ).replace(/\D/g, "");
        if (displayDigits) {
          sensitiveValues.push({ value: displayDigits, minLength: 6 });
        }
        const selfSend = Boolean(
          toDigits && displayDigits && toDigits === displayDigits
        );
        if (selfSend) {
          report.mismatches.push(
            "SELF_MESSAGING: ALERT_WHATSAPP_TO matches sender display_phone_number"
          );
        }
        if (toDigits && !(toDigits.startsWith("91") && toDigits.length === 12)) {
          report.mismatches.push(
            `RECIPIENT_FORMAT_WARNING: len=${toDigits.length}, startsWith91=${toDigits.startsWith("91")}`
          );
        }
        report.phoneCheck = {
          ok: true,
          httpStatus: phoneRes.status,
          id: maskDiagnosticId(phoneRes.json.id),
          displayPhone: maskDiagnosticPhone(displayDigits),
          matchesAlertRecipient: selfSend,
          status:
            typeof phoneRes.json.status === "string"
              ? phoneRes.json.status.slice(0, 40)
              : null,
          qualityRating:
            typeof phoneRes.json.quality_rating === "string"
              ? phoneRes.json.quality_rating.slice(0, 40)
              : null,
          verifiedName: sanitizeMetaErrorMessage(
            phoneRes.json.verified_name,
            sensitiveValues
          ),
        };
      } else {
        report.mismatches.push(
          `PHONE_NUMBER_ID_CHECK_FAILED (status=${phoneRes.status}, code=${phoneRes.error?.code ?? "unknown"})`
        );
        report.phoneCheck = {
          ok: false,
          httpStatus: phoneRes.status,
          error: phoneRes.error,
        };
      }
    } catch (err) {
      report.mismatches.push("PHONE_NUMBER_ID_REQUEST_FAILED");
      report.phoneCheck = {
        ok: false,
        httpStatus: null,
        error: sanitizeMetaErrorMessage(err?.message || "network_error", sensitiveValues),
      };
    }
  }

  // 3. Verify WABA_ID & retrieve heritage_lead_alert template metadata (GET only).
  // If configured WABA_ID is actually a Phone Number ID or Business Portfolio ID
  // (causing Meta (#100) Tried accessing nonexisting field (message_templates)),
  // detect the real node type and resolve owned/client WABAs in memory without exposing full IDs.
  const lookupName = templateName || "heritage_lead_alert";
  const queryTemplatesOnWaba = async candidateWabaId =>
    metaGet(
      `https://graph.facebook.com/v21.0/${encodeURIComponent(candidateWabaId)}/message_templates?name=${encodeURIComponent(lookupName)}&fields=name,status,language,category,parameter_format,components`
    );

  if (!wabaId) {
    report.mismatches.push("WABA_ID_NOT_SET_IN_ENV");
    report.templateCheck = {
      ok: false,
      templateLookupSucceeded: false,
      skipped: true,
      detectedNodeType: "missing",
      reason: "Set WABA_ID (or WHATSAPP_WABA_ID) in server environment to inspect template metadata.",
    };
  } else if (!/^\d{5,25}$/.test(wabaId)) {
    report.mismatches.push("WABA_ID_NOT_NUMERIC");
    report.templateCheck = {
      ok: false,
      templateLookupSucceeded: false,
      skipped: true,
      detectedNodeType: "invalid_format",
      reason: "Invalid WABA_ID format.",
    };
  } else {
    try {
      const directTplRes = await queryTemplatesOnWaba(wabaId);

      if (directTplRes.ok && directTplRes.json) {
        const rawList = Array.isArray(directTplRes.json.data)
          ? directTplRes.json.data
          : [];
        const templates = inspectTemplates(rawList, lookupName);
        report.templateLookupSucceeded = templates.length > 0;
        report.templateCheck = {
          ok: true,
          templateLookupSucceeded: templates.length > 0,
          httpStatus: directTplRes.status,
          lookupName,
          lookupUsed: "configured_waba_id",
          detectedNodeType: "WhatsAppBusinessAccount",
          templates,
        };
      } else {
        const errText = `${directTplRes.error?.message || ""} ${directTplRes.error?.details || ""}`;
        const isNonExistingTemplatesField =
          directTplRes.error?.code === 100 &&
          /nonexisting field\s*\(message_templates\)/i.test(errText);

        let detectedNodeType = "unknown";
        let resolvedVia = null;
        let discoveredWabas = [];
        let fallbackTplResult = null;

        if (isNonExistingTemplatesField) {
          if (phoneId && wabaId === phoneId) {
            detectedNodeType = "WhatsAppBusinessPhoneNumber";
            report.mismatches.push(
              `WRONG_WABA_ID_TYPE: ${configuredWabaSource || "WABA_ID"} equals WHATSAPP_PHONE_NUMBER_ID (use the WhatsApp Business Account ID, not the Phone Number ID)`
            );
          } else {
            // Check whether the configured ID is a different Phone Number ID.
            const asPhone = await metaGet(
              `https://graph.facebook.com/v21.0/${encodeURIComponent(wabaId)}?fields=id,display_phone_number`
            );
            if (asPhone.ok && asPhone.json?.display_phone_number) {
              detectedNodeType = "WhatsAppBusinessPhoneNumber";
              report.mismatches.push(
                `WRONG_WABA_ID_TYPE: ${configuredWabaSource || "WABA_ID"} is a WhatsAppBusinessPhoneNumber node, not a WhatsApp Business Account (WABA) ID`
              );
            } else {
              // Check whether the configured ID is a Meta Business Portfolio ID owning/accessing WABAs.
              const ownedRes = await metaGet(
                `https://graph.facebook.com/v21.0/${encodeURIComponent(wabaId)}/owned_whatsapp_business_accounts?fields=id,name`
              );
              let edgeLabel = "discovered_owned_waba_id";
              let accounts =
                ownedRes.ok && Array.isArray(ownedRes.json?.data)
                  ? ownedRes.json.data
                  : [];

              if (accounts.length === 0) {
                const clientRes = await metaGet(
                  `https://graph.facebook.com/v21.0/${encodeURIComponent(wabaId)}/client_whatsapp_business_accounts?fields=id,name`
                );
                if (clientRes.ok && Array.isArray(clientRes.json?.data)) {
                  edgeLabel = "discovered_client_waba_id";
                  accounts = clientRes.json.data;
                }
              }

              if (accounts.length > 0) {
                detectedNodeType = "BusinessPortfolio";
                report.mismatches.push(
                  `WRONG_WABA_ID_TYPE: ${configuredWabaSource || "WABA_ID"} is a Business Portfolio ID, not a WABA ID (found ${accounts.length} accessible WABA(s); update ${configuredWabaSource || "WABA_ID"} to the real WABA ID from WhatsApp > API Setup)`
                );
                discoveredWabas = accounts.slice(0, 5).map(acc => {
                  const idStr = String(acc?.id || "");
                  if (idStr) sensitiveValues.push({ value: idStr, minLength: 5 });
                  return {
                    id: maskDiagnosticId(idStr),
                    name: sanitizeMetaErrorMessage(acc?.name, sensitiveValues),
                  };
                });

                // Probe discovered WABAs (GET-only) to retrieve template metadata without changing config.
                for (const acc of accounts.slice(0, 3)) {
                  const candidateId = String(acc?.id || "").trim();
                  if (!/^\d{5,25}$/.test(candidateId)) continue;
                  const candidateRes = await queryTemplatesOnWaba(candidateId);
                  if (candidateRes.ok && candidateRes.json) {
                    const list = Array.isArray(candidateRes.json.data)
                      ? candidateRes.json.data
                      : [];
                    if (list.length > 0 || !fallbackTplResult) {
                      resolvedVia = edgeLabel;
                      fallbackTplResult = {
                        httpStatus: candidateRes.status,
                        waba: maskDiagnosticId(candidateId),
                        rawList: list,
                      };
                    }
                    if (list.length > 0) break;
                  }
                }
              } else {
                report.mismatches.push(
                  `WRONG_WABA_ID_TYPE: ${configuredWabaSource || "WABA_ID"} does not expose message_templates (verify the WhatsApp Business Account ID in Meta WhatsApp > API Setup)`
                );
              }
            }
          }
        } else {
          report.mismatches.push(
            `WABA_TEMPLATE_CHECK_FAILED (status=${directTplRes.status}, code=${directTplRes.error?.code ?? "unknown"})`
          );
        }

        if (fallbackTplResult) {
          const templates = inspectTemplates(
            fallbackTplResult.rawList,
            lookupName
          );
          report.templateLookupSucceeded = templates.length > 0;
          report.templateCheck = {
            ok: templates.length > 0,
            templateLookupSucceeded: templates.length > 0,
            httpStatus: fallbackTplResult.httpStatus,
            lookupName,
            lookupUsed: resolvedVia,
            detectedNodeType,
            configuredWabaError: directTplRes.error,
            discoveredWabas,
            resolvedWaba: fallbackTplResult.waba,
            templates,
          };
        } else {
          report.templateCheck = {
            ok: false,
            templateLookupSucceeded: false,
            httpStatus: directTplRes.status,
            lookupName,
            lookupUsed: "configured_waba_id",
            detectedNodeType,
            ...(discoveredWabas.length ? { discoveredWabas } : {}),
            error: directTplRes.error,
          };
        }
      }
    } catch (err) {
      report.mismatches.push("WABA_TEMPLATE_REQUEST_FAILED");
      report.templateCheck = {
        ok: false,
        templateLookupSucceeded: false,
        httpStatus: null,
        error: sanitizeMetaErrorMessage(err?.message || "network_error", sensitiveValues),
      };
    }
  }

  return report;
}

const ALLOWED_WA_WEBHOOK_STATUSES = new Set([
  "sent",
  "delivered",
  "read",
  "failed",
  "deleted",
  "warning",
]);
const WEBHOOK_DEDUP_TTL_MS = 24 * 60 * 60 * 1000;
const WEBHOOK_DEDUP_MAX_KEYS = 5000;
const processedWebhookStatuses = new Map();

function pruneWebhookDedupCache(now) {
  if (processedWebhookStatuses.size < 200) return;
  for (const [key, ts] of processedWebhookStatuses.entries()) {
    if (now - ts >= WEBHOOK_DEDUP_TTL_MS) processedWebhookStatuses.delete(key);
  }
  while (processedWebhookStatuses.size >= WEBHOOK_DEDUP_MAX_KEYS) {
    const oldestKey = processedWebhookStatuses.keys().next().value;
    if (!oldestKey) break;
    processedWebhookStatuses.delete(oldestKey);
  }
}

export function verifyMetaWebhookSignature(rawBody, signatureHeader, appSecret) {
  const secret = String(appSecret || "").trim();
  if (!secret) return { ok: false, status: 503, error: "Webhook secret not configured." };
  if (!Buffer.isBuffer(rawBody)) return { ok: false, status: 400, error: "Invalid request body." };

  const match = String(signatureHeader || "").trim().match(/^sha256=([0-9a-f]{64})$/i);
  if (!match) return { ok: false, status: 401, error: "Missing or invalid signature." };

  const expected = crypto.createHmac("sha256", secret).update(rawBody).digest();
  const received = Buffer.from(match[1], "hex");
  if (expected.length !== received.length || !crypto.timingSafeEqual(expected, received)) {
    return { ok: false, status: 401, error: "Invalid signature." };
  }
  return { ok: true };
}

export function verifyMetaWebhookChallenge(query, verifyToken) {
  const expectedToken = String(verifyToken || "").trim();
  if (!expectedToken) return { ok: false, status: 503, error: "Webhook verify token not configured." };

  const mode = String(query?.["hub.mode"] || "").trim();
  const providedToken = String(query?.["hub.verify_token"] || "");
  const challenge = String(query?.["hub.challenge"] || "");

  if (mode !== "subscribe" || !challenge || !/^[A-Za-z0-9._-]{1,128}$/.test(challenge)) {
    return { ok: false, status: 403, error: "Verification failed." };
  }
  const a = Buffer.from(providedToken, "utf8");
  const b = Buffer.from(expectedToken, "utf8");
  if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) {
    return { ok: false, status: 403, error: "Verification failed." };
  }
  return { ok: true, challenge };
}

export function processWhatsAppStatusWebhook(payload, now = Date.now()) {
  if (!payload || typeof payload !== "object" || payload.object !== "whatsapp_business_account") {
    return { processed: 0, duplicates: 0, ignored: 1 };
  }
  const entries = Array.isArray(payload.entry) ? payload.entry.slice(0, 20) : [];
  const sensitiveValues = [
    { value: String(process.env.WHATSAPP_CLOUD_TOKEN || "").trim(), minLength: 4 },
    { value: String(process.env.WHATSAPP_APP_SECRET || "").trim(), minLength: 4 },
    { value: String(process.env.WHATSAPP_PHONE_NUMBER_ID || "").trim(), minLength: 5 },
    { value: getWhatsAppRecipientDigits(), minLength: 6 },
  ];
  let processed = 0;
  let duplicates = 0;
  let ignored = 0;

  pruneWebhookDedupCache(now);

  for (const entry of entries) {
    const changes = Array.isArray(entry?.changes) ? entry.changes.slice(0, 20) : [];
    for (const change of changes) {
      if (change?.field !== "messages") {
        ignored += 1;
        continue;
      }
      const statuses = Array.isArray(change?.value?.statuses)
        ? change.value.statuses.slice(0, 50)
        : [];
      for (const st of statuses) {
        const rawId = typeof st?.id === "string" ? st.id.trim() : "";
        const wamid = WAMID_RE.test(rawId) ? rawId : null;
        const rawStatus = typeof st?.status === "string" ? st.status.trim().toLowerCase() : "";
        const status = ALLOWED_WA_WEBHOOK_STATUSES.has(rawStatus) ? rawStatus : null;
        const tsDigits = String(st?.timestamp || "").replace(/\D/g, "");
        const timestampSec = /^\d{9,12}$/.test(tsDigits) ? Number(tsDigits) : null;
        const timestampIso = timestampSec ? new Date(timestampSec * 1000).toISOString() : null;

        if (!wamid || !status) {
          ignored += 1;
          continue;
        }
        const dedupKey = `${wamid}:${status}:${timestampSec ?? "na"}`;
        if (processedWebhookStatuses.has(dedupKey)) {
          duplicates += 1;
          continue;
        }
        processedWebhookStatuses.set(dedupKey, now);
        const errors = Array.isArray(st?.errors)
          ? st.errors.slice(0, 5).map(e => ({
              code: typeof e?.code === "number" && Number.isFinite(e.code) ? e.code : null,
              title: sanitizeMetaErrorMessage(e?.title, sensitiveValues),
              message: sanitizeMetaErrorMessage(e?.message, sensitiveValues),
              details: sanitizeMetaErrorMessage(e?.error_data?.details, sensitiveValues),
            }))
          : [];

        // Never log recipient_id, contacts, message content, or tokens.
        console.info(
          "[lead-alert] whatsapp_status_webhook:",
          JSON.stringify({ wamid, status, timestamp: timestampIso, timestampSec, errors })
        );
        processed += 1;
      }
    }
  }
  return { processed, duplicates, ignored };
}