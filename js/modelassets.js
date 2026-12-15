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
    a.geo = Object.fromEntries(Object.entries(parts).map(([k, part]) => [k, geometry(part)]));      // 차량: hull·turret·gun, 배경 소품: hull 하나
    a.box = meta.parts.hull;
    a.image = image;
    a.tris = meta.tris;
    a.status = 'ready';
    for (const fn of listeners) fn(name);
  })().catch((e) => { a.status = 'failed'; console.warn('[IRON BREACH] 3D 모델을 쓰지 못해 기본 모델로 그립니다:', name, e.message); });
}

export function requestAllModels() { for (const n of [...CONFIG.look.models.names, ...CONFIG.look.models.props]) requestModel(n); }

// 배경 소품(바위·폐허 건물): 준비됐으면 { geo, map, min, max } (min·max = 도형 크기), 아니면 null
export function getProp(name) {
  const a = assets.get(name);
  if (!a || a.status !== 'ready') return null;
  return { geo: a.geo.hull, map: textureFor(a, 'own'), min: a.box.min, max: a.box.max };
}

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
  const own = key === 'player' || key === 'boss';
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
