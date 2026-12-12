// 화면 그리기 (Three.js) — 시뮬레이션 상태를 읽어서 그리기만 한다
import * as THREE from '../vendor/three/three.module.js';
import { CONFIG } from './config.js';
import { turretPivot, muzzlePos } from './sim/world.js';
import { DEG, dirFromYawPitch, clamp } from './sim/math.js';

const SKY = 0xdcc9a6;
const SKY_COLOR = new THREE.Color(SKY);

export function createRenderer(canvas, world) {
  const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, powerPreference: 'high-performance' });
  renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.PCFShadowMap;
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 1.05;

  const scene = new THREE.Scene();
  scene.background = new THREE.Color(SKY);
  scene.fog = new THREE.Fog(SKY, 110, 360);

  const camera = new THREE.PerspectiveCamera(CONFIG.camera.fov, 1, 0.1, 900);

  // 조명
  scene.add(new THREE.HemisphereLight(0xfff3dc, 0x7a6244, 1.1));
  const sun = new THREE.DirectionalLight(0xfff0d2, 2.4);
  sun.castShadow = true;
  sun.shadow.mapSize.set(2048, 2048);
  const sc = sun.shadow.camera;
  sc.left = -55; sc.right = 55; sc.top = 55; sc.bottom = -55; sc.near = 1; sc.far = 260;
  sun.shadow.bias = -0.0006;
  sun.shadow.normalBias = 0.04;
  scene.add(sun, sun.target);
  const SUN_OFF = new THREE.Vector3(55, 95, -35);

  buildGround(scene);
  buildRangeMarks(scene);
  buildBorder(scene);

  // ── 정적 오브젝트 ──
  const concrete = new THREE.MeshStandardMaterial({ color: 0xa8a29a, roughness: 0.95, flatShading: true });
  const wallMeshes = new Map();
  for (const w of world.walls) {
    const m = new THREE.Mesh(new THREE.BoxGeometry(w.hw * 2, w.hh * 2, w.hl * 2), concrete.clone());
    m.position.set(w.x, w.y, w.z); m.rotation.y = w.yaw;
    m.castShadow = m.receiveShadow = true;
    scene.add(m); wallMeshes.set(w.id, m);
  }
  const wood = new THREE.MeshStandardMaterial({ color: 0x9b6a3c, roughness: 0.9 });
  const crateGeo = new THREE.BoxGeometry(1.4, 1.4, 1.4);
  const crateMeshes = new Map();
  for (const c of world.crates) {
    const m = new THREE.Mesh(crateGeo, wood);
    m.position.set(c.x, c.y, c.z); m.rotation.y = c.yaw;
    m.castShadow = m.receiveShadow = true;
    scene.add(m); crateMeshes.set(c.id, m);
  }
  {
    const geo = new THREE.IcosahedronGeometry(1, 1);
    const mat = new THREE.MeshStandardMaterial({ color: 0x8c7b66, roughness: 1, flatShading: true });
    const inst = new THREE.InstancedMesh(geo, mat, world.rocks.length);
    const o = new THREE.Object3D();
    world.rocks.forEach((r, i) => {
      o.position.set(r.x, r.y, r.z);
      o.scale.set(r.r, r.r * 0.85, r.r * 1.05);
      o.rotation.set(i * 0.7, i * 1.3, i * 0.4);
      o.updateMatrix(); inst.setMatrixAt(i, o.matrix);
    });
    inst.castShadow = inst.receiveShadow = true;
    scene.add(inst);
  }

  // ── 탱크 ──
  const tankViews = new Map();
  tankViews.set(world.player.id, makeTankMesh(world.player.cfg, 0x5d6b3a, 0x46512b));
  for (const t of world.targets) tankViews.set(t.id, makeTankMesh(t.cfg, 0xa08a60, 0x7d6a46));
  for (const v of tankViews.values()) scene.add(v.group);

  // ── 포탄 · 기관총 예광탄 ──
  const shellInst = new THREE.InstancedMesh(
    new THREE.CylinderGeometry(0.09, 0.09, 1.8, 6).rotateX(Math.PI / 2),
    new THREE.MeshBasicMaterial({ color: 0xffe3a0 }), CONFIG.shell.maxCount);
  shellInst.frustumCulled = false;
  const tracerInst = new THREE.InstancedMesh(
    new THREE.BoxGeometry(0.05, 0.05, 3.2),
    new THREE.MeshBasicMaterial({ color: 0xffa64d }), CONFIG.perf.maxTracers);
  tracerInst.frustumCulled = false;
  scene.add(shellInst, tracerInst);

  // ── 파티클 (불꽃=가산 / 연기·파편=일반) ──
  const fx = new Particles(scene, CONFIG.perf.maxParticles);

  // ── 무한궤도 자국 ──
  const marks = new THREE.InstancedMesh(
    new THREE.PlaneGeometry(0.6, 0.55).rotateX(-Math.PI / 2),
    new THREE.MeshBasicMaterial({ color: 0x4a3a26, transparent: true, opacity: 0.32, depthWrite: false,
      polygonOffset: true, polygonOffsetFactor: -2 }),
    CONFIG.perf.trackMarks);
  marks.frustumCulled = false;
  const hide = new THREE.Matrix4().makeScale(0, 0, 0);
  for (let i = 0; i < CONFIG.perf.trackMarks; i++) marks.setMatrixAt(i, hide);
  scene.add(marks);
  let markIdx = 0, lastMarkOdo = 0;

  // ── 포구 화염 ──
  const flashLight = new THREE.PointLight(0xffb060, 0, 30, 2);
  const flash = new THREE.Mesh(new THREE.SphereGeometry(0.6, 10, 8),
    new THREE.MeshBasicMaterial({ color: 0xffc070, transparent: true, blending: THREE.AdditiveBlending, depthWrite: false }));
  flash.visible = false;
  scene.add(flashLight, flash);
  let flashT = 0;

  // 카메라 흔들림
  let shake = 0, shakeAmp = 0;
  const shakeOff = new THREE.Vector3();

  const tmpO = new THREE.Object3D();

  function resize() {
    const w = canvas.clientWidth, h = canvas.clientHeight;
    renderer.setSize(w, h, false);
    camera.aspect = w / h; camera.updateProjectionMatrix();
  }
  resize();
  window.addEventListener('resize', resize);

  // ── 카메라 배치: 3인칭 추적 / 조준경(1인칭) ──
  function updateCamera(p, aimYaw, aimPitch, dist, sight, castBack) {
    const dir = dirFromYawPitch(aimYaw, aimPitch);
    let pos;
    if (sight) {
      const piv = turretPivot(p);
      pos = [piv[0] + dir[0] * 0.8, piv[1] + 1.05, piv[2] + dir[2] * 0.8];
    } else {
      const pivot = [p.x, CONFIG.camera.height, p.z];
      pos = [pivot[0] - dir[0] * dist, pivot[1] - dir[1] * dist + 2.4, pivot[2] - dir[2] * dist];
      // 벽·바위에 가리면 앞으로 당김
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

  // ── 이벤트 → 연출 ──
  function onEvent(ev) {
    switch (ev.type) {
      case 'fire': {
        flash.position.set(...ev.pos); flash.visible = true; flashT = 0.08;
        flashLight.position.set(...ev.pos); flashLight.intensity = 60;
        shake = CONFIG.feel.shakeDuration; shakeAmp = CONFIG.feel.shakeFire;
        for (let i = 0; i < 10; i++) fx.spawnFire(ev.pos, ev.dir, 6 + Math.random() * 10, 0.18, 0.5);
        for (let i = 0; i < 10; i++) fx.spawnSmoke(ev.pos, [ev.dir[0] * 4, 1, ev.dir[2] * 4], 0.9, 2.2, 0xb8ad9c);
        // 발사 반동 먼지
        const p = world.player;
        for (let i = 0; i < 6; i++) fx.spawnSmoke([p.x + (Math.random() - 0.5) * 4, 0.3, p.z + (Math.random() - 0.5) * 4], [0, 0.6, 0], 1.2, 1.8, 0xc9b28a);
        break;
      }
      case 'hit':
        shake = CONFIG.feel.shakeDuration; shakeAmp = CONFIG.feel.shakeHit;
        for (let i = 0; i < 26; i++) fx.spawnSpark(ev.pos, 14);
        for (let i = 0; i < 8; i++) fx.spawnFire(ev.pos, null, 4, 0.25, 0.9);
        for (let i = 0; i < 6; i++) fx.spawnSmoke(ev.pos, [0, 2, 0], 1, 2.5, 0x5a5450);
        break;
      case 'ricochet':
        for (let i = 0; i < 18; i++) fx.spawnSpark(ev.pos, 20, 0xfff2b0);
        break;
      case 'impact': {
        const col = ev.kind === 'ground' ? 0xc4a77a : ev.kind === 'wall' ? 0xa09a90 : ev.kind === 'crate' ? 0x8a5f35 : 0x857563;
        for (let i = 0; i < 14; i++) fx.spawnDebris(ev.pos, 7, col);
        for (let i = 0; i < 8; i++) fx.spawnSmoke(ev.pos, [0, 2.5, 0], 1.2, 2.4, col);
        for (let i = 0; i < 6; i++) fx.spawnSpark(ev.pos, 8);
        break;
      }
      case 'explosion':
        shake = CONFIG.feel.shakeDuration; shakeAmp = Math.max(shakeAmp, 0.3);
        for (let i = 0; i < 26; i++) fx.spawnFire(ev.pos, null, 9, 0.45, 1.3);
        for (let i = 0; i < 14; i++) fx.spawnSmoke(ev.pos, [0, 4, 0], 1.8, 3.2, 0x4d4640);
        break;
      case 'destroyed':
        for (let i = 0; i < 40; i++) fx.spawnFire(ev.pos, null, 10, 0.6, 1.6);
        for (let i = 0; i < 20; i++) fx.spawnDebris(ev.pos, 12, 0x3b3530);
        break;
      case 'broken': {
        const m = wallMeshes.get(ev.id) || crateMeshes.get(ev.id);
        if (m) m.visible = false;
        const col = ev.kind === 'wall' ? 0xa8a29a : 0x9b6a3c;
        for (let i = 0; i < (ev.kind === 'wall' ? 36 : 16); i++) fx.spawnDebris(ev.pos, ev.kind === 'wall' ? 8 : 5, col);
        for (let i = 0; i < 10; i++) fx.spawnSmoke(ev.pos, [0, 1.5, 0], 1.6, 2.6, col);
        break;
      }
      case 'mg': break;
      case 'mgHit': case 'mgImpact':
        for (let i = 0; i < 3; i++) fx.spawnSpark(ev.pos, 6);
        break;
    }
  }

  // ── 매 프레임: 상태 → 메시 ──
  function sync(dt) {
    for (const t of [world.player, ...world.targets]) {
      const v = tankViews.get(t.id);
      v.group.position.set(t.x, 0, t.z);
      v.group.rotation.y = t.yaw;
      v.turret.rotation.y = t.turretYaw - t.yaw;
      v.gunPivot.rotation.x = -t.gunPitch;
      v.barrel.position.z = v.barrelZ - (t.recoil || 0) * CONFIG.feel.recoil;
      const dead = !t.alive;
      if (dead !== v.dead) {
        v.dead = dead;
        for (const m of v.paint) m.color.setHex(dead ? 0x26221f : m.userData.base);
      }
      if (dead) {
        v.turret.position.y = v.turretY + t.pop.y;
        v.turret.rotation.x = t.pop.rot * 0.5;
        v.turret.rotation.z = t.pop.rot * 0.3;
        if (Math.random() < dt * 14) fx.spawnSmoke([t.x, 2, t.z], [(Math.random() - 0.5), 3, (Math.random() - 0.5)], 2.2, 3.5, 0x2e2a27);
        if (Math.random() < dt * 8) fx.spawnFire([t.x, 1.6, t.z], [0, 1, 0], 2, 0.5, 0.8);
      } else if (v.turret.position.y !== v.turretY) {
        v.turret.position.y = v.turretY; v.turret.rotation.x = 0; v.turret.rotation.z = 0;
      }
    }
    // 벽 손상도
    for (const w of world.walls) {
      const m = wallMeshes.get(w.id);
      if (m && w.alive) m.material.color.setHex(0xa8a29a).multiplyScalar(0.55 + 0.45 * (w.hp / w.maxHp));
    }

    // 무한궤도 자국 (플레이어)
    const p = world.player;
    if (p.odo - lastMarkOdo > 2) lastMarkOdo = p.odo - 2;
    let placed = false;
    while (p.odo - lastMarkOdo > 0.5) {
      lastMarkOdo += 0.5;
      const back = (p.odo - lastMarkOdo) * Math.sign(p.speed || 1);
      const cx = p.x - Math.sin(p.yaw) * back, cz = p.z - Math.cos(p.yaw) * back;
      const hw = p.cfg.hull.w / 2 - 0.3;
      for (const side of [-1, 1]) {
        const x = cx + Math.cos(p.yaw) * hw * side, z = cz - Math.sin(p.yaw) * hw * side;
        tmpO.position.set(x, 0.02, z); tmpO.rotation.set(0, p.yaw, 0); tmpO.scale.set(1, 1, 1);
        tmpO.updateMatrix(); marks.setMatrixAt(markIdx, tmpO.matrix);
        markIdx = (markIdx + 1) % CONFIG.perf.trackMarks;
      }
      placed = true;
      if (Math.abs(p.speed) > 4 && Math.random() < 0.3)
        fx.spawnSmoke([cx - Math.sin(p.yaw) * 3, 0.4, cz - Math.cos(p.yaw) * 3], [0, 0.4, 0], 0.6, 1.3, 0xcdb68e);
    }
    if (placed) marks.instanceMatrix.needsUpdate = true;

    // 포탄
    let n = 0;
    for (const s of world.shells) {
      tmpO.position.set(...s.pos);
      tmpO.lookAt(s.pos[0] + s.vel[0], s.pos[1] + s.vel[1], s.pos[2] + s.vel[2]);
      tmpO.scale.set(1, 1, 1); tmpO.updateMatrix();
      shellInst.setMatrixAt(n++, tmpO.matrix);
    }
    shellInst.count = n; shellInst.instanceMatrix.needsUpdate = true;
    n = 0;
    for (const tr of world.tracers) {
      tmpO.position.set(...tr.pos);
      tmpO.lookAt(tr.pos[0] + tr.vel[0], tr.pos[1] + tr.vel[1], tr.pos[2] + tr.vel[2]);
      tmpO.updateMatrix();
      tracerInst.setMatrixAt(n++, tmpO.matrix);
    }
    tracerInst.count = n; tracerInst.instanceMatrix.needsUpdate = true;

    // 화염
    if (flashT > 0) {
      flashT -= dt;
      const k = Math.max(0, flashT / 0.08);
      flash.scale.setScalar(0.6 + (1 - k) * 1.8);
      flash.material.opacity = k;
      flashLight.intensity = 60 * k;
      if (flashT <= 0) { flash.visible = false; flashLight.intensity = 0; }
    }
    if (shake > 0) shake = Math.max(0, shake - dt);

    fx.update(dt, camera);

    // 그림자는 플레이어 주변만
    sun.target.position.set(p.x, 0, p.z);
    sun.position.set(p.x + SUN_OFF.x, SUN_OFF.y, p.z + SUN_OFF.z);
  }

  function render() { renderer.render(scene, camera); }

  // 조준경 시점일 때는 내 포탑 안쪽이 보이지 않게 숨김
  function setSightMode(on) {
    const v = tankViews.get(world.player.id);
    v.group.visible = !on;
  }

  return { renderer, scene, camera, updateCamera, onEvent, sync, render, setSightMode, resize, fx };
}

// ── 탱크 모델 (로우폴리 도형 — M4에서 Blender 모델로 교체) ──
function makeTankMesh(cfg, body, dark) {
  const g = new THREE.Group();
  const paint = [];
  const P = (hex, rough = 0.75) => {
    const m = new THREE.MeshStandardMaterial({ color: hex, roughness: rough, metalness: 0.25, flatShading: true });
    m.userData.base = hex; paint.push(m); return m;
  };
  const bodyMat = P(body), darkMat = P(dark);
  const trackMat = new THREE.MeshStandardMaterial({ color: 0x2a2724, roughness: 0.95 });
  const h = cfg.hull, tu = cfg.turret;
  const add = (parent, geo, mat, x, y, z) => {
    const m = new THREE.Mesh(geo, mat); m.position.set(x, y, z);
    m.castShadow = true; m.receiveShadow = true; parent.add(m); return m;
  };
  const innerW = h.w - 1.1;
  // 차체
  add(g, new THREE.BoxGeometry(innerW, h.h * 0.7, h.l * 0.86), bodyMat, 0, h.y + 0.1, -0.1);
  const glacis = add(g, new THREE.BoxGeometry(innerW, 0.16, 1.5), bodyMat, 0, h.y + 0.2, h.l * 0.4);
  glacis.rotation.x = 0.42;
  add(g, new THREE.BoxGeometry(h.w, 0.12, h.l * 0.92), darkMat, 0, h.y + 0.38, -0.05);
  // 궤도
  for (const s of [-1, 1]) add(g, new THREE.BoxGeometry(0.62, 0.95, h.l), trackMat, s * (h.w / 2 - 0.31), 0.5, 0);
  // 바퀴 (인스턴스 1회 그리기)
  const wheelGeo = new THREE.CylinderGeometry(0.38, 0.38, 0.2, 10).rotateZ(Math.PI / 2);
  const wheels = new THREE.InstancedMesh(wheelGeo, new THREE.MeshStandardMaterial({ color: 0x3d3a35, roughness: 0.8 }), 12);
  const o = new THREE.Object3D(); let k = 0;
  for (const s of [-1, 1]) for (let i = 0; i < 6; i++) {
    o.position.set(s * (h.w / 2 + 0.02), 0.42, -h.l / 2 + 0.7 + i * (h.l - 1.4) / 5);
    o.updateMatrix(); wheels.setMatrixAt(k++, o.matrix);
  }
  wheels.castShadow = true; g.add(wheels);

  // 포탑
  const turret = new THREE.Group();
  turret.position.set(0, tu.y, -tu.back);
  g.add(turret);
  const turretBody = new THREE.Group(); turret.add(turretBody);
  add(turretBody, new THREE.BoxGeometry(tu.w, tu.h, tu.l), bodyMat, 0, 0, 0);
  add(turretBody, new THREE.BoxGeometry(tu.w * 0.8, tu.h * 0.6, 0.7), darkMat, 0, -0.05, -tu.l / 2 - 0.3);
  add(turretBody, new THREE.CylinderGeometry(0.32, 0.36, 0.3, 10), darkMat, tu.w * 0.22, tu.h / 2 + 0.15, -tu.l * 0.15);
  // 포 (상하 회전 축)
  const gunPivot = new THREE.Group();
  gunPivot.position.set(0, 0, tu.l / 2 - 0.2);
  turret.add(gunPivot);
  add(gunPivot, new THREE.BoxGeometry(0.9, 0.55, 0.6), darkMat, 0, 0, 0.15);
  const barrelZ = cfg.gunLength / 2 + 0.3;
  const barrel = new THREE.Group(); barrel.position.z = barrelZ; gunPivot.add(barrel);
  add(barrel, new THREE.CylinderGeometry(0.11, 0.14, cfg.gunLength, 10).rotateX(Math.PI / 2), darkMat, 0, 0, 0);
  add(barrel, new THREE.CylinderGeometry(0.19, 0.19, 0.45, 10).rotateX(Math.PI / 2), darkMat, 0, 0, cfg.gunLength / 2 - 0.2);

  return { group: g, turret, turretBody, gunPivot, barrel, barrelZ, turretY: tu.y, paint, dead: false };
}

// ── 바닥 · 거리 표시 · 경계 ──
function buildGround(scene) {
  const c = document.createElement('canvas'); c.width = c.height = 256;
  const ctx = c.getContext('2d');
  const img = ctx.createImageData(256, 256);
  let s = 12345;
  const rnd = () => ((s = (s * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff);
  for (let i = 0; i < 256 * 256; i++) {
    const n = rnd() * 22 - 11;
    img.data[i * 4] = 201 + n; img.data[i * 4 + 1] = 176 + n; img.data[i * 4 + 2] = 132 + n * 0.8; img.data[i * 4 + 3] = 255;
  }
  ctx.putImageData(img, 0, 0);
  for (let i = 0; i < 70; i++) {
    ctx.fillStyle = `rgba(${rnd() < 0.5 ? '150,120,80' : '225,205,160'},${0.05 + rnd() * 0.08})`;
    ctx.beginPath(); ctx.arc(rnd() * 256, rnd() * 256, 8 + rnd() * 30, 0, Math.PI * 2); ctx.fill();
  }
  const tex = new THREE.CanvasTexture(c);
  tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(60, 60);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 4;
  const ground = new THREE.Mesh(new THREE.PlaneGeometry(900, 900).rotateX(-Math.PI / 2),
    new THREE.MeshStandardMaterial({ map: tex, roughness: 1 }));
  ground.receiveShadow = true;
  scene.add(ground);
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
  const mat = new THREE.MeshBasicMaterial({ color: 0xfff1d0, transparent: true, opacity: 0.45, depthWrite: false,
    polygonOffset: true, polygonOffsetFactor: -1 });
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

function buildBorder(scene) {
  const H = CONFIG.world.halfSize;
  const geo = new THREE.SphereGeometry(1, 10, 6);
  const mat = new THREE.MeshStandardMaterial({ color: 0xc2a679, roughness: 1, flatShading: true });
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
