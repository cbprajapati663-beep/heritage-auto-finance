/* Heritage Auto Finance — DSA Partner Features, Ambient Gold-Dust Canvas,
   Language Switcher (EN / GU / HI), and 3D Card Tilt. */
(function () {
  "use strict";

  /* 1. Ambient Gold-Dust Particle & Orbital Depth Canvas (Hero Backdrop) */
  function initHeroAmbientCanvas() {
    const hero = document.querySelector(".hero-banner");
    if (!hero || document.getElementById("heroAmbientCanvas")) return;
    const reduced = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    if (reduced) return;

    const canvas = document.createElement("canvas");
    canvas.id = "heroAmbientCanvas";
    canvas.className = "hero-ambient-canvas";
    canvas.setAttribute("aria-hidden", "true");
    hero.insertBefore(canvas, hero.firstChild);

    const ctx = canvas.getContext("2d");
    if (!ctx) return;

    let width = 0;
    let height = 0;
    let dpr = 1;
    let pointerX = 0.5;
    let pointerY = 0.4;
    let visible = true;
    let rafId = 0;

    const particles = Array.from({ length: 44 }, (_, i) => ({
      x: Math.random(),
      y: Math.random(),
      z: 0.35 + Math.random() * 0.9,
      r: 0.8 + Math.random() * 1.9,
      vy: 0.004 + Math.random() * 0.012,
      phase: i * 0.7,
      gold: i % 3 !== 0,
    }));

    function resize() {
      dpr = Math.min(window.devicePixelRatio || 1, 2);
      width = hero.clientWidth || window.innerWidth;
      height = hero.clientHeight || 600;
      canvas.width = Math.max(1, Math.floor(width * dpr));
      canvas.height = Math.max(1, Math.floor(height * dpr));
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    }

    resize();
    window.addEventListener("resize", resize);

    hero.addEventListener("pointermove", event => {
      const rect = hero.getBoundingClientRect();
      if (rect.width > 0 && rect.height > 0) {
        pointerX = (event.clientX - rect.left) / rect.width;
        pointerY = (event.clientY - rect.top) / rect.height;
      }
    }, { passive: true });

    if ("IntersectionObserver" in window) {
      const observer = new IntersectionObserver(entries => {
        visible = entries.some(entry => entry.isIntersecting);
        if (visible && !rafId) rafId = requestAnimationFrame(draw);
      }, { threshold: 0.02 });
      observer.observe(hero);
    }

    let t = 0;
    function draw() {
      if (!visible) {
        rafId = 0;
        return;
      }
      t += 0.008;
      ctx.clearRect(0, 0, width, height);

      // Subtle drifting orbital ellipses for 3D depth.
      ctx.save();
      ctx.translate(width * (0.52 + (pointerX - 0.5) * 0.04), height * (0.42 + (pointerY - 0.5) * 0.03));
      ctx.rotate(t * 0.06);
      ctx.strokeStyle = "rgba(244, 180, 26, 0.08)";
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.ellipse(0, 0, width * 0.34, height * 0.22, -0.22, 0, Math.PI * 2);
      ctx.stroke();
      ctx.rotate(-t * 0.11);
      ctx.strokeStyle = "rgba(159, 123, 224, 0.08)";
      ctx.beginPath();
      ctx.ellipse(0, 0, width * 0.42, height * 0.29, 0.28, 0, Math.PI * 2);
      ctx.stroke();
      ctx.restore();

      // Parallax gold & violet dust motes.
      for (const p of particles) {
        p.y -= p.vy * 0.04;
        if (p.y < -0.02) {
          p.y = 1.02;
          p.x = Math.random();
        }
        const px = (p.x + (pointerX - 0.5) * 0.045 * p.z) * width;
        const py = (p.y + (pointerY - 0.5) * 0.035 * p.z) * height;
        const alpha = (0.18 + 0.22 * Math.sin(t * 3 + p.phase)) * p.z;
        ctx.fillStyle = p.gold
          ? `rgba(244, 198, 92, ${alpha.toFixed(3)})`
          : `rgba(176, 138, 240, ${(alpha * 0.85).toFixed(3)})`;
        ctx.beginPath();
        ctx.arc(px, py, p.r, 0, Math.PI * 2);
        ctx.fill();
      }

      rafId = requestAnimationFrame(draw);
    }

    rafId = requestAnimationFrame(draw);
  }

  /* 2. Multi-Language Switcher (EN / GU / HI) — in-memory only */
  const i18nCopy = {
    en: {
      badge: "Vehicle Finance, Home Loans & Insurance Assistance",
      supporting: "Vehicle finance, home loan guidance, and complete insurance assistance for individuals and businesses across Mehsana and North Gujarat.",
      ctaPrimary: "Request a Callback",
      ctaSecondary: "Calculate Your EMI",
      dsaTitle: "Multi-Lender Finance & Insurance Channel Partner",
      dsaSub: "Clear guidance on vehicle loans, home loans, and all major types of insurance for individuals and businesses across North Gujarat.",
      toolsTitle: "EMI Calculator",
      contactTitle: "Request A Free Callback",
    },
    gu: {
      badge: "વાહન ફાઇનાન્સ, હોમ લોન અને ઇન્સ્યોરન્સ સહાય",
      supporting: "મહેસાણા અને ઉત્તર ગુજરાતમાં વાહન ફાઇનાન્સ, હોમ લોન અને તમામ પ્રકારના ઇન્સ્યોરન્સ માટે સ્પષ્ટ માર્ગદર્શન.",
      ctaPrimary: "કોલબેક માટે વિનંતી કરો",
      ctaSecondary: "તમારી EMI ગણો",
      dsaTitle: "મલ્ટી-લેન્ડર ફાઇનાન્સ અને ઇન્સ્યોરન્સ ચેનલ પાર્ટનર",
      dsaSub: "ઉત્તર ગુજરાતમાં વાહન લોન, હોમ લોન અને તમામ મુખ્ય વીમા પ્રકારો માટે સ્પષ્ટ માર્ગદર્શન.",
      toolsTitle: "EMI કેલ્ક્યુલેટર",
      contactTitle: "ફ્રી કોલબેક માટે અરજી કરો",
    },
    hi: {
      badge: "वाहन फाइनेंस, होम लोन और इंश्योरेंस सहायता",
      supporting: "मेहसाणा और उत्तर गुजरात में वाहन फाइनेंस, होम लोन और सभी प्रकार के इंश्योरेंस के लिए स्पष्ट मार्गदर्शन।",
      ctaPrimary: "कॉलबैक का अनुरोध करें",
      ctaSecondary: "अपनी EMI कैलकुलेट करें",
      dsaTitle: "मल्टी-लेंडर फाइनेंस एवं इंश्योरेंस चैनल पार्टनर",
      dsaSub: "उत्तर गुजरात में वाहन लोन, होम लोन और सभी प्रमुख इंश्योरेंस विकल्पों के लिए स्पष्ट मार्गदर्शन।",
      toolsTitle: "EMI कैलकुलेटर",
      contactTitle: "फ्री कॉलबैक के लिए अनुरोध करें",
    },
  };

  function initLanguageSwitcher() {
    const buttons = document.querySelectorAll("[data-lang]");
    if (!buttons.length) return;

    function applyLang(lang) {
      const pack = i18nCopy[lang] || i18nCopy.en;
      document.querySelectorAll("[data-i18n]").forEach(el => {
        const key = el.dataset.i18n;
        if (pack[key]) el.textContent = pack[key];
      });
      buttons.forEach(btn => {
        const active = btn.dataset.lang === lang;
        btn.classList.toggle("is-active", active);
        btn.setAttribute("aria-pressed", String(active));
      });
      document.documentElement.lang = lang === "gu" ? "gu-IN" : lang === "hi" ? "hi-IN" : "en-IN";
    }

    buttons.forEach(btn => {
      btn.addEventListener("click", () => applyLang(btn.dataset.lang));
    });
  }

  /* 4. Subtle 3D Perspective Tilt on DSA & Service Cards (Desktop only) */
  function init3dCardTilt() {
    if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    if (!window.matchMedia("(hover: hover) and (pointer: fine)").matches) return;

    document.querySelectorAll(".dsa-bento-card, .detail-box, .journey-step, .dsa-stage").forEach(card => {
      card.addEventListener("pointermove", event => {
        const rect = card.getBoundingClientRect();
        if (!rect.width || !rect.height) return;
        const x = (event.clientX - rect.left) / rect.width;
        const y = (event.clientY - rect.top) / rect.height;
        const rx = ((0.5 - y) * 5).toFixed(2);
        const ry = ((x - 0.5) * 6).toFixed(2);
        card.style.transform = `perspective(900px) rotateX(${rx}deg) rotateY(${ry}deg) translateY(-3px)`;
      }, { passive: true });
      card.addEventListener("pointerleave", () => {
        card.style.transform = "";
      }, { passive: true });
    });
  }

  function init() {
    initHeroAmbientCanvas();
    initLanguageSwitcher();
    init3dCardTilt();
  }

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", init, { once: true });
  } else {
    init();
  }
})();
