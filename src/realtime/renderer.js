import * as THREE from 'three';

export const QUALITY_PRESETS = {
  high: { label: 'Cao', maxDpr: 1.75, shadows: true, shadowSize: 1024, anisotropy: 8, contactShadows: true },
  medium: { label: 'Vừa', maxDpr: 1.25, shadows: true, shadowSize: 512, anisotropy: 4, contactShadows: true },
  low: { label: 'Thấp', maxDpr: 1.0, shadows: false, shadowSize: 256, anisotropy: 2, contactShadows: false },
};

export function detectWebGLSupport() {
  if (typeof document === 'undefined') {
    return { ok: false, version: 'none', reason: 'no_document' };
  }
  const canvas = document.createElement('canvas');
  const attempts = [
    ['webgl2', { antialias: true, powerPreference: 'high-performance', failIfMajorPerformanceCaveat: false }],
    ['webgl2', { antialias: false, powerPreference: 'default', failIfMajorPerformanceCaveat: false }],
    ['webgl', { antialias: false, powerPreference: 'default', failIfMajorPerformanceCaveat: false }],
    ['experimental-webgl', { antialias: false }],
  ];
  for (const [kind, attrs] of attempts) {
    try {
      const ctx = canvas.getContext(kind, attrs);
      if (ctx) {
        const isGl2 = kind === 'webgl2';
        const loseExt = ctx.getExtension('WEBGL_lose_context');
        if (loseExt) {
          loseExt.loseContext();
        }
        return { ok: true, version: isGl2 ? 'WebGL2' : 'WebGL1', reason: 'ok' };
      }
    } catch (_) {
    }
  }
  return { ok: false, version: 'none', reason: 'webgl_context_unavailable' };
}

export async function probeWebGPU() {
  if (typeof navigator === 'undefined' || !('gpu' in navigator)) {
    return { detected: false, adapterName: 'Không hỗ trợ', reason: 'no_navigator_gpu' };
  }
  try {
    const adapter = await Promise.race([
      navigator.gpu.requestAdapter(),
      new Promise((resolve) => setTimeout(() => resolve(null), 700)),
    ]);
    if (!adapter) {
      return { detected: false, adapterName: 'Không có bộ xử lý', reason: 'no_adapter_or_timeout' };
    }
    const info = adapter.info || {};
    const label = info.description || info.device || info.architecture || 'WebGPU Adapter';
    return { detected: true, adapterName: label, reason: 'ok' };
  } catch (err) {
    return { detected: false, adapterName: 'Bị chặn', reason: String(err) };
  }
}

export async function createRenderer(container, preferWebGPU = false, callbacks = {}) {
  const glCheck = detectWebGLSupport();
  if (!glCheck.ok && !preferWebGPU) {
    return {
      ok: false,
      errorCode: glCheck.reason,
      messageVi: 'Trình duyệt hoặc thiết bị hiện tại chưa bật tăng tốc đồ họa 3D (WebGL). Bạn có thể chuyển ngay sang Trải nghiệm Điện ảnh mượt mà hoặc thử khởi tạo lại.',
      gpuProbe: { detected: false, adapterName: 'Bỏ qua do thiếu WebGL', reason: 'webgl_missing' },
      activeBackend: 'none',
      webgpuRenderActive: false,
    };
  }
  const gpuProbe = await probeWebGPU();
  let renderer = null;
  let activeBackend = 'none';
  let webgpuRenderActive = false;

  if (preferWebGPU && gpuProbe.detected) {
    try {
      const wgModule = await import('three/webgpu');
      if (wgModule && wgModule.WebGPURenderer) {
        const wg = new wgModule.WebGPURenderer({ antialias: true });
        await wg.init();
        wg.setSize(Math.max(1, container.clientWidth), Math.max(1, container.clientHeight));
        wg.toneMapping = THREE.AgXToneMapping;
        wg.toneMappingExposure = 0.88;
        wg.outputColorSpace = THREE.SRGBColorSpace;
        renderer = wg;
        activeBackend = 'WebGPU';
        webgpuRenderActive = true;
      }
    } catch (_) {
      renderer = null;
      webgpuRenderActive = false;
    }
  }

  if (!renderer) {
    if (!glCheck.ok) {
      return {
        ok: false,
        errorCode: glCheck.reason,
        messageVi: 'Trình duyệt hoặc thiết bị hiện tại chưa bật tăng tốc đồ họa 3D (WebGL). Bạn có thể chuyển ngay sang Trải nghiệm Điện ảnh mượt mà hoặc thử khởi tạo lại.',
        gpuProbe,
        activeBackend: 'none',
        webgpuRenderActive: false,
      };
    }
    const optsList = [
      { antialias: true, powerPreference: 'high-performance', stencil: false, depth: true, failIfMajorPerformanceCaveat: false },
      { antialias: false, powerPreference: 'default', stencil: false, depth: true, failIfMajorPerformanceCaveat: false },
    ];
    let lastErr = null;
    for (const opts of optsList) {
      try {
        const gl = new THREE.WebGLRenderer(opts);
        gl.setSize(Math.max(1, container.clientWidth), Math.max(1, container.clientHeight));
        gl.outputColorSpace = THREE.SRGBColorSpace;
        gl.toneMapping = THREE.AgXToneMapping;
        gl.toneMappingExposure = 0.88;
        gl.shadowMap.enabled = true;
        gl.shadowMap.type = THREE.PCFSoftShadowMap;
        renderer = gl;
        activeBackend = gl.capabilities && gl.capabilities.isWebGL2 ? 'WebGL2' : 'WebGL1';
        break;
      } catch (err) {
        lastErr = err;
      }
    }
    if (!renderer) {
      return {
        ok: false,
        errorCode: 'renderer_init_failed',
        messageVi: `Không thể khởi tạo ngữ cảnh đồ họa 3D (${lastErr && lastErr.message ? lastErr.message : 'WebGL unavailable'}). Hãy chuyển sang Trải nghiệm Điện ảnh để tiếp tục khám phá căn hộ.`,
        gpuProbe,
        activeBackend: 'none',
        webgpuRenderActive: false,
      };
    }
  }

  container.innerHTML = '';
  container.appendChild(renderer.domElement);

  const canvas = renderer.domElement;
  let contextLost = false;
  canvas.addEventListener('webglcontextlost', (e) => {
    e.preventDefault();
    contextLost = true;
    if (callbacks.onContextLost) callbacks.onContextLost();
  }, false);
  canvas.addEventListener('webglcontextrestored', () => {
    contextLost = false;
    if (callbacks.onContextRestored) callbacks.onContextRestored();
  }, false);

  const isMobile = window.innerWidth <= 900 || window.matchMedia('(pointer: coarse)').matches;
  const state = {
    ok: true,
    renderer,
    activeBackend,
    gpuProbe,
    webgpuApiDetected: gpuProbe.detected,
    webgpuRenderActive,
    isMobile,
    mode: 'auto',
    resolvedTier: isMobile ? 'medium' : 'high',
    maxAnisotropy: renderer.capabilities && renderer.capabilities.getMaxAnisotropy ? renderer.capabilities.getMaxAnisotropy() : 4,
    isContextLost: () => contextLost,
    dispose() {
      try {
        renderer.dispose();
      } catch (_) {
      }
    },
  };

  applyQualityTier(state, state.resolvedTier, null, null, null);
  return state;
}

export function applyQualityTier(rState, tier, scene, keyLight, lightingMgr) {
  const cfg = QUALITY_PRESETS[tier] || QUALITY_PRESETS.medium;
  rState.resolvedTier = tier;
  const dpr = Math.min(window.devicePixelRatio || 1, cfg.maxDpr);
  rState.renderer.setPixelRatio(dpr);
  if (rState.renderer.shadowMap) {
    rState.renderer.shadowMap.enabled = cfg.shadows;
    rState.renderer.shadowMap.needsUpdate = true;
  }
  if (keyLight) {
    keyLight.castShadow = cfg.shadows;
    if (keyLight.shadow && keyLight.shadow.mapSize) {
      keyLight.shadow.mapSize.set(cfg.shadowSize, cfg.shadowSize);
      if (keyLight.shadow.map) {
        keyLight.shadow.map.dispose();
        keyLight.shadow.map = null;
      }
    }
  }
  if (lightingMgr && typeof lightingMgr.setContactShadowsVisible === 'function') {
    lightingMgr.setContactShadowsVisible(cfg.contactShadows);
  }
  if (scene) {
    const aniso = Math.min(cfg.anisotropy, rState.maxAnisotropy);
    scene.traverse((obj) => {
      if (!obj.isMesh || !obj.material) return;
      const mats = Array.isArray(obj.material) ? obj.material : [obj.material];
      for (const m of mats) {
        if (m.map) {
          m.map.anisotropy = aniso;
          m.map.needsUpdate = true;
        }
        if (m.normalMap) {
          m.normalMap.anisotropy = aniso;
        }
      }
    });
  }
  return cfg;
}
