/* Heritage Auto Finance — Admin CRM Logic (Firebase Web Modular SDK v11.4.0)
   Zero innerHTML, bounded queries (limit 100), canonical handleFirestoreError wrapper. */
import { initializeApp, getApps, getApp } from "https://www.gstatic.com/firebasejs/11.4.0/firebase-app.js";
import {
  getAuth,
  GoogleAuthProvider,
  onAuthStateChanged,
  signInWithPopup,
  signOut,
} from "https://www.gstatic.com/firebasejs/11.4.0/firebase-auth.js";
import {
  getFirestore,
  collection,
  doc,
  query,
  orderBy,
  limit,
  getDoc,
  getDocFromServer,
  getDocs,
  addDoc,
  updateDoc,
  deleteDoc,
  serverTimestamp,
} from "https://www.gstatic.com/firebasejs/11.4.0/firebase-firestore.js";

const OperationType = {
  CREATE: "create",
  UPDATE: "update",
  DELETE: "delete",
  LIST: "list",
  GET: "get",
  WRITE: "write",
};

const BOOTSTRAP_ADMIN_EMAIL = "cbprajapati663@gmail.com";
const formatINR = v => "₹ " + Math.round(Number(v) || 0).toLocaleString("en-IN");
const sanitizePhone = p => String(p || "").replace(/[^\d]/g, "");
const waUrl = (phone, msg) => {
  const digits = sanitizePhone(phone);
  const full = digits.length === 10 ? "91" + digits : digits;
  const u = new URL("https://wa.me/" + full);
  u.searchParams.set("text", msg);
  return u.toString();
};

const cfg = await fetch("/firebase-applet-config.json").then(r => r.json());
const app = getApps().length ? getApp() : initializeApp(cfg);
const auth = getAuth(app);
const db = getFirestore(app, cfg.firestoreDatabaseId);
const googleProvider = new GoogleAuthProvider();

function handleFirestoreError(error, operationType, path) {
  const errInfo = {
    error: error instanceof Error ? error.message : String(error),
    authInfo: {
      userId: auth.currentUser?.uid,
      email: auth.currentUser?.email,
      emailVerified: auth.currentUser?.emailVerified,
      isAnonymous: auth.currentUser?.isAnonymous,
      tenantId: auth.currentUser?.tenantId,
      providerInfo: (auth.currentUser?.providerData || []).map(p => ({
        providerId: p.providerId,
        email: p.email,
      })),
    },
    operationType,
    path,
  };
  console.error("Firestore Error: ", JSON.stringify(errInfo));
  throw new Error(JSON.stringify(errInfo));
}

async function testConnection() {
  try {
    await getDocFromServer(doc(db, "test", "connection"));
  } catch (error) {
    if (error instanceof Error && error.message.includes("the client is offline")) {
      console.error("Please check your Firebase configuration.");
    }
  }
}
testConnection();

const toastEl = document.getElementById("adminToast");
let toastTimer = 0;
function showToast(msg) {
  if (!toastEl) return;
  toastEl.textContent = msg;
  toastEl.hidden = false;
  window.clearTimeout(toastTimer);
  toastTimer = window.setTimeout(() => { toastEl.hidden = true; }, 2600);
}

const authView = document.getElementById("adminAuthView");
const appView = document.getElementById("adminAppView");
const authError = document.getElementById("adminAuthError");
const userEmailEl = document.getElementById("adminUserEmail");
const signOutBtn = document.getElementById("adminSignOutBtn");
const refreshBtn = document.getElementById("adminRefreshBtn");

let currentUser = null;
let leadsCache = [];
let renewalsCache = [];
let referralsCache = [];

function showAuthError(msg) {
  if (!authError) return;
  authError.textContent = msg;
  authError.hidden = false;
}

async function verifyAdminAccess(user) {
  if (!user || !user.emailVerified) return false;
  if (user.email === BOOTSTRAP_ADMIN_EMAIL) return true;
  try {
    const snap = await getDoc(doc(db, "admins", user.uid));
    return snap.exists();
  } catch {
    return false;
  }
}

function makeEl(tag, cls, text) {
  const el = document.createElement(tag);
  if (cls) el.className = cls;
  if (text !== undefined) el.textContent = text;
  return el;
}

function daysUntil(isoDate) {
  const today = new Date();
  today.setHours(0, 0, 0, 0);
  const target = new Date(isoDate + "T00:00:00");
  return Math.round((target.getTime() - today.getTime()) / 86400000);
}

function updateKpis() {
  document.getElementById("kpiLeads").textContent = String(leadsCache.length);
  document.getElementById("kpiPending").textContent = String(
    leadsCache.filter(l => ["New", "Follow-up", "Docs Pending"].includes(l.status)).length
  );
  document.getElementById("kpiRenewalsDue").textContent = String(
    renewalsCache.filter(r => r.status !== "Renewed" && daysUntil(r.expiryDate) <= 30).length
  );
  document.getElementById("kpiReferrals").textContent = String(referralsCache.length);
}

function renderLeads() {
  const tbody = document.getElementById("leadsTableBody");
  const search = (document.getElementById("leadSearchInput")?.value || "").trim().toLowerCase();
  const statusFilter = document.getElementById("leadStatusFilter")?.value || "all";
  if (!tbody) return;
  tbody.replaceChildren();

  const filtered = leadsCache.filter(lead => {
    if (statusFilter !== "all" && lead.status !== statusFilter) return false;
    if (!search) return true;
    const hay = [lead.name, lead.phone, lead.city, lead.enquiryType, lead.message].join(" ").toLowerCase();
    return hay.includes(search);
  });

  if (!filtered.length) {
    const tr = document.createElement("tr");
    const td = makeEl("td", "admin-empty", "No matching enquiries found.");
    td.colSpan = 5;
    tr.appendChild(td);
    tbody.appendChild(tr);
    return;
  }

  const statuses = ["New", "Follow-up", "Docs Pending", "Sanctioned", "Closed"];
  filtered.forEach(item => {
    const tr = document.createElement("tr");

    const tdCust = document.createElement("td");
    tdCust.appendChild(makeEl("strong", "", item.name));
    tdCust.appendChild(document.createElement("br"));
    tdCust.appendChild(makeEl("small", "", item.phone + (item.city ? " · " + item.city : "")));
    tr.appendChild(tdCust);

    const tdType = document.createElement("td");
    tdType.appendChild(makeEl("div", "", item.enquiryType));
    tdType.appendChild(makeEl("small", "", item.source.replace("_", " ")));
    tr.appendChild(tdType);

    const tdDet = document.createElement("td");
    const parts = [];
    if (item.profile) parts.push(item.profile);
    if (item.vehiclePrice) parts.push("Vehicle: " + formatINR(item.vehiclePrice));
    if (item.monthlyIncome) parts.push("Income: " + formatINR(item.monthlyIncome));
    if (item.message) parts.push(item.message);
    tdDet.textContent = parts.length ? parts.join(" · ") : "—";
    tr.appendChild(tdDet);

    const tdStatus = document.createElement("td");
    const sel = document.createElement("select");
    sel.className = "admin-select";
    statuses.forEach(s => {
      const opt = document.createElement("option");
      opt.value = s;
      opt.textContent = s;
      opt.selected = item.status === s;
      sel.appendChild(opt);
    });
    const noteInput = document.createElement("input");
    noteInput.type = "text";
    noteInput.className = "admin-input";
    noteInput.style.marginTop = "6px";
    noteInput.style.width = "100%";
    noteInput.style.boxSizing = "border-box";
    noteInput.maxLength = 500;
    noteInput.placeholder = "Add note...";
    noteInput.value = item.adminNotes || "";

    const saveBtn = makeEl("button", "admin-btn", "Save");
    saveBtn.type = "button";
    saveBtn.style.marginTop = "6px";
    saveBtn.addEventListener("click", async () => {
      try {
        await updateDoc(doc(db, "leads", item.id), {
          status: sel.value,
          adminNotes: noteInput.value.trim().slice(0, 500),
          updatedAt: serverTimestamp(),
        });
        item.status = sel.value;
        item.adminNotes = noteInput.value.trim().slice(0, 500);
        updateKpis();
        showToast("Lead updated");
      } catch (err) {
        showToast("Could not update lead");
        handleFirestoreError(err, OperationType.UPDATE, "leads/" + item.id);
      }
    });

    tdStatus.appendChild(sel);
    tdStatus.appendChild(noteInput);
    tdStatus.appendChild(saveBtn);
    tr.appendChild(tdStatus);

    const tdAct = document.createElement("td");
    const waLink = makeEl("a", "admin-btn-primary", "WhatsApp ↗");
    waLink.href = waUrl(
      item.phone,
      "Hello " + item.name + ", this is Heritage Auto Finance following up regarding your " + item.enquiryType + " enquiry."
    );
    waLink.target = "_blank";
    waLink.rel = "noopener noreferrer";
    waLink.style.marginBottom = "6px";
    const delBtn = makeEl("button", "admin-btn admin-btn-danger", "Delete");
    delBtn.type = "button";
    delBtn.addEventListener("click", async () => {
      try {
        await deleteDoc(doc(db, "leads", item.id));
        leadsCache = leadsCache.filter(l => l.id !== item.id);
        renderLeads();
        updateKpis();
        showToast("Lead deleted");
      } catch (err) {
        showToast("Delete failed");
        handleFirestoreError(err, OperationType.DELETE, "leads/" + item.id);
      }
    });
    tdAct.appendChild(waLink);
    tdAct.appendChild(document.createElement("br"));
    tdAct.appendChild(delBtn);
    tr.appendChild(tdAct);

    tbody.appendChild(tr);
  });
}

function renderRenewals() {
  const tbody = document.getElementById("renewalsTableBody");
  if (!tbody) return;
  tbody.replaceChildren();

  if (!renewalsCache.length) {
    const tr = document.createElement("tr");
    const td = makeEl("td", "admin-empty", "No renewal reminders added yet.");
    td.colSpan = 5;
    tr.appendChild(td);
    tbody.appendChild(tr);
    return;
  }

  const statuses = ["Upcoming", "Reminded", "Renewed", "Lapsed"];
  renewalsCache.forEach(item => {
    const days = daysUntil(item.expiryDate);
    const tr = document.createElement("tr");

    const tdOwner = document.createElement("td");
    tdOwner.appendChild(makeEl("strong", "", item.customerName));
    tdOwner.appendChild(document.createElement("br"));
    tdOwner.appendChild(makeEl("small", "", item.phone));
    tr.appendChild(tdOwner);

    const tdVeh = document.createElement("td");
    tdVeh.appendChild(makeEl("div", "", item.vehicleLabel + (item.regNumber ? " (" + item.regNumber + ")" : "")));
    tdVeh.appendChild(makeEl("small", "", item.policyType + (item.insurer ? " · " + item.insurer : "")));
    tr.appendChild(tdVeh);

    const tdExp = document.createElement("td");
    tdExp.appendChild(makeEl("div", "", item.expiryDate));
    const badgeCls = item.status === "Renewed"
      ? "admin-badge is-ok"
      : days <= 15
        ? "admin-badge is-urgent"
        : days <= 30
          ? "admin-badge is-soon"
          : "admin-badge is-ok";
    const badgeTxt = item.status === "Renewed"
      ? "Renewed"
      : days < 0
        ? "Overdue " + Math.abs(days) + "d"
        : days === 0
          ? "Expires Today"
          : "In " + days + " days";
    tdExp.appendChild(makeEl("span", badgeCls, badgeTxt));
    tr.appendChild(tdExp);

    const tdStat = document.createElement("td");
    const sel = document.createElement("select");
    sel.className = "admin-select";
    statuses.forEach(s => {
      const opt = document.createElement("option");
      opt.value = s;
      opt.textContent = s;
      opt.selected = item.status === s;
      sel.appendChild(opt);
    });
    sel.addEventListener("change", async () => {
      try {
        await updateDoc(doc(db, "renewals", item.id), {
          status: sel.value,
          updatedAt: serverTimestamp(),
        });
        item.status = sel.value;
        renderRenewals();
        updateKpis();
        showToast("Renewal status updated");
      } catch (err) {
        showToast("Update failed");
        handleFirestoreError(err, OperationType.UPDATE, "renewals/" + item.id);
      }
    });
    tdStat.appendChild(sel);
    tr.appendChild(tdStat);

    const tdAct = document.createElement("td");
    const waLink = makeEl("a", "admin-btn-primary", "Remind ↗");
    waLink.href = waUrl(
      item.phone,
      "Hello " + item.customerName + ", friendly reminder from Heritage Auto Finance: your " +
        item.policyType + " insurance for " + item.vehicleLabel +
        (item.regNumber ? " (" + item.regNumber + ")" : "") +
        " is due on " + item.expiryDate + ". Reply here for renewal assistance."
    );
    waLink.target = "_blank";
    waLink.rel = "noopener noreferrer";
    waLink.style.marginBottom = "6px";
    const delBtn = makeEl("button", "admin-btn admin-btn-danger", "Delete");
    delBtn.type = "button";
    delBtn.addEventListener("click", async () => {
      try {
        await deleteDoc(doc(db, "renewals", item.id));
        renewalsCache = renewalsCache.filter(r => r.id !== item.id);
        renderRenewals();
        updateKpis();
        showToast("Renewal deleted");
      } catch (err) {
        showToast("Delete failed");
        handleFirestoreError(err, OperationType.DELETE, "renewals/" + item.id);
      }
    });
    tdAct.appendChild(waLink);
    tdAct.appendChild(document.createElement("br"));
    tdAct.appendChild(delBtn);
    tr.appendChild(tdAct);

    tbody.appendChild(tr);
  });
}

function renderReferrals() {
  const tbody = document.getElementById("referralsTableBody");
  if (!tbody) return;
  tbody.replaceChildren();

  if (!referralsCache.length) {
    const tr = document.createElement("tr");
    const td = makeEl("td", "admin-empty", "No dealer referrals received yet.");
    td.colSpan = 5;
    tr.appendChild(td);
    tbody.appendChild(tr);
    return;
  }

  const statuses = ["New", "Contacted", "Docs Pending", "Sanctioned", "Closed"];
  referralsCache.forEach(item => {
    const tr = document.createElement("tr");

    const tdDealer = document.createElement("td");
    tdDealer.appendChild(makeEl("strong", "", item.dealerName));
    tdDealer.appendChild(document.createElement("br"));
    tdDealer.appendChild(makeEl("small", "", (item.showroomName ? item.showroomName + " · " : "") + item.dealerPhone));
    tr.appendChild(tdDealer);

    const tdCust = document.createElement("td");
    tdCust.appendChild(makeEl("strong", "", item.customerName));
    tdCust.appendChild(document.createElement("br"));
    tdCust.appendChild(makeEl("small", "", item.customerPhone + (item.city ? " · " + item.city : "")));
    tr.appendChild(tdCust);

    const tdInfo = document.createElement("td");
    tdInfo.textContent = item.enquiryType + (item.approxAmount ? " · " + formatINR(item.approxAmount) : "") + (item.notes ? " — " + item.notes : "");
    tr.appendChild(tdInfo);

    const tdStat = document.createElement("td");
    const sel = document.createElement("select");
    sel.className = "admin-select";
    statuses.forEach(s => {
      const opt = document.createElement("option");
      opt.value = s;
      opt.textContent = s;
      opt.selected = item.status === s;
      sel.appendChild(opt);
    });
    sel.addEventListener("change", async () => {
      try {
        await updateDoc(doc(db, "dealerReferrals", item.id), {
          status: sel.value,
          updatedAt: serverTimestamp(),
        });
        item.status = sel.value;
        showToast("Referral updated");
      } catch (err) {
        showToast("Update failed");
        handleFirestoreError(err, OperationType.UPDATE, "dealerReferrals/" + item.id);
      }
    });
    tdStat.appendChild(sel);
    tr.appendChild(tdStat);

    const tdAct = document.createElement("td");
    const waDealer = makeEl("a", "admin-btn", "Reply Dealer ↗");
    waDealer.href = waUrl(item.dealerPhone, "Hello " + item.dealerName + ", we received your referral for " + item.customerName + " (" + item.enquiryType + ").");
    waDealer.target = "_blank";
    waDealer.rel = "noopener noreferrer";
    waDealer.style.marginBottom = "6px";
    const delBtn = makeEl("button", "admin-btn admin-btn-danger", "Delete");
    delBtn.type = "button";
    delBtn.addEventListener("click", async () => {
      try {
        await deleteDoc(doc(db, "dealerReferrals", item.id));
        referralsCache = referralsCache.filter(r => r.id !== item.id);
        renderReferrals();
        updateKpis();
        showToast("Referral deleted");
      } catch (err) {
        showToast("Delete failed");
        handleFirestoreError(err, OperationType.DELETE, "dealerReferrals/" + item.id);
      }
    });
    tdAct.appendChild(waDealer);
    tdAct.appendChild(document.createElement("br"));
    tdAct.appendChild(delBtn);
    tr.appendChild(tdAct);

    tbody.appendChild(tr);
  });
}

async function loadAllData() {
  if (!currentUser) return;
  try {
    const [leadSnap, renSnap, refSnap] = await Promise.all([
      getDocs(query(collection(db, "leads"), orderBy("createdAt", "desc"), limit(100))),
      getDocs(query(collection(db, "renewals"), orderBy("expiryDate", "asc"), limit(100))),
      getDocs(query(collection(db, "dealerReferrals"), orderBy("createdAt", "desc"), limit(100))),
    ]);
    leadsCache = leadSnap.docs.map(d => ({ id: d.id, ...d.data() }));
    renewalsCache = renSnap.docs.map(d => ({ id: d.id, ...d.data() }));
    referralsCache = refSnap.docs.map(d => ({ id: d.id, ...d.data() }));
    renderLeads();
    renderRenewals();
    renderReferrals();
    updateKpis();
  } catch (err) {
    showToast("Failed to load CRM data");
    handleFirestoreError(err, OperationType.LIST, "leads|renewals|dealerReferrals");
  }
}

document.getElementById("adminGoogleSignInBtn")?.addEventListener("click", async () => {
  if (authError) authError.hidden = true;
  try {
    await signInWithPopup(auth, googleProvider);
  } catch (err) {
    showAuthError(err instanceof Error ? err.message : "Google Sign-In cancelled or failed.");
  }
});

signOutBtn?.addEventListener("click", () => signOut(auth));
refreshBtn?.addEventListener("click", async () => {
  await loadAllData();
  showToast("CRM refreshed");
});

document.querySelectorAll("[data-admin-tab]").forEach(btn => {
  btn.addEventListener("click", () => {
    const tab = btn.dataset.adminTab;
    document.querySelectorAll("[data-admin-tab]").forEach(b => {
      const active = b === btn;
      b.classList.toggle("is-active", active);
      b.setAttribute("aria-selected", String(active));
    });
    document.getElementById("tabLeads").hidden = tab !== "leads";
    document.getElementById("tabRenewals").hidden = tab !== "renewals";
    document.getElementById("tabReferrals").hidden = tab !== "referrals";
  });
});

document.getElementById("leadSearchInput")?.addEventListener("input", renderLeads);
document.getElementById("leadStatusFilter")?.addEventListener("change", renderLeads);
document.getElementById("toggleAddLeadBtn")?.addEventListener("click", () => {
  const f = document.getElementById("addLeadForm");
  if (f) f.hidden = !f.hidden;
});

document.getElementById("addLeadForm")?.addEventListener("submit", async event => {
  event.preventDefault();
  try {
    await addDoc(collection(db, "leads"), {
      name: document.getElementById("newLeadName").value.trim().slice(0, 80),
      phone: document.getElementById("newLeadPhone").value.trim().slice(0, 20),
      enquiryType: document.getElementById("newLeadType").value,
      city: document.getElementById("newLeadCity").value.trim().slice(0, 60),
      message: document.getElementById("newLeadMsg").value.trim().slice(0, 500),
      source: "manual_admin",
      status: "New",
      adminNotes: "",
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
    event.target.reset();
    event.target.hidden = true;
    await loadAllData();
    showToast("Lead saved");
  } catch (err) {
    showToast("Could not save lead");
    handleFirestoreError(err, OperationType.CREATE, "leads");
  }
});

document.getElementById("addRenewalForm")?.addEventListener("submit", async event => {
  event.preventDefault();
  if (!currentUser) return;
  try {
    await addDoc(collection(db, "renewals"), {
      customerName: document.getElementById("renName").value.trim().slice(0, 80),
      phone: document.getElementById("renPhone").value.trim().slice(0, 20),
      vehicleLabel: document.getElementById("renVehicle").value.trim().slice(0, 80),
      regNumber: document.getElementById("renReg").value.trim().slice(0, 24),
      policyType: document.getElementById("renPolicyType").value,
      insurer: document.getElementById("renInsurer").value.trim().slice(0, 60),
      expiryDate: document.getElementById("renExpiry").value,
      status: "Upcoming",
      notes: "",
      createdBy: currentUser.uid,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
    event.target.reset();
    await loadAllData();
    showToast("Renewal reminder saved");
  } catch (err) {
    showToast("Could not save renewal");
    handleFirestoreError(err, OperationType.CREATE, "renewals");
  }
});

document.getElementById("exportLeadsCsvBtn")?.addEventListener("click", () => {
  const esc = v => '"' + String(v ?? "").replace(/"/g, '""') + '"';
  const rows = [
    ["Name", "Phone", "City", "Enquiry Type", "Source", "Status", "Message", "Admin Notes"].map(esc).join(","),
    ...leadsCache.map(l => [l.name, l.phone, l.city, l.enquiryType, l.source, l.status, l.message, l.adminNotes].map(esc).join(","))
  ];
  const blob = new Blob([rows.join("\n")], { type: "text/csv;charset=utf-8;" });
  const a = document.createElement("a");
  a.href = URL.createObjectURL(blob);
  a.download = "heritage-leads.csv";
  a.click();
  URL.revokeObjectURL(a.href);
});

onAuthStateChanged(auth, async user => {
  if (!user) {
    currentUser = null;
    authView.hidden = false;
    appView.hidden = true;
    signOutBtn.hidden = true;
    refreshBtn.hidden = true;
    userEmailEl.hidden = true;
    return;
  }
  const allowed = await verifyAdminAccess(user);
  if (!allowed) {
    currentUser = null;
    authView.hidden = false;
    appView.hidden = true;
    signOutBtn.hidden = false;
    refreshBtn.hidden = true;
    userEmailEl.hidden = false;
    userEmailEl.textContent = user.email || "Signed in";
    showAuthError("Access denied: this Google account is not authorized as an administrator.");
    return;
  }
  currentUser = user;
  if (authError) authError.hidden = true;
  authView.hidden = true;
  appView.hidden = false;
  signOutBtn.hidden = false;
  refreshBtn.hidden = false;
  userEmailEl.hidden = false;
  userEmailEl.textContent = user.email || "Admin";
  await loadAllData();
});
