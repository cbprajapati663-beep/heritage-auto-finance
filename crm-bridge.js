/* Heritage Auto Finance — Direct CRM Enquiry Form Bridge
   Reuses shared validation, spam cooldown, repeat-phone tagging, and status helpers
   from window.hafFormUtils (services-upgrade.js) to eliminate code duplication.
   Saves directly to CRM-New-Test (heritage-crm-f179a, tenant "heritage auto finance")
   plus non-blocking backup copy in built-in /admin.html CRM. */
import { initializeApp, getApps, getApp } from "https://www.gstatic.com/firebasejs/11.4.0/firebase-app.js";
import {
  getFirestore,
  collection,
  addDoc,
  serverTimestamp,
} from "https://www.gstatic.com/firebasejs/11.4.0/firebase-firestore.js";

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
  if (lower.includes("refinance")) return "Refinance";
  if (lower.includes("used")) return "Used";
  if (lower.includes("commercial")) return "Commercial";
  if (lower.includes("new car") || lower.includes("new vehicle")) return "New";
  return "Other";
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

// Reusable CRM bridge exposed to all dedicated service pages (single integration point).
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

function bindEnquiryForm() {
  const form = document.getElementById("directWhatsAppEnquiry");
  const utils = window.hafFormUtils;
  if (!form || !utils || form.dataset.crmBound) return;
  form.dataset.crmBound = "true";

  const {
    COOLDOWN_MS,
    clean,
    extractMobile10,
    isValidMobile,
    hasSensitiveData,
    getLastSubmitTs,
    recordSubmitTs,
    isRecentDuplicate,
    markPhoneSubmitted,
    showStatus,
    buildWhatsAppUrl,
  } = utils;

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
    return buildWhatsAppUrl(lines);
  }

  function sanitizeAlertLogText(raw, maxLen = 120) {
    return String(raw || "")
      .replace(/Bearer\s+[A-Za-z0-9._~+/=-]+/gi, "Bearer [redacted]")
      .replace(/\bEAA[A-Za-z0-9]+\b/g, "[redacted-token]")
      .replace(/[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/gi, "[redacted-email]")
      .replace(/\d{7,}/g, "[redacted-digits]")
      .replace(/[\u0000-\u001F\u007F]/g, " ")
      .replace(/\s+/g, " ")
      .trim()
      .slice(0, maxLen);
  }

  function triggerLeadAlert(leadAlertUrl, alertPayload) {
    fetch(leadAlertUrl, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(alertPayload),
      keepalive: true,
    })
      .then(async res => {
        let data = null;
        try {
          data = await res.json();
        } catch {
          data = null;
        }
        if (!res.ok) {
          const reason = data && typeof data.error === "string"
            ? sanitizeAlertLogText(data.error)
            : "http_error";
          console.warn("[lead-alert] request failed:", {
            status: res.status,
            error: reason,
          });
          return;
        }
        if (data && data.ok === false) {
          const reason = typeof data.error === "string"
            ? sanitizeAlertLogText(data.error)
            : "alert_rejected";
          console.warn("[lead-alert] request rejected:", {
            status: res.status,
            error: reason,
          });
        }
      })
      .catch(err => {
        console.warn("[lead-alert] request error:", {
          error: sanitizeAlertLogText(err && err.message ? err.message : "network_error"),
        });
      });
  }

  let isSubmitting = false;

  form.addEventListener("submit", async event => {
    event.preventDefault();
    if (isSubmitting) return;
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
    if (!isValidMobile(phone)) {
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
    isSubmitting = true;
    if (submitBtn) {
      submitBtn.disabled = true;
      submitBtn.textContent = "Submitting...";
    }
    showStatus(statusEl, "Saving your enquiry...");

    const payload = { name, phone, mobile10, city, enquiryType, loanAmount, message, isDuplicate };
    const waUrl = buildOptionalWaUrl(payload);
    let crmSaved = false;
    let backupSaved = false;

    try {
      const saveResult = await window.heritageSaveLead(payload);
      crmSaved = Boolean(saveResult && saveResult.crmSaved);
      backupSaved = Boolean(saveResult && saveResult.backupSaved);

      if (crmSaved || backupSaved) {
        recordSubmitTs(now);
        markPhoneSubmitted(mobile10, now);
        const leadAlertUrl =
          (window.hafFormUtils && typeof window.hafFormUtils.getLeadAlertUrl === "function"
            ? window.hafFormUtils.getLeadAlertUrl()
            : "/api/lead-alert");
        triggerLeadAlert(leadAlertUrl, {
          name,
          phone: mobile10,
          city,
          enquiryType,
          loanAmount,
          message,
          isDuplicate,
          website: "",
        });
        const confirmationMsg = isDuplicate
          ? "✓ Enquiry updated! We already received a request from this number recently — your note has been flagged as a repeat enquiry."
          : "✓ Enquiry submitted! Our team will call you back shortly.";
        showStatus(statusEl, confirmationMsg, waUrl, "Optional: Also chat on WhatsApp ↗");
        form.reset();
      } else {
        showStatus(statusEl, "Could not save your enquiry right now. Please tap below to reach us:", waUrl, "Send Enquiry on WhatsApp ↗");
      }
    } catch (err) {
      console.warn("[crm-bridge] enquiry save failed:", {
        error: sanitizeAlertLogText(err && err.message ? err.message : "save_error"),
      });
      showStatus(statusEl, "Could not save your enquiry right now. Please tap below to reach us:", waUrl, "Send Enquiry on WhatsApp ↗");
    } finally {
      isSubmitting = false;
      if (submitBtn) {
        submitBtn.disabled = false;
        submitBtn.textContent = oldLabel || "Submit Enquiry";
      }
    }
  });
}

if (document.readyState === "loading") {
  document.addEventListener("DOMContentLoaded", bindEnquiryForm, { once: true });
} else {
  bindEnquiryForm();
}
