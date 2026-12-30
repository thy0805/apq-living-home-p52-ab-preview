import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { DRACOLoader } from 'three/addons/loaders/DRACOLoader.js';
import { createRenderer, applyQualityTier, QUALITY_PRESETS } from './renderer.js';
import { LightingManager } from './lighting.js';
import { WalkController } from './controls.js';
import { InteractionManager } from './interactions.js';

export class RealtimeApp {
  constructor(dom, catalog, options = {}, callbacks = {}) {
    this.dom = dom;
    this.catalog = catalog;
    this.options = options;
    this.callbacks = callbacks;
    this.ready = false;
    this.active = false;
    this.failed = false;
    this.errorInfo = null;
    this.rafId = null;

    this.scene = null;
    this.camera = null;
    this.rState = null;
    this.lighting = null;
    this.controller = null;
    this.interactions = null;
    this.frameTimes = [];
    this.lastT = 0;
    this.lastUiUpdate = 0;
    this.lowFpsAccum = 0;
    this.loadTimeMs = 0;
    this.lastMetrics = { fps: 60, p95_ms: 16.7, avg_ms: 16.7, calls: 0, triangles: 0, js_heap_mb: 0 };
    this.boundResize = () => this.onResize();
  }

  setProgress(pct, msg) {
    if (this.callbacks.onProgress) this.callbacks.onProgress(pct, msg);
  }

  async init() {
    if (this.ready) return { ok: true };
    this.failed = false;
    this.errorInfo = null;

    const preferWebGPU = !!this.options.preferWebGPU;
    const initQuality = this.options.initQuality || 'auto';
    const qaMode = !!this.options.qaMode;

    this.setProgress(12, 'Đang kiểm tra khả năng đồ họa 3D...');
    const rState = await createRenderer(this.dom.viewport, preferWebGPU, {
      onContextLost: () => {
        this.active = false;
        if (this.callbacks.onWebGLContextLost) this.callbacks.onWebGLContextLost();
      },
      onContextRestored: () => {
        this.active = true;
        if (this.callbacks.onWebGLContextRestored) this.callbacks.onWebGLContextRestored();
        this.startLoop();
      },
    });

    if (!rState.ok) {
      this.failed = true;
      this.errorInfo = rState;
      if (this.callbacks.onWebGLUnavailable) {
        this.callbacks.onWebGLUnavailable(rState);
      }
      return { ok: false, error: rState };
    }

    this.rState = rState;
    this.scene = new THREE.Scene();
    this.scene.background = new THREE.Color(0x16201d);
    this.camera = new THREE.PerspectiveCamera(42.0, Math.max(1, this.dom.viewport.clientWidth) / Math.max(1, this.dom.viewport.clientHeight), 0.05, 320);

    this.lighting = new LightingManager(this.scene, rState.renderer, this.catalog.lm_range || 4.5);
    this.controller = new WalkController(this.camera, this.dom.viewport, this.catalog, this.dom.joystick, this.dom.joyKnob);
    this.interactions = new InteractionManager(this.scene, this.camera, this.catalog, this.lighting, this.controller, {
      onSelectAppliance: (meta, opened) => {
        if (this.callbacks.onSelectAppliance) this.callbacks.onSelectAppliance(meta, opened);
      },
      onCarryChange: (propMeta) => {
        if (this.callbacks.onCarryChange) this.callbacks.onCarryChange(propMeta);
      },
      onPropPlaced: () => {
        if (this.callbacks.onPropPlaced) this.callbacks.onPropPlaced();
      },
      onResetProps: () => {
        if (this.callbacks.onResetProps) this.callbacks.onResetProps();
      },
    });

    this.controller.onTap = (cx, cy) => {
      if (this.callbacks.onBeforeTap) this.callbacks.onBeforeTap();
      this.interactions.handleTap(cx, cy);
    };

    const dracoLoader = new DRACOLoader();
    dracoLoader.setDecoderPath('./vendor/three/libs/draco/gltf/');
    const gltfLoader = new GLTFLoader();
    gltfLoader.setDRACOLoader(dracoLoader);
    const loadGlb = (url) => new Promise((resolve, reject) => {
      gltfLoader.load(url, resolve, undefined, reject);
    });

    const tLoadStart = performance.now();
    this.setProgress(32, 'Đang tải ánh sáng GI & phản xạ không gian...');
    const bakedPromise = this.lighting.loadBakedAssets('./assets');

    this.setProgress(48, 'Đang tải kiến trúc khu Bếp & Phòng Khách...');
    const [_, shellGltf] = await Promise.all([bakedPromise, loadGlb('./assets/apq_shell_static.glb')]);
    this.scene.add(shellGltf.scene);
    this.lighting.registerStaticShell(shellGltf.scene);
    this.interactions.registerShell(shellGltf.scene);

    this.setProgress(74, 'Đang tải thiết bị Malloca & Häfele...');
    const [appGltf, propGltf] = await Promise.all([
      loadGlb('./assets/apq_appliances_interactive.glb'),
      loadGlb('./assets/apq_props_grabbable.glb'),
    ]);

    this.scene.add(appGltf.scene);
    this.lighting.registerDynamicRoot(appGltf.scene);
    this.interactions.registerAppliances(appGltf);

    this.setProgress(92, 'Đang hoàn thiện đồ dùng sinh hoạt...');
    this.scene.add(propGltf.scene);
    this.lighting.registerDynamicRoot(propGltf.scene);
    this.interactions.registerProps(propGltf);

    this.loadTimeMs = Math.round(performance.now() - tLoadStart);
    this.setQualityMode(initQuality);

    const firstBm = this.catalog.camera_bookmarks && this.catalog.camera_bookmarks[0];
    if (firstBm) {
      this.activateBookmark(firstBm.id, false);
    }

    window.addEventListener('resize', this.boundResize);
    this.bindHover();

    this.rState.renderer.render(this.scene, this.camera);
    this.snapshotMetrics(60, 16.7, 16.7);
    this.ready = true;
    this.active = true;
    this.setProgress(100, 'Sẵn sàng trải nghiệm!');
    this.startLoop();

    if (qaMode && this.callbacks.onReady) this.callbacks.onReady(rState);
    else if (this.callbacks.onReady) this.callbacks.onReady(rState);
    return { ok: true, rState };
  }

  bindHover() {
    window.addEventListener('pointermove', (e) => {
      if (!this.active || !this.ready || e.pointerType !== 'mouse' || this.controller.isDragging) return;
      if (!this.dom.reticle || !this.dom.hoverTip) return;
      if (this.interactions.heldProp) {
        this.dom.reticle.classList.add('active');
        const cp = this.interactions.curPlacePoint;
        if (cp && cp.valid) {
          this.dom.hoverTip.textContent = `Đặt ${this.interactions.heldProp.meta.name_vi} xuống ${cp.surface}`;
        } else if (cp && !cp.valid) {
          this.dom.hoverTip.textContent = 'Vị trí đang bị vướng đồ khác — dịch nhẹ góc nhìn';
        } else {
          this.dom.hoverTip.textContent = `Đang cầm: ${this.interactions.heldProp.meta.name_vi}`;
        }
        this.dom.hoverTip.classList.remove('hidden');
        return;
      }
      const res = this.interactions.raycastAt(e.clientX, e.clientY);
      if (res && res.kind === 'prop') {
        this.dom.reticle.classList.add('active');
        this.dom.hoverTip.textContent = `${res.meta.name_vi} · Bấm để cầm`;
        this.dom.hoverTip.classList.remove('hidden');
      } else if (res && res.kind === 'appliance') {
        this.dom.reticle.classList.add('active');
        this.dom.hoverTip.textContent = `${res.meta.brand} ${res.meta.name_vi} (${res.meta.sku}) · Bấm để mở`;
        this.dom.hoverTip.classList.remove('hidden');
      } else {
        this.dom.reticle.classList.remove('active');
        this.dom.hoverTip.classList.add('hidden');
      }
    });
  }

  show() {
    this.dom.root.classList.remove('hidden');
    if (this.controller) this.controller.enabled = true;
    this.active = true;
    this.onResize();
    if (this.ready) this.startLoop();
  }

  hide() {
    this.dom.root.classList.add('hidden');
    if (this.controller) this.controller.enabled = false;
    this.active = false;
    if (this.rafId !== null) {
      cancelAnimationFrame(this.rafId);
      this.rafId = null;
    }
  }

  onResize() {
    if (!this.ready || !this.camera || !this.rState) return;
    const w = Math.max(1, this.dom.viewport.clientWidth);
    const h = Math.max(1, this.dom.viewport.clientHeight);
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
    this.rState.renderer.setSize(w, h);
  }

  setQualityMode(mode) {
    if (!this.rState) return;
    this.rState.mode = mode;
    const resolved = mode === 'auto' ? (this.rState.isMobile ? 'medium' : 'high') : mode;
    applyQualityTier(this.rState, resolved, this.scene, this.lighting.dynamicLights.sun, this.lighting);
    this.lastMetrics.quality_mode = this.rState.mode;
    this.lastMetrics.quality_tier = this.rState.resolvedTier;
    if (this.callbacks.onQualityChange) {
      this.callbacks.onQualityChange(mode, resolved, QUALITY_PRESETS[resolved].label);
    }
  }

  activateBookmark(id, smooth = true) {
    const bm = this.catalog.camera_bookmarks.find((b) => b.id === id);
    if (!bm || !this.controller) return null;
    const res = this.controller.setPose(bm.pos_gl, bm.tgt_gl, bm.fov, smooth);
    if (this.callbacks.onBookmarkChange) this.callbacks.onBookmarkChange(id);
    return res;
  }

  focusAppliance(meta) {
    if (!meta || !this.controller) return null;
    const c = meta.world_center_gl;
    const dx = this.camera.position.x - c[0];
    const dz = this.camera.position.z - c[2];
    const len = Math.max(0.01, Math.hypot(dx, dz));
    let tx = THREE.MathUtils.clamp(c[0] + (dx / len) * 1.48, this.catalog.walk_bounds_gl.minX + 0.3, this.catalog.walk_bounds_gl.maxX - 0.3);
    let tz = THREE.MathUtils.clamp(c[2] + (dz / len) * 1.48, this.catalog.walk_bounds_gl.minZ + 0.3, this.catalog.walk_bounds_gl.maxZ - 0.3);
    const safe = this.controller.findNearestFreePoint(tx, tz);
    if (safe) {
      tx = safe[0];
      tz = safe[1];
    }
    return this.controller.setPose([tx, Math.max(1.18, Math.min(1.58, c[1] + 0.24)), tz], c, 40.0, true);
  }

  snapshotMetrics(fps, p95, avg) {
    const info = (this.rState && this.rState.renderer && this.rState.renderer.info) || { render: { calls: 0, triangles: 0 }, memory: { geometries: 0, textures: 0 } };
    const heapMb = performance.memory ? +(performance.memory.usedJSHeapSize / (1024 * 1024)).toFixed(1) : 0;
    this.lastMetrics = {
      fps: +fps.toFixed(1),
      p95_ms: +p95.toFixed(2),
      avg_ms: +avg.toFixed(2),
      calls: info.render.calls,
      triangles: info.render.triangles,
      geometries: info.memory.geometries,
      textures: info.memory.textures,
      js_heap_mb: heapMb,
      backend: this.rState ? this.rState.activeBackend : 'none',
      webgpu_api_detected: this.rState ? !!this.rState.webgpuApiDetected : false,
      webgpu_render_active: this.rState ? !!this.rState.webgpuRenderActive : false,
      quality_mode: this.rState ? this.rState.mode : 'auto',
      quality_tier: this.rState ? this.rState.resolvedTier : 'medium',
      load_time_ms: this.loadTimeMs,
      collision_hits: this.controller ? this.controller.collisionHits : 0,
      dynamic_colliders_active: this.controller ? this.controller.getDynamicColliderCount() : 0,
    };
  }

  startLoop() {
    if (this.rafId !== null) return;
    this.lastT = performance.now();
    this.lastUiUpdate = this.lastT;
    const tick = (now) => {
      if (!this.active || !this.ready || (this.rState && this.rState.isContextLost())) {
        this.rafId = null;
        return;
      }
      this.rafId = requestAnimationFrame(tick);
      const dtMs = Math.max(0.1, Math.min(100, now - this.lastT));
      this.lastT = now;
      const dt = dtMs * 0.001;

      this.frameTimes.push(dtMs);
      if (this.frameTimes.length > 180) this.frameTimes.shift();

      this.controller.update(dt);
      this.interactions.update(dt, now * 0.001);
      this.rState.renderer.render(this.scene, this.camera);

      if (now - this.lastUiUpdate > 350) {
        this.lastUiUpdate = now;
        const sorted = [...this.frameTimes].sort((a, b) => a - b);
        const avg = sorted.reduce((s, v) => s + v, 0) / Math.max(1, sorted.length);
        const p95 = sorted[Math.min(sorted.length - 1, Math.floor(sorted.length * 0.95))] || avg;
        const fps = 1000 / Math.max(1, avg);
        this.snapshotMetrics(fps, p95, avg);

        if (this.callbacks.onTickUI) {
          this.callbacks.onTickUI(this.lastMetrics, this.controller.getRoomLabel());
        }

        if (this.rState.mode === 'auto' && !this.options.qaMode && this.frameTimes.length >= 60) {
          if (fps < 24 && this.rState.resolvedTier !== 'low') {
            this.lowFpsAccum += 0.35;
            if (this.lowFpsAccum > 3.5) {
              this.lowFpsAccum = 0;
              const next = this.rState.resolvedTier === 'high' ? 'medium' : 'low';
              this.setQualityMode(next);
              this.rState.mode = 'auto';
            }
          } else {
            this.lowFpsAccum = Math.max(0, this.lowFpsAccum - 0.35);
          }
        }
      }
    };
    this.rafId = requestAnimationFrame(tick);
  }
}
