// ── CHROME API GUARD ──────────────────────────────────────────────────
const _isExtension = typeof chrome !== "undefined" && !!chrome.storage;

const chromeStorage = {
  get: (keys) => _isExtension
    ? new Promise(r => chrome.storage.local.get(keys, r))
    : Promise.resolve({}),
  set: (obj) => _isExtension
    ? new Promise(r => chrome.storage.local.set(obj, r))
    : Promise.resolve(),
  remove: (key) => _isExtension
    ? new Promise(r => chrome.storage.local.remove(key, r))
    : Promise.resolve(),
  clear: () => _isExtension
    ? new Promise(r => chrome.storage.local.clear(r))
    : Promise.resolve(),
  onChanged: {
    addListener: (cb) => { if (_isExtension) chrome.storage.onChanged.addListener(cb); }
  }
};

const chromeRuntime = {
  sendMessage: (msg) => {
    if (_isExtension && chrome.runtime) {
      try { chrome.runtime.sendMessage(msg); } catch(e) {}
    }
  }
};

const chromeNotifications = {
  create: (id, opts) => {
    if (_isExtension && chrome.notifications) chrome.notifications.create(id, opts);
  }
};
// ── END CHROME API GUARD ──────────────────────────────────────────────

// ═══════════════════════════════════════════════════════════════════════
// STUDYGUARD ENHANCED DASHBOARD - PROFESSIONAL EDITION
// Features: GSAP Animations, Heatmap, Advanced Charts, Smart Downloads
// ═══════════════════════════════════════════════════════════════════════

// Phase 2: switched from Node.js (port 3001) to PHP/XAMPP backend.
// Old value: "http://localhost:3001"
const BACKEND = "https://studyguard-backend-php.onrender.com";

// ═══════════════════════════════════════════════════════════════════════
// GSAP ANIMATIONS - INITIALIZE
// ═══════════════════════════════════════════════════════════════════════

function initGSAPAnimations() {
  if (typeof gsap === "undefined") {
    // Fallback: make everything visible immediately
    document.querySelectorAll(".metric-card, .chart-card, .nav-item").forEach(el => {
      el.style.opacity = "1";
      el.style.transform = "none";
    });
    return;
  }
  // Animate metric cards on load
  gsap.from(".metric-card", {
    duration: 0.6,
    y: 30,
    opacity: 0,
    stagger: 0.08,
    ease: "power3.out",
    delay: 0.2,
  });

  // Animate chart cards
  gsap.from(".chart-card", {
    duration: 0.8,
    y: 40,
    opacity: 0,
    stagger: 0.12,
    ease: "power3.out",
    delay: 0.5,
  });

  // Animate sidebar items
  gsap.from(".nav-item", {
    duration: 0.5,
    x: -20,
    opacity: 0,
    stagger: 0.06,
    ease: "power2.out",
  });

  // Pulse DLS card
  gsap.to(".dls-card", {
    duration: 2,
    boxShadow: "0 8px 40px rgba(99, 102, 241, 0.4)",
    repeat: -1,
    yoyo: true,
    ease: "sine.inOut",
  });

  // ── SAFETY NET: force visibility after 2 seconds in case animation stalls ──
  setTimeout(() => {
    document.querySelectorAll(".metric-card, .chart-card, .nav-item").forEach(el => {
      el.style.opacity = "1";
      el.style.transform = "none";
    });
  }, 2000);
}

// Animate number counting
function animateValue(element, start, end, duration = 1000) {
  if (typeof gsap === "undefined") {
    element.textContent = Math.round(end);
    return;
  }
  const obj = { value: start };
  gsap.to(obj, {
    duration: duration / 1000,
    value: end,
    ease: "power2.out",
    onUpdate: function () {
      element.textContent = Math.round(obj.value);
    },
  });
}

// ═══════════════════════════════════════════════════════════════════════
// CHART CONFIGURATIONS
// ═══════════════════════════════════════════════════════════════════════

const chartDefaults = {
  responsive: true,
  maintainAspectRatio: false,
  plugins: {
    legend: {
      display: false,
      labels: {
        color: getComputedStyle(document.documentElement).getPropertyValue(
          "--text-secondary",
        ),
        font: { size: 11, family: "Inter" },
      },
    },
    tooltip: {
      backgroundColor: "rgba(15, 20, 35, 0.95)",
      titleColor: "#f1f5f9",
      bodyColor: "#94a3b8",
      borderColor: "rgba(99, 102, 241, 0.3)",
      borderWidth: 1,
      padding: 12,
      displayColors: true,
      boxPadding: 6,
      cornerRadius: 8,
    },
  },
};

// ═══════════════════════════════════════════════════════════════════════
// CHART INSTANCES — declared globally, assigned inside initAllCharts()
// ═══════════════════════════════════════════════════════════════════════

let gauge = null;
let dlsChart = null;
let histChart = null;
let breakdownChart = null;
let trendChart = null;
let heatmapChart = null;
let radarChart = null;

// ═══════════════════════════════════════════════════════════════════════
// SAFE CHART INITIALIZATION — called from DOMContentLoaded
// ═══════════════════════════════════════════════════════════════════════

function initAllCharts() {
  try {
    // ── MINI GAUGE (SIDEBAR DLS) ──────────────────────────────────────
    const gCtx = document.getElementById("miniGauge").getContext("2d");
    gauge = new Chart(gCtx, {
      type: "doughnut",
      data: {
        datasets: [
          {
            data: [0, 100],
            backgroundColor: ["#6366f1", "rgba(255, 255, 255, 0.05)"],
            borderWidth: 0,
            circumference: 180,
            rotation: 270,
          },
        ],
      },
      options: {
        responsive: false,
        cutout: "75%",
        plugins: {
          legend: { display: false },
          tooltip: { enabled: false },
        },
      },
    });

    // ── DLS LINE CHART (Current Session Timeline) ─────────────────────
    const dlsCtx = document.getElementById("dlsChart").getContext("2d");
    dlsChart = new Chart(dlsCtx, {
      type: "line",
      data: {
        labels: [],
        datasets: [
          {
            label: "DLS Score",
            data: [],
            borderColor: "#6366f1",
            backgroundColor: (context) => {
              const ctx = context.chart.ctx;
              const gradient = ctx.createLinearGradient(0, 0, 0, 200);
              gradient.addColorStop(0, "rgba(99, 102, 241, 0.3)");
              gradient.addColorStop(1, "rgba(99, 102, 241, 0.01)");
              return gradient;
            },
            borderWidth: 3,
            pointRadius: 0,
            pointHoverRadius: 6,
            pointHoverBackgroundColor: "#6366f1",
            pointHoverBorderColor: "#fff",
            pointHoverBorderWidth: 2,
            fill: true,
            tension: 0.4,
          },
          {
            label: "Warning Threshold",
            data: [],
            borderColor: "#f59e0b",
            borderWidth: 2,
            borderDash: [6, 4],
            pointRadius: 0,
            fill: false,
          },
        ],
      },
      options: {
        ...chartDefaults,
        interaction: {
          intersect: false,
          mode: "index",
        },
        scales: {
          y: {
            min: 0,
            max: 1,
            grid: {
              color: "rgba(255, 255, 255, 0.03)",
              drawBorder: false,
            },
            ticks: {
              color: "#64748b",
              font: { size: 10, family: "JetBrains Mono" },
              callback: (v) => Math.round(v * 100) + "%",
            },
          },
          x: {
            grid: { display: false },
            ticks: {
              color: "#64748b",
              font: { size: 9, family: "JetBrains Mono" },
              maxTicksLimit: 10,
            },
          },
        },
      },
    });

    // ── HISTORY BAR CHART (Recent Sessions) ────────────────────────────
    const hCtx = document.getElementById("histChart").getContext("2d");
    histChart = new Chart(hCtx, {
      type: "bar",
      data: {
        labels: [],
        datasets: [
          {
            label: "Focus Score",
            data: [],
            backgroundColor: (context) => {
              const value = context.parsed?.y || 0;
              if (value >= 70) return "rgba(16, 185, 129, 0.8)";
              if (value >= 40) return "rgba(245, 158, 11, 0.8)";
              return "rgba(239, 68, 68, 0.8)";
            },
            borderRadius: 6,
            borderSkipped: false,
          },
        ],
      },
      options: {
        ...chartDefaults,
        scales: {
          y: {
            min: 0,
            max: 100,
            grid: {
              color: "rgba(255, 255, 255, 0.03)",
              drawBorder: false,
            },
            ticks: {
              color: "#64748b",
              font: { size: 10, family: "JetBrains Mono" },
            },
          },
          x: {
            grid: { display: false },
            ticks: {
              color: "#64748b",
              font: { size: 10, family: "Inter", weight: "600" },
            },
          },
        },
      },
    });

    // ── BREAKDOWN DOUGHNUT CHART ───────────────────────────────────────
    const bdCtx = document.getElementById("breakdownChart").getContext("2d");
    breakdownChart = new Chart(bdCtx, {
      type: "doughnut",
      data: {
        labels: [
          "App Swapping",
          "Tab Hopping",
          "Erratic Mouse/Scroll",
          "Idle/Other",
        ],
        datasets: [
          {
            data: [1, 1, 1, 1],
            backgroundColor: [
              "rgba(239, 68, 68, 0.8)",
              "rgba(245, 158, 11, 0.8)",
              "rgba(34, 211, 238, 0.8)",
              "rgba(100, 116, 139, 0.6)",
            ],
            borderWidth: 0,
            hoverOffset: 10,
          },
        ],
      },
      options: {
        ...chartDefaults,
        cutout: "65%",
        plugins: {
          ...chartDefaults.plugins,
          legend: {
            display: true,
            position: "right",
            labels: {
              color: "#94a3b8",
              font: { size: 11, family: "Inter" },
              boxWidth: 12,
              padding: 10,
              usePointStyle: true,
              pointStyle: "circle",
            },
          },
        },
      },
    });

    // ── 7-DAY FOCUS TREND CHART ───────────────────────────────────────
    const trendCtx = document.getElementById("trendChart").getContext("2d");
    trendChart = new Chart(trendCtx, {
      type: "line",
      data: {
        labels: [],
        datasets: [
          {
            label: "Average Focus Score",
            data: [],
            borderColor: "#10b981",
            backgroundColor: (context) => {
              const ctx = context.chart.ctx;
              const gradient = ctx.createLinearGradient(0, 0, 0, 200);
              gradient.addColorStop(0, "rgba(16, 185, 129, 0.3)");
              gradient.addColorStop(1, "rgba(16, 185, 129, 0.01)");
              return gradient;
            },
            borderWidth: 3,
            pointRadius: 4,
            pointBackgroundColor: "#10b981",
            pointBorderColor: "#fff",
            pointBorderWidth: 2,
            pointHoverRadius: 6,
            fill: true,
            tension: 0.4,
          },
        ],
      },
      options: {
        ...chartDefaults,
        scales: {
          y: {
            min: 0,
            max: 100,
            grid: {
              color: "rgba(255, 255, 255, 0.03)",
              drawBorder: false,
            },
            ticks: {
              color: "#64748b",
              font: { size: 10, family: "JetBrains Mono" },
            },
          },
          x: {
            grid: { display: false },
            ticks: {
              color: "#64748b",
              font: { size: 10, family: "Inter" },
            },
          },
        },
      },
    });

    // ── ACTIVITY HEATMAP (Hour × Day) ─────────────────────────────────
    const heatmapCtx = document.getElementById("heatmapChart").getContext("2d");
    heatmapChart = new Chart(heatmapCtx, {
      type: "matrix",
      data: {
        datasets: [
          {
            label: "Focus Level",
            data: [],
            backgroundColor(context) {
              const value = context.dataset.data[context.dataIndex]?.v || 0;
              const alpha = value / 100;
              if (value >= 70) return `rgba(16, 185, 129, ${alpha})`;
              if (value >= 40) return `rgba(245, 158, 11, ${alpha})`;
              return `rgba(239, 68, 68, ${alpha})`;
            },
            borderColor: "rgba(255, 255, 255, 0.1)",
            borderWidth: 1,
            width: ({ chart }) => (chart.chartArea || {}).width / 24 - 2,
            height: ({ chart }) => (chart.chartArea || {}).height / 7 - 2,
          },
        ],
      },
      options: {
        ...chartDefaults,
        plugins: {
          ...chartDefaults.plugins,
          legend: { display: false },
          tooltip: {
            ...chartDefaults.plugins.tooltip,
            callbacks: {
              title() {
                return "";
              },
              label(context) {
                const v = context.dataset.data[context.dataIndex];
                const days = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
                return `${days[v.y]} ${v.x}:00 - Focus: ${v.v}%`;
              },
            },
          },
        },
        scales: {
          x: {
            type: "linear",
            min: 0,
            max: 23,
            ticks: {
              stepSize: 3,
              color: "#64748b",
              font: { size: 9, family: "JetBrains Mono" },
              callback: (v) => v + ":00",
            },
            grid: { display: false },
          },
          y: {
            type: "linear",
            min: 0,
            max: 6,
            ticks: {
              stepSize: 1,
              color: "#64748b",
              font: { size: 10, family: "Inter" },
              callback: (v) => ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"][v],
            },
            grid: { display: false },
          },
        },
      },
    });

    // ── PERFORMANCE RADAR CHART ────────────────────────────────────────
    const radarCtx = document.getElementById("radarChart").getContext("2d");
    radarChart = new Chart(radarCtx, {
      type: "radar",
      data: {
        labels: [
          "Focus",
          "Patience",
          "Compliance",
          "Streak",
          "Low Distraction",
          "Consistency",
        ],
        datasets: [
          {
            label: "Current Session",
            data: [0, 0, 0, 0, 0, 0],
            borderColor: "#6366f1",
            backgroundColor: "rgba(99, 102, 241, 0.2)",
            borderWidth: 2,
            pointBackgroundColor: "#6366f1",
            pointBorderColor: "#fff",
            pointHoverBackgroundColor: "#fff",
            pointHoverBorderColor: "#6366f1",
            pointRadius: 4,
            pointHoverRadius: 6,
          },
        ],
      },
      options: {
        ...chartDefaults,
        scales: {
          r: {
            min: 0,
            max: 100,
            beginAtZero: true,
            grid: {
              color: "rgba(255, 255, 255, 0.05)",
            },
            angleLines: {
              color: "rgba(255, 255, 255, 0.05)",
            },
            ticks: {
              color: "#64748b",
              font: { size: 9 },
              backdropColor: "transparent",
              stepSize: 20,
            },
            pointLabels: {
              color: "#94a3b8",
              font: { size: 11, family: "Inter", weight: "600" },
            },
          },
        },
      },
    });

    console.log("[Dashboard] All 7 charts initialized successfully.");
  } catch (err) {
    console.error("[Dashboard] Chart initialization failed:", err);
    // Force visibility even if charts failed
    document.querySelectorAll(".metric-card, .chart-card, .nav-item").forEach(el => {
      el.style.opacity = "1";
      el.style.transform = "none";
    });
  }
}

// ═══════════════════════════════════════════════════════════════════════
// CONSTANTS & STATE
// ═══════════════════════════════════════════════════════════════════════

const TIER_INFO = [
  { cls: "tier-0", text: "✅ Focused" },
  { cls: "tier-1", text: "⚠️ Warning" },
  { cls: "tier-2", text: "📚 Research Mode" },
  { cls: "tier-3", text: "🚫 Blocked" },
];

const SIGNAL_NAMES = {
  tabSwitchFreq: "Tab Switch Frequency",
  idleDuration: "Idle Duration",
  scrollIrregularity: "Scroll Irregularity",
  keystrokeVariance: "Keystroke Variance",
  domainRevisitFreq: "Distracting Domains",
  timeOfDayWeight: "Time-of-Day Factor",
  appSwitchFreq: "App Switch Frequency",
  appSwitchDuration: "App Switch Duration",
  tabSwitchSpeed: "Tab Switch Speed",
  burstSwitchCount: "Burst Switching",
  scrollJerk: "Scroll Jerk",
  mouseVelocity: "Mouse Velocity",
};

let currentHistMetric = "focusScore";
let cachedSessions = [];
let currentLiveData = null;

function sigColor(v) {
  return v < 0.3 ? "#10b981" : v < 0.65 ? "#f59e0b" : "#ef4444";
}

// ═══════════════════════════════════════════════════════════════════════
// DASHBOARD UPDATE FUNCTIONS
// ═══════════════════════════════════════════════════════════════════════

function updateDashboard(data) {
  currentLiveData = data;
  const dls = data.currentDLS || 0;
  const pct = Math.round(dls * 100);

  // Update Gauge with Animation
  const col =
    dls < 0.5
      ? "#10b981"
      : dls < 0.65
        ? "#f59e0b"
        : dls < 0.78
          ? "#fb923c"
          : "#ef4444";
  if (gauge) {
    gauge.data.datasets[0].data = [pct, 100 - pct];
    gauge.data.datasets[0].backgroundColor[0] = col;
    gauge.update("none");
  }

  const dlsNumEl = document.getElementById("dlsNum");
  const oldPct = parseInt(dlsNumEl.textContent) || 0;
  animateValue(dlsNumEl, oldPct, pct);
  dlsNumEl.style.color = col;

  // Update Tier Badge
  const tier = data.currentTier || 0;
  const chip = document.getElementById("tierChip");
  chip.className = "tier-chip " + TIER_INFO[tier].cls;
  chip.textContent = TIER_INFO[tier].text;

  // Update Metric Cards with GSAP Animation
  updateMetricCard("focusScore", data.focusScore);
  updateMetricCard("patienceIdx", data.patienceIndex, "%");
  updateMetricCard("distrPct", data.distractionPercentage, "%");
  updateMetricCard("streak", data.longestStreak);
  updateMetricCard("interventions", data.interventionCount);
  updateMetricCard("complianceRate", data.complianceRate, "%");

  // Update DLS Line Chart
  if (dls !== undefined && dlsChart) {
    const t = new Date().toLocaleTimeString([], {
      hour: "2-digit",
      minute: "2-digit",
      second: "2-digit",
    });
    dlsChart.data.labels.push(t);
    dlsChart.data.datasets[0].data.push(dls);
    dlsChart.data.datasets[1].data.push(0.5);

    if (dlsChart.data.labels.length > 50) {
      dlsChart.data.labels.shift();
      dlsChart.data.datasets[0].data.shift();
      dlsChart.data.datasets[1].data.shift();
    }
    dlsChart.update("none");
  }

  // Update Signals
  if (data.features) {
    updateSignalsGrid(data.features);
    updateBreakdownChart(data.features);
  }

  // Update Radar Chart
  updateRadarChart(data);
}

function updateMetricCard(id, value, suffix = "") {
  const el = document.getElementById(id);
  if (!el) return;

  const oldVal = parseInt(el.textContent) || 0;
  const newVal = value ?? 0;

  if (suffix === "%") {
    animateValue(el, oldVal, newVal);
    el.textContent = newVal + suffix;
  } else if (typeof newVal === "number") {
    animateValue(el, oldVal, newVal);
  } else {
    el.textContent = value ?? "—";
  }
}

function updateSignalsGrid(features) {
  const grid = document.getElementById("signalsGrid");
  grid.innerHTML = Object.entries(features)
    .filter(([k]) => SIGNAL_NAMES[k])
    .map(
      ([k, v]) => `
      <div class="signal-card">
        <div class="signal-name">${SIGNAL_NAMES[k]}</div>
        <div class="signal-bar-bg">
          <div class="signal-bar" style="width:${Math.round(v * 100)}%; background:${sigColor(v)}"></div>
        </div>
        <div class="signal-val" style="color:${sigColor(v)}">${Math.round(v * 100)}%</div>
      </div>
    `,
    )
    .join("");
}

function updateBreakdownChart(features) {
  const appSwap =
    (features.appSwitchDuration || 0) + (features.appSwitchFreq || 0);
  const tabHop =
    (features.tabSwitchFreq || 0) +
    (features.tabSwitchSpeed || 0) +
    (features.burstSwitchCount || 0) +
    (features.domainRevisitFreq || 0);
  const mouseErr =
    (features.scrollIrregularity || 0) +
    (features.scrollJerk || 0) +
    (features.mouseVelocity || 0) +
    (features.keystrokeVariance || 0);
  const idleOth =
    (features.idleDuration || 0) + (features.timeOfDayWeight || 0);

  const total = appSwap + tabHop + mouseErr + idleOth;
  if (total > 0 && breakdownChart) {
    breakdownChart.data.datasets[0].data = [appSwap, tabHop, mouseErr, idleOth];
    breakdownChart.update("none");
  }
}

function updateRadarChart(data) {
  const focus = data.focusScore || 0;
  const patience = data.patienceIndex || 0;
  const compliance = data.complianceRate || 0;
  const streak = Math.min((data.longestStreak || 0) * 2, 100); // Scale streak to 0-100
  const lowDistr = 100 - (data.distractionPercentage || 0);
  const consistency = calculateConsistency(cachedSessions);

  if (radarChart) {
    radarChart.data.datasets[0].data = [
      focus,
      patience,
      compliance,
      streak,
      lowDistr,
      consistency,
    ];
    radarChart.update("smooth");
  }
}

function calculateConsistency(sessions) {
  if (!sessions || sessions.length < 2) return 0;
  const last5 = sessions.slice(-5);
  const scores = last5.map((s) => s.focusScore || 0);
  const avg = scores.reduce((a, b) => a + b, 0) / scores.length;
  const variance =
    scores.reduce((sum, score) => sum + Math.pow(score - avg, 2), 0) /
    scores.length;
  const stdDev = Math.sqrt(variance);
  return Math.max(0, 100 - stdDev);
}

// ═══════════════════════════════════════════════════════════════════════
// SESSION HISTORY FUNCTIONS
// ═══════════════════════════════════════════════════════════════════════

function updateHistory(sessions) {
  if (!sessions?.length) return;
  cachedSessions = sessions;

  // Update History Bar Chart
  updateHistoryChart(sessions);

  // Update 7-Day Trend
  updateTrendChart(sessions);

  // Update Heatmap
  updateHeatmap(sessions);

  // Update History Table
  updateHistoryTable(sessions);
}

function updateHistoryChart(sessions) {
  const last8 = sessions.slice(-8);
  if (!histChart) return;
  histChart.data.labels = last8.map(
    (_, i) => `S${sessions.length - last8.length + i + 1}`,
  );
  histChart.data.datasets[0].data = last8.map((s) => s[currentHistMetric] || 0);
  histChart.data.datasets[0].label = currentHistMetric;

  const maxVal =
    currentHistMetric === "longestStreak"
      ? Math.max(...last8.map((s) => s.longestStreak || 0), 10)
      : 100;
  histChart.options.scales.y.max = maxVal;
  histChart.update("none");
}

function updateTrendChart(sessions) {
  const last7Days = getLast7DaysData(sessions);
  if (!trendChart) return;
  trendChart.data.labels = last7Days.map((d) => d.label);
  trendChart.data.datasets[0].data = last7Days.map((d) => d.avgFocus);
  trendChart.update("smooth");
}

function getLast7DaysData(sessions) {
  const today = new Date();
  const days = [];

  for (let i = 6; i >= 0; i--) {
    const date = new Date(today);
    date.setDate(date.getDate() - i);
    const dateStr = date.toDateString();

    const daySessions = sessions.filter((s) => {
      const sessionDate = new Date(s.sessionId);
      return sessionDate.toDateString() === dateStr;
    });

    const avgFocus =
      daySessions.length > 0
        ? daySessions.reduce((sum, s) => sum + (s.focusScore || 0), 0) /
          daySessions.length
        : 0;

    days.push({
      label: date.toLocaleDateString("en-US", { weekday: "short" }),
      avgFocus: Math.round(avgFocus),
    });
  }

  return days;
}

function updateHeatmap(sessions) {
  const heatmapData = generateHeatmapData(sessions);
  if (!heatmapChart) return;
  heatmapChart.data.datasets[0].data = heatmapData;
  heatmapChart.update("none");
}

function generateHeatmapData(sessions) {
  const data = [];
  const hourlyFocus = {};

  // Initialize all hour×day combinations
  for (let day = 0; day < 7; day++) {
    for (let hour = 0; hour < 24; hour++) {
      hourlyFocus[`${day}-${hour}`] = [];
    }
  }

  // Aggregate session data
  sessions.slice(-50).forEach((session) => {
    if (!session.sessionId) return;
    const date = new Date(session.sessionId);
    const day = date.getDay();
    const hour = date.getHours();
    const key = `${day}-${hour}`;
    hourlyFocus[key].push(session.focusScore || 0);
  });

  // Calculate averages and create data points
  for (let day = 0; day < 7; day++) {
    for (let hour = 0; hour < 24; hour++) {
      const key = `${day}-${hour}`;
      const values = hourlyFocus[key];
      const avgFocus =
        values.length > 0
          ? values.reduce((a, b) => a + b, 0) / values.length
          : 0;

      data.push({ x: hour, y: day, v: Math.round(avgFocus) });
    }
  }

  return data;
}

function updateHistoryTable(sessions) {
  const tbody = document.getElementById("historyBody");
  tbody.innerHTML = [...sessions]
    .reverse()
    .slice(0, 30)
    .map((s, i) => {
      const dt = s.sessionId ? new Date(s.sessionId).toLocaleString() : "—";
      const score = s.focusScore ?? "—";
      const color =
        score >= 70 ? "#10b981" : score >= 40 ? "#f59e0b" : "#ef4444";
      return `
      <tr>
        <td>${sessions.length - i}</td>
        <td>${dt}</td>
        <td>${s.sessionDuration ?? "—"} min</td>
        <td style="color:${color}; font-weight:700">${score}</td>
        <td>${s.distractionPct ?? "—"}%</td>
        <td>${s.patienceIndex ?? "—"}%</td>
        <td>${s.longestStreak ?? "—"} min</td>
        <td>${s.interventionCount ?? "—"}</td>
        <td>${s.complianceRate != null ? s.complianceRate + "%" : "—"}</td>
      </tr>
    `;
    })
    .join("");
}

// ═══════════════════════════════════════════════════════════════════════
// BACKEND STATUS
// ═══════════════════════════════════════════════════════════════════════

let backendOnline = false;

async function checkBackend() {
  try {
    const res = await fetch(`${BACKEND}/api/status`, {
      signal: AbortSignal.timeout(2000),
    });
    const data = await res.json();
    backendOnline = true;

    document.getElementById("backendBadge").className =
      "backend-status backend-online";
    document.getElementById("backendBadge").textContent = "✅ Backend: Online";
    document.getElementById("serverStatus").textContent = "🟢 Online";
    document.getElementById("dbSessions").textContent =
      data.totalSessions ?? "—";
    document.getElementById("dbSnapshots").textContent =
      data.totalSnapshots ?? "—";
    document.getElementById("lastSync").textContent =
      new Date().toLocaleTimeString();
  } catch {
    backendOnline = false;
    document.getElementById("backendBadge").className =
      "backend-status backend-offline";
    document.getElementById("backendBadge").textContent = "⚠️ Backend: Offline";
    document.getElementById("serverStatus").textContent = "🔴 Offline";
  }
}

async function fetchWeights() {
  try {
    const res = await fetch(`${BACKEND}/api/model/weights`);
    const { weights } = await res.json();
    displayWeights(weights);
  } catch {
    const { modelWeights } = await chromeStorage.get("modelWeights");
    displayWeights(modelWeights || {});
  }
}

function displayWeights(weights) {
  const el = document.getElementById("weightsDisplay");
  if (Object.keys(weights).length === 0) {
    el.innerHTML =
      '<div style="color:var(--text-muted);font-size:13px">No weights available</div>';
    return;
  }

  el.innerHTML = Object.entries(weights)
    .map(
      ([k, v]) => `
    <div class="stat-row">
      <span class="k">${k}</span>
      <span class="v">${(v * 100).toFixed(1)}%</span>
    </div>
  `,
    )
    .join("");
}


// ═══════════════════════════════════════════════════════════════════════
// DATA LOADING
// ═══════════════════════════════════════════════════════════════════════

async function loadAll() {
  const { liveData, sessionHistory } = await chromeStorage.get([
    "liveData",
    "sessionHistory",
  ]);
  if (liveData) updateDashboard(liveData);
  if (sessionHistory) updateHistory(sessionHistory);
}


// ═══════════════════════════════════════════════════════════════════════
// EXPORT FUNCTIONS
// ═══════════════════════════════════════════════════════════════════════

// 1. Export All Sessions CSV (existing functionality)
function exportAllSessionsCSV() {
  if (!cachedSessions || !cachedSessions.length) {
    alert("No session history available to export.");
    return;
  }

  const headers =
    "Session ID,Date,Duration (min),Focus Score,Distraction %,Patience %,Longest Streak (min),Interventions,Compliance Rate %\n";
  const rows = cachedSessions
    .map((s) => {
      const dt = s.sessionId
        ? new Date(s.sessionId).toLocaleString().replace(/,/g, "")
        : "—";
      return `${s.sessionId || ""},${dt},${s.sessionDuration || 0},${s.focusScore || 0},${s.distractionPct || 0},${s.patienceIndex || 0},${s.longestStreak || 0},${s.interventionCount || 0},${s.complianceRate || 0}`;
    })
    .join("\n");

  downloadFile(
    headers + rows,
    `StudyGuard_AllSessions_${Date.now()}.csv`,
    "text/csv",
  );
}

// 2. Download Current Session JSON
function downloadCurrentSessionJSON() {
  if (!currentLiveData) {
    alert("No current session data available.");
    return;
  }

  const data = {
    sessionId: Date.now(),
    timestamp: new Date().toISOString(),
    metrics: {
      currentDLS: currentLiveData.currentDLS,
      focusScore: currentLiveData.focusScore,
      patienceIndex: currentLiveData.patienceIndex,
      distractionPercentage: currentLiveData.distractionPercentage,
      longestStreak: currentLiveData.longestStreak,
      interventionCount: currentLiveData.interventionCount,
      complianceRate: currentLiveData.complianceRate,
      currentTier: currentLiveData.currentTier,
    },
    features: currentLiveData.features || {},
  };

  const json = JSON.stringify(data, null, 2);
  downloadFile(
    json,
    `StudyGuard_CurrentSession_${Date.now()}.json`,
    "application/json",
  );
}

// 3. Download Current Session Summary PDF
async function downloadCurrentSessionSummaryPDF() {
  if (!currentLiveData) {
    alert("No current session data available.");
    return;
  }

  const { jsPDF } = window.jspdf;
  const pdf = new jsPDF("p", "mm", "a4");

  // Header
  pdf.setFillColor(99, 102, 241);
  pdf.rect(0, 0, 210, 40, "F");
  pdf.setTextColor(255, 255, 255);
  pdf.setFontSize(24);
  pdf.setFont(undefined, "bold");
  pdf.text("StudyGuard", 15, 20);
  pdf.setFontSize(14);
  pdf.setFont(undefined, "normal");
  pdf.text("Current Session Summary", 15, 30);

  // Timestamp
  pdf.setFontSize(10);
  pdf.text(new Date().toLocaleString(), 15, 36);

  // Metrics
  pdf.setTextColor(0, 0, 0);
  pdf.setFontSize(16);
  pdf.setFont(undefined, "bold");
  pdf.text("Session Metrics", 15, 55);

  const metrics = [
    ["Focus Score", currentLiveData.focusScore + "/100"],
    ["Patience Index", currentLiveData.patienceIndex + "%"],
    ["Distraction %", currentLiveData.distractionPercentage + "%"],
    ["Focus Streak", currentLiveData.longestStreak + " min"],
    ["Interventions", currentLiveData.interventionCount],
    ["Compliance Rate", currentLiveData.complianceRate + "%"],
    ["Current DLS", Math.round((currentLiveData.currentDLS || 0) * 100) + "%"],
  ];

  let y = 65;
  pdf.setFontSize(11);
  pdf.setFont(undefined, "normal");

  metrics.forEach(([label, value]) => {
    pdf.text(label + ":", 15, y);
    pdf.setFont(undefined, "bold");
    pdf.text(String(value), 70, y);
    pdf.setFont(undefined, "normal");
    y += 8;
  });

  // Add charts
  y = 130;
  pdf.setFontSize(16);
  pdf.setFont(undefined, "bold");
  pdf.text("Visual Analytics", 15, y);

  try {
    // Capture DLS chart
    const dlsCanvas = await html2canvas(document.getElementById("dlsChart"));
    const dlsImg = dlsCanvas.toDataURL("image/png");
    pdf.addImage(dlsImg, "PNG", 15, y + 5, 90, 50);

    // Capture breakdown chart
    const breakdownCanvas = await html2canvas(
      document.getElementById("breakdownChart"),
    );
    const breakdownImg = breakdownCanvas.toDataURL("image/png");
    pdf.addImage(breakdownImg, "PNG", 110, y + 5, 90, 50);
  } catch (err) {
    console.error("Error capturing charts:", err);
  }

  pdf.save(`StudyGuard_CurrentSession_${Date.now()}.pdf`);
}

// 4. Download Full Report PDF
async function downloadFullReportPDF() {
  if (!cachedSessions || cachedSessions.length === 0) {
    alert("No session history available for full report.");
    return;
  }

  const { jsPDF } = window.jspdf;
  const pdf = new jsPDF("p", "mm", "a4");

  // Page 1: Cover & Summary
  pdf.setFillColor(99, 102, 241);
  pdf.rect(0, 0, 210, 297, "F");

  pdf.setTextColor(255, 255, 255);
  pdf.setFontSize(36);
  pdf.setFont(undefined, "bold");
  pdf.text("StudyGuard", 105, 100, { align: "center" });

  pdf.setFontSize(20);
  pdf.setFont(undefined, "normal");
  pdf.text("Full Analytics Report", 105, 115, { align: "center" });

  pdf.setFontSize(12);
  pdf.text(new Date().toLocaleDateString(), 105, 130, { align: "center" });

  pdf.setFontSize(14);
  pdf.text(`Total Sessions: ${cachedSessions.length}`, 105, 150, {
    align: "center",
  });

  // Page 2: Current Session
  if (currentLiveData) {
    pdf.addPage();
    pdf.setTextColor(0, 0, 0);
    pdf.setFontSize(20);
    pdf.setFont(undefined, "bold");
    pdf.text("Current Session Overview", 15, 20);

    // Add current session charts
    try {
      const charts = ["dlsChart", "breakdownChart", "radarChart"];
      let y = 30;

      for (const chartId of charts) {
        const canvas = await html2canvas(document.getElementById(chartId));
        const img = canvas.toDataURL("image/png");
        pdf.addImage(img, "PNG", 15, y, 180, 70);
        y += 80;
      }
    } catch (err) {
      console.error("Error capturing charts:", err);
    }
  }

  // Page 3: Historical Trends
  pdf.addPage();
  pdf.setFontSize(20);
  pdf.setFont(undefined, "bold");
  pdf.text("Historical Trends", 15, 20);

  try {
    const trendCanvas = await html2canvas(
      document.getElementById("trendChart"),
    );
    const trendImg = trendCanvas.toDataURL("image/png");
    pdf.addImage(trendImg, "PNG", 15, 30, 180, 80);

    const heatmapCanvas = await html2canvas(
      document.getElementById("heatmapChart"),
    );
    const heatmapImg = heatmapCanvas.toDataURL("image/png");
    pdf.addImage(heatmapImg, "PNG", 15, 120, 180, 80);
  } catch (err) {
    console.error("Error capturing trend charts:", err);
  }

  // Page 4: Session History Table
  pdf.addPage();
  pdf.setFontSize(20);
  pdf.setFont(undefined, "bold");
  pdf.text("Recent Sessions", 15, 20);

  const recentSessions = cachedSessions.slice(-10).reverse();
  let y = 35;
  pdf.setFontSize(9);
  pdf.setFont(undefined, "normal");

  recentSessions.forEach((session, i) => {
    const date = session.sessionId
      ? new Date(session.sessionId).toLocaleDateString()
      : "—";
    pdf.text(
      `${i + 1}. ${date} | Focus: ${session.focusScore || "—"} | Distraction: ${session.distractionPct || "—"}%`,
      15,
      y,
    );
    y += 6;
  });

  pdf.save(`StudyGuard_FullReport_${Date.now()}.pdf`);
}

// Helper function to download files
function downloadFile(content, filename, mimeType) {
  const blob = new Blob([content], { type: mimeType });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);
}

// ═══════════════════════════════════════════════════════════════════════
// INITIALIZATION
// ═══════════════════════════════════════════════════════════════════════

document.addEventListener("DOMContentLoaded", () => {

  // ── Step 1: Create all charts safely ────────────────────────────────
  initAllCharts();

  // ── Step 2: Run GSAP reveal animations ──────────────────────────────
  if (typeof initGSAPAnimations === "function") initGSAPAnimations();

  // ── Step 3: Load data & start polling ───────────────────────────────
  loadAll();
  setInterval(loadAll, 5000);
  checkBackend();
  setInterval(checkBackend, 15000);

  // Navigation Logic
  const navItems = document.querySelectorAll(".nav-item");
  const pages = document.querySelectorAll(".page");

  navItems.forEach((item) => {
    item.addEventListener("click", () => {
      if (!item.dataset.page) return;

      navItems.forEach((n) => n.classList.remove("active"));
      item.classList.add("active");

      const targetPageId = "page-" + item.dataset.page;
      pages.forEach((p) => p.classList.remove("active"));
      const targetPage = document.getElementById(targetPageId);
      if (targetPage) {
        targetPage.classList.add("active");
      }

      // Load backend data when switching to backend page
      if (item.dataset.page === "backend") {
        checkBackend();
        fetchWeights();
      }
    });
  });

  // Load Initial Data
  chromeStorage.get(["liveData", "swState", "userTheme"]).then((res) => {
    if (res.liveData) {
      updateDashboard(res.liveData);
    }
    if (res.swState && res.swState.history) {
      updateHistory(res.swState.history);
    }
    
    // Set theme
    const themeBtn = document.getElementById("themeToggleBtn");
    if (res.userTheme === "light") {
      document.documentElement.setAttribute("data-theme", "light");
      if (themeBtn) themeBtn.innerHTML = "🌙 Night";
    }
  });

  // Listen for Live Updates
  chromeStorage.onChanged.addListener((changes) => {
    if (changes.liveData && changes.liveData.newValue) {
      updateDashboard(changes.liveData.newValue);
    }
    if (changes.swState && changes.swState.newValue && changes.swState.newValue.history) {
      updateHistory(changes.swState.newValue.history);
    }
    if (changes.userTheme) {
      const themeBtn = document.getElementById("themeToggleBtn");
      if (changes.userTheme.newValue === "light") {
        document.documentElement.setAttribute("data-theme", "light");
        if (themeBtn) themeBtn.innerHTML = "🌙 Night";
      } else {
        document.documentElement.removeAttribute("data-theme");
        if (themeBtn) themeBtn.innerHTML = "🌞 Day";
      }
    }
  });

  // Theme Toggle
  const themeBtn = document.getElementById("themeToggleBtn");
  if (themeBtn) {
    themeBtn.addEventListener("click", () => {
      const isLight = document.documentElement.getAttribute("data-theme") === "light";
      if (isLight) {
        document.documentElement.removeAttribute("data-theme");
        themeBtn.innerHTML = "🌞 Day";
        chromeStorage.set({ userTheme: "dark" });
      } else {
        document.documentElement.setAttribute("data-theme", "light");
        themeBtn.innerHTML = "🌙 Night";
        chromeStorage.set({ userTheme: "light" });
      }
    });
  }

  // Metric Toggle
  const metricBtns = document.querySelectorAll(".metric-btn");
  metricBtns.forEach((btn) => {
    btn.addEventListener("click", (e) => {
      metricBtns.forEach((b) => b.classList.remove("active"));
      e.target.classList.add("active");
      currentHistMetric = e.target.dataset.metric;
      if (cachedSessions && cachedSessions.length) {
        updateHistoryChart(cachedSessions);
      }
    });
  });

  // ── BUTTON ACTIONS ─────────────────────────────────────────────
  document.getElementById("newSessionBtn")?.addEventListener("click", async () => {
    if (confirm("Start a new session? Current session data will be saved.")) {
      chromeRuntime.sendMessage({ type: "RESET_SESSION" });
      await chromeStorage.remove("liveData");
      if (dlsChart) {
        dlsChart.data.labels = [];
        dlsChart.data.datasets.forEach((d) => (d.data = []));
        dlsChart.update();
      }
      loadAll();
    }
  });

  document.getElementById("forceNotifBtn")?.addEventListener("click", () => {
    chromeNotifications.create("test_" + Date.now(), {
      type: "basic",
      iconUrl: "../icons/icon48.png",
      title: "🔔 Test Notification",
      message: "StudyGuard notifications are working!",
    });
  });

  document.getElementById("clearDataBtn")?.addEventListener("click", async () => {
    if (confirm("Delete ALL session history? This cannot be undone.")) {
      await chromeStorage.clear();
      location.reload();
    }
  });

  document.getElementById("exportCsvBtn")?.addEventListener("click", () => {
    exportAllSessionsCSV();
  });

  document.getElementById("testBackendBtn")?.addEventListener("click", checkBackend);

  document.getElementById("forceSyncBtn")?.addEventListener("click", () => {
    chromeRuntime.sendMessage({ type: "FORCE_SYNC" });
    setTimeout(checkBackend, 1500);
  });

  document.getElementById("fetchWeightsBtn")?.addEventListener("click", fetchWeights);

  // ── DOWNLOAD DROPDOWN ──────────────────────────────────────────
  const downloadDropdown = document.getElementById("downloadDropdown");
  if (downloadDropdown) {
    const dropdownToggle = downloadDropdown.querySelector(".dropdown-toggle");

    dropdownToggle?.addEventListener("click", (e) => {
      e.stopPropagation();
      downloadDropdown.classList.toggle("active");

      if (downloadDropdown.classList.contains("active") && typeof gsap !== "undefined") {
        gsap.from(".dropdown-menu", {
          duration: 0.3,
          opacity: 0,
          y: -10,
          ease: "power2.out",
        });
      }
    });

    document.addEventListener("click", (e) => {
      if (!e.target.closest('.dropdown')) {
        downloadDropdown.classList.remove("active");
      }
    });

    downloadDropdown.querySelectorAll(".dropdown-item").forEach((item) => {
      item.addEventListener("click", async (e) => {
        e.stopPropagation();
        downloadDropdown.classList.remove("active");

        switch (item.dataset.action) {
          case "current-summary":
            await downloadCurrentSessionSummaryPDF();
            break;
          case "current-json":
            downloadCurrentSessionJSON();
            break;
          case "all-csv":
            exportAllSessionsCSV();
            break;
          case "full-report":
            await downloadFullReportPDF();
            break;
        }
      });
    });
  }

  // Downloads Map (correct function names)
  const downloads = {
    "downloadCsvBtn": exportAllSessionsCSV,
    "downloadJsonBtn": downloadCurrentSessionJSON,
    "downloadPdfBtn": downloadCurrentSessionSummaryPDF,
    "downloadFullPdfBtn": downloadFullReportPDF,
  };

  Object.keys(downloads).forEach(id => {
    const btn = document.getElementById(id);
    if (btn && downloads[id]) {
      btn.addEventListener("click", downloads[id]);
    }
  });
});

// ══════════════════════════════════════════════════════════════════
// ██  DASHBOARD USER IDENTITY DISPLAY                           ██
// ══════════════════════════════════════════════════════════════════

function renderDashboardUser(user) {
  const area = document.getElementById("dashboard-user-area");
  if (!area) return;

  if (user) {
    const initial = (user.username || "U").charAt(0).toUpperCase();
    const roleBadge = user.role === "admin"
      ? "🔑 Admin"
      : user.role === "researcher"
        ? "🔬 Researcher"
        : "👤 User";

    area.innerHTML = `
      <div style="display:flex;align-items:center;gap:8px;
                  padding:5px 12px 5px 5px;border-radius:8px;
                  background:rgba(99,102,241,0.12);border:1px solid rgba(99,102,241,0.25);">
        <div style="width:28px;height:28px;border-radius:7px;
                    background:linear-gradient(135deg,#6366f1 0%,#22d3ee 100%);
                    display:flex;align-items:center;justify-content:center;
                    font-size:13px;font-weight:700;color:#fff;">${initial}</div>
        <div style="display:flex;flex-direction:column;gap:1px;">
          <span style="font-size:12px;font-weight:600;color:var(--text-primary);
                       max-width:100px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;">${user.username}</span>
          <span style="font-size:9px;font-weight:600;color:var(--text-muted);
                       text-transform:uppercase;letter-spacing:0.5px;">${roleBadge}</span>
        </div>
      </div>`;
  } else {
    area.innerHTML = `
      <div style="font-size:11px;color:var(--text-muted);padding:6px 10px;
                  border:1px solid var(--glass-border);border-radius:8px;
                  display:flex; align-items:center; gap:6px;">
        <div class="loading-spinner" style="width:10px;height:10px;border-width:2px;"></div>
        Authenticating...
      </div>`;
  }
}

// Load on init
chromeStorage.get(["authToken", "authUser"]).then(({ authToken, authUser }) => {
  renderDashboardUser((authToken && authUser) ? authUser : null);
});

// Live sync
chromeStorage.onChanged.addListener((changes, area) => {
  if (area !== "local") return;
  if (changes.authToken || changes.authUser) {
    chromeStorage.get(["authToken", "authUser"]).then(({ authToken, authUser }) => {
      renderDashboardUser((authToken && authUser) ? authUser : null);
    });
  }
});
