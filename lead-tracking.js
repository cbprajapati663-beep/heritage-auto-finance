/* Heritage Auto Finance — privacy-conscious enquiry attribution.
   Adds optional campaign context to WhatsApp enquiries; no analytics vendor,
   cookies, personal-data collection, or persistent storage is used. */
(function () {
  "use strict";
  const allowedCampaignKeys = ["utm_source", "utm_medium", "utm_campaign", "utm_content"];
  const stripControlChars = value => String(value || "").replace(/[\u0000-\u001F\u007F]/g, " ").replace(/\s+/g, " ").trim();
  const params = new URLSearchParams(window.location.search);
  const campaign = allowedCampaignKeys
    .map(key => [key.replace("utm_", ""), stripControlChars(params.get(key)).slice(0, 100)])
    .filter(([, value]) => value.length > 0)
    .map(([key, value]) => key + ": " + value);
  const pageName = stripControlChars(document.title.split("|")[0]).slice(0, 80) || "Heritage Auto Finance";
  const sourceParts = ["Website", "Page: " + pageName, ...campaign];
  const sourceNote = "\n\n— Enquiry source: " + sourceParts.join(" | ");
  const trackedLinks = new WeakSet();

  function getCampaignObject() {
    return campaign.reduce((out, item) => {
      const split = item.indexOf(": ");
      if (split > 0) out[item.slice(0, split)] = item.slice(split + 2);
      return out;
    }, {});
  }

  function trackWhatsAppLink(link) {
    if (!link || trackedLinks.has(link)) return;
    let url;
    try { url = new URL(link.href); } catch (_) { return; }
    if (url.protocol !== "https:") return;
    if (url.hostname !== "wa.me" && !url.hostname.endsWith(".wa.me")) return;
    const originalText = url.searchParams.get("text") || "Hello Heritage Auto Finance, I would like to enquire about your services.";
    if (!originalText.includes("Enquiry source:")) {
      url.searchParams.set("text", originalText + sourceNote);
      link.href = url.toString();
    }
    trackedLinks.add(link);
  }

  function emitEnquiryEvent(channel) {
    window.dispatchEvent(new CustomEvent("heritage:enquiry", {
      detail: { channel: channel || "whatsapp", page: pageName, campaign: getCampaignObject() }
    }));
  }

  window.heritageGetEnquirySourceNote = () => sourceNote;
  window.heritageEmitEnquiryEvent = emitEnquiryEvent;

  function init() {
    document.querySelectorAll('a[href*="wa.me/"]').forEach(trackWhatsAppLink);
    document.addEventListener("click", function (event) {
      const link = event.target.closest('a[href*="wa.me/"]');
      if (link) {
        trackWhatsAppLink(link);
        emitEnquiryEvent("whatsapp");
      }
    });
  }

  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", init, { once: true });
  else init();
})();
