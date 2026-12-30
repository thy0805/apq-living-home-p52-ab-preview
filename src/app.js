import { RealtimeApp } from './realtime/realtimeApp.js';
import { CinematicApp } from './cinematic/cinematicApp.js';

const params = new URLSearchParams(window.location.search);
const qaMode = params.get('qa') === '1';
const preferWebGPU = params.get('renderer') === 'webgpu';
const initQuality = params.get('quality') || 'auto';
const defaultMode = document.body.dataset.defaultMode || params.get('mode') || 'chooser';

const chooserOverlay = document.getElementById('chooserOverlay');
const btnChooseRealtime = document.getElementById('btnChooseRealtime');
const btnChooseCinematic = document.getElementById('btnChooseCinematic');

const loaderEl = document.getElementById('loader');
const loaderStatus = document.getElementById('loaderStatus');
const loaderBar = document.getElementById('loaderBar');
const loaderPct = document.getElementById('loaderPct');
const btnLoaderSwitchCin = document.getElementById('btnLoaderSwitchCin');

const webglFallback = document.getElementById('webglFallback');
const fallbackMsg = document.getElementById('fallbackMsg');
const btnFallbackCinematic = document.getElementById('btnFallbackCinematic');
const btnFallbackRetry = document.getElementById('btnFallbackRetry');

const modeSwitchRealtime = document.getElementById('modeSwitchRealtime');
const modeSwitchCinematic = document.getElementById('modeSwitchCinematic');
const zoneLabel = document.getElementById('zoneLabel');
const btnDayNight = document.getElementById('btnDayNight');
const dayNightLabel = document.getElementById('dayNightLabel');
const btnLightsPop = document.getElementById('btnLightsPop');
const lightsPanel = document.getElementById('lightsPanel');
const btnQualityPop = document.getElementById('btnQualityPop');
const qualityPanel = document.getElementById('qualityPanel');
const qualityLabel = document.getElementById('qualityLabel');
const btnHelpToggle = document.getElementById('btnHelpToggle');
const helpModal = document.getElementById('helpModal');
const btnCloseHelp = document.getElementById('btnCloseHelp');
const btnStartExplore = document.getElementById('btnStartExplore');
const btnCinBack = document.getElementById('btnCinBack');

const qaHud = document.getElementById('qaHud');
const qFps = document.getElementById('qFps');
const qP95 = document.getElementById('qP95');
const qCalls = document.getElementById('qCalls');
const qMem = document.getElementById('qMem');
const qBackend = document.getElementById('qBackend');
const qCinLat = document.getElementById('qCinLat');

const skuDrawer = document.getElementById('skuDrawer');
const skuBrand = document.getElementById('skuBrand');
const skuName = document.getElementById('skuName');
const skuCode = document.getElementById('skuCode');
const skuModel = document.getElementById('skuModel');
const skuDim = document.getElementById('skuDim');
const skuMat = document.getElementById('skuMat');
const skuFinish = document.getElementById('skuFinish');
const skuHint = document.getElementById('skuHint');
const btnCloseSku = document.getElementById('btnCloseSku');
const btnSkuInteract = document.getElementById('btnSkuInteract');
const btnSkuFocus = document.getElementById('btnSkuFocus');

const carryBar = document.getElementById('carryBar');
const carryName = document.getElementById('carryName');
const btnPlaceProp = document.getElementById('btnPlaceProp');
const btnReturnProp = document.getElementById('btnReturnProp');
const btnResetProps = document.getElementById('btnResetProps');
const btnInteractOpenAll = document.getElementById('btnInteractOpenAll');
const camBar = document.getElementById('camBar');
const toastEl = document.getElementById('toastEl');

const swAll = document.getElementById('swLightAll');
const swKit = document.getElementById('swLightKitchen');
const swPen = document.getElementById('swLightPendants');
const swLiv = document.getElementById('swLightLiving');
const swCur = document.getElementById('swCurtainOpen');
const realtimeOnlyLightRows = document.querySelectorAll('.rtOnlyLight');

let activeMode = 'chooser';
let catalog = null;
let rtApp = null;
let cinApp = null;
let activeSkuMeta = null;
let activeSkuCinAction = null;
let toastTimer = null;

function showToast(msg) {
  if (!toastEl) return;
  toastEl.textContent = msg;
  toastEl.classList.remove('hidden');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => toastEl.classList.add('hidden'), 3200);
}

function setLoader(show, pct = 0, msg = '') {
  if (!show) {
    loaderEl.classList.add('done');
    if (qaMode) loaderEl.style.display = 'none';
    return;
  }
  loaderEl.style.display = '';
  loaderEl.classList.remove('done');
  const p = Math.max(0, Math.min(100, Math.round(pct)));
  loaderBar.style.width = `${p}%`;
  loaderPct.textContent = `${p}%`;
  if (msg) loaderStatus.textContent = msg;
}

function closePopovers() {
  lightsPanel.classList.add('hidden');
  qualityPanel.classList.add('hidden');
  btnLightsPop.setAttribute('aria-expanded', 'false');
  btnQualityPop.setAttribute('aria-expanded', 'false');
}

function showSkuDrawer(meta, opened, cinActionId = null) {
  activeSkuMeta = meta;
  activeSkuCinAction = cinActionId;
  if (!meta) {
    skuDrawer.classList.add('hidden');
    return;
  }
  skuBrand.textContent = (meta.brand || 'APQ').toUpperCase();
  skuName.textContent = meta.name_vi || meta.model;
  skuCode.textContent = meta.sku || meta.model;
  skuModel.textContent = meta.model || '--';
  skuDim.textContent = meta.dimensions || 'Theo bản vẽ kỹ thuật APQ';
  skuMat.textContent = meta.material || '--';
  skuFinish.textContent = meta.finish || '--';
  skuHint.textContent = meta.interaction_hint || '';
  if (activeMode === 'cinematic') {
    btnSkuFocus.classList.add('hidden');
    if (cinActionId) {
      btnSkuInteract.classList.remove('hidden');
      btnSkuInteract.textContent = opened ? 'Đóng thiết bị' : 'Mở thiết bị';
    } else {
      btnSkuInteract.classList.add('hidden');
    }
  } else {
    btnSkuFocus.classList.remove('hidden');
    btnSkuInteract.classList.remove('hidden');
    btnSkuInteract.textContent = meta.has_animation || (meta.pivots && meta.pivots.length)
      ? (opened ? 'Đóng lại thiết bị' : 'Mở / Kéo thiết bị')
      : 'Xem góc cận cảnh';
  }
  skuDrawer.classList.remove('hidden');
}

function syncModeChrome(mode) {
  const isRt = mode === 'realtime';
  const isCin = mode === 'cinematic';
  document.body.dataset.activeMode = mode;
  modeSwitchRealtime.classList.toggle('active', isRt);
  modeSwitchCinematic.classList.toggle('active', isCin);
  modeSwitchRealtime.setAttribute('aria-pressed', isRt ? 'true' : 'false');
  modeSwitchCinematic.setAttribute('aria-pressed', isCin ? 'true' : 'false');
  btnQualityPop.parentElement.classList.toggle('hidden', !isRt);
  btnInteractOpenAll.classList.toggle('hidden', !isRt);
  btnCinBack.classList.toggle('hidden', !isCin);
  realtimeOnlyLightRows.forEach((el) => el.classList.toggle('hidden', !isRt));
  if (!isRt) {
    carryBar.classList.add('hidden');
    btnResetProps.classList.add('hidden');
  }
  if (qaMode) {
    qaHud.classList.remove('hidden');
  }
}

function buildCameraButtons() {
  camBar.innerHTML = '';
  for (const bm of catalog.camera_bookmarks || []) {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'camBtn';
    btn.dataset.bm = bm.id;
    btn.textContent = bm.short_title || bm.title;
    btn.addEventListener('click', () => {
      if (activeMode === 'realtime' && rtApp && rtApp.ready) {
        rtApp.activateBookmark(bm.id, true);
      } else if (activeMode === 'cinematic' && cinApp) {
        cinApp.goToStation(bm.id, true);
      }
    });
    camBar.appendChild(btn);
  }
}

function markActiveCamButton(id) {
  camBar.querySelectorAll('.camBtn').forEach((b) => b.classList.toggle('active', b.dataset.bm === id));
}

function syncDayNightButton(isNight) {
  dayNightLabel.textContent = isNight ? 'Ban đêm' : 'Ban ngày';
  btnDayNight.setAttribute('aria-pressed', isNight ? 'true' : 'false');
}

async function enterRealtime(forceRetry = false) {
  closePopovers();
  showSkuDrawer(null, false);
  chooserOverlay.classList.add('hidden');
  webglFallback.classList.add('hidden');
  if (cinApp) cinApp.hide();

  activeMode = 'realtime';
  syncModeChrome('realtime');

  if (forceRetry && rtApp) {
    rtApp = null;
  }

  if (!rtApp) {
    setLoader(true, 8, 'Đang chuẩn bị không gian 3D tương tác...');
    rtApp = new RealtimeApp(
      {
        root: document.getElementById('realtimeRoot'),
        viewport: document.getElementById('rtViewport'),
        joystick: document.getElementById('mobileJoystick'),
        joyKnob: document.getElementById('joyKnob'),
        reticle: document.getElementById('reticle'),
        hoverTip: document.getElementById('hoverTip'),
      },
      catalog,
      { preferWebGPU, initQuality, qaMode },
      {
        onProgress: (pct, msg) => setLoader(true, pct, msg),
        onBeforeTap: () => closePopovers(),
        onSelectAppliance: (meta, opened) => showSkuDrawer(meta, opened),
        onCarryChange: (propMeta) => {
          if (!propMeta) {
            carryBar.classList.add('hidden');
            const ht = document.getElementById('hoverTip');
            const rt = document.getElementById('reticle');
            if (ht) ht.classList.add('hidden');
            if (rt) rt.classList.remove('active');
          } else {
            carryName.textContent = propMeta.name_vi;
            carryBar.classList.remove('hidden');
          }
        },
        onPropPlaced: () => btnResetProps.classList.remove('hidden'),
        onResetProps: () => btnResetProps.classList.add('hidden'),
        onBookmarkChange: (id) => markActiveCamButton(id),
        onQualityChange: (mode, resolved, label) => {
          qualityLabel.textContent = mode === 'auto' ? `Tự động (${label})` : label;
          document.querySelectorAll('#qualitySegs .segBtn').forEach((b) => b.classList.toggle('active', b.dataset.q === mode));
        },
        onTickUI: (m, roomName) => {
          zoneLabel.textContent = roomName;
          if (qaMode) {
            qFps.textContent = m.fps.toFixed(0);
            qP95.textContent = `${m.p95_ms.toFixed(1)} ms`;
            qCalls.textContent = String(m.calls);
            qMem.textContent = m.js_heap_mb > 0 ? `${m.js_heap_mb} MB` : '--';
            qBackend.textContent = `${m.backend}${m.webgpu_api_detected ? ' · GPU API OK' : ''}`;
          }
        },
        onWebGLUnavailable: (info) => {
          setLoader(false);
          fallbackMsg.textContent = info.messageVi;
          webglFallback.classList.remove('hidden');
        },
        onWebGLContextLost: () => {
          fallbackMsg.textContent = 'Kết nối đồ họa 3D tạm gián đoạn do trình duyệt giải phóng bộ nhớ. Bạn có thể khôi phục lại 3D hoặc chuyển sang Trải nghiệm Điện ảnh.';
          webglFallback.classList.remove('hidden');
        },
        onWebGLContextRestored: () => {
          webglFallback.classList.add('hidden');
          showToast('Đã khôi phục không gian 3D mượt mà');
        },
        onReady: () => {
          setLoader(false);
        },
      }
    );
    document.getElementById('realtimeRoot').classList.remove('hidden');
    const res = await rtApp.init();
    if (!res.ok) return false;
  } else {
    rtApp.show();
    setLoader(false);
  }

  if (cinApp && cinApp.state) {
    const syncNight = cinApp.state.lightMode === 'night';
    rtApp.lighting.setMode(syncNight ? 'EVENING' : 'DAYLIGHT');
    syncDayNightButton(syncNight);
    rtApp.activateBookmark(cinApp.state.station, false);
  } else {
    syncDayNightButton(rtApp.lighting.mode === 'EVENING');
  }
  return true;
}

async function enterCinematic() {
  closePopovers();
  showSkuDrawer(null, false);
  chooserOverlay.classList.add('hidden');
  webglFallback.classList.add('hidden');
  setLoader(false);
  if (rtApp) rtApp.hide();

  activeMode = 'cinematic';
  syncModeChrome('cinematic');

  if (!cinApp) {
    cinApp = new CinematicApp(
      {
        root: document.getElementById('cinematicRoot'),
        viewport: document.getElementById('cinViewport'),
        stage: document.getElementById('cinStage'),
        still: document.getElementById('cinStill'),
        video: document.getElementById('cinVideo'),
        hotspots: document.getElementById('cinHotspots'),
      },
      catalog,
      {
        onSelectAppliance: (meta, opened, cinActId) => showSkuDrawer(meta, opened, cinActId),
        onToast: (msg) => showToast(msg),
        onStateChange: (st) => {
          zoneLabel.textContent = st.stationTitle || 'Trải nghiệm Điện ảnh';
          markActiveCamButton(st.station);
          syncDayNightButton(st.lightMode === 'night');
          swAll.checked = st.lightsOn;
          btnCinBack.disabled = !st.canGoBack || st.busy;
          if (qaMode && cinApp) {
            const cm = cinApp.getMetrics();
            qBackend.textContent = 'Cinematic Cycles';
            qCinLat.textContent = `${cm.avg_clip_latency_ms} ms · ${cm.mb_fetched} MB`;
          }
        },
      }
    );
    document.getElementById('cinematicRoot').classList.remove('hidden');
    await cinApp.init();
  } else {
    cinApp.show();
  }

  if (rtApp && rtApp.ready) {
    const isEve = rtApp.lighting.mode === 'EVENING';
    await cinApp.setLightMode(isEve ? 'night' : 'day');
  }
  return true;
}

async function boot() {
  catalog = await fetch('./data/apq-p52-catalog.json').then((r) => r.json());
  buildCameraButtons();

  btnChooseRealtime.addEventListener('click', () => enterRealtime(false));
  btnChooseCinematic.addEventListener('click', () => enterCinematic());
  modeSwitchRealtime.addEventListener('click', () => enterRealtime(false));
  modeSwitchCinematic.addEventListener('click', () => enterCinematic());
  btnLoaderSwitchCin.addEventListener('click', () => enterCinematic());
  btnFallbackCinematic.addEventListener('click', () => enterCinematic());
  btnFallbackRetry.addEventListener('click', () => enterRealtime(true));

  btnDayNight.addEventListener('click', () => {
    if (activeMode === 'realtime' && rtApp && rtApp.ready) {
      const next = rtApp.lighting.mode === 'EVENING' ? 'DAYLIGHT' : 'EVENING';
      rtApp.lighting.setMode(next);
      syncDayNightButton(next === 'EVENING');
    } else if (activeMode === 'cinematic' && cinApp) {
      const next = cinApp.state.lightMode === 'night' ? 'day' : 'night';
      cinApp.setLightMode(next);
    }
  });

  btnLightsPop.addEventListener('click', (e) => {
    e.stopPropagation();
    const open = lightsPanel.classList.contains('hidden');
    closePopovers();
    if (open) {
      lightsPanel.classList.remove('hidden');
      btnLightsPop.setAttribute('aria-expanded', 'true');
    }
  });

  btnQualityPop.addEventListener('click', (e) => {
    e.stopPropagation();
    const open = qualityPanel.classList.contains('hidden');
    closePopovers();
    if (open) {
      qualityPanel.classList.remove('hidden');
      btnQualityPop.setAttribute('aria-expanded', 'true');
    }
  });

  swAll.addEventListener('change', () => {
    if (activeMode === 'realtime' && rtApp && rtApp.ready) {
      rtApp.lighting.setLightGroup('all', swAll.checked);
      swKit.checked = rtApp.lighting.groups.kitchen;
      swPen.checked = rtApp.lighting.groups.pendants;
      swLiv.checked = rtApp.lighting.groups.living;
    } else if (activeMode === 'cinematic' && cinApp) {
      cinApp.setLightsOn(swAll.checked);
    }
  });
  swKit.addEventListener('change', () => {
    if (rtApp && rtApp.ready) {
      rtApp.lighting.setLightGroup('kitchen', swKit.checked);
      swAll.checked = rtApp.lighting.groups.all;
    }
  });
  swPen.addEventListener('change', () => {
    if (rtApp && rtApp.ready) {
      rtApp.lighting.setLightGroup('pendants', swPen.checked);
      swAll.checked = rtApp.lighting.groups.all;
    }
  });
  swLiv.addEventListener('change', () => {
    if (rtApp && rtApp.ready) {
      rtApp.lighting.setLightGroup('living', swLiv.checked);
      swAll.checked = rtApp.lighting.groups.all;
    }
  });
  swCur.addEventListener('change', () => {
    if (rtApp && rtApp.ready) rtApp.interactions.setCurtainOpen(swCur.checked);
  });

  document.querySelectorAll('#qualitySegs .segBtn').forEach((btn) => {
    btn.addEventListener('click', () => {
      if (rtApp && rtApp.ready) rtApp.setQualityMode(btn.dataset.q);
    });
  });

  btnCinBack.addEventListener('click', () => {
    if (cinApp) cinApp.goBack();
  });

  btnHelpToggle.addEventListener('click', () => helpModal.classList.remove('hidden'));
  btnCloseHelp.addEventListener('click', () => helpModal.classList.add('hidden'));
  btnStartExplore.addEventListener('click', () => helpModal.classList.add('hidden'));
  btnCloseSku.addEventListener('click', () => showSkuDrawer(null, false));

  btnSkuInteract.addEventListener('click', () => {
    if (!activeSkuMeta) return;
    if (activeMode === 'cinematic' && cinApp && activeSkuCinAction) {
      cinApp.toggleAction(activeSkuCinAction);
      return;
    }
    if (activeMode === 'realtime' && rtApp && rtApp.ready) {
      if (activeSkuMeta.has_animation || (activeSkuMeta.pivots && activeSkuMeta.pivots.length)) {
        const r = rtApp.interactions.toggleAppliance(activeSkuMeta.inst_object);
        btnSkuInteract.textContent = r.opened ? 'Đóng lại thiết bị' : 'Mở / Kéo thiết bị';
      } else {
        rtApp.focusAppliance(activeSkuMeta);
      }
    }
  });

  btnSkuFocus.addEventListener('click', () => {
    if (activeMode === 'realtime' && rtApp && rtApp.ready && activeSkuMeta) {
      rtApp.focusAppliance(activeSkuMeta);
    }
  });

  btnPlaceProp.addEventListener('click', () => {
    if (rtApp && rtApp.ready) {
      const r = rtApp.interactions.placeHeldProp(null, true);
      if (!r.ok) showToast('Hãy hướng vào mặt bàn hoặc đảo bếp còn trống để đặt xuống');
    }
  });
  btnReturnProp.addEventListener('click', () => {
    if (rtApp && rtApp.ready) rtApp.interactions.returnHeldProp();
  });
  btnResetProps.addEventListener('click', () => {
    if (rtApp && rtApp.ready) rtApp.interactions.resetAllProps();
  });
  btnInteractOpenAll.addEventListener('click', () => {
    if (rtApp && rtApp.ready) {
      const r = rtApp.interactions.toggleDemoShowcase();
      btnInteractOpenAll.textContent = r.opened ? 'Đóng thiết bị' : 'Mở thử thiết bị';
      btnInteractOpenAll.classList.toggle('active', r.opened);
    }
  });

  window.addEventListener('keydown', (e) => {
    if (e.target && e.target.tagName === 'INPUT') return;
    if (e.code === 'KeyN') btnDayNight.click();
    else if (e.code === 'KeyL') {
      swAll.checked = !swAll.checked;
      swAll.dispatchEvent(new Event('change'));
    } else if (e.code === 'KeyE' && activeMode === 'realtime' && rtApp && rtApp.interactions && rtApp.interactions.heldProp) {
      btnPlaceProp.click();
    } else if (e.code === 'KeyR' && activeMode === 'realtime' && rtApp && rtApp.interactions) {
      if (rtApp.interactions.heldProp) rtApp.interactions.returnHeldProp();
      else rtApp.interactions.resetAllProps();
    } else if (e.code === 'Escape') {
      closePopovers();
      showSkuDrawer(null, false);
      helpModal.classList.add('hidden');
    } else if (e.key >= '1' && e.key <= '5') {
      const bm = catalog.camera_bookmarks[Number(e.key) - 1];
      if (bm) {
        if (activeMode === 'realtime' && rtApp && rtApp.ready) rtApp.activateBookmark(bm.id, true);
        else if (activeMode === 'cinematic' && cinApp) cinApp.goToStation(bm.id, true);
      }
    }
  });

  window.__APQ_P52__ = {
    getMode: () => activeMode,
    enterRealtime: (retry = false) => enterRealtime(retry),
    enterCinematic: () => enterCinematic(),
    isRealtimeReady: () => !!(rtApp && rtApp.ready),
    isRealtimeFailed: () => !!(rtApp && rtApp.failed),
    isCinematicReady: () => !!(cinApp && cinApp.manifest),
    getRealtimeMetrics: () => (rtApp ? rtApp.lastMetrics : null),
    getCinematicMetrics: () => (cinApp ? cinApp.getMetrics() : null),
    setChromeHidden(hide) {
      document.getElementById('hudTop').classList.toggle('hidden', hide);
      document.getElementById('hudBottom').classList.toggle('hidden', hide);
      document.getElementById('reticle').classList.toggle('hidden', hide);
      document.getElementById('mobileJoystick').style.display = hide ? 'none' : '';
      qaHud.classList.toggle('hidden', hide || !qaMode);
      return hide;
    },
    rt: {
      setBookmark: (id, smooth = false) => (rtApp ? rtApp.activateBookmark(id, smooth) : null),
      setPose: (p, t, f = 42, smooth = false) => (rtApp ? rtApp.controller.setPose(p, t, f, smooth) : null),
      getPose: () => (rtApp ? { pos: rtApp.camera.position.toArray(), yaw: rtApp.controller.yaw, pitch: rtApp.controller.pitch, fov: rtApp.camera.fov } : null),
      setLightMode: (m) => {
        if (!rtApp) return null;
        rtApp.lighting.setMode(m);
        syncDayNightButton(rtApp.lighting.mode === 'EVENING');
        return rtApp.lighting.mode;
      },
      setLightGroup: (k, v) => (rtApp ? (rtApp.lighting.setLightGroup(k, v), { ...rtApp.lighting.groups }) : null),
      setQuality: (q) => (rtApp ? (rtApp.setQualityMode(q), { mode: rtApp.rState.mode, tier: rtApp.rState.resolvedTier }) : null),
      toggleAppliance: (id) => {
        if (!rtApp) return null;
        const r = rtApp.interactions.toggleAppliance(id);
        const meta = rtApp.interactions.applianceMap.get(id);
        if (meta) showSkuDrawer(meta, r.opened);
        return r;
      },
      getApplianceState: (id) => (rtApp ? !!rtApp.interactions.applianceStates.get(id) : false),
      raycastAt: (x, y) => (rtApp ? rtApp.interactions.raycastAt(x, y) : null),
      getScreenPoint: (nm) => (rtApp ? rtApp.interactions.getScreenPointForObject(nm) : null),
      grabProp: (nm) => (rtApp ? rtApp.interactions.grabProp(nm) : false),
      getHeldPropName: () => (rtApp && rtApp.interactions.heldProp ? rtApp.interactions.heldProp.name : null),
      placeProp: (pt, grav = true) => (rtApp ? rtApp.interactions.placeHeldProp(pt || null, grav) : null),
      resetProps: () => (rtApp ? rtApp.interactions.resetAllProps() : null),
      isBlocked: (x, z) => (rtApp ? rtApp.controller.isBlocked(x, z) : true),
      getPropWorldPos: (nm) => {
        if (!rtApp) return null;
        const n = rtApp.interactions.propNodes.get(nm);
        if (!n) return null;
        const v = n.getWorldPosition(n.position.clone());
        return v.toArray();
      },
      getPropParentName: (nm) => {
        if (!rtApp) return null;
        const n = rtApp.interactions.propNodes.get(nm);
        return n && n.parent ? (n.parent === rtApp.interactions.propsRoot ? 'propsRoot' : n.parent.name || 'other') : null;
      },
      simulateContextLost: () => {
        if (rtApp && rtApp.rState && rtApp.rState.renderer) {
          const gl = rtApp.rState.renderer.getContext();
          const ext = gl && gl.getExtension('WEBGL_lose_context');
          if (ext) {
            ext.loseContext();
            return true;
          }
        }
        return false;
      },
    },
    cin: {
      goTo: (id) => (cinApp ? cinApp.goToStation(id, true) : false),
      goBack: () => (cinApp ? cinApp.goBack() : false),
      toggleAction: (id) => (cinApp ? cinApp.toggleAction(id) : null),
      setLightMode: (m) => (cinApp ? cinApp.setLightMode(m) : null),
      setLightsOn: (v) => (cinApp ? cinApp.setLightsOn(v) : null),
    },
  };

  if (defaultMode === 'realtime') {
    await enterRealtime(false);
  } else if (defaultMode === 'cinematic') {
    await enterCinematic();
  } else {
    chooserOverlay.classList.remove('hidden');
    syncModeChrome('chooser');
    setLoader(false);
  }
}

boot().catch((err) => {
  setLoader(false);
  fallbackMsg.textContent = `Không thể tải dữ liệu trải nghiệm: ${err && err.message ? err.message : err}`;
  webglFallback.classList.remove('hidden');
});
