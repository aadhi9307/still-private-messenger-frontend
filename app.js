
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
let reconnectTimer = null;
let activeBase = null;
let activeToken = null;
let manuallyDisconnected = false;

function showToast(message) {
  toast.textContent = message;
  toast.classList.add("show");
  setTimeout(() => toast.classList.remove("show"), 2600);
}

function openSettings() {
  urlInput.value = localStorage.getItem("still_backend_url") || "";
  keyInput.value = "";
  result.textContent = "Enter your backend URL and device access token.";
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

modal.addEventListener("click", e => {
  if (e.target === modal) modal.hidden = true;
});

function normalizeBase(raw) {
  const parsed = new URL(raw);

  if (
    parsed.protocol !== "https:" &&
    parsed.hostname !== "localhost" &&
    parsed.hostname !== "127.0.0.1"
  ) {
    throw new Error("Use an HTTPS backend URL for remote access.");
  }

  return parsed.origin;
}

async function connectBackend(base, token) {
  const response = await fetch(`${base}/health`, {
    method: "GET",
    headers: { "Accept": "application/json" },
    cache: "no-store"
  });

  if (!response.ok) {
    throw new Error(`Backend returned HTTP ${response.status}.`);
  }

  const data = await response.json();

  if (data.success !== true || data.status !== "online") {
    throw new Error("Backend health check failed.");
  }

  return data;
}

async function requestWebSocketTicket(base, token) {
  const response = await fetch(`${base}/v1/ws-ticket`, {
    method: "POST",
    headers: {
      "Authorization": `Bearer ${token}`,
      "Accept": "application/json"
    },
    cache: "no-store"
  });

  if (!response.ok) {
    throw new Error(`WebSocket ticket request failed: HTTP ${response.status}`);
  }

  const data = await response.json();

  if (!data.success || !data.ticket) {
    throw new Error("Invalid WebSocket ticket response.");
  }

  return data.ticket;
}

async function connectRealtime(base, token) {
  if (manuallyDisconnected) return;

  try {
    const ticket = await requestWebSocketTicket(base, token);

    if (manuallyDisconnected) return;

    const protocol = base.startsWith("https:") ? "wss:" : "ws:";
    const wsUrl = new URL("/ws", base);
    wsUrl.protocol = protocol;
    wsUrl.searchParams.set("ticket", ticket);

    socket = new WebSocket(wsUrl.toString());

    socket.addEventListener("open", () => {
      setStatus(true, "Realtime connected");
      showToast("Secure server connection established");
    });

    socket.addEventListener("message", event => {
      try {
        const data = JSON.parse(event.data);

        if (data.type === "connected") {
          console.log("Still WebSocket connected");
        }

        if (data.type === "message:new") {
          showToast("New encrypted message available");
          console.log("New message ID:", data.messageId);
        }
      } catch {
        console.warn("Invalid WebSocket event received.");
      }
    });

    socket.addEventListener("close", () => {
      if (!manuallyDisconnected) {
        setStatus(false, "Reconnecting...");
        scheduleReconnect();
      }
    });

    socket.addEventListener("error", () => {
      setStatus(false, "Realtime connection error");
    });

  } catch (error) {
    console.error("WebSocket connection:", error.message);
    setStatus(false, "Realtime unavailable");
    scheduleReconnect();
  }
}

function scheduleReconnect() {
  if (manuallyDisconnected || reconnectTimer) return;

  reconnectTimer = setTimeout(() => {
    reconnectTimer = null;

    if (activeBase && activeToken && !manuallyDisconnected) {
      connectRealtime(activeBase, activeToken);
    }
  }, 5000);
}

function disconnectRealtime() {
  manuallyDisconnected = true;

  if (reconnectTimer) {
    clearTimeout(reconnectTimer);
    reconnectTimer = null;
  }

  if (socket) {
    socket.close();
    socket = null;
  }
}

$("connectionForm").addEventListener("submit", async e => {
  e.preventDefault();

  let base;
  const token = keyInput.value.trim();

  try {
    base = normalizeBase(urlInput.value.trim());

    if (!token) {
      throw new Error("Enter your device access token.");
    }
  } catch (error) {
    result.textContent = error.message;
    result.className = "connection-result bad";
    return;
  }

  const button = $("connectButton");
  button.disabled = true;
  button.textContent = "Checking connection…";

  result.textContent = "Contacting your server securely…";
  result.className = "connection-result";

  try {
    await connectBackend(base, token);

    disconnectRealtime();
    manuallyDisconnected = false;

    activeBase = base;
    activeToken = token;

    localStorage.setItem("still_backend_url", base);
    sessionStorage.setItem("still_access_token", token);

    result.textContent = "Backend connected. Establishing realtime connection…";
    result.className = "connection-result good";

    setStatus(true, "Server connected");

    $("systemMessage").innerHTML =
      '<span class="system-lock">⌑</span><span>Backend connected. End-to-end encryption is not yet configured.</span>';

    connectRealtime(base, token);

    showToast("Backend connection verified");

    setTimeout(() => modal.hidden = true, 1100);

  } catch (error) {
    result.textContent = error.message;
    result.className = "connection-result bad";
    setStatus(false, "Connection failed");
  } finally {
    button.disabled = false;
    button.innerHTML = 'Connect securely <span>→</span>';
  }
});

// Plaintext messaging remains disabled until Signal Protocol E2EE
// is implemented and verified on the client.
$("composer").addEventListener("submit", e => {
  e.preventDefault();
  showToast("Messaging will be enabled after E2EE integration.");
});

if ("serviceWorker" in navigator) {
  window.addEventListener("load", () => {
    navigator.serviceWorker.register("./sw.js").catch(() => {});
  });
}

if (!sessionStorage.getItem("still_access_token")) {
  setStatus(false, "Not connected");
}
