const $ = (id) => document.getElementById(id);
const modal = $("settingsModal");
const urlInput = $("backendUrl");
const keyInput = $("apiKey");
const recipientInput = $("recipientUsername");
const result = $("connectionResult");
const statusText = $("statusText");
const statusDot = $("statusDot");
const presenceDot = $("presenceDot");
const toast = $("toast");
const messagesEl = $("messages");
const messageInput = $("messageInput");
const sendButton = $("composer").querySelector('button[type="submit"]');

let socket = null;
let reconnectTimer = null;
let inboxTimer = null;
let activeBase = null;
let activeToken = null;
let currentUser = null;
let manuallyDisconnected = false;
let knownMessageIds = new Set();
let fetchingInbox = false;
const PLAINTEXT_MARKER = "plaintext-v1";
const DISPLAY_NAMES = { aadhi: "Aadhi", sneha: "Sneha" };
const displayName = username => DISPLAY_NAMES[String(username || "").toLowerCase()] || String(username || "User");
const otherUsername = username => username === "aadhi" ? "sneha" : username === "sneha" ? "aadhi" : "";

function showToast(message) {
  toast.textContent = message;
  toast.classList.add("show");
  setTimeout(() => toast.classList.remove("show"), 2600);
}

function openSettings() {
  urlInput.value = localStorage.getItem("still_backend_url") || "";
  keyInput.value = "";
  recipientInput.value = localStorage.getItem("still_recipient") || "";
  result.textContent = "Enter your backend URL and device access token.";
  result.className = "connection-result";
  modal.hidden = false;
}

function updateIdentity(username, recipient) {
  const ownName = displayName(username), recipientName = displayName(recipient);
  if ($("ownAvatar")) $("ownAvatar").textContent = ownName[0].toUpperCase();
  if ($("ownDeviceLabel")) $("ownDeviceLabel").textContent = ownName + " · Your device";
  if ($("ownUsernameLabel")) $("ownUsernameLabel").textContent = "@" + username + " · Connection & settings";
  if ($("conversationAvatar")) $("conversationAvatar").textContent = recipientName[0].toUpperCase();
  if ($("sidebarRecipientAvatar")) $("sidebarRecipientAvatar").textContent = recipientName[0].toUpperCase();
  if ($("conversationTitle")) $("conversationTitle").textContent = recipientName;
  if ($("conversationHeading")) $("conversationHeading").textContent = "Conversation with " + recipientName;
  if ($("identitySummary")) $("identitySummary").textContent = "Signed in as " + ownName + " (@" + username + "). Recipient: " + recipientName + " (@" + recipient + ").";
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
  if (parsed.protocol !== "https:" && parsed.hostname !== "localhost" && parsed.hostname !== "127.0.0.1") {
    throw new Error("Use an HTTPS backend URL for remote access.");
  }
  return parsed.origin;
}

async function api(path, options = {}) {
  if (!activeBase || !activeToken) throw new Error("Connect to your server first.");
  const headers = {
    "Authorization": `Bearer ${activeToken}`,
    "Accept": "application/json",
    ...(options.body ? { "Content-Type": "application/json" } : {}),
    ...(options.headers || {})
  };
  const response = await fetch(`${activeBase}${path}`, {
    ...options,
    headers,
    cache: "no-store"
  });
  const data = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(data.error || `Request failed: HTTP ${response.status}`);
  return data;
}

async function connectBackend(base, token) {
  const healthResponse = await fetch(`${base}/health`, { cache: "no-store" });
  if (!healthResponse.ok) throw new Error(`Backend returned HTTP ${healthResponse.status}.`);
  const health = await healthResponse.json();
  if (health.success !== true || health.status !== "online") throw new Error("Backend health check failed.");

  const meResponse = await fetch(`${base}/v1/auth/me`, {
    headers: { Authorization: `Bearer ${token}`, Accept: "application/json" },
    cache: "no-store"
  });
  const me = await meResponse.json().catch(() => ({}));
  if (!meResponse.ok) throw new Error(me.error || `Device authentication failed: HTTP ${meResponse.status}`);
  return me.user;
}

async function requestWebSocketTicket() {
  const data = await api("/v1/ws-ticket", { method: "POST" });
  if (!data.success || !data.ticket) throw new Error("Invalid WebSocket ticket response.");
  return data.ticket;
}

async function connectRealtime() {
  if (manuallyDisconnected || !activeBase || !activeToken) return;
  try {
    const ticket = await requestWebSocketTicket();
    if (manuallyDisconnected) return;
    const wsUrl = new URL("/ws", activeBase);
    wsUrl.protocol = activeBase.startsWith("https:") ? "wss:" : "ws:";
    wsUrl.searchParams.set("ticket", ticket);
    socket = new WebSocket(wsUrl.toString());

    socket.addEventListener("open", () => {
      setStatus(true, "Realtime connected");
    });
    socket.addEventListener("message", event => {
      try {
        const data = JSON.parse(event.data);
        if (data.type === "message:new") fetchInbox();
      } catch {
        console.warn("Invalid WebSocket event received.");
      }
    });
    socket.addEventListener("close", () => {
      if (!manuallyDisconnected) {
        setStatus(false, "Reconnecting…");
        scheduleReconnect();
      }
    });
    socket.addEventListener("error", () => setStatus(false, "Realtime connection error"));
  } catch (error) {
    console.warn("Realtime connection:", error.message);
    setStatus(false, "Realtime unavailable; checking messages periodically");
    scheduleReconnect();
  }
}

function scheduleReconnect() {
  if (manuallyDisconnected || reconnectTimer) return;
  reconnectTimer = setTimeout(() => {
    reconnectTimer = null;
    if (activeBase && activeToken && !manuallyDisconnected) connectRealtime();
  }, 5000);
}

function disconnectRealtime() {
  manuallyDisconnected = true;
  if (reconnectTimer) clearTimeout(reconnectTimer);
  reconnectTimer = null;
  if (socket) {
    socket.close();
    socket = null;
  }
}

function encodePlaintext(text) {
  const bytes = new TextEncoder().encode(text);
  let binary = "";
  bytes.forEach(byte => binary += String.fromCharCode(byte));
  return btoa(binary);
}

function decodePlaintext(value) {
  const binary = atob(value);
  const bytes = Uint8Array.from(binary, char => char.charCodeAt(0));
  return new TextDecoder().decode(bytes);
}

function addMessage(message) {
  if (knownMessageIds.has(message.id)) return;
  knownMessageIds.add(message.id);

  const mine = message.sender_user_id === currentUser?.id;
  const bubble = document.createElement("div");
  bubble.className = mine ? "message mine" : "message";

  const body = document.createElement("div");
  try {
    body.textContent = message.nonce === PLAINTEXT_MARKER
      ? decodePlaintext(message.ciphertext)
      : "[Unsupported message format]";
  } catch {
    body.textContent = "[Message could not be decoded]";
  }

  const meta = document.createElement("small");
  const date = new Date(message.created_at);
  meta.textContent = `${mine ? "You · " + displayName(currentUser?.username) : "Message"} · ${Number.isNaN(date.getTime()) ? "" : date.toLocaleString()}`;
  bubble.append(body, meta);
  messagesEl.appendChild(bubble);
  $("chatContent").scrollTop = $("chatContent").scrollHeight;
}

async function fetchInbox() {
  if (!activeBase || !activeToken || fetchingInbox) return;
  fetchingInbox = true;
  try {
    const data = await api("/v1/messages/inbox");
    if (!Array.isArray(data.messages)) return;
    const ordered = [...data.messages].reverse();
    for (const message of ordered) {
      addMessage(message);
      if (message.sender_user_id !== currentUser?.id && !message.read_at) {
        api(`/v1/messages/${encodeURIComponent(message.id)}/receipt`, {
          method: "POST",
          body: JSON.stringify({ status: "read" })
        }).catch(error => console.warn("Receipt failed:", error.message));
      }
    }
    $("conversationPreview").textContent = data.messages.length
      ? "Messages synced"
      : "Connected · no messages yet";
  } catch (error) {
    if (error.message.includes("401")) {
      setStatus(false, "Access key rejected");
    }
    console.warn("Inbox sync:", error.message);
  } finally {
    fetchingInbox = false;
  }
}

function startInboxSync() {
  if (inboxTimer) clearInterval(inboxTimer);
  fetchInbox();
  inboxTimer = setInterval(fetchInbox, 4000);
}

$("connectionForm").addEventListener("submit", async e => {
  e.preventDefault();

  let base;
  const token = keyInput.value.trim();
  const recipient = recipientInput.value.trim();

  try {
    base = normalizeBase(urlInput.value.trim());
    if (!token) throw new Error("Enter your device access token.");
    if (recipient && !/^[a-zA-Z0-9_]{3,30}$/.test(recipient)) {
      throw new Error("Recipient username must be 3–30 letters, numbers or underscores.");
    }
  } catch (error) {
    result.textContent = error.message;
    result.className = "connection-result bad";
    return;
  }

  const button = $("connectButton");
  button.disabled = true;
  button.textContent = "Checking connection…";
  result.textContent = "Contacting your server…";
  result.className = "connection-result";

  try {
    const user = await connectBackend(base, token);
    const resolvedRecipient = recipient || otherUsername(user.username);
    if (!resolvedRecipient) throw new Error('Enter the recipient username in settings.');
    recipientInput.value = resolvedRecipient;
    disconnectRealtime();
    manuallyDisconnected = false;
    activeBase = base;
    activeToken = token;
    currentUser = user;

    localStorage.setItem("still_backend_url", base);
    localStorage.setItem("still_recipient", resolvedRecipient);
    sessionStorage.setItem("still_access_token", token);

    if (inboxTimer) clearInterval(inboxTimer);
    inboxTimer = null;
    knownMessageIds.clear();
    messagesEl.replaceChildren();

    $("systemMessage").textContent = "Connected as " + displayName(user.username) + ". Your conversation with " + displayName(resolvedRecipient) + " is ready.";
    $("composerNoticeText").textContent = "You are chatting with " + displayName(resolvedRecipient) + " (@" + resolvedRecipient + ").";
    updateIdentity(user.username, resolvedRecipient);
    messageInput.disabled = false;
    sendButton.disabled = false;
    messageInput.placeholder = "Message " + displayName(resolvedRecipient) + "…";

    setStatus(true, "Server connected");
    connectRealtime();
    startInboxSync();

    result.textContent = "Signed in as " + displayName(user.username) + " (@" + user.username + "). Recipient: " + displayName(resolvedRecipient) + " (@" + resolvedRecipient + ").";
    result.className = "connection-result good";
    showToast("Server connected");
    setTimeout(() => modal.hidden = true, 900);
  } catch (error) {
    result.textContent = error.message;
    result.className = "connection-result bad";
    setStatus(false, "Connection failed");
  } finally {
    button.disabled = false;
    button.innerHTML = 'Connect securely <span>→</span>';
  }
});

$("composer").addEventListener("submit", async e => {
  e.preventDefault();
  const text = messageInput.value.trim();
  const recipient = localStorage.getItem("still_recipient") || "";
  if (!text || !recipient || !activeBase || !activeToken) return;
  if (text.length > 4000) {
    showToast("Messages are limited to 4,000 characters.");
    return;
  }

  sendButton.disabled = true;
  try {
    // Plaintext mode is intentionally explicit. Base64 is transport encoding,
    // not encryption. The server can decode and read this content.
    const lookup = await api(`/v1/users/${encodeURIComponent(recipient)}/devices`);
    if (!lookup.devices?.length) throw new Error("Recipient has no registered device.");
    await api("/v1/messages", {
      method: "POST",
      body: JSON.stringify({
        recipient,
        ciphertext: encodePlaintext(text),
        nonce: PLAINTEXT_MARKER
      })
    });
    messageInput.value = "";
    await fetchInbox();
  } catch (error) {
    showToast(error.message || "Message could not be sent.");
  } finally {
    sendButton.disabled = false;
    messageInput.focus();
  }
});

async function restoreSession() {
  const base = localStorage.getItem("still_backend_url");
  const token = sessionStorage.getItem("still_access_token");
  if (!base || !token) {
    setStatus(false, "Not connected");
    return;
  }
  try {
    currentUser = await connectBackend(base, token);
    activeBase = base;
    activeToken = token;
    const recipient = localStorage.getItem("still_recipient") || otherUsername(currentUser.username);
    if (recipient) localStorage.setItem("still_recipient", recipient);
    messageInput.disabled = !recipient;
    sendButton.disabled = !recipient;
    messageInput.placeholder = recipient ? "Message " + displayName(recipient) + "…" : "Set recipient username in settings first…";
    updateIdentity(currentUser.username, recipient);
    $("systemMessage").textContent = "Connected as " + displayName(currentUser.username) + ". Your conversation with " + displayName(recipient) + " is ready.";
    $("composerNoticeText").textContent = "You are chatting with " + displayName(recipient) + " (@" + recipient + ").";
    setStatus(true, "Server connected");
    connectRealtime();
    startInboxSync();
  } catch {
    setStatus(false, "Reconnect in settings");
  }
}

if ("serviceWorker" in navigator) {
  window.addEventListener("load", () => navigator.serviceWorker.register("./sw.js").catch(() => {}));
}

restoreSession();
