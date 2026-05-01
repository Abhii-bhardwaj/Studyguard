// ============================================================
// background.js — Service Worker v2
// Changes from v1:
//   - icon click opens sidePanel (not a dashboard tab)
//   - ALL scoring gated behind trackingEnabled flag
//   - New signals: tabSwitchSpeed, notifOpenSpeed, mouseVelocity, scrollJerk, burstSwitchCount
//   - notification click time tracking
//   - SESSION_START / SESSION_END messages from side panel
// Changes Phase B:
//   - App-switch detection via chrome.windows.onFocusChanged
//   - New signals: appSwitchFreq, appSwitchDuration
//   - ONNX model now uses 13 features [1, 13]
// ============================================================

const WINDOW_SIZE_MS = 30000; // 30s — matches scoring tick frequency, prevents signal dilution

// BACKEND_URL — change this if you deploy to Render or another host.
// Do NOT write process.env.X here — this is a browser extension service
// worker, not Node.js. Environment variables don't exist in this context.
// Phase 2: switched from Node.js (port 3001) to PHP/XAMPP backend.
// All fetch() calls below use this constant, so everything switches at once.
// Old value: "http://localhost:3001"
const BACKEND_URL = "https://studyguard-backend-php.onrender.com/";

// ── ONNX RUNTIME ─────────────────────────────────────────────
// importScripts MUST be at the top level of the service worker.
// Chrome MV3 blocks it inside async functions or event callbacks.
// This line runs once during the initial synchronous parse — ort
// is then available as a global for the lifetime of the worker.
try {
  importScripts("models/ort.min.js");
} catch (e) {
  console.warn("[ONNX] importScripts failed — ort.min.js not found:", e);
}

let ortSession = null;

async function loadONNXModel() {
  if (typeof ort === "undefined") {
    console.warn(
      "[ONNX] ort global not available — weighted sum fallback will be used",
    );
    return;
  }
  try {
    // ── MV3 SERVICE WORKER COMPAT ───────────────────────────────
    // 1. numThreads = 1 — disables threaded backend (needs SharedArrayBuffer,
    //    not available in service workers without COOP/COEP headers)
    //
    // 2. simd = false — disables SIMD backend. SIMD requires
    //    ort-wasm-simd.wasm which must be fetched separately.
    //    Keeping it false means ORT only needs ort-wasm.wasm — simpler,
    //    no extra file, and fast enough for a 13-feature model.
    //
    // 3. wasmPaths as an OBJECT with explicit per-file URLs — ORT
    //    constructs the fetch URL by concatenating wasmPaths + filename.
    //    Passing a directory string works in browsers but fails silently
    //    in service workers for SIMD/threaded variants. Explicit URLs
    //    guarantee ORT fetches exactly the file we have.
    // ────────────────────────────────────────────────────────────
    ort.env.wasm.numThreads = 1;
    ort.env.wasm.simd = false;
    ort.env.wasm.wasmPaths = {
      "ort-wasm.wasm": chrome.runtime.getURL("models/ort-wasm.wasm"),
    };

    const modelUrl = chrome.runtime.getURL("models/dls_model.onnx");
    const response = await fetch(modelUrl);
    const modelArrayBuffer = await response.arrayBuffer();
    const modelData = new Uint8Array(modelArrayBuffer);

    ortSession = await ort.InferenceSession.create(modelData, {
      executionProviders: ["wasm"],
    });
    console.log("[ONNX] Model loaded successfully (13 features)");
  } catch (e) {
    console.warn(
      "[ONNX] Session creation failed, falling back to weighted sum:",
      e,
    );
    ortSession = null;
  }
}

const DISTRACTING_DOMAINS = [
  "youtube.com",
  "instagram.com",
  "facebook.com",
  "twitter.com",
  "x.com",
  "tiktok.com",
  "reddit.com",
  "netflix.com",
  "twitch.tv",
  "9gag.com",
  "snapchat.com",
  "discord.com",
];

// Tier thresholds — calibrated for weighted-sum fallback (0–1 range).
// Previously 0.5/0.65/0.78 which was unreachable with realistic signal levels.
// New values give meaningful feedback after just 2-3 tab switches.
const TIER1 = 0.3,
  TIER2 = 0.5,
  TIER3 = 0.68;

// ── SCORING SPEED CONTROLS ────────────────────────────────────
// To make DLS change FASTER:  lower WINDOW_SIZE_MS, lower tier thresholds,
//                              lower normalization denominators in extractFeatures,
//                              raise signal weights below, increase exponent in computeDLS.
// To make DLS change SLOWER:  do the opposite of all the above.
// Alarm frequency (10s tick) is set in setupAlarms() — periodInMinutes: 1/6.
// ─────────────────────────────────────────────────────────────
// ── WEIGHT CONFIG — single source of truth ───────────────────
// Tab/burst/speed are dominant. Mouse/keystroke are pure noise — kept near 0.
const DEFAULT_WEIGHTS = {
  tabSwitchFreq:      0.35, // primary — fast tab-hopping
  burstSwitchCount:   0.20, // rapid-fire burst switching
  tabSwitchSpeed:     0.10, // consecutive switch velocity
  appSwitchFreq:      0.10, // alt-tab to other OS apps
  domainRevisitFreq:  0.09, // returning to distracting sites
  idleDuration:       0.08, // zoning out / away time
  appSwitchDuration:  0.04, // fraction of window spent outside Chrome
  scrollIrregularity: 0.02, // scroll erraticism
  timeOfDayWeight:    0.01, // time-of-day soft prior
  keystrokeVariance:  0.01, // ↓ noise-reduced
  mouseVelocity:      0.00, // ↓ noise-reduced
  notifOpenSpeed:     0.00, // disabled — insufficient signal
  scrollJerk:         0.00, // disabled — noise
  // Total = 1.00
};

// ── OPEN SIDE PANEL ON ICON CLICK ────────────────────────────
chrome.action.onClicked.addListener((tab) => {
  chrome.sidePanel.open({ windowId: tab.windowId });
});

// ── HELPERS ──────────────────────────────────────────────────
function extractDomain(url) {
  try {
    return new URL(url).hostname.replace("www.", "");
  } catch {
    return null;
  }
}
function isDistracting(domain) {
  return domain && DISTRACTING_DOMAINS.some((d) => domain.includes(d));
}
function stdDev(arr) {
  if (!arr || arr.length < 2) return 0;
  const avg = arr.reduce((a, b) => a + b, 0) / arr.length;
  return Math.sqrt(arr.reduce((a, b) => a + (b - avg) ** 2, 0) / arr.length);
}
function average(arr) {
  if (!arr || arr.length === 0) return 0;
  return arr.reduce((a, b) => a + b, 0) / arr.length;
}

// ── STATE ─────────────────────────────────────────────────────
let inMemoryState = null;
let lastDiskSave = 0;

async function getState() {
  if (inMemoryState) return inMemoryState;
  const { swState } = await chrome.storage.local.get("swState");
  if (swState) {
    inMemoryState = swState;
    return inMemoryState;
  }
  inMemoryState = buildFreshState();
  return inMemoryState;
}

function buildFreshState() {
  return {
    startTime: Date.now(),
    tabSwitches: [],
    idleEvents: [],
    domainVisits: {},
    keystrokeTimings: [],
    scrollEvents: [],
    mouseEvents: [],
    currentDLS: 0,
    currentTier: 0,
    interventionCount: 0,
    focusWindowsTotal: 0,
    focusWindowsDistracted: 0,
    focusStreakStart: Date.now(),
    longestStreak: 0,
    activeTimeMs: 0,
    lastActiveTimestamp: Date.now(),
    isCurrentlyIdle: false,
    notifications: [],
    prevDLS: 0,
    overrideCount: 0,
    // new v2 signals
    tabSwitchTimestamps: [], // raw timestamps for speed calc
    notifCreateTimes: {}, // notifId -> createTime
    notifOpenSpeeds: [], // ms to click each notification
    // Phase B — app-switch signals
    appSwitchEvents: [], // [{lostAt, regainedAt, duration}] — Chrome focus lost events
    chromeHasFocus: true, // current Chrome window focus state
    chromeFocusLostAt: null, // timestamp when Chrome last lost focus
    // v4 — rolling DLS history for distraction_momentum derived feature
    dlsHistory: [], // last N raw DLS values (capped at 5)
  };
}

async function saveState(state, force = false) {
  inMemoryState = state;
  const now = Date.now();
  // Throttle disk writes to once every 10 seconds to prevent storage quota thrashing
  if (force || now - lastDiskSave > 10000) {
    await chrome.storage.local.set({ swState: state });
    lastDiskSave = now;
  }
}

function getActiveMinutes(state) {
  let total = state.activeTimeMs || 0;
  if (!state.isCurrentlyIdle && state.lastActiveTimestamp) {
    total += Date.now() - state.lastActiveTimestamp;
  }
  return Math.round(total / 60000);
}

async function executeAutoLogin() {
  try {
    const userInfo = await new Promise((resolve) => {
      if (chrome.identity && chrome.identity.getProfileUserInfo) {
        chrome.identity.getProfileUserInfo({ accountStatus: "ANY" }, resolve);
      } else {
        // Fallback for environments without identity permission enabled yet
        resolve({ email: "", id: "" });
      }
    });

    console.log("[Auth] Auto-fetching profile info...", userInfo);

    // Always attempt auto-login since backend handles missing info gracefully
    const res = await fetch(`${BACKEND_URL}/api/auth/auto_login.php`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        email: userInfo.email || "",
        google_id: userInfo.id || "",
      }),
    });

    if (res.ok) {
      const data = await res.json();
      await chrome.storage.local.set({
        authToken: data.access_token,
        refreshToken: data.refresh_token,
        authUser: data.user,
      });
      console.log(
        "[Auth] Zero-click login successful for user:",
        data.user.username,
      );
    } else {
      console.warn(
        "[Auth] Zero-click backend login failed. Status:",
        res.status,
      );
    }
  } catch (e) {
    console.log("[Auth] Zero-click login skipped/failed: " + e.message);
  }
}

// ── INIT ─────────────────────────────────────────────────────
chrome.runtime.onInstalled.addListener(async () => {
  await chrome.storage.local.remove(["swState", "liveData"]);
  await chrome.storage.local.set({ trackingEnabled: false });
  await loadONNXModel();
  setupAlarms();
  executeAutoLogin();
  flushOfflineQueue().catch(() => {}); // replay any items queued before install
});

chrome.runtime.onStartup.addListener(async () => {
  await loadONNXModel();
  setupAlarms();
  executeAutoLogin();
  flushOfflineQueue().catch(() => {}); // auto-flush on browser restart
});

function setupAlarms() {
  // MV3 alarms must be >= 1 minute. We use these as failsafes.
  chrome.alarms.create("scoringTickFallback", { periodInMinutes: 1 });
  chrome.alarms.create("syncBackend", { periodInMinutes: 1 });
  chrome.alarms.create("recalibrate", { periodInMinutes: 60 });
}

chrome.alarms.onAlarm.addListener((alarm) => {
  if (alarm.name === "scoringTickFallback") runScoringCycle();
  if (alarm.name === "syncBackend") syncToBackend();
  if (alarm.name === "recalibrate") runRecalibration();
});

// ── INTERNAL HEARTBEAT TIMER ─────────────────────────────────
// Bypasses the 1-minute alarm limit while the user has active tabs
let internalTimer = null;

function startInternalTick() {
  if (internalTimer) return;
  internalTimer = setInterval(() => {
    runScoringCycle();
  }, 10000); // 10s accurate tick
  runScoringCycle(); // run once immediately
}

function stopInternalTick() {
  if (internalTimer) {
    clearInterval(internalTimer);
    internalTimer = null;
  }
}

// ── AUTH & API WRAPPER ───────────────────────────────────────
let pendingAuthRefresh = null;

async function fetchWithAuth(url, options = {}) {
  const storage = await chrome.storage.local.get(["authToken", "refreshToken"]);
  const { authToken, refreshToken } = storage;

  if (!options.headers) options.headers = {};
  if (authToken) {
    options.headers["Authorization"] = `Bearer ${authToken}`;
  }
  options.headers["Content-Type"] = "application/json";

  let res = await fetch(url, options);

  if (res.status === 401 && refreshToken) {
    console.log("[Auth] Token expired, attempting refresh...");
    if (!pendingAuthRefresh) {
      pendingAuthRefresh = fetch(`${BACKEND_URL}/api/auth/refresh`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ refresh_token: refreshToken }),
      })
        .then(async (refreshRes) => {
          if (!refreshRes.ok) throw new Error("Refresh failed");
          const data = await refreshRes.json();
          await chrome.storage.local.set({
            authToken: data.access_token,
            refreshToken: data.refresh_token,
          });
          return data.access_token;
        })
        .finally(() => {
          pendingAuthRefresh = null;
        });
    }

    try {
      const newToken = await pendingAuthRefresh;
      options.headers["Authorization"] = `Bearer ${newToken}`;
      res = await fetch(url, options);
    } catch (e) {
      console.warn(
        "[Auth] Session expired completely. Force disable tracking.",
      );
      await chrome.storage.local.remove([
        "authToken",
        "refreshToken",
        "authUser",
      ]);
      await chrome.storage.local.set({ trackingEnabled: false });
    }
  }
  return res;
}

// ── BACKEND ──────────────────────────────────────────────────
async function registerWithBackend(sid, isoStartTime) {
  const sidToUse = sid || Date.now();
  const startTime = isoStartTime || new Date().toISOString();

  console.log(`[Register] Registering session ${sidToUse} with PHP backend`);
  try {
    const res = await fetchWithAuth(`${BACKEND_URL}/api/session/register`, {
      method: "POST",
      body: JSON.stringify({ sessionId: sidToUse, startTime }),
    });
    if (res.ok) {
      console.log(`[Register] Session ${sidToUse} registered ✓`);
    } else {
      console.warn(`[Register] Failed:`, res.status, await res.text());
    }
  } catch (e) {
    console.warn("[Register] Backend unreachable:", e.message);
  }
}

// ═══════════════════════════════════════════════════════════════
// RESILIENT API LAYER
// sendSessionData(payload)  →  POST with retry + offline queue
// ═══════════════════════════════════════════════════════════════

const API_CONFIG = {
  maxRetries:       3,
  baseDelayMs:      1000,  // doubles each attempt: 1s → 2s → 4s
  timeoutMs:        12000, // per-attempt fetch timeout
  queueKey:         "apiOfflineQueue",
  maxQueueSize:     50,    // drop oldest if queue overflows
};

// ── Exponential backoff helper ────────────────────────────────
function backoffDelay(attempt) {
  return API_CONFIG.baseDelayMs * Math.pow(2, attempt);
}

// ── Fetch with timeout (AbortController) ─────────────────────
async function fetchWithTimeout(url, options, timeoutMs) {
  const ctrl = new AbortController();
  const tid = setTimeout(() => ctrl.abort(), timeoutMs);
  try {
    return await fetchWithAuth(url, { ...options, signal: ctrl.signal });
  } finally {
    clearTimeout(tid);
  }
}

// ── Offline queue: persist/load via chrome.storage.local ─────
async function loadQueue() {
  const { [API_CONFIG.queueKey]: q } = await chrome.storage.local.get(API_CONFIG.queueKey);
  return Array.isArray(q) ? q : [];
}

async function saveQueue(queue) {
  await chrome.storage.local.set({ [API_CONFIG.queueKey]: queue });
}

async function enqueue(endpoint, payload) {
  const queue = await loadQueue();
  queue.push({ endpoint, payload, queuedAt: Date.now() });
  if (queue.length > API_CONFIG.maxQueueSize) {
    const dropped = queue.splice(0, queue.length - API_CONFIG.maxQueueSize);
    console.warn(`[API] Queue overflow — dropped ${dropped.length} oldest item(s)`);
  }
  await saveQueue(queue);
  console.log(`[API] Queued offline: ${endpoint} (queue depth: ${queue.length})`);
}

// ── Core send with retry ──────────────────────────────────────
async function sendWithRetry(endpoint, payload) {
  const url = `${BACKEND_URL}${endpoint}`;
  let lastErr;

  for (let attempt = 0; attempt < API_CONFIG.maxRetries; attempt++) {
    if (attempt > 0) {
      const delay = backoffDelay(attempt - 1);
      console.log(`[API] Retry ${attempt}/${API_CONFIG.maxRetries - 1} for ${endpoint} — waiting ${delay}ms`);
      await new Promise(r => setTimeout(r, delay));
    }

    try {
      const res = await fetchWithTimeout(
        url,
        { method: "POST", body: JSON.stringify(payload) },
        API_CONFIG.timeoutMs,
      );

      if (res.ok) {
        console.log(`[API] ✓ ${endpoint} — attempt ${attempt + 1}`);
        return { ok: true, status: res.status };
      }

      // 4xx errors are not retryable (bad request / auth already handled by fetchWithAuth)
      if (res.status >= 400 && res.status < 500) {
        const body = await res.text().catch(() => "");
        console.warn(`[API] ✗ ${endpoint} — non-retryable ${res.status}:`, body);
        return { ok: false, status: res.status, fatal: true };
      }

      // 5xx — retryable
      lastErr = new Error(`HTTP ${res.status}`);
      console.warn(`[API] ${endpoint} — server error ${res.status}, will retry`);

    } catch (e) {
      lastErr = e;
      const isAbort   = e.name === "AbortError";
      const isOffline = e.message?.includes("Failed to fetch") ||
                        e.message?.includes("NetworkError") ||
                        e.message?.includes("net::");
      console.warn(`[API] ${endpoint} — attempt ${attempt + 1} failed:`,
        isAbort ? "timeout" : isOffline ? "offline" : e.message);
    }
  }

  console.error(`[API] ✗ ${endpoint} — all ${API_CONFIG.maxRetries} attempts exhausted`);
  return { ok: false, error: lastErr?.message };
}

// ── Public API: sendSessionData ───────────────────────────────
async function sendSessionData(sessionData) {
  const endpoint = "/api/session/snapshot";
  const payload  = { ...sessionData, timestamp: Date.now() };

  const result = await sendWithRetry(endpoint, payload);

  if (!result.ok && !result.fatal) {
    // Network failure → queue for later
    await enqueue(endpoint, payload);
  }

  return result;
}

// ── Queue flush: called on reconnect / alarm ──────────────────
let _flushing = false;

async function flushOfflineQueue() {
  if (_flushing) return;
  _flushing = true;

  try {
    const queue = await loadQueue();
    if (queue.length === 0) return;

    console.log(`[API] Flushing ${queue.length} queued request(s)…`);
    const remaining = [];

    for (const item of queue) {
      const result = await sendWithRetry(item.endpoint, item.payload);
      if (!result.ok && !result.fatal) {
        remaining.push(item); // still failing — keep in queue
      } else {
        const ageS = Math.round((Date.now() - item.queuedAt) / 1000);
        console.log(`[API] Flushed queued item (age ${ageS}s): ${item.endpoint}`);
      }
    }

    await saveQueue(remaining);

    if (remaining.length === 0) {
      console.log("[API] ✓ Offline queue fully flushed");
    } else {
      console.warn(`[API] ${remaining.length} item(s) still pending after flush`);
    }
  } finally {
    _flushing = false;
  }
}

// ── syncToBackend: orchestrates snapshot + weights + flush ────
async function syncToBackend() {
  // Flush any queued offline items first (opportunistic — non-blocking on failure)
  flushOfflineQueue().catch(() => {});

  try {
    const { liveData } = await chrome.storage.local.get(["liveData"]);
    if (!liveData) return;

    const state = await getState();
    const payload = {
      ...liveData,
      sessionId: state.startTime,
      timestamp: Date.now(),
    };

    console.log("[Sync] Sending snapshot:", {
      sessionId: payload.sessionId,
      dls:       payload.currentDLS?.toFixed(3),
      tier:      payload.currentTier,
      features:  payload.features ? Object.keys(payload.features).length : 0,
    });

    await sendSessionData({ ...liveData, sessionId: state.startTime });

    // Fetch updated model weights (non-critical)
    try {
      const res = await fetchWithAuth(`${BACKEND_URL}/api/model/weights`);
      if (res.ok) {
        const { weights } = await res.json();
        if (weights) await chrome.storage.local.set({ modelWeights: weights });
      }
    } catch (wErr) {
      console.warn("[Sync] Weights fetch failed (non-critical):", wErr.message);
    }
  } catch (e) {
    console.warn("[Sync] Cycle error:", e.message);
  }
}

// ── TAB MONITORING ───────────────────────────────────────────
chrome.tabs.onActivated.addListener(async (info) => {
  const state = await getState();
  const now = Date.now();
  const cutoff = now - WINDOW_SIZE_MS; // use same window as scoring cycle

  // Tab switch speed: time since last switch
  state.tabSwitches.push(now);
  state.tabSwitches = state.tabSwitches.filter((t) => t > cutoff);
  state.tabSwitchTimestamps = state.tabSwitchTimestamps || [];
  state.tabSwitchTimestamps.push(now);
  state.tabSwitchTimestamps = state.tabSwitchTimestamps.filter(
    (t) => t > cutoff,
  );

  chrome.tabs.get(info.tabId, async (tab) => {
    if (chrome.runtime.lastError || !tab?.url) return;
    const domain = extractDomain(tab.url);
    if (!domain) return;
    if (!state.domainVisits[domain]) state.domainVisits[domain] = [];
    state.domainVisits[domain].push(now);
    state.domainVisits[domain] = state.domainVisits[domain].filter(
      (t) => t > cutoff,
    );
    await saveState(state);
  });
  await saveState(state);
});

// ── APP-SWITCH DETECTION (Phase B) ───────────────────────────
// chrome.windows.WINDOW_ID_NONE fires when the user alt-tabs away
// from Chrome entirely (switches to another OS application).
// We record the focus-lost timestamp in state, and when Chrome
// regains focus we close the event with a duration.
// Requires: "windows" permission in manifest.json
chrome.windows.onFocusChanged.addListener(async (windowId) => {
  const { trackingEnabled } = await chrome.storage.local.get("trackingEnabled");
  if (!trackingEnabled) return;

  const state = await getState();
  const now = Date.now();
  // Keep completed events for 2× the scoring window so we don't drop
  // events that land just outside the 30s rolling window on a slow tick.
  const cutoff = now - WINDOW_SIZE_MS * 2;

  if (windowId === chrome.windows.WINDOW_ID_NONE) {
    // Chrome lost focus — user switched to another OS application
    state.chromeHasFocus = false;
    state.chromeFocusLostAt = now;
    console.log("[AppSwitch] Chrome lost focus → alt-tabbed away");
  } else {
    // Chrome regained focus — close the current away event
    if (!state.chromeHasFocus && state.chromeFocusLostAt) {
      const duration = now - state.chromeFocusLostAt;
      state.appSwitchEvents = state.appSwitchEvents || [];
      state.appSwitchEvents.push({
        lostAt: state.chromeFocusLostAt,
        regainedAt: now,
        duration,
      });
      state.appSwitchEvents = state.appSwitchEvents.filter(
        (e) => e.lostAt > cutoff,
      );
      console.log(
        `[AppSwitch] Chrome regained focus after ${(duration / 1000).toFixed(1)}s`,
      );
    }
    state.chromeHasFocus = true;
    state.chromeFocusLostAt = null;
  }

  // ── IMMEDIATE SCORE UPDATE ───────────────────────────────────
  // Don't wait for the 10-second alarm — recalculate DLS right now
  // so the floating widget reflects the app-switch instantly.
  await saveState(state);
  runScoringCycle(); // intentionally not awaited — fire-and-forget
});

chrome.notifications.onClicked.addListener(async (notifId) => {
  const state = await getState();
  const createTime = state.notifCreateTimes?.[notifId];
  if (createTime) {
    const openSpeed = Date.now() - createTime;
    state.notifOpenSpeeds = state.notifOpenSpeeds || [];
    state.notifOpenSpeeds.push({ speed: openSpeed, time: Date.now() });
    state.notifOpenSpeeds = state.notifOpenSpeeds.filter(
      (e) => e.time > Date.now() - 30 * 60000,
    );
    delete state.notifCreateTimes[notifId];
  }
  // Mark notification as complied
  if (state.notifications) {
    const notif = state.notifications.find(
      (n) => notifId.includes("tier" + n.tier) && n.complied === null,
    );
    if (notif) {
      notif.complied = true;
      notif.openedAt = Date.now();
    }
  }
  await saveState(state);
});

chrome.notifications.onClosed.addListener(async (notifId, byUser) => {
  const state = await getState();
  if (state.notifCreateTimes?.[notifId]) delete state.notifCreateTimes[notifId];
  await saveState(state);
});

// ── IDLE MONITORING ───────────────────────────────────────────
chrome.idle.setDetectionInterval(30);
chrome.idle.onStateChanged.addListener(async (idleState) => {
  const state = await getState();
  const now = Date.now();
  if (idleState === "active") {
    state.isCurrentlyIdle = false;
    state.lastActiveTimestamp = now;
    const last = state.idleEvents[state.idleEvents.length - 1];
    if (last && !last.end) {
      last.end = now;
      last.duration = last.end - last.start;
    }
    state.idleEvents = state.idleEvents.filter(
      (e) => e.start > now - 5 * 60000,
    );
  } else {
    if (!state.isCurrentlyIdle && state.lastActiveTimestamp) {
      state.activeTimeMs =
        (state.activeTimeMs || 0) + (now - state.lastActiveTimestamp);
    }
    state.isCurrentlyIdle = true;
    state.idleEvents.push({ start: now });
  }
  await saveState(state);
});

// ── MESSAGES ─────────────────────────────────────────────────
// ── STORAGE CHANGE LISTENER (sidepanel writes directly to storage) ──────
chrome.storage.onChanged.addListener((changes, area) => {
  if (area !== "local") return;

  if (changes.trackingEnabled) {
    const enabled = changes.trackingEnabled.newValue;
    if (enabled) {
      // Session started
      (async () => {
        await chrome.storage.local.remove(["swState", "liveData"]);
        const fresh = buildFreshState();
        await saveState(fresh, true);

        // Register this specific ID with the backend
        await registerWithBackend(
          fresh.startTime,
          new Date(fresh.startTime).toISOString(),
        );

        startInternalTick();
        console.log(
          "[StudyGuard] Session started via storage — tracking enabled",
        );

        // ── FIX #1: Inject content script into ALL existing tabs ──────
        // Tabs opened before the session started may not have content.js.
        // Programmatic injection ensures the widget appears everywhere.
        try {
          const tabs = await chrome.tabs.query({});
          for (const tab of tabs) {
            // Skip restricted URLs that block content scripts
            if (!tab.id || !tab.url) continue;
            if (
              tab.url.startsWith("chrome://") ||
              tab.url.startsWith("chrome-extension://") ||
              tab.url.startsWith("edge://") ||
              tab.url.startsWith("about:") ||
              tab.url.startsWith("devtools://")
            )
              continue;
            try {
              await chrome.scripting.executeScript({
                target: { tabId: tab.id },
                files: ["content.js"],
              });
              console.log(`[Widget] Injected content.js into tab ${tab.id}`);
            } catch (tabErr) {
              // Silent fail — tab may be discarded, crashed, or restricted
            }
          }
        } catch (queryErr) {
          console.warn(
            "[Widget] Failed to query tabs for injection:",
            queryErr.message,
          );
        }
      })();
    } else {
      // Session ended — clean up everything
      (async () => {
        stopInternalTick();
        const state = await getState();
        await finalizeSessionToBackend(state);
        // Clean up any blocking rules (deep focus dynamic rule + static rulesets)
        try {
          await chrome.declarativeNetRequest.updateDynamicRules({
            removeRuleIds: [999],
          });
          await chrome.declarativeNetRequest.updateEnabledRulesets({
            disableRulesetIds: ["distraction_rules", "research_mode_rules"],
          });
        } catch (e) {}
        console.log(
          "[StudyGuard] Session ended via storage — tracking disabled, all rules cleared",
        );
      })();
    }
  }
});

chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
  if (msg.type === "HEARTBEAT") {
    chrome.storage.local.get("trackingEnabled", ({ trackingEnabled }) => {
      if (trackingEnabled) startInternalTick();
    });
    return false;
  }

  // DEEP FOCUS MODE
  if (msg.type === "TOGGLE_DEEP_FOCUS") {
    (async () => {
      if (msg.enabled) {
        // Find current active tab
        const [activeTab] = await chrome.tabs.query({
          active: true,
          currentWindow: true,
        });
        if (activeTab && activeTab.url) {
          const domain = extractDomain(activeTab.url);
          if (domain) {
            // Apply dynamic rule blocking everything EXCEPT this domain
            await chrome.declarativeNetRequest.updateDynamicRules({
              removeRuleIds: [999], // Clear previous deep focus rule if any
              addRules: [
                {
                  id: 999,
                  priority: 3,
                  action: { type: "block" },
                  condition: {
                    urlFilter: "*",
                    excludedDomains: [domain, "localhost", "github.com"], // safety
                    resourceTypes: ["main_frame"],
                  },
                },
              ],
            });
            console.log(`[Deep Focus] Locked to ${domain}`);
            return;
          }
        }
      }
      // Disable deep focus
      await chrome.declarativeNetRequest.updateDynamicRules({
        removeRuleIds: [999],
      });
      console.log("[Deep Focus] Unlocked");
    })();
    return false;
  }

  // SESSION_START — legacy fallback (keep for compatibility)
  if (msg.type === "SESSION_START") {
    (async () => {
      await chrome.storage.local.remove(["swState", "liveData"]);
      const fresh = buildFreshState();
      await saveState(fresh, true);
      await chrome.storage.local.set({ trackingEnabled: true });

      // Register with backend
      await registerWithBackend(
        fresh.startTime,
        new Date(fresh.startTime).toISOString(),
      );

      startInternalTick();
      console.log("[StudyGuard] Session started via message");
    })();
    return false;
  }

  // SESSION_END — legacy fallback
  if (msg.type === "SESSION_END") {
    (async () => {
      stopInternalTick();
      const state = await getState();
      await finalizeSessionToBackend(state);
      await chrome.storage.local.set({ trackingEnabled: false });
      console.log("[StudyGuard] Session ended via message");
    })();
    return false;
  }

  if (
    msg.type === "KEYSTROKES" ||
    msg.type === "SCROLL" ||
    msg.type === "MOUSE"
  ) {
    (async () => {
      const { trackingEnabled } =
        await chrome.storage.local.get("trackingEnabled");
      if (!trackingEnabled) return;
      const state = await getState();
      const cutoff = Date.now() - WINDOW_SIZE_MS;
      if (msg.type === "KEYSTROKES") {
        state.keystrokeTimings.push(...msg.data);
        state.keystrokeTimings = state.keystrokeTimings.filter(
          (e) => e.time > cutoff,
        );
      }
      if (msg.type === "SCROLL") {
        state.scrollEvents.push(...msg.data);
        state.scrollEvents = state.scrollEvents.filter((e) => e.time > cutoff);
      }
      if (msg.type === "MOUSE") {
        state.mouseEvents = state.mouseEvents || [];
        state.mouseEvents.push(...msg.data);
        state.mouseEvents = state.mouseEvents.filter((e) => e.time > cutoff);
      }
      await saveState(state);
    })();
    return false;
  }

  if (msg.type === "GET_DLS") {
    (async () => {
      const state = await getState();
      sendResponse({ dls: state.currentDLS, tier: state.currentTier });
    })();
    return true;
  }

  if (msg.type === "RESET_SESSION") {
    (async () => {
      const state = await getState();
      await finalizeSessionToBackend(state);
      await chrome.storage.local.remove(["swState", "liveData"]);
      await chrome.storage.local.set({ trackingEnabled: false });
    })();
    return false;
  }

  if (msg.type === "OVERRIDE_BLOCK") {
    (async () => {
      const state = await getState();
      state.overrideCount = (state.overrideCount || 0) + 1;
      await saveState(state);
    })();
    return false;
  }

  if (msg.type === "OPEN_DASHBOARD") {
    chrome.tabs.create({
      url: chrome.runtime.getURL("dashboard/dashboard.html"),
    });
    return false;
  }

  if (msg.type === "OPEN_PANEL") {
    chrome.tabs.query({ active: true, currentWindow: true }, (tabs) => {
      if (tabs[0]) {
        chrome.sidePanel.open({ windowId: tabs[0].windowId });
      }
    });
    return false;
  }
});

// ── FINALIZE SESSION ──────────────────────────────────────────
async function finalizeSessionToBackend(state) {
  try {
    const { liveData } = await chrome.storage.local.get("liveData");
    if (!liveData) return;
    const endTime = new Date().toISOString();
    console.log(`[Finalize] Completing session ${state.startTime}`);
    const res = await fetchWithAuth(`${BACKEND_URL}/api/session/complete`, {
      method: "POST",
      body: JSON.stringify({
        sessionId: state.startTime,
        ...liveData,
        endTime,
      }),
    });
    if (res.ok) {
      console.log(`[Finalize] Session ${state.startTime} completed ✓`);
    } else {
      console.warn(`[Finalize] Failed:`, res.status, await res.text());
    }
  } catch (e) {
    console.warn("[Finalize] Backend unreachable:", e.message);
  }
}

// ── FEATURE EXTRACTION (11 features) ─────────────────────────
function extractFeatures(state) {
  const now = Date.now();
  const win = now - WINDOW_SIZE_MS;

  // 1. tabSwitchFreq — switches per 30s window, normalized
  // Denominator 3: 3 switches in 30s = full signal.
  // Practical: casual distracted browsing hits 3-5 switches easily in 30s.
  const switches = state.tabSwitches.filter((t) => t > win);
  const tabSwitchFreq = Math.min(switches.length / 3, 1.0);

  // 2. tabSwitchSpeed — avg ms between consecutive switches (fast = distracted)
  const ts = state.tabSwitchTimestamps || [];
  const recentTs = ts.filter((t) => t > win);
  let tabSwitchSpeed = 0;
  if (recentTs.length >= 2) {
    const intervals = [];
    for (let i = 1; i < recentTs.length; i++)
      intervals.push(recentTs[i] - recentTs[i - 1]);
    const avgInterval = average(intervals);
    // Normalize: 500ms = fully distracted (1.0), 10000ms = calm (0.0)
    // 29500ms range was too wide — even rapid switching gave near-zero scores
    tabSwitchSpeed = Math.max(0, Math.min(1, 1 - (avgInterval - 500) / 7500));
  }

  // 3. burstSwitchCount — rapid successive switches (distraction signature)
  // Threshold 3500ms: catches medium-pace tab-hopping, not just frantic speed.
  // Denominator 1.5: 2 rapid switches = full 1.0 signal; 1 burst = 0.67.
  let burstCount = 0;
  for (let i = 1; i < recentTs.length; i++) {
    if (recentTs[i] - recentTs[i - 1] < 3500) burstCount++;
  }
  const burstSwitchCount = Math.min(burstCount / 1.5, 1.0);

  // 4. idleDuration
  let idleMs = 0;
  state.idleEvents.forEach((e) => {
    if (e.start > win) idleMs += (e.end || now) - e.start;
  });
  const idleDuration = Math.min(idleMs / WINDOW_SIZE_MS, 1.0);

  // 5. scrollIrregularity — std dev of scroll speed
  // Denominator 50 (was 100): normal scroll stdDev is 30-150 px/s,
  // so 50 gives a meaningful 0.6-1.0 range for irregular scrolling.
  // Minimum 1 event (was 2): even a single scroll gives some signal.
  const scrolls = state.scrollEvents.filter((e) => e.time > win);
  const scrollIrregularity =
    scrolls.length > 1
      ? Math.min(stdDev(scrolls.map((e) => e.speed)) / 50, 1.0)
      : 0;

  // 6. scrollJerk — avg jerk (rate of speed change)
  // Denominator 100 (was 200): jerk values are typically 50-300 px/s²
  const avgJerk =
    scrolls.length > 1
      ? Math.min(average(scrolls.map((e) => e.jerk || 0)) / 100, 1.0)
      : 0;
  const scrollJerk = avgJerk;

  // 7. keystrokeVariance
  // Denominator 200 (was 500): normal typing stdDev is 80-250ms.
  // 250/200 = 1.25 → clamped 1.0 for irregular typing. Good range.
  // Minimum 2 events (was 3): respond faster with less data.
  const keys = state.keystrokeTimings.filter((e) => e.time > win);
  const keystrokeVariance =
    keys.length > 2 ? Math.min(stdDev(keys.map((e) => e.delay)) / 200, 1.0) : 0;

  // 8. mouseVelocity — avg mouse speed (high = frantic)
  // Denominator 800 (was 2000): normal mouse 200-600 px/s, frantic 800-1500.
  // 600/800 = 0.75 for normal movement, 1500/800 → clamped 1.0 for frantic.
  // Minimum 1 event (was 2): start registering sooner.
  const mouse = (state.mouseEvents || []).filter((e) => e.time > win);
  const mouseVelocity =
    mouse.length > 1
      ? Math.min(average(mouse.map((e) => e.velocity)) / 600, 1.0)
      : 0;

  // 9. domainRevisitFreq
  // FIX: previously looked up state.domainVisits[d] using the DISTRACTING_DOMAINS
  // string directly. But state.domainVisits keys are extracted hostnames (e.g. "m.youtube.com").
  // We now use Object.keys() and match via includes() — same logic as isDistracting().
  let distCount = 0;
  Object.keys(state.domainVisits || {}).forEach((hostname) => {
    if (DISTRACTING_DOMAINS.some((d) => hostname.includes(d))) {
      distCount += (state.domainVisits[hostname] || []).filter(
        (t) => t > win,
      ).length;
    }
  });
  // Denominator 3 (was 5): visiting a distracting domain 3x = max signal
  const domainRevisitFreq = Math.min(distCount / 3, 1.0);

  // 10. notifOpenSpeed — fast response = more distracted (reactive)
  const notifSpeeds = (state.notifOpenSpeeds || []).filter((e) => e.time > win);
  let notifOpenSpeed = 0;
  if (notifSpeeds.length > 0) {
    const avgSpeed = average(notifSpeeds.map((e) => e.speed));
    // Normalize: <2s = very reactive (1.0), >60s = not reactive (0.0)
    notifOpenSpeed = Math.max(0, Math.min(1, 1 - (avgSpeed - 2000) / 58000));
  }

  // 11. timeOfDayWeight — soft prior for distraction-prone hours.
  // Values kept LOW so this signal is a gentle hint, not a base DLS inflator.
  // 14-16: post-lunch slump. 22-02: late-night browsing. Default: minimal.
  const h = new Date().getHours();
  const timeOfDayWeight =
    h >= 14 && h <= 16 ? 0.25 : h >= 22 || h <= 2 ? 0.35 : 0.15;

  // 12. appSwitchFreq — how many times Chrome lost focus per scoring window.
  //     Denominator 3 (was 4): 3 alt-tabs = full signal.
  const appEvents = (state.appSwitchEvents || []).filter((e) => e.lostAt > win);
  const ongoingAppSwitch =
    !state.chromeHasFocus && state.chromeFocusLostAt ? 1 : 0;
  const appSwitchFreq = Math.min(
    (appEvents.length + ongoingAppSwitch) / 4,
    1.0,
  );

  // 13. appSwitchDuration — fraction of scoring window spent outside Chrome.
  //     Always accounts for the currently-ongoing focus loss in real time.
  let totalAppAwayMs = appEvents.reduce((sum, e) => sum + e.duration, 0);
  if (!state.chromeHasFocus && state.chromeFocusLostAt) {
    totalAppAwayMs += now - state.chromeFocusLostAt;
  }
  const appSwitchDuration = Math.min(totalAppAwayMs / WINDOW_SIZE_MS, 1.0);

  return {
    tabSwitchFreq,
    tabSwitchSpeed,
    burstSwitchCount,
    idleDuration,
    scrollIrregularity,
    scrollJerk,
    keystrokeVariance,
    mouseVelocity,
    domainRevisitFreq,
    notifOpenSpeed,
    timeOfDayWeight,
    appSwitchFreq, // Phase B
    appSwitchDuration, // Phase B
  };
}

// ══════════════════════════════════════════════════════════════
// DERIVED FEATURE COMPUTATION  (mirrors feature_engineering.py)
// Order: [13]behavioral_intensity [14]input_chaos_score
//        [15]focus_escape_ratio   [16]switch_burst_intensity
//        [17]distraction_momentum [18]time_behavior_interaction
//        [19]notification_reactivity [20]session_fatigue_index
// ══════════════════════════════════════════════════════════════

function computeDerivedFeatures(b, state) {
  try {
    // D1 — behavioral_intensity: mean(tabSwitchFreq, burstSwitchCount, mouseVelocity)
    const behavioralIntensity = clamp01(
      (b.tabSwitchFreq + b.burstSwitchCount + b.mouseVelocity) / 3.0
    );

    // D2 — input_chaos_score: keyboard(50%) + scroll_jerk(30%) + scroll_irregularity(20%)
    const inputChaosScore = clamp01(
      b.keystrokeVariance * 0.50 +
      b.scrollJerk        * 0.30 +
      b.scrollIrregularity * 0.20
    );

    // D3 — focus_escape_ratio: app away time / active fraction
    // active_fraction clamped ≥ 0.01 to prevent div-by-zero
    const activeFraction = Math.max(1.0 - b.idleDuration, 0.01);
    const focusEscapeRatio = clamp01(b.appSwitchDuration / activeFraction);

    // D4 — switch_burst_intensity: speed × quantity of rapid switches
    const switchBurstIntensity = clamp01(b.tabSwitchSpeed * b.burstSwitchCount);

    // D5 — distraction_momentum: rolling mean of last 5 raw DLS values
    // Uses state.dlsHistory maintained by runScoringCycle
    const history = (state.dlsHistory || []).slice(-5);
    const distractionMomentum = history.length > 0
      ? clamp01(history.reduce((a, v) => a + v, 0) / history.length)
      : clamp01(b.tabSwitchFreq * 0.5 + b.domainRevisitFreq * 0.5); // cold-start proxy

    // D6 — time_behavior_interaction: late-night × hyperactive
    const timeBehaviorInteraction = clamp01(b.timeOfDayWeight * behavioralIntensity);

    // D7 — notification_reactivity: fast notif response while NOT idle
    const notificationReactivity = clamp01(b.notifOpenSpeed * (1.0 - b.idleDuration));

    // D8 — session_fatigue_index: position in session (0=start, 1=2h mark)
    const elapsedMs = Date.now() - (state.startTime || Date.now());
    const sessionFatigueIndex = clamp01(elapsedMs / (120 * 60 * 1000)); // 120 min max

    return [
      behavioralIntensity,    // [13]
      inputChaosScore,        // [14]
      focusEscapeRatio,       // [15]
      switchBurstIntensity,   // [16]
      distractionMomentum,    // [17]
      timeBehaviorInteraction, // [18]
      notificationReactivity, // [19]
      sessionFatigueIndex,    // [20]
    ];
  } catch (e) {
    console.warn("[DLS] computeDerivedFeatures failed — using safe zeros:", e);
    return [0, 0, 0, 0, 0, 0, 0, 0]; // fallback: 8 safe zeros
  }
}

function clamp01(v) {
  return Math.min(Math.max(isFinite(v) ? v : 0, 0), 1);
}

// ── validateFeatureVector ─────────────────────────────────────
// Ensures a 21-element Float32Array is safe to send to ONNX:
//   • length must be exactly 21
//   • replaces NaN / Infinity with 0
//   • clamps all values to [0, 1]
function validateFeatureVector(arr) {
  if (arr.length !== 21) {
    console.error(`[DLS] Feature vector length ${arr.length} ≠ 21 — padding/truncating`);
    const fixed = new Array(21).fill(0);
    for (let i = 0; i < Math.min(arr.length, 21); i++) fixed[i] = arr[i];
    arr = fixed;
  }
  return arr.map(v => clamp01(isFinite(v) ? v : 0));
}

// ── EMA + SPIKE PROTECTION CONSTANTS ─────────────────────────
// alpha=0.35: DLS responds in 2-3 ticks (~20-30s) instead of 8+ ticks (~80s)
// MAX_DLS_DELTA=0.22: allows faster rise without instant jumps
const EMA_ALPHA = 0.35;
const MAX_DLS_DELTA = 0.22;

// ── appSwitchFloor ────────────────────────────────────────────
// Root-cause fix for "DLS drops to 0 when user is outside Chrome".
//
// Problem: when Chrome loses focus, ALL in-browser signals (mouse,
// keyboard, scroll, tab switches) immediately fall to 0. The weighted
// sum collapses. Even the 0.45 penalty + EMA (alpha=0.2) takes 5+
// ticks (~50s) to climb — so DLS reads 0 for nearly a minute while
// the user is clearly distracted (playing a game, watching VLC, etc).
//
// Fix: apply a minimum DLS floor AFTER EMA, proportional to the
// fraction of the 30s window spent outside Chrome. This bypasses
// the smoothing lag for the one scenario where we have ground truth
// (the user literally isn't in the browser).
//
// Calibrated against tier thresholds (TIER1=0.30, TIER2=0.50, TIER3=0.68):
//   >80% away  → floor 0.65  (well into Tier 2, approaching Tier 3)
//   >50% away  → floor 0.42  (comfortably Tier 2)
//   >25% away  → floor 0.25  (soft Tier 1 signal)
function appSwitchFloor(appSwitchDuration) {
  if (appSwitchDuration > 0.8) return 0.65;
  if (appSwitchDuration > 0.5) return 0.42;
  if (appSwitchDuration > 0.25) return 0.25;
  return 0;
}

// ── computeStableDLS(features, prevDLS) ──────────────────────
// Production-ready DLS computation:
//   1. Weighted sum (rebalanced weights)
//   2. App-switch penalty injection
//   3. Boosting curve
//   4. Spike clamp  (±MAX_DLS_DELTA per tick)
//   5. EMA smoothing (alpha=EMA_ALPHA)
//   6. Structured debug logging
async function computeStableDLS(features, prevDLS = 0, state = {}) {
  // ── Build 13 raw features (order must match train_v4.py RAW_FEATURES) ──
  const rawArray = [
    features.tabSwitchFreq,      // [0]  tab_switch_freq
    features.tabSwitchSpeed,     // [1]  tab_switch_speed
    features.burstSwitchCount,   // [2]  burst_switch_count
    features.idleDuration,       // [3]  idle_duration
    features.scrollIrregularity, // [4]  scroll_irregularity
    features.scrollJerk,         // [5]  scroll_jerk
    features.keystrokeVariance,  // [6]  keystroke_variance
    features.mouseVelocity,      // [7]  mouse_velocity
    features.domainRevisitFreq,  // [8]  domain_revisit_freq
    features.notifOpenSpeed,     // [9]  notif_open_speed
    features.timeOfDayWeight,    // [10] time_of_day_weight
    features.appSwitchFreq,      // [11] app_switch_freq
    features.appSwitchDuration,  // [12] app_switch_duration
  ];

  // ── Compute 8 derived features (mirrors feature_engineering.py) ──
  const derivedArray = computeDerivedFeatures(features, state);

  // ── Combine into 21-feature vector + validate ──
  const featureArray = validateFeatureVector([...rawArray, ...derivedArray]);

  // ── 1. Try ONNX model (21-feature, v4) ────────────────────
  if (ortSession) {
    try {
      const tensor = new ort.Tensor("float32", new Float32Array(featureArray), [1, 21]);
      const results = await ortSession.run({ float_input: tensor });
      const rawOnnx = clamp01(results.probabilities.data[1]);
      console.log("[DLS] ONNX raw:", rawOnnx.toFixed(3), "| vec[21] ok");
      const onnxSmoothed = applyEMAAndClamp(rawOnnx, prevDLS);
      const onnxFloor = appSwitchFloor(features.appSwitchDuration);
      return Math.max(onnxSmoothed, onnxFloor);
    } catch (e) {
      console.warn("[ONNX] Inference failed — falling back to weighted-sum:", e);
    }
  }

  // ── 2. Weighted-sum fallback (13 raw features only) ────────
  const { modelWeights: w } = await chrome.storage.local.get("modelWeights");
  const weights = { ...DEFAULT_WEIGHTS, ...(w || {}) };

  const contributions = {
    tabSwitchFreq:      features.tabSwitchFreq      * weights.tabSwitchFreq,
    burstSwitchCount:   features.burstSwitchCount    * weights.burstSwitchCount,
    idleDuration:       features.idleDuration        * weights.idleDuration,
    domainRevisitFreq:  features.domainRevisitFreq   * weights.domainRevisitFreq,
    appSwitchFreq:      features.appSwitchFreq       * weights.appSwitchFreq,
    tabSwitchSpeed:     features.tabSwitchSpeed      * weights.tabSwitchSpeed,
    appSwitchDuration:  features.appSwitchDuration   * weights.appSwitchDuration,
    scrollIrregularity: features.scrollIrregularity  * weights.scrollIrregularity,
    timeOfDayWeight:    features.timeOfDayWeight     * weights.timeOfDayWeight,
    keystrokeVariance:  features.keystrokeVariance   * weights.keystrokeVariance,
    mouseVelocity:      features.mouseVelocity       * weights.mouseVelocity,
    notifOpenSpeed:     features.notifOpenSpeed      * weights.notifOpenSpeed,
    scrollJerk:         features.scrollJerk          * weights.scrollJerk,
  };

  let rawDLS = Object.values(contributions).reduce((a, b) => a + b, 0);

  // ── 3. App-switch penalty ─────────────────────────────────
  if (features.appSwitchDuration > 0.8) rawDLS += 0.45;
  else if (features.appSwitchDuration > 0.5) rawDLS += 0.25;

  // ── 4. Mild boosting curve ────────────────────────────────
  const rawBoosted = Math.pow(clamp01(rawDLS), 0.7);

  // ── 5. Apply EMA + spike clamp, then enforce out-of-Chrome floor ──
  console.log("[DLS] raw:", rawBoosted.toFixed(3), "| derived:", {
    bInt:  derivedArray[0].toFixed(3),
    chaos: derivedArray[1].toFixed(3),
    esc:   derivedArray[2].toFixed(3),
    sbInt: derivedArray[3].toFixed(3),
    mom:   derivedArray[4].toFixed(3),
    tbInt: derivedArray[5].toFixed(3),
    nReac: derivedArray[6].toFixed(3),
    fat:   derivedArray[7].toFixed(3),
  }, "| contributions:", {
    tabSw:  contributions.tabSwitchFreq.toFixed(3),
    burst:  contributions.burstSwitchCount.toFixed(3),
    idle:   contributions.idleDuration.toFixed(3),
    domain: contributions.domainRevisitFreq.toFixed(3),
    appSw:  contributions.appSwitchFreq.toFixed(3),
    appDur: contributions.appSwitchDuration.toFixed(3),
  });

  const smoothed = applyEMAAndClamp(rawBoosted, prevDLS);
  const floor    = appSwitchFloor(features.appSwitchDuration);
  const finalDLS = Math.max(smoothed, floor);

  if (floor > 0 && floor > smoothed) {
    console.log(`[DLS] appSwitchFloor applied: ${floor.toFixed(3)} > smoothed ${smoothed.toFixed(3)} (appSwitchDuration=${features.appSwitchDuration.toFixed(2)})`);
  }

  return finalDLS;
}

// ── applyEMAAndClamp ──────────────────────────────────────────
// Shared post-processing: spike clamp then EMA smoothing.
function applyEMAAndClamp(rawDLS, prevDLS) {
  const delta = rawDLS - prevDLS;
  const clampedDLS = prevDLS + Math.max(-MAX_DLS_DELTA, Math.min(MAX_DLS_DELTA, delta));

  // EMA smoothing: alpha=0.2 → 80% weight on history, 20% on current
  const smoothedDLS = EMA_ALPHA * clampedDLS + (1 - EMA_ALPHA) * prevDLS;
  const finalDLS = Math.min(Math.max(smoothedDLS, 0), 1);

  console.log("[DLS] smoothed:", finalDLS.toFixed(3),
    "| raw:", rawDLS.toFixed(3),
    "| prev:", prevDLS.toFixed(3),
    "| delta (clamped):", (clampedDLS - prevDLS).toFixed(3));

  return finalDLS;
}

// ── INTERVENTION ─────────────────────────────────────────────
async function applyIntervention(dls, state, features = {}) {
  const prev = state.currentTier;
  if (dls >= TIER3) {
    state.currentTier = 3;
    if (prev < 3) {
      state.interventionCount++;
      const nId = "tier3_" + Date.now();
      state.notifCreateTimes = state.notifCreateTimes || {};
      state.notifCreateTimes[nId] = Date.now();
      chrome.notifications.create(nId, {
        type: "basic",
        iconUrl: "icons/icon48.png",
        title: "Full Focus Mode",
        message:
          "Critical distraction detected! Consider enabling Deep Focus mode.",
        priority: 2,
      });
      // One-time redirect of currently-open distracting tabs (no persistent blocking)
      const tabs = await chrome.tabs.query({});
      for (const tab of tabs) {
        if (!tab.url) continue;
        if (isDistracting(extractDomain(tab.url))) {
          chrome.tabs.update(tab.id, {
            url: chrome.runtime.getURL("intervention/block.html"),
          });
        }
      }
    }
  } else if (dls >= TIER2) {
    state.currentTier = 2;
    if (prev < 2) {
      state.interventionCount++;
      const nId = "tier2_" + Date.now();
      state.notifCreateTimes = state.notifCreateTimes || {};
      state.notifCreateTimes[nId] = Date.now();
      // No automatic site blocking — blocking only happens via Deep Focus mode
      chrome.notifications.create(nId, {
        type: "basic",
        iconUrl: "icons/icon48.png",
        title: "Distraction Alert",
        message:
          "High distraction detected. Consider enabling Deep Focus mode.",
        priority: 2,
      });
    }
  } else if (dls >= TIER1) {
    state.currentTier = 1;
    if (prev < 1) {
      state.interventionCount++;
      const nId = "tier1_" + Date.now();
      state.notifCreateTimes = state.notifCreateTimes || {};
      state.notifCreateTimes[nId] = Date.now();

      // Determine the biggest reason for distraction score
      let topReason = "Distraction patterns detected";
      let highestVal = 0;

      if (features) {
        if (features.appSwitchDuration > 0.5)
          topReason =
            "You have spent the majority of your time completely outside of Chrome.";
        else {
          const causes = [
            {
              k: "tabSwitchFreq",
              msg: "You are switching tabs extremely fast.",
              v: features.tabSwitchFreq,
            },
            {
              k: "burstSwitchCount",
              msg: "A rapid burst of tab switching was detected.",
              v: features.burstSwitchCount,
            },
            {
              k: "mouseVelocity",
              msg: "Erratic/rapid mouse movements detected.",
              v: features.mouseVelocity,
            },
            {
              k: "scrollJerk",
              msg: "Irregular chaotic scrolling detected.",
              v: features.scrollJerk,
            },
            {
              k: "domainRevisitFreq",
              msg: "You keep returning to distracting sites.",
              v: features.domainRevisitFreq,
            },
          ];
          for (let c of causes) {
            if (c.v > highestVal && c.v > 0.4) {
              highestVal = c.v;
              topReason = c.msg;
            }
          }
        }
      }

      chrome.notifications.create(nId, {
        type: "basic",
        iconUrl: "icons/icon48.png",
        title: "Focus Alert",
        message: `${topReason} (Score: ${Math.round(dls * 100)}%)`,
        priority: 1,
      });
      if (!state.notifications) state.notifications = [];
      state.notifications.push({
        time: Date.now(),
        tier: 1,
        dlsBefore: dls,
        dlsAfter: null,
        complied: null,
      });
    }
    // Tier 1: notification only, no blocking rules to manage
  } else {
    state.currentTier = 0;
    // Tier 0: focused — no blocking rules to manage
  }
}

// ── SCORING CYCLE ─────────────────────────────────────────────
async function runScoringCycle() {
  // GATE: only run if session is active
  const { trackingEnabled } = await chrome.storage.local.get("trackingEnabled");
  if (!trackingEnabled) return;

  const state = await getState();
  const features = extractFeatures(state);
  const dls = await computeStableDLS(features, state.prevDLS || 0, state);

  // Update rolling DLS history for distraction_momentum (capped at 5 values)
  state.dlsHistory = state.dlsHistory || [];
  state.dlsHistory.push(dls);
  if (state.dlsHistory.length > 5) state.dlsHistory.shift();

  console.log("[DLS] final:", dls.toFixed(3), "| tier:", state.currentTier,
    "| features:", {
      tabSw:  features.tabSwitchFreq.toFixed(2),
      burst:  features.burstSwitchCount.toFixed(2),
      idle:   features.idleDuration.toFixed(2),
      domain: features.domainRevisitFreq.toFixed(2),
      appSw:  features.appSwitchFreq.toFixed(2),
      appDur: features.appSwitchDuration.toFixed(2),
      tabSpd: features.tabSwitchSpeed.toFixed(2),
      scroll: features.scrollIrregularity.toFixed(2),
      keys:   features.keystrokeVariance.toFixed(2),
      mouse:  features.mouseVelocity.toFixed(2),
    });

  state.currentDLS = dls;
  state.focusWindowsTotal++;

  if (dls >= TIER1) {
    state.focusWindowsDistracted++;
    if ((state.prevDLS || 0) < TIER1) {
      const streakMin = Math.round(
        (Date.now() - state.focusStreakStart) / 60000,
      );
      if (streakMin > state.longestStreak) state.longestStreak = streakMin;
    }
  } else {
    if ((state.prevDLS || 0) >= TIER1) {
      state.focusStreakStart = Date.now();
    }
    const streakMin = Math.round((Date.now() - state.focusStreakStart) / 60000);
    if (streakMin > state.longestStreak) state.longestStreak = streakMin;
  }
  state.prevDLS = dls;

  // Notification compliance check (2 min delay)
  const TWO_MINUTES = 2 * 60 * 1000;
  if (state.notifications) {
    state.notifications.forEach((notif) => {
      if (notif.dlsAfter === null && Date.now() - notif.time > TWO_MINUTES) {
        notif.dlsAfter = dls;
        if (notif.complied === null)
          notif.complied = notif.dlsAfter < notif.dlsBefore - 0.1;
      }
    });
  }

  const completedNotifs = (state.notifications || []).filter(
    (n) => n.complied !== null,
  );
  const complianceRate =
    completedNotifs.length > 0
      ? Math.round(
          (completedNotifs.filter((n) => n.complied).length /
            completedNotifs.length) *
            100,
        )
      : null;

  await applyIntervention(dls, state, features);
  await saveState(state);

  const sessionDuration = getActiveMinutes(state);
  const totalElapsed = Math.round((Date.now() - state.startTime) / 60000);
  const distractionPct =
    state.focusWindowsTotal > 0
      ? Math.round(
          (state.focusWindowsDistracted / state.focusWindowsTotal) * 100,
        )
      : 0;
  const focusScore = Math.max(
    0,
    Math.round(100 - distractionPct * 0.7 - state.interventionCount * 2),
  );
  const patienceIndex =
    state.focusWindowsTotal > 0
      ? Math.round(
          ((state.focusWindowsTotal - state.focusWindowsDistracted) /
            state.focusWindowsTotal) *
            100,
        )
      : 100;

  // Compute avg notif open speed for display
  const recentNotifSpeeds = (state.notifOpenSpeeds || []).filter(
    (e) => e.time > Date.now() - 10 * 60000,
  );
  const avgNotifOpenSpeed =
    recentNotifSpeeds.length > 0
      ? Math.round(
          (average(recentNotifSpeeds.map((e) => e.speed)) / 1000) * 10,
        ) / 10
      : null;

  // Compute avg tab switch speed for display
  const recentTs = (state.tabSwitchTimestamps || []).filter(
    (t) => t > Date.now() - 5 * 60000,
  );
  let avgTabSwitchSpeed = null;
  if (recentTs.length >= 2) {
    const intervals = [];
    for (let i = 1; i < recentTs.length; i++)
      intervals.push(recentTs[i] - recentTs[i - 1]);
    avgTabSwitchSpeed = Math.round(average(intervals) / 100) / 10; // seconds, 1dp
  }

  const liveData = {
    currentDLS: dls,
    currentTier: state.currentTier,
    focusScore,
    patienceIndex,
    distractionPercentage: distractionPct,
    longestStreak: state.longestStreak,
    interventionCount: state.interventionCount,
    sessionDuration,
    totalElapsed,
    activeTimeMs: state.activeTimeMs || 0,
    complianceRate,
    avgNotifOpenSpeed,
    avgTabSwitchSpeed,
    features,
    lastUpdated: Date.now(),
  };
  await chrome.storage.local.set({ liveData });

  // Session history
  const { sessionHistory = [] } =
    await chrome.storage.local.get("sessionHistory");
  const entry = {
    sessionId: state.startTime,
    date: new Date().toLocaleDateString(),
    focusScore,
    sessionDuration,
    distractionPct,
    patienceIndex,
    longestStreak: state.longestStreak,
    interventionCount: state.interventionCount,
    complianceRate,
  };
  const idx = sessionHistory.findIndex((s) => s.sessionId === state.startTime);
  if (idx >= 0) sessionHistory[idx] = entry;
  else sessionHistory.push(entry);
  await chrome.storage.local.set({ sessionHistory: sessionHistory.slice(-30) });
}

// ── RECALIBRATION ─────────────────────────────────────────────
async function runRecalibration() {
  try {
    const res = await fetch(`${BACKEND_URL}/api/model/weights`);
    if (res.ok) {
      const { weights } = await res.json();
      if (weights) {
        await chrome.storage.local.set({ modelWeights: weights });
        return;
      }
    }
  } catch (e) {}

  const { sessionHistory = [] } =
    await chrome.storage.local.get("sessionHistory");
  if (sessionHistory.length < 3) return;

  const { modelWeights: w } = await chrome.storage.local.get("modelWeights");
  const weights = { ...DEFAULT_WEIGHTS, ...(w || {}) };

  const recent = sessionHistory.slice(-5);
  const avgFocusScore =
    recent.reduce((a, b) => a + (b.focusScore || 0), 0) / recent.length;
  const complianceSessions = recent.filter((s) => s.complianceRate != null);
  const avgCompliance =
    complianceSessions.length > 0
      ? complianceSessions.reduce((a, b) => a + (b.complianceRate || 0), 0) /
        complianceSessions.length
      : 50;
  const avgInterventions =
    recent.reduce((a, b) => a + (b.interventionCount || 0), 0) / recent.length;

  if (avgFocusScore > 75 && avgInterventions > 4) {
    weights.scrollIrregularity = Math.max(
      weights.scrollIrregularity - 0.02,
      0.05,
    );
    weights.keystrokeVariance = Math.max(
      weights.keystrokeVariance - 0.02,
      0.05,
    );
  }
  if (avgCompliance > 70 && avgFocusScore < 50) {
    weights.domainRevisitFreq = Math.min(
      weights.domainRevisitFreq + 0.03,
      0.35,
    );
    weights.tabSwitchFreq = Math.min(weights.tabSwitchFreq + 0.02, 0.35);
  }

  const total = Object.values(weights).reduce((a, b) => a + b, 0);
  Object.keys(weights).forEach(
    (k) => (weights[k] = Math.round((weights[k] / total) * 1000) / 1000),
  );

  await chrome.storage.local.set({ modelWeights: weights });
  console.log("[RFRE] Recalibration complete:", weights);
}
