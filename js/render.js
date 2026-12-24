// 화면 그리기 (Three.js) — 시뮬레이션 상태를 읽어서 그리기만 한다
import * as THREE from '../vendor/three/three.module.js';
import { CONFIG } from './config.js';
import { turretPivot, muzzlePos } from './sim/world.js';
import { DEG, dirFromYawPitch, clamp } from './sim/math.js';
import { makeVehicleMesh, addBossParts, makeDroneMesh, makePickupMesh, makeSquadMesh } from './models.js';
import { requestAllModels, onModelReady, makeModelVehicle, makeModelSubTurret, makeModelDrone, spinDroneRotors } from './modelassets.js';
import { turretPose } from './pose.js';
import { puffAtlas, treadTile } from './fxtex.js';
import { buildSky, buildGround, buildDunes, buildRocks, buildSkyline, buildWalls, buildDebris, buildWoods, buildScrub, lookFor, applyTile, setRelief, reliefState } from './scenery.js';

const SKY_COLOR = new THREE.Color(CONFIG.look.sky.horizon);      // 지평선·안개 색 (전장 모습에 따라 바뀐다)
const IS_TOUCH = typeof matchMedia !== 'undefined' && matchMedia('(pointer: coarse)').matches;

const MODEL_NAMES = CONFIG.look.models.names;

const PALETTE = {
  player: [0x5d6b3a, 0x46512b],
  ally: [0x6f8246, 0x54632f],
  target: [0xa08a60, 0x7d6a46],
  scout: [0x9aa7ae, 0x6e7a80],
  main: [0x838f98, 0x5d6870],
  heavy: [0x6a747c, 0x4a5258],
  atgun: [0x6f6c58, 0x4d4b3c],
  boss: [0x5a3f3a, 0x3a2a28],
  inf: [0x8d8f96, 0x55585e],
  allyInf: [0x5f7340, 0x3c4a28],
};

export function createRenderer(canvas, world) {
  // 폰도 계단 현상 없이 선명하게 그린다. 버거운 기기는 화질 조절기(js/quality.js)가 화소 배율을 낮춘다 → setRatio
  const QL = CONFIG.look.quality;
  const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, powerPreference: 'high-performance' });
  let ratio = Math.min(window.devicePixelRatio || 1, QL.ratio);
  renderer.setPixelRatio(ratio);
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.PCFShadowMap;
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 1.05;

  // 전술 시점(위에서 내려다보며 지휘)인가 · 전장 모습(사막 / 설원)
  const TAC = !!world.tactical, TC = CONFIG.tactics.camera, FX = CONFIG.look.fx;
  const look = lookFor(world.mission ? world.mission.theme : 'desert');
  const SKY = look.sky.horizon;
  SKY_COLOR.setHex(SKY);
  const scene = new THREE.Scene();
  scene.background = new THREE.Color(SKY);       // 하늘 그림을 그리기 전·못 그릴 때의 바탕색
  scene.fog = TAC ? new THREE.Fog(SKY, look.fog[0], look.fog[1]) : new THREE.Fog(SKY, world.mode === 'mission' ? 90 : 110, world.mode === 'mission' ? 300 : 360);

  const camera = new THREE.PerspectiveCamera(TAC ? TC.fov : CONFIG.camera.fov, 1, TAC ? 2 : 0.1, 900);

  scene.add(new THREE.HemisphereLight(look.hemi[0], look.hemi[1], look.hemi[2]));
  const sun = new THREE.DirectionalLight(look.sunColor, look.sunPower);
  sun.castShadow = true;
  const sm = TAC ? (IS_TOUCH ? 1536 : 2048) : IS_TOUCH ? 1024 : 2048;
  sun.shadow.mapSize.set(sm, sm);
  const sc = sun.shadow.camera, sb = TAC ? 105 : 55;     // 전술 시점은 넓게 보므로 그림자 범위도 넓다
  sc.left = -sb; sc.right = sb; sc.top = sb; sc.bottom = -sb; sc.near = 1; sc.far = 320;
  sun.shadow.bias = -0.0006;
  sun.shadow.normalBias = TAC ? 0.12 : 0.04;
  scene.add(sun, sun.target);
  const SUN_OFF = new THREE.Vector3(...look.sun);
  const view = { x: world.player.x, z: world.player.z, dist: TC.dist };     // 전술 시점: 화면 가운데가 보는 땅 · 카메라 거리

  const aniso = Math.min(IS_TOUCH ? 4 : 8, renderer.capabilities.getMaxAnisotropy());
  requestAllModels();        // 탱크·배경 모델을 배경에서 받기 시작 (받는 대로 바뀐다)
  buildSky(scene, SUN_OFF, look.sky);
  if (QL.reflect > 0 && scene.background && scene.background.isTexture) {
    // 하늘 그림을 주변 빛으로도 쓴다: 탱크의 쇠 표면에 하늘빛이 비쳐 덩어리감이 산다 (시작할 때 한 번만 계산)
    try {
      const pm = new THREE.PMREMGenerator(renderer);
      scene.environment = pm.fromEquirectangular(scene.background).texture;
      scene.environmentIntensity = QL.reflect;
      pm.dispose();
    } catch (e) { scene.environment = null; }
  }
  buildGround(scene, aniso, look);
  if (world.mode === 'range') buildRangeMarks(scene);
  else buildRoads(scene, world.roads, aniso, look.road);
  buildSkyline(scene, world.half - CONFIG.world.mapHalf);
  buildDunes(scene, world.half, aniso, look);
  buildDebris(scene, world, look);
  buildScrub(scene, world, look);
  buildWoods(scene, world.woods, look, world.roads);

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

  buildRocks(scene, world.rocks);

  // ── 탱크 · 대전차포 · 드론 · 보급 상자 (생기고 사라짐) ──
  const views = new Map();       // 탱크 id → view
  const droneViews = new Map();
  const pickupViews = new Map();

  function viewFor(t) {
    let v = views.get(t.id);
    if (!v) {
      const squad = !!t.cfg.soft;
      const key = squad ? (t.team === 'player' ? 'allyInf' : 'inf') : t.kind === 'player' ? 'player' : t.kind === 'ally' ? 'ally' : t.kind === 'target' ? 'target' : t.enemyType;
      // 생김새: 내 탱크는 고른 차종, 아군·적은 빌려 쓰는 차체 종류 (표적은 중형)
      const style = t.kind === 'player' ? world.tankKey : t.kind === 'ally' ? t.adef.body : t.def ? t.def.body : 'medium';
      // 실사풍 모델이 준비됐으면 그것으로, 아니면 코드 조립 모델로 (준비되는 대로 바꿔 그린다)
      const model = MODEL_NAMES.includes(style) ? style : null;
      v = squad ? makeSquadMesh(t.cfg, PALETTE[key]) : (model && makeModelVehicle(model, t.cfg, key)) || makeVehicleMesh(t.cfg, PALETTE[key] || PALETTE.main, style);
      if (model && !v.model) v.waiting = model;
      v.group.rotation.order = 'YXZ';          // 방향(Y)을 먼저 돌리고 그 위에서 앞뒤·좌우로 기울인다
      v.tilt = { x: 0, z: 0, vx: 0, vz: 0 };
      v.odo = t.odo;
      scene.add(v.group);
      views.set(t.id, v);
      if (t.enemyType === 'atgun') {
        const laser = new THREE.Mesh(new THREE.CylinderGeometry(0.035, 0.035, 1, 5).rotateX(Math.PI / 2).translate(0, 0, 0.5),
          new THREE.MeshBasicMaterial({ color: 0xff2a1a, transparent: true, opacity: 0.8, depthWrite: false }));
        laser.visible = false; scene.add(laser); v.laser = laser;
      }
      if (t.subs) addBossParts(v, t.cfg, PALETTE.boss, v.model ? makeModelSubTurret : null);
    }
    return v;
  }

  // 차량 그림 하나를 지운다 (다음 sync 에서 다시 만들어진다). 여러 탱크가 같이 쓰는 모델 도형은 남긴다
  function dropView(id) {
    const v = views.get(id);
    if (!v) return;
    scene.remove(v.group);
    if (v.laser) scene.remove(v.laser);
    v.group.traverse((o) => { if (o.geometry && !o.geometry.userData.shared) o.geometry.dispose(); });
    for (const [m] of v.tints || [[v.mat]]) m.dispose();
    views.delete(id);
  }
  onModelReady((name) => { for (const [id, v] of views) if (v.waiting === name) dropView(id); });
  // 드론 그림 하나를 지운다. 드론끼리 같이 쓰는 도형·재질(실사풍 모델)은 남긴다
  function dropDrone(id, v) {
    scene.remove(v.group);
    v.group.traverse((o) => {
      if (o.geometry && !o.geometry.userData.shared) o.geometry.dispose();
      if (o.material && !o.material.userData.shared) o.material.dispose();
    });
    droneViews.delete(id);
  }
  // 드론 모델이 늦게 도착하면 떠 있는 코드 조립 드론을 지워 다음 프레임에 실사풍으로 다시 만든다
  onModelReady((name) => { if (name === CONFIG.look.models.drone.name) for (const [id, v] of droneViews) if (!v.model) dropDrone(id, v); });

  // ── 포탄 · 예광탄 ──
  const shellInst = new THREE.InstancedMesh(new THREE.CylinderGeometry(0.09, 0.09, 1.8, 6).rotateX(Math.PI / 2),
    new THREE.MeshBasicMaterial({ color: TAC ? 0xffffff : 0xffe3a0, fog: !TAC }), CONFIG.shell.maxCount);
  shellInst.frustumCulled = false;
  const cShellMine = new THREE.Color(FX.shell.mine), cShellEnemy = new THREE.Color(FX.shell.enemy);
  if (TAC) shellInst.setColorAt(0, cShellMine);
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

  const fx = new Particles(scene, CONFIG.perf.maxParticles, look.fire === 'solid');

  // ── 미션 표시: 기지(고리·빛기둥·깃발) · 정찰 범위 · 집중 사격 표시 ──
  const LM = CONFIG.look.mission;
  const cEnemy = new THREE.Color(LM.enemyColor), cOwn = new THREE.Color(LM.ownColor);
  let base = null, recon = null, focusMark = null;
  const flat = (inner, outer, color, opacity) => {
    const m = new THREE.Mesh(new THREE.RingGeometry(inner, outer, 64).rotateX(-Math.PI / 2),
      new THREE.MeshBasicMaterial({ color, transparent: true, opacity, depthWrite: false, side: THREE.DoubleSide, polygonOffset: true, polygonOffsetFactor: -3 }));
    m.position.y = 0.06;
    return m;
  };
  if (world.mission && world.mission.base) {
    const b = world.mission.base;
    const ring = flat(b.r - LM.ringWidth, b.r, LM.enemyColor, 0.85);
    ring.position.set(b.x, 0.06, b.z);
    // 점령 게이지: 가운데에서 바깥으로 차오르는 원판
    const fill = new THREE.Mesh(new THREE.CircleGeometry(b.r - LM.ringWidth, 48).rotateX(-Math.PI / 2),
      new THREE.MeshBasicMaterial({ color: LM.ownColor, transparent: true, opacity: 0.2, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -2 }));
    fill.position.set(b.x, 0.05, b.z); fill.visible = false;
    const beam = new THREE.Mesh(new THREE.CylinderGeometry(LM.beamRadius, LM.beamRadius * 1.6, LM.beamHeight, 10, 1, true).translate(0, LM.beamHeight / 2, 0),
      new THREE.MeshBasicMaterial({ color: LM.enemyColor, transparent: true, opacity: LM.beamOpacity, blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide, fog: false }));
    beam.position.set(b.x, 0, b.z);
    const pole = new THREE.Mesh(new THREE.CylinderGeometry(0.12, 0.16, LM.poleHeight, 6).translate(0, LM.poleHeight / 2, 0), new THREE.MeshStandardMaterial({ color: 0x4a4640, roughness: 0.8 }));
    pole.position.set(b.x, 0, b.z); pole.castShadow = true;
    const flag = new THREE.Mesh(new THREE.PlaneGeometry(LM.flag[0], LM.flag[1]).translate(LM.flag[0] / 2 + 0.12, 0, 0),
      new THREE.MeshBasicMaterial({ color: LM.enemyColor, side: THREE.DoubleSide }));
    flag.position.set(b.x, LM.poleHeight - LM.flag[1] / 2 - 0.2, b.z);
    scene.add(ring, fill, beam, pole, flag);
    base = { ring, fill, beam, flag, col: new THREE.Color(), shown: -1 };
  }
  if (world.mission) {
    recon = flat(0.94, 1, LM.reconColor, LM.reconOpacity);        // 반지름 1 → 실제 반지름으로 늘린다
    recon.visible = false; scene.add(recon);
    focusMark = new THREE.Mesh(new THREE.ConeGeometry(LM.focusSize * 0.5, LM.focusSize, 4).rotateX(Math.PI),
      new THREE.MeshBasicMaterial({ color: LM.focusColor, transparent: true, opacity: 0.9, depthTest: false, fog: false }));
    focusMark.visible = false; focusMark.renderOrder = 5; scene.add(focusMark);
  }
  let reconT = 0;

  // ── 전술 시점 표시: 선택한 부대 밑의 고리 · 명령 표시(이동 = 초록 고리, 공격 = 빨간 고리가 오므라든다) ──
  const LT = CONFIG.look.tactics;
  const selGeo = new THREE.RingGeometry(1 - LT.selWidth, 1, 40).rotateX(-Math.PI / 2);
  const selRings = [];
  let selected = new Set();
  for (let i = 0; i < CONFIG.missions.maxAllies + 1; i++) {
    const m = new THREE.Mesh(selGeo, new THREE.MeshBasicMaterial({ color: LT.selColor, transparent: true, opacity: 0.9, depthWrite: false, depthTest: false, fog: false }));
    m.visible = false; m.renderOrder = 4; scene.add(m); selRings.push(m);
  }
  const orderMarks = [];
  for (let i = 0; i < 3; i++) {
    const m = new THREE.Mesh(selGeo, new THREE.MeshBasicMaterial({ color: LT.moveColor, transparent: true, opacity: 0, depthWrite: false, depthTest: false, fog: false }));
    m.visible = false; m.renderOrder = 4; scene.add(m); orderMarks.push({ m, t: 0 });
  }
  let orderIdx = 0;
  function markOrder(kind, pos) {
    const o = orderMarks[orderIdx]; orderIdx = (orderIdx + 1) % orderMarks.length;
    o.t = LT.markTime; o.m.material.color.setHex(kind === 'attack' ? LT.attackColor : LT.moveColor);
    o.m.position.set(pos[0], 0.3, pos[2]); o.m.visible = true;
  }

  // ── 땅에 남는 자국: 포탄이 떨어진 자리(흙) · 격파된 자리(그을음). 오래된 것부터 덮어쓴다 ──
  const decalTex = (() => {
    const cv = document.createElement('canvas'); cv.width = cv.height = 64;
    const cx = cv.getContext('2d'), g = cx.createRadialGradient(32, 32, 2, 32, 32, 32);
    g.addColorStop(0, 'rgba(255,255,255,1)'); g.addColorStop(0.4, 'rgba(255,255,255,.75)'); g.addColorStop(0.75, 'rgba(255,255,255,.25)'); g.addColorStop(1, 'rgba(255,255,255,0)');
    cx.fillStyle = g; cx.fillRect(0, 0, 64, 64);
    return new THREE.CanvasTexture(cv);
  })();
  const decals = new THREE.InstancedMesh(new THREE.PlaneGeometry(1, 1).rotateX(-Math.PI / 2),
    new THREE.MeshBasicMaterial({ map: decalTex, transparent: true, opacity: 0.85, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -4 }), FX.decals);
  decals.frustumCulled = false;
  for (let i = 0; i < FX.decals; i++) { decals.setMatrixAt(i, hideM); decals.setColorAt(i, SKY_COLOR); }
  scene.add(decals);
  let decalIdx = 0;
  const cDecal = new THREE.Color();
  function decal(x, z, size, hex) {
    tmpO.position.set(x, 0.045 + decalIdx * 0.0004, z); tmpO.rotation.set(0, Math.random() * 6.28, 0); tmpO.scale.set(size, 1, size * (0.8 + Math.random() * 0.4));
    tmpO.updateMatrix(); decals.setMatrixAt(decalIdx, tmpO.matrix); decals.setColorAt(decalIdx, cDecal.setHex(hex));
    decals.instanceMatrix.needsUpdate = true; decals.instanceColor.needsUpdate = true;
    decalIdx = (decalIdx + 1) % FX.decals;
    tmpO.rotation.set(0, 0, 0);
  }
  // ── 격파 연출: 위로 뿜는 불기둥(잠깐) · 잔해에서 오래 피어오르는 검은 연기 기둥 ──
  const jets = [], columns = [];

  // ── 폭발 충격파 고리 (땅 위로 퍼지며 사라진다) ──
  const SW = CONFIG.feel.shockwave;
  const shockGeo = new THREE.RingGeometry(0.86, 1, 40).rotateX(-Math.PI / 2);
  const shocks = [];
  for (let i = 0; i < SW.count; i++) {
    const m = new THREE.Mesh(shockGeo, new THREE.MeshBasicMaterial({ color: LM.shockColor, transparent: true, opacity: 0, blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide }));
    m.visible = false; scene.add(m);
    shocks.push({ m, t: 0, r: 1 });
  }
  let shockIdx = 0;
  function shockwave(pos, radius) {
    const s = shocks[shockIdx]; shockIdx = (shockIdx + 1) % shocks.length;
    s.t = SW.time; s.r = radius;
    s.m.position.set(pos[0], Math.max(0.12, Math.min(pos[1], 1.2)), pos[2]);
    s.m.scale.setScalar(0.5); s.m.visible = true;
  }

  // ── 무한궤도 자국: 궤도 마디가 눌린 가로줄 홈 + 양옆으로 밀려난 둔덕. 오래된 자국부터 옅어지며 사라진다 ──
  const TK = FX.tread, TR = { ...FX.trail, ...look.trail }, MARKS = CONFIG.perf.trackMarks;
  const markGeo = new THREE.PlaneGeometry(TK.width, TK.step).rotateX(-Math.PI / 2);
  const markAlpha = new THREE.InstancedBufferAttribute(new Float32Array(MARKS), 1);
  markAlpha.setUsage(THREE.DynamicDrawUsage);
  markGeo.setAttribute('instAlpha', markAlpha);
  const marks = new THREE.InstancedMesh(markGeo, treadMaterial(look, aniso), MARKS);
  marks.frustumCulled = false;
  for (let i = 0; i < MARKS; i++) marks.setMatrixAt(i, hideM);
  scene.add(marks);
  let markCount = 0;         // 지금까지 찍은 자국 수 (오래된 순서를 안다)
  // 길 위인가 (비스듬한 길 포함): 아스팔트에는 자국이 남지 않고 먼지도 덜 난다
  const onRoad = (x, z) => world.roads.some(([rx, rz, w, l, yaw = 0]) => {
    const dx = x - rx, dz = z - rz, cs = Math.cos(yaw), sn = Math.sin(yaw);
    return Math.abs(dx * cs - dz * sn) < w / 2 && Math.abs(dx * sn + dz * cs) < l / 2;
  });
  // 자국 한 쌍(왼쪽·오른쪽 궤도)을 찍는다
  function stampPair(cx, cz, yaw, hw) {
    if (onRoad(cx, cz)) return false;
    for (const side of [-1, 1]) {
      tmpO.position.set(cx + Math.cos(yaw) * hw * side, 0.02, cz - Math.sin(yaw) * hw * side);
      tmpO.rotation.set(0, yaw, 0); tmpO.scale.set(1, 1, 1);
      tmpO.updateMatrix(); marks.setMatrixAt(markIdx, tmpO.matrix);
      markIdx = (markIdx + 1) % MARKS; markCount++;
    }
    tmpO.rotation.set(0, 0, 0);
    return true;
  }
  // 자국의 짙기: 가장 오래된 fade 구간이 점점 옅어진다 (자국이 다 찼을 때만 — 그 전에는 모두 또렷하다)
  function fadeMarks() {
    const span = Math.max(1, Math.floor(MARKS * TK.fade)), full = markCount >= MARKS;
    for (let i = 0; i < MARKS; i++) {
      const age = (markIdx - 1 - i + MARKS) % MARKS;                 // 0 = 방금 찍은 것
      markAlpha.array[i] = age >= markCount ? 0 : full ? Math.min(1, (MARKS - age) / span) : 1;
    }
    markAlpha.needsUpdate = true;
  }
  let markIdx = 0, lastMarkOdo = 0;

  // ── 포구 화염 (여러 대가 같이 쏴도 보이게 몇 개를 돌려 쓴다. 빛은 하나) ──
  const flashLight = new THREE.PointLight(0xffb060, 0, TAC ? 60 : 30, 2);
  const flashGeo = new THREE.SphereGeometry(0.6, 10, 8);
  const flashes = [];
  for (let i = 0; i < FX.flashes; i++) {
    const m = new THREE.Mesh(flashGeo, new THREE.MeshBasicMaterial({ color: 0xffc070, transparent: true, blending: THREE.AdditiveBlending, depthWrite: false, fog: false }));
    m.visible = false; scene.add(m); flashes.push({ m, t: 0, big: 1 });
  }
  scene.add(flashLight);
  let flashIdx = 0, lightT = 0;
  function muzzleFlash(pos, big, power) {
    const f = flashes[flashIdx]; flashIdx = (flashIdx + 1) % flashes.length;
    f.m.position.set(pos[0], pos[1], pos[2]); f.m.visible = true; f.t = 0.09; f.big = big;
    flashLight.position.set(pos[0], pos[1] + (TAC ? 2 : 0), pos[2]); flashLight.intensity = power; lightT = 0.09;
  }

  let shake = 0, shakeAmp = 0;
  const shakeOff = new THREE.Vector3();

  function resize() {
    const w = canvas.clientWidth, h = canvas.clientHeight;
    renderer.setSize(w, h, false);
    camera.aspect = w / h; camera.updateProjectionMatrix();
  }
  resize();
  window.addEventListener('resize', resize);
  function setRatio(r) { ratio = r; renderer.setPixelRatio(r); resize(); }

  // ── 카메라: 전술 시점 — 남쪽 하늘에서 북쪽을 비스듬히 내려다본다 (화면 위 = 적진, 화면 오른쪽 = −x) ──
  function updateTactical(cam) {
    view.x = cam.x; view.z = cam.z; view.dist = cam.dist;
    const pit = TC.pitch * DEG;
    camera.position.set(cam.x, Math.sin(pit) * cam.dist, cam.z - Math.cos(pit) * cam.dist);
    camera.lookAt(cam.x, 0, cam.z);
    if (shake > 0) {
      shakeOff.set(Math.random() - 0.5, Math.random() - 0.5, Math.random() - 0.5).multiplyScalar(shakeAmp * (shake / CONFIG.feel.shakeDuration) * cam.dist / 14);
      camera.position.add(shakeOff);
    }
    camera.updateMatrixWorld();
  }
  // 화면의 한 점(px) 아래의 땅 [x, 0, z] (하늘을 눌렀으면 null)
  const ndc = new THREE.Vector3(), rayDir = new THREE.Vector3();
  function groundAt(cx, cy) {
    const r = canvas.getBoundingClientRect();
    ndc.set(((cx - r.left) / r.width) * 2 - 1, -((cy - r.top) / r.height) * 2 + 1, 0.5).unproject(camera);
    rayDir.copy(ndc).sub(camera.position).normalize();
    if (rayDir.y > -0.02) return null;
    const k = -camera.position.y / rayDir.y;
    return [camera.position.x + rayDir.x * k, 0, camera.position.z + rayDir.z * k];
  }
  function setSelection(ids) { selected = new Set(ids); }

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
    // 전술 시점에서는 화면 가운데에서 얼마나 먼가로 흔들림을 정한다
    const near = ev.pos ? (TAC ? Math.hypot(ev.pos[0] - view.x, ev.pos[2] - view.z) * 30 / view.dist : Math.hypot(ev.pos[0] - p.x, ev.pos[2] - p.z)) : 0;
    switch (ev.type) {
      case 'fire': {
        if (TAC) {
          // 멀리서 보므로 화염은 크게, 입자는 적게 (여러 대가 같이 쏜다)
          muzzleFlash(ev.pos, 2.4, 260);
          rock(ev.id, ev.dir[0], ev.dir[2], CONFIG.feel.hullKick * (ev.sub != null ? 0.3 : 1));
          for (let i = 0; i < 4; i++) fx.spawnFire(ev.pos, ev.dir, 8 + Math.random() * 10, 0.5, 0.45);
          for (let i = 0; i < 3; i++) fx.spawnSmoke(ev.pos, [ev.dir[0] * 5, 1, ev.dir[2] * 5], 1.5, 2.0, look.dust);
          break;
        }
        muzzleFlash(ev.pos, 1, ev.player ? 60 : 30);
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
        if (TAC && ev.kind === 'ground') {
          // 빗나간 포탄: 눈·흙이 높이 솟고 땅에 자국이 남는다
          const B = FX.burst;
          for (let i = 0; i < B.debris; i++) fx.spawnDebris(ev.pos, B.height, i % 3 ? look.dust : look.dirt);
          for (let i = 0; i < B.plume; i++) fx.spawnSmoke([ev.pos[0], 0.6 + i * 0.5, ev.pos[2]], [0, 2.5 + i * 1.2, 0], B.size, 2.2, i % 2 ? look.dust : look.dirt);
          decal(ev.pos[0], ev.pos[2], FX.crater * (0.7 + Math.random() * 0.6), look.dirt);
          break;
        }
        const col = ev.kind === 'ground' ? look.dust : ev.kind === 'wall' ? 0xb09474 : ev.kind === 'crate' ? 0x8a5f35 : 0x857563;
        for (let i = 0; i < 12; i++) fx.spawnDebris(ev.pos, 7, col);
        for (let i = 0; i < 7; i++) fx.spawnSmoke(ev.pos, [0, 2.5, 0], 1.2, 2.4, col);
        for (let i = 0; i < 5; i++) fx.spawnSpark(ev.pos, 8);
        break;
      }
      case 'explosion':
        if (near < 25) kick(0.3);
        shockwave(ev.pos, SW.radius);
        for (let i = 0; i < 24; i++) fx.spawnFire(ev.pos, null, 9, 0.45, 1.3);
        for (let i = 0; i < 12; i++) fx.spawnSmoke(ev.pos, [0, 4, 0], 1.8, 3.2, 0x4d4640);
        break;
      case 'destroyed':
        if (ev.soft) {
          // 보병 분대: 흙먼지만 (불덩이·잔해 없음)
          for (let i = 0; i < 6; i++) fx.spawnSmoke(ev.pos, [0, 1.5, 0], 1.4, 1.8, look.dust);
          break;
        }
        if (TAC) {
          // 큰 불덩이가 솟고(버섯 모양), 불기둥이 잠깐 뿜고, 검은 연기 기둥이 오래 남는다
          const F = FX.fireball, x = ev.pos[0], z = ev.pos[2];
          if (near < 45) kick(0.5);
          shockwave(ev.pos, SW.killRadius);
          muzzleFlash([x, 2.5, z], 6, 900);
          for (let i = 0; i < F.count; i++) {
            const up = i < F.count / 2;        // 절반은 옆으로 퍼지고 절반은 위로 솟는다
            fx.fire.spawn([x + rs(1.2), 1 + Math.random() * 1.5, z + rs(1.2)], up ? [rs(2), F.rise * (0.7 + Math.random() * 0.8), rs(2)] : [rs(7), 1 + Math.random() * 2, rs(7)],
              F.size * (0.7 + Math.random() * 0.7), F.life * (0.6 + Math.random() * 0.6), i % 3 ? 0xff8a2c : 0xffc46a, { drag: 1.6, grav: -1.5, grow: 1.5 });
          }
          // 흰 섬광 덩이: 터지는 순간 가운데가 하얗게 탄다
          for (let i = 0; i < FX.core.count; i++) fx.fire.spawn([x + rs(0.6), 1.6 + Math.random(), z + rs(0.6)], [rs(1), 1.5, rs(1)], FX.core.size * (0.8 + Math.random() * 0.4), FX.core.life * (0.8 + Math.random() * 0.4), 0xfff0c8, { drag: 2, grav: 0, grow: 1.1 });
          // 흙먼지 고리: 폭풍이 땅을 따라 둥글게 퍼진다
          for (let i = 0; i < FX.dustRing.count; i++) {
            const a = (i / FX.dustRing.count) * Math.PI * 2 + rs(0.25), cs = Math.cos(a), sn = Math.sin(a);
            fx.smoke.spawn([x + cs * 1.8, 0.7, z + sn * 1.8], [cs * FX.dustRing.speed, 0.6 + Math.random(), sn * FX.dustRing.speed], FX.dustRing.size * (0.8 + Math.random() * 0.5), FX.dustRing.life * (0.8 + Math.random() * 0.4), i % 3 ? look.dust : look.dirt,
              { drag: 2.8, grav: 0, grow: 2.2, fade: 0.3, dense: 0.5 });
          }
          // 불티: 높이 튀어 올랐다가 떨어진다
          for (let i = 0; i < FX.embers; i++) {
            const v = rv(13); v[1] = 7 + Math.random() * 9;
            fx.fire.spawn([x + rs(1), 2, z + rs(1)], v, 0.45 + Math.random() * 0.3, 0.9 + Math.random() * 0.9, i % 2 ? 0xffb85a : 0xff8a3a, { drag: 0.5, grav: 13, grow: 0 });
          }
          for (let i = 0; i < 14; i++) fx.spawnDebris(ev.pos, 16, i % 2 ? 0x2a2622 : look.dirt);
          for (let i = 0; i < 6; i++) fx.smoke.spawn([x + rs(1.5), 2 + i * 1.2, z + rs(1.5)], [rs(1.5), 5 + Math.random() * 3, rs(1.5)], 4.5 + Math.random() * 2, 3 + Math.random() * 1.5, 0x161413, { drag: 0.6, grav: 0, grow: 1.6, fade: 0.2, dense: 0.9 });
          jets.push({ x, z, t: FX.jet.time, acc: 0 });
          columns.push({ id: ev.id, x, z, t: FX.column.time, acc: 0 });
          if (columns.length > FX.column.max) columns.shift();
          decal(x, z, FX.wreckScorch, 0x1a1715);
          break;
        }
        if (ev.byPlayer && ev.id !== p.id) kick(CONFIG.feel.shakeKill);
        else if (near < 40) kick(0.25);
        shockwave(ev.pos, SW.killRadius);
        for (let i = 0; i < 36; i++) fx.spawnFire(ev.pos, null, 10, 0.6, 1.6);
        for (let i = 0; i < 18; i++) fx.spawnDebris(ev.pos, 12, 0x3b3530);
        if (ev.enemyType === 'boss') {
          kick(0.7);
          for (let i = 0; i < 40; i++) fx.spawnFire([ev.pos[0] + rs(4), ev.pos[1] + Math.random() * 2, ev.pos[2] + rs(4)], null, 14, 0.9, 2.2);
          for (let i = 0; i < 20; i++) fx.spawnSmoke(ev.pos, [0, 5, 0], 3, 4, 0x2e2a27);
        }
        break;
      case 'droneDown': case 'droneBoom':
        if (TAC && ev.type === 'droneBoom') { muzzleFlash(ev.pos, 3.5, 500); decal(ev.pos[0], ev.pos[2], FX.crater * 1.4, 0x2a2420); shockwave(ev.pos, SW.radius); }
        for (let i = 0; i < (ev.type === 'droneBoom' ? 30 : 14); i++) fx.spawnFire(ev.pos, null, 8, TAC ? 0.9 : 0.4, 1.0);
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
      case 'spawn': case 'allySpawn':
        for (let i = 0; i < 6; i++) fx.spawnSmoke(ev.pos, [0, 1, 0], 1.4, 1.8, 0xcdb68e);
        break;
      case 'reconOn':
        if (recon) { recon.position.set(ev.pos[0], 0.07, ev.pos[2]); recon.scale.setScalar(ev.radius); recon.visible = true; reconT = ev.time; }
        break;
      case 'reconOff': if (recon) { recon.visible = false; reconT = 0; } break;
      case 'support': shockwave(ev.pos, SW.radius); if (TAC) markOrder('move', ev.pos); break;
      case 'unitOrder': if (ev.pos) markOrder(ev.kind, ev.pos); break;
      case 'captured':
        for (let i = 0; i < 30; i++) fx.spawnSpark([ev.pos[0] + rs(6), 1 + Math.random() * 6, ev.pos[2] + rs(6)], 9, 0x8dff9a);
        break;
      case 'pickup':
        for (let i = 0; i < 14; i++) fx.spawnSpark(ev.pos, 6, ev.kind === 'repair' ? 0x8dff9a : 0xffe070);
        break;
      case 'tankSwap': {
        // 내 탱크 모양을 새 탱크로 다시 만든다 (다음 sync 에서 생성)
        dropView(p.id);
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
    let ringN = 0;
    for (const t of [world.player, ...world.allies, ...world.targets, ...world.enemies]) {
      seen.add(t.id);
      const v = viewFor(t);
      v.group.position.set(t.x, 0, t.z);
      v.group.rotation.y = t.yaw;
      // 전술 시점: 적은 발견됐을 때만 보인다 (잔해는 늘 보인다)
      if (TAC) v.group.visible = t.team !== 'enemy' || !t.alive || t.spot > 0;
      if (TAC && t.alive && selected.has(t.id) && ringN < selRings.length) {
        const r = selRings[ringN++];
        r.position.set(t.x, 0.25, t.z); r.scale.setScalar(Math.max(t.cfg.hull.w, t.cfg.hull.l) * 0.62 + 0.8); r.visible = true;
        r.material.color.setHex(t.cover && !(t.revealT > 0) ? LT.hiddenColor : LT.selColor);      // 숲에 숨어 있으면 파란 고리
      }
      if (v.squad) {
        // 보병 분대: 체력만큼 사람이 남는다. 쏘는 쪽을 바라본다
        const left = t.alive ? Math.max(1, Math.ceil(clamp(t.hp / t.maxHp, 0, 1) * v.men.length)) : 0;
        v.men.forEach((m, i) => { m.visible = i < left; m.rotation.y = t.turretYaw - t.yaw; });
        v.dead = !t.alive;
        continue;
      }
      if (TAC && t.alive && t.cfg.maxSpeed > 0 && v.group.visible) trackMarks(t, v);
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
        const soot = v.model ? CONFIG.look.models.wreck : 0x2a2622;      // 그림이 입혀진 모델은 원래 어두워서 덜 어둡게 곱한다
        for (const [m, c] of v.tints || [[v.mat, 0xffffff]]) m.color.setHex(dead ? soot : c);
      }
      // 포탑 자세는 매 프레임 계산한 값 그대로 (살아 있으면 제자리 — 되살아난 표적에 격파 때 기울기가 남지 않게)
      const pose = turretPose(t);
      v.turret.position.y = v.turretY + pose.y;
      v.turret.rotation.x = pose.rx;
      v.turret.rotation.z = pose.rz;
      if (dead && !TAC) {
        const age = t.wreckAge ?? 0;
        if (age < 8 || t.kind === 'target') {
          if (Math.random() < dt * 10) fx.spawnSmoke([t.x, 2, t.z], [(Math.random() - 0.5), 3, (Math.random() - 0.5)], 2.2, 3.5, 0x2e2a27);
          if (Math.random() < dt * 6) fx.spawnFire([t.x, 1.6, t.z], [0, 1, 0], 2, 0.5, 0.8);
        }
      }
      if (v.laser) {
        const warn = t.alive && t.ai && t.ai.warn > 0 && v.group.visible;
        v.laser.visible = warn;
        if (warn) {
          const m = muzzlePos(t);
          const aim = t.ai.target || p;              // 겨누고 있는 상대 (나 또는 아군)
          const tx = aim.x, ty = aim.cfg.hull.y + 0.3, tz = aim.z;
          const len = Math.hypot(tx - m[0], ty - m[1], tz - m[2]);
          v.laser.position.set(m[0], m[1], m[2]);
          v.laser.lookAt(tx, ty, tz);
          v.laser.scale.set(1, 1, len);
          v.laser.material.opacity = 0.45 + 0.45 * Math.abs(Math.sin(performance.now() / 60));
        }
      }
    }
    for (const [id, v] of views) {
      if (!seen.has(id)) dropView(id);
    }
    for (let i = ringN; i < selRings.length; i++) selRings[i].visible = false;
    for (const o of orderMarks) {
      if (o.t <= 0) continue;
      o.t -= dt;
      const k = Math.max(0, o.t / LT.markTime);
      o.m.scale.setScalar(2 + k * 5); o.m.material.opacity = Math.min(1, k * 2);
      if (o.t <= 0) o.m.visible = false;
    }
    // 불기둥 · 연기 기둥
    for (let i = jets.length - 1; i >= 0; i--) {
      const j = jets[i], J = FX.jet;
      j.t -= dt; j.acc += dt * J.rate * Math.min(1, j.t / J.time + 0.3);
      while (j.acc >= 1) {
        j.acc -= 1;
        fx.fire.spawn([j.x + rs(0.5), 2.2, j.z + rs(0.5)], [rs(1.5), J.speed * (0.6 + Math.random() * 0.6), rs(1.5)], J.size * (0.7 + Math.random() * 0.6), 0.5 + Math.random() * 0.3, Math.random() < 0.5 ? 0xffb347 : 0xff7a22, { drag: 2.2, grav: 0, grow: 1.2 });
      }
      if (j.t <= 0) jets.splice(i, 1);
    }
    for (let i = columns.length - 1; i >= 0; i--) {
      const c = columns[i], C = FX.column;
      c.t -= dt; c.acc += dt * C.rate * Math.min(1, c.t / 8);          // 꺼져 갈수록 연기가 줄어든다
      while (c.acc >= 1) {
        c.acc -= 1;
        fx.smoke.spawn([c.x + rs(0.8), 2.4, c.z + rs(0.8)], [C.wind[0] + rs(0.5), C.rise * (0.8 + Math.random() * 0.4), C.wind[1] + rs(0.5)], C.size * (0.7 + Math.random() * 0.6), C.life * (0.8 + Math.random() * 0.4), 0x121110, { drag: 0.25, grav: 0, grow: 2.2, fade: 0.25, dense: 0.95 });
        if (c.t > C.time * 0.5 && Math.random() < 0.6) fx.spawnFire([c.x + rs(1), 1.8, c.z + rs(1)], [0, 1, 0], 3, 1.0, 0.7);
      }
      if (c.t <= 0) columns.splice(i, 1);
    }

    // 드론
    seen.clear();
    for (const d of world.drones) {
      seen.add(d.id);
      let v = droneViews.get(d.id);
      if (!v) { v = makeModelDrone() || makeDroneMesh(); scene.add(v.group); droneViews.set(d.id, v); }
      v.group.position.set(d.x, d.y + Math.sin(performance.now() / 180 + d.id) * 0.08, d.z);
      v.group.rotation.y = d.yaw;
      if (!v.model) v.rotors.rotation.y += dt * 40;      // 실사풍 드론의 프로펠러는 아래 spinDroneRotors 가 한꺼번에 돌린다
      const armed = d.fuse >= 0;
      v.light.material.color.setHex(armed && Math.floor(performance.now() / 70) % 2 ? 0xffffff : d.team === 'player' ? LM.allyDrone : LM.enemyDrone);
      v.light.scale.setScalar(armed ? 1.8 : 1);
    }
    spinDroneRotors(dt);
    for (const [id, v] of droneViews) if (!seen.has(id)) { dropDrone(id, v); }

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

    // 무한궤도 자국 (직접 조종할 때: 내 탱크만. 전술 시점에서는 위의 trackMarks 가 보이는 전차 모두에 남긴다)
    if (TAC) lastMarkOdo = p.odo;
    else if (p.odo - lastMarkOdo > 2) lastMarkOdo = p.odo - 2;
    let placed = marksDirty;
    marksDirty = false;
    while (p.odo - lastMarkOdo > TK.step) {
      lastMarkOdo += TK.step;
      const back = (p.odo - lastMarkOdo) * Math.sign(p.speed || 1);
      const cx = p.x - Math.sin(p.yaw) * back, cz = p.z - Math.cos(p.yaw) * back;
      if (stampPair(cx, cz, p.yaw, p.cfg.hull.w / 2 - TK.width / 2)) placed = true;
      if (Math.abs(p.speed) > 4 && Math.random() < 0.6)
        fx.spawnSmoke([cx - Math.sin(p.yaw) * 3, 0.4, cz - Math.cos(p.yaw) * 3], [0, 0.4, 0], 0.6, 1.3, look.dust);
    }
    if (placed) { marks.instanceMatrix.needsUpdate = true; fadeMarks(); }

    // 포탄 · 예광탄
    let n = 0;
    for (const s of world.shells) {
      if (TAC) { tmpO.scale.set(FX.shell.width, FX.shell.width, FX.shell.len); shellInst.setColorAt(n, s.team === 'player' ? cShellMine : cShellEnemy); }   // 멀리서도 보이는 굵은 궤적, 편에 따라 색
      else tmpO.scale.set(1, 1, s.owner === p.id ? CONFIG.feel.shellTrail : 1);     // 내 포탄은 길게 (어디로 가는지 보이게)
      tmpO.position.set(...s.pos);
      tmpO.lookAt(s.pos[0] + s.vel[0], s.pos[1] + s.vel[1], s.pos[2] + s.vel[2]);
      tmpO.updateMatrix(); shellInst.setMatrixAt(n++, tmpO.matrix);
    }
    shellInst.count = n; shellInst.instanceMatrix.needsUpdate = true;
    if (TAC && shellInst.instanceColor) shellInst.instanceColor.needsUpdate = true;
    n = 0;
    tmpO.scale.set(1, 1, 1);
    for (const tr of world.tracers) {
      tmpO.position.set(...tr.pos);
      tmpO.lookAt(tr.pos[0] + tr.vel[0], tr.pos[1] + tr.vel[1], tr.pos[2] + tr.vel[2]);
      tmpO.updateMatrix(); tracerInst.setMatrixAt(n++, tmpO.matrix);
    }
    tracerInst.count = n; tracerInst.instanceMatrix.needsUpdate = true;

    for (const f of flashes) {
      if (f.t <= 0) continue;
      f.t -= dt;
      const k = Math.max(0, f.t / 0.09);
      f.m.scale.setScalar((0.6 + (1 - k) * 1.8) * f.big);
      f.m.material.opacity = k;
      if (f.t <= 0) f.m.visible = false;
    }
    if (lightT > 0) { lightT -= dt; flashLight.intensity *= Math.max(0, lightT / 0.09); if (lightT <= 0) flashLight.intensity = 0; }
    if (shake > 0) shake = Math.max(0, shake - dt);

    // 충격파 고리
    for (const s of shocks) {
      if (s.t <= 0) continue;
      s.t -= dt;
      const k = Math.max(0, s.t / SW.time);
      s.m.scale.setScalar(s.r * (1 - k * k));
      s.m.material.opacity = 0.75 * k;
      if (s.t <= 0) s.m.visible = false;
    }
    // 기지: 점령할수록 적의 색 → 우리 색
    if (base) {
      const M = world.mission, c = Math.round(M.capture * 100);
      if (c !== base.shown) {
        base.shown = c;
        base.col.copy(cEnemy).lerp(cOwn, M.capture);
        base.ring.material.color.copy(base.col); base.beam.material.color.copy(base.col); base.flag.material.color.copy(base.col);
        base.fill.visible = M.capture > 0;
        base.fill.scale.setScalar(Math.max(0.01, Math.sqrt(M.capture)));
      }
      base.ring.material.opacity = M.contested && M.inBase ? 0.45 + 0.4 * Math.abs(Math.sin(performance.now() / 150)) : 0.85;
      base.flag.rotation.y = Math.sin(performance.now() / 700) * 0.25;
    }
    if (recon) {
      const M = world.mission;
      if (reconT > 0) { reconT -= dt; recon.material.opacity = LM.reconOpacity * (0.6 + 0.4 * Math.abs(Math.sin(performance.now() / 300))); if (reconT <= 0) recon.visible = false; }
      const f = M.focus.id != null ? world.enemies.find((e) => e.id === M.focus.id && e.alive) : null;
      focusMark.visible = !!f;
      if (f) { focusMark.position.set(f.x, LM.focusHeight + Math.sin(performance.now() / 160) * 0.4, f.z); focusMark.rotation.y += dt * 3; }
    }

    fx.update(dt, camera);
    const sx = TAC ? view.x : p.x, sz = TAC ? view.z + view.dist * 0.12 : p.z;      // 그림자는 보고 있는 곳을 따라간다
    sun.target.position.set(sx, 0, sz);
    sun.position.set(sx + SUN_OFF.x, SUN_OFF.y, sz + SUN_OFF.z);
  }
  // 무한궤도 자국: 움직인 만큼 뒤에 남긴다
  let marksDirty = false;
  function trackMarks(t, v) {
    if (t.odo - v.odo > TK.step * 3) v.odo = t.odo - TK.step * 3;
    const hw = t.cfg.hull.w / 2 - TK.width / 2, dir = Math.sign(t.speed || 1), sn = Math.sin(t.yaw), cs = Math.cos(t.yaw);
    while (t.odo - v.odo > TK.step) {
      v.odo += TK.step;
      const back = (t.odo - v.odo) * dir;
      const cx = t.x - sn * back, cz = t.z - cs * back;
      const road = !stampPair(cx, cz, t.yaw, hw);
      if (!road) marksDirty = true;
      // 흙먼지·눈보라: 궤도가 땅을 차올린다 — 뒤쪽 양옆에서 번갈아 일어나 뒤로 흩어진다 (폭발 연기가 많을 때는 쉰다)
      v.dustN = (v.dustN || 0) + 1;
      if (v.dustN % TR.every || Math.abs(t.speed) < TR.minSpeed || fx.smoke.alive > fx.smoke.max * TR.busy || (road && Math.random() > TR.road)) continue;
      const side = (v.dustN / TR.every) % 2 ? 1 : -1, rear = t.cfg.hull.l * TR.back * dir, k = Math.min(1.4, Math.abs(t.speed) / 8);
      fx.smoke.spawn([cx - sn * rear + cs * hw * side + rs(0.3), 0.5, cz - cs * rear - sn * hw * side + rs(0.3)],
        [-sn * dir * 1.6 + TR.wind[0] + rs(0.5), TR.rise * (0.7 + Math.random() * 0.6), -cs * dir * 1.6 + TR.wind[1] + rs(0.5)],
        TR.size * (0.7 + k * 0.5) * (0.8 + Math.random() * 0.4), TR.life * (0.8 + Math.random() * 0.4), TR.color, { drag: 1.2, grav: 0, grow: TR.grow, fade: 0.2, dense: TR.dense * (0.6 + k * 0.4), trail: true });
    }
  }

  function render() { renderer.render(scene, camera); }

  function setSightMode(on) {
    const v = views.get(world.player.id);
    if (v) v.group.visible = !on;
  }

  return { renderer, scene, camera, updateCamera, updateTactical, groundAt, setSelection, markOrder, onEvent, sync, render, setSightMode, resize, setRatio, setRelief, reliefState, get ratio() { return ratio; }, fx, look, view };
}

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

function buildRoads(scene, roads, aniso, Rd = CONFIG.look.road) {
  const mat = new THREE.MeshStandardMaterial({ color: Rd.color, roughness: 1, polygonOffset: true, polygonOffsetFactor: -1 });
  applyTile(mat, Rd, 1, aniso);
  const road = new THREE.Mesh(joinGeos(roads.map(([x, z, w, l, yaw]) => flatRect(x, 0.015, z, w, l, yaw, Rd.tile))), mat);
  road.receiveShadow = true;
  scene.add(road);
  // 가운데 점선 (전부 한 덩어리)
  const dashes = [];
  for (const [x, z, , l, yaw = 0] of roads) {
    for (let a = -l / 2 + 5; a <= l / 2 - 5; a += 8) dashes.push(flatRect(x + Math.sin(yaw) * a, 0.03, z + Math.cos(yaw) * a, 0.3, 3.5, yaw));
  }
  scene.add(new THREE.Mesh(joinGeos(dashes), new THREE.MeshBasicMaterial({ color: 0xe6dcc6, transparent: true, opacity: 0.5, polygonOffset: true, polygonOffsetFactor: -2 })));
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

// 무한궤도 자국의 재질: 무늬의 R 로 눌린 자리(어두운 색)와 밀려난 둔덕(밝은 색)을 가르고, 자국마다 짙기(instAlpha)를 따로 준다
function treadMaterial(look, aniso) {
  const a = treadTile();
  const tex = new THREE.DataTexture(a.data, a.w, a.h, THREE.RGBAFormat);
  tex.wrapT = THREE.RepeatWrapping; tex.magFilter = THREE.LinearFilter; tex.minFilter = THREE.LinearMipmapLinearFilter; tex.generateMipmaps = true; tex.anisotropy = aniso;
  tex.needsUpdate = true;
  const mat = new THREE.MeshBasicMaterial({ transparent: true, opacity: look.track[1], depthWrite: false, polygonOffset: true, polygonOffsetFactor: -2 });
  mat.onBeforeCompile = (sh) => {
    sh.uniforms.fxMap = { value: tex };
    sh.uniforms.uDark = { value: new THREE.Color(look.track[0]) };
    sh.uniforms.uLight = { value: new THREE.Color(look.trackLight) };
    sh.vertexShader = 'attribute float instAlpha;\nvarying float vInstAlpha;\nvarying vec2 vFxUv;\n'
      + sh.vertexShader.replace('#include <begin_vertex>', '#include <begin_vertex>\n  vInstAlpha = instAlpha;\n  vFxUv = uv;');
    sh.fragmentShader = 'uniform sampler2D fxMap;\nuniform vec3 uDark;\nuniform vec3 uLight;\nvarying float vInstAlpha;\nvarying vec2 vFxUv;\n'
      + sh.fragmentShader.replace('#include <color_fragment>', '#include <color_fragment>\n  vec4 fxT = texture2D(fxMap, vFxUv);\n  diffuseColor.rgb = mix(uDark, uLight, fxT.r);\n  diffuseColor.a *= fxT.g * vInstAlpha;');
  };
  return mat;
}

// ── 파티클 풀: 불꽃(너울거리는 불꽃 덩이) / 연기(뭉게뭉게한 덩이) / 파편(작은 돌) ──
// 덩이 무늬 4개가 2×2 로 담긴 그림 (js/fxtex.js 가 계산한다 — 받을 파일 없음). R = 밝기, G = 짙기
function puffTexture(kind) {
  const a = puffAtlas(kind);
  const t = new THREE.DataTexture(a.data, a.size, a.size, THREE.RGBAFormat);
  t.magFilter = THREE.LinearFilter; t.minFilter = THREE.LinearMipmapLinearFilter; t.generateMipmaps = true;
  t.needsUpdate = true;
  return t;
}
// 입자마다 투명도(instAlpha)와 무늬 칸(instCell)을 따로 준다: 연기가 하늘색으로 바래지 않고 그대로 옅어지고, 밝은 눈밭 위에서도 불꽃이 보인다
// fire = 불꽃(가운데가 밝게 탄다) / 아니면 연기(윗면이 햇빛을 받아 밝고 아랫면은 어둡다)
function alphaMaterial(opts, tex, fire) {
  const mat = new THREE.MeshBasicMaterial(opts), hot = CONFIG.look.fx.puff.hot.toFixed(2);
  mat.onBeforeCompile = (sh) => {
    sh.uniforms.fxMap = { value: tex };
    sh.vertexShader = 'attribute float instAlpha;\nattribute vec2 instCell;\nvarying float vInstAlpha;\nvarying vec2 vFxUv;\n'
      + sh.vertexShader.replace('#include <begin_vertex>', '#include <begin_vertex>\n  vInstAlpha = instAlpha;\n  vFxUv = uv * 0.5 + instCell;');
    sh.fragmentShader = 'uniform sampler2D fxMap;\nvarying float vInstAlpha;\nvarying vec2 vFxUv;\n' + sh.fragmentShader.replace('#include <color_fragment>', '#include <color_fragment>\n  vec4 fxT = texture2D(fxMap, vFxUv);\n'
      + (fire ? `  diffuseColor.rgb = diffuseColor.rgb * (1.0 + ${hot} * fxT.r) + vec3(fxT.r * fxT.r * fxT.r) * 0.2;\n`
        : '  diffuseColor.rgb = diffuseColor.rgb * (0.55 + fxT.r) + vec3(max(0.0, fxT.r - 0.6) * 0.22);\n')
      + '  diffuseColor.a *= fxT.g * vInstAlpha;');
  };
  return mat;
}
class Particles {
  // solidFire: 불꽃을 빛을 더하는 방식이 아니라 색 그대로 그린다 (눈밭처럼 밝은 땅에서는 더하는 빛이 보이지 않는다)
  constructor(scene, max, solidFire = false) {
    const fireTex = puffTexture('fire'), smokeTex = puffTexture('smoke');
    const quad = () => new THREE.PlaneGeometry(1, 1);
    const nFire = Math.floor(max * 0.38), nSmoke = Math.floor(max * 0.42), nDeb = max - nFire - nSmoke;
    this.fire = new Pool(scene, quad(), alphaMaterial({ transparent: true, blending: solidFire ? THREE.NormalBlending : THREE.AdditiveBlending, depthWrite: false, toneMapped: !solidFire }, fireTex, true), nFire, solidFire ? 'fire' : 'add');
    this.fire.inst.renderOrder = 3;      // 불꽃은 연기에 가리지 않는다 (연기 뒤에서도 비쳐 보인다)
    this.smoke = new Pool(scene, quad(), alphaMaterial({ transparent: true, opacity: 0.9, depthWrite: false }, smokeTex, false), nSmoke, 'smoke');
    this.smoke.inst.renderOrder = 2;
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
    else {
      this.alpha = new THREE.InstancedBufferAttribute(new Float32Array(max).fill(1), 1); this.alpha.setUsage(THREE.DynamicDrawUsage); geo.setAttribute('instAlpha', this.alpha);
      this.cell = new THREE.InstancedBufferAttribute(new Float32Array(max * 2), 2); this.cell.setUsage(THREE.DynamicDrawUsage); geo.setAttribute('instCell', this.cell);      // 무늬 4칸 중 어느 것
    }
    scene.add(this.inst);
    this.ps = [];
    for (let i = 0; i < max; i++) this.ps.push({ on: false, x: 0, y: 0, z: 0, vx: 0, vy: 0, vz: 0, life: 0, max: 1, size: 1, color: new THREE.Color(), o: null, roll: 0, spin: 0, cell: 0 });
    this.next = 0; this.alive = 0;
    this.tmp = new THREE.Object3D(); this.c = new THREE.Color(); this.q = new THREE.Quaternion(); this.qz = new THREE.Quaternion();
    this.zAxis = new THREE.Vector3(0, 0, 1);
  }
  spawn(pos, v, size, life, hex, o) {
    const p = this.ps[this.next]; this.next = (this.next + 1) % this.max;
    p.on = true; p.x = pos[0]; p.y = pos[1]; p.z = pos[2];
    p.vx = v[0]; p.vy = v[1]; p.vz = v[2];
    p.life = p.max = life; p.size = size; p.color.setHex(hex); p.o = o;
    // 연기 덩이는 윗면이 밝은 그림이라 조금만 기울이고 천천히 돈다. 불꽃은 아무 방향으로나 빠르게
    const PF = CONFIG.look.fx.puff;
    if (this.mode === 'smoke') { p.roll = rs(PF.tilt); p.spin = rs(PF.spin.smoke); }
    else { p.roll = Math.random() * 6.28; p.spin = rs(PF.spin.fire); }
    p.cell = Math.floor(Math.random() * 4);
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
        p.roll += p.spin * dt;
        this.qz.setFromAxisAngle(this.zAxis, p.roll);
        this.tmp.quaternion.copy(camera.quaternion).multiply(this.qz);
        this.cell.array[n * 2] = (p.cell % 2) * 0.5; this.cell.array[n * 2 + 1] = p.cell > 1 ? 0.5 : 0;
      } else this.tmp.rotation.set(p.x, p.z, 0);
      this.tmp.updateMatrix();
      this.inst.setMatrixAt(n, this.tmp.matrix);
      this.c.copy(p.color);
      if (this.mode === 'add') { this.c.multiplyScalar(k * k); this.alpha.array[n] = 1; }      // 빛을 더하는 불꽃: 어두워지며 사라진다
      else if (this.mode === 'fire') {                                                  // 색 그대로인 불꽃: 처음에는 밝은 노랑, 붉게 식으며 옅어진다
        if (k > 0.6) this.c.lerp(HOT, (k - 0.6) * 1.6); else this.c.lerp(EMBER, (0.6 - k) * 1.1);
        this.alpha.array[n] = Math.min(1, k * 2.4);
      }
      else if (this.mode === 'smoke') {
        // 연기: 금방 짙어졌다가 천천히 옅어진다. fade = 하늘색으로 바래는 정도, dense = 짙기
        this.c.lerp(SKY_COLOR, (1 - k) * (o.fade ?? 0.55));
        this.alpha.array[n] = (o.dense ?? 0.62) * Math.min(1, (1 - k) * 6) * Math.min(1, k * 2.4);
      }
      this.inst.setColorAt(n, this.c);
      n++;
    }
    this.alive = n;
    this.inst.count = n;
    this.inst.instanceMatrix.needsUpdate = true;
    if (this.inst.instanceColor) this.inst.instanceColor.needsUpdate = true;
    if (this.alpha) { this.alpha.needsUpdate = true; this.cell.needsUpdate = true; }
  }
}
const EMBER = new THREE.Color(0x8a1f08), HOT = new THREE.Color(0xfff0b0);

export { clamp, DEG };
