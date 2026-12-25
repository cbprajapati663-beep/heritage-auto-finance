/* Heritage Auto Finance — Navigation Dropdown, Dynamic Insurance & Home Loan Form Controller
   Reuses window.heritageSaveLead from crm-bridge.js (single CRM connection, zero duplication).
   Includes honeypot spam guard, 30s cooldown, fake-mobile rejection, sensitive-data check,
   non-blocking /api/lead-alert dispatch, and pre-filled WhatsApp enquiry fallback. */
(function () {
  "use strict";

  const WHATSAPP_NUMBER = "917600211085";
  const PHONE_RE = /^[+0-9 ()\-]{8,20}$/;
  const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;
  const OBVIOUS_FAKE_PHONES = new Set(["1234567890", "0123456789", "9876543210", "0987654321"]);
  const COOLDOWN_MS = 30 * 1000;
  const DUPLICATE_TTL_MS = 24 * 60 * 60 * 1000;
  const STORAGE_LAST_SUBMIT = "haf_last_enquiry_ts";
  const STORAGE_RECENT_PHONES = "haf_recent_enquiry_phones";

  let lastSubmitFallbackTs = 0;
  const recentPhonesFallback = new Map();

  // Dynamic Insurance Category → Product Types catalog
  const INSURANCE_CATALOG = {
    "Motor Insurance": [
      "Private Car Insurance",
      "Two-Wheeler Insurance",
      "Commercial Vehicle Insurance",
      "Third-Party Insurance",
      "Comprehensive Motor Insurance",
      "Own Damage Insurance",
      "Motor Insurance Renewal",
      "Motor Insurance Transfer",
    ],
    "Health Insurance": [
      "Individual Health Insurance",
      "Family Floater Health Insurance",
      "Senior Citizen Health Insurance",
      "Critical Illness Insurance",
      "Top-up and Super Top-up Health Insurance",
      "Group Health Insurance",
    ],
    "Life Insurance": [
      "Term Life Insurance",
      "Whole Life Insurance",
      "Endowment Insurance",
      "ULIP Insurance",
      "Child Insurance Plans",
      "Retirement and Pension Insurance Plans",
    ],
    "Property & Home Insurance": [
      "Home Insurance",
      "Building Insurance",
      "Home Contents Insurance",
      "Fire Insurance",
      "Burglary Insurance",
      "Commercial Property Insurance",
    ],
    "Travel Insurance": [
      "Domestic Travel Insurance",
      "International Travel Insurance",
      "Student Travel Insurance",
      "Senior Citizen Travel Insurance",
      "Travel Medical Insurance",
    ],
    "Business & Commercial Insurance": [
      "Shop Insurance",
      "Office Insurance",
      "Business Insurance",
      "Fire and Special Perils Insurance",
      "Marine Insurance",
      "Goods in Transit Insurance",
      "Public Liability Insurance",
      "Professional Indemnity Insurance",
      "Employee Group Insurance",
    ],
    "Personal & Other Insurance": [
      "Personal Accident Insurance",
      "Cyber Insurance",
      "Gadget Insurance",
      "Mobile Insurance",
      "Two-Wheeler Personal Accident Cover",
      "Other General Insurance Product",
    ],
  };

  function clean(val, max) {
    return String(val || "")
      .replace(/[\u0000-\u001F\u007F]/g, " ")
      .replace(/\s+/g, " ")
      .trim()
      .slice(0, max);
  }

  function extractMobile10(phone) {
    const digits = String(phone || "").replace(/\D/g, "");
    return digits.length > 10 ? digits.slice(-10) : digits;
  }

  function isValidMobile(phone) {
    const m = extractMobile10(phone);
    return (
      PHONE_RE.test(phone) &&
      m.length === 10 &&
      !/^(\d)\1+$/.test(m) &&
      !OBVIOUS_FAKE_PHONES.has(m)
    );
  }

  function hasSensitiveData(text) {
    const value = String(text || "");
    return (
      /\b\d{4}[\s-]?\d{4}[\s-]?\d{4}\b/.test(value) ||
      /\b[A-Z]{5}\d{4}[A-Z]\b/i.test(value) ||
      /\b(otp|password|pin|cvv|netbanking)\b/i.test(value)
    );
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
    } catch { /* storage blocked */ }
    for (const [phone, ts] of map.entries()) {
      if (now - ts >= DUPLICATE_TTL_MS) map.delete(phone);
    }
    return map;
  }

  function isRecentDuplicate(mobile10, now) {
    return readRecentPhones(now).has(mobile10);
  }

  function markPhoneSubmitted(mobile10, now) {
    recentPhonesFallback.set(mobile10, now);
    const map = readRecentPhones(now);
    map.set(mobile10, now);
    const entries = Array.from(map.entries()).slice(-20);
    try {
      window.localStorage.setItem(STORAGE_RECENT_PHONES, JSON.stringify(Object.fromEntries(entries)));
    } catch { /* storage blocked */ }
  }

  function showStatus(el, text, waUrl, linkLabel) {
    if (!el) return;
    el.replaceChildren();
    el.appendChild(document.createTextNode(text));
    if (waUrl && linkLabel) {
      el.appendChild(document.createElement("br"));
      const a = document.createElement("a");
      a.href = waUrl;
      a.target = "_blank";
      a.rel = "noopener noreferrer";
      a.textContent = linkLabel;
      el.appendChild(a);
    }
  }

  function buildWhatsAppUrl(lines) {
    const url = new URL("https://wa.me/" + WHATSAPP_NUMBER);
    const note = typeof window.heritageGetEnquirySourceNote === "function"
      ? window.heritageGetEnquirySourceNote()
      : "";
    url.searchParams.set("text", lines.join("\n") + note);
    return url.toString();
  }

  // Shared form helpers reused by crm-bridge.js (single source of truth, zero duplication).
  window.hafFormUtils = {
    WHATSAPP_NUMBER,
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
    getLeadAlertUrl,
  };

  function getLeadAlertUrl() {
    const rawBase = String(window.HAF_PUBLIC_API_BASE_URL || "").trim();
    if (!rawBase) return "/api/lead-alert";
    try {
      const parsed = new URL(rawBase);
      if (parsed.protocol === "https:") {
        return `${parsed.origin}/api/lead-alert`;
      }
    } catch {
      // Fall back to relative path when PUBLIC_API_BASE_URL is invalid.
    }
    return "/api/lead-alert";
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

  function triggerLeadAlert(alertPayload) {
    fetch(getLeadAlertUrl(), {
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

  async function saveEnquiryToCrmAndAlert(payload, alertPayload) {
    if (typeof window.heritageSaveLead !== "function") {
      console.warn("[lead-alert] skipped: save handler unavailable");
      return false;
    }
    let saved = false;
    try {
      const res = await window.heritageSaveLead(payload);
      saved = Boolean(res && (res.crmSaved || res.backupSaved));
    } catch (err) {
      console.warn("[lead-alert] enquiry save failed:", {
        error: sanitizeAlertLogText(err && err.message ? err.message : "save_error"),
      });
      saved = false;
    }
    if (saved) {
      triggerLeadAlert(alertPayload);
    }
    return saved;
  }

  /* === 1. ACCESSIBLE NAVIGATION DROPDOWN & MOBILE TOGGLE === */
  function initNavigation() {
    const nav = document.querySelector('nav[aria-label="Main navigation"]');
    if (!nav) return;

    const mobileToggle = nav.querySelector(".nav-mobile-toggle");
    const dropdown = nav.querySelector(".nav-dropdown");
    const dropTrigger = nav.querySelector(".nav-dropdown-trigger");

    const closeDropdown = () => {
      if (!dropdown || !dropTrigger) return;
      dropdown.classList.remove("is-open");
      dropTrigger.setAttribute("aria-expanded", "false");
    };

    const closeMobile = () => {
      if (!mobileToggle) return;
      nav.classList.remove("is-mobile-open");
      mobileToggle.setAttribute("aria-expanded", "false");
      mobileToggle.textContent = "☰";
      closeDropdown();
    };

    if (mobileToggle) {
      mobileToggle.addEventListener("click", () => {
        const open = nav.classList.toggle("is-mobile-open");
        mobileToggle.setAttribute("aria-expanded", String(open));
        mobileToggle.textContent = open ? "✕" : "☰";
        if (!open) closeDropdown();
      });
    }

    if (dropdown && dropTrigger) {
      dropTrigger.addEventListener("click", evt => {
        evt.stopPropagation();
        const open = dropdown.classList.toggle("is-open");
        dropTrigger.setAttribute("aria-expanded", String(open));
      });
    }

    nav.querySelectorAll("a").forEach(link => {
      link.addEventListener("click", () => {
        closeDropdown();
        closeMobile();
      });
    });

    document.addEventListener("click", evt => {
      if (!nav.contains(evt.target)) {
        closeDropdown();
      }
    });

    document.addEventListener("keydown", evt => {
      if (evt.key === "Escape") {
        closeDropdown();
        closeMobile();
      }
    });
  }

  /* === 2. SERVICE PAGE FAQ ACCORDION === */
  function initServiceFaqs() {
    document.querySelectorAll(".svc-faq-trigger").forEach(btn => {
      btn.addEventListener("click", () => {
        const item = btn.closest(".svc-faq-item");
        if (!item) return;
        const expanded = item.classList.toggle("is-open");
        btn.setAttribute("aria-expanded", String(expanded));
      });
    });
  }

  /* === 3. INSURANCE CATEGORY FILTER TABS === */
  function initInsuranceFilters() {
    const filterBtns = document.querySelectorAll("[data-ins-filter]");
    const cards = document.querySelectorAll("[data-ins-category-card]");
    if (filterBtns.length === 0 || cards.length === 0) return;

    filterBtns.forEach(btn => {
      btn.addEventListener("click", () => {
        const target = btn.getAttribute("data-ins-filter") || "all";
        filterBtns.forEach(b => {
          const active = b === btn;
          b.classList.toggle("is-active", active);
          b.setAttribute("aria-pressed", String(active));
        });
        cards.forEach(card => {
          const cat = card.getAttribute("data-ins-category-card");
          card.hidden = target !== "all" && cat !== target;
        });
      });
    });
  }

  /* === 4. DYNAMIC INSURANCE ENQUIRY FORM === */
  function populateInsuranceTypes(categorySelect, typeSelect, preferredType) {
    const category = categorySelect.value;
    const types = INSURANCE_CATALOG[category] || [];
    typeSelect.replaceChildren();

    const placeholder = document.createElement("option");
    placeholder.value = "";
    placeholder.textContent = types.length > 0 ? "Select insurance type" : "Choose a category first";
    typeSelect.appendChild(placeholder);

    types.forEach(label => {
      const opt = document.createElement("option");
      opt.value = label;
      opt.textContent = label;
      typeSelect.appendChild(opt);
    });

    typeSelect.disabled = types.length === 0;
    if (preferredType && types.includes(preferredType)) {
      typeSelect.value = preferredType;
    }
  }

  function initInsuranceForm() {
    const form = document.getElementById("insuranceEnquiryForm");
    if (!form) return;

    const nameEl = document.getElementById("insName");
    const phoneEl = document.getElementById("insPhone");
    const emailEl = document.getElementById("insEmail");
    const cityEl = document.getElementById("insCity");
    const catEl = document.getElementById("insCategory");
    const typeEl = document.getElementById("insType");
    const existingEl = document.getElementById("insExistingPolicy");
    const expiryWrap = document.getElementById("insExpiryWrap");
    const expiryEl = document.getElementById("insExpiryDate");
    const sumEl = document.getElementById("insSumInsured");
    const reqEl = document.getElementById("insRequirements");
    const hpEl = document.getElementById("insWebsite");
    const warnEl = document.getElementById("insPrivacyWarning");
    const statusEl = document.getElementById("insFormStatus");
    const submitBtn = document.getElementById("insSubmitBtn");
    const waDirectBtn = document.getElementById("insWhatsAppBtn");

    if (catEl && typeEl) {
      populateInsuranceTypes(catEl, typeEl);
      catEl.addEventListener("change", () => populateInsuranceTypes(catEl, typeEl));
    }

    if (existingEl && expiryWrap) {
      const syncExpiry = () => {
        const isYes = existingEl.value === "Yes";
        expiryWrap.dataset.existing = isYes ? "yes" : "no";
      };
      existingEl.addEventListener("change", syncExpiry);
      syncExpiry();
    }

    if (reqEl && warnEl) {
      reqEl.addEventListener("input", () => {
        warnEl.hidden = !hasSensitiveData(reqEl.value);
      });
    }

    // Category card "Enquire Now" buttons pre-select category & scroll to form
    document.querySelectorAll("[data-select-insurance-cat]").forEach(btn => {
      btn.addEventListener("click", () => {
        const cat = btn.getAttribute("data-select-insurance-cat") || "";
        if (catEl && typeEl && INSURANCE_CATALOG[cat]) {
          catEl.value = cat;
          populateInsuranceTypes(catEl, typeEl);
        }
        const formSection = document.getElementById("insurance-enquiry");
        if (formSection) {
          formSection.scrollIntoView({ behavior: "smooth", block: "start" });
          window.setTimeout(() => {
            if (typeEl && !typeEl.disabled) typeEl.focus();
          }, 350);
        }
      });
    });

    function buildInsWaUrl(data) {
      const lines = [
        "Hello Heritage Auto Finance, I would like Insurance Assistance.",
        `Name: ${data.name || "-"}`,
        `Mobile: ${data.mobile10 || "-"}`,
      ];
      if (data.email) lines.push(`Email: ${data.email}`);
      if (data.city) lines.push(`City: ${data.city}`);
      if (data.category) lines.push(`Category: ${data.category}`);
      if (data.insType) lines.push(`Insurance Type: ${data.insType}`);
      if (data.existingPolicy) lines.push(`Existing Policy: ${data.existingPolicy}`);
      if (data.expiryDate) lines.push(`Policy Expiry: ${data.expiryDate}`);
      if (data.sumInsured > 0) lines.push(`Required Coverage: ₹ ${data.sumInsured.toLocaleString("en-IN")}`);
      if (data.requirements) lines.push(`Requirements: ${data.requirements}`);
      return buildWhatsAppUrl(lines);
    }

    if (waDirectBtn) {
      waDirectBtn.addEventListener("click", () => {
        const data = {
          name: clean(nameEl?.value, 80),
          mobile10: extractMobile10(clean(phoneEl?.value, 20)),
          email: clean(emailEl?.value, 100),
          city: clean(cityEl?.value, 60),
          category: clean(catEl?.value, 60),
          insType: clean(typeEl?.value, 80),
          existingPolicy: clean(existingEl?.value, 10),
          expiryDate: clean(expiryEl?.value, 20),
          sumInsured: Math.max(0, Math.round(Number(sumEl?.value) || 0)),
          requirements: hasSensitiveData(reqEl?.value) ? "" : clean(reqEl?.value, 450),
        };
        waDirectBtn.href = buildInsWaUrl(data);
      });
    }

    let isSubmitting = false;

    form.addEventListener("submit", async evt => {
      evt.preventDefault();
      if (isSubmitting) return;
      if (!form.reportValidity()) return;

      if (hpEl && String(hpEl.value || "").trim().length > 0) {
        showStatus(statusEl, "✓ Enquiry received! Our team will contact you shortly.");
        form.reset();
        if (catEl && typeEl) populateInsuranceTypes(catEl, typeEl);
        return;
      }

      const now = Date.now();
      const elapsed = now - getLastSubmitTs();
      if (getLastSubmitTs() > 0 && elapsed < COOLDOWN_MS) {
        const waitSec = Math.max(1, Math.ceil((COOLDOWN_MS - elapsed) / 1000));
        showStatus(statusEl, `Please wait ${waitSec}s before sending another enquiry.`);
        return;
      }

      const name = clean(nameEl?.value, 80);
      const rawPhone = clean(phoneEl?.value, 20);
      const mobile10 = extractMobile10(rawPhone);
      const email = clean(emailEl?.value, 100);
      const city = clean(cityEl?.value, 60);
      const category = clean(catEl?.value, 60);
      const insType = clean(typeEl?.value, 80);
      const existingPolicy = clean(existingEl?.value, 10) || "No";
      const expiryDate = clean(expiryEl?.value, 20);
      const sumInsured = Math.max(0, Math.min(1000000000, Math.round(Number(sumEl?.value) || 0)));
      const requirements = clean(reqEl?.value, 450);

      if (name.length < 2) {
        showStatus(statusEl, "Please enter your full name (at least 2 characters).");
        nameEl?.focus();
        return;
      }
      if (!isValidMobile(rawPhone)) {
        showStatus(statusEl, "Please enter a valid 10-digit mobile number.");
        phoneEl?.focus();
        return;
      }
      if (!EMAIL_RE.test(email)) {
        showStatus(statusEl, "Please enter a valid email address.");
        emailEl?.focus();
        return;
      }
      if (!city) {
        showStatus(statusEl, "Please enter your city or town.");
        cityEl?.focus();
        return;
      }
      if (!category || !INSURANCE_CATALOG[category]) {
        showStatus(statusEl, "Please select an insurance category.");
        catEl?.focus();
        return;
      }
      if (!insType) {
        showStatus(statusEl, "Please select a specific insurance type.");
        typeEl?.focus();
        return;
      }
      if (hasSensitiveData(requirements)) {
        if (warnEl) warnEl.hidden = false;
        showStatus(statusEl, "For your safety, please remove Aadhaar, PAN, OTP, or password details first.");
        reqEl?.focus();
        return;
      }
      if (warnEl) warnEl.hidden = true;

      const isDuplicate = isRecentDuplicate(mobile10, now);
      const summaryNoteParts = [
        `${category} — ${insType}`,
        `Email: ${email}`,
        `Existing Policy: ${existingPolicy}`,
      ];
      if (expiryDate) summaryNoteParts.push(`Expiry: ${expiryDate}`);
      if (sumInsured > 0) summaryNoteParts.push(`Sum Insured: ₹${sumInsured.toLocaleString("en-IN")}`);
      if (requirements) summaryNoteParts.push(`Note: ${requirements}`);
      const fullMessage = summaryNoteParts.join(" | ").slice(0, 500);

      const oldLabel = submitBtn ? submitBtn.textContent : "";
      isSubmitting = true;
      if (submitBtn) {
        submitBtn.disabled = true;
        submitBtn.textContent = "Submitting...";
      }
      showStatus(statusEl, "Submitting your insurance enquiry...");

      try {
        const waUrl = buildInsWaUrl({
          name, mobile10, email, city, category, insType,
          existingPolicy, expiryDate, sumInsured, requirements,
        });

        const saved = await saveEnquiryToCrmAndAlert(
          {
            name,
            phone: rawPhone,
            mobile10,
            city,
            enquiryType: category,
            loanAmount: sumInsured,
            message: fullMessage,
            isDuplicate,
          },
          {
            name,
            phone: mobile10,
            city,
            enquiryType: category,
            loanAmount: sumInsured,
            message: fullMessage,
            isDuplicate,
            website: "",
          }
        );

        if (saved) {
          recordSubmitTs(now);
          markPhoneSubmitted(mobile10, now);
          showStatus(
            statusEl,
            isDuplicate
              ? "✓ Insurance enquiry updated! We noted this as a recent repeat request from your mobile number."
              : "✓ Insurance enquiry submitted! Our team will contact you with policy assistance options.",
            waUrl,
            "Optional: Share this enquiry on WhatsApp ↗"
          );
          form.reset();
          if (catEl && typeEl) populateInsuranceTypes(catEl, typeEl);
        } else {
          showStatus(
            statusEl,
            "Could not save right now. You can send your details directly on WhatsApp:",
            waUrl,
            "Send Insurance Enquiry on WhatsApp ↗"
          );
        }
      } finally {
        isSubmitting = false;
        if (submitBtn) {
          submitBtn.disabled = false;
          submitBtn.textContent = oldLabel || "Submit Insurance Enquiry";
        }
      }
    });
  }

  /* === 5. HOME LOAN ENQUIRY FORM === */
  function initHomeLoanForm() {
    const form = document.getElementById("homeLoanEnquiryForm");
    if (!form) return;

    const nameEl = document.getElementById("hlName");
    const phoneEl = document.getElementById("hlPhone");
    const cityEl = document.getElementById("hlCity");
    const catEl = document.getElementById("hlCategory");
    const empEl = document.getElementById("hlEmployment");
    const amtEl = document.getElementById("hlAmount");
    const msgEl = document.getElementById("hlMessage");
    const hpEl = document.getElementById("hlWebsite");
    const warnEl = document.getElementById("hlPrivacyWarning");
    const statusEl = document.getElementById("hlFormStatus");
    const submitBtn = document.getElementById("hlSubmitBtn");
    const waDirectBtn = document.getElementById("hlWhatsAppBtn");

    if (msgEl && warnEl) {
      msgEl.addEventListener("input", () => {
        warnEl.hidden = !hasSensitiveData(msgEl.value);
      });
    }

    document.querySelectorAll("[data-select-homeloan-cat]").forEach(btn => {
      btn.addEventListener("click", () => {
        const cat = btn.getAttribute("data-select-homeloan-cat") || "";
        if (catEl && cat) catEl.value = cat;
        const formSection = document.getElementById("home-loan-enquiry");
        if (formSection) {
          formSection.scrollIntoView({ behavior: "smooth", block: "start" });
          window.setTimeout(() => nameEl?.focus(), 350);
        }
      });
    });

    function buildHlWaUrl(data) {
      const lines = [
        "Hello Heritage Auto Finance, I would like Home Loan Assistance.",
        `Name: ${data.name || "-"}`,
        `Mobile: ${data.mobile10 || "-"}`,
      ];
      if (data.city) lines.push(`City: ${data.city}`);
      if (data.category) lines.push(`Home Loan Type: ${data.category}`);
      if (data.employment) lines.push(`Profile: ${data.employment}`);
      if (data.amount > 0) lines.push(`Approx. Loan Amount: ₹ ${data.amount.toLocaleString("en-IN")}`);
      if (data.message) lines.push(`Details: ${data.message}`);
      return buildWhatsAppUrl(lines);
    }

    if (waDirectBtn) {
      waDirectBtn.addEventListener("click", () => {
        waDirectBtn.href = buildHlWaUrl({
          name: clean(nameEl?.value, 80),
          mobile10: extractMobile10(clean(phoneEl?.value, 20)),
          city: clean(cityEl?.value, 60),
          category: clean(catEl?.value, 60),
          employment: clean(empEl?.value, 40),
          amount: Math.max(0, Math.round(Number(amtEl?.value) || 0)),
          message: hasSensitiveData(msgEl?.value) ? "" : clean(msgEl?.value, 450),
        });
      });
    }

    let isSubmitting = false;

    form.addEventListener("submit", async evt => {
      evt.preventDefault();
      if (isSubmitting) return;
      if (!form.reportValidity()) return;

      if (hpEl && String(hpEl.value || "").trim().length > 0) {
        showStatus(statusEl, "✓ Enquiry received! Our team will call you back shortly.");
        form.reset();
        return;
      }

      const now = Date.now();
      const elapsed = now - getLastSubmitTs();
      if (getLastSubmitTs() > 0 && elapsed < COOLDOWN_MS) {
        const waitSec = Math.max(1, Math.ceil((COOLDOWN_MS - elapsed) / 1000));
        showStatus(statusEl, `Please wait ${waitSec}s before sending another enquiry.`);
        return;
      }

      const name = clean(nameEl?.value, 80);
      const rawPhone = clean(phoneEl?.value, 20);
      const mobile10 = extractMobile10(rawPhone);
      const city = clean(cityEl?.value, 60);
      const category = clean(catEl?.value, 60);
      const employment = clean(empEl?.value, 40);
      const loanAmount = Math.max(0, Math.min(500000000, Math.round(Number(amtEl?.value) || 0)));
      const message = clean(msgEl?.value, 450);

      if (name.length < 2) {
        showStatus(statusEl, "Please enter your full name (at least 2 characters).");
        nameEl?.focus();
        return;
      }
      if (!isValidMobile(rawPhone)) {
        showStatus(statusEl, "Please enter a valid 10-digit mobile number.");
        phoneEl?.focus();
        return;
      }
      if (!category) {
        showStatus(statusEl, "Please choose a home loan category.");
        catEl?.focus();
        return;
      }
      if (hasSensitiveData(message)) {
        if (warnEl) warnEl.hidden = false;
        showStatus(statusEl, "For your safety, please remove Aadhaar, PAN, OTP, or password details first.");
        msgEl?.focus();
        return;
      }
      if (warnEl) warnEl.hidden = true;

      const isDuplicate = isRecentDuplicate(mobile10, now);
      const noteParts = [category];
      if (employment) noteParts.push(`Profile: ${employment}`);
      if (message) noteParts.push(message);
      const fullMessage = noteParts.join(" | ").slice(0, 500);

      const oldLabel = submitBtn ? submitBtn.textContent : "";
      isSubmitting = true;
      if (submitBtn) {
        submitBtn.disabled = true;
        submitBtn.textContent = "Submitting...";
      }
      showStatus(statusEl, "Saving your home loan enquiry...");

      try {
        const waUrl = buildHlWaUrl({ name, mobile10, city, category, employment, amount: loanAmount, message });
        const saved = await saveEnquiryToCrmAndAlert(
          {
            name,
            phone: rawPhone,
            mobile10,
            city,
            enquiryType: "Home Loan",
            loanAmount,
            message: fullMessage,
            isDuplicate,
          },
          {
            name,
            phone: mobile10,
            city,
            enquiryType: "Home Loan",
            loanAmount,
            message: fullMessage,
            isDuplicate,
            website: "",
          }
        );

        if (saved) {
          recordSubmitTs(now);
          markPhoneSubmitted(mobile10, now);
          showStatus(
            statusEl,
            isDuplicate
              ? "✓ Home loan enquiry updated! We noted this as a recent repeat request from your mobile number."
              : "✓ Home loan enquiry submitted! Our team will call you back shortly.",
            waUrl,
            "Optional: Also chat on WhatsApp ↗"
          );
          form.reset();
        } else {
          showStatus(
            statusEl,
            "Could not save right now. You can send your details directly on WhatsApp:",
            waUrl,
            "Send Home Loan Enquiry on WhatsApp ↗"
          );
        }
      } finally {
        isSubmitting = false;
        if (submitBtn) {
          submitBtn.disabled = false;
          submitBtn.textContent = oldLabel || "Submit Home Loan Enquiry";
        }
      }
    });
  }

  /* === 6. SHARED SERVICE ENQUIRY FORM (New Car, Used Car, Commercial, Refinance) === */
  function initGenericServiceForms() {
    document.querySelectorAll("form[data-svc-enquiry-form]").forEach(form => {
      if (form.dataset.svcBound) return;
      form.dataset.svcBound = "true";

      const enquiryType = clean(form.getAttribute("data-enquiry-type"), 50) || "Other enquiry";
      const waIntro = clean(form.getAttribute("data-wa-intro"), 160) || `Hello Heritage Auto Finance, I would like ${enquiryType} Assistance.`;
      const catLabel = clean(form.getAttribute("data-category-label"), 40) || "Category";
      const extraLabel = clean(form.getAttribute("data-extra-label"), 40) || "Vehicle / Model";
      const amountLabel = clean(form.getAttribute("data-amount-label"), 40) || "Approx. Loan Amount";
      const formSectionId = form.getAttribute("data-section-id") || "service-enquiry";
      const defaultSubmitLabel = clean(form.getAttribute("data-submit-label"), 60) || `Submit ${enquiryType} Enquiry`;

      const nameEl = form.querySelector('[name="name"]');
      const phoneEl = form.querySelector('[name="phone"]');
      const cityEl = form.querySelector('[name="city"]');
      const catEl = form.querySelector('[name="category"]');
      const empEl = form.querySelector('[name="employment"]');
      const extraEl = form.querySelector('[name="vehicleDetail"]');
      const amtEl = form.querySelector('[name="amount"]');
      const msgEl = form.querySelector('[name="message"]');
      const hpEl = form.querySelector('[name="website"]');
      const warnEl = form.querySelector(".svc-privacy-warning");
      const statusEl = form.querySelector(".svc-form-status");
      const submitBtn = form.querySelector('button[type="submit"]');
      const waDirectBtn = form.querySelector(".svc-btn-whatsapp");

      if (msgEl && warnEl) {
        msgEl.addEventListener("input", () => {
          warnEl.hidden = !hasSensitiveData(msgEl.value) && !hasSensitiveData(extraEl?.value);
        });
      }
      if (extraEl && warnEl) {
        extraEl.addEventListener("input", () => {
          warnEl.hidden = !hasSensitiveData(extraEl.value) && !hasSensitiveData(msgEl?.value);
        });
      }

      document.querySelectorAll("[data-select-svc-cat]").forEach(btn => {
        btn.addEventListener("click", () => {
          const cat = btn.getAttribute("data-select-svc-cat") || "";
          if (catEl && cat) catEl.value = cat;
          const formSection = document.getElementById(formSectionId);
          if (formSection) {
            formSection.scrollIntoView({ behavior: "smooth", block: "start" });
            window.setTimeout(() => nameEl?.focus(), 350);
          }
        });
      });

      function buildSvcWaUrl(data) {
        const lines = [
          waIntro,
          `Name: ${data.name || "-"}`,
          `Mobile: ${data.mobile10 || "-"}`,
        ];
        if (data.city) lines.push(`City: ${data.city}`);
        if (data.category) lines.push(`${catLabel}: ${data.category}`);
        if (data.employment) lines.push(`Profile: ${data.employment}`);
        if (data.vehicleDetail) lines.push(`${extraLabel}: ${data.vehicleDetail}`);
        if (data.amount > 0) lines.push(`${amountLabel}: ₹ ${data.amount.toLocaleString("en-IN")}`);
        if (data.message) lines.push(`Details: ${data.message}`);
        return buildWhatsAppUrl(lines);
      }

      if (waDirectBtn) {
        waDirectBtn.addEventListener("click", () => {
          const safeExtra = hasSensitiveData(extraEl?.value) ? "" : clean(extraEl?.value, 100);
          const safeMsg = hasSensitiveData(msgEl?.value) ? "" : clean(msgEl?.value, 420);
          waDirectBtn.href = buildSvcWaUrl({
            name: clean(nameEl?.value, 80),
            mobile10: extractMobile10(clean(phoneEl?.value, 20)),
            city: clean(cityEl?.value, 60),
            category: clean(catEl?.value, 80),
            employment: clean(empEl?.value, 50),
            vehicleDetail: safeExtra,
            amount: Math.max(0, Math.round(Number(amtEl?.value) || 0)),
            message: safeMsg,
          });
        });
      }

      let isSubmitting = false;

      form.addEventListener("submit", async evt => {
        evt.preventDefault();
        if (isSubmitting) return;
        if (!form.reportValidity()) return;

        if (hpEl && String(hpEl.value || "").trim().length > 0) {
          showStatus(statusEl, "✓ Enquiry received! Our team will call you back shortly.");
          form.reset();
          return;
        }

        const now = Date.now();
        const elapsed = now - getLastSubmitTs();
        if (getLastSubmitTs() > 0 && elapsed < COOLDOWN_MS) {
          const waitSec = Math.max(1, Math.ceil((COOLDOWN_MS - elapsed) / 1000));
          showStatus(statusEl, `Please wait ${waitSec}s before sending another enquiry.`);
          return;
        }

        const name = clean(nameEl?.value, 80);
        const rawPhone = clean(phoneEl?.value, 20);
        const mobile10 = extractMobile10(rawPhone);
        const city = clean(cityEl?.value, 60);
        const category = clean(catEl?.value, 80);
        const employment = clean(empEl?.value, 50);
        const vehicleDetail = clean(extraEl?.value, 100);
        const loanAmount = Math.max(0, Math.min(500000000, Math.round(Number(amtEl?.value) || 0)));
        const message = clean(msgEl?.value, 420);

        if (name.length < 2) {
          showStatus(statusEl, "Please enter your full name (at least 2 characters).");
          nameEl?.focus();
          return;
        }
        if (!isValidMobile(rawPhone)) {
          showStatus(statusEl, "Please enter a valid 10-digit mobile number.");
          phoneEl?.focus();
          return;
        }
        if (catEl && catEl.required && !category) {
          showStatus(statusEl, `Please choose a ${catLabel.toLowerCase()}.`);
          catEl.focus();
          return;
        }
        if (hasSensitiveData(message) || hasSensitiveData(vehicleDetail)) {
          if (warnEl) warnEl.hidden = false;
          showStatus(statusEl, "For your safety, please remove Aadhaar, PAN, OTP, or password details first.");
          (hasSensitiveData(vehicleDetail) ? extraEl : msgEl)?.focus();
          return;
        }
        if (warnEl) warnEl.hidden = true;

        const isDuplicate = isRecentDuplicate(mobile10, now);
        const noteParts = [];
        if (category) noteParts.push(category);
        if (employment) noteParts.push(`Profile: ${employment}`);
        if (vehicleDetail) noteParts.push(`${extraLabel}: ${vehicleDetail}`);
        if (message) noteParts.push(message);
        const fullMessage = noteParts.join(" | ").slice(0, 500);

        const oldLabel = submitBtn ? submitBtn.textContent : "";
        isSubmitting = true;
        if (submitBtn) {
          submitBtn.disabled = true;
          submitBtn.textContent = "Submitting...";
        }
        showStatus(statusEl, `Saving your ${enquiryType.toLowerCase()} enquiry...`);

        try {
          const waUrl = buildSvcWaUrl({
            name, mobile10, city, category, employment,
            vehicleDetail, amount: loanAmount, message,
          });

          const saved = await saveEnquiryToCrmAndAlert(
            {
              name,
              phone: rawPhone,
              mobile10,
              city,
              enquiryType,
              loanAmount,
              message: fullMessage,
              isDuplicate,
            },
            {
              name,
              phone: mobile10,
              city,
              enquiryType,
              loanAmount,
              message: fullMessage,
              isDuplicate,
              website: "",
            }
          );

          if (saved) {
            recordSubmitTs(now);
            markPhoneSubmitted(mobile10, now);
            showStatus(
              statusEl,
              isDuplicate
                ? `✓ ${enquiryType} enquiry updated! We noted this as a recent repeat request from your mobile number.`
                : `✓ ${enquiryType} enquiry submitted! Our team will call you back shortly.`,
              waUrl,
              "Optional: Also chat on WhatsApp ↗"
            );
            form.reset();
          } else {
            showStatus(
              statusEl,
              "Could not save right now. You can send your details directly on WhatsApp:",
              waUrl,
              `Send ${enquiryType} Enquiry on WhatsApp ↗`
            );
          }
        } finally {
          isSubmitting = false;
          if (submitBtn) {
            submitBtn.disabled = false;
            submitBtn.textContent = oldLabel || defaultSubmitLabel;
          }
        }
      });
    });
  }

  function init() {
    initNavigation();
    initServiceFaqs();
    initInsuranceFilters();
    initInsuranceForm();
    initHomeLoanForm();
    initGenericServiceForms();
  }

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", init, { once: true });
  } else {
    init();
  }
})();
