/* Heritage Auto Finance - site interactions & next-level tools */
(function () {
  "use strict";

  const WHATSAPP_NUMBER = "917600211085";
  const OFFICIAL_SITE_URL = "https://heritageautofinance.in/";
  const textArray = ["Dream Car!", "Dream Home!", "Commercial Fleet!", "Family Protection!", "Business Growth!"];
  const allowedEnquiryTypes = new Set([
    "New Car Finance",
    "Used Car Finance",
    "Vehicle Refinance",
    "Commercial Vehicle Finance",
    "Home Loan",
    "Motor Insurance",
    "Insurance Services",
    "All Types of Insurance",
    "Other enquiry"
  ]);
  const presetConfigs = {
    hatchback: { amount: 500000, rate: 8.5, tenure: 60 },
    suv: { amount: 1200000, rate: 9, tenure: 60 },
    commercial: { amount: 2000000, rate: 11.5, tenure: 60 },
    refinance: { amount: 400000, rate: 10.5, tenure: 48 }
  };
  const checklistData = {
    salaried: {
      label: "Salaried",
      items: [
        ["KYC identity & address proof", "Standard government ID and current address confirmation."],
        ["Latest salary slips (3 months)", "Helps lenders review steady monthly income."],
        ["Bank statements (6 months)", "Salary credit account statement."],
        ["Income tax return / Form 16", "Commonly requested for higher loan amounts."],
        ["Passport-size photographs", "Recent photos for the lender application file."],
        ["Vehicle quotation / proforma invoice", "Dealer price sheet for the selected model."]
      ]
    },
    selfEmployed: {
      label: "Self-Employed",
      items: [
        ["KYC identity & address proof", "Applicant and co-applicant details if applicable."],
        ["Business proof", "GST, shop licence, or registration certificate."],
        ["ITR with computation (2 years)", "Recent filed returns requested by lenders."],
        ["Bank statements (6–12 months)", "Primary business or current account statement."],
        ["Office / residence proof", "Utility bill or ownership/rent agreement."],
        ["Vehicle quotation / proforma invoice", "Dealer quote showing model and on-road breakup."]
      ]
    },
    usedCar: {
      label: "Used Car",
      items: [
        ["Seller & buyer KYC documents", "Needed later by the lender during processing."],
        ["Vehicle Registration Certificate (RC)", "Shows current owner, model year, and hypothecation."],
        ["Active motor insurance copy", "Valid policy copy for the used vehicle."],
        ["Income & bank statements", "Latest salary slips or ITR with recent bank statement."],
        ["Agreed purchase estimate", "Price discussion summary with the seller or dealer."],
        ["NOC / loan closure letter (if financed)", "Required when clearing an existing vehicle loan."]
      ]
    },
    commercial: {
      label: "Commercial Vehicle",
      items: [
        ["Applicant / firm KYC documents", "Proprietor, partner, or director identification."],
        ["Business & fleet proof", "Existing RC copies, work contracts, or GST registration."],
        ["Bank statements (6–12 months)", "Shows regular operating cash flow."],
        ["ITR / financial summary", "Helpful for lender review of repayment capacity."],
        ["Vehicle quotation or RC (used)", "Chassis/body quote for new or RC copy for used."],
        ["Permit & fitness context", "Route or commercial usage details for review."]
      ]
    },
    insurance: {
      label: "Motor Insurance",
      items: [
        ["Current policy copy (for renewal)", "Needed to check NCB, IDV, and expiry date."],
        ["Vehicle Registration Certificate (RC)", "Confirms make, model, variant, and registration year."],
        ["Owner contact details", "Mobile number and email for policy delivery."],
        ["Claim history context", "Whether any claim was made in the last policy year."],
        ["Preferred add-on checklist", "Zero-dep, engine cover, RSA, or return-to-invoice."],
        ["Inspection readiness (if expired)", "Photos or inspection may apply for lapsed policies."]
      ]
    }
  };

  let textIndex = 0;
  let charIndex = 0;
  let typingTimer = null;
  let toastTimer = null;
  let activeChecklistKey = "salaried";
  const checklistState = {};
  const typingSpeed = 125;
  const erasingSpeed = 65;
  const pauseAfterWord = 2400;

  const formatINR = value => "₹ " + Math.round(Number(value) || 0).toLocaleString("en-IN");
  const sanitizeText = (value, maxLength) =>
    String(value || "")
      .replace(/[\u0000-\u001F\u007F]/g, " ")
      .replace(/\s+/g, " ")
      .trim()
      .slice(0, maxLength);

  function buildWhatsAppUrl(message) {
    const url = new URL("https://wa.me/" + WHATSAPP_NUMBER);
    url.searchParams.set("text", message);
    return url.toString();
  }

  function getAttributionNote() {
    return typeof window.heritageGetEnquirySourceNote === "function"
      ? window.heritageGetEnquirySourceNote()
      : "";
  }

  function showToast(message) {
    let toast = document.getElementById("hafToast");
    if (!toast) {
      toast = document.createElement("div");
      toast.id = "hafToast";
      toast.className = "haf-toast";
      toast.setAttribute("role", "status");
      toast.setAttribute("aria-live", "polite");
      document.body.appendChild(toast);
    }
    toast.textContent = message;
    toast.classList.add("is-visible");
    window.clearTimeout(toastTimer);
    toastTimer = window.setTimeout(() => toast.classList.remove("is-visible"), 2600);
  }

  function detectSensitiveInput(text) {
    const value = String(text || "");
    const hasAadhaarLike = /\b\d{4}[\s-]?\d{4}[\s-]?\d{4}\b/.test(value);
    const hasPanLike = /\b[A-Z]{5}\d{4}[A-Z]\b/i.test(value);
    const hasOtpOrPass = /\b(otp|password|pin|cvv|netbanking)\b/i.test(value);
    return hasAadhaarLike || hasPanLike || hasOtpOrPass;
  }

  function computeMonthlyEmi(principal, annualRate, months) {
    const safePrincipal = Math.max(0, Number(principal) || 0);
    const safeRate = Math.max(0, Number(annualRate) || 0);
    const safeMonths = Math.max(1, Number(months) || 1);
    const monthlyRate = safeRate / 1200;
    const emi = monthlyRate === 0
      ? safePrincipal / safeMonths
      : safePrincipal * monthlyRate * Math.pow(1 + monthlyRate, safeMonths) /
        (Math.pow(1 + monthlyRate, safeMonths) - 1);
    return Number.isFinite(emi) ? emi : 0;
  }

  function typeNext() {
    const target = document.querySelector(".typed-text");
    if (!target) return;
    const word = textArray[textIndex];
    if (charIndex < word.length) {
      target.textContent = word.slice(0, ++charIndex);
      typingTimer = window.setTimeout(typeNext, typingSpeed);
    } else {
      typingTimer = window.setTimeout(eraseNext, pauseAfterWord);
    }
  }

  function eraseNext() {
    const target = document.querySelector(".typed-text");
    if (!target) return;
    if (charIndex > 0) {
      target.textContent = textArray[textIndex].slice(0, --charIndex);
      typingTimer = window.setTimeout(eraseNext, erasingSpeed);
    } else {
      textIndex = (textIndex + 1) % textArray.length;
      typingTimer = window.setTimeout(typeNext, 250);
    }
  }

  function filterPosters(category, evt) {
    const selected = ["all", "loans", "insurance"].includes(category) ? category : "all";
    document.querySelectorAll(".poster-item").forEach(item => {
      const visible = selected === "all" || item.classList.contains(selected);
      item.classList.toggle("show", visible);
      item.setAttribute("aria-hidden", String(!visible));
    });
    document.querySelectorAll(".tab-btn").forEach(button => {
      const active = button.dataset.category === selected;
      button.classList.toggle("active", active);
      button.setAttribute("aria-pressed", String(active));
    });
    if (evt && evt.currentTarget && evt.currentTarget.classList) {
      document.querySelectorAll(".tab-btn").forEach(button => {
        const isCurrent = button === evt.currentTarget;
        button.classList.toggle("active", isCurrent);
        button.setAttribute("aria-pressed", String(isCurrent));
      });
    }
  }

  function renderAmortizationSchedule(principal, annualRate, months, emi) {
    const tbody = document.getElementById("scheduleBody");
    if (!tbody) return;
    tbody.textContent = "";
    const monthlyRate = Math.max(0, annualRate) / 1200;
    let balance = principal;
    let yearPrincipal = 0;
    let yearInterest = 0;
    const totalYears = Math.ceil(months / 12);

    for (let m = 1; m <= months; m++) {
      const interest = balance * monthlyRate;
      const principalPaid = Math.min(balance, Math.max(0, emi - interest));
      balance = Math.max(0, balance - principalPaid);
      yearPrincipal += principalPaid;
      yearInterest += interest;

      if (m % 12 === 0 || m === months) {
        const yearNum = Math.min(totalYears, Math.ceil(m / 12));
        const row = document.createElement("tr");
        const cells = [
          "Year " + yearNum,
          formatINR(yearPrincipal),
          formatINR(yearInterest),
          formatINR(balance)
        ];
        cells.forEach(text => {
          const td = document.createElement("td");
          td.textContent = text;
          row.appendChild(td);
        });
        tbody.appendChild(row);
        yearPrincipal = 0;
        yearInterest = 0;
      }
    }
  }

  function renderTenureComparison(principal, annualRate, activeMonths) {
    const container = document.getElementById("tenureCompareGrid");
    if (!container) return;
    const tenures = [36, 48, 60, 72];
    container.textContent = "";
    tenures.forEach(months => {
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = "tenure-compare-card" + (months === activeMonths ? " is-active" : "");
      btn.setAttribute("aria-pressed", String(months === activeMonths));

      const label = document.createElement("span");
      label.textContent = months + " months";
      const val = document.createElement("strong");
      val.textContent = formatINR(computeMonthlyEmi(principal, annualRate, months)) + "/mo";

      btn.appendChild(label);
      btn.appendChild(val);
      btn.addEventListener("click", () => {
        const tenureEl = document.getElementById("loanTenure");
        if (tenureEl) {
          tenureEl.value = String(months);
          calculateEMI();
        }
      });
      container.appendChild(btn);
    });
  }

  function syncInputPair(rangeId, numberId) {
    const rangeEl = document.getElementById(rangeId);
    const numEl = document.getElementById(numberId);
    if (!rangeEl || !numEl) return;

    rangeEl.addEventListener("input", () => {
      numEl.value = rangeEl.value;
      clearActivePreset();
      calculateEMI();
    });

    numEl.addEventListener("input", () => {
      const min = Number(rangeEl.min);
      const max = Number(rangeEl.max);
      const raw = Number(numEl.value);
      if (Number.isFinite(raw)) {
        rangeEl.value = String(Math.min(max, Math.max(min, raw)));
        clearActivePreset();
        calculateEMI();
      }
    });

    numEl.addEventListener("change", () => {
      const min = Number(rangeEl.min);
      const max = Number(rangeEl.max);
      const raw = Number(numEl.value);
      const clamped = Number.isFinite(raw) ? Math.min(max, Math.max(min, raw)) : Number(rangeEl.value);
      rangeEl.value = String(clamped);
      numEl.value = String(clamped);
      calculateEMI();
    });
  }

  function clearActivePreset() {
    document.querySelectorAll(".calc-preset-btn").forEach(btn => {
      btn.classList.remove("is-active");
      btn.setAttribute("aria-pressed", "false");
    });
  }

  function calculateEMI() {
    const amountEl = document.getElementById("loanAmount");
    const rateEl = document.getElementById("interestRate");
    const tenureEl = document.getElementById("loanTenure");
    const resultEl = document.getElementById("emiResult");
    if (!amountEl || !rateEl || !tenureEl || !resultEl) return;

    const principal = Math.max(0, Number(amountEl.value));
    const annualRate = Math.max(0, Number(rateEl.value));
    const months = Math.max(1, Number(tenureEl.value));
    const safeEmi = computeMonthlyEmi(principal, annualRate, months);

    const amountLabel = document.getElementById("amountLabel");
    const rateLabel = document.getElementById("rateLabel");
    const tenureLabel = document.getElementById("tenureLabel");
    const amountNum = document.getElementById("loanAmountNum");
    const rateNum = document.getElementById("interestRateNum");
    const tenureNum = document.getElementById("loanTenureNum");

    if (amountLabel) amountLabel.textContent = formatINR(principal);
    if (rateLabel) rateLabel.textContent = annualRate + " %";
    if (tenureLabel) tenureLabel.textContent = months + " Months";
    if (amountNum && document.activeElement !== amountNum) amountNum.value = String(principal);
    if (rateNum && document.activeElement !== rateNum) rateNum.value = String(annualRate);
    if (tenureNum && document.activeElement !== tenureNum) tenureNum.value = String(months);
    resultEl.textContent = formatINR(safeEmi);

    const totalRepayment = safeEmi * months;
    const totalInterest = Math.max(0, totalRepayment - principal);
    const principalSummary = document.getElementById("principalSummary");
    const interestSummary = document.getElementById("interestSummary");
    const totalSummary = document.getElementById("totalSummary");
    if (principalSummary) principalSummary.textContent = formatINR(principal);
    if (interestSummary) interestSummary.textContent = formatINR(totalInterest);
    if (totalSummary) totalSummary.textContent = formatINR(totalRepayment);

    const principalPct = totalRepayment > 0 ? Math.round((principal / totalRepayment) * 100) : 100;
    const interestPct = Math.max(0, 100 - principalPct);
    const principalBar = document.getElementById("emiSplitPrincipal");
    const interestBar = document.getElementById("emiSplitInterest");
    const principalPctLabel = document.getElementById("principalPctLabel");
    const interestPctLabel = document.getElementById("interestPctLabel");
    const ringCenterPct = document.getElementById("emiRingPctCenter");
    if (principalBar) principalBar.style.width = principalPct + "%";
    if (interestBar) interestBar.style.width = interestPct + "%";
    if (principalPctLabel) principalPctLabel.textContent = "Principal " + principalPct + "%";
    if (interestPctLabel) interestPctLabel.textContent = "Interest " + interestPct + "%";
    if (ringCenterPct) ringCenterPct.textContent = principalPct + "%";
    if (typeof window.heritageUpdateEmiRing === "function") {
      window.heritageUpdateEmiRing(principal, totalInterest);
    }

    renderTenureComparison(principal, annualRate, months);
    renderAmortizationSchedule(principal, annualRate, months, safeEmi);

    const whatsappLink = document.getElementById("emiWhatsApp");
    if (whatsappLink) {
      const message = "Hello Heritage Auto Finance, please help me understand vehicle finance options. Estimated loan amount: " +
        formatINR(principal) + ", interest rate: " + annualRate + "% p.a., tenure: " + months +
        " months, estimated EMI: " + formatINR(safeEmi) + ". I understand this is only an illustration, not a loan offer or approval.";
      whatsappLink.href = "https://wa.me/" + WHATSAPP_NUMBER + "?text=" + encodeURIComponent(message);
    }
  }

  function calculateEligibility() {
    const incomeEl = document.getElementById("monthlyIncome");
    const existingEmiEl = document.getElementById("existingEmi");
    const resultEl = document.getElementById("eligibleResult");
    if (!incomeEl || !resultEl) return;

    const income = Math.max(0, Number(incomeEl.value));
    const existingEmi = existingEmiEl ? Math.max(0, Number(existingEmiEl.value)) : 0;
    const label = document.getElementById("incomeLabel");
    const existingLabel = document.getElementById("existingEmiLabel");
    if (label) label.textContent = formatINR(income);
    if (existingLabel) existingLabel.textContent = formatINR(existingEmi);

    const netIncome = Math.max(0, income - existingEmi);
    const safeMonthlyBudget = Math.round(netIncome * 0.4);
    const netLabel = document.getElementById("netIncomeSummary");
    const budgetLabel = document.getElementById("safeEmiBudget");
    if (netLabel) netLabel.textContent = formatINR(netIncome);
    if (budgetLabel) budgetLabel.textContent = formatINR(safeMonthlyBudget) + " / mo";

    // Clearly an illustrative multiplier, not lender eligibility or approval.
    resultEl.textContent = formatINR(netIncome * 30);
  }

  function renderChecklist(profileKey) {
    const config = checklistData[profileKey];
    const grid = document.getElementById("checklistGrid");
    const progressLabel = document.getElementById("checklistProgressLabel");
    const barFill = document.getElementById("checklistBarFill");
    const waBtn = document.getElementById("checklistWhatsApp");
    if (!config || !grid) return;

    activeChecklistKey = profileKey;
    if (!checklistState[profileKey]) {
      checklistState[profileKey] = new Array(config.items.length).fill(false);
    }
    const checked = checklistState[profileKey];

    document.querySelectorAll(".checklist-tab").forEach(btn => {
      const isActive = btn.dataset.profile === profileKey;
      btn.classList.toggle("is-active", isActive);
      btn.setAttribute("aria-selected", String(isActive));
    });

    grid.textContent = "";
    config.items.forEach(([title, desc], idx) => {
      const label = document.createElement("label");
      label.className = "checklist-item" + (checked[idx] ? " is-checked" : "");

      const checkbox = document.createElement("input");
      checkbox.type = "checkbox";
      checkbox.checked = checked[idx];
      checkbox.addEventListener("change", () => {
        checked[idx] = checkbox.checked;
        label.classList.toggle("is-checked", checkbox.checked);
        updateChecklistProgress();
      });

      const textWrap = document.createElement("span");
      const strong = document.createElement("strong");
      strong.textContent = title;
      const small = document.createElement("small");
      small.textContent = desc;
      textWrap.appendChild(strong);
      textWrap.appendChild(small);

      label.appendChild(checkbox);
      label.appendChild(textWrap);
      grid.appendChild(label);
    });

    function updateChecklistProgress() {
      const done = checked.filter(Boolean).length;
      const total = config.items.length;
      const pct = total > 0 ? Math.round((done / total) * 100) : 0;
      if (progressLabel) progressLabel.textContent = done + " of " + total + " ready (" + pct + "%)";
      if (barFill) barFill.style.width = pct + "%";
      if (waBtn) {
        const msg = "Hello Heritage Auto Finance, I reviewed the " + config.label +
          " document checklist on your website (" + done + " of " + total +
          " commonly required items ready). Please guide me on the next steps.";
        waBtn.href = buildWhatsAppUrl(msg + getAttributionNote());
      }
    }

    updateChecklistProgress();
  }

  function toggleFaq(item) {
    if (!item) return;
    const isOpen = item.classList.toggle("active");
    item.setAttribute("aria-expanded", String(isOpen));
  }

  function initReveal() {
    const elements = document.querySelectorAll(".reveal");
    if (!("IntersectionObserver" in window) || window.matchMedia("(prefers-reduced-motion: reduce)").matches) {
      elements.forEach(element => element.classList.add("active"));
      return;
    }
    const observer = new IntersectionObserver(entries => {
      entries.forEach(entry => {
        if (entry.isIntersecting) {
          entry.target.classList.add("active");
          observer.unobserve(entry.target);
        }
      });
    }, { rootMargin: "0px 0px 80px 0px", threshold: 0.01 });
    elements.forEach(element => observer.observe(element));
  }

  function initPosterPreview() {
    const gallery = document.querySelector("#portfolio .poster-grid");
    if (!gallery || document.getElementById("posterPreviewDialog")) return;

    const dialog = document.createElement("dialog");
    dialog.id = "posterPreviewDialog";
    dialog.className = "poster-preview-dialog";
    dialog.setAttribute("aria-label", "Poster preview");

    const closeBtn = document.createElement("button");
    closeBtn.type = "button";
    closeBtn.className = "poster-preview-close";
    closeBtn.setAttribute("aria-label", "Close poster preview");
    closeBtn.textContent = "×";

    const prevBtn = document.createElement("button");
    prevBtn.type = "button";
    prevBtn.className = "poster-preview-prev";
    prevBtn.setAttribute("aria-label", "Previous poster");
    prevBtn.textContent = "‹";

    const figure = document.createElement("figure");
    const previewImage = document.createElement("img");
    previewImage.alt = "";
    const meta = document.createElement("div");
    meta.className = "poster-preview-meta";
    const captionWrap = document.createElement("div");
    const caption = document.createElement("figcaption");
    const counter = document.createElement("div");
    counter.className = "poster-preview-counter";
    captionWrap.appendChild(caption);
    captionWrap.appendChild(counter);

    const enquireLink = document.createElement("a");
    enquireLink.className = "poster-preview-cta";
    enquireLink.target = "_blank";
    enquireLink.rel = "noopener noreferrer";
    enquireLink.textContent = "Enquire on WhatsApp ↗";

    meta.appendChild(captionWrap);
    meta.appendChild(enquireLink);
    figure.appendChild(previewImage);
    figure.appendChild(meta);

    const nextBtn = document.createElement("button");
    nextBtn.type = "button";
    nextBtn.className = "poster-preview-next";
    nextBtn.setAttribute("aria-label", "Next poster");
    nextBtn.textContent = "›";

    dialog.appendChild(closeBtn);
    dialog.appendChild(prevBtn);
    dialog.appendChild(figure);
    dialog.appendChild(nextBtn);
    document.body.appendChild(dialog);

    let currentItems = [];
    let currentIndex = 0;
    let lastTrigger = null;
    let touchStartX = null;

    const show = index => {
      if (!currentItems.length) return;
      currentIndex = (index + currentItems.length) % currentItems.length;
      const source = currentItems[currentIndex].querySelector("img");
      if (!source) return;
      const altText = source.alt || "Heritage Auto Finance poster";
      previewImage.src = source.currentSrc || source.src;
      previewImage.alt = altText;
      caption.textContent = altText;
      counter.textContent = (currentIndex + 1) + " / " + currentItems.length;
      enquireLink.href = buildWhatsAppUrl(
        "Hello Heritage Auto Finance, I saw your poster for \"" + altText + "\" and would like to know more." + getAttributionNote()
      );
      prevBtn.disabled = currentItems.length < 2;
      nextBtn.disabled = currentItems.length < 2;
    };

    gallery.addEventListener("click", event => {
      const image = event.target.closest(".poster-item img");
      if (!image) return;
      const item = image.closest(".poster-item");
      if (!item || item.getAttribute("aria-hidden") === "true") return;
      currentItems = Array.from(gallery.querySelectorAll(".poster-item")).filter(card =>
        card.getAttribute("aria-hidden") !== "true" && getComputedStyle(card).display !== "none"
      );
      currentIndex = currentItems.indexOf(item);
      lastTrigger = image;
      show(currentIndex);
      if (!dialog.open && typeof dialog.showModal === "function") dialog.showModal();
    });

    closeBtn.addEventListener("click", () => dialog.close());
    prevBtn.addEventListener("click", () => show(currentIndex - 1));
    nextBtn.addEventListener("click", () => show(currentIndex + 1));
    dialog.addEventListener("click", event => {
      if (event.target === dialog) dialog.close();
    });
    dialog.addEventListener("close", () => {
      if (lastTrigger && typeof lastTrigger.focus === "function") lastTrigger.focus();
    });
    dialog.addEventListener("keydown", event => {
      if (event.key === "ArrowLeft") { event.preventDefault(); show(currentIndex - 1); }
      if (event.key === "ArrowRight") { event.preventDefault(); show(currentIndex + 1); }
    });
    dialog.addEventListener("touchstart", event => {
      touchStartX = event.touches && event.touches.length ? event.touches[0].clientX : null;
    }, { passive: true });
    dialog.addEventListener("touchend", event => {
      if (touchStartX === null || !event.changedTouches || !event.changedTouches.length) return;
      const delta = event.changedTouches[0].clientX - touchStartX;
      touchStartX = null;
      if (Math.abs(delta) > 48) show(delta > 0 ? currentIndex - 1 : currentIndex + 1);
    }, { passive: true });
  }

  function initCursorGlow() {
    const finePointer = window.matchMedia && window.matchMedia("(hover: hover) and (pointer: fine)").matches;
    if (!finePointer || window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    if (document.querySelector(".haf-cursor-glow")) return;
    const glow = document.createElement("span");
    glow.className = "haf-cursor-glow";
    glow.setAttribute("aria-hidden", "true");
    document.body.appendChild(glow);
    let x = -500;
    let y = -500;
    let raf = 0;
    function render() {
      glow.style.transform = "translate3d(" + (x - 140) + "px," + (y - 140) + "px,0)";
      raf = 0;
    }
    document.addEventListener("pointermove", event => {
      if (event.pointerType !== "mouse") return;
      x = event.clientX;
      y = event.clientY;
      glow.classList.add("is-visible");
      if (!raf) raf = requestAnimationFrame(render);
    }, { passive: true });
    document.addEventListener("pointerleave", () => {
      glow.classList.remove("is-visible");
    });
  }

  function initDirectWhatsAppForm() {
    const directWaForm = document.getElementById("directWhatsAppEnquiry");
    if (!directWaForm || directWaForm.dataset.bound || directWaForm.dataset.mode === "crm") return;
    directWaForm.dataset.bound = "true";

    const nameEl = document.getElementById("waEnquiryName");
    const phoneInput = document.getElementById("waEnquiryPhone");
    const typeEl = document.getElementById("waEnquiryType");
    const messageEl = document.getElementById("waEnquiryMessage");
    const status = document.getElementById("waEnquiryStatus");
    const previewBox = document.getElementById("waPreviewBox");
    const previewText = document.getElementById("waPreviewText");
    const privacyWarning = document.getElementById("waPrivacyWarning");

    const buildFormMessage = () => {
      const name = sanitizeText(nameEl?.value, 80) || "[Your name]";
      const phone = sanitizeText(phoneInput?.value, 18) || "[Your mobile]";
      const rawType = sanitizeText(typeEl?.value, 50);
      const enquiryType = allowedEnquiryTypes.has(rawType) ? rawType : "[Select enquiry type]";
      const msg = sanitizeText(messageEl?.value, 500);
      const lines = [
        "Hello Heritage Auto Finance, I would like a callback.",
        "Name: " + name,
        "Mobile: " + phone,
        "Enquiry: " + enquiryType
      ];
      if (msg) lines.push("Message: " + msg);
      lines.push("Please contact me about this enquiry.");
      return lines.join("\n");
    };

    const updatePreview = () => {
      const hasAny = Boolean(nameEl?.value.trim() || phoneInput?.value.trim() || typeEl?.value || messageEl?.value.trim());
      if (previewBox && previewText) {
        previewBox.hidden = !hasAny;
        if (hasAny) previewText.textContent = buildFormMessage();
      }
      if (privacyWarning) {
        const sensitive = detectSensitiveInput(messageEl?.value || "");
        privacyWarning.hidden = !sensitive;
      }
    };

    [nameEl, phoneInput, typeEl, messageEl].forEach(el => {
      if (el) el.addEventListener("input", updatePreview);
      if (el && el.tagName === "SELECT") el.addEventListener("change", updatePreview);
    });

    directWaForm.addEventListener("submit", event => {
      event.preventDefault();
      if (!directWaForm.reportValidity()) return;

      const name = sanitizeText(nameEl?.value, 80);
      const phone = sanitizeText(phoneInput?.value, 18);
      const phoneDigits = phone.replace(/\D/g, "");
      const enquiryType = sanitizeText(typeEl?.value, 50);
      const message = sanitizeText(messageEl?.value, 500);

      if (name.length < 2) {
        if (nameEl) {
          nameEl.setCustomValidity("Please enter your name (at least 2 characters).");
          nameEl.reportValidity();
          nameEl.addEventListener("input", () => nameEl.setCustomValidity(""), { once: true });
        }
        if (status) status.textContent = "Please enter your name and try again.";
        return;
      }

      if (phoneDigits.length < 10 || phoneDigits.length > 15 || /^(\d)\1+$/.test(phoneDigits)) {
        if (phoneInput) {
          phoneInput.setCustomValidity("Please enter a valid phone number with 10 to 15 digits.");
          phoneInput.reportValidity();
          phoneInput.addEventListener("input", () => phoneInput.setCustomValidity(""), { once: true });
        }
        if (status) status.textContent = "Please check your mobile number and try again.";
        return;
      }
      if (phoneInput) phoneInput.setCustomValidity("");

      if (!allowedEnquiryTypes.has(enquiryType)) {
        if (status) status.textContent = "Please choose a valid enquiry type from the list.";
        return;
      }

      if (detectSensitiveInput(message)) {
        if (privacyWarning) privacyWarning.hidden = false;
        if (status) status.textContent = "For your safety, please remove ID numbers, PAN, OTPs, or passwords from your message first.";
        if (messageEl) messageEl.focus();
        return;
      }

      const finalMessage = buildFormMessage() + getAttributionNote();
      const url = buildWhatsAppUrl(finalMessage);
      if (typeof window.heritageEmitEnquiryEvent === "function") {
        window.heritageEmitEnquiryEvent("whatsapp_form");
      }

      if (status) {
        status.textContent = "Your message is ready. Review it in WhatsApp and press Send to submit. ";
        const fallbackLink = document.createElement("a");
        fallbackLink.href = url;
        fallbackLink.target = "_blank";
        fallbackLink.rel = "noopener noreferrer";
        fallbackLink.className = "wa-direct-fallback-link";
        fallbackLink.textContent = "Open WhatsApp ↗";
        status.appendChild(document.createElement("br"));
        status.appendChild(fallbackLink);
      }

      const waWindow = window.open(url, "_blank");
      if (waWindow) {
        try { waWindow.opener = null; } catch (_) { /* Cross-origin restrictions may apply. */ }
      } else {
        showToast("Tap 'Open WhatsApp ↗' below to continue.");
      }
    });
  }

  function init() {
    const shareButton = document.getElementById("siteShareButton");
    if (shareButton) {
      const defaultShareLabel = shareButton.textContent.trim();
      const copyShareLink = async url => {
        if (navigator.clipboard && window.isSecureContext) {
          await navigator.clipboard.writeText(url);
          shareButton.textContent = "✓ Link copied";
          showToast("Website link copied to clipboard");
          window.setTimeout(() => { shareButton.textContent = defaultShareLabel; }, 2200);
          return true;
        }
        return false;
      };
      shareButton.addEventListener("click", async () => {
        const shareData = {
          title: "Heritage Auto Finance",
          text: "Vehicle finance and motor insurance assistance in Mehsana and North Gujarat.",
          url: OFFICIAL_SITE_URL
        };
        try {
          if (navigator.share) {
            await navigator.share(shareData);
          } else if (!(await copyShareLink(shareData.url))) {
            window.prompt("Copy the Heritage Auto Finance website link:", shareData.url);
          }
        } catch (error) {
          if (error && error.name !== "AbortError") {
            try {
              if (!(await copyShareLink(shareData.url))) {
                window.prompt("Copy the Heritage Auto Finance website link:", shareData.url);
              }
            } catch (_) {
              window.prompt("Copy the Heritage Auto Finance website link:", shareData.url);
            }
          }
        }
      });
    }

    const progressBar = document.getElementById("scrollProgress");
    const updateScrollProgress = () => {
      if (!progressBar) return;
      const scrollable = document.documentElement.scrollHeight - window.innerHeight;
      const progress = scrollable > 0 ? (window.scrollY / scrollable) * 100 : 0;
      progressBar.style.width = Math.min(100, Math.max(0, progress)) + "%";
    };
    window.addEventListener("scroll", updateScrollProgress, { passive: true });
    updateScrollProgress();

    const floatingApply = document.getElementById("hafFloatingApply");
    if (floatingApply) {
      const updateFloatingApply = () => floatingApply.classList.toggle("is-visible", window.scrollY > 520);
      window.addEventListener("scroll", updateFloatingApply, { passive: true });
      updateFloatingApply();
    }

    const backToTop = document.getElementById("backToTop");
    if (backToTop) {
      const updateTopButton = () => backToTop.classList.toggle("show", window.scrollY > 300);
      window.addEventListener("scroll", updateTopButton, { passive: true });
      updateTopButton();
      backToTop.addEventListener("click", event => {
        event.preventDefault();
        window.scrollTo({ top: 0, behavior: "smooth" });
      });
    }

    const categories = ["all", "loans", "insurance"];
    document.querySelectorAll(".tab-btn").forEach((button, index) => {
      const cat = button.dataset.category || categories[index] || "all";
      button.dataset.category = cat;
      button.setAttribute("aria-pressed", String(index === 0));
      button.addEventListener("click", event => filterPosters(cat, event));
    });
    filterPosters("all");
    initPosterPreview();

    document.querySelectorAll(".faq-item").forEach(item => {
      item.setAttribute("aria-expanded", String(item.classList.contains("active")));
      item.addEventListener("click", () => toggleFaq(item));
      item.addEventListener("keydown", event => {
        if (event.key === "Enter" || event.key === " ") {
          event.preventDefault();
          toggleFaq(item);
        }
      });
    });

    // Calculator bindings (single listener each — no duplicate inline calls).
    syncInputPair("loanAmount", "loanAmountNum");
    syncInputPair("interestRate", "interestRateNum");
    syncInputPair("loanTenure", "loanTenureNum");

    document.querySelectorAll(".calc-preset-btn").forEach(btn => {
      btn.addEventListener("click", () => {
        const preset = presetConfigs[btn.dataset.preset];
        if (!preset) return;
        const amountEl = document.getElementById("loanAmount");
        const rateEl = document.getElementById("interestRate");
        const tenureEl = document.getElementById("loanTenure");
        if (amountEl) amountEl.value = String(preset.amount);
        if (rateEl) rateEl.value = String(preset.rate);
        if (tenureEl) tenureEl.value = String(preset.tenure);
        clearActivePreset();
        btn.classList.add("is-active");
        btn.setAttribute("aria-pressed", "true");
        calculateEMI();
      });
    });

    const copyEstimateBtn = document.getElementById("emiCopyBtn");
    if (copyEstimateBtn) {
      copyEstimateBtn.addEventListener("click", async () => {
        const amount = document.getElementById("amountLabel")?.textContent || "";
        const rate = document.getElementById("rateLabel")?.textContent || "";
        const tenure = document.getElementById("tenureLabel")?.textContent || "";
        const emi = document.getElementById("emiResult")?.textContent || "";
        const interest = document.getElementById("interestSummary")?.textContent || "";
        const total = document.getElementById("totalSummary")?.textContent || "";
        const summary = [
          "Heritage Auto Finance — Illustrative EMI Estimate",
          "Loan Amount: " + amount,
          "Interest Rate: " + rate + " p.a.",
          "Tenure: " + tenure,
          "Estimated EMI: " + emi + " / month",
          "Estimated Interest: " + interest,
          "Total Repayment: " + total,
          "(Estimate only; final terms depend on the lender.)"
        ].join("\n");
        try {
          if (navigator.clipboard && window.isSecureContext) {
            await navigator.clipboard.writeText(summary);
            copyEstimateBtn.textContent = "✓ Copied";
            showToast("EMI estimate copied");
            window.setTimeout(() => { copyEstimateBtn.textContent = "Copy Estimate"; }, 2200);
          } else {
            window.prompt("Copy your EMI estimate:", summary);
          }
        } catch (_) {
          window.prompt("Copy your EMI estimate:", summary);
        }
      });
    }

    ["monthlyIncome", "existingEmi"].forEach(id => {
      const element = document.getElementById(id);
      if (element) element.addEventListener("input", calculateEligibility);
    });

    calculateEMI();
    calculateEligibility();

    // Document readiness checklist.
    document.querySelectorAll(".checklist-tab").forEach(btn => {
      btn.addEventListener("click", () => renderChecklist(btn.dataset.profile));
    });
    const resetBtn = document.getElementById("checklistResetBtn");
    if (resetBtn) {
      resetBtn.addEventListener("click", () => {
        delete checklistState[activeChecklistKey];
        renderChecklist(activeChecklistKey);
        showToast("Checklist reset");
      });
    }
    if (document.getElementById("checklistGrid")) renderChecklist("salaried");

    initReveal();
    initCursorGlow();
    initDirectWhatsAppForm();

    // Desktop-only pointer lighting: subtle, accessible depth without a heavy 3D library.
    if (!window.matchMedia("(prefers-reduced-motion: reduce)").matches &&
        window.matchMedia("(hover: hover) and (pointer: fine)").matches) {
      const hero = document.querySelector(".hero-banner");
      if (hero) {
        hero.addEventListener("pointermove", event => {
          const rect = hero.getBoundingClientRect();
          hero.style.setProperty("--haf-pointer-x", ((event.clientX - rect.left) / rect.width * 100) + "%");
          hero.style.setProperty("--haf-pointer-y", ((event.clientY - rect.top) / rect.height * 100) + "%");
        }, { passive: true });
        hero.addEventListener("pointerleave", () => {
          hero.style.setProperty("--haf-pointer-x", "50%");
          hero.style.setProperty("--haf-pointer-y", "40%");
        }, { passive: true });
      }
      document.querySelectorAll(".poster-grid .poster-item").forEach(card => {
        card.addEventListener("pointermove", event => {
          const rect = card.getBoundingClientRect();
          const x = (event.clientX - rect.left) / rect.width;
          const y = (event.clientY - rect.top) / rect.height;
          card.style.setProperty("--haf-card-x", (x * 100) + "%");
          card.style.setProperty("--haf-card-y", (y * 100) + "%");
          card.style.transform = "perspective(900px) rotateX(" + ((0.5 - y) * 4).toFixed(2) + "deg) rotateY(" + ((x - 0.5) * 5).toFixed(2) + "deg) translateY(-2px)";
        }, { passive: true });
        card.addEventListener("pointerleave", () => { card.style.transform = ""; }, { passive: true });
      });
    }

    // Active section indicator for the main navigation, with graceful fallback.
    const navLinks = Array.from(document.querySelectorAll('nav .nav-links a[href^="#"]'));
    const navTargets = navLinks.map(link => document.querySelector(link.getAttribute("href"))).filter(Boolean);
    if ("IntersectionObserver" in window && navTargets.length) {
      const navObserver = new IntersectionObserver(entries => {
        const visible = entries.filter(entry => entry.isIntersecting)
          .sort((a, b) => b.intersectionRatio - a.intersectionRatio)[0];
        if (!visible) return;
        navLinks.forEach(link => {
          const active = link.getAttribute("href") === "#" + visible.target.id;
          if (active) link.setAttribute("aria-current", "location");
          else link.removeAttribute("aria-current");
        });
      }, { rootMargin: "-22% 0px -62% 0px", threshold: [0, 0.15, 0.35, 0.6] });
      navTargets.forEach(target => navObserver.observe(target));
    }
  }

  function startHeroTyping() {
    const target = document.querySelector(".typed-text");
    if (!target || target.dataset.typingStarted === "true") return;
    target.dataset.typingStarted = "true";
    typeNext();
  }
  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", startHeroTyping, { once: true });
  } else {
    startHeroTyping();
  }

  window.filterPosters = filterPosters;
  window.calculateEMI = calculateEMI;
  window.calculateEligibility = calculateEligibility;
  window.toggleFaq = toggleFaq;
  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", init, { once: true });
  else init();
})();
