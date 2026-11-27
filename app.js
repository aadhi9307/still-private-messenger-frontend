const $ = (id) => document.getElementById(id);
const modal = $("settingsModal");
const urlInput = $("backendUrl");
const keyInput = $("apiKey");
const result = $("connectionResult");
const statusText = $("statusText");
const statusDot = $("statusDot");
const presenceDot = $("presenceDot");
const toast = $("toast");
let socket = null;

function showToast(message) {
  toast.textContent = message;
  toast.classList.add("show");
  setTimeout(() => toast.classList.remove("show"), 2600);
}
function openSettings() {
  urlInput.value = localStorage.getItem("still_backend_url") || "";
  keyInput.value = "";
  result.textContent = "Enter your backend URL and personal access key.";
  result.className = "connection-result";
  modal.hidden = false;
}
function setStatus(connected, label) {
  statusText.textContent = label;
  statusDot.classList.toggle("online", connected);
  presenceDot.style.background = connected ? "#8db99b" : "#69777a";
}
$("settingsOpen").addEventListener("click", openSettings);
$("settingsTop").addEventListener("click", openSettings);
$("settingsClose").addEventListener("click", () => modal.hidden = true);
modal.addEventListener("click", e => { if (e.target === modal) modal.hidden = true; });

function normalizeBase(raw) {
  const parsed = new URL(raw);
  if (parsed.protocol !== "https:" && parsed.hostname !== "localhost" && parsed.hostname !== "127.0.0.1") {
    throw new Error("Use an HTTPS backend URL. Plain HTTP is not safe for remote access.");
  }
  return parsed.origin;
}
async function connectBackend(base, token) {
  const response = await fetch(`${base}/api/health`, {
    method: "GET",
    headers: { "Authorization": `Bearer ${token}`, "Accept": "application/json" },
    cache: "no-store"
  });
  if (!response.ok) throw new Error(`Backend returned HTTP ${response.status}. Check URL and access key.`);
  const data = await response.json();
  if (data.ok !== true && data.status !== "ok" && data.success !== true) {
    throw new Error("Health endpoint responded, but did not return an accepted healthy status.");
  }
  return data;
}
$("connectionForm").addEventListener("submit", async (e) => {
  e.preventDefault();
  let base, token = keyInput.value.trim();
  try {
    base = normalizeBase(urlInput.value.trim());
    if (!token) throw new Error("Enter your personal access key.");
  } catch (err) {
    result.textContent = err.message; result.className = "connection-result bad"; return;
  }
  const button = $("connectButton");
  button.disabled = true; button.textContent = "Checking connection…";
  result.textContent = "Contacting your server securely…"; result.className = "connection-result";
  try {
    await connectBackend(base, token);
    localStorage.setItem("still_backend_url", base);
    // Keep credentials in session memory only; do not persist them in localStorage.
    sessionStorage.setItem("still_access_token", token);
    result.textContent = "Connected. Backend health check passed.";
    result.className = "connection-result good";
    setStatus(true, "Server connected");
    $("systemMessage").innerHTML = '<span class="system-lock">⌑</span><span>Backend connected. End-to-end encryption is not yet configured.</span>';
    showToast("Backend connection verified");
    setTimeout(() => modal.hidden = true, 1100);
  } catch (err) {
    result.textContent = err.message;
    result.className = "connection-result bad";
    setStatus(false, "Connection failed");
  } finally {
    button.disabled = false; button.innerHTML = 'Connect securely <span>→</span>';
  }
});

// Deliberately no plaintext message send or storage. The cryptographic client
// must produce an authenticated ciphertext envelope before this is enabled.
$("composer").addEventListener("submit", (e) => {
  e.preventDefault();
  showToast("Messaging will be enabled after E2EE integration.");
});

if ("serviceWorker" in navigator) {
  window.addEventListener("load", () => navigator.serviceWorker.register("./sw.js").catch(() => {}));
}
if (!sessionStorage.getItem("still_access_token")) setStatus(false, "Not connected");
