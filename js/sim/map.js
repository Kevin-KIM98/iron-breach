// 맵 배치 데이터 (사격장 / 기지 탈환 미션 전장)
import { CONFIG } from '../config.js';
import { DEG } from './math.js';

let nextId = 100000;
export const newId = () => nextId++;

const wall = (x, z, len, yawDeg, hp = CONFIG.wall.hp) => ({
  id: newId(), x, z, yaw: yawDeg * DEG, hw: len / 2, hh: 1.4, hl: 0.45, y: 1.4, hp, maxHp: hp, alive: true,
});
const rock = (x, z, r) => ({ id: newId(), x, z, r, y: r * 0.45 });
const crate = (x, z) => ({ id: newId(), x, z, yaw: (x * 7 + z * 3) % 1.5, hw: 0.7, hh: 0.7, hl: 0.7, y: 0.7,
  hp: CONFIG.crate.hp, alive: true });

// ── M1 사격장 ──
export function rangeLayout() {
  return {
    half: CONFIG.world.halfSize,
    playerStart: { x: 0, z: -90, yaw: 0 },
    walls: [wall(-30, -62, 9, 0), wall(30, -58, 9, 15), wall(-12, -30, 7, -10),
      wall(42, -10, 10, 80), wall(-46, 5, 10, 95), wall(22, 30, 8, 0)],
    rocks: [rock(-20, -78, 2.2), rock(24, -82, 1.8), rock(-55, -40, 3.5), rock(58, -35, 3.0),
      rock(-8, -5, 2.6), rock(48, 25, 3.8), rock(-40, 45, 3.2), rock(35, 70, 2.8),
      rock(-60, 85, 4.0), rock(65, 95, 3.6)],
    crates: [crate(-9, -80), crate(-10.5, -78.5), crate(-9.3, -76.8), crate(10, -74), crate(11.6, -73),
      crate(-4, -66), crate(6, -64), crate(-14, -60)],
    roads: [],
  };
}

// 무너진 건물: 사각형 외벽 중 일부만 남김 (missing: 빠진 변 0=북 1=동 2=남 3=서)
function ruin(out, cx, cz, w, d, yawDeg, missing = []) {
  const y = yawDeg * DEG, c = Math.cos(y), s = Math.sin(y);
  const place = (lx, lz, len, rot) => {
    const x = cx + lx * c + lz * s, z = cz - lx * s + lz * c;
    out.push(wall(x, z, len, yawDeg + rot));
  };
  const sides = [
    () => { place(-w * 0.25, d / 2, w * 0.45, 0); place(w * 0.32, d / 2, w * 0.3, 0); },   // 북 (문 틈)
    () => place(w / 2, 0, d, 90),
    () => place(0, -d / 2, w * 0.8, 0),
    () => { place(-w / 2, d * 0.22, d * 0.5, 90); },
  ];
  sides.forEach((f, i) => { if (!missing.includes(i)) f(); });
}

// ── 기지 탈환 미션 전장 (200×200m): 남쪽(−z)에서 출발해 북쪽(+z)의 적 기지를 탈환한다 ──
// slots: 아군 배치 자리 { x, z, yaw, row: 'front'|'mid'|'rear', hint: 자동 배치가 놓는 전차 }
// enemies: 적의 자리 { type, x, z, yaw, line } — line 번호가 같은 적끼리 한 방어선 (마지막 번호 = 기지 수비대)
// woods: 숲(나무 줄) { x, z, hw, hl, yaw } — 안의 부대를 숨겨 준다 (포탄·이동은 막지 않는다)
// 매복 미션: route = 적 행렬이 지나는 길목 [[x, z], …] (첫 점에서 나타나 마지막 점으로 빠져나간다), convoy = 나타나는 순서 [{ t: 초, type }]
const S = (x, z, row, hint) => ({ x, z, yaw: 0, row, hint });
const W = (x, z, hw, hl, yawDeg = 0) => ({ x, z, hw, hl, yaw: yawDeg * DEG });
const C = (t, type) => ({ t, type });
// 꺾이는 길: 점들을 잇는 도로 조각 [x, z, 폭, 길이, 각도] (이음매가 비지 않게 폭만큼 겹친다)
export function roadPath(points, width = 12) {
  const out = [];
  for (let i = 0; i + 1 < points.length; i++) {
    const [ax, az] = points[i], [bx, bz] = points[i + 1];
    out.push([(ax + bx) / 2, (az + bz) / 2, width, Math.hypot(bx - ax, bz - az) + width * 0.6, Math.atan2(bx - ax, bz - az)]);
  }
  return out;
}
export function inWoods(woods, x, z) {
  for (const w of woods) {
    const dx = x - w.x, dz = z - w.z, c = Math.cos(w.yaw), sn = Math.sin(w.yaw);
    if (Math.abs(dx * c - dz * sn) <= w.hw && Math.abs(dx * sn + dz * c) <= w.hl) return true;
  }
  return false;
}
const E = (type, x, z, line) => ({ type, x, z, yaw: Math.PI, line });
const K = (type, x, z) => ({ type, x, z });

function baseWalls(out, bx, bz) {
  // 기지 둘레의 낮은 방벽 (남쪽 정면은 가운데가 트여 있다)
  out.push(wall(bx - 13, bz - 13, 9, 0), wall(bx + 13, bz - 13, 9, 0));
  out.push(wall(bx - 21, bz + 2, 9, 90), wall(bx + 21, bz + 2, 9, 90), wall(bx, bz + 19, 12, 0));
}

const MISSION_LAYOUTS = [
  // 1. 전초 기지 — 정찰 5 + 주력 1, 방어선 1줄
  () => {
    const walls = [];
    const base = { x: 0, z: 64 };
    baseWalls(walls, base.x, base.z);
    ruin(walls, -44, 6, 16, 12, 0, [2]);
    ruin(walls, 46, 10, 14, 14, 8, [3]);
    walls.push(wall(-13, 12, 7, 10), wall(14, 10, 7, -12));
    walls.push(wall(-24, -26, 7, 0), wall(24, -26, 7, 0), wall(0, -44, 8, 0));
    return {
      base, walls,
      rocks: [rock(-62, -40, 3.4), rock(60, -44, 3.0), rock(-30, -6, 2.4), rock(30, -8, 2.2), rock(-70, 40, 4.2), rock(72, 44, 4.0),
        rock(-8, 38, 2.0), rock(26, 40, 2.6), rock(-36, 52, 2.8), rock(-82, -78, 4.4), rock(82, -80, 4.2)],
      crates: [crate(-6, -70), crate(-7.4, -68.8), crate(8, -66), crate(-20, 14), crate(20, 12), crate(-4, 52), crate(5, 54)],
      slots: [S(-30, -36, 'front', 'light'), S(30, -36, 'front', 'light'), S(-14, -54, 'mid', 'medium'), S(14, -54, 'mid', 'medium'),
        S(-38, -72, 'rear', 'heavy'), S(38, -72, 'rear', 'heavy')],
      enemies: [E('scout', -22, 22, 0), E('scout', 20, 24, 0), E('scout', 0, 30, 0),
        E('scout', -9, 62, 1), E('scout', 9, 66, 1), E('main', 0, 72, 1)],
      pickups: [K('repair', -52, -10), K('ammo', 54, -6)],
    };
  },
  // 2. 설원 매복 — 길을 따라오는 적 행렬 8대(정찰 3 + 주력 4 + 중전차 1)를 나무숲에 숨어 기습한다
  () => {
    const path = [[100, 46], [60, 36], [0, 30], [-50, 32], [-100, 48]];
    return {
      base: null, walls: [],
      playerStart: { x: 0, z: -24, yaw: 0 },
      roads: roadPath(path),
      route: [[60, 36], [0, 30], [-50, 32], [-93, 46]], entry: { x: 94, z: 44, yaw: Math.atan2(-40, -10) },
      convoy: [C(5, 'scout'), C(9, 'scout'), C(14, 'main'), C(19, 'main'), C(24, 'scout'), C(29, 'main'), C(34, 'main'), C(40, 'heavy')],
      // 동쪽 숲(길이 지나는 곳): 적 행렬은 이 숲을 빠져나와야 보인다 → 싸움이 전장 가운데 길 위에서 벌어진다
      woods: [W(0, -24, 66, 7), W(-10, 8, 10, 6, 8), W(36, 12, 10, 6, -6), W(-16, 58, 52, 4, 5), W(-86, -6, 4, 42), W(86, -12, 4, 36), W(80, 41, 20, 13)],
      rocks: [rock(-70, -62, 3.0), rock(72, -60, 3.2), rock(-62, 74, 3.6), rock(66, 76, 3.4), rock(-40, -52, 2.2), rock(48, -50, 2.4)],
      crates: [],
      slots: [S(-16, -21, 'front', 'light'), S(-44, -21, 'front', 'medium'), S(16, -21, 'front', 'medium'), S(44, -21, 'front', 'light'),
        S(-30, -28, 'rear', 'heavy'), S(30, -28, 'rear', 'heavy'), S(-10, 8, 'mid', 'inf'), S(36, 12, 'mid', 'inf')],
      enemies: [],
      pickups: [K('repair', 0, -50)],
    };
  },
  // 3. 폐허 방어선 — 정찰 4 + 주력 5 + 보병 2, 폐허 뒤 방어선 + 서쪽 옆구리
  () => {
    const walls = [];
    const base = { x: 12, z: 66 };
    baseWalls(walls, base.x, base.z);
    ruin(walls, -50, 8, 18, 14, 0, [2]);
    ruin(walls, -12, 14, 16, 12, 6, [2]);
    ruin(walls, 30, 6, 18, 14, -6, [2]);
    ruin(walls, 64, 16, 12, 12, 0, [3]);
    ruin(walls, -72, -16, 12, 10, 90, [1]);
    walls.push(wall(-22, -24, 7, 0), wall(22, -22, 7, 0), wall(0, -42, 8, 0), wall(-46, -46, 7, 20), wall(48, -48, 7, -20));
    return {
      base, walls,
      rocks: [rock(-60, -62, 3.2), rock(62, -60, 3.0), rock(-30, -10, 2.4), rock(12, -8, 2.2), rock(50, -14, 2.6), rock(-80, 46, 4.4),
        rock(82, 50, 4.0), rock(-20, 44, 2.6), rock(44, 42, 2.4), rock(-48, 60, 3.0), rock(-84, -80, 4.2), rock(84, -82, 4.4)],
      crates: [crate(-6, -72), crate(-7.4, -70.6), crate(8, -68), crate(-34, 18), crate(10, 22), crate(40, 16), crate(6, 52), crate(18, 53)],
      slots: [S(-34, -34, 'front', 'light'), S(0, -30, 'front', 'inf'), S(34, -34, 'front', 'medium'), S(-18, -56, 'mid', 'medium'),
        S(18, -56, 'mid', 'medium'), S(-40, -74, 'rear', 'heavy'), S(40, -74, 'rear', 'heavy')],
      enemies: [E('main', -30, 26, 0), E('main', 8, 30, 0), E('scout', -56, 28, 0), E('scout', 50, 26, 0), E('inf', -30, 38, 0), E('inf', 26, 40, 0),
        E('scout', -76, 2, 1), E('main', -66, 10, 1),
        E('main', 3, 62, 2), E('main', 22, 68, 2), E('scout', 12, 76, 2)],
      pickups: [K('repair', -34, -4), K('repair', 62, 38), K('ammo', 42, -12)],
    };
  },
  // 4. 포대 고지 (설원) — 정찰 3 + 주력 6 + 대전차포 3. 접근로 양쪽의 나무숲에 숨어 다가간다
  () => {
    const walls = [];
    const base = { x: 0, z: 68 };
    baseWalls(walls, base.x, base.z);
    // 접근로의 엄폐물 (대전차포를 피해 숨을 곳)
    ruin(walls, -34, -14, 16, 12, 0, [2]);
    ruin(walls, 34, -12, 16, 12, 4, [2]);
    walls.push(wall(0, -40, 9, 0), wall(-58, -34, 8, 15), wall(58, -36, 8, -15), wall(-10, -4, 7, 0), wall(12, -2, 7, 0));
    // 포대 옆 흙벽 (포 정면은 트여 있다)
    walls.push(wall(-43, 36, 6, 90), wall(-29, 36, 6, 90), wall(29, 36, 6, 90), wall(43, 36, 6, 90), wall(-7, 40, 6, 90), wall(7, 40, 6, 90));
    return {
      base, walls,
      woods: [W(-64, -22, 13, 6, 14), W(64, -24, 13, 6, -14), W(0, -58, 24, 5), W(-78, 30, 4, 26), W(78, 30, 4, 26)],
      rocks: [rock(-64, -60, 3.4), rock(66, -62, 3.2), rock(-18, -24, 2.6), rock(20, -26, 2.4), rock(-52, 6, 3.0), rock(54, 8, 2.8),
        rock(-80, 40, 4.4), rock(80, 42, 4.2), rock(-22, 24, 2.2), rock(22, 22, 2.4), rock(-46, 62, 3.2), rock(48, 64, 3.0),
        rock(-84, -82, 4.4), rock(84, -80, 4.2)],
      crates: [crate(-6, -74), crate(-7.4, -72.6), crate(8, -70), crate(-26, 8), crate(26, 8), crate(-5, 54), crate(6, 55)],
      slots: [S(-36, -30, 'front', 'light'), S(0, -28, 'front', 'medium'), S(36, -30, 'front', 'inf'), S(-20, -52, 'mid', 'medium'),
        S(20, -52, 'mid', 'medium'), S(-44, -72, 'rear', 'heavy'), S(0, -68, 'rear', 'heavy'), S(44, -72, 'rear', 'heavy')],
      enemies: [E('main', -26, 10, 0), E('main', 0, 14, 0), E('main', 26, 10, 0), E('scout', -52, 16, 0), E('scout', 52, 16, 0),
        E('atgun', -36, 36, 1), E('atgun', 36, 36, 1), E('atgun', 0, 40, 1),
        E('main', -10, 66, 2), E('main', 10, 66, 2), E('main', 0, 78, 2), E('scout', 0, 58, 2)],
      pickups: [K('repair', -62, -6), K('repair', 62, 32), K('ammo', 0, -18)],
    };
  },
];

export const MISSION_COUNT = MISSION_LAYOUTS.length;

export function missionLayout(n) {
  const H = CONFIG.world.mapHalf;
  const L = MISSION_LAYOUTS[Math.max(1, Math.min(MISSION_COUNT, n)) - 1]();
  return {
    half: H,
    playerStart: { x: 0, z: -86, yaw: 0 },
    roads: [[0, 0, 12, H * 2, 0]],          // [x,z,폭,길이,각도] 화면 표시용
    woods: [], route: null, entry: null, convoy: [],
    ...L,
  };
}

// 방어선별 묶음 (배치 지도에 「예상 방어선」으로 그린다): [{ line, x0, x1, z0, z1, count }] — 적이 있는 범위에 여유를 둔 네모
export function enemyLines(enemies, pad = 9) {
  const by = new Map();
  for (const e of enemies) { if (!by.has(e.line)) by.set(e.line, []); by.get(e.line).push(e); }
  return [...by.entries()].sort((a, b) => a[0] - b[0]).map(([line, list]) => ({
    line, count: list.length,
    x0: Math.min(...list.map((e) => e.x)) - pad, x1: Math.max(...list.map((e) => e.x)) + pad,
    z0: Math.min(...list.map((e) => e.z)) - pad, z1: Math.max(...list.map((e) => e.z)) + pad,
  }));
}
