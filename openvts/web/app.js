import { Avatar2DRenderer, classifyLayerFromFilename, createDefaultRigConfig } from "/avatar2d.js";
import { Avatar3DRenderer } from "/avatar3d.js";
import { Live2DRenderer } from "/live2d.js";
import { MicLipSyncTracker, WebcamFaceTracker } from "/trackers.js";

const EXPRESSIONS = [
  { id: "neutral", label: "Neutral", key: "1" },
  { id: "happy", label: "Happy", key: "2" },
  { id: "wink", label: "Wink", key: "3" },
  { id: "surprised", label: "Surprised", key: "4" },
  { id: "angry", label: "Angry", key: "5" },
  { id: "blush", label: "Blush", key: "6" },
  { id: "starry", label: "Starry Eyes", key: "7" },
  { id: "cat", label: "Cat :3", key: "8" },
];

const INSPECT_SHAPES = [
  "jawOpen",
  "eyeBlinkLeft",
  "eyeBlinkRight",
  "mouthSmileLeft",
  "mouthSmileRight",
  "browInnerUp",
  "mouthPucker",
  "cheekPuff",
];

const TRACKER_LABELS = {
  vts_ios: { title: "VTube Studio iOS / MeowFace", desc: "UDP JSON" },
  ifacialmocap: { title: "iFacialMocap / Facemotion3D", desc: "UDP ARKit" },
  openseeface: { title: "OpenSeeFace (PC/Webcam)", desc: "UDP Binary" },
  vmc: { title: "VMC Protocol (OSC)", desc: "UDP OSC" },
  livelink: { title: "Live Link Face / Alt", desc: "UDP Stream" },
};

const stage2d = document.getElementById("stage2d");
const stage3d = document.getElementById("stage3d");
const stageLive2d = document.getElementById("stage-live2d");
const stageContainer = document.getElementById("stage-container");
const renderer2d = new Avatar2DRenderer(stage2d);
const renderer3d = new Avatar3DRenderer(stage3d);
const rendererLive2d = new Live2DRenderer(stageLive2d);
const micTracker = new MicLipSyncTracker();
const webcamTracker = new WebcamFaceTracker();

let avatarMode = "2d"; // "2d" | "3d" | "live2d"
let latestFrame = null;
let uiHidden = false;
let ws = null;
let selectedTarget = { kind: "part", id: "face" };
let trackerCardEls = {};

const params = new URLSearchParams(window.location.search);
if (params.get("obs") === "1") {
  document.body.classList.add("obs-mode");
}

function setAvatarMode(mode) {
  avatarMode = mode;
  stage2d.classList.toggle("hidden", mode !== "2d");
  stage3d.classList.toggle("hidden", mode !== "3d");
  stageLive2d.classList.toggle("hidden", mode !== "live2d");
  document.getElementById("btn-mode-2d").classList.toggle("active", mode === "2d");
  document.getElementById("btn-mode-3d").classList.toggle("active", mode === "3d");
  document.getElementById("btn-mode-live2d").classList.toggle("active", mode === "live2d");
}

// Build expression buttons
const exprGrid = document.getElementById("expression-grid");
EXPRESSIONS.forEach((exp) => {
  const btn = document.createElement("button");
  btn.className = "expr-btn" + (exp.id === "neutral" ? " active" : "");
  btn.dataset.expr = exp.id;
  btn.innerHTML = `<span>${exp.label}</span><span class="expr-key">${exp.key}</span>`;
  btn.addEventListener("click", () => selectExpression(exp.id, true));
  exprGrid.appendChild(btn);
});

// Build ARKit live meters
const metersList = document.getElementById("blendshape-meters");
const meterEls = {};
INSPECT_SHAPES.forEach((name) => {
  const row = document.createElement("div");
  row.className = "meter-item";
  row.innerHTML = `<span>${name}</span><div class="meter-bar"><div class="meter-fill"></div></div><span class="meter-val">0.00</span>`;
  metersList.appendChild(row);
  meterEls[name] = {
    fill: row.querySelector(".meter-fill"),
    val: row.querySelector(".meter-val"),
  };
});

// Build UDP tracker cards
const trackerCardsEl = document.getElementById("tracker-cards");
for (const [id, meta] of Object.entries(TRACKER_LABELS)) {
  const row = document.createElement("div");
  row.className = "part-item";
  row.style.cursor = "default";
  row.innerHTML = `
    <div style="display:flex; flex-direction:column; gap:2px;">
      <strong style="font-size:12px;">${meta.title}</strong>
      <span class="t-meta" style="font-size:10.5px; color:#9aa4c7;">${meta.desc} • Port ...</span>
    </div>
    <label style="display:flex; align-items:center; gap:6px; cursor:pointer;">
      <span class="status-dot t-dot"></span>
      <input type="checkbox" class="t-toggle" checked />
    </label>
  `;
  const toggle = row.querySelector(".t-toggle");
  toggle.addEventListener("change", () => {
    if (ws && ws.readyState === WebSocket.OPEN) {
      ws.send(JSON.stringify({ type: "set_tracker_enabled", name: id, enabled: toggle.checked }));
    }
  });
  trackerCardsEl.appendChild(row);
  trackerCardEls[id] = {
    meta: row.querySelector(".t-meta"),
    dot: row.querySelector(".t-dot"),
    toggle,
  };
}

function broadcastState(patch) {
  if (ws && ws.readyState === WebSocket.OPEN) {
    ws.send(JSON.stringify({ type: "sync_state", state: patch }));
  }
}

function syncGlobalDimsToRenderers() {
  const g = renderer2d.rigConfig.global || { scaleX: 1, scaleY: 1, rot: 0, mirrorX: false };
  renderer3d.globalDim = { ...g };
  rendererLive2d.globalDim = { ...g };
}

function selectExpression(id, broadcast = false) {
  renderer2d.expression = id;
  document.querySelectorAll(".expr-btn").forEach((b) => {
    b.classList.toggle("active", b.dataset.expr === id);
  });
  if (broadcast) broadcastState({ activeExpression: id });
}

// --- LIVE MODEL & ASSET EDITOR ---
function getSelectedObj() {
  if (selectedTarget.kind === "part") {
    return renderer2d.rigConfig.parts[selectedTarget.id];
  }
  return renderer2d.rigConfig.customLayers.find((l) => l.id === selectedTarget.id);
}

function refreshEditorUI() {
  const g = renderer2d.rigConfig.global || { scaleX: 1, scaleY: 1, rot: 0, mirrorX: false };
  document.getElementById("ed-gsx").value = g.scaleX ?? 1;
  document.getElementById("ed-gsy").value = g.scaleY ?? 1;
  document.getElementById("ed-grot").value = g.rot ?? 0;
  document.getElementById("ed-mirror").checked = Boolean(g.mirrorX);
  document.getElementById("ed-val-gsx").textContent = `${(g.scaleX ?? 1).toFixed(2)}x`;
  document.getElementById("ed-val-gsy").textContent = `${(g.scaleY ?? 1).toFixed(2)}x`;
  document.getElementById("ed-val-grot").textContent = `${Math.round(g.rot ?? 0)}°`;

  const list = document.getElementById("editor-parts-list");
  list.innerHTML = "";

  if (!renderer2d.rigConfig.standaloneMode) {
    for (const [id, part] of Object.entries(renderer2d.rigConfig.parts)) {
      const item = document.createElement("button");
      const isActive = selectedTarget.kind === "part" && selectedTarget.id === id;
      item.className = "part-item" + (isActive ? " active" : "");
      item.innerHTML = `<span>${part.label}</span><span class="part-badge">Rig</span>`;
      item.addEventListener("click", () => {
        selectedTarget = { kind: "part", id };
        refreshEditorUI();
      });
      list.appendChild(item);
    }
  }

  for (const layer of renderer2d.rigConfig.customLayers) {
    const item = document.createElement("div");
    const isActive = selectedTarget.kind === "layer" && selectedTarget.id === layer.id;
    item.className = "part-item" + (isActive ? " active" : "");
    item.innerHTML = `
      <span style="flex:1; overflow:hidden; text-overflow:ellipsis; white-space:nowrap;">${layer.name}</span>
      <span class="part-badge" style="margin-right:6px;">${layer.anchor || "head"}</span>
      <button class="mini-btn" style="padding:2px 6px; font-size:10px;">${layer.visible === false ? "Show" : "Hide"}</button>
    `;
    item.addEventListener("click", (e) => {
      if (e.target.tagName === "BUTTON") {
        layer.visible = layer.visible === false;
        refreshEditorUI();
        broadcastState({ rigConfig: renderer2d.rigConfig });
        return;
      }
      selectedTarget = { kind: "layer", id: layer.id };
      refreshEditorUI();
    });
    list.appendChild(item);
  }

  const obj = getSelectedObj();
  if (!obj) return;

  document.getElementById("ed-selected-name").textContent = obj.label || obj.name || "Part";
  document.getElementById("ed-sx").value = obj.scaleX ?? 1;
  document.getElementById("ed-sy").value = obj.scaleY ?? 1;
  document.getElementById("ed-x").value = obj.x ?? 0;
  document.getElementById("ed-y").value = obj.y ?? 0;
  document.getElementById("ed-rot").value = obj.rot ?? 0;
  document.getElementById("ed-par").value = obj.parallax ?? 1;
  document.getElementById("ed-op").value = obj.opacity ?? 1;

  document.getElementById("ed-val-sx").textContent = `${(obj.scaleX ?? 1).toFixed(2)}x`;
  document.getElementById("ed-val-sy").textContent = `${(obj.scaleY ?? 1).toFixed(2)}x`;
  document.getElementById("ed-val-x").textContent = `${Math.round(obj.x ?? 0)} px`;
  document.getElementById("ed-val-y").textContent = `${Math.round(obj.y ?? 0)} px`;
  document.getElementById("ed-val-rot").textContent = `${Math.round(obj.rot ?? 0)}°`;
  document.getElementById("ed-val-par").textContent = `${(obj.parallax ?? 1).toFixed(2)}x`;
  document.getElementById("ed-val-op").textContent = `${Math.round((obj.opacity ?? 1) * 100)}%`;

  const isLayer = selectedTarget.kind === "layer";
  document.getElementById("ed-anchor-row").classList.toggle("hidden", !isLayer);
  document.getElementById("ed-reactive-row").classList.toggle("hidden", !isLayer);
  document.getElementById("ed-order-row").classList.toggle("hidden", !isLayer);
  document.getElementById("ed-dup-layer").classList.toggle("hidden", !isLayer);
  document.getElementById("ed-delete-layer").classList.toggle("hidden", !isLayer);
  if (isLayer) {
    document.getElementById("ed-anchor").value = obj.anchor || "head";
    document.getElementById("ed-reactive").value = obj.reactive || "none";
  }
}

// Global model dimension bindings
function ensureGlobal() {
  if (!renderer2d.rigConfig.global) {
    renderer2d.rigConfig.global = { scaleX: 1, scaleY: 1, rot: 0, mirrorX: false };
  }
  return renderer2d.rigConfig.global;
}
document.getElementById("ed-gsx").addEventListener("input", (e) => {
  const g = ensureGlobal();
  g.scaleX = parseFloat(e.target.value);
  document.getElementById("ed-val-gsx").textContent = `${g.scaleX.toFixed(2)}x`;
  syncGlobalDimsToRenderers();
  broadcastState({ rigConfig: renderer2d.rigConfig });
});
document.getElementById("ed-gsy").addEventListener("input", (e) => {
  const g = ensureGlobal();
  g.scaleY = parseFloat(e.target.value);
  document.getElementById("ed-val-gsy").textContent = `${g.scaleY.toFixed(2)}x`;
  syncGlobalDimsToRenderers();
  broadcastState({ rigConfig: renderer2d.rigConfig });
});
document.getElementById("ed-grot").addEventListener("input", (e) => {
  const g = ensureGlobal();
  g.rot = parseFloat(e.target.value);
  document.getElementById("ed-val-grot").textContent = `${Math.round(g.rot)}°`;
  syncGlobalDimsToRenderers();
  broadcastState({ rigConfig: renderer2d.rigConfig });
});
document.getElementById("ed-mirror").addEventListener("change", (e) => {
  const g = ensureGlobal();
  g.mirrorX = e.target.checked;
  syncGlobalDimsToRenderers();
  broadcastState({ rigConfig: renderer2d.rigConfig });
});

function bindEditorSlider(elId, prop, fmt, labelId) {
  document.getElementById(elId).addEventListener("input", (e) => {
    const obj = getSelectedObj();
    if (!obj) return;
    const v = parseFloat(e.target.value);
    const lock = document.getElementById("ed-lock-aspect").checked;
    obj[prop] = v;
    if (lock && prop === "scaleX") {
      obj.scaleY = v;
      document.getElementById("ed-sy").value = v;
      document.getElementById("ed-val-sy").textContent = fmt(v);
    } else if (lock && prop === "scaleY") {
      obj.scaleX = v;
      document.getElementById("ed-sx").value = v;
      document.getElementById("ed-val-sx").textContent = fmt(v);
    }
    document.getElementById(labelId).textContent = fmt(v);
    broadcastState({ rigConfig: renderer2d.rigConfig });
  });
}

bindEditorSlider("ed-sx", "scaleX", (v) => `${v.toFixed(2)}x`, "ed-val-sx");
bindEditorSlider("ed-sy", "scaleY", (v) => `${v.toFixed(2)}x`, "ed-val-sy");
bindEditorSlider("ed-x", "x", (v) => `${Math.round(v)} px`, "ed-val-x");
bindEditorSlider("ed-y", "y", (v) => `${Math.round(v)} px`, "ed-val-y");
bindEditorSlider("ed-rot", "rot", (v) => `${Math.round(v)}°`, "ed-val-rot");
bindEditorSlider("ed-par", "parallax", (v) => `${v.toFixed(2)}x`, "ed-val-par");
bindEditorSlider("ed-op", "opacity", (v) => `${Math.round(v * 100)}%`, "ed-val-op");

document.getElementById("ed-anchor").addEventListener("change", (e) => {
  const obj = getSelectedObj();
  if (!obj || selectedTarget.kind !== "layer") return;
  obj.anchor = e.target.value;
  refreshEditorUI();
  broadcastState({ rigConfig: renderer2d.rigConfig });
});
document.getElementById("ed-reactive").addEventListener("change", (e) => {
  const obj = getSelectedObj();
  if (!obj || selectedTarget.kind !== "layer") return;
  obj.reactive = e.target.value;
  broadcastState({ rigConfig: renderer2d.rigConfig });
});

function moveSelectedLayer(dir) {
  if (selectedTarget.kind !== "layer") return;
  const arr = renderer2d.rigConfig.customLayers;
  const idx = arr.findIndex((l) => l.id === selectedTarget.id);
  const next = idx + dir;
  if (idx < 0 || next < 0 || next >= arr.length) return;
  [arr[idx], arr[next]] = [arr[next], arr[idx]];
  refreshEditorUI();
  broadcastState({ rigConfig: renderer2d.rigConfig });
}
document.getElementById("ed-layer-up").addEventListener("click", () => moveSelectedLayer(1));
document.getElementById("ed-layer-down").addEventListener("click", () => moveSelectedLayer(-1));

document.getElementById("ed-dup-layer").addEventListener("click", () => {
  const obj = getSelectedObj();
  if (!obj || selectedTarget.kind !== "layer") return;
  const copy = { ...obj, id: `dup_${Date.now()}`, name: `${obj.name} Copy`, x: (obj.x || 0) + 18, y: (obj.y || 0) + 12 };
  renderer2d.rigConfig.customLayers.push(copy);
  selectedTarget = { kind: "layer", id: copy.id };
  refreshEditorUI();
  broadcastState({ rigConfig: renderer2d.rigConfig });
});

document.getElementById("ed-reset-part").addEventListener("click", () => {
  const obj = getSelectedObj();
  if (!obj) return;
  Object.assign(obj, { x: 0, y: 0, scaleX: 1, scaleY: 1, rot: 0, opacity: 1, parallax: 1 });
  refreshEditorUI();
  broadcastState({ rigConfig: renderer2d.rigConfig });
});

document.getElementById("ed-delete-layer").addEventListener("click", () => {
  if (selectedTarget.kind !== "layer") return;
  renderer2d.rigConfig.customLayers = renderer2d.rigConfig.customLayers.filter(
    (l) => l.id !== selectedTarget.id
  );
  selectedTarget = renderer2d.rigConfig.customLayers.length
    ? { kind: "layer", id: renderer2d.rigConfig.customLayers[0].id }
    : { kind: "part", id: "face" };
  refreshEditorUI();
  broadcastState({ rigConfig: renderer2d.rigConfig });
});

document.querySelectorAll("[data-add-acc]").forEach((btn) => {
  btn.addEventListener("click", () => {
    const type = btn.dataset.addAcc;
    const id = `acc_${Date.now()}`;
    renderer2d.rigConfig.customLayers.push({
      id,
      name: type.charAt(0).toUpperCase() + type.slice(1),
      builtinType: type,
      anchor: "head",
      reactive: "none",
      x: 0, y: 0, scaleX: 1, scaleY: 1, rot: 0, opacity: 1, parallax: 1, visible: true,
    });
    selectedTarget = { kind: "layer", id };
    refreshEditorUI();
    broadcastState({ rigConfig: renderer2d.rigConfig });
  });
});

// Multi-file custom asset upload
document.getElementById("input-layer-file").addEventListener("change", async (e) => {
  const files = Array.from(e.target.files || []);
  if (!files.length) return;
  const readDataUrl = (file) =>
    new Promise((resolve) => {
      const r = new FileReader();
      r.onload = () => resolve(r.result);
      r.readAsDataURL(file);
    });
  for (let i = 0; i < files.length; i++) {
    const file = files[i];
    const cls = classifyLayerFromFilename(file.name);
    const id = `layer_${Date.now()}_${i}`;
    renderer2d.rigConfig.customLayers.push({
      id,
      name: file.name.replace(/\.[^.]+$/, "").slice(0, 20),
      src: await readDataUrl(file),
      anchor: cls.anchor,
      reactive: "none",
      x: 0, y: 0, scaleX: 1, scaleY: 1, rot: 0, opacity: 1, parallax: cls.parallax, visible: true,
    });
    selectedTarget = { kind: "layer", id };
  }
  refreshEditorUI();
  broadcastState({ rigConfig: renderer2d.rigConfig });
});

// Multi-Layer PNG/SVG Rig Import
document.getElementById("input-multilayer-rig").addEventListener("change", async (e) => {
  const files = Array.from(e.target.files || []);
  if (!files.length) return;
  const readDataUrl = (file) =>
    new Promise((resolve) => {
      const r = new FileReader();
      r.onload = () => resolve(r.result);
      r.readAsDataURL(file);
    });

  const imported = [];
  for (let i = 0; i < files.length; i++) {
    const file = files[i];
    const cls = classifyLayerFromFilename(file.name);
    imported.push({
      id: `rig_${Date.now()}_${i}`,
      name: file.name.replace(/\.[^.]+$/, "").slice(0, 20),
      src: await readDataUrl(file),
      anchor: cls.anchor,
      z: cls.z,
      reactive: "none",
      x: 0, y: 0, scaleX: 1, scaleY: 1, rot: 0, opacity: 1, parallax: cls.parallax, visible: true,
    });
  }

  imported.sort((a, b) => a.z - b.z);
  renderer2d.rigConfig = createDefaultRigConfig();
  renderer2d.rigConfig.standaloneMode = true;
  renderer2d.rigConfig.customLayers = imported;
  renderer2d.customImage = null;
  selectedTarget = { kind: "layer", id: imported[imported.length - 1].id };
  setAvatarMode("2d");
  refreshEditorUI();
  broadcastState({ rigConfig: renderer2d.rigConfig });
});

// Optional Live2D Cubism (.model3.json) Loader
document.getElementById("input-live2d-files").addEventListener("change", async (e) => {
  const files = e.target.files;
  const statusEl = document.getElementById("live2d-status");
  if (!files || !files.length) return;
  try {
    const result = await rendererLive2d.loadModelFromFiles(files);
    if (result.loaded) {
      const missMsg = result.missing?.length ? ` (Missing: ${result.missing.slice(0, 2).join(", ")})` : "";
      statusEl.innerHTML = `Loaded <strong>${result.info.name}</strong> (Live2D v${result.info.version})${missMsg}.`;
      setAvatarMode("live2d");
    } else if (result.reason === "missing_cubism_core") {
      statusEl.innerHTML =
        `Parsed <strong>${result.info.name}</strong> (${result.info.textures.length} textures). ` +
        `Drop <code>live2dcubismcore.min.js</code> into <code>openvts/web/vendor/</code> to render Cubism models.`;
    }
  } catch (err) {
    statusEl.textContent = err.message;
  }
});

// Export / Import .ovts
document.getElementById("ed-export-rig").addEventListener("click", () => {
  const blob = new Blob([JSON.stringify(renderer2d.rigConfig, null, 2)], { type: "application/json" });
  const a = document.createElement("a");
  a.href = URL.createObjectURL(blob);
  a.download = "model-rig.ovts";
  a.click();
  URL.revokeObjectURL(a.href);
});

document.getElementById("ed-import-rig").addEventListener("change", async (e) => {
  const file = e.target.files?.[0];
  if (!file) return;
  try {
    const parsed = JSON.parse(await file.text());
    const defaults = createDefaultRigConfig();
    renderer2d.rigConfig = {
      global: { ...defaults.global, ...(parsed.global || {}) },
      parts: { ...defaults.parts, ...(parsed.parts || {}) },
      customLayers: Array.isArray(parsed.customLayers) ? parsed.customLayers : [],
      standaloneMode: Boolean(parsed.standaloneMode),
    };
    syncGlobalDimsToRenderers();
    selectedTarget = renderer2d.rigConfig.standaloneMode && renderer2d.rigConfig.customLayers.length
      ? { kind: "layer", id: renderer2d.rigConfig.customLayers[0].id }
      : { kind: "part", id: "face" };
    setAvatarMode("2d");
    refreshEditorUI();
    broadcastState({ rigConfig: renderer2d.rigConfig });
  } catch {
    alert("Invalid .ovts rig file.");
  }
});

refreshEditorUI();

// Webcam & Mic Trackers
const btnWebcam = document.getElementById("btn-toggle-webcam");
const webcamPreview = document.getElementById("webcam-preview");
const webcamStatus = document.getElementById("webcam-status");
btnWebcam.addEventListener("click", async () => {
  if (webcamTracker.active) {
    webcamTracker.stop();
    btnWebcam.textContent = "Start Webcam Tracking";
    webcamPreview.classList.add("hidden");
    webcamStatus.textContent = "";
    return;
  }
  btnWebcam.textContent = "Loading MediaPipe...";
  try {
    await webcamTracker.start(webcamPreview);
    webcamPreview.classList.remove("hidden");
    btnWebcam.textContent = "Stop Webcam Tracking";
    webcamStatus.textContent = "Webcam tracking live.";
  } catch (err) {
    webcamTracker.stop();
    btnWebcam.textContent = "Start Webcam Tracking";
    webcamStatus.textContent = `Webcam error: ${err.message}`;
  }
});

const btnMic = document.getElementById("btn-toggle-mic");
btnMic.addEventListener("click", async () => {
  if (micTracker.active) {
    micTracker.stop();
    btnMic.textContent = "Start Mic Lip-Sync";
    return;
  }
  try {
    await micTracker.start();
    btnMic.textContent = "Stop Mic Lip-Sync";
  } catch (err) {
    alert(`Microphone error: ${err.message}`);
  }
});
document.getElementById("slider-mic-gain").addEventListener("input", (e) => {
  micTracker.gain = parseFloat(e.target.value);
  document.getElementById("val-mic-gain").textContent = `${micTracker.gain.toFixed(1)}x`;
});
document.getElementById("slider-mic-thresh").addEventListener("input", (e) => {
  micTracker.threshold = parseFloat(e.target.value);
  document.getElementById("val-mic-thresh").textContent = micTracker.threshold.toFixed(2);
});

// Rail & Drawer Navigation
const drawer = document.getElementById("drawer");
const drawerTitle = document.getElementById("drawer-title");
const TAB_TITLES = {
  model: "Models & Avatar",
  editor: "Live Model & Asset Editor",
  iphone: "All Trackers",
  expressions: "Expressions & Hotkeys",
  background: "Background & Stage",
  obs: "OBS & Capture",
};

document.querySelectorAll(".rail-btn").forEach((btn) => {
  btn.addEventListener("click", () => {
    const tab = btn.dataset.tab;
    const wasActive = btn.classList.contains("active") && !drawer.classList.contains("collapsed");
    if (wasActive) {
      drawer.classList.add("collapsed");
      return;
    }
    drawer.classList.remove("collapsed");
    document.querySelectorAll(".rail-btn").forEach((b) => b.classList.remove("active"));
    btn.classList.add("active");
    document.querySelectorAll(".tab-panel").forEach((p) => p.classList.remove("active"));
    document.getElementById(`tab-${tab}`).classList.add("active");
    drawerTitle.textContent = TAB_TITLES[tab] || "OpenVTS";
  });
});

document.getElementById("drawer-close").addEventListener("click", () => drawer.classList.add("collapsed"));

function toggleUI() {
  uiHidden = !uiHidden;
  document.getElementById("icon-rail").classList.toggle("hidden", uiHidden);
  drawer.classList.toggle("hidden", uiHidden);
  document.getElementById("hud-pill").classList.toggle("hidden", uiHidden);
  document.getElementById("obs-hint").classList.toggle("hidden", !uiHidden);
}
document.getElementById("btn-hide-ui").addEventListener("click", toggleUI);
stageContainer.addEventListener("dblclick", () => { if (uiHidden) toggleUI(); });

window.addEventListener("keydown", (e) => {
  if (e.target.tagName === "INPUT" || e.target.tagName === "SELECT") return;
  if (e.key.toLowerCase() === "h") { toggleUI(); return; }
  const idx = parseInt(e.key, 10) - 1;
  if (idx >= 0 && idx < EXPRESSIONS.length) selectExpression(EXPRESSIONS[idx].id, true);
});

// Stage drag-to-move & scroll-to-scale
let dragging = false, dragStartX = 0, dragStartY = 0;
stageContainer.addEventListener("mousedown", (e) => {
  dragging = true;
  dragStartX = e.clientX;
  dragStartY = e.clientY;
});
window.addEventListener("mousemove", (e) => {
  if (!dragging) return;
  const dx = e.clientX - dragStartX;
  const dy = e.clientY - dragStartY;
  dragStartX = e.clientX;
  dragStartY = e.clientY;
  renderer2d.offsetX += dx; renderer2d.offsetY += dy;
  renderer3d.offsetX += dx; renderer3d.offsetY += dy;
  rendererLive2d.offsetX += dx; rendererLive2d.offsetY += dy;
});
window.addEventListener("mouseup", () => { dragging = false; });

stageContainer.addEventListener("wheel", (e) => {
  e.preventDefault();
  const delta = e.deltaY < 0 ? 1.06 : 0.94;
  renderer2d.scale = Math.max(0.35, Math.min(2.8, renderer2d.scale * delta));
  renderer3d.scale = Math.max(0.35, Math.min(2.8, renderer3d.scale * delta));
  rendererLive2d.scale = Math.max(0.35, Math.min(2.8, rendererLive2d.scale * delta));
}, { passive: false });

document.getElementById("btn-mode-2d").addEventListener("click", () => setAvatarMode("2d"));
document.getElementById("btn-mode-3d").addEventListener("click", async () => { setAvatarMode("3d"); await renderer3d.init(); });
document.getElementById("btn-mode-live2d").addEventListener("click", async () => {
  setAvatarMode("live2d");
  const ok = await rendererLive2d.init();
  if (!ok) {
    document.getElementById("live2d-status").innerHTML =
      `Live2D Cubism Core not found. Drop <code>live2dcubismcore.min.js</code> into <code>openvts/web/vendor/</code>.`;
  }
});

document.getElementById("input-vrm-file").addEventListener("change", async (e) => {
  const file = e.target.files?.[0];
  if (!file) return;
  try { await renderer3d.loadVRMFromFile(file); setAvatarMode("3d"); } catch (err) { alert(err.message); }
});

document.getElementById("input-png-file").addEventListener("change", (e) => {
  const file = e.target.files?.[0];
  if (!file) return;
  const img = new Image();
  img.onload = () => { renderer2d.setCustomImage(img); setAvatarMode("2d"); };
  img.src = URL.createObjectURL(file);
});

document.getElementById("btn-reset-pose").addEventListener("click", () => {
  renderer2d.offsetX = 0; renderer2d.offsetY = 0; renderer2d.scale = 1.0;
  renderer2d.rigConfig = createDefaultRigConfig();
  renderer2d.clearCustomImage();
  renderer3d.offsetX = 0; renderer3d.offsetY = 0; renderer3d.scale = 1.0;
  rendererLive2d.offsetX = 0; rendererLive2d.offsetY = 0; rendererLive2d.scale = 1.0;
  syncGlobalDimsToRenderers();
  selectedTarget = { kind: "part", id: "face" };
  setAvatarMode("2d");
  refreshEditorUI();
  broadcastState({ rigConfig: renderer2d.rigConfig });
});

document.getElementById("slider-physics").addEventListener("input", (e) => {
  const v = parseFloat(e.target.value);
  renderer2d.physicsScale = v;
  document.getElementById("val-physics").textContent = `${v.toFixed(2)}x`;
});
document.getElementById("slider-sensitivity").addEventListener("input", (e) => {
  const v = parseFloat(e.target.value);
  renderer2d.sensitivity = v; renderer3d.sensitivity = v; rendererLive2d.sensitivity = v;
  document.getElementById("val-sensitivity").textContent = `${v.toFixed(2)}x`;
});
document.getElementById("slider-rim").addEventListener("input", (e) => {
  const v = parseFloat(e.target.value);
  renderer2d.rimIntensity = v;
  document.getElementById("val-rim").textContent = v.toFixed(2);
});
document.getElementById("slider-smoothing").addEventListener("input", (e) => {
  const v = parseFloat(e.target.value);
  document.getElementById("val-smoothing").textContent = v.toFixed(2);
  if (ws && ws.readyState === WebSocket.OPEN) {
    ws.send(JSON.stringify({ type: "set_smoothing", value: v }));
  }
});
document.getElementById("toggle-simulator").addEventListener("change", (e) => {
  if (ws && ws.readyState === WebSocket.OPEN) {
    ws.send(JSON.stringify({ type: "set_simulator", enabled: e.target.checked }));
  }
});

// Backgrounds
document.querySelectorAll(".bg-swatch").forEach((btn) => {
  btn.addEventListener("click", () => {
    document.querySelectorAll(".bg-swatch").forEach((b) => b.classList.remove("active"));
    btn.classList.add("active");
    stageContainer.style.backgroundImage = "";
    stageContainer.className = "stage-container";
    if (btn.dataset.bg !== "studio") stageContainer.classList.add(`bg-${btn.dataset.bg}`);
  });
});
document.getElementById("input-bg-file").addEventListener("change", (e) => {
  const file = e.target.files?.[0];
  if (!file) return;
  const url = URL.createObjectURL(file);
  stageContainer.className = "stage-container";
  stageContainer.style.backgroundImage = `url("${url}")`;
  stageContainer.style.backgroundSize = "cover";
  stageContainer.style.backgroundPosition = "center";
});

document.getElementById("btn-copy-ip").addEventListener("click", () => navigator.clipboard?.writeText(document.getElementById("lan-ip").textContent));
document.getElementById("btn-copy-obs").addEventListener("click", () => navigator.clipboard?.writeText(document.getElementById("obs-url").textContent));

function connectWS() {
  const proto = window.location.protocol === "https:" ? "wss:" : "ws:";
  ws = new WebSocket(`${proto}//${window.location.host}/ws`);
  ws.onmessage = (event) => {
    const msg = JSON.parse(event.data);
    if (msg.type === "state" && msg.state) {
      if (msg.state.activeExpression) selectExpression(msg.state.activeExpression, false);
      if (msg.state.rigConfig) {
        renderer2d.rigConfig = msg.state.rigConfig;
        syncGlobalDimsToRenderers();
      }
    } else if (msg.type === "tracking") {
      latestFrame = msg.frame;
      updateStatusUI(msg.status, msg.frame);
    }
  };
  ws.onclose = () => setTimeout(connectWS, 1000);
}

function updateStatusUI(status, frame) {
  if (!status) return;
  document.getElementById("lan-ip").textContent = status.lanIp;
  document.getElementById("sender-ip").textContent = status.senderIp || "Waiting...";
  document.getElementById("packet-count").textContent = status.packets;
  document.getElementById("obs-url").textContent = `${window.location.origin}/?obs=1`;

  if (status.trackers) {
    for (const [id, info] of Object.entries(status.trackers)) {
      const el = trackerCardEls[id];
      if (!el) continue;
      el.meta.textContent = `${TRACKER_LABELS[id]?.desc || "UDP"} • Port ${info.port} • ${info.packets} pkts`;
      el.dot.className = "status-dot " + (info.active ? "live" : info.bound ? "sim" : "");
      el.toggle.checked = info.enabled;
    }
  }

  const dot = document.getElementById("status-dot");
  const label = document.getElementById("status-label");
  const hz = document.getElementById("status-hz");

  if (status.trackerActive) {
    dot.className = "status-dot live";
    label.textContent = `Live: ${frame.source}`;
    hz.textContent = `${status.hz} Hz`;
  } else if (webcamTracker.active) {
    dot.className = "status-dot live";
    label.textContent = "Live: Webcam";
    hz.textContent = "30 Hz";
  } else if (status.simulatorEnabled) {
    dot.className = "status-dot sim";
    label.textContent = "Simulator Active";
    hz.textContent = "60 Hz";
  } else {
    dot.className = "status-dot";
    label.textContent = "Waiting for tracker";
    hz.textContent = "0 Hz";
  }

  const bs = frame?.blendshapes || {};
  for (const name of INSPECT_SHAPES) {
    const v = bs[name] || 0;
    const el = meterEls[name];
    if (el) {
      el.fill.style.width = `${Math.round(v * 100)}%`;
      el.val.textContent = v.toFixed(2);
    }
  }
}

function renderLoop() {
  let frameToRender = latestFrame;

  // Prefer live webcam frame if webcam tracker is running and no UDP tracker is active
  if (webcamTracker.active) {
    const wcFrame = webcamTracker.sample();
    if (wcFrame) frameToRender = wcFrame;
  }

  // Blend in Mic Lip-Sync if active
  if (micTracker.active && frameToRender) {
    const jaw = micTracker.getJawOpen();
    frameToRender = {
      ...frameToRender,
      blendshapes: {
        ...(frameToRender.blendshapes || {}),
        jawOpen: Math.max(frameToRender.blendshapes?.jawOpen || 0, jaw),
      },
    };
  }

  if (avatarMode === "2d") renderer2d.render(frameToRender);
  else if (avatarMode === "3d") renderer3d.render(frameToRender);
  else if (avatarMode === "live2d") rendererLive2d.render(frameToRender);

  requestAnimationFrame(renderLoop);
}

connectWS();
requestAnimationFrame(renderLoop);
