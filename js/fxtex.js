// 폭발·연기 입자의 무늬: 매끈한 동그라미 대신 뭉게뭉게한 연기 덩이 · 너울거리는 불꽃 덩이를 계산해 만든다
// (받을 그림 파일 없음 · three.js·DOM 을 모른다 — 숫자 배열만 돌려준다. 숫자는 config.look.fx.puff)
// 한 장에 서로 다른 덩이 4개(2×2). 칸마다: R = 밝기(연기: 위쪽이 햇빛을 받아 밝다 / 불꽃: 가운데가 뜨겁다), G = 짙기(투명도), 가장자리는 항상 0
import { CONFIG } from './config.js';

function seeded(seed) {
  let s = seed >>> 0;
  return () => ((s = (s * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff);
}
function makeNoise(seed) {
  const N = 64, r = seeded(seed), t = new Float32Array(N * N);
  for (let i = 0; i < t.length; i++) t[i] = r();
  const at = (x, y) => t[((y & 63) << 6) | (x & 63)];
  const one = (x, y) => {
    const xi = Math.floor(x), yi = Math.floor(y), fx = x - xi, fy = y - yi;
    const u = fx * fx * (3 - 2 * fx), v = fy * fy * (3 - 2 * fy);
    const a = at(xi, yi), b = at(xi + 1, yi), c = at(xi, yi + 1), d = at(xi + 1, yi + 1);
    return a + (b - a) * u + (c - a) * v + (a - b - c + d) * u * v;
  };
  return (x, y, oct) => {
    let s = 0, amp = 0.5, f = 1, sum = 0;
    for (let i = 0; i < oct; i++) { s += one(x * f + i * 13.7, y * f + i * 7.3) * amp; sum += amp; amp *= 0.5; f *= 2.07; }
    return s / sum;
  };
}
const clamp01 = (v) => (v < 0 ? 0 : v > 1 ? 1 : v);
const smooth = (a, b, x) => { const t = clamp01((x - a) / (b - a)); return t * t * (3 - 2 * t); };

// 덩이 하나의 짙기(0~1): 둥근 바탕을 굴곡 무늬로 일그러뜨리고(가장자리가 들쭉날쭉), 안쪽에도 짙고 옅은 결을 넣는다
// kind: 'smoke' = 둥글둥글 뭉친 덩이 / 'fire' = 결이 가늘고 가장자리가 갈라진 덩이
function density(noise, kind, K, u, v, ox, oy) {
  const P = K[kind];
  // 자리 흔들기(굽이치는 결)
  const wx = noise(u * P.warpScale + ox, v * P.warpScale + oy, 2) - 0.5, wy = noise(u * P.warpScale + ox + 31, v * P.warpScale + oy + 17, 2) - 0.5;
  const x = u + wx * P.warp, y = v + wy * P.warp;
  const r = Math.hypot(x, y);
  const n = noise(x * P.scale + ox + 5, y * P.scale + oy + 9, P.octaves);
  // 가장자리 반지름이 무늬에 따라 들쭉날쭉 → 뭉게뭉게한 윤곽. 칸 가장자리(r ≥ 1)에서는 반드시 0
  const edge = P.radius + (n - 0.5) * P.ragged;
  const body = 1 - smooth(edge - P.soft, edge, r);
  const guard = 1 - smooth(0.86, 0.98, Math.hypot(u, v));
  return clamp01(body * (P.fill + (1 - P.fill) * n * 1.6)) * guard;
}

// kind 의 덩이 4개를 2×2 로 담은 그림. data = RGBA(0~255) 배열, size = 한 변의 화소 수, cell = 덩이 한 칸의 화소 수
export function puffAtlas(kind, K = CONFIG.look.fx.puff) {
  const cell = K.cell, size = cell * 2, data = new Uint8Array(size * size * 4);
  const noise = makeNoise(kind === 'fire' ? 7771 : 4409);
  const d = new Float32Array(cell * cell);
  for (let c = 0; c < 4; c++) {
    const cx = (c % 2) * cell, cy = Math.floor(c / 2) * cell, ox = c * 19.3 + 3, oy = c * 11.9 + 8;
    for (let j = 0; j < cell; j++) for (let i = 0; i < cell; i++) {
      d[j * cell + i] = density(noise, kind, K, ((i + 0.5) / cell) * 2 - 1, ((j + 0.5) / cell) * 2 - 1, ox, oy);
    }
    for (let j = 0; j < cell; j++) for (let i = 0; i < cell; i++) {
      const v = d[j * cell + i], o = ((cy + j) * size + cx + i) * 4;
      let shade;
      if (kind === 'fire') {
        // 뜨거운 정도: 짙은 가운데가 가장 뜨겁다
        shade = clamp01(v * v * 1.25);
      } else {
        // 햇빛: 위쪽(그림의 위 = 작은 j)으로 갈수록 옅어지는 곳(덩이의 윗면)이 밝고, 아랫면은 어둡다 + 큰 덩이의 위쪽이 더 밝다
        const up = d[Math.max(0, j - 2) * cell + i], dn = d[Math.min(cell - 1, j + 2) * cell + i];
        shade = clamp01(K.smoke.ambient + (dn - up) * K.smoke.light + (0.5 - (j + 0.5) / cell) * K.smoke.top);
      }
      data[o] = Math.round(shade * 255); data[o + 1] = Math.round(v * 255); data[o + 2] = 0; data[o + 3] = 255;
    }
  }
  return { data, size, cell };
}

// 무한궤도 자국 한 토막의 무늬 (길이 방향으로 이어 붙는다): 가로줄 홈(궤도 마디가 눌린 자리) + 양옆으로 밀려 올라온 흙·눈
// R = 밝기(0 = 깊게 눌린 홈 … 1 = 밀려 올라온 둔덕), G = 짙기(투명도), 양옆 끝은 0. w × h 화소, 숫자는 config.look.fx.tread
export function treadTile(K = CONFIG.look.fx.tread) {
  const w = K.texW, h = K.texH, data = new Uint8Array(w * h * 4), noise = makeNoise(2203);
  for (let j = 0; j < h; j++) for (let i = 0; i < w; i++) {
    const u = ((i + 0.5) / w) * 2 - 1, v = (j + 0.5) / h, a = Math.abs(u);
    // 얼룩(길이 방향으로 이어지게 두 장을 섞는다)
    const n = noise(u * 2.5 + 7, v * 6, 2) * (1 - v) + noise(u * 2.5 + 7, (v - 1) * 6, 2) * v;
    const inside = 1 - smooth(K.body - 0.08, K.body + 0.06, a);                                   // 궤도가 지나간 자리
    const ridge = smooth(K.body - 0.08, K.body + 0.08, a) * (1 - smooth(0.86, 1, a));             // 옆으로 밀려난 둔덕
    const ph = (v * K.cleats + a * K.chevron) % 1;                                                // 마디 홈 (가운데가 앞선 ∧ 모양)
    const bar = smooth(0.1, 0.26, ph) * (1 - smooth(0.6, 0.78, ph));
    const shade = clamp01(inside * (K.flat - K.groove * bar) + (1 - inside) * (0.5 + 0.5 * ridge) + (n - 0.5) * K.noise);
    const alpha = clamp01((inside * (K.fill + (1 - K.fill) * bar) + (1 - inside) * K.ridge * ridge) * (0.75 + n * 0.5)) * (1 - smooth(0.8, 0.95, a));
    const o = (j * w + i) * 4;
    data[o] = Math.round(shade * 255); data[o + 1] = Math.round(alpha * 255); data[o + 2] = 0; data[o + 3] = 255;
  }
  return { data, w, h };
}
