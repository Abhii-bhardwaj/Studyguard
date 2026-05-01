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

🚀 Installation Guide
Since the backend and database are fully deployed in the cloud and the ML model runs directly in your browser, you don't need to set up any local servers to use this extension.

Just follow these simple steps to install it directly into Chrome:

Step 1: Download the Code

Clone this repository to your local machine using Git.
(Alternatively, you can click on the Code button and select Download ZIP, then extract it).

Step 2: Open Chrome Extensions Page

Open Google Chrome.
In the URL bar, type the following and hit Enter:
text
chrome://extensions/
Step 3: Enable Developer Mode

Look at the top-right corner of the Extensions page.
Toggle the Developer mode switch to ON.
Step 4: Load the Extension

Click on the Load unpacked button that appears in the top-left corner.
A file browser window will open. Navigate to the folder where you cloned/extracted this project.
Select the extension folder and click "Select Folder".
Step 5: You're All Set! 🎉

The StudyGuard extension should now appear in your list of installed extensions.
Pin the extension to your Chrome toolbar for easy access.
Click on the extension icon to sign in and start using it right away!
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
