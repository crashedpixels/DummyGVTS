// OpenVTS Optional Live2D Cubism (.model3.json) Loader Bridge
// Keeps OpenVTS 100% open-source by loading Live2D's proprietary Cubism Core
// only if the user places `live2dcubismcore.min.js` in `openvts/web/vendor/`.

export class Live2DRenderer {
  constructor(canvas) {
    this.canvas = canvas;
    this.ready = false;
    this.model = null;
    this.app = null;
    this.lastModelInfo = null;
    this.sensitivity = 1.0;
    this.offsetX = 0;
    this.offsetY = 0;
    this.scale = 1.0;
    this.globalDim = { scaleX: 1, scaleY: 1, rot: 0, mirrorX: false };
  }

  async hasCubismCore() {
    if (window.Live2DCubismCore) return true;
    try {
      const resp = await fetch("/vendor/live2dcubismcore.min.js", { method: "HEAD" });
      return resp.ok;
    } catch {
      return false;
    }
  }

  async _loadScript(src) {
    return new Promise((resolve, reject) => {
      if (document.querySelector(`script[src="${src}"]`)) {
        resolve();
        return;
      }
      const s = document.createElement("script");
      s.src = src;
      s.onload = () => resolve();
      s.onerror = () => reject(new Error(`Failed to load ${src}`));
      document.head.appendChild(s);
    });
  }

  async init() {
    if (this.ready) return true;
    const corePresent = await this.hasCubismCore();
    if (!corePresent) {
      return false;
    }

    await this._loadScript("/vendor/live2dcubismcore.min.js");
    await this._loadScript("https://cdn.jsdelivr.net/npm/pixi.js@7.4.2/dist/pixi.min.js");
    await this._loadScript("https://cdn.jsdelivr.net/npm/pixi-live2d-display@0.4.0/dist/cubism4.min.js");

    this.app = new window.PIXI.Application({
      view: this.canvas,
      backgroundAlpha: 0,
      antialias: true,
      resizeTo: this.canvas.parentElement || window,
    });
    this.ready = true;
    return true;
  }

  async inspectModelJson(file) {
    const text = await file.text();
    const json = JSON.parse(text);
    const refs = json.FileReferences || {};
    this.lastModelInfo = {
      name: file.name.replace(/\.model3\.json$/i, ""),
      version: json.Version || 3,
      moc: refs.Moc || null,
      textures: refs.Textures || [],
      physics: refs.Physics || null,
      expressions: (refs.Expressions || []).map((e) => e.Name || e.File),
      motions: Object.keys(refs.Motions || {}),
    };
    return this.lastModelInfo;
  }

  _buildLookupKey(file) {
    // Support both flat selection (file.name) and folder upload (webkitRelativePath)
    return (file.webkitRelativePath || file.name).replace(/\\/g, "/");
  }

  _findMatchingUrl(relPath, byFull, byBase) {
    if (!relPath) return null;
    const clean = relPath.replace(/\\/g, "/").replace(/^\.\//, "");
    if (byFull.has(clean)) return byFull.get(clean);
    for (const [k, url] of byFull.entries()) {
      if (k.endsWith("/" + clean) || k === clean) return url;
    }
    const base = clean.split("/").pop();
    return byBase.get(base) || null;
  }

  async loadModelFromFiles(fileList) {
    const files = Array.from(fileList);
    const modelJsonFile = files.find((f) => /\.model3\.json$/i.test(f.name));
    if (!modelJsonFile) {
      throw new Error("No .model3.json file found in selection. Make sure you select the model folder or include the .model3.json file.");
    }

    const rawText = await modelJsonFile.text();
    const json = JSON.parse(rawText);
    const refs = json.FileReferences || {};
    const info = {
      name: modelJsonFile.name.replace(/\.model3\.json$/i, ""),
      version: json.Version || 3,
      moc: refs.Moc || null,
      textures: refs.Textures || [],
      physics: refs.Physics || null,
      expressions: (refs.Expressions || []).map((e) => e.Name || e.File),
      motions: Object.keys(refs.Motions || {}),
    };
    this.lastModelInfo = info;

    const initialized = await this.init();
    if (!initialized) {
      return { loaded: false, reason: "missing_cubism_core", info };
    }

    // Build blob URL maps so relative paths inside .model3.json resolve locally
    const byFull = new Map();
    const byBase = new Map();
    for (const f of files) {
      const url = URL.createObjectURL(f);
      byFull.set(this._buildLookupKey(f), url);
      byBase.set(f.name, url);
    }

    // Rewrite FileReferences in an in-memory copy to point to local blob URLs
    const missing = [];
    const resolveRef = (ref) => {
      const url = this._findMatchingUrl(ref, byFull, byBase);
      if (!url) missing.push(ref);
      return url || ref;
    };

    const rewritten = JSON.parse(rawText);
    const r = rewritten.FileReferences || {};
    if (r.Moc) r.Moc = resolveRef(r.Moc);
    if (Array.isArray(r.Textures)) r.Textures = r.Textures.map(resolveRef);
    if (r.Physics) r.Physics = resolveRef(r.Physics);
    if (r.Pose) r.Pose = resolveRef(r.Pose);
    if (r.DisplayInfo) r.DisplayInfo = resolveRef(r.DisplayInfo);
    if (Array.isArray(r.Expressions)) {
      r.Expressions = r.Expressions.map((exp) => ({ ...exp, File: resolveRef(exp.File) }));
    }
    if (r.Motions && typeof r.Motions === "object") {
      for (const group of Object.keys(r.Motions)) {
        r.Motions[group] = r.Motions[group].map((m) => ({
          ...m,
          File: resolveRef(m.File),
          ...(m.Sound ? { Sound: resolveRef(m.Sound) } : {}),
        }));
      }
    }

    const blobJson = new Blob([JSON.stringify(rewritten)], { type: "application/json" });
    const modelUrl = URL.createObjectURL(blobJson);

    if (this.model) {
      this.app.stage.removeChild(this.model);
      this.model.destroy();
    }

    // Pass explicit Live2D settings so pixi-live2d-display loads rewritten blob URLs cleanly
    const Live2DModel = window.PIXI.live2d.Live2DModel;
    this.model = await Live2DModel.from(
      { ...rewritten, url: modelUrl },
      { autoInteract: false }
    );
    this.app.stage.addChild(this.model);
    return { loaded: true, info, missing };
  }

  render(frame) {
    if (!this.ready || !this.model || !this.app) return;
    const rot = frame?.headRot || { x: 0, y: 0, z: 0 };
    const bs = frame?.blendshapes || {};

    const w = this.app.renderer.width;
    const h = this.app.renderer.height;
    this.model.position.set(w * 0.5 + this.offsetX, h * 0.55 + this.offsetY);
    this.model.anchor.set(0.5, 0.5);
    const g = this.globalDim;
    this.model.scale.set((g.mirrorX ? -1 : 1) * this.scale * 0.35 * (g.scaleX || 1), this.scale * 0.35 * (g.scaleY || 1));
    this.model.rotation = ((g.rot || 0) * Math.PI) / 180;

    const core = this.model.internalModel?.coreModel;
    if (core && typeof core.setParameterValueById === "function") {
      core.setParameterValueById("ParamAngleX", Math.max(-30, Math.min(30, rot.y * this.sensitivity)));
      core.setParameterValueById("ParamAngleY", Math.max(-30, Math.min(30, rot.x * this.sensitivity)));
      core.setParameterValueById("ParamAngleZ", Math.max(-30, Math.min(30, rot.z * this.sensitivity)));
      core.setParameterValueById("ParamEyeLOpen", 1 - (bs.eyeBlinkLeft || 0));
      core.setParameterValueById("ParamEyeROpen", 1 - (bs.eyeBlinkRight || 0));
      core.setParameterValueById("ParamMouthOpenY", Math.min(1, (bs.jawOpen || 0) * 1.4));
      core.setParameterValueById(
        "ParamMouthForm",
        ((bs.mouthSmileLeft || 0) + (bs.mouthSmileRight || 0)) * 0.5
      );
    }
  }
}
