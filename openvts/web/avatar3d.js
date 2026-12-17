// OpenVTS 3D VRM Renderer using Three.js + @pixiv/three-vrm (MIT Open Source)

export class Avatar3DRenderer {
  constructor(canvas) {
    this.canvas = canvas;
    this.ready = false;
    this.vrm = null;
    this.sensitivity = 1.0;
    this.offsetX = 0;
    this.offsetY = 0;
    this.scale = 1.0;
    this.globalDim = { scaleX: 1, scaleY: 1, rot: 0, mirrorX: false };
    this._lastTime = performance.now();
  }

  async init() {
    if (this.ready) return true;
    try {
      const THREE = await import("https://cdn.jsdelivr.net/npm/three@0.167.0/build/three.module.js");
      const { GLTFLoader } = await import("https://cdn.jsdelivr.net/npm/three@0.167.0/examples/jsm/loaders/GLTFLoader.js");
      const { VRMLoaderPlugin } = await import("https://cdn.jsdelivr.net/npm/@pixiv/three-vrm@3.1.2/lib/three-vrm.module.min.js");

      this.THREE = THREE;
      this.scene = new THREE.Scene();
      this.camera = new THREE.PerspectiveCamera(28, window.innerWidth / window.innerHeight, 0.1, 20);
      this.camera.position.set(0, 1.42, 1.55);

      this.renderer = new THREE.WebGLRenderer({ canvas: this.canvas, alpha: true, antialias: true });
      this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
      this.renderer.setSize(window.innerWidth, window.innerHeight);

      const dirLight = new THREE.DirectionalLight(0xffffff, 1.6);
      dirLight.position.set(1, 1.5, 1.2);
      this.scene.add(dirLight);
      this.scene.add(new THREE.AmbientLight(0xdbe4ff, 0.85));

      this.loader = new GLTFLoader();
      this.loader.register((parser) => new VRMLoaderPlugin(parser));
      this.ready = true;
      return true;
    } catch (err) {
      console.warn("[OpenVTS] 3D VRM libraries unavailable (offline?):", err);
      return false;
    }
  }

  async loadVRMFromFile(file) {
    const ok = await this.init();
    if (!ok) {
      throw new Error("Three.js / three-vrm could not be loaded (check internet connection).");
    }
    const url = URL.createObjectURL(file);
    try {
      const gltf = await this.loader.loadAsync(url);
      if (this.vrm) {
        this.scene.remove(this.vrm.scene);
      }
      this.vrm = gltf.userData.vrm;
      this.vrm.scene.rotation.y = Math.PI;
      this.scene.add(this.vrm.scene);
    } finally {
      URL.revokeObjectURL(url);
    }
  }

  render(frame) {
    if (!this.ready || !this.renderer) return;
    const now = performance.now();
    const dt = Math.min(0.05, (now - this._lastTime) / 1000);
    this._lastTime = now;

    const w = this.canvas.clientWidth || window.innerWidth;
    const h = this.canvas.clientHeight || window.innerHeight;
    if (this.camera.aspect !== w / h) {
      this.camera.aspect = w / h;
      this.camera.updateProjectionMatrix();
      this.renderer.setSize(w, h);
    }

    if (this.vrm) {
      const rot = frame?.headRot || { x: 0, y: 0, z: 0 };
      const bs = frame?.blendshapes || {};
      const deg = (Math.PI / 180) * this.sensitivity;

      const head = this.vrm.humanoid?.getNormalizedBoneNode("head");
      if (head) {
        head.rotation.set(rot.x * deg, -rot.y * deg, -rot.z * deg);
      }

      const em = this.vrm.expressionManager;
      if (em) {
        em.setValue("blinkLeft", bs.eyeBlinkLeft || 0);
        em.setValue("blinkRight", bs.eyeBlinkRight || 0);
        em.setValue("aa", Math.min(1, (bs.jawOpen || 0) * 1.4));
        em.setValue("happy", ((bs.mouthSmileLeft || 0) + (bs.mouthSmileRight || 0)) * 0.5);
      }

      this.vrm.scene.position.set(this.offsetX * 0.002, -this.offsetY * 0.002, 0);
      const g = this.globalDim;
      this.vrm.scene.scale.set((g.mirrorX ? -1 : 1) * this.scale * (g.scaleX || 1), this.scale * (g.scaleY || 1), this.scale);
      this.vrm.scene.rotation.z = ((g.rot || 0) * Math.PI) / 180;
      this.vrm.update(dt);
    }

    this.renderer.render(this.scene, this.camera);
  }
}
