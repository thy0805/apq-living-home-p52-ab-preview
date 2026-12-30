import * as THREE from 'three';

export class WalkController {
  constructor(camera, domElement, catalog, joyEl, knobEl) {
    this.camera = camera;
    this.domElement = domElement;
    this.bounds = catalog.walk_bounds_gl;
    this.staticColliders = catalog.colliders_gl || [];
    this.dynamicColliders = new Map();
    this.radius = 0.24;
    this.eyeHeight = 1.52;
    this.moveSpeed = 1.85;
    this.yaw = 0;
    this.pitch = 0;
    this.keys = new Set();
    this.joyVec = { x: 0, y: 0 };
    this.isDragging = false;
    this.dragMoved = 0;
    this.lastPtr = { x: 0, y: 0 };
    this.activeLookPtrId = null;
    this.transition = null;
    this.collisionHits = 0;
    this.onTap = null;
    this.enabled = true;

    this.setPose(catalog.spawn_gl.pos, catalog.spawn_gl.tgt, 42.0, false);
    this.bindDesktopEvents();
    this.bindJoystick(joyEl, knobEl);
  }

  setDynamicCollider(id, aabbOrNull) {
    if (!aabbOrNull) {
      this.dynamicColliders.delete(id);
      return;
    }
    this.dynamicColliders.set(id, aabbOrNull);
    if (this.isBlocked(this.camera.position.x, this.camera.position.z)) {
      const safe = this.findNearestFreePoint(this.camera.position.x, this.camera.position.z);
      if (safe) {
        this.camera.position.x = safe[0];
        this.camera.position.z = safe[1];
      }
    }
  }

  getDynamicColliderCount() {
    return this.dynamicColliders.size;
  }

  isBlocked(x, z, extraMargin = 0) {
    const r = this.radius + extraMargin;
    if (x < this.bounds.minX + r || x > this.bounds.maxX - r || z < this.bounds.minZ + r || z > this.bounds.maxZ - r) {
      return true;
    }
    for (const c of this.staticColliders) {
      if (x > c.minX - r && x < c.maxX + r && z > c.minZ - r && z < c.maxZ + r) {
        return true;
      }
    }
    for (const c of this.dynamicColliders.values()) {
      if (x > c.minX - r && x < c.maxX + r && z > c.minZ - r && z < c.maxZ + r) {
        return true;
      }
    }
    return false;
  }

  segmentClear(x0, z0, x1, z1) {
    const dist = Math.hypot(x1 - x0, z1 - z0);
    const steps = Math.max(2, Math.ceil(dist / 0.12));
    for (let i = 1; i <= steps; i++) {
      const u = i / steps;
      if (this.isBlocked(x0 + (x1 - x0) * u, z0 + (z1 - z0) * u, -0.02)) {
        return false;
      }
    }
    return true;
  }

  findNearestFreePoint(x, z) {
    if (!this.isBlocked(x, z)) return [x, z];
    for (let rad = 0.12; rad <= 1.6; rad += 0.12) {
      for (let a = 0; a < 16; a++) {
        const ang = (a / 16) * Math.PI * 2;
        const nx = x + Math.cos(ang) * rad;
        const nz = z + Math.sin(ang) * rad;
        if (!this.isBlocked(nx, nz)) return [nx, nz];
      }
    }
    return null;
  }

  computeSafePathXZ(startPos, endPos) {
    const sx = startPos.x;
    const sz = startPos.z;
    const ex = endPos.x;
    const ez = endPos.z;
    if (this.segmentClear(sx, sz, ex, ez)) {
      return [[sx, sz], [ex, ez]];
    }

    const step = 0.18;
    const minX = this.bounds.minX + this.radius;
    const maxX = this.bounds.maxX - this.radius;
    const minZ = this.bounds.minZ + this.radius;
    const maxZ = this.bounds.maxZ - this.radius;
    const cols = Math.max(2, Math.floor((maxX - minX) / step) + 1);
    const rows = Math.max(2, Math.floor((maxZ - minZ) / step) + 1);

    const toCell = (x, z) => [
      Math.max(0, Math.min(cols - 1, Math.round((x - minX) / step))),
      Math.max(0, Math.min(rows - 1, Math.round((z - minZ) / step))),
    ];
    const toWorld = (cx, cz) => [minX + cx * step, minZ + cz * step];

    const startSafe = this.findNearestFreePoint(sx, sz) || [sx, sz];
    const endSafe = this.findNearestFreePoint(ex, ez) || [ex, ez];
    const [scx, scz] = toCell(startSafe[0], startSafe[1]);
    const [ecx, ecz] = toCell(endSafe[0], endSafe[1]);
    const key = (cx, cz) => cz * cols + cx;

    const open = new Map();
    const closed = new Set();
    const cameFrom = new Map();
    const gScore = new Map();
    const sk = key(scx, scz);
    const ek = key(ecx, ecz);
    gScore.set(sk, 0);
    open.set(sk, Math.hypot(ecx - scx, ecz - scz));

    const dirs = [
      [1, 0, 1], [-1, 0, 1], [0, 1, 1], [0, -1, 1],
      [1, 1, 1.414], [-1, 1, 1.414], [1, -1, 1.414], [-1, -1, 1.414],
    ];

    let found = false;
    let guard = 0;
    while (open.size > 0 && guard < 4500) {
      guard += 1;
      let cur = -1;
      let bestF = Infinity;
      for (const [k, f] of open.entries()) {
        if (f < bestF) {
          bestF = f;
          cur = k;
        }
      }
      if (cur === ek) {
        found = true;
        break;
      }
      open.delete(cur);
      closed.add(cur);
      const cx = cur % cols;
      const cz = Math.floor(cur / cols);
      const cg = gScore.get(cur) || 0;

      for (const [dx, dz, cost] of dirs) {
        const nx = cx + dx;
        const nz = cz + dz;
        if (nx < 0 || nx >= cols || nz < 0 || nz >= rows) continue;
        const nk = key(nx, nz);
        if (closed.has(nk)) continue;
        const [wx, wz] = toWorld(nx, nz);
        if (nk !== ek && this.isBlocked(wx, wz, -0.02)) continue;
        const ng = cg + cost;
        if (!gScore.has(nk) || ng < gScore.get(nk)) {
          cameFrom.set(nk, cur);
          gScore.set(nk, ng);
          open.set(nk, ng + Math.hypot(ecx - nx, ecz - nz));
        }
      }
    }

    if (!found) {
      return [[sx, sz], [ex, ez]];
    }

    const raw = [];
    let c = ek;
    while (c !== undefined) {
      const cx = c % cols;
      const cz = Math.floor(c / cols);
      raw.push(toWorld(cx, cz));
      if (c === sk) break;
      c = cameFrom.get(c);
    }
    raw.reverse();
    raw[0] = [sx, sz];
    raw[raw.length - 1] = [ex, ez];

    const pruned = [raw[0]];
    let anchor = 0;
    while (anchor < raw.length - 1) {
      let far = raw.length - 1;
      while (far > anchor + 1) {
        if (this.segmentClear(raw[anchor][0], raw[anchor][1], raw[far][0], raw[far][1])) {
          break;
        }
        far -= 1;
      }
      pruned.push(raw[far]);
      anchor = far;
    }
    return pruned;
  }

  setPose(posArr, tgtArr, fov = null, smooth = true) {
    const p = new THREE.Vector3(posArr[0], posArr[1], posArr[2]);
    const t = new THREE.Vector3(tgtArr[0], tgtArr[1], tgtArr[2]);
    const dir = t.clone().sub(p).normalize();
    const targetYaw = Math.atan2(-dir.x, -dir.z);
    const targetPitch = Math.asin(THREE.MathUtils.clamp(dir.y, -0.95, 0.95));
    const targetFov = fov || this.camera.fov;

    if (!smooth) {
      this.transition = null;
      this.camera.position.copy(p);
      this.yaw = targetYaw;
      this.pitch = targetPitch;
      this.applyOrientation();
      if (Math.abs(this.camera.fov - targetFov) > 0.01) {
        this.camera.fov = targetFov;
        this.camera.updateProjectionMatrix();
      }
      return { waypoints: [[p.x, p.z]] };
    }

    const waypointsXZ = this.computeSafePathXZ(this.camera.position, p);
    const pts3 = waypointsXZ.map((wp, idx) => {
      const u = waypointsXZ.length > 1 ? idx / (waypointsXZ.length - 1) : 1;
      return new THREE.Vector3(wp[0], THREE.MathUtils.lerp(this.camera.position.y, p.y, u), wp[1]);
    });
    const totalLen = pts3.reduce((acc, pt, i) => (i === 0 ? 0 : acc + pt.distanceTo(pts3[i - 1])), 0);
    const dur = THREE.MathUtils.clamp(0.55 + totalLen * 0.20, 0.65, 1.85);

    let dYaw = targetYaw - this.yaw;
    while (dYaw > Math.PI) dYaw -= Math.PI * 2;
    while (dYaw < -Math.PI) dYaw += Math.PI * 2;

    this.transition = {
      t: 0,
      dur,
      pts: pts3,
      startYaw: this.yaw,
      endYaw: this.yaw + dYaw,
      startPitch: this.pitch,
      endPitch: targetPitch,
      startFov: this.camera.fov,
      endFov: targetFov,
    };
    return { waypoints: waypointsXZ, duration: dur };
  }

  samplePolyline(pts, u) {
    if (pts.length === 1) return pts[0].clone();
    const segLens = [];
    let total = 0;
    for (let i = 1; i < pts.length; i++) {
      const l = pts[i].distanceTo(pts[i - 1]);
      segLens.push(l);
      total += l;
    }
    if (total < 1e-4) return pts[pts.length - 1].clone();
    let targetDist = u * total;
    for (let i = 0; i < segLens.length; i++) {
      if (targetDist <= segLens[i] || i === segLens.length - 1) {
        const localU = segLens[i] > 1e-4 ? targetDist / segLens[i] : 1;
        return new THREE.Vector3().lerpVectors(pts[i], pts[i + 1], THREE.MathUtils.clamp(localU, 0, 1));
      }
      targetDist -= segLens[i];
    }
    return pts[pts.length - 1].clone();
  }

  applyOrientation() {
    this.pitch = THREE.MathUtils.clamp(this.pitch, -1.22, 1.22);
    const euler = new THREE.Euler(this.pitch, this.yaw, 0, 'YXZ');
    this.camera.quaternion.setFromEuler(euler);
  }

  bindDesktopEvents() {
    window.addEventListener('keydown', (e) => {
      if (!this.enabled) return;
      if (e.target && (e.target.tagName === 'INPUT' || e.target.tagName === 'TEXTAREA')) return;
      this.keys.add(e.code);
      if (['KeyW', 'KeyA', 'KeyS', 'KeyD', 'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight'].includes(e.code)) {
        this.transition = null;
      }
    });
    window.addEventListener('keyup', (e) => {
      this.keys.delete(e.code);
    });
    window.addEventListener('blur', () => this.keys.clear());

    this.domElement.addEventListener('pointerdown', (e) => {
      if (!this.enabled) return;
      if (e.button !== 0 && e.pointerType === 'mouse') return;
      if (this.activeLookPtrId !== null) return;
      this.activeLookPtrId = e.pointerId;
      this.isDragging = true;
      this.dragMoved = 0;
      this.lastPtr.x = e.clientX;
      this.lastPtr.y = e.clientY;
      this.domElement.classList.add('dragging');
    });

    window.addEventListener('pointermove', (e) => {
      if (!this.enabled || !this.isDragging || e.pointerId !== this.activeLookPtrId) return;
      const dx = e.clientX - this.lastPtr.x;
      const dy = e.clientY - this.lastPtr.y;
      this.lastPtr.x = e.clientX;
      this.lastPtr.y = e.clientY;
      this.dragMoved += Math.hypot(dx, dy);
      if (this.dragMoved > 4) {
        this.transition = null;
        const sens = e.pointerType === 'touch' ? 0.0044 : 0.0029;
        this.yaw -= dx * sens;
        this.pitch -= dy * sens;
        this.applyOrientation();
      }
    });

    const endDrag = (e) => {
      if (e.pointerId !== this.activeLookPtrId) return;
      const wasTap = this.dragMoved < 8;
      this.isDragging = false;
      this.activeLookPtrId = null;
      this.domElement.classList.remove('dragging');
      if (this.enabled && wasTap && this.onTap) {
        this.onTap(e.clientX, e.clientY);
      }
    };
    window.addEventListener('pointerup', endDrag);
    window.addEventListener('pointercancel', endDrag);

    this.domElement.addEventListener('wheel', (e) => {
      if (!this.enabled) return;
      e.preventDefault();
      this.transition = null;
      const step = -Math.sign(e.deltaY) * 0.28;
      this.moveLocal(0, step);
    }, { passive: false });
  }

  bindJoystick(joyEl, knobEl) {
    if (!joyEl || !knobEl) return;
    let joyPtrId = null;
    const maxR = 34;
    const updateStick = (clientX, clientY) => {
      const rect = joyEl.getBoundingClientRect();
      const cx = rect.left + rect.width * 0.5;
      const cy = rect.top + rect.height * 0.5;
      let dx = clientX - cx;
      let dy = clientY - cy;
      const len = Math.hypot(dx, dy);
      if (len > maxR) {
        dx = (dx / len) * maxR;
        dy = (dy / len) * maxR;
      }
      knobEl.style.transform = `translate(${dx.toFixed(1)}px, ${dy.toFixed(1)}px)`;
      this.joyVec.x = dx / maxR;
      this.joyVec.y = -dy / maxR;
      this.transition = null;
    };

    joyEl.addEventListener('pointerdown', (e) => {
      if (!this.enabled) return;
      e.stopPropagation();
      joyPtrId = e.pointerId;
      try {
        joyEl.setPointerCapture(e.pointerId);
      } catch (_) {
      }
      updateStick(e.clientX, e.clientY);
    });
    joyEl.addEventListener('pointermove', (e) => {
      if (e.pointerId !== joyPtrId) return;
      e.stopPropagation();
      updateStick(e.clientX, e.clientY);
    });
    const resetJoy = (e) => {
      if (e.pointerId !== joyPtrId) return;
      joyPtrId = null;
      this.joyVec.x = 0;
      this.joyVec.y = 0;
      knobEl.style.transform = 'translate(0px, 0px)';
    };
    joyEl.addEventListener('pointerup', resetJoy);
    joyEl.addEventListener('pointercancel', resetJoy);
  }

  tryMoveWorld(dx, dz) {
    const curX = this.camera.position.x;
    const curZ = this.camera.position.z;
    const nx = curX + dx;
    const nz = curZ + dz;
    let hit = false;

    if (!this.isBlocked(nx, nz)) {
      this.camera.position.x = nx;
      this.camera.position.z = nz;
    } else {
      hit = true;
      if (!this.isBlocked(nx, curZ)) {
        this.camera.position.x = nx;
      } else if (!this.isBlocked(curX, nz)) {
        this.camera.position.z = nz;
      }
    }
    if (hit) this.collisionHits += 1;
    return !hit;
  }

  moveLocal(strafe, forward) {
    const sinY = Math.sin(this.yaw);
    const cosY = Math.cos(this.yaw);
    const fwdX = -sinY;
    const fwdZ = -cosY;
    const rightX = cosY;
    const rightZ = -sinY;
    const dx = fwdX * forward + rightX * strafe;
    const dz = fwdZ * forward + rightZ * strafe;
    return this.tryMoveWorld(dx, dz);
  }

  getRoomLabel() {
    const x = this.camera.position.x;
    const by = -this.camera.position.z;
    if (x < 5.3 && by >= 3.85) return 'Khu Bếp & Đảo Bếp';
    if (x < 5.2 && by < 3.85) return 'Phòng Khách & Ban Công';
    if (x >= 5.2 && by >= 3.6) return 'Khu Bàn Ăn & Tủ Rượu';
    return 'Không Gian Mở Khách – Bếp';
  }

  update(dt) {
    if (!this.enabled) return;
    if (this.transition) {
      const tr = this.transition;
      tr.t = Math.min(1, tr.t + dt / tr.dur);
      const ease = 1 - Math.pow(1 - tr.t, 3);
      const pos = this.samplePolyline(tr.pts, ease);
      this.camera.position.copy(pos);
      this.yaw = THREE.MathUtils.lerp(tr.startYaw, tr.endYaw, ease);
      this.pitch = THREE.MathUtils.lerp(tr.startPitch, tr.endPitch, ease);
      this.camera.fov = THREE.MathUtils.lerp(tr.startFov, tr.endFov, ease);
      this.camera.updateProjectionMatrix();
      this.applyOrientation();
      if (tr.t >= 1) this.transition = null;
      return;
    }

    let fwd = this.joyVec.y;
    let strafe = this.joyVec.x;
    if (this.keys.has('KeyW') || this.keys.has('ArrowUp')) fwd += 1;
    if (this.keys.has('KeyS') || this.keys.has('ArrowDown')) fwd -= 1;
    if (this.keys.has('KeyD') || this.keys.has('ArrowRight')) strafe += 1;
    if (this.keys.has('KeyA') || this.keys.has('ArrowLeft')) strafe -= 1;

    const mag = Math.hypot(fwd, strafe);
    if (mag > 0.02) {
      const clamped = Math.min(1, mag);
      const boost = this.keys.has('ShiftLeft') || this.keys.has('ShiftRight') ? 1.45 : 1.0;
      const dist = this.moveSpeed * boost * clamped * dt;
      this.moveLocal((strafe / mag) * dist, (fwd / mag) * dist);
      this.camera.position.y = THREE.MathUtils.lerp(this.camera.position.y, this.eyeHeight, Math.min(1, dt * 8));
    }
  }
}
