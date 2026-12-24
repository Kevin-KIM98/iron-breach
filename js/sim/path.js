// 길찾기: 전장을 칸으로 나눠 벽·바위를 돌아가는 길을 찾는다 (내 부대의 이동 명령용)
// 움직이는 것(다른 전차·잔해)은 여기서 보지 않는다 — 그건 ai.js 의 driveToward 가 그때그때 피한다
import { CONFIG } from '../config.js';

// 칸 지도: 벽·바위에서 pad m 안쪽의 칸은 막힌 칸. 벽·바위는 전투 중에 바뀌지 않으므로 한 번만 만든다
export function navGrid(world) {
  if (world.nav && world.nav.walls === world.walls && world.nav.rocks === world.rocks) return world.nav;
  const P = CONFIG.path, half = world.half, n = Math.ceil((half * 2) / P.cell);
  const blocked = new Uint8Array(n * n);
  for (let iz = 0; iz < n; iz++) for (let ix = 0; ix < n; ix++) {
    const x = -half + (ix + 0.5) * P.cell, z = -half + (iz + 0.5) * P.cell;
    let hit = false;
    for (const w of world.walls) {
      const c = Math.cos(w.yaw), s = Math.sin(w.yaw), dx = x - w.x, dz = z - w.z;
      if (Math.abs(dx * c - dz * s) <= w.hw + P.pad && Math.abs(dx * s + dz * c) <= w.hl + P.pad) { hit = true; break; }
    }
    if (!hit) for (const r of world.rocks) if (Math.hypot(x - r.x, z - r.z) <= r.r + P.pad) { hit = true; break; }
    blocked[iz * n + ix] = hit ? 1 : 0;
  }
  world.nav = { n, cell: P.cell, half, blocked, walls: world.walls, rocks: world.rocks };
  return world.nav;
}

const cellOf = (G, v) => Math.max(0, Math.min(G.n - 1, Math.floor((v + G.half) / G.cell)));
const centre = (G, i) => -G.half + (i + 0.5) * G.cell;

// 막힌 칸이면 가장 가까운 빈 칸
function freeCell(G, ix, iz) {
  if (!G.blocked[iz * G.n + ix]) return [ix, iz];
  for (let r = 1; r < G.n; r++) {
    let best = null, bd = Infinity;
    for (let dz = -r; dz <= r; dz++) for (let dx = -r; dx <= r; dx++) {
      if (Math.max(Math.abs(dx), Math.abs(dz)) !== r) continue;
      const x = ix + dx, z = iz + dz;
      if (x < 0 || z < 0 || x >= G.n || z >= G.n || G.blocked[z * G.n + x]) continue;
      const d = dx * dx + dz * dz;
      if (d < bd) { bd = d; best = [x, z]; }
    }
    if (best) return best;
  }
  return [ix, iz];
}

// 두 점 사이가 막힌 칸을 지나지 않는가
export function clearLine(G, x0, z0, x1, z1) {
  const d = Math.hypot(x1 - x0, z1 - z0), steps = Math.max(1, Math.ceil(d / (G.cell * 0.4)));
  for (let i = 0; i <= steps; i++) {
    const k = i / steps;
    if (G.blocked[cellOf(G, z0 + (z1 - z0) * k) * G.n + cellOf(G, x0 + (x1 - x0) * k)]) return false;
  }
  return true;
}

// (x0, z0) → (x1, z1) 로 가는 길목 [[x, z], …] (마지막이 도착점). 도착점이 막힌 곳이면 가장 가까운 빈 곳으로 바꾼다
export function findPath(world, x0, z0, x1, z1) {
  const G = navGrid(world), n = G.n;
  const [sx, sz] = freeCell(G, cellOf(G, x0), cellOf(G, z0));
  const gi = [cellOf(G, x1), cellOf(G, z1)];
  const goalFree = !G.blocked[gi[1] * n + gi[0]];
  const [gx, gz] = goalFree ? gi : freeCell(G, gi[0], gi[1]);
  const end = goalFree ? [x1, z1] : [centre(G, gx), centre(G, gz)];
  if (clearLine(G, x0, z0, end[0], end[1])) return [end];

  // A* (8방향, 모서리 스치기 금지)
  const N = n * n, g = new Float32Array(N).fill(Infinity), from = new Int32Array(N).fill(-1), closed = new Uint8Array(N);
  const start = sz * n + sx, goal = gz * n + gx;
  const h = (i) => { const dx = Math.abs((i % n) - gx), dz = Math.abs(Math.floor(i / n) - gz); return Math.max(dx, dz) + 0.4142 * Math.min(dx, dz); };
  const heap = [[h(start), start]];
  g[start] = 0;
  const push = (it) => {
    heap.push(it);
    let i = heap.length - 1;
    while (i > 0) { const p = (i - 1) >> 1; if (heap[p][0] <= heap[i][0]) break; [heap[p], heap[i]] = [heap[i], heap[p]]; i = p; }
  };
  const pop = () => {
    const top = heap[0], last = heap.pop();
    if (heap.length) {
      heap[0] = last;
      let i = 0;
      for (;;) {
        const l = i * 2 + 1, r = l + 1; let m = i;
        if (l < heap.length && heap[l][0] < heap[m][0]) m = l;
        if (r < heap.length && heap[r][0] < heap[m][0]) m = r;
        if (m === i) break;
        [heap[m], heap[i]] = [heap[i], heap[m]]; i = m;
      }
    }
    return top;
  };
  let found = false;
  while (heap.length) {
    const cur = pop()[1];
    if (closed[cur]) continue;
    closed[cur] = 1;
    if (cur === goal) { found = true; break; }
    const cx = cur % n, cz = Math.floor(cur / n);
    for (let dz = -1; dz <= 1; dz++) for (let dx = -1; dx <= 1; dx++) {
      if (!dx && !dz) continue;
      const x = cx + dx, z = cz + dz;
      if (x < 0 || z < 0 || x >= n || z >= n) continue;
      const i = z * n + x;
      if (G.blocked[i] || closed[i]) continue;
      if (dx && dz && (G.blocked[cz * n + x] || G.blocked[z * n + cx])) continue;
      const cost = g[cur] + (dx && dz ? 1.4142 : 1);
      if (cost < g[i]) { g[i] = cost; from[i] = cur; push([cost + h(i), i]); }
    }
  }
  if (!found) return [end];              // 막혀서 못 가는 곳: 곧장 가 본다 (끼이면 멈춘다)

  const cells = [];
  for (let i = goal; i !== -1; i = from[i]) cells.push([centre(G, i % n), centre(G, Math.floor(i / n))]);
  cells.reverse();
  cells[cells.length - 1] = end;
  // 곧게 펴기: 지금 자리에서 곧장 보이는 가장 먼 길목으로
  const out = [];
  let px = x0, pz = z0, i = 0;
  while (i < cells.length) {
    let j = cells.length - 1;
    while (j > i && !clearLine(G, px, pz, cells[j][0], cells[j][1])) j--;
    out.push(cells[j]);
    [px, pz] = cells[j];
    i = j + 1;
  }
  return out;
}
