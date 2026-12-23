/* Heritage Auto Finance — Lightweight PWA Support
   Removed unused wizard, extra calculators, PDF quote & checklist modules to keep the site fast. */
(function () {
  "use strict";

  function initPwaSupport() {
    if ("serviceWorker" in navigator) {
      window.addEventListener("load", () => {
        navigator.serviceWorker.register("/sw.js").catch(() => { /* optional in restricted previews */ });
      });
    }

    const installBtn = document.getElementById("pwaInstallBtn");
    const iosDialog = document.getElementById("pwaIosDialog");
    const iosClose = document.getElementById("pwaIosClose");
    const offlineBanner = document.getElementById("hafOfflineBanner");

    const isStandalone = window.matchMedia("(display-mode: standalone)").matches ||
      window.navigator.standalone === true;
    const isIos = /iphone|ipad|ipod/i.test(window.navigator.userAgent);

    let deferredPrompt = null;

    if (installBtn && !isStandalone) {
      if (isIos) {
        installBtn.hidden = false;
        installBtn.textContent = "↓ Install on iOS";
      }
      window.addEventListener("beforeinstallprompt", event => {
        event.preventDefault();
        deferredPrompt = event;
        installBtn.hidden = false;
        installBtn.textContent = "↓ Install App";
      });
      window.addEventListener("appinstalled", () => {
        deferredPrompt = null;
        installBtn.hidden = true;
      });
      installBtn.addEventListener("click", async () => {
        if (deferredPrompt) {
          await deferredPrompt.prompt();
          const { outcome } = await deferredPrompt.userChoice;
          if (outcome === "accepted") {
            deferredPrompt = null;
            installBtn.hidden = true;
          }
        } else if (isIos && iosDialog && typeof iosDialog.showModal === "function") {
          iosDialog.showModal();
        }
      });
    }

    if (iosClose && iosDialog) {
      iosClose.addEventListener("click", () => iosDialog.close());
      iosDialog.addEventListener("click", event => {
        if (event.target === iosDialog) iosDialog.close();
      });
    }

    const syncOnline = () => {
      if (offlineBanner) offlineBanner.hidden = navigator.onLine;
    };
    window.addEventListener("online", syncOnline);
    window.addEventListener("offline", syncOnline);
    syncOnline();
  }

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", initPwaSupport, { once: true });
  } else {
    initPwaSupport();
  }
})();
