// OpenVTS Browser-Side Open-Source Trackers
// 1. Microphone Audio Lip-Sync Tracker (Web Audio API - works 100% offline)
// 2. Webcam Face Landmarker Tracker (MediaPipe Tasks Vision - optional CDN)

export class MicLipSyncTracker {
  constructor() {
    this.active = false;
    this.stream = null;
    this.ctx = null;
    this.analyser = null;
    this.data = null;
    this.gain = 2.6;
    this.threshold = 0.04;
    this.smoothJaw = 0;
  }

  async start() {
    if (this.active) return true;
    const stream = await navigator.mediaDevices.getUserMedia({ audio: true, video: false });
    this.stream = stream;
    this.ctx = new (window.AudioContext || window.webkitAudioContext)();
    const src = this.ctx.createMediaStreamSource(stream);
    this.analyser = this.ctx.createAnalyser();
    this.analyser.fftSize = 256;
    this.analyser.smoothingTimeConstant = 0.6;
    src.connect(this.analyser);
    this.data = new Uint8Array(this.analyser.frequencyBinCount);
    this.active = true;
    return true;
  }

  stop() {
    this.active = false;
    if (this.stream) {
      this.stream.getTracks().forEach((t) => t.stop());
      this.stream = null;
    }
    if (this.ctx) {
      this.ctx.close().catch(() => {});
      this.ctx = null;
    }
    this.analyser = null;
    this.smoothJaw = 0;
  }

  getJawOpen() {
    if (!this.active || !this.analyser || !this.data) return 0;
    this.analyser.getByteTimeDomainData(this.data);
    let sum = 0;
    for (let i = 0; i < this.data.length; i++) {
      const v = (this.data[i] - 128) / 128;
      sum += v * v;
    }
    const rms = Math.sqrt(sum / this.data.length);
    const raw = rms > this.threshold ? Math.min(1, (rms - this.threshold) * this.gain * 3.0) : 0;
    this.smoothJaw = this.smoothJaw * 0.65 + raw * 0.35;
    return this.smoothJaw;
  }
}

export class WebcamFaceTracker {
  constructor() {
    this.active = false;
    this.video = null;
    this.stream = null;
    this.landmarker = null;
    this.lastFrame = null;
    this._lastVideoTime = -1;
  }

  async start(previewVideoEl) {
    if (this.active) return true;
    const stream = await navigator.mediaDevices.getUserMedia({
      video: { width: 640, height: 480, facingMode: "user" },
      audio: false,
    });
    this.stream = stream;
    this.video = previewVideoEl || document.createElement("video");
    this.video.srcObject = stream;
    this.video.muted = true;
    this.video.playsInline = true;
    await this.video.play();

    const visionMod = await import("https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@0.10.14");
    const filesetResolver = await visionMod.FilesetResolver.forVisionTasks(
      "https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@0.10.14/wasm"
    );
    this.landmarker = await visionMod.FaceLandmarker.createFromOptions(filesetResolver, {
      baseOptions: {
        modelAssetPath:
          "https://storage.googleapis.com/mediapipe-models/face_landmarker/face_landmarker/float16/1/face_landmarker.task",
      },
      outputFaceBlendshapes: true,
      outputFacialTransformationMatrixes: true,
      runningMode: "VIDEO",
      numFaces: 1,
    });
    this.active = true;
    return true;
  }

  stop() {
    this.active = false;
    if (this.stream) {
      this.stream.getTracks().forEach((t) => t.stop());
      this.stream = null;
    }
    if (this.video) {
      this.video.srcObject = null;
    }
    this.landmarker = null;
    this.lastFrame = null;
  }

  sample() {
    if (!this.active || !this.landmarker || !this.video || this.video.readyState < 2) {
      return this.lastFrame;
    }
    if (this.video.currentTime === this._lastVideoTime) return this.lastFrame;
    this._lastVideoTime = this.video.currentTime;

    const result = this.landmarker.detectForVideo(this.video, performance.now());
    if (!result.faceBlendshapes || !result.faceBlendshapes.length) {
      return this.lastFrame;
    }

    const bs = {};
    for (const cat of result.faceBlendshapes[0].categories) {
      bs[cat.categoryName] = cat.score;
    }

    let rx = 0, ry = 0, rz = 0;
    const mat = result.facialTransformationMatrixes?.[0]?.data;
    if (mat && mat.length >= 16) {
      // Extract approximate Euler angles (degrees) from 4x4 column-major transform matrix
      const sy = Math.sqrt(mat[0] * mat[0] + mat[4] * mat[4]);
      const pitch = Math.atan2(mat[9], mat[10]);
      const yaw = Math.atan2(-mat[8], sy);
      const roll = Math.atan2(mat[4], mat[0]);
      rx = (pitch * 180) / Math.PI;
      ry = -(yaw * 180) / Math.PI;
      rz = -(roll * 180) / Math.PI;
    }

    this.lastFrame = {
      timestamp: Date.now() / 1000,
      source: "webcam",
      faceFound: true,
      headRot: { x: rx, y: ry, z: rz },
      headPos: { x: 0, y: 0, z: 0 },
      blendshapes: bs,
    };
    return this.lastFrame;
  }
}
