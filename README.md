# 🧠 Distraction-Aware Study Browser Extension (StudyGuard)

## 📌 Overview

The **Distraction-Aware Study Browser Extension** is a production-grade, AI-powered productivity tool designed to help students maintain focus while studying online. 

Instead of relying on simple URL blacklists, the system monitors behavioral signals in real time to deduce cognitive distraction. Using an embedded Machine Learning model, the system calculates an EMA-smoothed **Distraction Level Score (DLS)** and dynamically applies interventions.

### Monitored Signals (21-Feature System):
The extension tracks **13 raw signals** and computes **8 derived behavioral features** in real-time, including:
- **Raw**: Tab switching frequency/speed, Inactive duration, App switching (away from Chrome), Keystroke variance, Scroll irregularity, etc.
- **Derived**: Behavioral Intensity, Focus Escape Ratio, Distraction Momentum, Switch Burst Intensity, Input Chaos Score.

---

## 🏗 System Architecture

The complete system spans the browser, an embedded AI engine, and a centralized backend.

1️⃣ **Chrome Extension (Signal Acquisition)**
- Manifest V3 Service Workers collect and extract behavioral features continuously.
- Implements a **Resilient API Layer** with exponential backoff and offline queueing (`chrome.storage.local`) to guarantee zero data loss even during network drops.
- **Zero-Click Authentication** silently authenticates users in the background using Chrome's native Identity API.

2️⃣ **Machine Learning Engine (Client-Side ONNX)**
- Distraction feature vectors (21 features) are passed to an embedded `onnxruntime-web` engine.
- A pre-trained **XGBoost Classifier** computes a DLS score locally without sending raw keystroke/mouse data over the network.
- Features **EMA (Exponential Moving Average) Smoothing** and Spike Protection to ensure stable, reliable scores.

3️⃣ **Live PHP REST API & MySQL Backend**
- Deployed on **Render** (`https://studyguard-backend-php.onrender.com/`).
- Behavioral snapshots and session statistics sync automatically.
- Stores historical study data and exports datasets for continuous ML retraining loops.

4️⃣ **Adaptive Intervention Engine**
- **Tier 1 (Warning):** Non-intrusive desktop notifications alerting the user of their behavior.
- **Tier 2 (Deep Focus):** Activates restrictive dynamic blocking rules.
- **Tier 3 (Block Page):** Explicit redirection from distracting sites.

---

## 🧰 Tech Stack

**Frontend & Extension**
- Chrome Extension Manifest V3 (Service Workers, Content Scripts)
- HTML5, Vanilla JavaScript, CSS3
- Chart.js & GSAP (for interactive analytics dashboards)

**Machine Learning**
- Python, **XGBoost**, scikit-learn
- Feature Engineering (`feature_engineering.py`)
- ONNX (Open Neural Network Exchange) via `onnxmltools` & `skl2onnx`
- `onnxruntime-web` (In-browser inference)

**Backend & Infrastructure**
- **Render** (Cloud Hosting via Docker)
- PHP 8+ (PDO, strict prepared statements)
- MySQL (Relational schema, indexing)

---

## 👑 Team & Credits

**Lead Developer & System Architect:**
* **Abhishek Bhardwaj** — *Architected and developed the core Machine Learning pipeline, Manifest V3 Extension Service Workers, Full-Stack PHP Backend REST API integration, and overall system orchestration.*

**Additional Contributors:**
* **Aman Saxena** 
* **Abhijeet Singh** 
* **Vipin Kushawah** 

**Institution:** Lovely Professional University | 2026

---

## 📁 Project Structure

```text
studyguard/
├── extension/               ← Chrome Extension (Load unpacked in Chrome)
│   ├── background.js        ← State management, feature extraction, API Layer & ML execution
│   ├── dashboard/           ← GSAP-animated analytics dashboard
│   ├── models/              ← ONNX model files & runtime
│   └── rules/               ← declarativeNetRequest blocking rules

```
*(Note: The PHP backend repository is managed and deployed separately on Render)*

---

## ⚙️ Installation & Setup Guide

### Step 1: Load the Extension into Chrome
The extension is pre-configured to communicate securely with the live Render backend. No local server setup is required for the backend.
1. Open Google Chrome and go to `chrome://extensions/`.
2. Enable **Developer Mode** using the toggle in the top right corner.
3. Click the **"Load unpacked"** button in the top left.
4. Select the `extension/` folder from this repository.
5. Click the puzzle piece icon in Chrome's toolbar and pin the **StudyGuard** icon.

### Step 2: Run and Test
- The extension uses **Zero-Click Auth** and will authenticate you automatically in the background.
- Click the extension icon to open the study sidebar and start monitoring your focus.
- Click **"Dashboard"** inside the sidebar to view your real-time GSAP-animated analytics.
- Verify connectivity: Check the top right of the Dashboard for a green badge saying **✅ Backend: Online**. 
- Your study behavior is now being scored locally by the 21-feature XGBoost model, and session snapshots are syncing to the cloud backend every 60 seconds (with offline fallback capability)!

---

## 👥 Detailed Responsibilities

| Subsystem | Developer | Scope of Work |
|-----------|-----------|---------------|
| **Core AI & ML Pipeline** | **Abhishek Bhardwaj** | Designed feature extraction logic, synthetic data generation, XGBoost model training, and ONNX export via Python. |
| **Extension Engine** | **Abhishek Bhardwaj** | Engineered the Manifest V3 background service workers, Resilient API layer, zero-click auth, and ONNX inference logic inside the browser. |
| **Full Stack Integration**| **Abhishek Bhardwaj** | Developed the PHP backend, created the database schema, wrote the complete REST API for session tracking, and handled cloud deployment on Render. |
| **Content Scripts** | **Aman Saxena** | Supported integration of content JS listeners for DOM scrolling and DOM keystroke extraction. |
| **UI/UX & Modals** | **Abhijeet Singh** | Contributed to the CSS design of the block pages and basic side-panel templates. |
| **Backend Support** | **Vipin Kushawah** | Assisted with MySQL environment testing and basic XAMPP environment evaluations. |

---

## 📊 DLS Score Thresholds (EMA Smoothed)

| Range | State | Intervention |
|-------|-------|--------------|
| **0.00 – 0.27** | 🟢 Focused | Normal operation. |
| **0.28 – 0.47** | 🟡 Tier 1 | Smart Notifications pointing out specific distracting habits. |
| **0.48 – 0.64** | 🟠 Tier 2 | High distraction alert. Recommendation to enter Deep Focus mode. |
| **0.65+** | 🔴 Tier 3 | Critical distraction. Active redirection of distracting tabs to cooldown block pages. |
