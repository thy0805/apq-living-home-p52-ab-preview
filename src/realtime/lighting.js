import * as THREE from 'three';
import { RGBELoader } from 'three/addons/loaders/RGBELoader.js';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';

function createSoftShadowTexture() {
  const c = document.createElement('canvas');
  c.width = 128;
  c.height = 128;
  const ctx = c.getContext('2d');
  const g = ctx.createRadialGradient(64, 64, 8, 64, 64, 62);
  g.addColorStop(0.0, 'rgba(18, 14, 10, 0.56)');
  g.addColorStop(0.45, 'rgba(18, 14, 10, 0.28)');
  g.addColorStop(0.82, 'rgba(18, 14, 10, 0.06)');
  g.addColorStop(1.0, 'rgba(18, 14, 10, 0.0)');
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, 128, 128);
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

function createWarmGlowTexture() {
  const c = document.createElement('canvas');
  c.width = 128;
  c.height = 128;
  const ctx = c.getContext('2d');
  const g = ctx.createRadialGradient(64, 64, 2, 64, 64, 62);
  g.addColorStop(0.0, 'rgba(255, 228, 178, 0.82)');
  g.addColorStop(0.32, 'rgba(255, 206, 138, 0.34)');
  g.addColorStop(0.70, 'rgba(255, 185, 104, 0.08)');
  g.addColorStop(1.0, 'rgba(255, 185, 104, 0.0)');
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, 128, 128);
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

export class LightingManager {
  constructor(scene, renderer, lmRange = 4.5) {
    this.scene = scene;
    this.renderer = renderer;
    this.lmRange = lmRange;
    this.mode = 'DAYLIGHT';
    this.groups = { all: true, kitchen: true, pendants: true, living: true };
    this.lightMaps = {};
    this.envMaps = { DAYLIGHT: null, EVENING: null, KITCHEN_DAY: null, KITCHEN_NIGHT: null, LIVING_DAY: null, LIVING_NIGHT: null };
    this.shProbesData = null;
    this.lightProbe = new THREE.LightProbe();
    this.lightProbe.intensity = 0.72;
    this.scene.add(this.lightProbe);
    this.skyPanos = {};
    this.atlasMeshes = { shell: [], kitchen: [], living: [] };
    this.kitchenEnvMats = [];
    this.livingEnvMats = [];
    this.emissiveMats = { kitchen: [], pendants: [], living: [], general: [] };
    this.dynamicLights = {};
    this.nightGlowSprites = [];
    this.contactShadowDecals = [];
    this.contactShadowTex = createSoftShadowTexture();
    this.contactShadowsEnabled = true;
    this.skyMesh = null;
    this.ovenLight = null;
    this.pmrem = renderer.isWebGPURenderer ? null : new THREE.PMREMGenerator(renderer);
    if (this.pmrem) {
      this.pmrem.compileEquirectangularShader();
    }
    this.setupLightsAndSky();
  }

  setupLightsAndSky() {
    const sun = new THREE.DirectionalLight(0xfff0d8, 1.05);
    sun.position.set(-5.8, 4.6, -2.4);
    sun.target.position.set(3.2, 0.8, -4.8);
    sun.castShadow = true;
    sun.shadow.camera.near = 0.5;
    sun.shadow.camera.far = 22.0;
    sun.shadow.camera.left = -6.0;
    sun.shadow.camera.right = 6.0;
    sun.shadow.camera.top = 5.0;
    sun.shadow.camera.bottom = -5.0;
    sun.shadow.bias = -0.0004;
    sun.shadow.normalBias = 0.022;
    sun.shadow.radius = 2.4;
    this.scene.add(sun);
    this.scene.add(sun.target);
    this.dynamicLights.sun = sun;

    const hemi = new THREE.HemisphereLight(0xeef4ff, 0x6f5a46, 0.22);
    this.scene.add(hemi);
    this.dynamicLights.hemi = hemi;

    const kLight = new THREE.PointLight(0xffddb0, 0.65, 5.8, 1.85);
    kLight.position.set(2.3, 2.15, -6.5);
    this.scene.add(kLight);
    this.dynamicLights.kitchen = kLight;

    const pLight = new THREE.PointLight(0xffd79e, 0.72, 6.8, 1.75);
    pLight.position.set(3.02, 1.98, -5.35);
    this.scene.add(pLight);
    this.dynamicLights.pendantIsland = pLight;

    const dLight = new THREE.PointLight(0xffd292, 0.65, 6.8, 1.75);
    dLight.position.set(6.5, 1.92, -5.53);
    this.scene.add(dLight);
    this.dynamicLights.pendantDining = dLight;

    const lLight = new THREE.PointLight(0xffd298, 0.48, 7.2, 1.75);
    lLight.position.set(2.75, 2.18, -2.35);
    this.scene.add(lLight);
    this.dynamicLights.living = lLight;

    const tLamp = new THREE.PointLight(0xffbd70, 0.38, 4.2, 1.8);
    tLamp.position.set(3.57, 0.88, -2.15);
    this.scene.add(tLamp);
    this.dynamicLights.tableLamp = tLamp;

    const ovenL = new THREE.PointLight(0xffb454, 0.0, 2.4, 2.0);
    ovenL.position.set(0.46, 1.18, -5.4);
    this.scene.add(ovenL);
    this.ovenLight = ovenL;

    const glowTex = createWarmGlowTexture();
    const glowSpecs = [
      { pos: [2.85, 2.12, -5.35], scale: [1.85, 0.55, 1], grp: 'pendants' },
      { pos: [3.57, 0.86, -2.15], scale: [0.82, 0.82, 1], grp: 'living' },
      { pos: [2.10, 1.38, -7.48], scale: [1.45, 0.32, 1], grp: 'kitchen' },
      { pos: [6.50, 2.00, -5.53], scale: [1.25, 0.55, 1], grp: 'pendants' },
    ];
    for (const gs of glowSpecs) {
      const sm = new THREE.SpriteMaterial({
        map: glowTex,
        color: 0xffd08c,
        transparent: true,
        opacity: 0.0,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
      });
      const sp = new THREE.Sprite(sm);
      sp.position.set(gs.pos[0], gs.pos[1], gs.pos[2]);
      sp.scale.set(gs.scale[0], gs.scale[1], 1);
      sp.userData.glowGroup = gs.grp;
      this.scene.add(sp);
      this.nightGlowSprites.push(sp);
    }

    const skyGeo = new THREE.SphereGeometry(165, 48, 28);
    skyGeo.scale(-1, 1, 1);
    const skyMat = new THREE.MeshBasicMaterial({ color: 0xffffff, side: THREE.FrontSide, depthWrite: false, fog: false });
    this.skyMesh = new THREE.Mesh(skyGeo, skyMat);
    this.skyMesh.position.set(2.5, 1.5, -3.5);
    this.skyMesh.rotation.y = Math.PI;
    this.scene.add(this.skyMesh);
  }

  addGroundedContactShadow(x, y, z, rx, rz, opacity = 0.62) {
    const geo = new THREE.PlaneGeometry(rx * 2, rz * 2);
    geo.rotateX(-Math.PI * 0.5);
    const mat = new THREE.MeshBasicMaterial({
      map: this.contactShadowTex,
      transparent: true,
      opacity,
      depthWrite: false,
      polygonOffset: true,
      polygonOffsetFactor: -1,
    });
    const m = new THREE.Mesh(geo, mat);
    m.position.set(x, y + 0.0025, z);
    m.renderOrder = 1;
    m.visible = this.contactShadowsEnabled;
    this.scene.add(m);
    this.contactShadowDecals.push({ mesh: m, baseOpacity: opacity });
    return m;
  }

  setContactShadowsVisible(v) {
    this.contactShadowsEnabled = !!v;
    for (const d of this.contactShadowDecals) {
      d.mesh.visible = this.contactShadowsEnabled;
    }
  }

  async loadBakedAssets(baseUrl = './assets') {
    const texLoader = new THREE.TextureLoader();
    const rgbeLoader = new RGBELoader();

    const loadTex = (url, isSrgb = true, uvChannel = 1) => new Promise((resolve) => {
      texLoader.load(url, (t) => {
        t.flipY = false;
        t.channel = uvChannel;
        t.colorSpace = isSrgb ? THREE.SRGBColorSpace : THREE.NoColorSpace;
        t.generateMipmaps = true;
        t.minFilter = THREE.LinearMipmapLinearFilter;
        resolve(t);
      }, undefined, () => resolve(null));
    });

    const loadSkyTex = (url) => new Promise((resolve) => {
      texLoader.load(url, (t) => {
        t.colorSpace = THREE.SRGBColorSpace;
        resolve(t);
      }, undefined, () => resolve(null));
    });

    const loadHdr = (url) => new Promise((resolve) => {
      rgbeLoader.load(url, (hdr) => {
        if (this.pmrem) {
          const rt = this.pmrem.fromEquirectangular(hdr);
          hdr.dispose();
          resolve(rt.texture);
        } else {
          hdr.mapping = THREE.EquirectangularReflectionMapping;
          resolve(hdr);
        }
      }, undefined, () => resolve(null));
    });

    const jobs = [];
    for (const grp of ['shell', 'kitchen', 'living']) {
      this.lightMaps[grp] = {};
      for (const pass of ['day', 'day_nolight', 'night', 'ao']) {
        jobs.push(loadTex(`${baseUrl}/lightmaps/lm_${grp}_${pass}.webp`, pass !== 'ao').then((t) => {
          if (t) this.lightMaps[grp][pass] = t;
        }));
      }
    }

    jobs.push(loadHdr(`${baseUrl}/env/env_kitchen_day.hdr`).then((t) => { this.envMaps.KITCHEN_DAY = t; }));
    jobs.push(loadHdr(`${baseUrl}/env/env_kitchen_night.hdr`).then((t) => { this.envMaps.KITCHEN_NIGHT = t; }));
    jobs.push(loadHdr(`${baseUrl}/env/env_living_day.hdr`).then((t) => { this.envMaps.LIVING_DAY = t; }));
    jobs.push(loadHdr(`${baseUrl}/env/env_living_night.hdr`).then((t) => { this.envMaps.LIVING_NIGHT = t; }));
    jobs.push(loadHdr(`${baseUrl}/env/env_interior_day.hdr`).then((t) => { this.envMaps.DAYLIGHT = t; }));
    jobs.push(loadHdr(`${baseUrl}/env/env_interior_night.hdr`).then((t) => { this.envMaps.EVENING = t; }));
    jobs.push(loadSkyTex(`${baseUrl}/env/ext_pano_day.webp`).then((t) => { this.skyPanos.DAYLIGHT = t; }));
    jobs.push(loadSkyTex(`${baseUrl}/env/ext_pano_night.webp`).then((t) => { this.skyPanos.EVENING = t; }));
    jobs.push(fetch(`${baseUrl}/../data/apq-light-probes.json`).then((r) => r.ok ? r.json() : null).then((d) => {
      if (d && d.probes) this.shProbesData = d.probes;
    }).catch(() => {}));

    await Promise.all(jobs);

    if (!this.envMaps.DAYLIGHT) {
      this.envMaps.DAYLIGHT = this.envMaps.KITCHEN_DAY || this.envMaps.LIVING_DAY;
    }
    if (!this.envMaps.DAYLIGHT && this.pmrem) {
      const roomEnv = new RoomEnvironment();
      this.envMaps.DAYLIGHT = this.pmrem.fromScene(roomEnv, 0.04).texture;
      roomEnv.dispose();
    }
    if (!this.envMaps.EVENING) {
      this.envMaps.EVENING = this.envMaps.LIVING_NIGHT || this.envMaps.KITCHEN_NIGHT || this.envMaps.DAYLIGHT;
    }
    if (!this.envMaps.KITCHEN_DAY) this.envMaps.KITCHEN_DAY = this.envMaps.DAYLIGHT;
    if (!this.envMaps.KITCHEN_NIGHT) this.envMaps.KITCHEN_NIGHT = this.envMaps.EVENING;
    if (!this.envMaps.LIVING_DAY) this.envMaps.LIVING_DAY = this.envMaps.DAYLIGHT;
    if (!this.envMaps.LIVING_NIGHT) this.envMaps.LIVING_NIGHT = this.envMaps.EVENING;
  }

  registerStaticShell(root) {
    const patchStaticMat = (mat) => {
      if (mat.userData.__p52LmPatched) return;
      mat.userData.__p52LmPatched = true;
      if (!this.renderer.isWebGPURenderer) {
        mat.onBeforeCompile = (shader) => {
          shader.fragmentShader = shader.fragmentShader.replace(
            '#include <lights_fragment_maps>',
            'irradiance *= 0.05;\nreflectedLight.directDiffuse *= 0.14;\n#include <lights_fragment_maps>\niblIrradiance *= 0.06;'
          );
        };
        mat.customProgramCacheKey = () => 'p52_static_lm_v4';
      }
      mat.needsUpdate = true;
    };

    root.traverse((obj) => {
      if (!obj.isMesh) return;
      const nm = obj.name || '';
      const pnm = (obj.parent && obj.parent.name) || '';
      const full = `${nm} ${pnm}`;

      let atlasKey = null;
      if (full.includes('BAKE_ATLAS_SHELL')) atlasKey = 'shell';
      else if (full.includes('BAKE_ATLAS_KITCHEN_CAB')) atlasKey = 'kitchen';
      else if (full.includes('BAKE_ATLAS_LIVING_FURN')) atlasKey = 'living';

      if (atlasKey && obj.geometry && obj.geometry.attributes.uv1) {
        obj.castShadow = false;
        obj.receiveShadow = true;
        const mats = Array.isArray(obj.material) ? obj.material : [obj.material];
        const cloned = mats.map((m) => {
          const cm = m.clone();
          const mname = (cm.name || '').toUpperCase();
          if (mname.includes('LED') || mname.includes('OPAL') || mname.includes('EMIT')) {
            this.trackEmissive(cm, atlasKey, mname);
          } else if (mname.includes('GLASS_SMOKED')) {
            cm.color.setHex(0x181b1e);
            cm.transparent = true;
            cm.opacity = 0.54;
            cm.roughness = 0.05;
            cm.metalness = 0.14;
            cm.envMapIntensity = 1.35;
            cm.depthWrite = false;
            this.kitchenEnvMats.push(cm);
          } else {
            if (mname.includes('WALNUT')) {
              cm.color.multiplyScalar(0.95);
              if (cm.normalScale) cm.normalScale.set(0.45, 0.45);
              cm.roughness = Math.min(0.56, Math.max(0.32, cm.roughness || 0.40));
              cm.envMapIntensity = 0.62;
            } else if (mname.includes('OAK_FLOOR')) {
              cm.color.multiplyScalar(0.93);
              if (cm.normalScale) cm.normalScale.set(0.40, 0.40);
              cm.roughness = Math.min(0.52, Math.max(0.34, cm.roughness || 0.42));
              cm.envMapIntensity = 0.58;
            } else if (mname.includes('QUARTZ') || mname.includes('COUNTER') || mname.includes('BACKSPLASH')) {
              cm.roughness = Math.min(0.24, cm.roughness || 0.22);
              cm.envMapIntensity = 1.22;
            } else if (mname.includes('COCOA')) {
              cm.color.multiplyScalar(0.68);
              cm.roughness = 0.34;
              cm.envMapIntensity = 0.48;
            } else if (mname.includes('CABINET')) {
              cm.color.multiplyScalar(0.84);
              cm.roughness = 0.34;
              cm.envMapIntensity = 0.58;
            } else if (mname.includes('METAL') || mname.includes('INOX') || mname.includes('BRASS') || mname.includes('MIRROR')) {
              cm.envMapIntensity = 1.42;
            } else {
              cm.envMapIntensity = 0.32;
            }
            if (atlasKey === 'kitchen' || mname.includes('QUARTZ') || mname.includes('BACKSPLASH')) {
              this.kitchenEnvMats.push(cm);
            } else if (atlasKey === 'living') {
              this.livingEnvMats.push(cm);
            }
            cm.aoMapIntensity = 0.86;
            patchStaticMat(cm);
          }
          return cm;
        });
        obj.material = Array.isArray(obj.material) ? cloned : cloned[0];
        this.atlasMeshes[atlasKey].push(obj);
      } else if (full.includes('ARCH_CURTAIN_W_SHEER')) {
        obj.position.x -= 0.042;
        obj.castShadow = false;
        obj.receiveShadow = false;
        const m = obj.material;
        if (m) {
          m.transparent = true;
          m.opacity = 0.18;
          m.side = THREE.DoubleSide;
          m.depthWrite = false;
          m.roughness = 0.88;
        }
      } else if (full.includes('GLASS')) {
        obj.castShadow = false;
        obj.receiveShadow = false;
        const m = obj.material;
        if (m) {
          m.transparent = true;
          m.opacity = 0.12;
          m.roughness = 0.02;
          m.metalness = 0.08;
          m.envMapIntensity = 1.50;
          m.depthWrite = false;
          this.livingEnvMats.push(m);
        }
      }
    });

    this.addGroundedContactShadow(2.38, 0.002, -2.82, 1.38, 0.64, 0.56);
    this.addGroundedContactShadow(2.38, 0.002, -1.42, 0.86, 0.48, 0.52);
    this.addGroundedContactShadow(3.65, 0.002, -2.18, 0.34, 0.34, 0.44);
    this.addGroundedContactShadow(2.85, 0.002, -5.38, 1.06, 0.64, 0.48);
    this.addGroundedContactShadow(6.50, 0.002, -5.55, 0.96, 0.92, 0.44);
    this.applyState();
  }

  registerDynamicRoot(root) {
    const noShadowTokens = ['BOTTLE', 'LEAF', 'LEAVES', 'CHOPSTICK', 'SPOON', 'FORK', 'KNIFE', 'NAPKIN', 'SALT', 'PEPPER', 'COASTER', 'GLASS', 'CUP', 'MUG', 'BOWL', 'PLATE', 'CAP', 'SCREW', 'LABEL'];
    const tmpBox = new THREE.Box3();
    const tmpCenter = new THREE.Vector3();

    root.traverse((obj) => {
      if (!obj.isMesh || !obj.material) return;
      const upName = (obj.name || '').toUpperCase();
      const skipShadow = noShadowTokens.some((tok) => upName.includes(tok));
      obj.castShadow = !skipShadow;
      obj.receiveShadow = true;

      tmpBox.setFromObject(obj);
      tmpBox.getCenter(tmpCenter);
      const isKitchenZone = tmpCenter.z < -3.8 && tmpCenter.x < 5.9;

      const mats = Array.isArray(obj.material) ? obj.material : [obj.material];
      for (const m of mats) {
        const mn = (m.name || '').toUpperCase();
        if (mn.includes('SMOKED') || mn.includes('OVEN_GLASS') || mn.includes('DARK_GLASS')) {
          m.color.setHex(0x14171c);
          m.transparent = true;
          m.opacity = 0.72;
          m.roughness = 0.05;
          m.metalness = 0.16;
          m.envMapIntensity = 1.38;
          m.depthWrite = false;
          obj.castShadow = false;
        } else if (mn.includes('BLACK_GLASS') || mn.includes('EUROKERA') || mn.includes('HOB') || mn.includes('CERAN')) {
          m.color.setHex(0x0a0c0f);
          m.roughness = 0.05;
          m.metalness = 0.14;
          m.envMapIntensity = 1.48;
        } else if (mn.includes('CRYSTAL') || mn.includes('CLEAR_GLASS') || mn.includes('GLASS')) {
          m.transparent = true;
          m.opacity = Math.min(m.opacity || 0.24, 0.24);
          m.roughness = 0.025;
          m.metalness = 0.08;
          m.envMapIntensity = 1.72;
          m.depthWrite = false;
          obj.castShadow = false;
        } else if (mn.includes('CHROME') || mn.includes('INOX') || mn.includes('STEEL') || mn.includes('BRASS') || mn.includes('ALUMIN') || mn.includes('METAL') || mn.includes('NICKEL') || mn.includes('COPPER') || mn.includes('SILVER')) {
          m.metalness = Math.max(m.metalness || 0.85, 0.88);
          m.roughness = Math.min(0.28, Math.max(0.12, m.roughness || 0.20));
          m.envMapIntensity = 1.62;
        } else if (mn.includes('WALNUT') || mn.includes('CABINET_OAK') || mn.includes('BEECH') || mn.includes('WOOD')) {
          m.color.multiplyScalar(0.95);
          if (m.normalScale) m.normalScale.set(0.45, 0.45);
          m.roughness = Math.min(0.62, Math.max(0.42, m.roughness || 0.46));
          m.envMapIntensity = 0.48;
        } else {
          m.envMapIntensity = 0.78;
        }
        if (isKitchenZone) {
          this.kitchenEnvMats.push(m);
        } else {
          this.livingEnvMats.push(m);
        }
        if (mn.includes('LED') || mn.includes('DISPLAY') || mn.includes('EMIT')) {
          this.trackEmissive(m, 'kitchen', mn);
        }
      }
    });
    this.applyState();
  }

  trackEmissive(mat, zone, mname) {
    mat.userData.baseEmissiveIntensity = mat.emissiveIntensity || 1.25;
    if (mname.includes('OPAL') || zone === 'living') {
      this.emissiveMats.living.push(mat);
    } else if (mname.includes('LED_COVE')) {
      this.emissiveMats.kitchen.push(mat);
      this.emissiveMats.living.push(mat);
    } else {
      this.emissiveMats.general.push(mat);
    }
  }

  setMode(mode) {
    this.mode = mode === 'EVENING' || mode === 'NIGHT' ? 'EVENING' : 'DAYLIGHT';
    this.applyState();
  }

  setLightGroup(key, enabled) {
    if (key === 'all') {
      this.groups.all = enabled;
      this.groups.kitchen = enabled;
      this.groups.pendants = enabled;
      this.groups.living = enabled;
    } else if (key in this.groups) {
      this.groups[key] = enabled;
      this.groups.all = this.groups.kitchen || this.groups.pendants || this.groups.living;
    }
    this.applyState();
  }

  setOvenLamp(on) {
    if (this.ovenLight) {
      this.ovenLight.intensity = on ? 2.6 : 0.0;
    }
  }

  updateLightProbeSH(isEve, anyOn) {
    const sh = this.lightProbe.sh;
    if (!this.shProbesData) {
      this.lightProbe.intensity = 0.0;
      return;
    }
    const kKey = isEve ? 'kitchen_night' : 'kitchen_day';
    const lKey = isEve ? 'living_night' : 'living_day';
    const kp = this.shProbesData[kKey];
    const lp = this.shProbesData[lKey];
    if (!kp || !lp) return;
    for (let i = 0; i < 9; i++) {
      const a = kp.sh9[i];
      const b = lp.sh9[i];
      sh.coefficients[i].set((a[0] + b[0]) * 0.5, (a[1] + b[1]) * 0.5, (a[2] + b[2]) * 0.5);
    }
    this.lightProbe.intensity = isEve ? (anyOn ? 0.50 : 0.18) : (anyOn ? 0.84 : 0.56);
  }

  applyState() {
    const isEve = this.mode === 'EVENING';
    const anyOn = this.groups.all && (this.groups.kitchen || this.groups.pendants || this.groups.living);

    const kEnv = isEve ? this.envMaps.KITCHEN_NIGHT : this.envMaps.KITCHEN_DAY;
    const lEnv = isEve ? this.envMaps.LIVING_NIGHT : this.envMaps.LIVING_DAY;
    this.scene.environment = isEve ? this.envMaps.EVENING : this.envMaps.DAYLIGHT;
    for (const m of this.kitchenEnvMats) {
      if (kEnv) m.envMap = kEnv;
    }
    for (const m of this.livingEnvMats) {
      if (lEnv) m.envMap = lEnv;
    }

    this.updateLightProbeSH(isEve, anyOn);

    if (this.skyMesh && this.skyPanos[this.mode]) {
      this.skyMesh.material.map = this.skyPanos[this.mode];
      this.skyMesh.material.color.setHex(isEve ? 0x98add4 : 0xffffff);
      this.skyMesh.material.needsUpdate = true;
    }

    this.renderer.toneMappingExposure = isEve ? (anyOn ? 0.84 : 0.46) : 0.90;

    const sun = this.dynamicLights.sun;
    if (sun) {
      sun.intensity = isEve ? 0.05 : 1.00;
      sun.color.setHex(isEve ? 0x5c82cc : 0xfff0d8);
    }
    if (this.dynamicLights.hemi) {
      this.dynamicLights.hemi.intensity = isEve ? (anyOn ? 0.19 : 0.07) : 0.35;
      this.dynamicLights.hemi.color.setHex(isEve ? 0x6f8cc8 : 0xf4f6fc);
    }

    const kOn = this.groups.kitchen && this.groups.all;
    const pOn = this.groups.pendants && this.groups.all;
    const lOn = this.groups.living && this.groups.all;

    this.dynamicLights.kitchen.intensity = kOn ? (isEve ? 2.05 : 0.58) : 0.0;
    this.dynamicLights.pendantIsland.intensity = pOn ? (isEve ? 2.15 : 0.62) : 0.0;
    this.dynamicLights.pendantDining.intensity = pOn ? (isEve ? 1.85 : 0.52) : 0.0;
    this.dynamicLights.living.intensity = lOn ? (isEve ? 1.70 : 0.42) : 0.0;
    this.dynamicLights.tableLamp.intensity = lOn ? (isEve ? 2.10 : 0.32) : 0.0;

    for (const sp of this.nightGlowSprites) {
      const grp = sp.userData.glowGroup;
      const on = (grp === 'kitchen' && kOn) || (grp === 'pendants' && pOn) || (grp === 'living' && lOn);
      sp.material.opacity = on ? (isEve ? 0.56 : 0.12) : 0.0;
    }

    const lmPass = isEve ? 'night' : (anyOn ? 'day' : 'day_nolight');
    const lmBaseDay = this.lmRange * Math.PI * 0.58;
    const lmBaseNight = this.lmRange * Math.PI * 0.40;

    for (const grp of ['shell', 'kitchen', 'living']) {
      const lmTex = (this.lightMaps[grp] && (this.lightMaps[grp][lmPass] || this.lightMaps[grp].day)) || null;
      const aoTex = (this.lightMaps[grp] && this.lightMaps[grp].ao) || null;
      const grpMult = isEve
        ? (grp === 'kitchen' ? (kOn || pOn ? 1.0 : 0.24) : grp === 'living' ? (lOn || pOn ? 1.0 : 0.26) : (anyOn ? 1.0 : 0.20))
        : 1.0;
      const targetIntensity = (isEve ? lmBaseNight : lmBaseDay) * grpMult;
      for (const mesh of this.atlasMeshes[grp]) {
        const mats = Array.isArray(mesh.material) ? mesh.material : [mesh.material];
        for (const m of mats) {
          if (!m.userData.__p52LmPatched) continue;
          if (lmTex) {
            m.lightMap = lmTex;
            m.lightMapIntensity = targetIntensity;
          }
          if (aoTex) {
            m.aoMap = aoTex;
            m.aoMapIntensity = isEve ? 0.92 : 0.86;
          }
          m.needsUpdate = true;
        }
      }
    }

    const setEm = (arr, on, mult) => {
      for (const m of arr) {
        m.emissiveIntensity = on ? (m.userData.baseEmissiveIntensity || 1.25) * mult : 0.0;
      }
    };
    setEm(this.emissiveMats.kitchen, kOn, isEve ? 2.5 : 1.05);
    setEm(this.emissiveMats.living, lOn, isEve ? 2.8 : 1.05);
    setEm(this.emissiveMats.general, anyOn, isEve ? 2.0 : 1.0);
  }
}
