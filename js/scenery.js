// 배경 (화면 전용 장식): 하늘 · 모래 언덕 · 바위 · 멀리 보이는 폐허 · 부서진 벽 · 잔돌 · 그을음 자국.
// 충돌·판정은 전부 js/sim 이 정한 그대로다 — 여기서는 생김새만 바꾼다. 숫자는 config.look (sky · scenery · skyline).
import * as THREE from '../vendor/three/three.module.js';
import { CONFIG } from './config.js';
import { getProp, onModelReady } from './modelassets.js';

// 고정된 난수 (볼 때마다 같은 배경이 나오게)
function seeded(seed) {
  let s = seed >>> 0;
  return () => ((s = (s * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff);
}
// 좌표로 정해지는 0~1 값 (벽마다·칸마다 늘 같은 값)
const hash = (a, b, c = 0) => { const v = Math.sin(a * 127.1 + b * 311.7 + c * 74.7) * 43758.5453; return v - Math.floor(v); };

// 부드러운 얼룩 무늬 (값 노이즈를 여러 겹 겹친 것). 0~1
function makeNoise(seed) {
  const N = 256, r = seeded(seed), t = new Float32Array(N * N);
  for (let i = 0; i < t.length; i++) t[i] = r();
  const at = (x, y) => t[((y & 255) << 8) | (x & 255)];
  const one = (x, y) => {
    const xi = Math.floor(x), yi = Math.floor(y), fx = x - xi, fy = y - yi;
    const u = fx * fx * (3 - 2 * fx), v = fy * fy * (3 - 2 * fy);
    const a = at(xi, yi), b = at(xi + 1, yi), c = at(xi, yi + 1), d = at(xi + 1, yi + 1);
    return a + (b - a) * u + (c - a) * v + (a - b - c + d) * u * v;
  };
  return (x, y, oct = 4) => {
    let s = 0, amp = 0.5, f = 1, sum = 0;
    for (let i = 0; i < oct; i++) { s += one(x * f + i * 17.3, y * f + i * 9.1) * amp; sum += amp; amp *= 0.5; f *= 2.03; }
    return s / sum;
  };
}
const smooth = (a, b, x) => { const t = Math.min(1, Math.max(0, (x - a) / (b - a))); return t * t * (3 - 2 * t); };
const rgb = (hex) => [(hex >> 16) & 255, (hex >> 8) & 255, hex & 255];

// ── 하늘: 지평선은 안개 색, 위로 갈수록 푸른빛, 해 주변은 밝게, 엷은 구름 ──
// 360도 그림 한 장을 기기에서 그려 배경으로 쓴다 (받을 파일 없음, 매 프레임 비용 없음)
export function skyPixel(dir, sunDir, noise, K = CONFIG.look.sky) {
  const [hx, hy, hz] = rgb(K.horizon), [mx, my, mz] = rgb(K.mid), [zx, zy, zz] = rgb(K.zenith);
  const y = Math.max(0, dir[1]);
  const a = smooth(0, 0.22, y), b = smooth(0.12, 0.85, y);
  let r = hx + (mx - hx) * a, g = hy + (my - hy) * a, bl = hz + (mz - hz) * a;
  r += (zx - r) * b; g += (zy - g) * b; bl += (zz - bl) * b;
  // 구름: 머리 위 평평한 층을 올려다본 것처럼 (지평선 쪽은 납작하게 몰리고 옅어진다)
  if (dir[1] > 0.015) {
    const k = K.cloudScale / (dir[1] + 0.16);
    const n = noise(dir[0] * k + 31, dir[2] * k + 7, 5);
    const cover = smooth(K.cloudCover, K.cloudCover + 0.22, n) * smooth(0.015, 0.16, dir[1]) * K.cloudAmount;
    if (cover > 0) {
      const lit = smooth(0.35, 0.8, noise(dir[0] * k * 0.6 + 3, dir[2] * k * 0.6 + 40, 3));
      const [cx, cy, cz] = rgb(K.cloud), [sx, sy, sz] = rgb(K.cloudShade);
      r += (sx + (cx - sx) * lit - r) * cover; g += (sy + (cy - sy) * lit - g) * cover; bl += (sz + (cz - sz) * lit - bl) * cover;
    }
  }
  // 해: 넓은 빛무리 + 작은 원반
  const d = Math.max(0, dir[0] * sunDir[0] + dir[1] * sunDir[1] + dir[2] * sunDir[2]);
  const glow = Math.pow(d, 6) * K.sunGlow * 0.5 + Math.pow(d, 90) * K.sunGlow + (d > 0.9993 ? 1 : 0);
  const [ux, uy, uz] = rgb(K.sun);
  r += (ux - r) * Math.min(1, glow); g += (uy - g) * Math.min(1, glow); bl += (uz - bl) * Math.min(1, glow);
  return [r, g, bl];
}

// 전장 모습: 기본(사막) 숫자 위에 테마(config.look.themes)의 숫자를 덮어쓴 것
export function lookFor(theme) {
  const L = CONFIG.look, T = L.themes[theme] || L.themes.desert;
  return { ...T, name: L.themes[theme] ? theme : 'desert', ground: { ...L.ground, ...T.ground }, road: { ...L.road, ...T.road }, sky: { ...L.sky, ...T.sky },
    dunes: { ...L.scenery.dunes, ...T.dunes } };
}
// 눈밭 무늬 (받아 오는 그림 없이 그린다): 흰 눈 + 얼룩 + 밭고랑 줄. 이어 붙여도 이음매가 안 보이게 가장자리를 넘는 점은 반대쪽에도 찍는다
let snowTex = null;
function snowTile(look) {
  if (snowTex) return snowTex;
  const N = 256, c = document.createElement('canvas'); c.width = c.height = N;
  const x = c.getContext('2d'), r = seeded(321), F = look.furrow;
  x.fillStyle = '#ffffff'; x.fillRect(0, 0, N, N);
  const dot = (px, py, rad, col) => {
    x.fillStyle = col;
    for (const ox of [-N, 0, N]) for (const oy of [-N, 0, N]) { x.beginPath(); x.arc(px + ox, py + oy, rad, 0, 6.3); x.fill(); }
  };
  for (let i = 0; i < 90; i++) dot(r() * N, r() * N, 8 + r() * 22, `rgba(${190 + r() * 30 | 0},${200 + r() * 30 | 0},${222 + r() * 20 | 0},.10)`);
  if (F) {
    x.strokeStyle = F.color; x.lineWidth = F.width;
    for (let i = 0; i < F.lines; i++) {
      const y0 = (i + 0.5) * N / F.lines;
      x.beginPath();
      for (let px = 0; px <= N; px += 8) x.lineTo(px, y0 + Math.sin(px / N * Math.PI * 4 + i) * 1.6);
      x.stroke();
    }
  }
  for (let i = 0; i < 500; i++) dot(r() * N, r() * N, 0.6 + r() * 1.3, r() < 0.5 ? 'rgba(140,150,168,.20)' : 'rgba(255,255,255,.7)');
  snowTex = new THREE.CanvasTexture(c);
  snowTex.colorSpace = THREE.SRGBColorSpace;
  return snowTex;
}
// 땅 무늬를 재질에 붙인다: 그림 파일(url) 또는 기기에서 그린 눈밭
function groundTile(mat, look, repeat, aniso) {
  if (look.ground.url) return applyTile(mat, look.ground.url, repeat, aniso);
  const tex = snowTile(look).clone();
  tex.wrapS = tex.wrapT = THREE.RepeatWrapping; tex.repeat.set(repeat, repeat); tex.anisotropy = aniso; tex.needsUpdate = true;
  mat.map = tex;
}

export function buildSky(scene, sunOff, K = CONFIG.look.sky) {
  const W = K.w, H = K.h;
  const c = document.createElement('canvas'); c.width = W; c.height = H;
  const ctx = c.getContext('2d');
  const img = ctx.createImageData(W, H), px = img.data;
  const sl = Math.hypot(sunOff.x, sunOff.y, sunOff.z), sun = [sunOff.x / sl, sunOff.y / sl, sunOff.z / sl];
  const noise = makeNoise(909);
  const [hx, hy, hz] = rgb(K.horizon);
  const cosU = new Float32Array(W), sinU = new Float32Array(W);
  for (let i = 0; i < W; i++) { const u = ((i + 0.5) / W - 0.5) * Math.PI * 2; cosU[i] = Math.cos(u); sinU[i] = Math.sin(u); }
  for (let j = 0; j < H; j++) {
    const el = (0.5 - (j + 0.5) / H) * Math.PI;           // 위쪽 줄 = 하늘 꼭대기
    const cy = Math.cos(el), sy = Math.sin(el);
    for (let i = 0; i < W; i++) {
      const o = (j * W + i) * 4;
      if (el < -0.03) { px[o] = hx; px[o + 1] = hy; px[o + 2] = hz; px[o + 3] = 255; continue; }   // 지평선 아래는 안개 색
      const p = skyPixel([cosU[i] * cy, sy, sinU[i] * cy], sun, noise, K);
      px[o] = p[0]; px[o + 1] = p[1]; px[o + 2] = p[2]; px[o + 3] = 255;
    }
  }
  ctx.putImageData(img, 0, 0);
  const tex = new THREE.CanvasTexture(c);
  tex.mapping = THREE.EquirectangularReflectionMapping;
  tex.colorSpace = THREE.SRGBColorSpace;
  scene.background = tex;
}

// ── 타일 텍스처: 다 받아지면 재질에 붙인다 (받기 전·실패 시에는 비슷한 단색으로 보인다) ──
const texLoader = new THREE.TextureLoader();
export function applyTile(mat, url, repeat, aniso) {
  texLoader.load(url, (tex) => {
    tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
    tex.repeat.set(repeat, repeat);
    tex.colorSpace = THREE.SRGBColorSpace;
    tex.anisotropy = aniso;
    mat.map = tex; mat.color.setHex(0xffffff); mat.needsUpdate = true;
  }, undefined, () => { /* 못 받으면 단색 그대로 */ });
}

// ── 땅: 모래 타일 위에 큰 얼룩(밝기 차이)을 입혀 같은 무늬가 반복돼 보이지 않게 ──
export function buildGround(scene, aniso, look = lookFor('desert')) {
  const G = look.ground, S = CONFIG.look.scenery, size = 900;
  const mat = new THREE.MeshStandardMaterial({ color: G.color, roughness: 1, vertexColors: true });
  groundTile(mat, look, size / G.tile, aniso);
  const warm = look.name === 'desert' ? 1 : 0;       // 사막: 어두운 곳은 살짝 붉게. 눈밭: 어두운 곳은 살짝 푸르게
  const geo = new THREE.PlaneGeometry(size, size, S.groundSeg, S.groundSeg).rotateX(-Math.PI / 2);
  const pos = geo.attributes.position, col = new Float32Array(pos.count * 3), noise = makeNoise(77);
  for (let i = 0; i < pos.count; i++) {
    const n = noise(pos.getX(i) / 55 + 40, pos.getZ(i) / 55 + 40, 3) - 0.5;
    const k = 1 + n * 2 * S.groundVar;
    col[i * 3] = warm ? k : k * (1 + n * 0.06); col[i * 3 + 1] = warm ? k * (1 - n * 0.06) : k; col[i * 3 + 2] = warm ? k * (1 - n * 0.14) : k * (1 - n * 0.05);
  }
  geo.setAttribute('color', new THREE.BufferAttribute(col, 3));
  const ground = new THREE.Mesh(geo, mat);
  ground.receiveShadow = true;
  scene.add(ground);
}

// ── 맵 둘레의 언덕 띠: 굴곡진 능선이 전장을 둘러싼다 (이어진 지형 한 장 — 장식, 맵 밖이라 갈 수 없는 곳) ──
const hillNoise = makeNoise(1234);
// 그 자리의 언덕 높이(m). 맵 안과 가장자리 바로 옆(start)은 0, 띠의 가운데가 가장 높고 reach 에서 다시 0 (테스트에서도 쓴다)
export function hillHeight(x, z, H, K = CONFIG.look.scenery.hills) {
  const d = Math.max(Math.abs(x), Math.abs(z)) - H - K.start;
  if (d <= 0 || d >= K.reach) return 0;
  // 띠 안에서는 굴곡 무늬의 마루(값이 0.5 인 곳)를 따라 능선이 제멋대로 뻗는다 → 가장자리와 나란한 둑처럼 보이지 않는다
  const t = d / K.reach, env = smooth(0, 0.3, t) * (1 - smooth(0.72, 1, t));
  const big = hillNoise(x / K.scale + 31, z / K.scale + 57, 3), crest = Math.pow(1 - Math.abs(2 * big - 1), 1.4), fine = hillNoise(x / (K.scale / 4) + 9, z / (K.scale / 4) + 3, 2);
  return env * (K.minH + crest * (K.maxH - K.minH) + (fine - 0.5) * 2 * K.rough);
}
// 언덕 격자의 칸들 [가로 번호, 세로 번호] — 맵 안쪽(평지)은 그리지 않는다. n = 한 변의 칸 수, x0 = 첫 줄의 좌표
export function hillCells(H, K = CONFIG.look.scenery.hills) {
  const E = H + K.start + K.reach, n = Math.ceil(2 * E / K.cell), cell = 2 * E / n, cells = [], inner = H + K.start - cell;
  for (let j = 0; j < n; j++) for (let i = 0; i < n; i++) {
    const x0 = -E + i * cell, z0 = -E + j * cell;
    if (Math.max(Math.abs(x0), Math.abs(x0 + cell)) < inner && Math.max(Math.abs(z0), Math.abs(z0 + cell)) < inner) continue;
    cells.push([i, j]);
  }
  return { n, cell, E, cells };
}
export function buildDunes(scene, H, aniso, look = lookFor('desert')) {
  const K = CONFIG.look.scenery.hills, { n, cell, E, cells } = hillCells(H, K), W = n + 1;
  const pos = new Float32Array(W * W * 3), col = new Float32Array(W * W * 3), uv = new Float32Array(W * W * 2), hs = new Float32Array(W * W);
  const warm = look.name === 'desert';
  for (let j = 0; j < W; j++) for (let i = 0; i < W; i++) {
    const k = j * W + i, x = -E + i * cell, z = -E + j * cell, h = hillHeight(x, z, H, K);
    hs[k] = h;
    pos[k * 3] = x; pos[k * 3 + 1] = h > 0 ? h - 0.05 : -0.6; pos[k * 3 + 2] = z;     // 평지 쪽 끝은 땅 밑으로 넣어 이음매가 안 보이게
    uv[k * 2] = x / K.tile; uv[k * 2 + 1] = z / K.tile;
  }
  // 색: 능선은 밝게, 골은 어둡게 (사막 = 붉은 그늘, 눈 = 푸른 그늘) + 큰 얼룩
  for (let k = 0; k < W * W; k++) {
    const x = pos[k * 3], z = pos[k * 3 + 2], t = Math.min(1, hs[k] / K.maxH), blot = hillNoise(x / 19 + 70, z / 19 + 11, 2) - 0.5;
    const v = 1 - (look.dunes.shade || K.shade) * (1 - t) + blot * 0.16;
    col[k * 3] = warm ? v : v * (1 - (1 - t) * 0.12); col[k * 3 + 1] = warm ? v * (1 - (1 - t) * 0.05) : v * (1 - (1 - t) * 0.05); col[k * 3 + 2] = warm ? v * (1 - (1 - t) * 0.13) : v;
  }
  const idx = [];
  for (const [i, j] of cells) { const a = j * W + i, b = a + 1, c = a + W, d = c + 1; idx.push(a, c, b, b, c, d); }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  geo.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
  geo.setIndex(idx);
  geo.computeVertexNormals();
  // 비탈은 더 어둡게: 위에서 내려다봐도 능선과 골이 또렷하게 보인다
  const nor = geo.attributes.normal;
  for (let k = 0; k < W * W; k++) { const f = 1 - K.slope * (1 - nor.getY(k)); col[k * 3] *= f; col[k * 3 + 1] *= f; col[k * 3 + 2] *= f; }
  geo.setAttribute('color', new THREE.BufferAttribute(col, 3));
  const mat = new THREE.MeshStandardMaterial({ color: look.dunes.color, roughness: 1, vertexColors: true });
  if (!look.dunes.plain) groundTile(mat, look, 1, aniso);
  const mesh = new THREE.Mesh(geo, mat);
  mesh.receiveShadow = true; mesh.castShadow = true;
  scene.add(mesh);
}

// ── 덤불·풀포기(사막) / 눈 더미·마른 덤불(설원): 평지가 밋밋하지 않게 무리 지어 흩뿌린다 (장식 — 밟고 지나간다) ──
const scrubNoise = makeNoise(4242);
export function scrubSpots(half, roads = [], walls = []) {
  const K = CONFIG.look.scenery.scrub, r = seeded(977), out = [];
  // 길은 비스듬할 수 있다(yaw) → 길 기준 좌표로 돌려서 본다
  const onRoad = (x, z) => roads.some(([rx, rz, w, l, yaw = 0]) => {
    const dx = x - rx, dz = z - rz, cs = Math.cos(yaw), sn = Math.sin(yaw);
    return Math.abs(dx * cs - dz * sn) < w / 2 + 1.2 && Math.abs(dx * sn + dz * cs) < l / 2 + 1.2;
  });
  const inWall = (x, z) => walls.some((w) => Math.hypot(x - w.x, z - w.z) < Math.max(w.hw, w.hl) + 0.6);
  let guard = 0;
  while (out.length < K.count && guard++ < K.count * 40) {
    const x = (r() * 2 - 1) * half, z = (r() * 2 - 1) * half, size = K.min + r() * r() * (K.max - K.min), turn = r() * 6.28, tone = r();
    if (scrubNoise(x / K.scale + 13, z / K.scale + 29, 2) < K.clump || onRoad(x, z) || inWall(x, z)) continue;     // 무리 지어 난다 (빈 곳은 빈 대로)
    out.push({ x, z, size, turn, tone });
  }
  return out;
}
export function buildScrub(scene, world, look = lookFor('desert')) {
  const K = CONFIG.look.scenery.scrub, pts = scrubSpots(world.half, world.roads, world.walls), colors = look.scrub || K.colors;
  if (!pts.length) return;
  const inst = new THREE.InstancedMesh(new THREE.IcosahedronGeometry(1, 0), new THREE.MeshStandardMaterial({ roughness: 1, flatShading: true }), pts.length);
  const o = new THREE.Object3D(), c = new THREE.Color();
  pts.forEach((p, i) => {
    const kind = Math.min(colors.length - 1, Math.floor(p.tone * colors.length)), low = look.name === 'snow' && kind < colors.length - 1;     // 눈 더미는 낮고 넓게 (마지막 색 = 마른 덤불)
    o.position.set(p.x, 0, p.z); o.rotation.set(0, p.turn, 0);
    o.scale.set(p.size * (low ? 1.7 : 1), p.size * (low ? 0.32 : 0.62), p.size * (low ? 1.3 : 0.9));
    o.updateMatrix(); inst.setMatrixAt(i, o.matrix);
    inst.setColorAt(i, c.setHex(colors[kind]).multiplyScalar(0.86 + (p.tone * 7 % 1) * 0.28));
  });
  inst.receiveShadow = true;
  scene.add(inst);
}

// ── 바위: 처음엔 각진 돌, 바위 모델이 준비되면 그것으로 바꾼다. 크기·자리는 충돌 판정(반지름 r)에 맞춘다 ──
export function buildRocks(scene, rocks) {
  const o = new THREE.Object3D();
  let inst = null, shadow = null;
  const make = () => {
    const prop = getProp('rock');
    if (inst) { scene.remove(inst); if (!inst.geometry.userData.shared) inst.geometry.dispose(); inst.material.dispose(); }
    if (prop && !shadow) {
      // 그림자는 삼각형이 적은 둥근 돌이 대신 드리운다 (바위 모델을 그림자용으로 한 번 더 그리지 않게). 화면에는 안 보인다
      shadow = new THREE.InstancedMesh(new THREE.IcosahedronGeometry(1, 1), new THREE.MeshBasicMaterial({ colorWrite: false, depthWrite: false }), Math.max(1, rocks.length));
      rocks.forEach((r, i) => { o.position.set(r.x, 0, r.z); o.rotation.set(0, 0, 0); o.scale.set(r.r * 0.95, r.r * 1.25, r.r * 0.95); o.updateMatrix(); shadow.setMatrixAt(i, o.matrix); });
      shadow.castShadow = true;
      scene.add(shadow);
    }
    if (prop) {
      const half = Math.max(prop.max[0], -prop.min[0], prop.max[2], -prop.min[2]), top = prop.max[1];
      inst = new THREE.InstancedMesh(prop.geo, new THREE.MeshStandardMaterial({ map: prop.map, color: CONFIG.look.scenery.rockColor, roughness: 1 }), Math.max(1, rocks.length));
      rocks.forEach((r, i) => {
        // 충돌은 반지름 r 인 원 → 모델 너비를 그 지름에 맞추고, 높이는 예전 돌과 같게 (r 의 1.3배), 방향만 제각각
        o.position.set(r.x, -r.r * 0.06, r.z); o.rotation.set(0, i * 2.4, 0);
        o.scale.set(r.r * 1.04 / half, r.r * 1.36 / top, r.r * 1.04 / half);
        o.updateMatrix(); inst.setMatrixAt(i, o.matrix);
      });
    } else {
      inst = new THREE.InstancedMesh(new THREE.IcosahedronGeometry(1, 1), new THREE.MeshStandardMaterial({ color: 0x8c7b66, roughness: 1, flatShading: true }), Math.max(1, rocks.length));
      rocks.forEach((r, i) => {
        o.position.set(r.x, r.y, r.z); o.scale.set(r.r, r.r * 0.85, r.r * 1.05);
        o.rotation.set(i * 0.7, i * 1.3, i * 0.4); o.updateMatrix(); inst.setMatrixAt(i, o.matrix);
      });
    }
    inst.castShadow = !prop; inst.receiveShadow = true;
    scene.add(inst);
  };
  make();
  if (!getProp('rock')) onModelReady((name) => { if (name === 'rock') make(); });
}

// ── 맵 밖 멀리 보이는 폐허: 가까운 것은 폐허 건물 모델, 먼 것은 안개에 묻힌 상자 실루엣 ──
// 자리 목록 (테스트에서도 쓴다): { a 각도, d 거리, w·h·l 크기, tower }
export function skylineSpots(center = 0) {
  const S = CONFIG.look.skyline, rnd = seeded(4242), out = [];
  for (let i = 0; i < S.count; i++) {
    const a = (i + rnd() * 0.7) / S.count * Math.PI * 2, d = center + S.near + rnd() * (S.far - S.near);
    const tower = rnd() < 0.18;
    const w = tower ? 6 + rnd() * 4 : 12 + rnd() * 22, h = tower ? S.towerMinH + rnd() * (S.towerMaxH - S.towerMinH) : 6 + rnd() * 13;
    out.push({ a, d, w, h, l: tower ? w : 8 + rnd() * 10, tower, turn: (rnd() - 0.5) * 0.6, k: rnd() });
  }
  return out;
}
// 그중 폐허 건물 모델로 그릴 자리: 탑이 아닌 것 가운데 가까운 순서로 S.ruins 개
export function ruinSpots(spots) {
  const S = CONFIG.look.skyline;
  return new Set(spots.map((s, i) => [s.d, i, s.tower]).filter((x) => !x[2]).sort((p, q) => p[0] - q[0]).slice(0, S.ruins).map((x) => x[1]));
}
// 상자 건물 한 채를 몇 칸으로 나눈다 (테스트에서도 쓴다): 칸마다 높이가 달라 무너진 윤곽이 된다. 한 칸은 원래 높이 그대로
export function buildingParts(s) {
  const S = CONFIG.look.skyline, n = s.tower ? 2 : 3 + Math.floor(s.k * 3), full = Math.floor(hash(s.a, s.k) * n), out = [];
  for (let i = 0; i < n; i++) {
    const drop = i === full ? 0 : hash(s.d, s.a, i) * S.boxDrop;
    out.push({ x0: -s.w / 2 + s.w / n * i, x1: -s.w / 2 + s.w / n * (i + 1), h: s.h * (1 - drop) });
  }
  return out;
}
// 건물 겉면 그림 (기기에서 그린다): 흙벽 + 어두운 창문 칸
function facadeTexture() {
  const S = CONFIG.look.skyline, N = 256, c = document.createElement('canvas'); c.width = c.height = N;
  const g = c.getContext('2d'), rnd = seeded(77), noise = makeNoise(31), img = g.createImageData(N, N);
  const [r0, g0, b0] = rgb(S.boxColor);
  for (let y = 0; y < N; y++) for (let x = 0; x < N; x++) {
    const k = 0.8 + noise(x / 28, y / 28, 3) * 0.4, o = (y * N + x) * 4;
    img.data[o] = Math.min(255, r0 * k); img.data[o + 1] = Math.min(255, g0 * k); img.data[o + 2] = Math.min(255, b0 * k); img.data[o + 3] = 255;
  }
  g.putImageData(img, 0, 0);
  const cell = N / S.boxWindows;
  for (let j = 0; j < S.boxWindows; j++) for (let i = 0; i < S.boxWindows; i++) {
    if (rnd() < 0.12) continue;                                   // 막힌 창
    const w = cell * 0.3, h = cell * 0.46, x = i * cell + (cell - w) / 2, y = j * cell + cell * 0.22;
    g.fillStyle = 'rgba(30,22,16,0.9)'; g.fillRect(x, y, w, h);
    g.fillStyle = 'rgba(0,0,0,0.22)'; g.fillRect(x - 2, y + h, w + 4, cell * 0.1);    // 창 아래 얼룩
    g.fillStyle = 'rgba(255,240,215,0.25)'; g.fillRect(x - 2, y - 3, w + 4, 3);       // 창 위 턱
  }
  const tex = new THREE.CanvasTexture(c);
  tex.wrapS = tex.wrapT = THREE.RepeatWrapping; tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}
// 상자 건물 전부를 한 덩어리로 (창문 무늬 + 층진 윤곽)
function boxBuildings(spots) {
  const S = CONFIG.look.skyline, pos = [], nor = [], uv = [], col = [];
  const v = new THREE.Vector3(), m = new THREE.Matrix4(), e = new THREE.Euler();
  // 면 하나(사각형): 네 꼭짓점(건물 기준 좌표) · 법선 · 무늬 좌표 · 밝기
  const quad = (pts, nrm, uvs, shades) => {
    for (const i of [0, 1, 2, 0, 2, 3]) {
      v.set(...pts[i]).applyMatrix4(m); pos.push(v.x, v.y, v.z);
      v.set(...nrm).transformDirection(m); nor.push(v.x, v.y, v.z);
      uv.push(uvs[i][0], uvs[i][1]); col.push(shades[i], shades[i], shades[i]);
    }
  };
  for (const s of spots) {
    e.set(0, s.a + s.turn, 0);
    m.makeRotationFromEuler(e).setPosition(Math.sin(s.a) * s.d, -1, Math.cos(s.a) * s.d);
    const parts = buildingParts(s), z = s.l / 2, U = S.boxTile, tone = 0.86 + s.k * 0.28, lo = tone * S.boxBaseShade, uo = hash(s.a, s.d);
    parts.forEach((p, i) => {
      const { x0, x1, h } = p, u0 = x0 / U + uo, u1 = x1 / U + uo, t = h / U, top = tone * 0.8;
      quad([[x0, 0, z], [x1, 0, z], [x1, h, z], [x0, h, z]], [0, 0, 1], [[u0, 0], [u1, 0], [u1, t], [u0, t]], [lo, lo, tone, tone]);
      quad([[x1, 0, -z], [x0, 0, -z], [x0, h, -z], [x1, h, -z]], [0, 0, -1], [[u1, 0], [u0, 0], [u0, t], [u1, t]], [lo, lo, tone, tone]);
      quad([[x0, h, z], [x1, h, z], [x1, h, -z], [x0, h, -z]], [0, 1, 0], [[0, 0], [0, 0], [0, 0], [0, 0]], [top, top, top, top]);
      // 옆면: 이웃 칸보다 높은 만큼만 보이지만, 간단히 전부 그린다 (삼각형 몇 개 차이)
      const side = (x, sx) => quad([[x, 0, sx * z], [x, 0, -sx * z], [x, h, -sx * z], [x, h, sx * z]], [sx, 0, 0],
        [[uo, 0], [uo + s.l / U, 0], [uo + s.l / U, t], [uo, t]], [lo, lo, tone, tone]);
      if (i === 0 || parts[i - 1].h < h) side(x0, -1);
      if (i === parts.length - 1 || parts[i + 1].h < h) side(x1, 1);
    });
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  geo.setAttribute('normal', new THREE.Float32BufferAttribute(nor, 3));
  geo.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  geo.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
  return geo;
}
export function buildSkyline(scene, center = 0) {
  const S = CONFIG.look.skyline, spots = skylineSpots(center), o = new THREE.Object3D();
  const boxMat = new THREE.MeshStandardMaterial({ map: facadeTexture(), roughness: 1, vertexColors: true });
  let group = null;
  const make = () => {
    if (group) { scene.remove(group); group.children[0].geometry.dispose(); }
    group = new THREE.Group();
    const prop = getProp('ruin'), ruins = prop ? ruinSpots(spots) : new Set();
    group.add(new THREE.Mesh(boxBuildings(spots.filter((_, i) => !ruins.has(i))), boxMat));
    if (prop) {
      // 네 방향으로 나눠 그린다 → 보이지 않는 쪽은 통째로 건너뛴다 (삼각형 아끼기)
      const mat = new THREE.MeshStandardMaterial({ map: prop.map, color: S.ruinColor, roughness: 1 });
      const hModel = prop.max[1], byQuad = [[], [], [], []];
      for (const i of ruins) byQuad[Math.floor(((spots[i].a % (Math.PI * 2)) / (Math.PI / 2))) % 4].push(spots[i]);
      for (const list of byQuad) {
        if (!list.length) continue;
        const mesh = new THREE.InstancedMesh(prop.geo, mat, list.length);
        list.forEach((s, i) => {
          const h = S.ruinMinH + s.k * (S.ruinMaxH - S.ruinMinH), k = h / hModel;
          const sink = hash(s.a, s.d) * S.ruinSink;          // 일부는 아래층이 모래에 묻혀 낮게 보인다
          o.position.set(Math.sin(s.a) * s.d, -h * sink, Math.cos(s.a) * s.d);
          o.rotation.set(0, s.a + Math.PI * 0.75 + s.turn, 0);   // 창문 있는 모서리가 맵 안쪽을 보게
          o.scale.set(k * (0.85 + hash(s.d, s.a) * 0.4), k, k * (0.85 + hash(s.a, s.k) * 0.4));
          o.updateMatrix(); mesh.setMatrixAt(i, o.matrix);
        });
        mesh.computeBoundingSphere();
        group.add(mesh);
      }
    }
    scene.add(group);
  };
  make();
  if (!getProp('ruin')) onModelReady((name) => { if (name === 'ruin') make(); });
}

// ── 벽: 윗선이 들쭉날쭉한 무너진 벽 (칸마다 높이가 조금씩 다르다). 판정 상자보다 높아지지는 않는다 ──
// 칸 목록 (테스트에서도 쓴다): [{ x0, x1 벽 길이 방향 구간, drop 낮아진 높이 }]
export function wallColumns(w) {
  const S = CONFIG.look.scenery, len = w.hw * 2, n = Math.max(2, Math.round(len / S.wallSeg)), seg = len / n, out = [];
  for (let i = 0; i < n; i++) {
    const end = i === 0 || i === n - 1;
    const drop = hash(w.x, w.z, i) * S.wallDrop + (end ? hash(w.z, w.x, i + 9) * S.wallEndDrop : 0);
    out.push({ x0: -w.hw + seg * i, x1: -w.hw + seg * (i + 1), drop });
  }
  return out;
}
// 벽 전체를 한 덩어리로. 반환: hide(id) 부서진 벽 지우기, tint(id, key, k) 손상된 벽 어둡게
export function buildWalls(scene, list, aniso) {
  const Wl = CONFIG.look.wall, S = CONFIG.look.scenery, N = 36;
  const mat = new THREE.MeshStandardMaterial({ color: Wl.color, roughness: 0.95, vertexColors: true });
  applyTile(mat, Wl.url, 1, aniso);
  const base = new THREE.BoxGeometry(1, 1, 1).toNonIndexed();
  const cols = list.map(wallColumns), total = cols.reduce((a, c) => a + c.length, 0);
  const pos = new Float32Array(total * N * 3), nor = new Float32Array(total * N * 3);
  const uv = new Float32Array(total * N * 2), col = new Float32Array(total * N * 3), shade = new Float32Array(total * N);
  const m = new THREE.Matrix4(), q = new THREE.Quaternion(), v = new THREE.Vector3(), n = new THREE.Vector3(), up = new THREE.Vector3(0, 1, 0);
  const range = new Map(), seenHp = new Map();
  let k = 0;
  list.forEach((w, wi) => {
    const first = k * N;
    q.setFromAxisAngle(up, w.yaw);
    const c = Math.cos(w.yaw), s = Math.sin(w.yaw), off = (w.x * 0.37 + w.z * 0.61) % 1;       // 벽마다 무늬 시작 위치를 다르게
    for (const cl of cols[wi]) {
      const sx = cl.x1 - cl.x0, sy = w.hh * 2 - cl.drop, sz = w.hl * 2, lx = (cl.x0 + cl.x1) / 2;
      m.compose(new THREE.Vector3(w.x + lx * c, w.y - cl.drop / 2, w.z - lx * s), q, new THREE.Vector3(sx, sy, sz));
      for (let i = 0; i < N; i++) {
        v.fromBufferAttribute(base.attributes.position, i);
        const bx = v.x, by = v.y;                      // 단위 상자 안에서의 자리 (-0.5 ~ 0.5)
        v.applyMatrix4(m);
        n.fromBufferAttribute(base.attributes.normal, i).applyQuaternion(q);
        const face = Math.floor(i / 6);                // 0·1 = ±x(옆면), 2·3 = ±y(윗·아랫면), 4·5 = ±z(앞·뒷면)
        const o = k * N + i;
        // 무늬가 칸을 넘어 이어지도록 벽 길이 방향 자리(cl.x0 + …)를 기준으로 UV 를 잡는다
        const along = cl.x0 + (bx + 0.5) * sx + w.hw;
        uv[o * 2] = (face < 2 ? base.attributes.uv.getX(i) * sz : along) / Wl.tile + off;
        uv[o * 2 + 1] = (face === 2 || face === 3 ? base.attributes.uv.getY(i) * sz : (by + 0.5) * sy) / Wl.tile;
        pos[o * 3] = v.x; pos[o * 3 + 1] = v.y; pos[o * 3 + 2] = v.z;
        nor[o * 3] = n.x; nor[o * 3 + 1] = n.y; nor[o * 3 + 2] = n.z;
        // 아래쪽은 흙먼지로 어둡게, 깨진 윗면은 밝게
        shade[o] = face === 2 ? 1.08 : S.wallBaseShade + (1 - S.wallBaseShade) * smooth(0, 0.55, (by + 0.5) * sy / (w.hh * 2));
        col[o * 3] = col[o * 3 + 1] = col[o * 3 + 2] = shade[o];
      }
      k++;
    }
    range.set(w.id, [first, k * N]);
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
      const r = range.get(id); if (!r) return;
      for (let i = r[0]; i < r[1]; i++) geo.attributes.position.setXYZ(i, 0, -9, 0);
      geo.attributes.position.needsUpdate = true;
    },
    tint(id, key, c) {
      if (seenHp.get(id) === key) return;
      seenHp.set(id, key);
      const r = range.get(id); if (!r) return;
      for (let i = r[0]; i < r[1]; i++) geo.attributes.color.setXYZ(i, c * shade[i], c * shade[i], c * shade[i]);
      geo.attributes.color.needsUpdate = true;
    },
  };
}

// ── 잔돌 · 벽 밑 잔해 · 그을음 자국 (밟고 지나가는 장식) ──
// 잔돌 자리 (테스트에서도 쓴다): 길 위는 피한다
export function pebbleSpots(half, roads) {
  const S = CONFIG.look.scenery, r = seeded(555), out = [];
  const onRoad = (x, z) => roads.some(([rx, rz, w, l]) => Math.abs(x - rx) < w / 2 + 0.6 && Math.abs(z - rz) < l / 2 + 0.6);
  let guard = 0;
  while (out.length < S.pebbles && guard++ < S.pebbles * 20) {
    const x = (r() * 2 - 1) * half, z = (r() * 2 - 1) * half, size = S.pebbleMin + r() * r() * (S.pebbleMax - S.pebbleMin);
    if (!onRoad(x, z)) out.push({ x, z, size, turn: r() * 6.28, tone: r() });
  }
  return out;
}
// ── 숲: 침엽수를 숲 구역(world.woods) 안에 흩뿌린다 (전부 인스턴스 한 번에). 장식일 뿐 — 숨겨 주는 규칙은 js/sim ──
// 나무 자리 (테스트에서도 쓴다): 구역 안의 격자를 조금씩 흩뜨린 점
// roads 를 주면 길 위(길 폭 + roadGap)에는 나무를 세우지 않는다 (숲을 지나는 길)
export function treeSpots(woods, roads = []) {
  const Wd = CONFIG.look.woods, r = seeded(2024), out = [];
  const onRoad = (x, z) => roads.some(([rx, rz, rw, rl, yaw = 0]) => {
    const dx = x - rx, dz = z - rz, c = Math.cos(yaw), sn = Math.sin(yaw);
    return Math.abs(dx * c - dz * sn) <= rw / 2 + Wd.roadGap && Math.abs(dx * sn + dz * c) <= rl / 2 + Wd.roadGap;
  });
  for (const w of woods) {
    const c = Math.cos(w.yaw), sn = Math.sin(w.yaw);
    const nx = Math.max(1, Math.round(w.hw * 2 / Wd.spacing)), nz = Math.max(1, Math.round(w.hl * 2 / Wd.spacing));
    for (let i = 0; i < nx; i++) for (let j = 0; j < nz; j++) {
      const lx = clampTo(-w.hw + (i + 0.5) * (w.hw * 2 / nx) + (r() - 0.5) * 2 * Wd.jitter, w.hw), lz = clampTo(-w.hl + (j + 0.5) * (w.hl * 2 / nz) + (r() - 0.5) * 2 * Wd.jitter, w.hl);
      const h = Wd.minH + r() * (Wd.maxH - Wd.minH);
      const x = w.x + lx * c + lz * sn, z = w.z - lx * sn + lz * c, turn = r() * 6.28, tone = r();
      if (out.length < Wd.maxTrees && !onRoad(x, z)) out.push({ x, z, h, turn, tone });
    }
  }
  return out;
}
const clampTo = (v, m) => Math.max(-m, Math.min(m, v));
export function buildWoods(scene, woods, look = lookFor('desert'), roads = []) {
  if (!woods || !woods.length) return null;
  const Wd = CONFIG.look.woods, spots = treeSpots(woods, roads), snowy = look.name === 'snow';
  // 나무 하나: 줄기 + 원뿔 3단 (높이 1 · 아래 반지름 1 기준 → 인스턴스마다 늘린다). 눈밭에서는 잎 위쪽이 하얗다
  const pos = [], nor = [], col = [], cTrunk = new THREE.Color(Wd.trunk), cLeaf = new THREE.Color(Wd.leaf), cSnow = new THREE.Color(Wd.snowLeaf), c = new THREE.Color();
  const add = (geo, paint) => {
    const g = geo.toNonIndexed(), P = g.attributes.position.array, Nn = g.attributes.normal.array;
    for (let i = 0; i < P.length; i += 3) {
      pos.push(P[i], P[i + 1], P[i + 2]); nor.push(Nn[i], Nn[i + 1], Nn[i + 2]);
      paint(P[i + 1], Nn[i + 1]); col.push(c.r, c.g, c.b);
    }
  };
  add(new THREE.CylinderGeometry(0.09, 0.13, 0.28, 5, 1, true).translate(0, 0.14, 0), () => c.copy(cTrunk));
  [[0.2, 0.5, 1], [0.42, 0.74, 0.74], [0.64, 1, 0.46]].forEach(([y0, y1, rad]) => {
    add(new THREE.ConeGeometry(rad, y1 - y0, 7, 1, true).translate(0, (y0 + y1) / 2, 0), (y) => {
      const k = (y - y0) / (y1 - y0);
      c.copy(cLeaf).multiplyScalar(0.8 + k * 0.35);
      if (snowy) c.lerp(cSnow, Math.min(1, 0.25 + k * 0.75));
    });
  });
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  geo.setAttribute('normal', new THREE.Float32BufferAttribute(nor, 3));
  geo.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
  const inst = new THREE.InstancedMesh(geo, new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 1, flatShading: true, side: THREE.DoubleSide }), Math.max(1, spots.length));
  const o = new THREE.Object3D(), tint = new THREE.Color();
  spots.forEach((s, i) => {
    o.position.set(s.x, 0, s.z); o.rotation.set(0, s.turn, 0);
    const rad = Wd.radius * (0.8 + s.tone * 0.4) * (s.h / Wd.maxH + 0.25);
    o.scale.set(rad, s.h, rad); o.updateMatrix(); inst.setMatrixAt(i, o.matrix);
    inst.setColorAt(i, tint.setScalar(0.85 + s.tone * 0.3));
  });
  inst.castShadow = true; inst.receiveShadow = true;
  scene.add(inst);
  // 숲 바닥: 구역이 어디까지인지 보이게 살짝 어둡게 (전부 한 덩어리)
  const fp = [];
  woods.forEach((w, i) => {
    const cs = Math.cos(w.yaw), sn = Math.sin(w.yaw), y = 0.035 + i * 0.0005;
    const pt = (lx, lz) => [w.x + lx * cs + lz * sn, y, w.z - lx * sn + lz * cs];
    const a = pt(-w.hw, -w.hl), b = pt(-w.hw, w.hl), d = pt(w.hw, w.hl), e = pt(w.hw, -w.hl);
    fp.push(...a, ...b, ...d, ...a, ...d, ...e);
  });
  const fg = new THREE.BufferGeometry();
  fg.setAttribute('position', new THREE.Float32BufferAttribute(fp, 3));
  const floor = new THREE.Mesh(fg, new THREE.MeshBasicMaterial({ color: Wd.floor, transparent: true, opacity: Wd.floorOpacity, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -2 }));
  scene.add(floor);
  return { inst, floor, count: spots.length, triangles: (pos.length / 9) * spots.length + woods.length * 2 };
}

export function buildDebris(scene, world, look = lookFor('desert')) {
  const S = CONFIG.look.scenery, o = new THREE.Object3D(), c = new THREE.Color();
  const stones = pebbleSpots(world.half, world.roads);
  // 벽 밑 잔해: 벽 양쪽 바닥에 벽돌 조각
  const rubble = [];
  for (const w of world.walls) {
    const cs = Math.cos(w.yaw), sn = Math.sin(w.yaw);
    for (let i = 0; i < S.rubblePerWall; i++) {
      const lx = (hash(w.x, w.z, i + 20) * 2 - 1) * w.hw, lz = (i % 2 ? 1 : -1) * (w.hl + 0.25 + hash(w.z, w.x, i + 30) * 0.9);
      rubble.push({ x: w.x + lx * cs + lz * sn, z: w.z - lx * sn + lz * cs, size: 0.16 + hash(w.x, i, w.z) * 0.3, turn: i * 1.7, tone: hash(i, w.x, w.z) });
    }
  }
  const inst = new THREE.InstancedMesh(new THREE.IcosahedronGeometry(1, 0), new THREE.MeshStandardMaterial({ roughness: 1, flatShading: true }), stones.length + rubble.length);
  [...stones, ...rubble].forEach((p, i) => {
    o.position.set(p.x, p.size * 0.25, p.z); o.rotation.set(p.turn, p.turn * 1.7, p.turn * 0.6);
    o.scale.set(p.size * 1.2, p.size * 0.7, p.size);
    o.updateMatrix(); inst.setMatrixAt(i, o.matrix);
    if (i < stones.length) c.setHex(look.pebble).multiplyScalar(0.8 + p.tone * 0.45);
    else c.setHex(CONFIG.look.wall.color).multiplyScalar(0.62 + p.tone * 0.35);
    inst.setColorAt(i, c);
  });
  inst.receiveShadow = true;
  scene.add(inst);

  // 그을음 자국: 포탄이 떨어졌던 자리처럼 땅이 검게 그을린 둥근 얼룩 (전부 한 덩어리)
  const cv = document.createElement('canvas'); cv.width = cv.height = 128;
  const ctx = cv.getContext('2d'), g = ctx.createRadialGradient(64, 64, 4, 64, 64, 64);
  g.addColorStop(0, 'rgba(38,30,24,1)'); g.addColorStop(0.35, 'rgba(46,36,28,.8)'); g.addColorStop(0.7, 'rgba(60,46,34,.3)'); g.addColorStop(1, 'rgba(60,46,34,0)');
  ctx.fillStyle = g; ctx.fillRect(0, 0, 128, 128);
  const tex = new THREE.CanvasTexture(cv); tex.colorSpace = THREE.SRGBColorSpace;
  const r = seeded(808), pos = [], uv = [];
  for (let i = 0; i < S.scorch; i++) {
    const x = (r() * 2 - 1) * world.half * 0.92, z = (r() * 2 - 1) * world.half * 0.92, h = (S.scorchMin + r() * (S.scorchMax - S.scorchMin)) / 2, y = 0.04 + i * 0.0004;
    if (Math.hypot(x - world.player.x, z - world.player.z) < 10) continue;      // 출발 자리는 깨끗하게
    pos.push(x - h, y, z - h, x - h, y, z + h, x + h, y, z + h, x - h, y, z - h, x + h, y, z + h, x + h, y, z - h);
    uv.push(0, 0, 0, 1, 1, 1, 0, 0, 1, 1, 1, 0);
  }
  if (pos.length) {
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    geo.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
    scene.add(new THREE.Mesh(geo, new THREE.MeshBasicMaterial({ map: tex, transparent: true, opacity: look.scorchOpacity, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -3 })));
  }
}
