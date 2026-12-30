export class CinematicApp {
  constructor(dom, catalog, callbacks = {}) {
    this.dom = dom;
    this.catalog = catalog;
    this.callbacks = callbacks;
    this.manifest = null;
    this.stationMap = new Map();
    this.actionMap = new Map();
    this.applianceMap = new Map();
    for (const a of (catalog.appliances || [])) {
      this.applianceMap.set(a.inst_object, a);
    }

    this.state = {
      station: 'V0_OVERVIEW',
      lightMode: 'day',
      lightsOn: true,
      openActionId: null,
      busy: false,
    };
    this.history = [];
    this.preloadedUrls = new Set();
    this.blobCache = new Map();
    this.panOffsetPx = 0;
    this.maxPanPx = 0;
    this.dragActive = false;
    this.dragLastX = 0;
    this.dragMoved = 0;

    this.metrics = {
      init_ms: 0,
      first_still_ms: 0,
      clips_played: 0,
      latencies_ms: [],
      buffering_events: 0,
      preloaded_count: 0,
      bytes_fetched: 0,
    };

    this.boundResize = () => this.layoutStage();
    this.bindPanEvents();
  }

  async init() {
    const t0 = performance.now();
    this.manifest = await fetch('./data/cinematic-manifest.json').then((r) => r.json());
    this.stationMap.clear();
    for (const st of this.manifest.stations) {
      this.stationMap.set(st.id, st);
    }
    this.actionMap.clear();
    for (const act of this.manifest.actions) {
      this.actionMap.set(act.id, act);
    }

    window.addEventListener('resize', this.boundResize);
    this.dom.video.addEventListener('waiting', () => {
      this.metrics.buffering_events += 1;
    });

    const firstStill = this.getStillUrl(this.state.station, this.state.lightMode, this.state.lightsOn, null);
    await this.loadStillImage(firstStill);
    this.metrics.first_still_ms = Math.round(performance.now() - t0);
    this.metrics.init_ms = this.metrics.first_still_ms;

    this.layoutStage(0.5);
    this.renderHotspots();
    this.notifyState();
    setTimeout(() => this.preloadNeighbors(), 750);
    return true;
  }

  show() {
    this.dom.root.classList.remove('hidden');
    this.layoutStage();
    this.preloadNeighbors();
    this.notifyState();
  }

  hide() {
    this.dom.root.classList.add('hidden');
    try {
      this.dom.video.pause();
    } catch (_) {
    }
  }

  bindPanEvents() {
    const vp = this.dom.viewport;
    vp.addEventListener('pointerdown', (e) => {
      if (e.target.closest('.cinHotspot')) return;
      this.dragActive = true;
      this.dragLastX = e.clientX;
      this.dragMoved = 0;
    });
    window.addEventListener('pointermove', (e) => {
      if (!this.dragActive || this.maxPanPx <= 1) return;
      const dx = e.clientX - this.dragLastX;
      this.dragLastX = e.clientX;
      this.dragMoved += Math.abs(dx);
      this.panOffsetPx = Math.max(-this.maxPanPx, Math.min(this.maxPanPx, this.panOffsetPx + dx));
      this.dom.stage.style.transform = `translate3d(${this.panOffsetPx.toFixed(1)}px, 0, 0)`;
    });
    const endPan = (e) => {
      if (this.dragActive && this.dragMoved < 8 && e && e.target && !e.target.closest('.cinHotspot')) {
        if (this.callbacks.onSelectAppliance) this.callbacks.onSelectAppliance(null, false);
      }
      this.dragActive = false;
    };
    window.addEventListener('pointerup', endPan);
    window.addEventListener('pointercancel', endPan);
  }

  layoutStage(focusNormX = null) {
    const vw = Math.max(1, this.dom.viewport.clientWidth);
    const vh = Math.max(1, this.dom.viewport.clientHeight);
    const aspect = 16 / 9;
    let sw = vw;
    let sh = vw / aspect;
    if (sh < vh) {
      sh = vh;
      sw = vh * aspect;
    }
    this.dom.stage.style.width = `${Math.round(sw)}px`;
    this.dom.stage.style.height = `${Math.round(sh)}px`;
    this.maxPanPx = Math.max(0, (sw - vw) * 0.5);
    if (focusNormX !== null && this.maxPanPx > 1) {
      const targetCenter = (0.5 - focusNormX) * sw;
      this.panOffsetPx = Math.max(-this.maxPanPx, Math.min(this.maxPanPx, targetCenter));
    } else {
      this.panOffsetPx = Math.max(-this.maxPanPx, Math.min(this.maxPanPx, this.panOffsetPx));
    }
    this.dom.stage.style.transform = `translate3d(${this.panOffsetPx.toFixed(1)}px, 0, 0)`;
  }

  getStillUrl(stationId, lightMode, lightsOn, openActionId) {
    if (openActionId) {
      const act = this.actionMap.get(openActionId);
      if (act && act.open_still) return `./cinematic/${act.open_still}`;
    }
    const st = this.stationMap.get(stationId);
    const canDim = st && st.supports_lights_off;
    let tag = lightMode === 'night' ? 'night' : 'day';
    if (!lightsOn && canDim) {
      tag = lightMode === 'night' ? 'night_dim' : 'day_dim';
    }
    return `./cinematic/stills/${stationId}_${tag}.webp`;
  }

  loadStillImage(url) {
    return new Promise((resolve) => {
      const tmp = new Image();
      tmp.onload = () => {
        this.dom.still.src = url;
        resolve(true);
      };
      tmp.onerror = () => resolve(false);
      tmp.src = url;
    });
  }

  async ensureClipUrl(relPath) {
    const fullUrl = `./cinematic/${relPath}`;
    if (this.blobCache.has(fullUrl)) {
      return this.blobCache.get(fullUrl);
    }
    try {
      const res = await fetch(fullUrl);
      if (!res.ok) return fullUrl;
      const blob = await res.blob();
      this.metrics.bytes_fetched += blob.size;
      const objUrl = URL.createObjectURL(blob);
      this.blobCache.set(fullUrl, objUrl);
      return objUrl;
    } catch (_) {
      return fullUrl;
    }
  }

  preloadUrl(relPath) {
    if (!relPath) return;
    const fullUrl = `./cinematic/${relPath}`;
    if (this.preloadedUrls.has(fullUrl)) return;
    this.preloadedUrls.add(fullUrl);
    this.metrics.preloaded_count += 1;
    this.ensureClipUrl(relPath);
  }

  preloadNeighbors() {
    if (!this.manifest) return;
    const sid = this.state.station;
    const lm = this.state.lightMode;
    const edges = this.getEdgesForMode(lm);
    for (const e of edges) {
      if (e.from === sid) {
        this.preloadUrl(e.clip);
      }
    }
    for (const act of this.manifest.actions) {
      if (act.station === sid && act.open_mp4) {
        this.preloadUrl(act.open_mp4);
      }
    }
  }

  getEdgesForMode(modeTag) {
    const out = [];
    for (const tr of this.manifest.transitions) {
      if (tr.mode !== modeTag) continue;
      out.push({ from: tr.from, to: tr.to, clip: tr.fwd, mode: modeTag });
      out.push({ from: tr.to, to: tr.from, clip: tr.rev, mode: modeTag });
    }
    return out;
  }

  findRoute(fromId, toId, modeTag) {
    if (fromId === toId) return [];
    const edges = this.getEdgesForMode(modeTag);
    const q = [[fromId, []]];
    const visited = new Set([fromId]);
    while (q.length > 0) {
      const [cur, path] = q.shift();
      for (const e of edges) {
        if (e.from !== cur || visited.has(e.to)) continue;
        const nextPath = [...path, e];
        if (e.to === toId) return nextPath;
        visited.add(e.to);
        q.push([e.to, nextPath]);
      }
    }
    return null;
  }

  async playClipSeamless(relPath, endStillUrl) {
    const tStart = performance.now();
    const vid = this.dom.video;
    const clipSrc = await this.ensureClipUrl(relPath);
    const preStill = new Image();
    preStill.src = endStillUrl;

    return new Promise((resolve) => {
      let revealed = false;
      let finished = false;

      const revealVideo = () => {
        if (revealed || finished) return;
        revealed = true;
        const lat = Math.round(performance.now() - tStart);
        this.metrics.latencies_ms.push(lat);
        this.metrics.clips_played += 1;
        vid.style.opacity = '1';
      };

      const finish = () => {
        if (finished) return;
        finished = true;
        vid.removeEventListener('ended', finish);
        vid.removeEventListener('error', finish);
        vid.removeEventListener('playing', onPlay);
        this.dom.still.src = endStillUrl;
        requestAnimationFrame(() => {
          requestAnimationFrame(() => {
            vid.style.opacity = '0';
            resolve(true);
          });
        });
      };

      const onPlay = () => {
        if (typeof vid.requestVideoFrameCallback === 'function') {
          vid.requestVideoFrameCallback(() => revealVideo());
        } else {
          setTimeout(revealVideo, 30);
        }
      };

      vid.pause();
      vid.src = clipSrc;
      vid.currentTime = 0;
      vid.addEventListener('playing', onPlay);
      vid.addEventListener('ended', finish);
      vid.addEventListener('error', finish);

      const playPromise = vid.play();
      if (playPromise && typeof playPromise.catch === 'function') {
        playPromise.catch(() => {
          finish();
        });
      }
      setTimeout(() => {
        if (!finished) finish();
      }, 6500);
    });
  }

  async closeCurrentActionIfNeeded() {
    if (!this.state.openActionId) return;
    const act = this.actionMap.get(this.state.openActionId);
    this.state.openActionId = null;
    if (act && act.close_mp4) {
      const restUrl = this.getStillUrl(this.state.station, 'day', this.state.lightsOn, null);
      await this.playClipSeamless(act.close_mp4, restUrl);
    }
  }

  async goToStation(targetId, pushHistory = true) {
    if (!this.manifest || this.state.busy) return false;
    if (!this.stationMap.has(targetId)) return false;
    if (this.state.station === targetId && !this.state.openActionId) return true;

    this.state.busy = true;
    this.renderHotspots();
    if (this.callbacks.onSelectAppliance) this.callbacks.onSelectAppliance(null, false);

    try {
      await this.closeCurrentActionIfNeeded();
      if (this.state.station !== targetId) {
        if (pushHistory) {
          this.history.push(this.state.station);
          if (this.history.length > 16) this.history.shift();
        }
        let modeForRoute = this.state.lightMode;
        let route = this.findRoute(this.state.station, targetId, modeForRoute);
        if (!route && modeForRoute === 'night') {
          modeForRoute = 'day';
          this.state.lightMode = 'day';
          const dayStill = this.getStillUrl(this.state.station, 'day', true, null);
          await this.loadStillImage(dayStill);
          route = this.findRoute(this.state.station, targetId, 'day');
        }
        if (route && route.length > 0) {
          if (!this.state.lightsOn) {
            this.state.lightsOn = true;
            await this.loadStillImage(this.getStillUrl(this.state.station, modeForRoute, true, null));
          }
          for (const hop of route) {
            const hopStill = this.getStillUrl(hop.to, hop.mode, true, null);
            await this.playClipSeamless(hop.clip, hopStill);
            this.state.station = hop.to;
          }
        } else {
          this.state.station = targetId;
          await this.loadStillImage(this.getStillUrl(targetId, this.state.lightMode, this.state.lightsOn, null));
        }
      }
      this.layoutStage(0.5);
    } finally {
      this.state.busy = false;
      this.renderHotspots();
      this.preloadNeighbors();
      this.notifyState();
    }
    return true;
  }

  async goBack() {
    if (this.state.busy || this.history.length === 0) return false;
    const prev = this.history.pop();
    return this.goToStation(prev, false);
  }

  async toggleAction(actionId) {
    if (!this.manifest || this.state.busy) return { ok: false };
    const act = this.actionMap.get(actionId);
    if (!act) return { ok: false };

    this.state.busy = true;
    this.renderHotspots();
    let openedNow = false;

    try {
      if (this.state.station !== act.station) {
        this.state.busy = false;
        await this.goToStation(act.station, true);
        this.state.busy = true;
        this.renderHotspots();
      }

      if (this.state.lightMode !== 'day' || !this.state.lightsOn) {
        this.state.lightMode = 'day';
        this.state.lightsOn = true;
        await this.loadStillImage(this.getStillUrl(this.state.station, 'day', true, null));
        if (this.callbacks.onToast) {
          this.callbacks.onToast('Chuyển ánh sáng ban ngày để mở chi tiết thiết bị');
        }
      }

      if (this.state.openActionId === actionId) {
        await this.closeCurrentActionIfNeeded();
        openedNow = false;
      } else {
        if (this.state.openActionId) {
          await this.closeCurrentActionIfNeeded();
        }
        const openStillUrl = this.getStillUrl(this.state.station, 'day', true, actionId);
        await this.playClipSeamless(act.open_mp4, openStillUrl);
        this.state.openActionId = actionId;
        openedNow = true;
        if (act.close_mp4) this.preloadUrl(act.close_mp4);
      }

      if (act.inst && this.applianceMap.has(act.inst) && this.callbacks.onSelectAppliance) {
        this.callbacks.onSelectAppliance(this.applianceMap.get(act.inst), openedNow, act.id);
      }
    } finally {
      this.state.busy = false;
      this.renderHotspots();
      this.notifyState();
    }
    return { ok: true, opened: openedNow, actionId };
  }

  async setLightMode(mode) {
    const next = mode === 'night' || mode === 'EVENING' ? 'night' : 'day';
    if (this.state.busy || this.state.lightMode === next) return this.state.lightMode;
    this.state.busy = true;
    try {
      await this.closeCurrentActionIfNeeded();
      this.state.lightMode = next;
      const url = this.getStillUrl(this.state.station, this.state.lightMode, this.state.lightsOn, null);
      await this.loadStillImage(url);
      this.preloadNeighbors();
    } finally {
      this.state.busy = false;
      this.renderHotspots();
      this.notifyState();
    }
    return this.state.lightMode;
  }

  async setLightsOn(on) {
    const next = !!on;
    if (this.state.busy) return this.state.lightsOn;
    const st = this.stationMap.get(this.state.station);
    if (st && !st.supports_lights_off && !next) {
      if (this.callbacks.onToast) {
        this.callbacks.onToast('Bật/tắt đèn hỗ trợ tại Toàn cảnh, Phòng khách và Đảo bếp');
      }
      return this.state.lightsOn;
    }
    this.state.busy = true;
    try {
      await this.closeCurrentActionIfNeeded();
      this.state.lightsOn = next;
      const url = this.getStillUrl(this.state.station, this.state.lightMode, this.state.lightsOn, null);
      await this.loadStillImage(url);
    } finally {
      this.state.busy = false;
      this.renderHotspots();
      this.notifyState();
    }
    return this.state.lightsOn;
  }

  renderHotspots() {
    const layer = this.dom.hotspots;
    layer.innerHTML = '';
    const st = this.stationMap.get(this.state.station);
    if (!st || this.state.busy) return;

    for (const hs of st.hotspots || []) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = `cinHotspot kind-${hs.kind}`;
      const isOpenAct = hs.kind === 'action' && this.state.openActionId === hs.action_id;
      if (isOpenAct) btn.classList.add('opened');
      const sx = Math.max(0.06, Math.min(0.94, hs.screen_x));
      const sy = Math.max(0.14, Math.min(0.84, hs.screen_y));
      btn.style.left = `${(sx * 100).toFixed(2)}%`;
      btn.style.top = `${(sy * 100).toFixed(2)}%`;
      if (sx < 0.18) {
        btn.classList.add('align-left');
      } else if (sx > 0.82) {
        btn.classList.add('align-right');
      }
      btn.dataset.kind = hs.kind;
      if (hs.target) btn.dataset.target = hs.target;
      if (hs.action_id) btn.dataset.action = hs.action_id;
      if (hs.inst) btn.dataset.inst = hs.inst;

      let labelText = hs.label;
      if (hs.kind === 'action') {
        const act = this.actionMap.get(hs.action_id);
        if (act) labelText = isOpenAct ? act.label_close : act.label_open;
      }

      const dot = document.createElement('span');
      dot.className = 'hsDot';
      const txt = document.createElement('span');
      txt.className = 'hsLabel';
      txt.textContent = labelText;
      btn.append(dot, txt);

      btn.addEventListener('click', (e) => {
        e.stopPropagation();
        if (hs.kind === 'nav') {
          this.goToStation(hs.target, true);
        } else if (hs.kind === 'action') {
          this.toggleAction(hs.action_id);
        } else if (hs.kind === 'sku' && hs.inst && this.applianceMap.has(hs.inst)) {
          if (this.callbacks.onSelectAppliance) {
            this.callbacks.onSelectAppliance(this.applianceMap.get(hs.inst), false, null);
          }
        }
      });
      layer.appendChild(btn);
    }
  }

  notifyState() {
    if (this.callbacks.onStateChange) {
      const st = this.stationMap.get(this.state.station);
      this.callbacks.onStateChange({
        station: this.state.station,
        stationTitle: st ? st.title : '',
        lightMode: this.state.lightMode,
        lightsOn: this.state.lightsOn,
        supportsLightsOff: st ? !!st.supports_lights_off : false,
        openActionId: this.state.openActionId,
        canGoBack: this.history.length > 0,
        busy: this.state.busy,
      });
    }
  }

  getMetrics() {
    const lats = this.metrics.latencies_ms;
    const avgLat = lats.length ? Math.round(lats.reduce((a, b) => a + b, 0) / lats.length) : 0;
    const maxLat = lats.length ? Math.max(...lats) : 0;
    return {
      init_ms: this.metrics.init_ms,
      first_still_ms: this.metrics.first_still_ms,
      clips_played: this.metrics.clips_played,
      avg_clip_latency_ms: avgLat,
      max_clip_latency_ms: maxLat,
      buffering_events: this.metrics.buffering_events,
      preloaded_count: this.metrics.preloaded_count,
      bytes_fetched: this.metrics.bytes_fetched,
      mb_fetched: +(this.metrics.bytes_fetched / (1024 * 1024)).toFixed(2),
      station: this.state.station,
      lightMode: this.state.lightMode,
      lightsOn: this.state.lightsOn,
      openActionId: this.state.openActionId,
      canGoBack: this.history.length > 0,
    };
  }
}
