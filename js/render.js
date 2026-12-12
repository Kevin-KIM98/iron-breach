// 화면 그리기 (Three.js) — 시뮬레이션 상태를 읽어서 그리기만 한다
import * as THREE from '../vendor/three/three.module.js';
import { CONFIG } from './config.js';
import { turretPivot, muzzlePos } from './sim/world.js';
import { DEG, dirFromYawPitch, clamp } from './sim/math.js';

const SKY = 0xe6c8a2;      // 컨셉 그림의 따뜻한 오후 하늘
const SKY_COLOR = new THREE.Color(SKY);
const IS_TOUCH = typeof matchMedia !== 'undefined' && matchMedia('(pointer: coarse)').matches;

const PALETTE = {
  player: [0x5d6b3a, 0x46512b],
  target: [0xa08a60, 0x7d6a46],
  scout: [0x9aa7ae, 0x6e7a80],
  main: [0x838f98, 0x5d6870],
  heavy: [0x6a747c, 0x4a5258],
  atgun: [0x6f6c58, 0x4d4b3c],
  boss: [0x5a3f3a, 0x3a2a28],
};

export function createRenderer(canvas, world) {
  const renderer = new THREE.WebGLRenderer({ canvas, antialias: !IS_TOUCH, powerPreference: 'high-performance' });
  renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, IS_TOUCH ? 1.5 : 2));
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.PCFShadowMap;
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 1.05;

  const scene = new THREE.Scene();
  scene.background = new THREE.Color(SKY);
  scene.fog = new THREE.Fog(SKY, world.mode === 'waves' ? 90 : 110, world.mode === 'waves' ? 300 : 360);

  const camera = new THREE.PerspectiveCamera(CONFIG.camera.fov, 1, 0.1, 900);

  scene.add(new THREE.HemisphereLight(0xffeccf, 0x8a6840, 1.1));
  const sun = new THREE.DirectionalLight(0xffe8c4, 2.4);
  sun.castShadow = true;
  const sm = IS_TOUCH ? 1024 : 2048;
  sun.shadow.mapSize.set(sm, sm);
  const sc = sun.shadow.camera;
  sc.left = -55; sc.right = 55; sc.top = 55; sc.bottom = -55; sc.near = 1; sc.far = 260;
  sun.shadow.bias = -0.0006;
  sun.shadow.normalBias = 0.04;
  scene.add(sun, sun.target);
  const SUN_OFF = new THREE.Vector3(55, 95, -35);

  const aniso = Math.min(IS_TOUCH ? 4 : 8, renderer.capabilities.getMaxAnisotropy());
  buildGround(scene, aniso);
  if (world.mode === 'range') buildRangeMarks(scene);
  else { buildRoads(scene, world.roads, aniso); buildSkyline(scene); }
  buildBorder(scene, world.half);

  const tmpO = new THREE.Object3D();
  const hideM = new THREE.Matrix4().makeScale(0, 0, 0);

  // ── 벽 · 상자 · 바위 (인스턴스로 한 번에) ──
  const unitBox = new THREE.BoxGeometry(1, 1, 1);
  // 벽: 전부 한 덩어리 도형 (벽돌 무늬가 벽 크기에 맞게 반복되도록 벽마다 UV 를 실제 길이로 잡는다)
  const walls = buildWalls(scene, world.walls, aniso);
  const crateInst = new THREE.InstancedMesh(unitBox, new THREE.MeshStandardMaterial({ map: crateTexture(), roughness: 0.9 }), Math.max(1, world.crates.length));
  const crateIdx = new Map();
  world.crates.forEach((c, i) => {
    tmpO.position.set(c.x, c.y, c.z); tmpO.rotation.set(0, c.yaw, 0); tmpO.scale.set(1.4, 1.4, 1.4);
    tmpO.updateMatrix(); crateInst.setMatrixAt(i, tmpO.matrix); crateIdx.set(c.id, i);
  });
  crateInst.castShadow = crateInst.receiveShadow = true;
  scene.add(crateInst);

  {
    const geo = new THREE.IcosahedronGeometry(1, 1);
    const mat = new THREE.MeshStandardMaterial({ color: 0x8c7b66, roughness: 1, flatShading: true });
    const inst = new THREE.InstancedMesh(geo, mat, Math.max(1, world.rocks.length));
    world.rocks.forEach((r, i) => {
      tmpO.position.set(r.x, r.y, r.z); tmpO.scale.set(r.r, r.r * 0.85, r.r * 1.05);
      tmpO.rotation.set(i * 0.7, i * 1.3, i * 0.4); tmpO.updateMatrix(); inst.setMatrixAt(i, tmpO.matrix);
    });
    inst.castShadow = inst.receiveShadow = true;
    scene.add(inst);
  }

  // ── 탱크 · 대전차포 · 드론 · 보급 상자 (생기고 사라짐) ──
  const views = new Map();       // 탱크 id → view
  const droneViews = new Map();
  const pickupViews = new Map();

  function viewFor(t) {
    let v = views.get(t.id);
    if (!v) {
      const key = t.kind === 'player' ? 'player' : t.kind === 'target' ? 'target' : t.enemyType;
      v = makeVehicleMesh(t.cfg, PALETTE[key] || PALETTE.main, t.enemyType === 'atgun');
      v.group.rotation.order = 'YXZ';          // 방향(Y)을 먼저 돌리고 그 위에서 앞뒤·좌우로 기울인다
      v.tilt = { x: 0, z: 0, vx: 0, vz: 0 };
      scene.add(v.group);
      views.set(t.id, v);
      if (t.enemyType === 'atgun') {
        const laser = new THREE.Mesh(new THREE.CylinderGeometry(0.035, 0.035, 1, 5).rotateX(Math.PI / 2).translate(0, 0, 0.5),
          new THREE.MeshBasicMaterial({ color: 0xff2a1a, transparent: true, opacity: 0.8, depthWrite: false }));
        laser.visible = false; scene.add(laser); v.laser = laser;
      }
      if (t.subs) addBossParts(v, t.cfg, PALETTE.boss);
    }
    return v;
  }

  // ── 포탄 · 예광탄 ──
  const shellInst = new THREE.InstancedMesh(new THREE.CylinderGeometry(0.09, 0.09, 1.8, 6).rotateX(Math.PI / 2),
    new THREE.MeshBasicMaterial({ color: 0xffe3a0 }), CONFIG.shell.maxCount);
  shellInst.frustumCulled = false;
  const tracerInst = new THREE.InstancedMesh(new THREE.BoxGeometry(0.05, 0.05, 3.2),
    new THREE.MeshBasicMaterial({ color: 0xffa64d }), CONFIG.perf.maxTracers);
  tracerInst.frustumCulled = false;
  scene.add(shellInst, tracerInst);

  // ── 스크랩 (땅에 떨어진 고철 — 인스턴스 한 번에) ──
  const scrapInst = new THREE.InstancedMesh(new THREE.OctahedronGeometry(0.8, 0),
    new THREE.MeshStandardMaterial({ color: 0xffc24a, emissive: 0x6a4500, roughness: 0.35, metalness: 0.7, flatShading: true }), CONFIG.scrap.maxOnField);
  scrapInst.frustumCulled = false; scrapInst.count = 0; scrapInst.castShadow = true;
  // 멀리서도 보이게 세우는 빛기둥
  const beamInst = new THREE.InstancedMesh(new THREE.CylinderGeometry(0.16, 0.3, 7, 6, 1, true).translate(0, 3.5, 0),
    new THREE.MeshBasicMaterial({ color: 0xffc24a, transparent: true, opacity: 0.3, blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide }), CONFIG.scrap.maxOnField);
  beamInst.frustumCulled = false; beamInst.count = 0;
  scene.add(scrapInst, beamInst);

  const fx = new Particles(scene, CONFIG.perf.maxParticles);

  // ── 무한궤도 자국 ──
  const marks = new THREE.InstancedMesh(new THREE.PlaneGeometry(0.6, 0.55).rotateX(-Math.PI / 2),
    new THREE.MeshBasicMaterial({ color: 0x4a3a26, transparent: true, opacity: 0.32, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -2 }),
    CONFIG.perf.trackMarks);
  marks.frustumCulled = false;
  for (let i = 0; i < CONFIG.perf.trackMarks; i++) marks.setMatrixAt(i, hideM);
  scene.add(marks);
  let markIdx = 0, lastMarkOdo = 0;

  // ── 포구 화염 ──
  const flashLight = new THREE.PointLight(0xffb060, 0, 30, 2);
  const flash = new THREE.Mesh(new THREE.SphereGeometry(0.6, 10, 8),
    new THREE.MeshBasicMaterial({ color: 0xffc070, transparent: true, blending: THREE.AdditiveBlending, depthWrite: false }));
  flash.visible = false;
  scene.add(flashLight, flash);
  let flashT = 0;

  let shake = 0, shakeAmp = 0;
  const shakeOff = new THREE.Vector3();

  function resize() {
    const w = canvas.clientWidth, h = canvas.clientHeight;
    renderer.setSize(w, h, false);
    camera.aspect = w / h; camera.updateProjectionMatrix();
  }
  resize();
  window.addEventListener('resize', resize);

  // ── 카메라: 3인칭 추적 / 조준경(1인칭) ──
  function updateCamera(p, aimYaw, aimPitch, dist, sight, castBack) {
    const dir = dirFromYawPitch(aimYaw, aimPitch);
    let pos;
    if (sight) {
      const piv = turretPivot(p);
      pos = [piv[0] + dir[0] * 0.8, piv[1] + 1.05, piv[2] + dir[2] * 0.8];
    } else {
      const pivot = [p.x, CONFIG.camera.height, p.z];
      pos = [pivot[0] - dir[0] * dist, pivot[1] - dir[1] * dist + 2.4, pivot[2] - dir[2] * dist];
      const back = [pos[0] - pivot[0], pos[1] - pivot[1], pos[2] - pivot[2]];
      const len = Math.hypot(...back);
      const hit = castBack(pivot, [back[0] / len, back[1] / len, back[2] / len], len);
      if (hit && hit.kind !== 'ground') {
        const k = Math.max(0.15, hit.t - 0.08);
        pos = [pivot[0] + back[0] * k, pivot[1] + back[1] * k, pivot[2] + back[2] * k];
      }
      pos[1] = Math.max(pos[1], 0.8);
    }
    const targetFov = sight ? CONFIG.camera.sightFov : CONFIG.camera.fov;
    if (camera.fov !== targetFov) { camera.fov = targetFov; camera.updateProjectionMatrix(); }
    camera.position.set(pos[0], pos[1], pos[2]);
    camera.lookAt(pos[0] + dir[0], pos[1] + dir[1], pos[2] + dir[2]);
    if (shake > 0) {
      shakeOff.set(Math.random() - 0.5, Math.random() - 0.5, Math.random() - 0.5).multiplyScalar(shakeAmp * (shake / CONFIG.feel.shakeDuration));
      camera.position.add(shakeOff);
    }
    return { pos, dir };
  }

  // 차체 흔들림: (ux, uz) = 차체 기준으로 힘이 들어온 쪽 → 그쪽이 들렸다가 돌아온다
  function rock(id, wx, wz, amp) {
    const v = views.get(id);
    if (!v || v.dead) return;
    const yaw = v.group.rotation.y;
    const len = Math.hypot(wx, wz) || 1;
    const ux = (wx * Math.cos(yaw) - wz * Math.sin(yaw)) / len, uz = (wx * Math.sin(yaw) + wz * Math.cos(yaw)) / len;
    v.tilt.vx -= uz * amp;      // 앞에서 밀면 앞이 들린다
    v.tilt.vz += ux * amp;      // 오른쪽에서 밀면 오른쪽이 들린다
  }

  function kick(amp) { shake = CONFIG.feel.shakeDuration; shakeAmp = Math.max(amp, shake > 0 ? shakeAmp : 0); }

  // ── 이벤트 → 연출 ──
  function onEvent(ev) {
    const p = world.player;
    const near = ev.pos ? Math.hypot(ev.pos[0] - p.x, ev.pos[2] - p.z) : 0;
    switch (ev.type) {
      case 'fire': {
        flash.position.set(...ev.pos); flash.visible = true; flashT = 0.08;
        flashLight.position.set(...ev.pos); flashLight.intensity = ev.player ? 60 : 30;
        if (ev.player) kick(CONFIG.feel.shakeFire);
        rock(ev.id, ev.dir[0], ev.dir[2], CONFIG.feel.hullKick * (ev.sub != null ? 0.3 : 1));
        for (let i = 0; i < (ev.player ? 10 : 6); i++) fx.spawnFire(ev.pos, ev.dir, 6 + Math.random() * 10, 0.18, 0.5);
        for (let i = 0; i < (ev.player ? 10 : 5); i++) fx.spawnSmoke(ev.pos, [ev.dir[0] * 4, 1, ev.dir[2] * 4], 0.9, 2.2, 0xb8ad9c);
        if (ev.player) for (let i = 0; i < 5; i++) fx.spawnSmoke([p.x + (Math.random() - 0.5) * 4, 0.3, p.z + (Math.random() - 0.5) * 4], [0, 0.6, 0], 1.0, 1.6, 0xc9b28a);
        break;
      }
      case 'hit': {
        if (ev.byPlayer) kick(ev.engine || ev.crit ? CONFIG.feel.shakeHit * 1.8 : CONFIG.feel.shakeHit);
        const hv = views.get(ev.id);
        if (hv) rock(ev.id, ev.pos[0] - hv.group.position.x, ev.pos[2] - hv.group.position.z, CONFIG.feel.hullHitKick);
        if (ev.engine) for (let i = 0; i < 16; i++) fx.spawnFire(ev.pos, null, 9, 0.5, 1.2);
        for (let i = 0; i < 22; i++) fx.spawnSpark(ev.pos, 14);
        for (let i = 0; i < 7; i++) fx.spawnFire(ev.pos, null, 4, 0.25, 0.9);
        for (let i = 0; i < 5; i++) fx.spawnSmoke(ev.pos, [0, 2, 0], 1, 2.5, 0x5a5450);
        break;
      }
      case 'crit':
        for (let i = 0; i < 14; i++) fx.spawnFire(ev.pos, null, 8, 0.45, 1.0);
        for (let i = 0; i < 10; i++) fx.spawnSmoke(ev.pos, [0, 3, 0], 1.6, 2.6, 0x1f1c1a);
        break;
      case 'playerHit': kick(0.45); break;
      case 'ricochet':
        for (let i = 0; i < 16; i++) fx.spawnSpark(ev.pos, 20, 0xfff2b0);
        break;
      case 'impact': {
        const col = ev.kind === 'ground' ? 0xc4a77a : ev.kind === 'wall' ? 0xb09474 : ev.kind === 'crate' ? 0x8a5f35 : 0x857563;
        for (let i = 0; i < 12; i++) fx.spawnDebris(ev.pos, 7, col);
        for (let i = 0; i < 7; i++) fx.spawnSmoke(ev.pos, [0, 2.5, 0], 1.2, 2.4, col);
        for (let i = 0; i < 5; i++) fx.spawnSpark(ev.pos, 8);
        break;
      }
      case 'explosion':
        if (near < 25) kick(0.3);
        for (let i = 0; i < 24; i++) fx.spawnFire(ev.pos, null, 9, 0.45, 1.3);
        for (let i = 0; i < 12; i++) fx.spawnSmoke(ev.pos, [0, 4, 0], 1.8, 3.2, 0x4d4640);
        break;
      case 'destroyed':
        if (near < 40) kick(0.25);
        for (let i = 0; i < 36; i++) fx.spawnFire(ev.pos, null, 10, 0.6, 1.6);
        for (let i = 0; i < 18; i++) fx.spawnDebris(ev.pos, 12, 0x3b3530);
        if (ev.enemyType === 'boss') {
          kick(0.7);
          for (let i = 0; i < 40; i++) fx.spawnFire([ev.pos[0] + rs(4), ev.pos[1] + Math.random() * 2, ev.pos[2] + rs(4)], null, 14, 0.9, 2.2);
          for (let i = 0; i < 20; i++) fx.spawnSmoke(ev.pos, [0, 5, 0], 3, 4, 0x2e2a27);
        }
        break;
      case 'droneDown': case 'droneBoom':
        for (let i = 0; i < (ev.type === 'droneBoom' ? 30 : 14); i++) fx.spawnFire(ev.pos, null, 8, 0.4, 1.0);
        for (let i = 0; i < 8; i++) fx.spawnDebris(ev.pos, 9, 0x2d2d2d);
        if (ev.type === 'droneBoom' && near < 20) kick(0.5);
        break;
      case 'broken': {
        const col = ev.kind === 'wall' ? 0xb89a76 : 0x9b6a3c;
        if (ev.kind === 'wall') walls.hide(ev.id);
        else { const i = crateIdx.get(ev.id); if (i != null) { crateInst.setMatrixAt(i, hideM); crateInst.instanceMatrix.needsUpdate = true; } }
        for (let i = 0; i < (ev.kind === 'wall' ? 32 : 14); i++) fx.spawnDebris(ev.pos, ev.kind === 'wall' ? 8 : 5, col);
        for (let i = 0; i < 9; i++) fx.spawnSmoke(ev.pos, [0, 1.5, 0], 1.6, 2.6, col);
        break;
      }
      case 'spawn':
        for (let i = 0; i < 6; i++) fx.spawnSmoke(ev.pos, [0, 1, 0], 1.4, 1.8, 0xcdb68e);
        break;
      case 'pickup':
        for (let i = 0; i < 14; i++) fx.spawnSpark(ev.pos, 6, ev.kind === 'repair' ? 0x8dff9a : 0xffe070);
        break;
      case 'tankSwap': {
        // 내 탱크 모양을 새 탱크로 다시 만든다 (다음 sync 에서 생성)
        const v = views.get(p.id);
        if (v) {
          scene.remove(v.group);
          v.group.traverse((o) => { if (o.geometry) o.geometry.dispose(); });
          v.mat.dispose();
          views.delete(p.id);
        }
        for (let i = 0; i < 10; i++) fx.spawnSmoke([p.x, 1, p.z], [0, 1.5, 0], 1.6, 1.4, 0xcdb68e);
        break;
      }
      case 'scrapGet':
        for (let i = 0; i < 8; i++) fx.spawnSpark(ev.pos, 5, 0xffd060);
        break;
      case 'mgHit': case 'mgImpact':
        for (let i = 0; i < 3; i++) fx.spawnSpark(ev.pos, 6);
        break;
    }
  }

  // ── 매 프레임: 상태 → 메시 ──
  const seen = new Set();
  function sync(dt) {
    const p = world.player;
    seen.clear();
    for (const t of [world.player, ...world.targets, ...world.enemies]) {
      seen.add(t.id);
      const v = viewFor(t);
      v.group.position.set(t.x, 0, t.z);
      v.group.rotation.y = t.yaw;
      {
        // 스프링: 기울기가 0으로 돌아오며 잦아든다
        const F = CONFIG.feel, tl = v.tilt, h = Math.min(dt, 0.033);
        tl.vx += (-F.hullSpring * tl.x - F.hullDamp * tl.vx) * h; tl.x = clamp(tl.x + tl.vx * h, -F.hullKickMax, F.hullKickMax);
        tl.vz += (-F.hullSpring * tl.z - F.hullDamp * tl.vz) * h; tl.z = clamp(tl.z + tl.vz * h, -F.hullKickMax, F.hullKickMax);
        v.group.rotation.x = tl.x; v.group.rotation.z = tl.z;
      }
      if (t.alive && t.engineDmg > 0 && Math.random() < dt * 14) {
        // 엔진 손상: 차체 뒤에서 검은 연기
        const back = t.cfg.hull.l / 2 - 0.4;
        fx.spawnSmoke([t.x - Math.sin(t.yaw) * back, t.cfg.hull.y + 0.6, t.z - Math.cos(t.yaw) * back], [0, 2.5, 0], 1.3, 1.6, 0x1f1c1a);
      }
      v.turret.rotation.y = t.turretYaw - t.yaw;
      v.gunPivot.rotation.x = -t.gunPitch;
      v.barrel.position.z = v.barrelZ - (t.recoil || 0) * CONFIG.feel.recoil;
      if (v.subs) {
        t.subs.forEach((s, i) => {
          v.subs[i].rotation.y = s.rel;
          v.subs[i].children[0].position.z = -(s.recoil || 0) * 0.25;
        });
        v.glow.visible = t.alive;
        if (t.alive) v.glow.material.color.setHex(Math.floor(performance.now() / 250) % 2 ? 0xff5a1e : 0xff8a3a);
      }
      const dead = !t.alive;
      if (dead !== v.dead) {
        v.dead = dead;
        v.mat.color.setHex(dead ? 0x2a2622 : 0xffffff);
      }
      if (dead) {
        v.turret.position.y = v.turretY + t.pop.y;
        v.turret.rotation.x = t.pop.rot * 0.5;
        v.turret.rotation.z = t.pop.rot * 0.3;
        const age = t.wreckAge ?? 0;
        if (age < 8 || t.kind === 'target') {
          if (Math.random() < dt * 10) fx.spawnSmoke([t.x, 2, t.z], [(Math.random() - 0.5), 3, (Math.random() - 0.5)], 2.2, 3.5, 0x2e2a27);
          if (Math.random() < dt * 6) fx.spawnFire([t.x, 1.6, t.z], [0, 1, 0], 2, 0.5, 0.8);
        }
      } else if (v.turret.position.y !== v.turretY) {
        v.turret.position.y = v.turretY; v.turret.rotation.x = 0; v.turret.rotation.z = 0;
      }
      if (v.laser) {
        const warn = t.alive && t.ai && t.ai.warn > 0;
        v.laser.visible = warn;
        if (warn) {
          const m = muzzlePos(t);
          const tx = p.x, ty = p.cfg.hull.y + 0.3, tz = p.z;
          const len = Math.hypot(tx - m[0], ty - m[1], tz - m[2]);
          v.laser.position.set(m[0], m[1], m[2]);
          v.laser.lookAt(tx, ty, tz);
          v.laser.scale.set(1, 1, len);
          v.laser.material.opacity = 0.45 + 0.45 * Math.abs(Math.sin(performance.now() / 60));
        }
      }
    }
    for (const [id, v] of views) {
      if (!seen.has(id)) { scene.remove(v.group); if (v.laser) scene.remove(v.laser); views.delete(id); }
    }

    // 드론
    seen.clear();
    for (const d of world.drones) {
      seen.add(d.id);
      let v = droneViews.get(d.id);
      if (!v) { v = makeDroneMesh(); scene.add(v.group); droneViews.set(d.id, v); }
      v.group.position.set(d.x, d.y + Math.sin(performance.now() / 180 + d.id) * 0.08, d.z);
      v.group.rotation.y = d.yaw;
      v.rotors.rotation.y += dt * 40;
      const armed = d.fuse >= 0;
      v.light.material.color.setHex(armed && Math.floor(performance.now() / 70) % 2 ? 0xffffff : 0xff2a1a);
      v.light.scale.setScalar(armed ? 1.8 : 1);
    }
    for (const [id, v] of droneViews) if (!seen.has(id)) { scene.remove(v.group); droneViews.delete(id); }

    // 보급 상자
    seen.clear();
    for (const k of world.pickups) {
      seen.add(k.id);
      let v = pickupViews.get(k.id);
      if (!v) { v = makePickupMesh(k.type); scene.add(v); pickupViews.set(k.id, v); }
      v.position.set(k.x, 1.0 + Math.sin(performance.now() / 400 + k.id) * 0.25, k.z);
      v.rotation.y += dt * 1.5;
    }
    for (const [id, v] of pickupViews) if (!seen.has(id)) { scene.remove(v); pickupViews.delete(id); }

    // 스크랩
    {
      let k = 0;
      const now = performance.now() / 1000;
      for (const s of world.scraps) {
        if (k >= CONFIG.scrap.maxOnField) break;
        const big = Math.min(1.6, 0.75 + s.amount / 120);
        tmpO.position.set(s.x, 0.8 + Math.sin(now * 3 + s.id) * 0.15, s.z);
        tmpO.rotation.set(0, now * 2 + s.id, 0.5);
        tmpO.scale.setScalar(s.pulled ? big * 0.8 : big);
        tmpO.updateMatrix(); scrapInst.setMatrixAt(k, tmpO.matrix);
        tmpO.position.y = 0; tmpO.rotation.set(0, 0, 0); tmpO.scale.set(1, s.pulled ? 0.3 : 1, 1);
        tmpO.updateMatrix(); beamInst.setMatrixAt(k++, tmpO.matrix);
      }
      scrapInst.count = beamInst.count = k;
      scrapInst.instanceMatrix.needsUpdate = beamInst.instanceMatrix.needsUpdate = true;
      tmpO.rotation.set(0, 0, 0);
    }

    // 벽 손상 색 (체력이 바뀐 벽만)
    for (const w of world.walls) if (w.alive && w.hp !== w.maxHp) walls.tint(w.id, w.hp, 0.55 + 0.45 * (w.hp / w.maxHp));

    // 무한궤도 자국 (플레이어)
    if (p.odo - lastMarkOdo > 2) lastMarkOdo = p.odo - 2;
    let placed = false;
    while (p.odo - lastMarkOdo > 0.5) {
      lastMarkOdo += 0.5;
      const back = (p.odo - lastMarkOdo) * Math.sign(p.speed || 1);
      const cx = p.x - Math.sin(p.yaw) * back, cz = p.z - Math.cos(p.yaw) * back;
      const hw = p.cfg.hull.w / 2 - 0.3;
      for (const side of [-1, 1]) {
        tmpO.position.set(cx + Math.cos(p.yaw) * hw * side, 0.02, cz - Math.sin(p.yaw) * hw * side);
        tmpO.rotation.set(0, p.yaw, 0); tmpO.scale.set(1, 1, 1);
        tmpO.updateMatrix(); marks.setMatrixAt(markIdx, tmpO.matrix);
        markIdx = (markIdx + 1) % CONFIG.perf.trackMarks;
      }
      placed = true;
      if (Math.abs(p.speed) > 4 && Math.random() < 0.3)
        fx.spawnSmoke([cx - Math.sin(p.yaw) * 3, 0.4, cz - Math.cos(p.yaw) * 3], [0, 0.4, 0], 0.6, 1.3, 0xcdb68e);
    }
    if (placed) marks.instanceMatrix.needsUpdate = true;

    // 포탄 · 예광탄
    let n = 0;
    tmpO.scale.set(1, 1, 1);
    for (const s of world.shells) {
      tmpO.position.set(...s.pos);
      tmpO.lookAt(s.pos[0] + s.vel[0], s.pos[1] + s.vel[1], s.pos[2] + s.vel[2]);
      tmpO.updateMatrix(); shellInst.setMatrixAt(n++, tmpO.matrix);
    }
    shellInst.count = n; shellInst.instanceMatrix.needsUpdate = true;
    n = 0;
    for (const tr of world.tracers) {
      tmpO.position.set(...tr.pos);
      tmpO.lookAt(tr.pos[0] + tr.vel[0], tr.pos[1] + tr.vel[1], tr.pos[2] + tr.vel[2]);
      tmpO.updateMatrix(); tracerInst.setMatrixAt(n++, tmpO.matrix);
    }
    tracerInst.count = n; tracerInst.instanceMatrix.needsUpdate = true;

    if (flashT > 0) {
      flashT -= dt;
      const k = Math.max(0, flashT / 0.08);
      flash.scale.setScalar(0.6 + (1 - k) * 1.8);
      flash.material.opacity = k;
      flashLight.intensity *= k;
      if (flashT <= 0) { flash.visible = false; flashLight.intensity = 0; }
    }
    if (shake > 0) shake = Math.max(0, shake - dt);

    fx.update(dt, camera);
    sun.target.position.set(p.x, 0, p.z);
    sun.position.set(p.x + SUN_OFF.x, SUN_OFF.y, p.z + SUN_OFF.z);
  }

  function render() { renderer.render(scene, camera); }

  function setSightMode(on) {
    const v = views.get(world.player.id);
    if (v) v.group.visible = !on;
  }

  return { renderer, scene, camera, updateCamera, onEvent, sync, render, setSightMode, resize, fx };
}

// ── 도형 합치기: 여러 상자를 색을 가진 하나의 메시로 (그리기 호출 줄이기) ──
function merge(parts) {
  const pos = [], nor = [], col = [];
  const m = new THREE.Matrix4(), e = new THREE.Euler(), q = new THREE.Quaternion(), c = new THREE.Color();
  for (const pt of parts) {
    let g = pt.geo.index ? pt.geo.toNonIndexed() : pt.geo.clone();
    e.set(...(pt.rot || [0, 0, 0]));
    q.setFromEuler(e);
    m.compose(new THREE.Vector3(...(pt.pos || [0, 0, 0])), q, new THREE.Vector3(1, 1, 1));
    g.applyMatrix4(m);
    c.setHex(pt.color);
    const P = g.attributes.position.array, N = g.attributes.normal.array;
    for (let i = 0; i < P.length; i++) { pos.push(P[i]); nor.push(N[i]); }
    for (let i = 0; i < P.length / 3; i++) col.push(c.r, c.g, c.b);
  }
  const out = new THREE.BufferGeometry();
  out.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  out.setAttribute('normal', new THREE.Float32BufferAttribute(nor, 3));
  out.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
  return out;
}

// ── 전차 · 대전차포 (로우폴리 — M4에서 Blender 모델로 교체) ──
function makeVehicleMesh(cfg, [body, dark], isGun) {
  const TRACK = 0x2a2724;
  const mat = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.78, metalness: 0.2, flatShading: true });
  const mk = (geo) => { const m = new THREE.Mesh(geo, mat); m.castShadow = true; m.receiveShadow = true; return m; };
  const B = (w, h, d) => new THREE.BoxGeometry(w, h, d);
  const h = cfg.hull, tu = cfg.turret;
  const g = new THREE.Group();

  if (isGun) {
    // 포가: 낮은 받침 + 두 갈래 다리 + 바퀴
    g.add(mk(merge([
      { geo: B(1.4, 0.35, 1.2), color: dark, pos: [0, 0.45, 0] },
      { geo: B(0.25, 0.2, 2.6), color: dark, pos: [-0.6, 0.15, -1.2], rot: [0, 0.35, 0] },
      { geo: B(0.25, 0.2, 2.6), color: dark, pos: [0.6, 0.15, -1.2], rot: [0, -0.35, 0] },
      { geo: new THREE.CylinderGeometry(0.45, 0.45, 0.2, 10), color: TRACK, pos: [-1.0, 0.45, 0.1], rot: [0, 0, Math.PI / 2] },
      { geo: new THREE.CylinderGeometry(0.45, 0.45, 0.2, 10), color: TRACK, pos: [1.0, 0.45, 0.1], rot: [0, 0, Math.PI / 2] },
    ])));
  } else {
    const innerW = h.w - 1.1;
    g.add(mk(merge([
      { geo: B(innerW, h.h * 0.7, h.l * 0.86), color: body, pos: [0, h.y + 0.1, -0.1] },
      { geo: B(innerW, 0.16, 1.5), color: body, pos: [0, h.y + 0.2, h.l * 0.4], rot: [0.42, 0, 0] },
      { geo: B(h.w, 0.12, h.l * 0.92), color: dark, pos: [0, h.y + 0.38, -0.05] },
      { geo: B(0.62, 0.95, h.l), color: TRACK, pos: [-(h.w / 2 - 0.31), 0.5, 0] },
      { geo: B(0.62, 0.95, h.l), color: TRACK, pos: [h.w / 2 - 0.31, 0.5, 0] },
      ...[-1, 1].flatMap((s) => [0, 1, 2, 3, 4, 5].map((i) => ({
        geo: new THREE.CylinderGeometry(0.38, 0.38, 0.2, 8), color: 0x3d3a35,
        pos: [s * (h.w / 2 + 0.02), 0.42, -h.l / 2 + 0.7 + i * (h.l - 1.4) / 5], rot: [0, 0, Math.PI / 2],
      }))),
    ])));
  }

  const turret = new THREE.Group();
  turret.position.set(0, tu.y, -tu.back);
  g.add(turret);
  if (isGun) {
    turret.add(mk(merge([
      { geo: B(tu.w, tu.h, 0.12), color: body, pos: [0, 0, 0], rot: [-0.12, 0, 0] },
      { geo: B(0.5, 0.4, 0.8), color: dark, pos: [0, -0.4, -0.2] },
    ])));
  } else {
    turret.add(mk(merge([
      { geo: B(tu.w, tu.h, tu.l), color: body },
      { geo: B(tu.w * 0.8, tu.h * 0.6, 0.7), color: dark, pos: [0, -0.05, -tu.l / 2 - 0.3] },
      { geo: new THREE.CylinderGeometry(0.32, 0.36, 0.3, 10), color: dark, pos: [tu.w * 0.22, tu.h / 2 + 0.15, -tu.l * 0.15] },
    ])));
  }
  const gunPivot = new THREE.Group();
  gunPivot.position.set(0, isGun ? -0.1 : 0, isGun ? 0.1 : tu.l / 2 - 0.2);
  turret.add(gunPivot);
  if (!isGun) gunPivot.add(mk(merge([{ geo: B(0.9, 0.55, 0.6), color: dark, pos: [0, 0, 0.15] }])));
  const barrelZ = cfg.gunLength / 2 + 0.3;
  const barrel = new THREE.Group(); barrel.position.z = barrelZ; gunPivot.add(barrel);
  barrel.add(mk(merge([
    { geo: new THREE.CylinderGeometry(0.11, 0.14, cfg.gunLength, 10), color: dark, rot: [Math.PI / 2, 0, 0] },
    { geo: new THREE.CylinderGeometry(0.19, 0.19, 0.45, 10), color: dark, pos: [0, 0, cfg.gunLength / 2 - 0.2], rot: [Math.PI / 2, 0, 0] },
  ])));
  return { group: g, turret, gunPivot, barrel, barrelZ, turretY: tu.y, mat, dead: false };
}

// 보스 「요새전차」: 보조 포탑 2개 + 뒤쪽 엔진 블록(빛나는 약점)
function addBossParts(v, cfg, [body, dark]) {
  const mk = (geo) => { const m = new THREE.Mesh(geo, v.mat); m.castShadow = true; m.receiveShadow = true; return m; };
  const B = (w, h, d) => new THREE.BoxGeometry(w, h, d);
  const S = cfg.sub, E = cfg.engine, h = cfg.hull;
  v.subs = S.mounts.map(([ox, oz]) => {
    const g = new THREE.Group();
    g.position.set(ox, S.y, oz);
    g.add(mk(merge([
      { geo: B(S.w, S.h, S.l), color: body },
      { geo: new THREE.CylinderGeometry(0.09, 0.11, S.gunLength, 8), color: dark, pos: [0, 0, S.l / 2 + S.gunLength / 2 - 0.2], rot: [Math.PI / 2, 0, 0] },
    ])));
    v.group.add(g);
    return g;
  });
  const ez = -(h.l / 2 + E.l / 2 - E.overlap);
  v.group.add(mk(merge([
    { geo: B(E.w, E.h, E.l), color: dark, pos: [0, E.y, ez] },
    { geo: new THREE.CylinderGeometry(0.22, 0.22, 1.2, 8), color: 0x2a2724, pos: [-E.w / 2 + 0.4, E.y + E.h / 2 + 0.5, ez] },
    { geo: new THREE.CylinderGeometry(0.22, 0.22, 1.2, 8), color: 0x2a2724, pos: [E.w / 2 - 0.4, E.y + E.h / 2 + 0.5, ez] },
    // 위쪽 장갑판 · 옆 치마
    { geo: B(h.w * 0.7, 0.35, h.l * 0.45), color: body, pos: [0, h.y + h.h / 2 + 0.1, -h.l * 0.2] },
    { geo: B(0.25, h.h * 0.55, h.l * 0.9), color: dark, pos: [-h.w / 2 - 0.05, h.y + 0.25, 0] },
    { geo: B(0.25, h.h * 0.55, h.l * 0.9), color: dark, pos: [h.w / 2 + 0.05, h.y + 0.25, 0] },
  ])));
  // 엔진 방열판: 뒤에서 보면 빨갛게 빛난다 (여기를 쏘라는 표시)
  const glow = new THREE.Mesh(merge([0, 1, 2, 3].map((i) => ({
    geo: B(E.w * 0.86, 0.14, 0.08), color: 0xffffff, pos: [0, E.y - E.h / 2 + 0.25 + i * 0.27, ez - E.l / 2 - 0.03],
  }))), new THREE.MeshBasicMaterial({ color: 0xff5a1e }));
  v.group.add(glow);
  v.glow = glow;
}

function makeDroneMesh() {
  const mat = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.6, metalness: 0.4, flatShading: true });
  const g = new THREE.Group();
  const B = (w, h, d) => new THREE.BoxGeometry(w, h, d);
  const body = new THREE.Mesh(merge([
    { geo: B(0.7, 0.25, 0.9), color: 0x3a3d40 },
    { geo: B(1.9, 0.08, 0.12), color: 0x2a2c2e, rot: [0, Math.PI / 4, 0] },
    { geo: B(1.9, 0.08, 0.12), color: 0x2a2c2e, rot: [0, -Math.PI / 4, 0] },
    { geo: B(0.35, 0.3, 0.35), color: 0x6b5a2a, pos: [0, -0.25, 0] },
  ]), mat);
  body.castShadow = true;
  g.add(body);
  const rotors = new THREE.Mesh(merge([-1, 1].flatMap((a) => [-1, 1].map((b) => ({
    geo: new THREE.CylinderGeometry(0.38, 0.38, 0.02, 12), color: 0x8a8d90, pos: [a * 0.67, 0.12, b * 0.67],
  })))), new THREE.MeshBasicMaterial({ vertexColors: true, transparent: true, opacity: 0.45, depthWrite: false }));
  g.add(rotors);
  const light = new THREE.Mesh(new THREE.SphereGeometry(0.1, 8, 6), new THREE.MeshBasicMaterial({ color: 0xff2a1a }));
  light.position.set(0, 0.18, 0.4);
  g.add(light);
  return { group: g, rotors, light };
}

function makePickupMesh(type) {
  const mat = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.5, emissive: type === 'repair' ? 0x103a14 : 0x3a2c08 });
  const B = (w, h, d) => new THREE.BoxGeometry(w, h, d);
  const parts = type === 'repair'
    ? [{ geo: B(1.2, 1.2, 1.2), color: 0x3f9a4a }, { geo: B(1.25, 0.25, 0.7), color: 0xffffff }, { geo: B(1.25, 0.7, 0.25), color: 0xffffff },
      { geo: B(0.7, 0.25, 1.25), color: 0xffffff }, { geo: B(0.25, 0.7, 1.25), color: 0xffffff }]
    : [{ geo: B(1.4, 0.9, 0.9), color: 0x9a7a2a }, { geo: B(1.45, 0.15, 0.95), color: 0x3a3020, pos: [0, 0.2, 0] },
      ...[-0.35, 0, 0.35].map((x) => ({ geo: new THREE.CylinderGeometry(0.13, 0.13, 0.5, 8), color: 0xe0b040, pos: [x, 0.6, 0] }))];
  const m = new THREE.Mesh(merge(parts), mat);
  m.castShadow = true;
  return m;
}

// ── 바닥 · 도로 · 거리 표시 · 경계 ──
// 타일 텍스처: 다 받아지면 재질에 붙인다 (받기 전·실패 시에는 비슷한 단색으로 보인다)
const texLoader = new THREE.TextureLoader();
function applyTile(mat, url, repeat, aniso) {
  texLoader.load(url, (tex) => {
    tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
    tex.repeat.set(repeat, repeat);
    tex.colorSpace = THREE.SRGBColorSpace;
    tex.anisotropy = aniso;
    mat.map = tex; mat.color.setHex(0xffffff); mat.needsUpdate = true;
  }, undefined, () => { /* 못 받으면 단색 그대로 */ });
}

// 여러 도형을 하나로 (position · normal · uv 만) — 그리기 호출 줄이기
function joinGeos(list) {
  const pos = [], nor = [], uv = [];
  for (const src of list) {
    const g = src.index ? src.toNonIndexed() : src;
    pos.push(...g.attributes.position.array); nor.push(...g.attributes.normal.array); uv.push(...g.attributes.uv.array);
  }
  const out = new THREE.BufferGeometry();
  out.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  out.setAttribute('normal', new THREE.Float32BufferAttribute(nor, 3));
  out.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  return out;
}
// 바닥에 눕힌 사각형 (x,z 중심, 가로 w × 세로 l, yaw 회전). tile 을 주면 UV 를 실제 길이 기준으로 잡는다
function flatRect(x, y, z, w, l, yaw = 0, tile = 0) {
  const g = new THREE.PlaneGeometry(w, l).rotateX(-Math.PI / 2);
  if (tile) { const uv = g.attributes.uv; for (let i = 0; i < uv.count; i++) uv.setXY(i, uv.getX(i) * w / tile, uv.getY(i) * l / tile); }
  g.rotateY(yaw).translate(x, y, z);
  return g;
}

function buildGround(scene, aniso) {
  const G = CONFIG.look.ground, size = 900;
  const mat = new THREE.MeshStandardMaterial({ color: G.color, roughness: 1 });
  applyTile(mat, G.url, size / G.tile, aniso);
  const ground = new THREE.Mesh(new THREE.PlaneGeometry(size, size).rotateX(-Math.PI / 2), mat);
  ground.receiveShadow = true;
  scene.add(ground);
}

function buildRoads(scene, roads, aniso) {
  const Rd = CONFIG.look.road;
  const mat = new THREE.MeshStandardMaterial({ color: Rd.color, roughness: 1, polygonOffset: true, polygonOffsetFactor: -1 });
  applyTile(mat, Rd.url, 1, aniso);
  const road = new THREE.Mesh(joinGeos(roads.map(([x, z, w, l, yaw]) => flatRect(x, 0.015, z, w, l, yaw, Rd.tile))), mat);
  road.receiveShadow = true;
  scene.add(road);
  // 가운데 점선 (전부 한 덩어리)
  const dashes = [];
  for (let a = -95; a <= 95; a += 8) {
    if (Math.abs(a) < 8) continue;
    dashes.push(flatRect(0, 0.03, a, 0.3, 3.5), flatRect(a, 0.03, 0, 3.5, 0.3));
  }
  scene.add(new THREE.Mesh(joinGeos(dashes), new THREE.MeshBasicMaterial({ color: 0xe6dcc6, transparent: true, opacity: 0.5, polygonOffset: true, polygonOffsetFactor: -2 })));
}

// 벽 전체를 한 덩어리로. 반환: hide(id) 부서진 벽 지우기, tint(id, key, k) 손상된 벽 어둡게
function buildWalls(scene, list, aniso) {
  const Wl = CONFIG.look.wall, N = 36;
  const mat = new THREE.MeshStandardMaterial({ color: Wl.color, roughness: 0.95, vertexColors: true });
  applyTile(mat, Wl.url, 1, aniso);
  const base = new THREE.BoxGeometry(1, 1, 1).toNonIndexed();
  const pos = new Float32Array(list.length * N * 3), nor = new Float32Array(list.length * N * 3);
  const uv = new Float32Array(list.length * N * 2), col = new Float32Array(list.length * N * 3).fill(1);
  const m = new THREE.Matrix4(), q = new THREE.Quaternion(), v = new THREE.Vector3(), n = new THREE.Vector3();
  const index = new Map(), seenHp = new Map();
  list.forEach((w, k) => {
    index.set(w.id, k);
    const sx = w.hw * 2, sy = w.hh * 2, sz = w.hl * 2;
    q.setFromAxisAngle(new THREE.Vector3(0, 1, 0), w.yaw);
    m.compose(new THREE.Vector3(w.x, w.y, w.z), q, new THREE.Vector3(sx, sy, sz));
    const off = (w.x * 0.37 + w.z * 0.61) % 1;       // 벽마다 무늬 시작 위치를 다르게
    for (let i = 0; i < N; i++) {
      v.fromBufferAttribute(base.attributes.position, i).applyMatrix4(m);
      n.fromBufferAttribute(base.attributes.normal, i);
      const face = Math.floor(i / 6);                // 0·1 = ±x(옆면), 2·3 = ±y(윗·아랫면), 4·5 = ±z(앞·뒷면)
      const us = face < 2 ? sz : sx, vs = face === 2 || face === 3 ? sz : sy;
      const o = (k * N + i);
      uv[o * 2] = base.attributes.uv.getX(i) * us / Wl.tile + off; uv[o * 2 + 1] = base.attributes.uv.getY(i) * vs / Wl.tile;
      n.applyQuaternion(q);
      pos[o * 3] = v.x; pos[o * 3 + 1] = v.y; pos[o * 3 + 2] = v.z;
      nor[o * 3] = n.x; nor[o * 3 + 1] = n.y; nor[o * 3 + 2] = n.z;
    }
  });
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  geo.setAttribute('normal', new THREE.BufferAttribute(nor, 3));
  geo.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
  geo.setAttribute('color', new THREE.BufferAttribute(col, 3));
  const mesh = new THREE.Mesh(geo, mat);
  mesh.castShadow = mesh.receiveShadow = true; mesh.frustumCulled = false;
  scene.add(mesh);
  return {
    hide(id) {
      const k = index.get(id); if (k == null) return;
      for (let i = k * N; i < (k + 1) * N; i++) geo.attributes.position.setXYZ(i, 0, -9, 0);
      geo.attributes.position.needsUpdate = true;
    },
    tint(id, key, c) {
      if (seenHp.get(id) === key) return;
      seenHp.set(id, key);
      const k = index.get(id); if (k == null) return;
      for (let i = k * N; i < (k + 1) * N; i++) geo.attributes.color.setXYZ(i, c, c, c);
      geo.attributes.color.needsUpdate = true;
    },
  };
}

// 나무 상자 무늬 (직접 그린다 — 테두리 틀 + X자 보강대)
function crateTexture() {
  const c = document.createElement('canvas'); c.width = c.height = 128;
  const x = c.getContext('2d');
  x.fillStyle = '#a06e3c'; x.fillRect(0, 0, 128, 128);
  for (let i = 0; i < 6; i++) { x.fillStyle = i % 2 ? '#94632f' : '#a8763f'; x.fillRect(0, i * 22, 128, 20); }
  x.strokeStyle = '#6d4520'; x.lineWidth = 12; x.beginPath(); x.moveTo(12, 12); x.lineTo(116, 116); x.moveTo(116, 12); x.lineTo(12, 116); x.stroke();
  x.strokeStyle = '#7a5026'; x.lineWidth = 16; x.strokeRect(8, 8, 112, 112);
  x.strokeStyle = 'rgba(40,24,10,.55)'; x.lineWidth = 2; x.strokeRect(1, 1, 126, 126); x.strokeRect(16, 16, 96, 96);
  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 4;
  return t;
}

// 맵 밖 멀리 보이는 폐허 실루엣 (안개에 묻혀 보인다 — 화면에 깊이를 준다)
function buildSkyline(scene) {
  const S = CONFIG.look.skyline;
  const inst = new THREE.InstancedMesh(new THREE.BoxGeometry(1, 1, 1), new THREE.MeshStandardMaterial({ color: 0xc09a6e, roughness: 1 }), S.count);
  const o = new THREE.Object3D();
  let s = 4242;
  const rnd = () => ((s = (s * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff);
  for (let i = 0; i < S.count; i++) {
    const a = (i + rnd() * 0.7) / S.count * Math.PI * 2, d = S.near + rnd() * (S.far - S.near);
    const tower = rnd() < 0.18;
    const w = tower ? 5 + rnd() * 3 : 12 + rnd() * 22, h = tower ? 22 + rnd() * 14 : 6 + rnd() * 13;
    o.position.set(Math.sin(a) * d, h / 2 - 1, Math.cos(a) * d);
    o.rotation.y = a + (rnd() - 0.5) * 0.6;
    o.scale.set(w, h, tower ? w : 8 + rnd() * 10);
    o.updateMatrix(); inst.setMatrixAt(i, o.matrix);
  }
  scene.add(inst);
}

function labelSprite(text, scale = 6) {
  const c = document.createElement('canvas'); c.width = 256; c.height = 96;
  const ctx = c.getContext('2d');
  ctx.font = 'bold 54px sans-serif'; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
  ctx.lineWidth = 8; ctx.strokeStyle = 'rgba(40,30,20,0.8)'; ctx.strokeText(text, 128, 48);
  ctx.fillStyle = '#fff6e0'; ctx.fillText(text, 128, 48);
  const tex = new THREE.CanvasTexture(c); tex.colorSpace = THREE.SRGBColorSpace;
  const sp = new THREE.Sprite(new THREE.SpriteMaterial({ map: tex, depthWrite: false, transparent: true }));
  sp.scale.set(scale, scale * 96 / 256, 1);
  return sp;
}

function buildRangeMarks(scene) {
  const mat = new THREE.MeshBasicMaterial({ color: 0xfff1d0, transparent: true, opacity: 0.45, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -1 });
  for (const d of [50, 100, 150, 200]) {
    const z = -90 + d;
    const strip = new THREE.Mesh(new THREE.PlaneGeometry(120, 0.35).rotateX(-Math.PI / 2), mat);
    strip.position.set(0, 0.03, z);
    scene.add(strip);
    for (const x of [-62, 62]) {
      const sp = labelSprite(`${d}m`, 7);
      sp.position.set(x, 2.2, z);
      scene.add(sp);
    }
  }
}

function buildBorder(scene, H) {
  const geo = new THREE.SphereGeometry(1, 10, 6);
  const mat = new THREE.MeshStandardMaterial({ color: 0xd2a672, roughness: 1, flatShading: true });
  const pts = [];
  for (let a = -H; a <= H; a += 14) pts.push([a, -H - 8], [a, H + 8], [-H - 8, a], [H + 8, a]);
  const inst = new THREE.InstancedMesh(geo, mat, pts.length);
  const o = new THREE.Object3D();
  pts.forEach(([x, z], i) => {
    o.position.set(x, -1, z);
    o.scale.set(9 + (i % 3) * 2, 4 + (i % 4), 9 + (i % 5));
    o.rotation.y = i;
    o.updateMatrix(); inst.setMatrixAt(i, o.matrix);
  });
  inst.receiveShadow = true;
  scene.add(inst);
}

// ── 파티클 풀: 불꽃(가산·부드러운 원) / 연기(부드러운 원) / 파편(작은 돌) ──
function softTexture() {
  const c = document.createElement('canvas'); c.width = c.height = 64;
  const ctx = c.getContext('2d');
  const g = ctx.createRadialGradient(32, 32, 0, 32, 32, 32);
  g.addColorStop(0, 'rgba(255,255,255,1)'); g.addColorStop(0.45, 'rgba(255,255,255,.55)'); g.addColorStop(1, 'rgba(255,255,255,0)');
  ctx.fillStyle = g; ctx.fillRect(0, 0, 64, 64);
  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; return t;
}
class Particles {
  constructor(scene, max) {
    const tex = softTexture();
    const quad = new THREE.PlaneGeometry(1, 1);
    const nFire = Math.floor(max * 0.38), nSmoke = Math.floor(max * 0.42), nDeb = max - nFire - nSmoke;
    this.fire = new Pool(scene, quad, new THREE.MeshBasicMaterial({ map: tex, transparent: true, blending: THREE.AdditiveBlending, depthWrite: false }), nFire, 'add');
    this.smoke = new Pool(scene, quad, new THREE.MeshBasicMaterial({ map: tex, transparent: true, opacity: 0.6, depthWrite: false }), nSmoke, 'smoke');
    this.debris = new Pool(scene, new THREE.IcosahedronGeometry(0.5, 0), new THREE.MeshLambertMaterial({ flatShading: true }), nDeb, 'solid');
  }
  spawnFire(pos, dir, speed, size, life) {
    const v = dir ? [dir[0] * speed + rs(1.5), dir[1] * speed + rs(1.5), dir[2] * speed + rs(1.5)] : rv(speed);
    if (!dir) v[1] = Math.abs(v[1]);
    this.fire.spawn(pos, v, size * 2.2 * (0.6 + Math.random()), life * (0.5 + Math.random() * 0.6), 0xff9a3c, { drag: 3, grav: -1, grow: 1.6 });
  }
  spawnSpark(pos, speed, color = 0xffd27a) {
    const v = rv(speed); v[1] = Math.abs(v[1]) * 0.8 + 1;
    this.fire.spawn(pos, v, 0.35, 0.25 + Math.random() * 0.35, color, { drag: 1, grav: 14, grow: 0 });
  }
  spawnSmoke(pos, vel, size, life, color) {
    const v = [vel[0] + rs(1.2), vel[1] + Math.random() * 1.2, vel[2] + rs(1.2)];
    this.smoke.spawn([pos[0] + rs(0.6), pos[1] + rs(0.4), pos[2] + rs(0.6)], v, size * 1.8 * (0.6 + Math.random() * 0.6), life * (0.6 + Math.random() * 0.6), color, { drag: 1.5, grav: -0.4, grow: 1.8 });
  }
  spawnDebris(pos, speed, color) {
    const v = rv(speed); v[1] = Math.abs(v[1]) + 2;
    this.debris.spawn(pos, v, 0.22 + Math.random() * 0.25, 0.8 + Math.random() * 0.7, color, { drag: 0.3, grav: 16, grow: 0 });
  }
  update(dt, camera) { this.fire.update(dt, camera); this.smoke.update(dt, camera); this.debris.update(dt, camera); }
  get count() { return this.fire.alive + this.smoke.alive + this.debris.alive; }
}
const rs = (a) => (Math.random() - 0.5) * 2 * a;
function rv(speed) {
  const u = Math.random() * 2 - 1, th = Math.random() * Math.PI * 2, r = Math.sqrt(1 - u * u);
  const s = speed * (0.4 + Math.random() * 0.6);
  return [r * Math.cos(th) * s, u * s, r * Math.sin(th) * s];
}

class Pool {
  constructor(scene, geo, mat, max, mode) {
    this.max = max; this.mode = mode;
    this.inst = new THREE.InstancedMesh(geo, mat, max);
    this.inst.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    this.inst.frustumCulled = false;
    this.inst.count = 0;
    this.inst.setColorAt(0, new THREE.Color(1, 1, 1));
    if (mode === 'solid') this.inst.castShadow = true;
    scene.add(this.inst);
    this.ps = [];
    for (let i = 0; i < max; i++) this.ps.push({ on: false, x: 0, y: 0, z: 0, vx: 0, vy: 0, vz: 0, life: 0, max: 1, size: 1, color: new THREE.Color(), o: null, roll: 0 });
    this.next = 0; this.alive = 0;
    this.tmp = new THREE.Object3D(); this.c = new THREE.Color(); this.q = new THREE.Quaternion(); this.qz = new THREE.Quaternion();
    this.zAxis = new THREE.Vector3(0, 0, 1);
  }
  spawn(pos, v, size, life, hex, o) {
    const p = this.ps[this.next]; this.next = (this.next + 1) % this.max;
    p.on = true; p.x = pos[0]; p.y = pos[1]; p.z = pos[2];
    p.vx = v[0]; p.vy = v[1]; p.vz = v[2];
    p.life = p.max = life; p.size = size; p.color.setHex(hex); p.o = o; p.roll = Math.random() * 6.28;
  }
  update(dt, camera) {
    let n = 0;
    const bill = this.mode !== 'solid';
    for (const p of this.ps) {
      if (!p.on) continue;
      p.life -= dt;
      if (p.life <= 0) { p.on = false; continue; }
      const o = p.o;
      const dr = Math.max(0, 1 - o.drag * dt);
      p.vx *= dr; p.vz *= dr; p.vy = p.vy * dr - o.grav * dt;
      p.x += p.vx * dt; p.y += p.vy * dt; p.z += p.vz * dt;
      if (p.y < 0.05) { p.y = 0.05; p.vy *= -0.3; p.vx *= 0.6; p.vz *= 0.6; }
      const k = p.life / p.max;
      const sc = o.grow ? p.size * (1 + (1 - k) * o.grow) : p.size * (this.mode === 'solid' ? 1 : k);
      this.tmp.position.set(p.x, p.y, p.z);
      this.tmp.scale.setScalar(sc);
      if (bill) {
        this.qz.setFromAxisAngle(this.zAxis, p.roll);
        this.tmp.quaternion.copy(camera.quaternion).multiply(this.qz);
      } else this.tmp.rotation.set(p.x, p.z, 0);
      this.tmp.updateMatrix();
      this.inst.setMatrixAt(n, this.tmp.matrix);
      this.c.copy(p.color);
      if (this.mode === 'add') this.c.multiplyScalar(k * k);
      else if (this.mode === 'smoke') this.c.lerp(SKY_COLOR, (1 - k) * 0.9);
      this.inst.setColorAt(n, this.c);
      n++;
    }
    this.alive = n;
    this.inst.count = n;
    this.inst.instanceMatrix.needsUpdate = true;
    if (this.inst.instanceColor) this.inst.instanceColor.needsUpdate = true;
  }
}

export { clamp, DEG };
