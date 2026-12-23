/* Heritage Auto Finance — Direct CRM Enquiry Form Bridge
   Includes honeypot spam guard, 30-second submit cooldown, fake-number check,
   and 24h same-device duplicate mobile tagging (no public Firestore reads).
   Saves directly to CRM-New-Test (heritage-crm-f179a, tenant "heritage auto finance")
   plus non-blocking backup copy in built-in /admin.html CRM. */
import { initializeApp, getApps, getApp } from "https://www.gstatic.com/firebasejs/11.4.0/firebase-app.js";
import {
  getFirestore,
  collection,
  addDoc,
  serverTimestamp,
} from "https://www.gstatic.com/firebasejs/11.4.0/firebase-firestore.js";

const WHATSAPP_NUMBER = "917600211085";
const CRM_APP_NAME = "heritageCrm";
const CRM_TENANT_ID = "heritage auto finance";
const CRM_FIREBASE_CONFIG = {
  apiKey: "AIzaSyACLaRm5yH301JVqlvl8KYglANOc3uh6w",
  authDomain: "heritage-crm-f179a.firebaseapp.com",
  projectId: "heritage-crm-f179a",
  storageBucket: "heritage-crm-f179a.firebasestorage.app",
  messagingSenderId: "434634669830",
  appId: "1:434634669830:web:afa939caa85df772066887",
};

const PHONE_RE = /^[+0-9 ()\-]{8,20}$/;
const OBVIOUS_FAKE_PHONES = new Set(["1234567890", "0123456789", "9876543210", "0987654321"]);
const COOLDOWN_MS = 30 * 1000;
const DUPLICATE_TTL_MS = 24 * 60 * 60 * 1000;
const STORAGE_LAST_SUBMIT = "haf_last_enquiry_ts";
const STORAGE_RECENT_PHONES = "haf_recent_enquiry_phones";

let lastSubmitFallbackTs = 0;
const recentPhonesFallback = new Map();

let backupDbPromise = null;
function getBackupDb() {
  if (!backupDbPromise) {
    backupDbPromise = fetch("/firebase-applet-config.json")
      .then(r => r.json())
      .then(cfg => {
        const app = getApps().some(a => a.name === "[DEFAULT]") ? getApp() : initializeApp(cfg);
        return getFirestore(app, cfg.firestoreDatabaseId);
      });
  }
  return backupDbPromise;
}

let crmDbInstance = null;
function getCrmDb() {
  if (!crmDbInstance) {
    const existing = getApps().find(a => a.name === CRM_APP_NAME);
    const crmApp = existing || initializeApp(CRM_FIREBASE_CONFIG, CRM_APP_NAME);
    crmDbInstance = getFirestore(crmApp);
  }
  return crmDbInstance;
}

function getLastSubmitTs() {
  let stored = 0;
  try {
    stored = Number(window.localStorage.getItem(STORAGE_LAST_SUBMIT)) || 0;
  } catch { /* storage blocked */ }
  return Math.max(lastSubmitFallbackTs, stored);
}

function recordSubmitTs(ts) {
  lastSubmitFallbackTs = ts;
  try {
    window.localStorage.setItem(STORAGE_LAST_SUBMIT, String(ts));
  } catch { /* storage blocked */ }
}

function readRecentPhones(now) {
  const map = new Map(recentPhonesFallback);
  try {
    const raw = window.localStorage.getItem(STORAGE_RECENT_PHONES);
    if (raw) {
      const parsed = JSON.parse(raw);
      if (parsed && typeof parsed === "object") {
        for (const [phone, ts] of Object.entries(parsed)) {
          if (typeof ts === "number" && now - ts < DUPLICATE_TTL_MS) {
            map.set(phone, ts);
          }
        }
      }
    }
  } catch { /* storage blocked or invalid JSON */ }
  for (const [phone, ts] of map.entries()) {
    if (now - ts >= DUPLICATE_TTL_MS) map.delete(phone);
  }
  return map;
}

function isRecentDuplicate(mobile10, now) {
  const map = readRecentPhones(now);
  return map.has(mobile10);
}

function markPhoneSubmitted(mobile10, now) {
  recentPhonesFallback.set(mobile10, now);
  const map = readRecentPhones(now);
  map.set(mobile10, now);
  // Cap stored entries to keep storage tiny.
  const entries = Array.from(map.entries()).slice(-20);
  try {
    window.localStorage.setItem(STORAGE_RECENT_PHONES, JSON.stringify(Object.fromEntries(entries)));
  } catch { /* storage blocked */ }
}

function hasSensitiveData(text) {
  const value = String(text || "");
  return /\b\d{4}[\s-]?\d{4}[\s-]?\d{4}\b/.test(value) ||
    /\b[A-Z]{5}\d{4}[A-Z]\b/i.test(value) ||
    /\b(otp|password|pin|cvv|netbanking)\b/i.test(value);
}

function clean(val, max) {
  return String(val || "").replace(/[\u0000-\u001F\u007F]/g, " ").replace(/\s+/g, " ").trim().slice(0, max);
}

function getIndiaTodayIso() {
  try {
    return new Intl.DateTimeFormat("en-CA", {
      timeZone: "Asia/Kolkata",
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
    }).format(new Date());
  } catch {
    return new Date().toISOString().slice(0, 10);
  }
}

function mapVehicleType(enquiryType) {
  const lower = String(enquiryType || "").toLowerCase();
  if (lower.includes("home loan")) return "Home Loan";
  if (lower.includes("insurance")) return "Insurance";
  if (lower.includes("used") || lower.includes("refinance")) return "Used";
  if (lower.includes("commercial")) return "Commercial";
  return "New";
}

function extractMobile10(phone) {
  const digits = String(phone || "").replace(/\D/g, "");
  return digits.length > 10 ? digits.slice(-10) : digits;
}

function buildOptionalWaUrl({ name, mobile10, city, enquiryType, loanAmount, message }) {
  const lines = [
    "Hello Heritage Auto Finance, I submitted an enquiry on your website.",
    `Name: ${name}`,
    `Mobile: ${mobile10}`,
    `Service: ${enquiryType}`,
  ];
  if (city) lines.push(`City: ${city}`);
  if (loanAmount > 0) lines.push(`Approx. Loan Amount: ₹ ${loanAmount.toLocaleString("en-IN")}`);
  if (message) lines.push(`Details: ${message}`);
  const note = typeof window.heritageGetEnquirySourceNote === "function"
    ? window.heritageGetEnquirySourceNote()
    : "";
  const url = new URL("https://wa.me/" + WHATSAPP_NUMBER);
  url.searchParams.set("text", lines.join("\n") + note);
  return url.toString();
}

async function saveToHeritageCrm({ name, mobile10, city, enquiryType, loanAmount, message, isDuplicate }) {
  const today = getIndiaTodayIso();
  const dupTag = isDuplicate ? " [Possible Repeat Enquiry — same mobile within 24h]" : "";
  const baseNote = message ? `${message} [Website Enquiry: ${enquiryType}]` : `Website Enquiry: ${enquiryType}`;
  const noteText = (baseNote + dupTag).slice(0, 600);
  const db = getCrmDb();

  await addDoc(collection(db, "leads"), {
    name,
    mobile: mobile10,
    city,
    vehRegNo: "",
    vehType: mapVehicleType(enquiryType),
    vehModel: `${enquiryType} (Website)`,
    dealerName: isDuplicate ? "Direct Website Enquiry (Repeat)" : "Direct Website Enquiry",
    loanAmount,
    approvedAmount: 0,
    disbursedAmount: 0,
    disbursedDate: "",
    bankNbfc: "",
    status: "New",
    followDate: today,
    lastConv: noteText,
    tenantId: CRM_TENANT_ID,
    createdBy: CRM_TENANT_ID,
    leadDate: today,
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
    createdByUser: "Website Enquiry Form",
    createdByUserId: "",
    createdByUserRole: "Website",
    updatedBy: "website",
    updatedByUserId: "",
    updatedByUserName: "Website Enquiry Form",
    updatedByUserRole: "Website",
    branchId: "",
    branchName: "",
    commRate: 1.5,
    commAmount: 0,
    dealerCut: 0,
    netComm: 0,
    payoutStatus: "Pending",
    holdAmount: 0,
    holdReason: "None",
    holdRemarks: "",
    holdStatus: "None",
    rtoCharges: 0,
    rtoStatus: "Pending",
  });
}

async function saveToBackupCrm({ name, phone, city, enquiryType, loanAmount, message, isDuplicate }) {
  const db = await getBackupDb();
  const note = isDuplicate
    ? `${message ? message + " " : ""}[Possible Repeat Enquiry]`.slice(0, 600)
    : message;
  await addDoc(collection(db, "leads"), {
    name,
    phone,
    city,
    enquiryType,
    vehiclePrice: loanAmount,
    message: note,
    source: "website_enquiry_form",
    adminNotes: isDuplicate ? "Possible repeat mobile submission within 24h." : "",
    status: "New",
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  });
}

// Reusable CRM bridge exposed to dedicated Home Loan & Insurance pages (single integration point).
window.heritageSaveLead = async function heritageSaveLead(payload) {
  const [crmRes, backupRes] = await Promise.allSettled([
    saveToHeritageCrm(payload),
    saveToBackupCrm(payload),
  ]);
  if (crmRes.status === "rejected") {
    console.warn("Heritage CRM direct sync failed:", crmRes.reason?.message || crmRes.reason);
  }
  if (backupRes.status === "rejected") {
    console.warn("Backup CRM sync warning:", backupRes.reason?.message || backupRes.reason);
  }
  return {
    crmSaved: crmRes.status === "fulfilled",
    backupSaved: backupRes.status === "fulfilled",
  };
};

function showStatus(statusEl, prefixText, waUrl, linkText) {
  if (!statusEl) return;
  statusEl.replaceChildren();
  statusEl.appendChild(document.createTextNode(prefixText));
  if (waUrl && linkText) {
    statusEl.appendChild(document.createElement("br"));
    const a = document.createElement("a");
    a.href = waUrl;
    a.target = "_blank";
    a.rel = "noopener noreferrer";
    a.className = "wa-direct-fallback-link";
    a.textContent = linkText;
    statusEl.appendChild(a);
  }
}

function bindEnquiryForm() {
  const form = document.getElementById("directWhatsAppEnquiry");
  if (!form || form.dataset.crmBound) return;
  form.dataset.crmBound = "true";

  const nameEl = document.getElementById("waEnquiryName");
  const phoneEl = document.getElementById("waEnquiryPhone");
  const cityEl = document.getElementById("waEnquiryCity");
  const typeEl = document.getElementById("waEnquiryType");
  const amountEl = document.getElementById("waEnquiryAmount");
  const msgEl = document.getElementById("waEnquiryMessage");
  const hpEl = document.getElementById("waEnquiryWebsite");
  const warnEl = document.getElementById("waPrivacyWarning");
  const statusEl = document.getElementById("waEnquiryStatus");
  const submitBtn = document.getElementById("waEnquirySubmitBtn") || form.querySelector('button[type="submit"]');

  if (msgEl && warnEl) {
    msgEl.addEventListener("input", () => {
      warnEl.hidden = !hasSensitiveData(msgEl.value);
    });
  }

  form.addEventListener("submit", async event => {
    event.preventDefault();
    if (!form.reportValidity()) return;

    // 1. Honeypot spam guard: bots fill hidden fields — drop silently.
    if (hpEl && String(hpEl.value || "").trim().length > 0) {
      showStatus(statusEl, "✓ Enquiry submitted! Our team will call you back shortly.");
      form.reset();
      return;
    }

    // 2. 30-second cooldown guard against rapid duplicate clicks / bots.
    const now = Date.now();
    const elapsed = now - getLastSubmitTs();
    if (getLastSubmitTs() > 0 && elapsed < COOLDOWN_MS) {
      const waitSec = Math.max(1, Math.ceil((COOLDOWN_MS - elapsed) / 1000));
      showStatus(statusEl, `Please wait ${waitSec}s before sending another enquiry.`);
      return;
    }

    const name = clean(nameEl?.value, 80);
    const phone = clean(phoneEl?.value, 20);
    const mobile10 = extractMobile10(phone);
    const city = clean(cityEl?.value, 60);
    const enquiryType = clean(typeEl?.value, 50);
    const loanAmount = Math.max(0, Math.min(100000000, Math.round(Number(amountEl?.value) || 0)));
    const message = clean(msgEl?.value, 500);

    if (name.length < 2) {
      showStatus(statusEl, "Please enter your name (at least 2 characters).");
      nameEl?.focus();
      return;
    }
    if (
      !PHONE_RE.test(phone) ||
      mobile10.length !== 10 ||
      /^(\d)\1+$/.test(mobile10) ||
      OBVIOUS_FAKE_PHONES.has(mobile10)
    ) {
      showStatus(statusEl, "Please enter a valid 10-digit mobile number.");
      phoneEl?.focus();
      return;
    }
    if (!enquiryType) {
      showStatus(statusEl, "Please choose a loan or insurance service.");
      typeEl?.focus();
      return;
    }
    if (hasSensitiveData(message)) {
      if (warnEl) warnEl.hidden = false;
      showStatus(statusEl, "For your safety, please remove Aadhaar, PAN, OTP, or password first.");
      msgEl?.focus();
      return;
    }
    if (warnEl) warnEl.hidden = true;

    const isDuplicate = isRecentDuplicate(mobile10, now);

    const oldLabel = submitBtn ? submitBtn.textContent : "";
    if (submitBtn) {
      submitBtn.disabled = true;
      submitBtn.textContent = "Submitting...";
    }
    showStatus(statusEl, "Saving your enquiry...");

    const payload = { name, phone, mobile10, city, enquiryType, loanAmount, message, isDuplicate };
    const [crmRes, backupRes] = await Promise.allSettled([
      saveToHeritageCrm(payload),
      saveToBackupCrm(payload),
    ]);

    if (crmRes.status === "rejected") {
      console.warn("Heritage CRM direct sync failed (check heritage-crm-f179a Firestore rules):", crmRes.reason?.message || crmRes.reason);
    }
    if (backupRes.status === "rejected") {
      console.warn("Backup CRM sync warning:", backupRes.reason?.message || backupRes.reason);
    }

    const waUrl = buildOptionalWaUrl(payload);
    if (crmRes.status === "fulfilled" || backupRes.status === "fulfilled") {
      recordSubmitTs(now);
      markPhoneSubmitted(mobile10, now);
      // Fire-and-forget instant Email/WhatsApp alert via server-side endpoint.
      fetch("/api/lead-alert", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          name,
          phone: mobile10,
          city,
          enquiryType,
          loanAmount,
          message,
          isDuplicate,
          website: "",
        }),
        keepalive: true,
      }).catch(() => {});
      const confirmationMsg = isDuplicate
        ? "✓ Enquiry updated! We already received a request from this number recently — your note has been flagged as a repeat enquiry."
        : "✓ Enquiry submitted! Our team will call you back shortly.";
      showStatus(statusEl, confirmationMsg, waUrl, "Optional: Also chat on WhatsApp ↗");
      form.reset();
    } else {
      showStatus(statusEl, "Could not save your enquiry right now. Please tap below to reach us:", waUrl, "Send Enquiry on WhatsApp ↗");
    }

    if (submitBtn) {
      submitBtn.disabled = false;
      submitBtn.textContent = oldLabel || "Submit Enquiry";
    }
  });
}

if (document.readyState === "loading") {
  document.addEventListener("DOMContentLoaded", bindEnquiryForm, { once: true });
} else {
  bindEnquiryForm();
}
