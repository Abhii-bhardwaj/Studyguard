// ── THEME SYSTEM ──────────────────────────────────────────────
function applyTheme(theme) {
  document.documentElement.setAttribute("data-theme", theme);
  document.querySelectorAll(".theme-icon").forEach((el) => {
    el.textContent = theme === "dark" ? "☾" : "☀";
  });
  chrome.storage.local.set({ userTheme: theme });
}

function initTheme() {
  chrome.storage.local.get("userTheme", ({ userTheme }) => {
    if (userTheme) {
      applyTheme(userTheme);
    } else {
      const isDark = window.matchMedia("(prefers-color-scheme: dark)").matches;
      applyTheme(isDark ? "dark" : "light");
    }
  });
}

function toggleTheme() {
  const current = document.documentElement.getAttribute("data-theme");
  applyTheme(current === "dark" ? "light" : "dark");
}

window
  .matchMedia("(prefers-color-scheme: dark)")
  .addEventListener("change", (e) => {
    chrome.storage.local.get("userTheme", ({ userTheme }) => {
      if (!userTheme) applyTheme(e.matches ? "dark" : "light");
    });
  });

initTheme();

chrome.storage.onChanged.addListener((changes, area) => {
  if (area !== "local") return;

  if (changes.userTheme) {
    applyTheme(changes.userTheme.newValue);
  }

  // ── FIX #2: Sync sidepanel UI when session state changes externally ──
  // This fires when the widget ends the session, or another tab starts one.
  if (changes.trackingEnabled) {
    const enabled = changes.trackingEnabled.newValue;
    console.log("[SidePanel] trackingEnabled changed to:", enabled);

    if (enabled) {
      // Session started externally — switch to live view
      showScreen("screen-live");
      startPolling();
    } else {
      // Session ended externally (e.g. from floating widget) — show summary
      stopPolling();
      chrome.storage.local.get("liveData", ({ liveData }) => {
        let finalScore = 0;
        if (liveData) {
          document.getElementById("summary-score").textContent =
            liveData.focusScore ?? "—";
          document.getElementById("summary-duration").textContent =
            (liveData.sessionDuration ?? "—") + " min";
          document.getElementById("summary-streak").textContent =
            (liveData.longestStreak ?? "—") + " min";
          document.getElementById("summary-interventions").textContent =
            liveData.interventionCount ?? "—";
          document.getElementById("summary-compliance").textContent =
            liveData.complianceRate != null ? liveData.complianceRate + "%" : "—";
          finalScore = liveData.focusScore || 0;
          document.getElementById("summary-score").style.color =
            finalScore >= 70
              ? "var(--green)"
              : finalScore >= 40
                ? "var(--amber)"
                : "var(--red)";
        }
        showScreen("screen-summary");
        setTimeout(() => playSummaryAnimation(finalScore), 120);
      });
    }
  }
});

["theme-toggle-consent", "theme-toggle-live", "theme-toggle-summary"].forEach(
  (id) => {
    const btn = document.getElementById(id);
    if (btn) btn.addEventListener("click", toggleTheme);
  },
);

// ══════════════════════════════════════════════════════════════════
// GSAP — DLS Particle Field (Feature 2) + Summary Burst (Feature 3)
// ══════════════════════════════════════════════════════════════════

let _gsapParticles = [];
let _dlsScene = null;

const TIER_HEX = ["#00e5a0", "#ffb830", "#ff7c40", "#ff4560"];

function initScoreCanvas() {
  if (!window.gsap) return;
  if (_dlsScene) return;

  const container = document.getElementById("dls-gsap-container");
  if (!container) return;

  const COUNT = 30; // Fewer particles needed for DOM
  container.innerHTML = "";
  const w = container.offsetWidth || 300;
  const h = container.offsetHeight || 150;

  for (let i = 0; i < COUNT; i++) {
    const p = document.createElement("div");
    p.style.position = "absolute";
    p.style.width = "4px";
    p.style.height = "4px";
    p.style.borderRadius = "50%";
    p.style.background = TIER_HEX[0];
    p.style.opacity = 0;
    container.appendChild(p);

    gsap.set(p, {
      x: "random(0," + w + ")",
      y: "random(0," + h + ")",
    });

    _gsapParticles.push(p);

    gsap.to(p, {
      x: "+=random(-40, 40)",
      y: "+=random(-40, 40)",
      duration: "random(2, 4)",
      repeat: -1,
      yoyo: true,
      ease: "sine.inOut",
    });
  }

  _dlsScene = {
    setDLS(dls) {
      const tierF = Math.min(dls * 3, 2.999);
      const tIdx = Math.floor(tierF);

      gsap.to(_gsapParticles, {
        opacity: 0.3 + dls * 0.4,
        scale: 1 + dls * 2.0,
        backgroundColor: TIER_HEX[tIdx],
        duration: 1,
        stagger: { amount: 0.5, from: "random" },
        overwrite: "auto",
      });
    },
  };
}

// ── FEATURE 3: SUMMARY CELEBRATION ────────────────────────────
function playSummaryAnimation(score) {
  if (!window.gsap) return;

  const container = document.getElementById("summary-gsap-container");
  if (!container) return;

  container.innerHTML = "";
  const count = 50;
  let color = score >= 70 ? "#00e5a0" : score >= 40 ? "#ffb830" : "#ff4560";

  for (let i = 0; i < count; i++) {
    const p = document.createElement("div");
    p.style.position = "absolute";
    p.style.width = "6px";
    p.style.height = "6px";
    p.style.borderRadius = "50%";
    p.style.background = color;
    p.style.left = "50%";
    p.style.top = "50%";
    p.style.transform = "translate(-50%, -50%)";
    container.appendChild(p);

    gsap.to(p, {
      x: "random(-150, 150)",
      y: score >= 40 ? "random(-180, 20)" : "random(-20, 180)",
      opacity: 0,
      scale: "random(0.5, 2.5)",
      duration: "random(1, 2.5)",
      ease: "power3.out",
      onComplete: () => p.remove(),
    });
  }
}

// ── PAGE VISIBILITY — pause RAF when sidepanel hidden ─────────
document.addEventListener("visibilitychange", () => {
  if (document.hidden) {
    if (window.gsap) gsap.globalTimeline.pause();
  } else {
    if (window.gsap) gsap.globalTimeline.play();
  }
});

// ── SCREEN SWITCHER ───────────────────────────────────────────
function showScreen(id) {
  document
    .querySelectorAll(".screen")
    .forEach((s) => s.classList.remove("active"));
  document.getElementById(id).classList.add("active");
}

// ── CONSENT ACTIONS ───────────────────────────────────────────
document.getElementById("btn-start").addEventListener("click", () => {
  chrome.storage.local.set(
    { trackingEnabled: true, sessionStartTime: Date.now() },
    () => {
      showScreen("screen-live");
      startPolling();
      // Close sidepanel — floating widget takes over from here
      // 300ms delay ensures storage write completes before close
      setTimeout(() => {
        window.close();
      }, 300);
    },
  );
});

document.getElementById("btn-cancel").addEventListener("click", () => {
  window.close();
});

// ── END SESSION ───────────────────────────────────────────────
document.getElementById("btn-end").addEventListener("click", () => {
  stopPolling();
  // Reset deep focus if active
  if (isDeepFocus) {
    isDeepFocus = false;
    btnDeepFocus.classList.remove("active");
    btnDeepFocus.innerHTML = "🎯 Enter Deep Focus";
    chrome.runtime.sendMessage({ type: "TOGGLE_DEEP_FOCUS", enabled: false });
  }
  chrome.storage.local.set({ trackingEnabled: false }, () => {
    chrome.storage.local.get("liveData", ({ liveData }) => {
      let finalScore = 0;
      if (liveData) {
        document.getElementById("summary-score").textContent =
          liveData.focusScore ?? "—";
        document.getElementById("summary-duration").textContent =
          (liveData.sessionDuration ?? "—") + " min";
        document.getElementById("summary-streak").textContent =
          (liveData.longestStreak ?? "—") + " min";
        document.getElementById("summary-interventions").textContent =
          liveData.interventionCount ?? "—";
        document.getElementById("summary-compliance").textContent =
          liveData.complianceRate != null ? liveData.complianceRate + "%" : "—";
        finalScore = liveData.focusScore || 0;
        document.getElementById("summary-score").style.color =
          finalScore >= 70
            ? "var(--green)"
            : finalScore >= 40
              ? "var(--amber)"
              : "var(--red)";
      }
      showScreen("screen-summary");
      // Fire summary celebration after DOM has painted
      setTimeout(() => playSummaryAnimation(finalScore), 120);
    });
  });
});

document.getElementById("btn-new-session").addEventListener("click", () => {
  chrome.storage.local.set({ trackingEnabled: false }, () => {
    showScreen("screen-consent");
  });
});

document.getElementById("btn-dashboard").addEventListener("click", () => {
  chrome.runtime.sendMessage({ type: "OPEN_DASHBOARD" });
});

// ── DEEP FOCUS BUTTON ─────────────────────────────────────────
const btnDeepFocus = document.getElementById("btn-deep-focus");
let isDeepFocus = false;
btnDeepFocus.addEventListener("click", () => {
  isDeepFocus = !isDeepFocus;
  chrome.runtime.sendMessage({
    type: "TOGGLE_DEEP_FOCUS",
    enabled: isDeepFocus,
  });
  if (isDeepFocus) {
    btnDeepFocus.classList.add("active");
    btnDeepFocus.innerHTML = "🔴 Deep Focus Active";
  } else {
    btnDeepFocus.classList.remove("active");
    btnDeepFocus.innerHTML = "🎯 Enter Deep Focus";
  }
});

// ── OVERRIDE BUTTON ───────────────────────────────────────────
document.getElementById("btn-override").addEventListener("click", () => {
  chrome.storage.local.get("swState", ({ swState }) => {
    if (swState) {
      swState.overrideCount = (swState.overrideCount || 0) + 1;
      chrome.storage.local.set({ swState });
    }
  });
  try {
    chrome.declarativeNetRequest.updateEnabledRulesets({
      disableRulesetIds: ["distraction_rules", "research_mode_rules"],
    });
  } catch (e) {}
  document.getElementById("btn-override").style.display = "none";
});

// ── LIVE UI UPDATE ─────────────────────────────────────────────
const SIGNAL_LABELS = {
  tabSwitchFreq: ["Tab switch freq", false],
  tabSwitchSpeed: ["Tab switch speed", true],
  burstSwitchCount: ["Burst switches", true],
  idleDuration: ["Idle time", false],
  scrollIrregularity: ["Scroll irregularity", false],
  scrollJerk: ["Scroll jerk", true],
  keystrokeVariance: ["Keystroke variance", false],
  mouseVelocity: ["Mouse velocity", true],
  domainRevisitFreq: ["Distract. domains", false],
  notifOpenSpeed: ["Notif response", true],
  timeOfDayWeight: ["Time of day", false],
  appSwitchFreq: ["App switches", true],
  appSwitchDuration: ["Time outside Chrome", true],
};

const TIER_CONFIG = {
  0: { chip: "Focused", cls: "tier-0", color: "var(--green)", alert: null },
  1: {
    chip: "Warning",
    cls: "tier-1",
    color: "var(--amber)",
    alert: "Focus alert — refocus now.",
  },
  2: {
    chip: "Research mode",
    cls: "tier-2",
    color: "var(--orange)",
    alert: "High distraction detected. Enable Deep Focus to block sites.",
  },
  3: {
    chip: "Full focus mode",
    cls: "tier-3",
    color: "var(--red)",
    alert: "Critical distraction! Enable Deep Focus to block all sites.",
  },
};

function getBarColor(val) {
  if (val < 0.35) return "var(--green)";
  if (val < 0.65) return "var(--amber)";
  return "var(--red)";
}

function updateLiveUI(data) {
  if (!data) return;
  const dls = data.currentDLS || 0;

  // Drive GSAP particle field
  if (_dlsScene) _dlsScene.setDLS(dls);
  const pct = Math.round(dls * 100);
  const tier = data.currentTier || 0;
  const cfg = TIER_CONFIG[tier];

  // DLS number + bar
  document.getElementById("dls-number").textContent = pct;
  document.getElementById("dls-number").style.color = cfg.color;
  document.getElementById("dls-bar").style.width = pct + "%";
  document.getElementById("dls-bar").style.background = cfg.color;

  // Tier chip
  const chip = document.getElementById("tier-chip");
  chip.textContent = cfg.chip;
  chip.className = "tier-chip " + cfg.cls;

  // Header status
  const statusPill = document.getElementById("header-status");
  const statusText = document.getElementById("status-text");
  if (tier === 3) {
    statusPill.className = "status-pill blocking";
    statusText.textContent = "blocking";
  } else {
    statusPill.className = "status-pill live";
    statusText.textContent = "live";
  }

  // Alert box
  const alertBox = document.getElementById("alert-box");
  if (cfg.alert) {
    alertBox.textContent = cfg.alert;
    alertBox.className = "alert-box tier" + tier;
  } else {
    alertBox.className = "alert-box";
  }

  // Override button
  document.getElementById("btn-override").style.display =
    tier >= 2 ? "block" : "none";

  // Stats
  document.getElementById("stat-focus").textContent = data.focusScore ?? "—";
  document.getElementById("stat-streak").textContent =
    data.longestStreak != null ? data.longestStreak + "m" : "—";
  document.getElementById("stat-interventions").textContent =
    data.interventionCount ?? "—";
  document.getElementById("stat-compliance").textContent =
    data.complianceRate != null ? data.complianceRate + "%" : "—";

  // Session timer
  document.getElementById("session-timer").textContent =
    (data.sessionDuration ?? 0) + " min active";

  // Signal rows
  if (data.features) {
    const rows = Object.entries(SIGNAL_LABELS)
      .map(([key, [label, isNew]]) => {
        const val = data.features[key] ?? 0;
        const pctBar = Math.round(val * 100);
        const color = getBarColor(val);
        return `<div class="signal-row">
        <span class="signal-name">${label}</span>
        ${isNew ? '<span class="new-badge">new</span>' : ""}
        <div class="signal-bar-track">
          <div class="signal-bar-fill" style="width:${pctBar}%;background:${color}"></div>
        </div>
        <span class="signal-val" style="color:${color}">${pctBar}%</span>
      </div>`;
      })
      .join("");
    document.getElementById("signal-rows").innerHTML = rows;
  }
}

// ── POLLING ───────────────────────────────────────────────────
let pollInterval = null;

function startPolling() {
  loadAndRender();
  pollInterval = setInterval(loadAndRender, 3000);
  // Init GSAP particle canvas after brief delay so card has layout
  setTimeout(initScoreCanvas, 80);
}

function stopPolling() {
  if (pollInterval) {
    clearInterval(pollInterval);
    pollInterval = null;
  }
  // Clean up DLS particle scene
  if (_dlsScene) {
    gsap.killTweensOf(_gsapParticles);
    _gsapParticles = [];
    _dlsScene = null;
  }
}

function loadAndRender() {
  chrome.storage.local.get("liveData", ({ liveData }) => {
    updateLiveUI(liveData);
  });
}

// ── INIT: check if session already active ────────────────────
chrome.storage.local.get("trackingEnabled", ({ trackingEnabled }) => {
  if (trackingEnabled) {
    showScreen("screen-live");
    startPolling();
  }
});

// ══════════════════════════════════════════════════════════════════
// ██  AUTHENTICATION SYSTEM (Chrome Identity OAuth2)            ██
// ══════════════════════════════════════════════════════════════════

const API_BASE = "http://localhost/studyguard/api";

const AUTH_AREAS = ["auth-area-consent", "auth-area-live", "auth-area-summary"];
const userMenu = document.getElementById("user-menu");

// ── GOOGLE LOGIN HANDLER (REMOVED) ──────────────────────────────
// Replaced by zero-click auto login in background.js

// ── CHROME STORAGE ────────────────────────────────────────────
function clearAuthState() {
  return new Promise((resolve) => {
    chrome.identity.clearAllCachedAuthTokens(() => {
        chrome.storage.local.remove(["authToken", "refreshToken", "authUser"], resolve);
    });
  });
}

function loadAuthState() {
  return new Promise((resolve) => {
    chrome.storage.local.get(["authToken", "authUser"], (result) => {
      resolve(result);
    });
  });
}

// ── RENDER AUTH UI ─────────────────────────────────────────────
function renderAuthUI(user) {
  AUTH_AREAS.forEach((areaId) => {
    const area = document.getElementById(areaId);
    if (!area) return;

    if (user) {
      const initial = (user.username || "U").charAt(0).toUpperCase();
      area.innerHTML = `
        <div class="user-chip" data-auth-chip>
           <div class="user-avatar">${initial}</div>
           <span class="user-name">${user.username}</span>
        </div>`;
      // Attach click handler for user menu
      area.querySelector("[data-auth-chip]").addEventListener("click", (e) => {
        e.stopPropagation();
        toggleUserMenu(user, area);
      });
    } else {
      area.innerHTML = `
        <div style="font-size:12px; color:var(--text-muted); display:flex; align-items:center; gap:6px;">
          <div class="loading-spinner" style="width:12px;height:12px;border:2px solid var(--border-subtle);border-top-color:var(--accent-primary);border-radius:50%;animation:spin 1s linear infinite;"></div> Authenticating...
        </div>`;
    }
  });
}

// ── USER MENU DROPDOWN ────────────────────────────────────────
function toggleUserMenu(user, anchor) {
  if (userMenu.classList.contains("open")) {
    userMenu.classList.remove("open");
    return;
  }

  // Position relative to anchor
  const rect = anchor.getBoundingClientRect();
  userMenu.style.top  = (rect.bottom + 4) + "px";
  userMenu.style.right = "10px";

  userMenu.innerHTML = `
    <div class="user-menu-role">${user.role || 'User'}</div>
    <div class="user-menu-item" id="menu-profile">
      <span>👤</span> ${user.username}
    </div>
    <div class="user-menu-item" id="menu-email">
      <span>✉</span> ${user.email}
    </div>
    <div class="user-menu-item danger" id="menu-logout">
      <span>⏻</span> Sign out
    </div>`;

  userMenu.classList.add("open");

  // Logout handler
  document.getElementById("menu-logout").addEventListener("click", async () => {
    await clearAuthState();
    userMenu.classList.remove("open");
    renderAuthUI(null);
  });

  // Close menu on outside click
  const closeMenu = (e) => {
    if (!userMenu.contains(e.target) && !e.target.closest("[data-auth-chip]")) {
      userMenu.classList.remove("open");
      document.removeEventListener("click", closeMenu);
    }
  };
  setTimeout(() => document.addEventListener("click", closeMenu), 10);
}

// ── INIT: Load auth state on page load ────────────────────────
(async () => {
  const { authToken, authUser } = await loadAuthState();
  if (authToken && authUser) {
    renderAuthUI(authUser);
  } else {
    renderAuthUI(null);
  }
})();

// ── SYNC: Listen for auth state changes from other contexts ───
chrome.storage.onChanged.addListener((changes, area) => {
  if (area !== "local") return;
  if (changes.authToken || changes.authUser) {
    loadAuthState().then(({ authToken, authUser }) => {
      renderAuthUI(authToken && authUser ? authUser : null);
    });
  }
});

