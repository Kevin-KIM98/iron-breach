// 실사풍 3D 모델 불러오기·조립 (화면 전용). 파일 읽기는 modelformat.js, 생김새 숫자는 config.look.models.
// 모델은 배경에서 받아 오고, 다 받기 전이나 실패했을 때는 코드 조립 모델(models.js)이 대신 그려진다.
import * as THREE from '../vendor/three/three.module.js';
import { CONFIG } from './config.js';
import { decodeModel, recolor, modelFit } from './modelformat.js';

const assets = new Map();      // 이름 → { status: 'loading' | 'ready' | 'failed', geo, image, tex: {} }
const listeners = new Set();

// 모델이 하나 준비될 때마다 불린다 (이름을 넘긴다)
export function onModelReady(fn) { listeners.add(fn); }

export function modelReady(name) { const a = assets.get(name); return !!a && a.status === 'ready'; }

function geometry(part) {
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(part.pos, 3));
  g.setAttribute('normal', new THREE.BufferAttribute(part.nor, 3));
  g.setAttribute('uv', new THREE.BufferAttribute(part.uv, 2));
  g.setIndex(new THREE.BufferAttribute(part.idx, 1));
  g.computeBoundingSphere();
  g.userData.shared = true;      // 여러 탱크가 같이 쓴다 → 탱크 하나를 지울 때 같이 지우면 안 된다
  return g;
}

function loadImage(url) {
  return new Promise((ok, fail) => {
    const img = new Image();
    img.onload = () => ok(img);
    img.onerror = () => fail(new Error('그림을 못 불러옴: ' + url));
    img.src = url;
  });
}

// 모델 하나를 받기 시작한다 (이미 받았거나 받는 중이면 아무 일도 안 한다)
export function requestModel(name) {
  if (assets.has(name)) return;
  const a = { status: 'loading', geo: null, box: null, image: null, tex: {}, tris: 0 };
  assets.set(name, a);
  const dir = CONFIG.look.models.dir;
  (async () => {
    const meta = await (await fetch(`${dir}${name}.json`)).json();
    const [buf, image] = await Promise.all([
      fetch(`${dir}${name}.bin`).then((r) => { if (!r.ok) throw new Error('모델을 못 불러옴: ' + name); return r.arrayBuffer(); }),
      loadImage(dir + meta.map),
    ]);
    const parts = decodeModel(meta, buf);
    a.geo = Object.fromEntries(Object.entries(parts).map(([k, part]) => [k, geometry(part)]));      // 차량: hull·turret·gun, 통짜 모델: hull 하나
    a.box = meta.parts.hull;
    a.image = image;
    a.tris = meta.tris;
    a.status = 'ready';
    // 받은 것을 알린다. 듣는 쪽 하나가 오류를 내도 모델은 '준비됨' 그대로이고 나머지에게도 알린다
    for (const fn of listeners) { try { fn(name); } catch (e) { console.error('[IRON BREACH] 모델 적용 중 오류:', name, e); } }
  })().catch((e) => { a.status = 'failed'; console.warn('[IRON BREACH] 3D 모델을 쓰지 못해 기본 모델로 그립니다:', name, e.message); });
}

export function requestAllModels() { for (const n of [...CONFIG.look.models.names, ...CONFIG.look.models.props]) requestModel(n); }

// 통짜 모델(바위·폐허 건물): 준비됐으면 { geo, map, min, max } (min·max = 도형 크기), 아니면 null
export function getProp(name) {
  const a = assets.get(name);
  if (!a || a.status !== 'ready') return null;
  return { geo: a.geo.hull, map: textureFor(a, 'own'), min: a.box.min, max: a.box.max };
}

// 자폭 드론: 통짜 모델 + 도는 프로펠러 원판 + 경고등. 돌려주는 모양은 models.js 의 makeDroneMesh 와 같다 ({ group, rotors, light }). 준비가 안 됐으면 null
// 프로펠러는 그림을 돌려서 표현한다 (드론이 몇 대든 그림 한 장 · 재질 한 개)
let droneKit = null;
function droneParts(a) {
  if (droneKit) return droneKit;
  const M = CONFIG.look.models, D = M.drone;
  const body = new THREE.MeshStandardMaterial({ map: textureFor(a, 'own'), roughness: D.roughness, metalness: D.metalness });
  // 프로펠러 그림: 빠르게 돌아 번진 날개 두 장 + 옅은 원
  const N = 128, c = document.createElement('canvas'); c.width = c.height = N;
  const g = c.getContext('2d'), h = N / 2;
  const ring = g.createRadialGradient(h, h, h * 0.15, h, h, h);
  ring.addColorStop(0, 'rgba(40,42,44,0.0)'); ring.addColorStop(0.5, 'rgba(60,62,64,0.22)'); ring.addColorStop(0.93, 'rgba(70,72,74,0.4)'); ring.addColorStop(1, 'rgba(70,72,74,0)');
  g.fillStyle = ring; g.fillRect(0, 0, N, N);
  g.translate(h, h);
  for (let i = 0; i < 2; i++) {
    g.rotate(Math.PI * i);
    const blade = g.createLinearGradient(0, -h * 0.34, 0, h * 0.34);
    blade.addColorStop(0, 'rgba(25,26,28,0)'); blade.addColorStop(0.5, 'rgba(25,26,28,0.85)'); blade.addColorStop(1, 'rgba(25,26,28,0)');
    g.fillStyle = blade; g.beginPath(); g.moveTo(0, 0); g.arc(0, 0, h * 0.94, -0.36, 0.36); g.closePath(); g.fill();
  }
  const map = new THREE.CanvasTexture(c); map.colorSpace = THREE.SRGBColorSpace; map.center.set(0.5, 0.5);
  const rotorMat = new THREE.MeshBasicMaterial({ map, transparent: true, opacity: D.rotorOpacity, depthWrite: false, side: THREE.DoubleSide });
  // 원판 네 장을 한 덩어리로 (모터 축 끝 바로 위, 귀퉁이마다)
  const [rx, ry, rz] = D.rotor, r = D.rotorR, pos = [], uv = [];
  for (const sx of [-1, 1]) for (const sz of [-1, 1]) {
    const x = sx * rx, z = sz * rz, y = ry + 0.004;
    pos.push(x - r, y, z - r, x - r, y, z + r, x + r, y, z + r, x - r, y, z - r, x + r, y, z + r, x + r, y, z - r);
    uv.push(0, 0, 0, 1, 1, 1, 0, 0, 1, 1, 1, 0);
  }
  const rotorGeo = new THREE.BufferGeometry();
  rotorGeo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  rotorGeo.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  rotorGeo.userData.shared = true;
  const lightGeo = new THREE.SphereGeometry(D.lightR, 8, 6); lightGeo.userData.shared = true;
  body.userData.shared = rotorMat.userData.shared = true;
  droneKit = { body, map, rotorMat, rotorGeo, lightGeo };
  return droneKit;
}
export function makeModelDrone() {
  const D = CONFIG.look.models.drone, a = assets.get(D.name);
  if (!a || a.status !== 'ready') return null;
  const K = droneParts(a), g = new THREE.Group(), inner = new THREE.Group();
  // 모델은 길이 1 · 바닥 y=0 → 크기를 곱하고, 높이 가운데가 드론 자리(판정 상자 가운데)에 오게 내린다
  inner.scale.setScalar(D.size);
  inner.position.y = -(a.box.min[1] + a.box.max[1]) / 2 * D.size;
  const body = new THREE.Mesh(a.geo.hull, K.body); body.castShadow = true;
  const rotors = new THREE.Mesh(K.rotorGeo, K.rotorMat);
  const light = new THREE.Mesh(K.lightGeo, new THREE.MeshBasicMaterial({ color: 0xff2a1a }));
  light.position.set(...D.light);
  inner.add(body, rotors, light); g.add(inner);
  return { group: g, rotors, light, model: D.name };
}
// 프로펠러 돌리기 (프레임마다 한 번, 모든 실사풍 드론이 같이 돈다)
export function spinDroneRotors(dt) { if (droneKit) droneKit.map.rotation += dt * CONFIG.look.models.drone.rotorSpin; }

// 색 지도: 원래 색('own') 또는 적 색('enemy' — 불러온 그림의 채도·색을 바꿔 한 번만 만든다)
function textureFor(a, variant) {
  if (a.tex[variant]) return a.tex[variant];
  let tex;
  if (variant === 'enemy') {
    const c = document.createElement('canvas');
    c.width = a.image.naturalWidth; c.height = a.image.naturalHeight;
    const ctx = c.getContext('2d', { willReadFrequently: true });
    ctx.drawImage(a.image, 0, 0);
    const px = ctx.getImageData(0, 0, c.width, c.height);
    recolor(px.data, CONFIG.look.models.enemy);
    ctx.putImageData(px, 0, 0);
    tex = new THREE.CanvasTexture(c);
  } else {
    tex = new THREE.Texture(a.image);
    tex.needsUpdate = true;
  }
  tex.flipY = false;
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 4;
  a.tex[variant] = tex;
  return tex;
}

// 준비된 모델로 차량을 만든다. 돌려주는 모양은 models.js 의 makeVehicleMesh 와 같다. 준비가 안 됐으면 null
export function makeModelVehicle(name, cfg, key) {
  const a = assets.get(name);
  if (!a || a.status !== 'ready') return null;
  const M = CONFIG.look.models;
  const own = key === 'player' || key === 'ally' || key === 'boss';
  const baseColor = M.color[key] ?? M.color.main;
  const mat = new THREE.MeshStandardMaterial({ map: textureFor(a, own ? 'own' : 'enemy'), roughness: M.roughness, metalness: M.metalness, color: baseColor });
  const mk = (geo) => { const m = new THREE.Mesh(geo, mat); m.castShadow = true; m.receiveShadow = true; return m; };
  const tu = cfg.turret;
  const g = new THREE.Group();
  g.add(mk(a.geo.hull));
  const turret = new THREE.Group();
  turret.position.set(0, tu.y, -tu.back);
  turret.add(mk(a.geo.turret));
  const gunPivot = new THREE.Group();
  gunPivot.position.set(0, 0, tu.l / 2 - 0.2);
  const barrel = mk(a.geo.gun);          // 포신 도형이 기울임 축 기준이라 제자리(0)가 기본, 반동만큼 뒤로 민다
  g.add(turret); turret.add(gunPivot); gunPivot.add(barrel);
  // tints = 격파 때 그을릴 재질과 평소 색 (덧부품이 생기면 여기에 더해진다)
  return { group: g, turret, gunPivot, barrel, barrelZ: 0, turretY: tu.y, mat, tints: [[mat, baseColor]], dead: false, model: name };
}

// 보스 보조 포탑: 작은 탱크 모델의 포탑·포신을 보조 포탑 크기(S = config boss.sub)로 줄여 쓴다. 준비가 안 됐으면 null
export function makeModelSubTurret(S) {
  const M = CONFIG.look.models, a = assets.get(M.subModel);
  if (!a || a.status !== 'ready') return null;
  const f = modelFit(CONFIG, M.subModel), color = M.color.bossSub;
  const mat = new THREE.MeshStandardMaterial({ map: textureFor(a, 'enemy'), roughness: M.roughness, metalness: M.metalness, color });
  const mk = (geo) => { const m = new THREE.Mesh(geo, mat); m.castShadow = true; m.receiveShadow = true; return m; };
  const obj = new THREE.Group();
  const sx = S.w / f.turret.w, sy = S.h / f.turret.h;
  const tur = mk(a.geo.turret); tur.scale.set(sx, sy, S.l / f.turret.l);
  const gun = mk(a.geo.gun); gun.position.z = S.l / 2 - 0.2; gun.scale.set(sx, sy, S.gunLength / f.gunLength);
  obj.add(tur, gun);
  return { obj, mat, color };
}
