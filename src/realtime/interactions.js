import * as THREE from 'three';

export class InteractionManager {
  constructor(scene, camera, catalog, lighting, controller, callbacks) {
    this.scene = scene;
    this.camera = camera;
    this.catalog = catalog;
    this.lighting = lighting;
    this.controller = controller;
    this.callbacks = callbacks || {};
    this.raycaster = new THREE.Raycaster();
    this.pointerNdc = new THREE.Vector2();

    this.applianceMap = new Map();
    for (const a of catalog.appliances) {
      this.applianceMap.set(a.inst_object, a);
    }
    this.grabbableMap = new Map();
    for (const g of catalog.grabbables) {
      this.grabbableMap.set(g.object_name, g);
    }

    this.shellRoot = null;
    this.appliancesRoot = null;
    this.propsRoot = null;
    this.mixer = null;
    this.clipsByInst = new Map();
    this.applianceStates = new Map();
    this.applianceProgress = new Map();
    this.pivotNodes = new Map();
    this.fallbackAnims = [];
    this.dynColliderSpecs = catalog.dynamic_collider_specs_gl || {};

    this.propNodes = new Map();
    this.propMetrics = new Map();
    this.propShadows = new Map();
    this.propOriginalTransforms = new Map();
    this.fallingProps = [];
    this.heldProp = null;
    this.movedPropCount = 0;

    this.placeMarker = this.createPlaceMarker();
    this.scene.add(this.placeMarker);
    this.curPlacePoint = null;
    this.curtainMesh = null;
    this.curtainOpen = true;
    this.selectedAppliance = null;
    this.demoOpenState = false;
  }

  createPlaceMarker() {
    const grp = new THREE.Group();
    const ringGeo = new THREE.RingGeometry(0.055, 0.078, 32);
    ringGeo.rotateX(-Math.PI * 0.5);
    const ringMat = new THREE.MeshBasicMaterial({ color: 0xc5a162, side: THREE.DoubleSide, transparent: true, opacity: 0.94, depthTest: true });
    const ring = new THREE.Mesh(ringGeo, ringMat);
    const dotGeo = new THREE.CircleGeometry(0.018, 20);
    dotGeo.rotateX(-Math.PI * 0.5);
    const dotMat = new THREE.MeshBasicMaterial({ color: 0x0f3b31, side: THREE.DoubleSide, transparent: true, opacity: 0.95 });
    const dot = new THREE.Mesh(dotGeo, dotMat);
    grp.add(ring, dot);
    grp.userData.ringMat = ringMat;
    grp.userData.dotMat = dotMat;
    grp.visible = false;
    return grp;
  }

  registerShell(shellRoot) {
    this.shellRoot = shellRoot;
    shellRoot.traverse((o) => {
      if (o.isMesh) {
        o.userData.apqOccluder = true;
      }
      if (o.name && o.name.includes('ARCH_CURTAIN_W_SHEER')) {
        this.curtainMesh = o;
      }
    });
  }

  setCurtainOpen(open) {
    this.curtainOpen = !!open;
    if (this.curtainMesh) {
      this.curtainMesh.visible = true;
      const m = this.curtainMesh.material;
      if (m) {
        m.opacity = this.curtainOpen ? 0.26 : 0.72;
      }
      this.curtainMesh.scale.z = this.curtainOpen ? 1.0 : 1.38;
    }
  }

  registerAppliances(gltf) {
    this.appliancesRoot = gltf.scene;
    this.mixer = new THREE.AnimationMixer(gltf.scene);

    gltf.scene.traverse((obj) => {
      if (obj.name && obj.name.startsWith('PIV_')) {
        this.pivotNodes.set(obj.name, {
          node: obj,
          restPos: obj.position.clone(),
          restQuat: obj.quaternion.clone(),
        });
      }
      let cur = obj;
      while (cur) {
        if (this.applianceMap.has(cur.name)) {
          obj.userData.apqInst = cur.name;
          break;
        }
        cur = cur.parent;
      }
    });

    for (const clip of gltf.animations || []) {
      const cname = clip.name || '';
      for (const a of this.catalog.appliances) {
        const iid = a.instance_id;
        if (cname.includes(iid) || a.pivots.some((pv) => clip.tracks.some((tr) => tr.name.startsWith(pv + '.')))) {
          if (!this.clipsByInst.has(a.inst_object)) {
            this.clipsByInst.set(a.inst_object, []);
          }
          const action = this.mixer.clipAction(clip);
          action.setLoop(THREE.LoopOnce, 1);
          action.clampWhenFinished = true;
          this.clipsByInst.get(a.inst_object).push(action);
        }
      }
    }
  }

  registerProps(gltf) {
    this.propsRoot = gltf.scene;
    gltf.scene.updateMatrixWorld(true);
    const box = new THREE.Box3();
    const size = new THREE.Vector3();
    const wpos = new THREE.Vector3();

    gltf.scene.traverse((obj) => {
      if (this.grabbableMap.has(obj.name)) {
        this.propNodes.set(obj.name, obj);
        box.setFromObject(obj);
        box.getSize(size);
        obj.getWorldPosition(wpos);
        const bottomOffset = box.min.y - wpos.y;
        const radius = Math.max(0.045, Math.min(0.24, Math.max(size.x, size.z) * 0.48));
        this.propMetrics.set(obj.name, { bottomOffset, radius, height: Math.max(0.04, size.y) });
        this.propOriginalTransforms.set(obj.name, {
          parent: obj.parent,
          position: obj.position.clone(),
          quaternion: obj.quaternion.clone(),
          scale: obj.scale.clone(),
          worldPos: wpos.clone(),
        });
        const sh = this.lighting.addGroundedContactShadow(wpos.x, box.min.y, wpos.z, radius * 1.15, radius * 1.15, 0.50);
        this.propShadows.set(obj.name, sh);
        obj.traverse((ch) => {
          ch.userData.apqProp = obj.name;
        });
      }
    });
  }

  syncPropShadow(name, node) {
    const sh = this.propShadows.get(name);
    const met = this.propMetrics.get(name);
    if (!sh || !met) return;
    const wp = new THREE.Vector3();
    node.getWorldPosition(wp);
    const floorY = this.findSurfaceBelow(wp.x, wp.y + met.bottomOffset + 0.04, wp.z);
    const clearance = Math.max(0, (wp.y + met.bottomOffset) - floorY);
    sh.position.set(wp.x, floorY + 0.0025, wp.z);
    const fade = Math.max(0.08, 1.0 - clearance * 2.4);
    sh.material.opacity = 0.52 * fade;
    const spread = 1.0 + clearance * 1.1;
    sh.scale.set(spread, 1, spread);
  }

  findSurfaceBelow(x, y, z) {
    let bestY = 0.0;
    for (const s of this.catalog.placement_surfaces) {
      if (x >= s.minX - 0.06 && x <= s.maxX + 0.06 && z >= s.minZ - 0.06 && z <= s.maxZ + 0.06) {
        if (s.y <= y + 0.05 && s.y > bestY) {
          bestY = s.y;
        }
      }
    }
    return bestY;
  }

  updateDynamicColliderFor(instObjName, ratio) {
    const spec = this.dynColliderSpecs[instObjName];
    if (!spec || !this.controller) return;
    if (ratio > 0.15) {
      this.controller.setDynamicCollider(instObjName, spec);
    } else {
      this.controller.setDynamicCollider(instObjName, null);
    }
  }

  toggleAppliance(instObjName) {
    const info = this.applianceMap.get(instObjName);
    if (!info) return { ok: false, opened: false };

    const wasOpen = !!this.applianceStates.get(instObjName);
    const nextOpen = !wasOpen;
    this.applianceStates.set(instObjName, nextOpen);

    if (info.type_id === 'T02') {
      this.lighting.setOvenLamp(nextOpen);
    }

    const actions = this.clipsByInst.get(instObjName) || [];
    if (actions.length > 0) {
      for (const act of actions) {
        const dur = act.getClip().duration || 2.0;
        const openDur = dur * 0.50;
        act.enabled = true;
        act.paused = false;
        if (nextOpen) {
          act.timeScale = 1.75;
          act.time = THREE.MathUtils.clamp(act.time, 0, openDur);
          act.userDataTargetTime = openDur;
          act.userDataOpenDur = openDur;
          act.play();
        } else {
          act.timeScale = -1.95;
          if (act.time <= 0.005) act.time = openDur;
          act.time = THREE.MathUtils.clamp(act.time, 0, openDur);
          act.userDataTargetTime = 0.0;
          act.userDataOpenDur = openDur;
          act.play();
        }
      }
      this.updateDynamicColliderFor(instObjName, nextOpen ? 1.0 : 0.0);
      return { ok: true, opened: nextOpen, mode: 'clip', tracks: actions.length };
    }

    if (info.pivots && info.pivots.length > 0) {
      this.fallbackAnims = this.fallbackAnims.filter((f) => f.instObjName !== instObjName);
      for (const pvName of info.pivots) {
        const pv = this.pivotNodes.get(pvName);
        if (!pv) continue;
        const targetPos = pv.restPos.clone();
        const targetQuat = pv.restQuat.clone();
        if (nextOpen) {
          if (pvName.includes('DOOR')) {
            const q = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), Math.PI * 0.42);
            targetQuat.multiply(q);
          } else if (pvName.includes('PULLOUT') || pvName.includes('DRAWER') || pvName.includes('TRAY') || pvName.includes('BASKET') || pvName.includes('RACK')) {
            targetPos.z += 0.36;
          } else {
            const q = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(1, 0, 0), Math.PI * 0.32);
            targetQuat.multiply(q);
          }
        }
        this.fallbackAnims.push({ instObjName, node: pv.node, targetPos, targetQuat });
      }
      this.updateDynamicColliderFor(instObjName, nextOpen ? 1.0 : 0.0);
      return { ok: true, opened: nextOpen, mode: 'pivot', tracks: info.pivots.length };
    }

    return { ok: true, opened: nextOpen, mode: 'inspect_only', tracks: 0 };
  }

  toggleDemoShowcase() {
    this.demoOpenState = !this.demoOpenState;
    const demoTargets = [
      'INST_I-T02-01-01',
      'INST_I-T03-01-01',
      'INST_I-T11-01-01',
      'INST_I-T41-01-01',
      'INST_I-T42-01-01',
      'INST_I-T36-01-01',
      'INST_I-T12-01-01',
    ];
    let count = 0;
    for (const id of demoTargets) {
      if (!!this.applianceStates.get(id) !== this.demoOpenState) {
        const r = this.toggleAppliance(id);
        if (r.ok) count += 1;
      }
    }
    return { opened: this.demoOpenState, count };
  }

  grabProp(propName) {
    const node = this.propNodes.get(propName);
    const meta = this.grabbableMap.get(propName);
    if (!node || !meta) return false;
    if (this.heldProp && this.heldProp.name === propName) return true;
    if (this.heldProp) this.returnHeldProp();

    this.fallingProps = this.fallingProps.filter((f) => f.name !== propName);
    this.scene.attach(node);
    this.heldProp = { name: propName, node, meta };
    if (this.callbacks.onCarryChange) this.callbacks.onCarryChange(meta);
    return true;
  }

  validatePlacement(propName, x, y, z, surf) {
    const met = this.propMetrics.get(propName) || { bottomOffset: 0, radius: 0.08, height: 0.12 };
    const r = met.radius;
    if (surf) {
      if (x < surf.minX + r * 0.6 || x > surf.maxX - r * 0.6 || z < surf.minZ + r * 0.6 || z > surf.maxZ - r * 0.6) {
        return { valid: false, reason: 'edge_overflow' };
      }
    }
    const wp = new THREE.Vector3();
    for (const [otherName, otherNode] of this.propNodes.entries()) {
      if (otherName === propName) continue;
      const oMet = this.propMetrics.get(otherName) || { bottomOffset: 0, radius: 0.07 };
      otherNode.getWorldPosition(wp);
      const otherBaseY = wp.y + oMet.bottomOffset;
      if (Math.abs(otherBaseY - y) > 0.18) continue;
      const dist = Math.hypot(wp.x - x, wp.z - z);
      if (dist < (r + oMet.radius) * 0.88 + 0.015) {
        return { valid: false, reason: 'prop_overlap', other: otherName };
      }
    }
    return { valid: true, reason: 'ok' };
  }

  findPlacementPoint(clientX = null, clientY = null) {
    if (clientX !== null && clientY !== null) {
      this.pointerNdc.x = (clientX / window.innerWidth) * 2 - 1;
      this.pointerNdc.y = -(clientY / window.innerHeight) * 2 + 1;
    } else {
      this.pointerNdc.set(0, -0.08);
    }
    this.raycaster.setFromCamera(this.pointerNdc, this.camera);
    const origin = this.raycaster.ray.origin;
    const dir = this.raycaster.ray.direction;

    let best = null;
    let bestDist = 3.6;
    const propName = this.heldProp ? this.heldProp.name : '';
    for (const surf of this.catalog.placement_surfaces) {
      if (Math.abs(dir.y) < 0.001) continue;
      const t = (surf.y - origin.y) / dir.y;
      if (t <= 0.25 || t >= bestDist) continue;
      const hx = origin.x + dir.x * t;
      const hz = origin.z + dir.z * t;
      if (hx >= surf.minX && hx <= surf.maxX && hz >= surf.minZ && hz <= surf.maxZ) {
        bestDist = t;
        const chk = this.validatePlacement(propName, hx, surf.y, hz, surf);
        best = { x: hx, y: surf.y, z: hz, surface: surf.name_vi, surf, valid: chk.valid, reason: chk.reason };
      }
    }
    return best;
  }

  placeHeldProp(explicitPoint = null, useGravity = true) {
    if (!this.heldProp) return { ok: false, reason: 'none_held' };
    const { node, name } = this.heldProp;
    const pt = explicitPoint || this.curPlacePoint || this.findPlacementPoint();
    let targetX;
    let targetZ;
    let surfY;
    let surfObj = null;
    let surfLabel = 'Mặt sàn';

    if (pt) {
      surfObj = pt.surf || this.catalog.placement_surfaces.find((s) => Math.abs(s.y - pt.y) < 0.04 && pt.x >= s.minX && pt.x <= s.maxX && pt.z >= s.minZ && pt.z <= s.maxZ) || null;
      const chk = this.validatePlacement(name, pt.x, pt.y, pt.z, surfObj);
      if (!chk.valid) {
        return { ok: false, reason: chk.reason };
      }
      targetX = pt.x;
      targetZ = pt.z;
      surfY = pt.y;
      surfLabel = pt.surface || (surfObj ? surfObj.name_vi : 'Bề mặt');
    } else {
      const forward = new THREE.Vector3(0, 0, -1).applyQuaternion(this.camera.quaternion);
      const dropX = THREE.MathUtils.clamp(this.camera.position.x + forward.x * 0.62, this.catalog.walk_bounds_gl.minX + 0.15, this.catalog.walk_bounds_gl.maxX - 0.15);
      const dropZ = THREE.MathUtils.clamp(this.camera.position.z + forward.z * 0.62, this.catalog.walk_bounds_gl.minZ + 0.15, this.catalog.walk_bounds_gl.maxZ - 0.15);
      surfY = this.findSurfaceBelow(dropX, this.camera.position.y, dropZ);
      targetX = dropX;
      targetZ = dropZ;
    }

    const met = this.propMetrics.get(name) || { bottomOffset: 0, radius: 0.08 };
    const restNodeY = surfY - met.bottomOffset + 0.001;

    if (this.propsRoot) {
      this.propsRoot.attach(node);
    }
    const localTarget = this.propsRoot ? this.propsRoot.worldToLocal(new THREE.Vector3(targetX, restNodeY, targetZ)) : new THREE.Vector3(targetX, restNodeY, targetZ);
    const startDropY = useGravity ? localTarget.y + 0.18 : localTarget.y;
    const orig = this.propOriginalTransforms.get(name);
    node.position.set(localTarget.x, startDropY, localTarget.z);
    if (orig) {
      node.quaternion.copy(orig.quaternion);
    } else {
      node.rotation.set(0, this.controller ? this.controller.yaw : 0, 0);
    }
    node.updateMatrixWorld(true);
    node.traverse((ch) => {
      ch.userData.apqProp = name;
    });

    if (useGravity) {
      this.fallingProps = this.fallingProps.filter((f) => f.name !== name);
      this.fallingProps.push({ name, node, targetY: localTarget.y, vy: 0.0, bounces: 0 });
    } else {
      this.syncPropShadow(name, node);
    }

    this.heldProp = null;
    this.placeMarker.visible = false;
    this.movedPropCount += 1;
    if (this.callbacks.onCarryChange) this.callbacks.onCarryChange(null);
    if (this.callbacks.onPropPlaced) this.callbacks.onPropPlaced(name, { x: targetX, y: surfY, z: targetZ, surface: surfLabel });
    return { ok: true, x: targetX, y: surfY, z: targetZ, surface: surfLabel };
  }

  returnHeldProp() {
    if (!this.heldProp) return false;
    const { name, node } = this.heldProp;
    this.fallingProps = this.fallingProps.filter((f) => f.name !== name);
    const orig = this.propOriginalTransforms.get(name);
    if (orig && orig.parent) {
      orig.parent.add(node);
      node.position.copy(orig.position);
      node.quaternion.copy(orig.quaternion);
      node.scale.copy(orig.scale);
      node.updateMatrixWorld(true);
      this.syncPropShadow(name, node);
    }
    this.heldProp = null;
    this.placeMarker.visible = false;
    if (this.callbacks.onCarryChange) this.callbacks.onCarryChange(null);
    return true;
  }

  resetAllProps() {
    if (this.heldProp) this.returnHeldProp();
    this.fallingProps = [];
    for (const [name, orig] of this.propOriginalTransforms.entries()) {
      const node = this.propNodes.get(name);
      if (node && orig.parent) {
        orig.parent.add(node);
        node.position.copy(orig.position);
        node.quaternion.copy(orig.quaternion);
        node.scale.copy(orig.scale);
        node.updateMatrixWorld(true);
        this.syncPropShadow(name, node);
      }
    }
    this.movedPropCount = 0;
    if (this.callbacks.onResetProps) this.callbacks.onResetProps();
  }

  isTransparentMesh(mesh) {
    const m = Array.isArray(mesh.material) ? mesh.material[0] : mesh.material;
    if (!m) return false;
    if (m.transparent && (m.opacity !== undefined && m.opacity < 0.45)) return true;
    const nm = (mesh.name || '').toUpperCase();
    return nm.includes('GLASS') || nm.includes('CURTAIN_W_SHEER');
  }

  raycastAt(clientX, clientY) {
    this.pointerNdc.x = (clientX / window.innerWidth) * 2 - 1;
    this.pointerNdc.y = -(clientY / window.innerHeight) * 2 + 1;
    this.raycaster.setFromCamera(this.pointerNdc, this.camera);

    const targets = [];
    if (this.shellRoot) targets.push(this.shellRoot);
    if (this.propsRoot) targets.push(this.propsRoot);
    if (this.appliancesRoot) targets.push(this.appliancesRoot);
    if (targets.length === 0) return null;

    const hits = this.raycaster.intersectObjects(targets, true);
    for (const h of hits) {
      if (h.distance > 4.2) break;
      if (this.heldProp && h.object.userData.apqProp === this.heldProp.name) continue;
      if (this.isTransparentMesh(h.object)) continue;

      if (h.object.userData.apqProp) {
        if (h.distance > 3.1) return null;
        return { kind: 'prop', name: h.object.userData.apqProp, meta: this.grabbableMap.get(h.object.userData.apqProp), hit: h };
      }
      if (h.object.userData.apqInst) {
        if (h.distance > 4.0) return null;
        return { kind: 'appliance', name: h.object.userData.apqInst, meta: this.applianceMap.get(h.object.userData.apqInst), hit: h };
      }
      if (h.object.userData.apqOccluder) {
        return { kind: 'occluded', object: h.object.name, distance: h.distance };
      }
    }
    return null;
  }

  handleTap(clientX, clientY) {
    if (this.heldProp) {
      const pt = this.findPlacementPoint(clientX, clientY);
      if (pt && pt.valid) {
        const res = this.placeHeldProp(pt, true);
        return { action: res.ok ? 'placed' : 'blocked', pt, reason: res.reason };
      }
      return { action: 'carry_blocked', reason: pt ? pt.reason : 'no_surface' };
    }

    const res = this.raycastAt(clientX, clientY);
    if (!res || res.kind === 'occluded') {
      if (this.callbacks.onSelectAppliance) this.callbacks.onSelectAppliance(null, false);
      return { action: res && res.kind === 'occluded' ? 'occluded' : 'empty' };
    }
    if (res.kind === 'prop') {
      this.grabProp(res.name);
      return { action: 'grabbed', prop: res.name };
    }
    if (res.kind === 'appliance') {
      const r = this.toggleAppliance(res.name);
      this.selectedAppliance = res.meta;
      if (this.callbacks.onSelectAppliance) {
        this.callbacks.onSelectAppliance(res.meta, !!this.applianceStates.get(res.name));
      }
      return { action: 'appliance', inst: res.name, opened: r.opened };
    }
    return { action: 'none' };
  }

  getScreenPointForObject(objName) {
    let target = this.propNodes.get(objName) || null;
    if (!target && this.appliancesRoot) {
      this.appliancesRoot.traverse((o) => {
        if (!target && o.name === objName) target = o;
      });
    }
    if (!target) return null;
    const box = new THREE.Box3().setFromObject(target);
    const c = new THREE.Vector3();
    box.getCenter(c);
    c.project(this.camera);
    if (c.z > 1) return null;
    return {
      x: (c.x * 0.5 + 0.5) * window.innerWidth,
      y: (-c.y * 0.5 + 0.5) * window.innerHeight,
    };
  }

  update(dt, timeSec) {
    if (this.mixer) {
      this.mixer.update(dt);
      for (const [instName, acts] of this.clipsByInst.entries()) {
        let maxRatio = 0;
        for (const act of acts) {
          const openDur = act.userDataOpenDur || (act.getClip().duration * 0.50) || 1.0;
          if (act.userDataTargetTime !== undefined && !act.paused) {
            if (act.timeScale > 0 && act.time >= act.userDataTargetTime) {
              act.time = act.userDataTargetTime;
              act.paused = true;
            } else if (act.timeScale < 0 && act.time <= 0.0) {
              act.time = 0.0;
              act.paused = true;
            }
          }
          maxRatio = Math.max(maxRatio, THREE.MathUtils.clamp(act.time / openDur, 0, 1));
        }
        const prev = this.applianceProgress.get(instName) || 0;
        if (Math.abs(maxRatio - prev) > 0.02) {
          this.applianceProgress.set(instName, maxRatio);
          this.updateDynamicColliderFor(instName, maxRatio);
        }
      }
    }

    if (this.fallbackAnims.length > 0) {
      const k = Math.min(1, dt * 6.5);
      for (let i = this.fallbackAnims.length - 1; i >= 0; i--) {
        const fa = this.fallbackAnims[i];
        fa.node.position.lerp(fa.targetPos, k);
        fa.node.quaternion.slerp(fa.targetQuat, k);
        if (fa.node.position.distanceTo(fa.targetPos) < 0.002 && fa.node.quaternion.angleTo(fa.targetQuat) < 0.004) {
          fa.node.position.copy(fa.targetPos);
          fa.node.quaternion.copy(fa.targetQuat);
          this.fallbackAnims.splice(i, 1);
        }
      }
    }

    for (let i = this.fallingProps.length - 1; i >= 0; i--) {
      const fp = this.fallingProps[i];
      fp.vy -= 9.81 * dt;
      fp.node.position.y += fp.vy * dt;
      if (fp.node.position.y <= fp.targetY) {
        fp.node.position.y = fp.targetY;
        if (Math.abs(fp.vy) > 0.35 && fp.bounces < 1) {
          fp.vy = -fp.vy * 0.16;
          fp.bounces += 1;
        } else {
          fp.vy = 0;
          this.fallingProps.splice(i, 1);
        }
      }
      this.syncPropShadow(fp.name, fp.node);
    }

    if (this.heldProp) {
      const forward = new THREE.Vector3(0, 0, -1).applyQuaternion(this.camera.quaternion);
      const right = new THREE.Vector3(1, 0, 0).applyQuaternion(this.camera.quaternion);
      const up = new THREE.Vector3(0, 1, 0).applyQuaternion(this.camera.quaternion);
      const bob = Math.sin(timeSec * 2.6) * 0.006;
      const carryPos = this.camera.position.clone()
        .addScaledVector(forward, 0.52)
        .addScaledVector(right, 0.18)
        .addScaledVector(up, -0.16 + bob);
      this.heldProp.node.position.lerp(carryPos, Math.min(1, dt * 14));
      this.heldProp.node.rotation.y = THREE.MathUtils.lerp(this.heldProp.node.rotation.y, Math.atan2(forward.x, forward.z), Math.min(1, dt * 10));
      this.syncPropShadow(this.heldProp.name, this.heldProp.node);

      const pt = this.findPlacementPoint();
      this.curPlacePoint = pt;
      if (pt) {
        this.placeMarker.visible = true;
        this.placeMarker.position.set(pt.x, pt.y + 0.004, pt.z);
        this.placeMarker.userData.ringMat.color.setHex(pt.valid ? 0xc5a162 : 0xc95a4b);
        this.placeMarker.userData.dotMat.color.setHex(pt.valid ? 0x0f3b31 : 0x8f2e22);
      } else {
        this.placeMarker.visible = false;
      }
    }
  }
}
