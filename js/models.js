// 차량 모델 (코드로 조립하는 로우폴리) — 화면 전용. 판정 크기는 config 의 hull·turret 상자 그대로다.
// 색은 꼭짓점 색으로 넣고, 한 차량은 재질 하나 + 메시 4개(차체·포탑·포방패·포신)로 그린다.
import * as THREE from '../vendor/three/three.module.js';

const TRACK = 0x35312d, WHEEL = 0x5b554d, RUBBER = 0x24211e, CANVAS = 0xa88c5e, LAMP = 0xece2b8, TAIL = 0xb23a2a, STEEL = 0x2b2927;

// ── 도형 합치기: 여러 조각을 색을 가진 하나의 메시로 (그리기 호출 줄이기) ──
export function merge(parts) {
  const pos = [], nor = [], col = [];
  const m = new THREE.Matrix4(), e = new THREE.Euler(), q = new THREE.Quaternion(), c = new THREE.Color();
  for (const pt of parts) {
    const g = pt.geo.index ? pt.geo.toNonIndexed() : pt.geo.clone();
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

const B = (w, h, d) => new THREE.BoxGeometry(w, h, d);
const C = (r0, r1, len, seg = 8) => new THREE.CylinderGeometry(r0, r1, len, seg);
const ALONG_Z = [Math.PI / 2, 0, 0], ALONG_X = [0, 0, Math.PI / 2];

// 위아래 크기가 다른 상자 (경사 장갑·사다리꼴 궤도용). 아래면: wb × lb (중심 z = zb), 윗면: wt × lt (중심 z = zt), 높이 h
export function taper(wb, lb, wt, lt, h, zb = 0, zt = 0) {
  const y0 = -h / 2, y1 = h / 2;
  const v = [
    [-wb / 2, y0, zb - lb / 2], [wb / 2, y0, zb - lb / 2], [wb / 2, y0, zb + lb / 2], [-wb / 2, y0, zb + lb / 2],
    [-wt / 2, y1, zt - lt / 2], [wt / 2, y1, zt - lt / 2], [wt / 2, y1, zt + lt / 2], [-wt / 2, y1, zt + lt / 2],
  ];
  const quads = [[0, 1, 2, 3], [4, 5, 6, 7], [0, 1, 5, 4], [2, 3, 7, 6], [1, 2, 6, 5], [3, 0, 4, 7]];
  const pos = [], nor = [];
  const a = new THREE.Vector3(), b = new THREE.Vector3(), c = new THREE.Vector3(), n = new THREE.Vector3(), mid = new THREE.Vector3();
  const tri = (i, j, k, flip) => {
    const t = flip ? [i, k, j] : [i, j, k];
    for (const idx of t) { pos.push(...v[idx]); nor.push(n.x, n.y, n.z); }
  };
  for (const [i, j, k, l] of quads) {
    a.set(...v[i]); b.set(...v[j]); c.set(...v[k]);
    n.copy(b).sub(a).cross(c.clone().sub(a)).normalize();
    mid.set(0, 0, 0); for (const idx of [i, j, k, l]) mid.add(new THREE.Vector3(...v[idx])); mid.multiplyScalar(0.25);
    mid.z -= (zb + zt) / 2;
    const flip = n.dot(mid) < 0;           // 바깥을 보게
    if (flip) n.negate();
    tri(i, j, k, flip); tri(i, k, l, flip);
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('normal', new THREE.Float32BufferAttribute(nor, 3));
  return g;
}

// 차종별 생김새 (화면 전용 숫자). cal = 포신 굵기 배율
const STYLE = {
  light: { wheels: 5, trackW: 0.52, skirt: false, cheeks: false, brake: 'slim', evac: false, cal: 0.85, boxes: 1, slope: 0.3 },
  medium: { wheels: 6, trackW: 0.62, skirt: false, cheeks: false, brake: 'round', evac: true, cal: 1.0, boxes: 2, slope: 0.22 },
  heavy: { wheels: 7, trackW: 0.74, skirt: true, cheeks: true, brake: 'block', evac: true, cal: 1.3, boxes: 2, slope: 0.16 },
  boss: { wheels: 9, trackW: 1.0, skirt: false, cheeks: true, brake: 'block', evac: true, cal: 1.7, boxes: 0, slope: 0.14 },
};

export function makeVehicleMesh(cfg, [body, dark], style) {
  const mat = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.78, metalness: 0.2, flatShading: true });
  const mk = (geo) => { const m = new THREE.Mesh(geo, mat); m.castShadow = true; m.receiveShadow = true; return m; };
  const g = new THREE.Group();
  const tu = cfg.turret;
  const isGun = style === 'atgun';
  const turret = new THREE.Group();
  turret.position.set(0, tu.y, -tu.back);
  const gunPivot = new THREE.Group();
  const barrel = new THREE.Group();
  const barrelZ = cfg.gunLength / 2 + 0.3;
  barrel.position.z = barrelZ;

  if (isGun) buildAtGun(g, turret, gunPivot, barrel, cfg, body, dark, mk);
  else buildTank(g, turret, gunPivot, barrel, cfg, body, dark, STYLE[style] || STYLE.medium, mk);

  g.add(turret); turret.add(gunPivot); gunPivot.add(barrel);
  return { group: g, turret, gunPivot, barrel, barrelZ, turretY: tu.y, mat, dead: false };
}

function buildTank(g, turret, gunPivot, barrel, cfg, body, dark, S, mk) {
  const h = cfg.hull, tu = cfg.turret, L = cfg.gunLength;
  const top = h.y + h.h / 2;                         // 차체 윗면 높이
  const trackH = Math.min(top * 0.62, 1.45);
  const tw = S.trackW, tx = h.w / 2 - tw / 2;
  const yb = trackH - 0.14, uh = top - yb;           // 윗차체 아래·높이
  const R = trackH * 0.37;                           // 보기륜 반지름
  const lb = h.l - trackH * 1.5;                     // 궤도 아랫변 길이
  const parts = [];
  const add = (geo, color, pos, rot) => parts.push({ geo, color, pos, rot });

  // 윗차체: 앞은 길게 누운 경사 장갑, 뒤는 짧은 경사
  add(taper(h.w - 0.12, h.l * 0.97, h.w * 0.8, h.l * (0.74 - S.slope), uh, 0, -h.l * (S.slope * 0.5 - 0.02)), body, [0, yb + uh / 2, 0]);
  // 아랫차체(궤도 사이) + 앞 아래 장갑
  add(B(h.w - tw * 2 + 0.1, trackH * 0.7, h.l * 0.9), dark, [0, trackH * 0.55, 0]);
  add(B(h.w - tw * 2 + 0.1, 0.1, trackH * 0.9), dark, [0, trackH * 0.52, h.l * 0.45], [-0.8, 0, 0]);
  for (const s of [-1, 1]) {
    // 궤도(사다리꼴) · 흙받이
    add(taper(tw, lb, tw, h.l - 0.06, trackH), TRACK, [s * tx, trackH / 2, 0]);
    add(B(tw + 0.14, 0.06, h.l * 0.99), dark, [s * tx, trackH + 0.02, 0]);
    add(B(tw + 0.14, 0.06, 0.5), dark, [s * tx, trackH - 0.1, h.l * 0.5 + 0.1], [0.7, 0, 0]);
    // 보기륜 + 가운데 뚜껑
    const zs = lb / 2 - R * 0.75;
    for (let i = 0; i < S.wheels; i++) {
      const z = -zs + i * (2 * zs) / (S.wheels - 1);
      add(C(R, R, 0.2, 10), WHEEL, [s * (h.w / 2 + 0.01), R + 0.05, z], ALONG_X);
      add(C(R * 0.42, R * 0.42, 0.26, 6), dark, [s * (h.w / 2 + 0.01), R + 0.05, z], ALONG_X);
    }
    // 앞 유도륜 · 뒤 구동륜 (조금 높이)
    const r2 = R * 0.8;
    for (const e of [-1, 1]) {
      add(C(r2, r2, 0.2, 8), e < 0 ? STEEL : WHEEL, [s * (h.w / 2 + 0.01), trackH - r2 - 0.08, e * (h.l / 2 - r2 - 0.12)], ALONG_X);
    }
    if (S.skirt) add(B(0.09, trackH * 0.5, h.l * 0.9), body, [s * (h.w / 2 + 0.05), trackH * 0.78, 0]);
    // 전조등 · 후미등
    add(B(0.2, 0.16, 0.12), LAMP, [s * (h.w / 2 - tw - 0.15), yb + uh * 0.55, h.l * (0.485 - S.slope * 0.5)]);
    add(B(0.16, 0.14, 0.06), TAIL, [s * (h.w / 2 - tw * 0.5), yb + 0.12, -h.l * 0.485 - 0.01]);
    // 배기관
    add(C(0.09, 0.09, 0.5, 6), STEEL, [s * h.w * 0.27, yb + uh * 0.72, -h.l * 0.47], ALONG_Z);
  }
  // 엔진 덮개 + 방열 살
  const deckZ = -h.l * 0.33;
  add(B(h.w * 0.62, 0.06, h.l * 0.16), dark, [0, top + 0.03, deckZ]);
  for (let i = 0; i < 3; i++) add(B(h.w * 0.5, 0.05, 0.08), STEEL, [0, top + 0.08, deckZ - h.l * 0.05 + i * h.l * 0.05]);
  // 뒤쪽 짐 상자
  for (let i = 0; i < S.boxes; i++) {
    const x = S.boxes === 1 ? 0 : (i ? 1 : -1) * h.w * 0.2;
    add(B(0.78, 0.34, 0.36), CANVAS, [x, yb + uh * 0.55, -h.l * 0.49]);
    add(B(0.82, 0.05, 0.4), dark, [x, yb + uh * 0.55, -h.l * 0.49]);
  }
  g.add(mk(merge(parts)));

  // ── 포탑: 위로 갈수록 좁아지는 각진 모양 ──
  const tp = [];
  const tadd = (geo, color, pos, rot) => tp.push({ geo, color, pos, rot });
  tadd(taper(tu.w, tu.l, tu.w * 0.72, tu.l * 0.66, tu.h, 0, -tu.l * 0.07), body);
  tadd(B(tu.w * 0.72, tu.h * 0.55, tu.l * 0.2), dark, [0, -tu.h * 0.12, -tu.l * 0.5]);                     // 뒤 짐칸 (판정 상자 밖으로 조금만)
  tadd(C(0.3, 0.34, 0.2, 8), dark, [tu.w * 0.17, tu.h / 2 + 0.1, -tu.l * 0.14]);                           // 전차장 해치
  tadd(C(0.25, 0.25, 0.05, 8), body, [tu.w * 0.17, tu.h / 2 + 0.22, -tu.l * 0.14]);
  tadd(C(0.22, 0.22, 0.04, 8), dark, [-tu.w * 0.17, tu.h / 2 + 0.02, -tu.l * 0.1]);                        // 탄약수 해치
  tadd(B(0.035, 1.3, 0.035), STEEL, [-tu.w * 0.27, tu.h / 2 + 0.65, -tu.l * 0.36]);                         // 안테나
  tadd(B(0.3, 0.14, 0.22), STEEL, [-tu.w * 0.2, tu.h / 2 + 0.06, tu.l * 0.12]);                              // 조준경
  if (S.cheeks) for (const s of [-1, 1]) tadd(B(0.16, tu.h * 0.72, tu.l * 0.55), dark, [s * tu.w * 0.47, -tu.h * 0.08, tu.l * 0.08], [0, s * 0.1, 0]);
  turret.add(mk(merge(tp)));

  // ── 포방패 · 포신 ──
  gunPivot.position.set(0, 0, tu.l / 2 - 0.2);
  gunPivot.add(mk(merge([
    { geo: taper(tu.w * 0.44, 0.5, tu.w * 0.3, 0.5, tu.h * 0.72, 0, 0.12), color: dark, pos: [0, 0, 0.12] },
    { geo: C(0.2 * S.cal, 0.24 * S.cal, 0.5, 8), color: dark, pos: [0, 0, 0.55], rot: ALONG_Z },
  ])));
  const k = S.cal;
  const bp = [{ geo: C(0.1 * k, 0.135 * k, L, 10), color: dark, rot: ALONG_Z }];
  if (S.evac) bp.push({ geo: C(0.17 * k, 0.17 * k, 0.55, 8), color: body, pos: [0, 0, L * 0.12], rot: ALONG_Z });
  if (S.brake === 'slim') bp.push({ geo: C(0.13 * k, 0.15 * k, 0.32, 8), color: STEEL, pos: [0, 0, L / 2 - 0.14], rot: ALONG_Z });
  else if (S.brake === 'round') {
    bp.push({ geo: C(0.19 * k, 0.19 * k, 0.2, 8), color: STEEL, pos: [0, 0, L / 2 - 0.1], rot: ALONG_Z });
    bp.push({ geo: C(0.19 * k, 0.19 * k, 0.16, 8), color: STEEL, pos: [0, 0, L / 2 - 0.36], rot: ALONG_Z });
  } else {
    bp.push({ geo: B(0.44 * k, 0.26 * k, 0.5), color: STEEL, pos: [0, 0, L / 2 - 0.22] });
    bp.push({ geo: B(0.5 * k, 0.1 * k, 0.16), color: dark, pos: [0, 0, L / 2 - 0.22] });
  }
  barrel.add(mk(merge(bp)));
}

// 대전차포: 방패 + 포가 + 두 갈래 다리 + 바퀴
function buildAtGun(g, turret, gunPivot, barrel, cfg, body, dark, mk) {
  const tu = cfg.turret, L = cfg.gunLength;
  const wheel = (x) => [
    { geo: C(0.5, 0.5, 0.18, 10), color: RUBBER, pos: [x, 0.5, 0.1], rot: ALONG_X },
    { geo: C(0.3, 0.3, 0.22, 8), color: dark, pos: [x, 0.5, 0.1], rot: ALONG_X },
    { geo: C(0.1, 0.1, 0.28, 6), color: STEEL, pos: [x, 0.5, 0.1], rot: ALONG_X },
  ];
  g.add(mk(merge([
    { geo: B(2.0, 0.14, 0.14), color: STEEL, pos: [0, 0.5, 0.1] },                        // 바퀴축
    { geo: B(1.1, 0.4, 1.0), color: dark, pos: [0, 0.55, 0] },                             // 포가
    { geo: B(0.2, 0.16, 2.8), color: dark, pos: [-0.62, 0.22, -1.35], rot: [0.07, 0.36, 0] },
    { geo: B(0.2, 0.16, 2.8), color: dark, pos: [0.62, 0.22, -1.35], rot: [0.07, -0.36, 0] },
    { geo: B(0.34, 0.3, 0.12), color: STEEL, pos: [-1.1, 0.12, -2.6] },                    // 다리 끝 삽
    { geo: B(0.34, 0.3, 0.12), color: STEEL, pos: [1.1, 0.12, -2.6] },
    ...wheel(-1.02), ...wheel(1.02),
  ])));
  // 방패: 가운데 판 + 뒤로 꺾인 양 날개 + 위 덧판
  turret.add(mk(merge([
    { geo: B(tu.w * 0.6, tu.h, 0.1), color: body, pos: [0, 0, 0], rot: [-0.14, 0, 0] },
    { geo: B(tu.w * 0.26, tu.h * 0.9, 0.09), color: body, pos: [-tu.w * 0.41, -0.05, -0.1], rot: [-0.14, 0.5, 0] },
    { geo: B(tu.w * 0.26, tu.h * 0.9, 0.09), color: body, pos: [tu.w * 0.41, -0.05, -0.1], rot: [-0.14, -0.5, 0] },
    { geo: B(tu.w * 0.6, 0.18, 0.1), color: dark, pos: [0, tu.h / 2 + 0.05, -0.12], rot: [-0.6, 0, 0] },
    { geo: B(0.5, 0.42, 0.9), color: dark, pos: [0, -0.4, -0.3] },                         // 포미
    { geo: B(0.16, 0.5, 0.16), color: STEEL, pos: [0.42, -0.2, -0.35] },                   // 조준기
  ])));
  gunPivot.position.set(0, -0.1, 0.1);
  barrel.add(mk(merge([
    { geo: C(0.09, 0.13, L, 10), color: dark, rot: ALONG_Z },
    { geo: C(0.17, 0.17, 0.6, 8), color: dark, pos: [0, 0, -L / 2 + 0.5], rot: ALONG_Z },
    { geo: B(0.4, 0.22, 0.42), color: STEEL, pos: [0, 0, L / 2 - 0.2] },
  ])));
}

// 보스 「요새전차」: 보조 포탑 2개 + 뒤쪽 엔진 블록(빛나는 약점) + 덧장갑
export function addBossParts(v, cfg, [body, dark], makeSub = null) {
  // 실사풍 모델(v.model)은 재질에 그림이 입혀져 있어 덧부품에 못 쓴다 → 덧부품용 재질을 따로 두고 v.tints 에 올린다 (격파 때 같이 그을리게)
  let mat = v.mat;
  if (v.model) { mat = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.78, metalness: 0.2, flatShading: true }); v.tints.push([mat, 0xffffff]); }
  const mk = (geo) => { const m = new THREE.Mesh(geo, mat); m.castShadow = true; m.receiveShadow = true; return m; };
  const S = cfg.sub, E = cfg.engine, h = cfg.hull;
  v.subs = S.mounts.map(([ox, oz]) => {
    const g = new THREE.Group();
    g.position.set(ox, S.y, oz);
    // 보조 포탑: 실사풍 모델이 있으면 그것을 줄여 쓰고(makeSub), 없으면 코드로 조립한다. g 의 첫 자식이 반동으로 밀리는 덩어리다
    const real = makeSub && makeSub(S);
    if (real) { g.add(real.obj); v.tints.push([real.mat, real.color]); }
    else g.add(mk(merge([
      { geo: taper(S.w, S.l, S.w * 0.72, S.l * 0.7, S.h), color: body },
      { geo: C(0.2, 0.2, 0.06, 8), color: dark, pos: [0, S.h / 2 + 0.03, -S.l * 0.1] },
      { geo: C(0.09, 0.11, S.gunLength, 8), color: dark, pos: [0, 0, S.l / 2 + S.gunLength / 2 - 0.2], rot: ALONG_Z },
      { geo: C(0.15, 0.15, 0.28, 8), color: STEEL, pos: [0, 0, S.l / 2 + S.gunLength - 0.34], rot: ALONG_Z },
    ])));
    v.group.add(g);
    return g;
  });
  const ez = -(h.l / 2 + E.l / 2 - E.overlap);
  const top = h.y + h.h / 2;
  v.group.add(mk(merge([
    { geo: B(E.w, E.h, E.l), color: dark, pos: [0, E.y, ez] },
    { geo: C(0.22, 0.22, 1.2, 8), color: STEEL, pos: [-E.w / 2 + 0.4, E.y + E.h / 2 + 0.5, ez] },
    { geo: C(0.22, 0.22, 1.2, 8), color: STEEL, pos: [E.w / 2 - 0.4, E.y + E.h / 2 + 0.5, ez] },
    // 보조 포탑 받침대 · 위쪽 장갑판 · 옆 치마
    ...S.mounts.map(([ox, oz]) => ({ geo: B(S.w + 0.5, S.y - S.h / 2 - top + 0.3, S.l + 0.5), color: dark, pos: [ox, (S.y - S.h / 2 + top) / 2 - 0.15, oz] })),
    // 위쪽 장갑판 · 옆 치마는 코드 조립 모델에만 (실사풍 모델에는 이미 있다)
    ...(v.model ? [] : [
      { geo: B(h.w * 0.7, 0.35, h.l * 0.45), color: body, pos: [0, top + 0.1, -h.l * 0.2] },
      { geo: B(0.25, h.h * 0.5, h.l * 0.9), color: dark, pos: [-h.w / 2 - 0.05, h.y + 0.1, 0] },
      { geo: B(0.25, h.h * 0.5, h.l * 0.9), color: dark, pos: [h.w / 2 + 0.05, h.y + 0.1, 0] },
    ]),
  ])));
  // 엔진 방열판: 뒤에서 보면 빨갛게 빛난다 (여기를 쏘라는 표시)
  const glow = new THREE.Mesh(merge([0, 1, 2, 3].map((i) => ({
    geo: B(E.w * 0.86, 0.14, 0.08), color: 0xffffff, pos: [0, E.y - E.h / 2 + 0.25 + i * 0.27, ez - E.l / 2 - 0.03],
  }))), new THREE.MeshBasicMaterial({ color: 0xff5a1e }));
  v.group.add(glow);
  v.glow = glow;
}

export function makeDroneMesh() {
  const mat = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.6, metalness: 0.4, flatShading: true });
  const g = new THREE.Group();
  const body = new THREE.Mesh(merge([
    { geo: taper(0.6, 0.9, 0.42, 0.6, 0.26), color: 0x3a3d40 },
    { geo: B(1.9, 0.07, 0.12), color: 0x2a2c2e, rot: [0, Math.PI / 4, 0] },
    { geo: B(1.9, 0.07, 0.12), color: 0x2a2c2e, rot: [0, -Math.PI / 4, 0] },
    ...[-1, 1].flatMap((a) => [-1, 1].map((b) => ({ geo: C(0.07, 0.09, 0.16, 6), color: 0x55585c, pos: [a * 0.67, 0.06, b * 0.67] }))),
    { geo: C(0.17, 0.2, 0.42, 8), color: 0x7a6426, pos: [0, -0.26, 0.05], rot: ALONG_Z },      // 폭약
    { geo: C(0.06, 0.17, 0.16, 8), color: 0xb03a2a, pos: [0, -0.26, 0.34], rot: ALONG_Z },     // 신관
    { geo: B(0.05, 0.05, 0.7), color: 0x2a2c2e, pos: [-0.3, -0.42, 0] },                       // 착륙 다리
    { geo: B(0.05, 0.05, 0.7), color: 0x2a2c2e, pos: [0.3, -0.42, 0] },
  ]), mat);
  body.castShadow = true;
  g.add(body);
  const rotors = new THREE.Mesh(merge([-1, 1].flatMap((a) => [-1, 1].map((b) => ({
    geo: C(0.38, 0.38, 0.02, 12), color: 0x8a8d90, pos: [a * 0.67, 0.16, b * 0.67],
  })))), new THREE.MeshBasicMaterial({ vertexColors: true, transparent: true, opacity: 0.45, depthWrite: false }));
  g.add(rotors);
  const light = new THREE.Mesh(new THREE.SphereGeometry(0.1, 8, 6), new THREE.MeshBasicMaterial({ color: 0xff2a1a }));
  light.position.set(0, 0.2, 0.3);
  g.add(light);
  return { group: g, rotors, light };
}

export function makePickupMesh(type) {
  const mat = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.5, emissive: type === 'repair' ? 0x103a14 : 0x3a2c08 });
  const parts = type === 'repair'
    ? [{ geo: B(1.2, 1.2, 1.2), color: 0x3f9a4a }, { geo: B(1.25, 0.25, 0.7), color: 0xffffff }, { geo: B(1.25, 0.7, 0.25), color: 0xffffff },
      { geo: B(0.7, 0.25, 1.25), color: 0xffffff }, { geo: B(0.25, 0.7, 1.25), color: 0xffffff }]
    : [{ geo: B(1.4, 0.9, 0.9), color: 0x9a7a2a }, { geo: B(1.45, 0.15, 0.95), color: 0x3a3020, pos: [0, 0.2, 0] },
      ...[-0.35, 0, 0.35].map((x) => ({ geo: C(0.13, 0.13, 0.5, 8), color: 0xe0b040, pos: [x, 0.6, 0] }))];
  const m = new THREE.Mesh(merge(parts), mat);
  m.castShadow = true;
  return m;
}

// ── 보병 분대: 사람 여럿이 판정 상자(hull) 안에 선다. 체력이 줄면 한 명씩 사라진다 (render.js 가 men[i].visible 로) ──
// 자리 [x, z] (분대 가운데 기준). 테스트에서도 쓴다
export function squadSpots(cfg) {
  const n = cfg.men || 4, r = Math.min(cfg.hull.w, cfg.hull.l) / 2 - 0.5, out = [];
  for (let i = 0; i < n; i++) {
    const a = (i / n) * Math.PI * 2 + 0.6;
    out.push([Math.sin(a) * r * (i % 2 ? 1 : 0.8), Math.cos(a) * r * (i % 2 ? 0.8 : 1)]);
  }
  return out;
}
export function makeSquadMesh(cfg, [body, dark]) {
  const mat = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.9, metalness: 0, flatShading: true });
  const g = new THREE.Group(), men = [];
  const top = cfg.hull.y + cfg.hull.h / 2, k = top / 1.7;      // 키를 판정 상자 높이에 맞춘다
  const geo = merge([
    { geo: B(0.42, 0.78 * k, 0.3), color: dark, pos: [0, 0.39 * k, 0] },                       // 다리
    { geo: B(0.56, 0.62 * k, 0.34), color: body, pos: [0, 1.09 * k, 0] },                      // 몸
    { geo: B(0.3, 0.28 * k, 0.3), color: dark, pos: [0, 1.54 * k, 0] },                        // 철모
    { geo: B(0.09, 0.09, 1.0), color: STEEL, pos: [0.3, 1.2 * k, 0.3] },                       // 로켓 발사관
  ]);
  geo.userData.shared = false;
  for (const [x, z] of squadSpots(cfg)) {
    const m = new THREE.Mesh(geo, mat);
    m.position.set(x, 0, z); m.castShadow = true;
    g.add(m); men.push(m);
  }
  const turret = new THREE.Group(), gunPivot = new THREE.Group(), barrel = new THREE.Group();
  turret.position.set(0, cfg.turret.y, 0);
  turret.add(gunPivot); gunPivot.add(barrel); g.add(turret);
  return { group: g, turret, gunPivot, barrel, barrelZ: 0, turretY: cfg.turret.y, mat, dead: false, men, squad: true };
}
