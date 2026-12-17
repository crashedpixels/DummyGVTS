// OpenVTS 2D Rigged Avatar Engine + Multi-Layer Rig Importer & On-the-Fly Dimension Editor

class Spring {
  constructor(stiffness = 140, damping = 14) {
    this.stiffness = stiffness;
    this.damping = damping;
    this.value = 0;
    this.velocity = 0;
  }

  step(target, dt) {
    const force = (target - this.value) * this.stiffness;
    this.velocity += (force - this.velocity * this.damping) * dt;
    this.value += this.velocity * dt;
    return this.value;
  }
}

export function createDefaultRigConfig() {
  return {
    global: {
      scaleX: 1.0,
      scaleY: 1.0,
      rot: 0,
      mirrorX: false,
    },
    parts: {
      body:      { label: "Body & Outfit", x: 0, y: 0, scaleX: 1, scaleY: 1, rot: 0, opacity: 1, parallax: 1 },
      face:      { label: "Head & Face",   x: 0, y: 0, scaleX: 1, scaleY: 1, rot: 0, opacity: 1, parallax: 1 },
      leftEar:   { label: "Left Ear",      x: 0, y: 0, scaleX: 1, scaleY: 1, rot: 0, opacity: 1, parallax: 1 },
      rightEar:  { label: "Right Ear",     x: 0, y: 0, scaleX: 1, scaleY: 1, rot: 0, opacity: 1, parallax: 1 },
      eyes:      { label: "Eyes",          x: 0, y: 0, scaleX: 1, scaleY: 1, rot: 0, opacity: 1, parallax: 1 },
      brows:     { label: "Eyebrows",      x: 0, y: 0, scaleX: 1, scaleY: 1, rot: 0, opacity: 1, parallax: 1 },
      mouth:     { label: "Mouth & Nose",  x: 0, y: 0, scaleX: 1, scaleY: 1, rot: 0, opacity: 1, parallax: 1 },
      frontHair: { label: "Front Bangs",   x: 0, y: 0, scaleX: 1, scaleY: 1, rot: 0, opacity: 1, parallax: 1 },
      backHair:  { label: "Back Hair",     x: 0, y: 0, scaleX: 1, scaleY: 1, rot: 0, opacity: 1, parallax: 1 },
    },
    customLayers: [],
    standaloneMode: false,
  };
}

export function classifyLayerFromFilename(filename) {
  const name = filename.toLowerCase();
  if (/back.?hair|hair.?back|rear|tail|wing|cape/.test(name)) {
    return { anchor: "back", parallax: 0.75, z: 10 };
  }
  if (/body|torso|outfit|cloth|shirt|hoodie|jacket|dress|arm|neck/.test(name)) {
    return { anchor: "body", parallax: 0.35, z: 20 };
  }
  if (/head|face|skin|base/.test(name)) {
    return { anchor: "head", parallax: 1.0, z: 30 };
  }
  if (/blush|cheek/.test(name)) {
    return { anchor: "head", parallax: 1.05, z: 35 };
  }
  if (/eye|iris|pupil|sclera|lash/.test(name)) {
    return { anchor: "head", parallax: 1.25, z: 45 };
  }
  if (/mouth|lip|jaw|teeth|tongue|nose/.test(name)) {
    return { anchor: "head", parallax: 1.22, z: 48 };
  }
  if (/brow/.test(name)) {
    return { anchor: "head", parallax: 1.28, z: 52 };
  }
  if (/bang|front.?hair|hair.?front|fringe|side.?lock|ahoge/.test(name)) {
    return { anchor: "head", parallax: 1.38, z: 60 };
  }
  if (/ear|horn|halo|hat|glasses|headset|bow|crown|acc/.test(name)) {
    return { anchor: "head", parallax: 1.4, z: 70 };
  }
  return { anchor: "head", parallax: 1.0, z: 50 };
}

export class Avatar2DRenderer {
  constructor(canvas) {
    this.canvas = canvas;
    this.ctx = canvas.getContext("2d");
    this.offsetX = 0;
    this.offsetY = 0;
    this.scale = 1.0;
    this.physicsScale = 1.0;
    this.sensitivity = 1.0;
    this.rimIntensity = 0.65;
    this.expression = "neutral";
    this.customImage = null;
    this.rigConfig = createDefaultRigConfig();
    this._imageCache = new Map();

    this.hairSpringX = new Spring(130, 11);
    this.hairSpringY = new Spring(150, 12);
    this.earSpringL = new Spring(170, 10);
    this.earSpringR = new Spring(170, 10);
    this._lastTime = performance.now();
  }

  setCustomImage(img) {
    this.customImage = img;
    this.rigConfig.standaloneMode = false;
  }

  clearCustomImage() {
    this.customImage = null;
    this.rigConfig.standaloneMode = false;
  }

  _withPartTransform(ctx, partKey, fn) {
    const p = this.rigConfig.parts[partKey] || { x: 0, y: 0, scaleX: 1, scaleY: 1, rot: 0, opacity: 1 };
    if (p.opacity <= 0.01) return;
    ctx.save();
    ctx.globalAlpha *= p.opacity;
    ctx.translate(p.x, p.y);
    ctx.rotate((p.rot * Math.PI) / 180);
    ctx.scale(p.scaleX, p.scaleY);
    fn();
    ctx.restore();
  }

  _getLayerImage(src) {
    if (!src) return null;
    let entry = this._imageCache.get(src);
    if (!entry) {
      const img = new Image();
      entry = { img, loaded: false };
      img.onload = () => { entry.loaded = true; };
      img.src = src;
      this._imageCache.set(src, entry);
    }
    return entry.loaded ? entry.img : null;
  }

  resize() {
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const w = this.canvas.clientWidth || window.innerWidth;
    const h = this.canvas.clientHeight || window.innerHeight;
    if (this.canvas.width !== Math.floor(w * dpr) || this.canvas.height !== Math.floor(h * dpr)) {
      this.canvas.width = Math.floor(w * dpr);
      this.canvas.height = Math.floor(h * dpr);
    }
    return { w, h, dpr };
  }

  render(frame) {
    const now = performance.now();
    const dt = Math.min(0.05, Math.max(0.001, (now - this._lastTime) / 1000));
    this._lastTime = now;

    const { w, h, dpr } = this.resize();
    const ctx = this.ctx;
    ctx.save();
    ctx.scale(dpr, dpr);
    ctx.clearRect(0, 0, w, h);

    const rot = frame?.headRot || { x: 0, y: 0, z: 0 };
    const bs = frame?.blendshapes || {};

    const yaw = Math.max(-1.2, Math.min(1.2, (rot.y / 25) * this.sensitivity));
    const pitch = Math.max(-1.2, Math.min(1.2, (rot.x / 22) * this.sensitivity));
    const roll = ((rot.z * this.sensitivity) * Math.PI) / 180;

    const pScale = this.physicsScale;
    const hairLagX = this.hairSpringX.step(-yaw * 18 * pScale, dt);
    const hairLagY = this.hairSpringY.step(-pitch * 12 * pScale, dt);
    const earBounceL = this.earSpringL.step((-pitch * 0.12 + yaw * 0.08) * pScale, dt);
    const earBounceR = this.earSpringR.step((-pitch * 0.12 - yaw * 0.08) * pScale, dt);

    const g = this.rigConfig.global || { scaleX: 1, scaleY: 1, rot: 0, mirrorX: false };
    const cx = w * 0.5 + this.offsetX;
    const cy = h * 0.54 + this.offsetY;
    const baseSize = Math.min(w, h) * 0.42 * this.scale;
    const breathe = Math.sin(now * 0.0022) * 3.5;

    ctx.translate(cx, cy + breathe);
    ctx.rotate(((g.rot || 0) * Math.PI) / 180);
    ctx.scale((g.mirrorX ? -1 : 1) * (g.scaleX || 1), g.scaleY || 1);

    // Multi-layer imported rig mode (standalone layers only)
    if (this.rigConfig.standaloneMode) {
      this._renderCustomLayers(ctx, baseSize, yaw, pitch, bs, "back", hairLagX, hairLagY, true);
      this._renderCustomLayers(ctx, baseSize, yaw, pitch, bs, "body", hairLagX, hairLagY, true);
      ctx.save();
      ctx.rotate(roll * 0.55);
      this._renderCustomLayers(ctx, baseSize, yaw, pitch, bs, "head", hairLagX, hairLagY, true);
      ctx.restore();
      this._renderCustomLayers(ctx, baseSize, yaw, pitch, bs, "world", hairLagX, hairLagY, false);
      ctx.restore();
      return;
    }

    if (this.customImage) {
      this._renderCustomLayers(ctx, baseSize, yaw, pitch, bs, "back", hairLagX, hairLagY, false);
      this._renderCustomPuppet(ctx, baseSize, yaw, pitch, roll, bs, hairLagY);
      this._renderCustomLayers(ctx, baseSize, yaw, pitch, bs, "head", hairLagX, hairLagY, false);
      this._renderCustomLayers(ctx, baseSize, yaw, pitch, bs, "body", hairLagX, hairLagY, false);
      this._renderCustomLayers(ctx, baseSize, yaw, pitch, bs, "world", hairLagX, hairLagY, false);
      ctx.restore();
      return;
    }

    if (this.rimIntensity > 0.01) {
      const grad = ctx.createRadialGradient(0, -baseSize * 0.15, baseSize * 0.2, 0, 0, baseSize * 1.45);
      grad.addColorStop(0, `rgba(124, 92, 255, ${0.24 * this.rimIntensity})`);
      grad.addColorStop(0.55, `rgba(0, 210, 255, ${0.12 * this.rimIntensity})`);
      grad.addColorStop(1, "rgba(0,0,0,0)");
      ctx.fillStyle = grad;
      ctx.beginPath();
      ctx.arc(0, 0, baseSize * 1.45, 0, Math.PI * 2);
      ctx.fill();
    }

    this._renderCustomLayers(ctx, baseSize, yaw, pitch, bs, "back", hairLagX, hairLagY, false);

    ctx.save();
    const bodyPar = this.rigConfig.parts.body?.parallax ?? 1;
    ctx.translate(yaw * 6 * bodyPar, pitch * 4 * bodyPar);
    this._withPartTransform(ctx, "body", () => this._drawBody(ctx, baseSize, yaw));
    this._renderCustomLayers(ctx, baseSize, yaw, pitch, bs, "body", hairLagX, hairLagY, false);
    ctx.restore();

    ctx.save();
    const facePar = this.rigConfig.parts.face?.parallax ?? 1;
    ctx.translate(yaw * 16 * facePar, pitch * 12 * facePar);
    ctx.rotate(roll * 0.65);

    ctx.save();
    const bhPar = this.rigConfig.parts.backHair?.parallax ?? 1;
    ctx.translate(-yaw * 8 * bhPar + hairLagX * 0.8, -pitch * 4 * bhPar + hairLagY * 0.7);
    this._withPartTransform(ctx, "backHair", () => this._drawBackHair(ctx, baseSize));
    ctx.restore();

    this._withPartTransform(ctx, "leftEar", () => this._drawFoxEar(ctx, -1, baseSize, yaw, pitch, earBounceL));
    this._withPartTransform(ctx, "rightEar", () => this._drawFoxEar(ctx, 1, baseSize, yaw, pitch, earBounceR));

    this._withPartTransform(ctx, "face", () => {
      this._drawFaceBase(ctx, baseSize, yaw, pitch);
      this._drawCheeks(ctx, baseSize, yaw, pitch, bs);
    });

    this._withPartTransform(ctx, "eyes", () => {
      this._drawEye(ctx, -1, baseSize, yaw, pitch, bs);
      this._drawEye(ctx, 1, baseSize, yaw, pitch, bs);
    });
    this._withPartTransform(ctx, "brows", () => {
      this._drawBrow(ctx, -1, baseSize, yaw, pitch, bs);
      this._drawBrow(ctx, 1, baseSize, yaw, pitch, bs);
    });

    this._withPartTransform(ctx, "mouth", () => {
      this._drawNoseAndMouth(ctx, baseSize, yaw, pitch, bs);
    });

    ctx.save();
    const fhPar = this.rigConfig.parts.frontHair?.parallax ?? 1;
    ctx.translate(yaw * 6 * fhPar + hairLagX * 0.45, pitch * 3 * fhPar + hairLagY * 0.35);
    this._withPartTransform(ctx, "frontHair", () => this._drawFrontHair(ctx, baseSize));
    ctx.restore();

    this._renderCustomLayers(ctx, baseSize, yaw, pitch, bs, "head", hairLagX, hairLagY, false);

    ctx.restore(); // end head

    this._renderCustomLayers(ctx, baseSize, yaw, pitch, bs, "world", hairLagX, hairLagY, false);
    ctx.restore();
  }

  _renderCustomLayers(ctx, s, yaw, pitch, bs, anchor, hairLagX, hairLagY, fullSize) {
    const layers = this.rigConfig.customLayers || [];
    for (const layer of layers) {
      if (layer.visible === false || (layer.anchor || "head") !== anchor) continue;

      // Optional reactive visibility (talk / blink)
      if (layer.reactive === "talk" && (bs.jawOpen || 0) < 0.14) continue;
      if (layer.reactive === "blink" && (bs.eyeBlinkLeft || 0) < 0.7) continue;

      ctx.save();
      const par = layer.parallax ?? 1;
      const lagX = anchor === "back" ? hairLagX * 0.45 : 0;
      const lagY = anchor === "back" ? hairLagY * 0.35 : 0;
      const multX = anchor === "world" ? 0 : yaw * 10 * par;
      const multY = anchor === "world" ? 0 : pitch * 8 * par;

      ctx.globalAlpha *= layer.opacity ?? 1;
      ctx.translate((layer.x || 0) + multX + lagX, (layer.y || 0) + multY + lagY);
      ctx.rotate(((layer.rot || 0) * Math.PI) / 180);
      ctx.scale(layer.scaleX ?? 1, layer.scaleY ?? 1);

      if (layer.builtinType) {
        this._drawBuiltinAccessory(ctx, layer.builtinType, s);
      } else if (layer.src) {
        const img = this._getLayerImage(layer.src);
        if (img) {
          const aspect = img.width / Math.max(1, img.height);
          const h = fullSize ? s * 2.1 : s * 0.65;
          const w = h * aspect;
          ctx.drawImage(img, -w / 2, -h / 2, w, h);
        }
      }
      ctx.restore();
    }
  }

  _drawBuiltinAccessory(ctx, type, s) {
    if (type === "halo") {
      ctx.save();
      ctx.translate(0, -s * 0.85);
      ctx.strokeStyle = "#ffe66d";
      ctx.shadowColor = "#ffe66d";
      ctx.shadowBlur = 14;
      ctx.lineWidth = 5;
      ctx.beginPath();
      ctx.ellipse(0, 0, s * 0.34, s * 0.08, 0, 0, Math.PI * 2);
      ctx.stroke();
      ctx.restore();
    } else if (type === "glasses") {
      ctx.save();
      ctx.translate(0, -s * 0.03);
      ctx.strokeStyle = "#00d2ff";
      ctx.fillStyle = "rgba(0, 210, 255, 0.12)";
      ctx.lineWidth = 3.5;
      for (const side of [-1, 1]) {
        ctx.beginPath();
        ctx.roundRect(side * s * 0.22 - s * 0.15, -s * 0.11, s * 0.3, s * 0.22, 8);
        ctx.fill();
        ctx.stroke();
      }
      ctx.beginPath();
      ctx.moveTo(-s * 0.07, -s * 0.02);
      ctx.lineTo(s * 0.07, -s * 0.02);
      ctx.stroke();
      ctx.restore();
    } else if (type === "horns") {
      ctx.fillStyle = "#ff5e9c";
      for (const side of [-1, 1]) {
        ctx.beginPath();
        ctx.moveTo(side * s * 0.22, -s * 0.52);
        ctx.quadraticCurveTo(side * s * 0.42, -s * 0.92, side * s * 0.18, -s * 0.96);
        ctx.quadraticCurveTo(side * s * 0.22, -s * 0.7, side * s * 0.12, -s * 0.54);
        ctx.closePath();
        ctx.fill();
      }
    } else if (type === "headphones") {
      ctx.save();
      ctx.strokeStyle = "#7c5cff";
      ctx.lineWidth = 10;
      ctx.beginPath();
      ctx.arc(0, -s * 0.15, s * 0.62, Math.PI * 1.05, Math.PI * 1.95);
      ctx.stroke();
      ctx.fillStyle = "#22263e";
      ctx.strokeStyle = "#00d2ff";
      ctx.lineWidth = 3;
      for (const side of [-1, 1]) {
        ctx.beginPath();
        ctx.roundRect(side * s * 0.57 - s * 0.07, -s * 0.16, s * 0.14, s * 0.3, 10);
        ctx.fill();
        ctx.stroke();
      }
      ctx.restore();
    } else if (type === "bow") {
      ctx.save();
      ctx.translate(s * 0.34, -s * 0.46);
      ctx.rotate(0.3);
      ctx.fillStyle = "#ff5e9c";
      ctx.beginPath();
      ctx.moveTo(0, 0);
      ctx.lineTo(-s * 0.14, -s * 0.08);
      ctx.lineTo(-s * 0.14, s * 0.08);
      ctx.closePath();
      ctx.moveTo(0, 0);
      ctx.lineTo(s * 0.14, -s * 0.08);
      ctx.lineTo(s * 0.14, s * 0.08);
      ctx.closePath();
      ctx.fill();
      ctx.beginPath();
      ctx.arc(0, 0, s * 0.035, 0, Math.PI * 2);
      ctx.fillStyle = "#ffe66d";
      ctx.fill();
      ctx.restore();
    } else if (type === "crown") {
      ctx.save();
      ctx.translate(0, -s * 0.66);
      ctx.fillStyle = "#ffd166";
      ctx.strokeStyle = "#b57c00";
      ctx.lineWidth = 3;
      ctx.beginPath();
      ctx.moveTo(-s * 0.24, s * 0.12);
      ctx.lineTo(-s * 0.28, -s * 0.14);
      ctx.lineTo(-s * 0.11, -s * 0.02);
      ctx.lineTo(0, -s * 0.2);
      ctx.lineTo(s * 0.11, -s * 0.02);
      ctx.lineTo(s * 0.28, -s * 0.14);
      ctx.lineTo(s * 0.24, s * 0.12);
      ctx.closePath();
      ctx.fill();
      ctx.stroke();
      ctx.restore();
    } else if (type === "sparkles") {
      ctx.fillStyle = "#ffe66d";
      const pts = [[-0.55, -0.45, 0.08], [0.58, -0.35, 0.07], [0.48, 0.22, 0.06], [-0.52, 0.18, 0.05]];
      for (const [px, py, pr] of pts) {
        ctx.save();
        ctx.translate(px * s, py * s);
        ctx.beginPath();
        ctx.moveTo(0, -pr * s);
        ctx.quadraticCurveTo(0, 0, pr * s, 0);
        ctx.quadraticCurveTo(0, 0, 0, pr * s);
        ctx.quadraticCurveTo(0, 0, -pr * s, 0);
        ctx.quadraticCurveTo(0, 0, 0, -pr * s);
        ctx.fill();
        ctx.restore();
      }
    } else if (type === "sweatdrop") {
      ctx.save();
      ctx.translate(s * 0.36, -s * 0.26);
      ctx.fillStyle = "#66d9ff";
      ctx.strokeStyle = "#2288bb";
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.moveTo(0, -s * 0.12);
      ctx.quadraticCurveTo(s * 0.09, s * 0.02, 0, s * 0.09);
      ctx.quadraticCurveTo(-s * 0.09, s * 0.02, 0, -s * 0.12);
      ctx.fill();
      ctx.stroke();
      ctx.restore();
    } else if (type === "mic") {
      ctx.save();
      ctx.translate(s * 0.36, s * 0.42);
      ctx.rotate(-0.35);
      ctx.fillStyle = "#2b2f45";
      ctx.strokeStyle = "#00d2ff";
      ctx.lineWidth = 2.5;
      ctx.beginPath();
      ctx.roundRect(-s * 0.07, -s * 0.14, s * 0.14, s * 0.26, 12);
      ctx.fill();
      ctx.stroke();
      ctx.fillStyle = "#181b28";
      ctx.fillRect(-s * 0.018, s * 0.12, s * 0.036, s * 0.28);
      ctx.restore();
    }
  }

  _renderCustomPuppet(ctx, baseSize, yaw, pitch, roll, bs, bounce) {
    const img = this.customImage;
    const aspect = img.width / Math.max(1, img.height);
    const drawH = baseSize * 2.1;
    const drawW = drawH * aspect;
    const jaw = bs.jawOpen || 0;
    ctx.translate(yaw * 14, pitch * 10 - jaw * 8 + bounce * 0.2);
    ctx.rotate(roll * 0.55);
    ctx.scale(1 + jaw * 0.02, 1 - jaw * 0.025);
    ctx.drawImage(img, -drawW / 2, -drawH * 0.55, drawW, drawH);
  }

  _drawBody(ctx, s, yaw) {
    const yTop = s * 0.52;
    ctx.fillStyle = "#22263e";
    ctx.beginPath();
    ctx.moveTo(-s * 0.72, s * 1.18);
    ctx.quadraticCurveTo(-s * 0.65, yTop + s * 0.05, -s * 0.25, yTop);
    ctx.lineTo(s * 0.25, yTop);
    ctx.quadraticCurveTo(s * 0.65, yTop + s * 0.05, s * 0.72, s * 1.18);
    ctx.closePath();
    ctx.fill();

    ctx.fillStyle = "#7c5cff";
    ctx.beginPath();
    ctx.ellipse(yaw * 4, yTop + s * 0.08, s * 0.32, s * 0.11, 0, 0, Math.PI * 2);
    ctx.fill();

    ctx.fillStyle = "#ff5e9c";
    ctx.beginPath();
    ctx.arc(yaw * 5, yTop + s * 0.16, s * 0.065, 0, Math.PI * 2);
    ctx.fill();
  }

  _drawBackHair(ctx, s) {
    const grad = ctx.createLinearGradient(0, -s * 0.9, 0, s * 0.95);
    grad.addColorStop(0, "#2f2a57");
    grad.addColorStop(1, "#1b1836");
    ctx.fillStyle = grad;
    ctx.beginPath();
    ctx.moveTo(-s * 0.68, -s * 0.25);
    ctx.quadraticCurveTo(-s * 0.92, s * 0.4, -s * 0.76, s * 0.96);
    ctx.quadraticCurveTo(-s * 0.45, s * 0.88, -s * 0.35, s * 0.7);
    ctx.lineTo(s * 0.35, s * 0.7);
    ctx.quadraticCurveTo(s * 0.45, s * 0.88, s * 0.76, s * 0.96);
    ctx.quadraticCurveTo(s * 0.92, s * 0.4, s * 0.68, -s * 0.25);
    ctx.arc(0, -s * 0.2, s * 0.68, 0, Math.PI, true);
    ctx.closePath();
    ctx.fill();
  }

  _drawFoxEar(ctx, side, s, yaw, pitch, bounce) {
    ctx.save();
    ctx.translate(side * s * 0.42 + yaw * 4, -s * 0.68 + pitch * 3);
    ctx.rotate(side * 0.28 + bounce);
    ctx.fillStyle = "#363066";
    ctx.beginPath();
    ctx.moveTo(-s * 0.22, s * 0.14);
    ctx.quadraticCurveTo(0, -s * 0.56, side * s * 0.24, -s * 0.48);
    ctx.quadraticCurveTo(s * 0.24, -s * 0.05, s * 0.16, s * 0.16);
    ctx.closePath();
    ctx.fill();
    ctx.fillStyle = "#ff85b3";
    ctx.beginPath();
    ctx.moveTo(-s * 0.11, s * 0.08);
    ctx.quadraticCurveTo(0, -s * 0.36, side * s * 0.14, -s * 0.32);
    ctx.quadraticCurveTo(s * 0.12, -s * 0.02, s * 0.08, s * 0.1);
    ctx.closePath();
    ctx.fill();
    ctx.restore();
  }

  _drawFaceBase(ctx, s, yaw, pitch) {
    ctx.fillStyle = "#f4cbb8";
    ctx.fillRect(-s * 0.13, s * 0.38, s * 0.26, s * 0.22);
    const skin = ctx.createRadialGradient(-s * 0.1, -s * 0.15, s * 0.1, 0, 0, s * 0.65);
    skin.addColorStop(0, "#fff0e6");
    skin.addColorStop(1, "#f7d5c4");
    ctx.fillStyle = skin;
    ctx.strokeStyle = "#5b3b44";
    ctx.lineWidth = 2.4;
    ctx.beginPath();
    ctx.moveTo(-s * 0.52, -s * 0.18);
    ctx.bezierCurveTo(-s * 0.54, s * 0.25, -s * 0.28, s * 0.48, yaw * 6, s * 0.52 + pitch * 4);
    ctx.bezierCurveTo(s * 0.28, s * 0.48, s * 0.54, s * 0.25, s * 0.52, -s * 0.18);
    ctx.bezierCurveTo(s * 0.52, -s * 0.62, -s * 0.52, -s * 0.62, -s * 0.52, -s * 0.18);
    ctx.closePath();
    ctx.fill();
    ctx.stroke();
  }

  _drawCheeks(ctx, s, yaw, pitch, bs) {
    const smile = ((bs.mouthSmileLeft || 0) + (bs.mouthSmileRight || 0)) * 0.5;
    const isBlush = this.expression === "blush" || this.expression === "happy";
    const alpha = isBlush ? 0.58 : 0.22 + smile * 0.25;
    for (const side of [-1, 1]) {
      const cx = side * s * 0.3 + yaw * 10;
      const cy = s * 0.14 + pitch * 8;
      const grad = ctx.createRadialGradient(cx, cy, 2, cx, cy, s * 0.13);
      grad.addColorStop(0, `rgba(255, 105, 145, ${alpha})`);
      grad.addColorStop(1, "rgba(255, 105, 145, 0)");
      ctx.fillStyle = grad;
      ctx.beginPath();
      ctx.arc(cx, cy, s * 0.13, 0, Math.PI * 2);
      ctx.fill();
    }
  }

  _drawEye(ctx, side, s, yaw, pitch, bs) {
    const isLeft = side < 0;
    let blink = isLeft ? (bs.eyeBlinkLeft || 0) : (bs.eyeBlinkRight || 0);
    const wide = isLeft ? (bs.eyeWideLeft || 0) : (bs.eyeWideRight || 0);
    if (this.expression === "wink" && !isLeft) blink = 1.0;
    if (this.expression === "happy") blink = Math.max(blink, 0.92);
    const ew = s * 0.13;
    const eh = s * 0.14 * (1 + wide * 0.25);

    ctx.save();
    ctx.translate(side * s * 0.22 + yaw * 12, -s * 0.03 + pitch * 10);
    if (blink > 0.78) {
      ctx.strokeStyle = "#33223a";
      ctx.lineWidth = 3.5;
      ctx.lineCap = "round";
      ctx.beginPath();
      if (this.expression === "happy" || this.expression === "wink") {
        ctx.arc(0, eh * 0.15, ew * 0.85, Math.PI * 1.15, Math.PI * 1.85);
      } else {
        ctx.moveTo(-ew * 0.85, 0);
        ctx.quadraticCurveTo(0, eh * 0.28, ew * 0.85, 0);
      }
      ctx.stroke();
      ctx.restore();
      return;
    }

    const openFactor = Math.max(0.12, 1.0 - blink);
    ctx.fillStyle = "#ffffff";
    ctx.beginPath();
    ctx.ellipse(0, 0, ew, eh * openFactor, 0, 0, Math.PI * 2);
    ctx.fill();

    ctx.save();
    ctx.beginPath();
    ctx.ellipse(0, 0, ew, eh * openFactor, 0, 0, Math.PI * 2);
    ctx.clip();

    const lookX = ((bs.eyeLookOutLeft || 0) - (bs.eyeLookInLeft || 0)) * (isLeft ? -1 : 1);
    const lookY = ((bs.eyeLookDownLeft || 0) - (bs.eyeLookUpLeft || 0));
    const gx = lookX * ew * 0.35;
    const gy = lookY * eh * 0.32;

    const irisGrad = ctx.createLinearGradient(0, -eh * 0.7, 0, eh * 0.7);
    irisGrad.addColorStop(0, "#4c35b8");
    irisGrad.addColorStop(0.6, "#7c5cff");
    irisGrad.addColorStop(1, "#00d2ff");
    ctx.fillStyle = irisGrad;
    ctx.beginPath();
    ctx.ellipse(gx, gy, ew * 0.62, eh * 0.75, 0, 0, Math.PI * 2);
    ctx.fill();

    ctx.fillStyle = "#17112b";
    ctx.beginPath();
    ctx.ellipse(gx, gy, ew * 0.28, eh * 0.35, 0, 0, Math.PI * 2);
    ctx.fill();

    if (this.expression === "starry") {
      ctx.fillStyle = "#ffe66d";
      ctx.beginPath();
      ctx.arc(gx, gy, ew * 0.22, 0, Math.PI * 2);
      ctx.fill();
    }

    ctx.fillStyle = "#ffffff";
    ctx.beginPath();
    ctx.arc(gx - ew * 0.22, gy - eh * 0.28, ew * 0.16, 0, Math.PI * 2);
    ctx.arc(gx + ew * 0.18, gy + eh * 0.2, ew * 0.08, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();

    ctx.strokeStyle = "#2b1d36";
    ctx.lineWidth = 4.2;
    ctx.lineCap = "round";
    ctx.beginPath();
    ctx.ellipse(0, 0, ew * 1.04, eh * openFactor, 0, Math.PI * 1.08, Math.PI * 1.92);
    ctx.stroke();
    ctx.restore();
  }

  _drawBrow(ctx, side, s, yaw, pitch, bs) {
    const isLeft = side < 0;
    const up = (bs.browInnerUp || 0) * 0.6 + (isLeft ? (bs.browOuterUpLeft || 0) : (bs.browOuterUpRight || 0)) * 0.4;
    const down = isLeft ? (bs.browDownLeft || 0) : (bs.browDownRight || 0);
    let offsetY = -up * 12 + down * 10;
    let tilt = side * (down * 0.25 - up * 0.18);
    if (this.expression === "angry") { offsetY += 6; tilt = side * 0.32; }
    else if (this.expression === "surprised") { offsetY -= 10; }
    ctx.save();
    ctx.translate(side * s * 0.22 + yaw * 12, -s * 0.21 + pitch * 10 + offsetY);
    ctx.rotate(tilt);
    ctx.strokeStyle = "#362b5c";
    ctx.lineWidth = 3.2;
    ctx.lineCap = "round";
    ctx.beginPath();
    ctx.moveTo(-s * 0.1, 0);
    ctx.quadraticCurveTo(0, -s * 0.035, s * 0.1, 0);
    ctx.stroke();
    ctx.restore();
  }

  _drawNoseAndMouth(ctx, s, yaw, pitch, bs) {
    ctx.fillStyle = "#d99d8d";
    ctx.beginPath();
    ctx.arc(yaw * 13, s * 0.13 + pitch * 10, 2.4, 0, Math.PI * 2);
    ctx.fill();

    const jaw = Math.min(1, (bs.jawOpen || 0) * 1.35);
    const smile = ((bs.mouthSmileLeft || 0) + (bs.mouthSmileRight || 0)) * 0.5;
    const pucker = bs.mouthPucker || 0;
    ctx.save();
    ctx.translate(yaw * 12, s * 0.28 + pitch * 10);

    if (this.expression === "cat" && jaw < 0.15) {
      ctx.strokeStyle = "#5b3b44";
      ctx.lineWidth = 2.6;
      ctx.lineCap = "round";
      ctx.beginPath();
      ctx.arc(-s * 0.045, 0, s * 0.045, 0, Math.PI);
      ctx.arc(s * 0.045, 0, s * 0.045, 0, Math.PI);
      ctx.stroke();
      ctx.restore();
      return;
    }

    if (jaw > 0.08 || this.expression === "surprised") {
      const openH = Math.max(jaw, this.expression === "surprised" ? 0.55 : 0) * s * 0.12;
      const openW = s * (0.11 - pucker * 0.04 + smile * 0.03);
      ctx.fillStyle = "#7a233b";
      ctx.strokeStyle = "#4d232f";
      ctx.lineWidth = 2.2;
      ctx.beginPath();
      ctx.ellipse(0, openH * 0.25, openW, Math.max(4, openH), 0, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();
      ctx.fillStyle = "#ff7597";
      ctx.beginPath();
      ctx.ellipse(0, openH * 0.65, openW * 0.55, Math.max(2, openH * 0.38), 0, 0, Math.PI * 2);
      ctx.fill();
    } else {
      ctx.strokeStyle = "#5b3b44";
      ctx.lineWidth = 2.6;
      ctx.lineCap = "round";
      ctx.beginPath();
      const mw = s * 0.11;
      const curve = (smile - 0.15) * s * 0.07;
      ctx.moveTo(-mw, -curve * 0.3);
      ctx.quadraticCurveTo(0, curve, mw, -curve * 0.3);
      ctx.stroke();
    }
    ctx.restore();
  }

  _drawFrontHair(ctx, s) {
    const grad = ctx.createLinearGradient(0, -s * 0.72, 0, s * 0.2);
    grad.addColorStop(0, "#433c7a");
    grad.addColorStop(1, "#2a2452");
    ctx.fillStyle = grad;
    ctx.beginPath();
    ctx.arc(0, -s * 0.18, s * 0.56, Math.PI * 1.02, Math.PI * 1.98);
    ctx.quadraticCurveTo(s * 0.52, -s * 0.05, s * 0.42, s * 0.06);
    ctx.quadraticCurveTo(s * 0.34, -s * 0.18, s * 0.24, -s * 0.04);
    ctx.quadraticCurveTo(s * 0.14, -s * 0.24, s * 0.02, -s * 0.02);
    ctx.quadraticCurveTo(-s * 0.08, -s * 0.24, -s * 0.22, -s * 0.03);
    ctx.quadraticCurveTo(-s * 0.34, -s * 0.18, -s * 0.44, s * 0.06);
    ctx.quadraticCurveTo(-s * 0.54, -s * 0.05, -s * 0.56, -s * 0.18);
    ctx.closePath();
    ctx.fill();
    for (const side of [-1, 1]) {
      ctx.beginPath();
      ctx.moveTo(side * s * 0.48, -s * 0.24);
      ctx.quadraticCurveTo(side * s * 0.64, s * 0.18, side * s * 0.48, s * 0.56);
      ctx.quadraticCurveTo(side * s * 0.44, s * 0.24, side * s * 0.42, -s * 0.14);
      ctx.closePath();
      ctx.fill();
    }
    ctx.strokeStyle = "rgba(180, 170, 255, 0.35)";
    ctx.lineWidth = 4;
    ctx.lineCap = "round";
    ctx.beginPath();
    ctx.arc(0, -s * 0.24, s * 0.42, Math.PI * 1.2, Math.PI * 1.75);
    ctx.stroke();
  }
}
