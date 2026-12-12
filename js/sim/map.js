// 맵 배치 데이터 (사격장 / 폐허의 교차로)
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
    gates: [], atSlots: [], roads: [],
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

// ── M2 폐허의 교차로 (200×200m) ──
export function crossroadsLayout() {
  const H = CONFIG.world.mapHalf;
  const walls = [];
  // 네 구역의 폐허 건물
  ruin(walls, -42, 42, 18, 14, 0, [2]);
  ruin(walls, 45, 40, 16, 16, 10, [3]);
  ruin(walls, -45, -42, 20, 12, -8, [0]);
  ruin(walls, 42, -45, 14, 18, 0, [1]);
  ruin(walls, -72, 8, 12, 10, 90, [1]);
  ruin(walls, 72, -8, 12, 10, 90, [3]);
  // 교차로 주변 엄폐용 낮은 벽 · 차량 잔해
  walls.push(wall(-16, 18, 7, 20), wall(17, -16, 7, 20), wall(18, 20, 6, -35), wall(-18, -18, 6, -35));
  walls.push(wall(0, 55, 9, 0), wall(0, -55, 9, 0), wall(55, 0, 9, 90), wall(-55, 0, 9, 90));
  // 북쪽 언덕 진지 (대전차포 자리 앞 흙벽)
  walls.push(wall(-30, 80, 6, 0), wall(30, 80, 6, 0), wall(0, 86, 6, 0));
  const rocks = [rock(-25, 30, 2.6), rock(28, 28, 2.2), rock(-30, -28, 3.0), rock(26, -30, 2.4),
    rock(-80, 70, 4.5), rock(80, 72, 4.2), rock(-82, -75, 4.0), rock(78, -78, 4.6),
    rock(-60, 60, 2.8), rock(62, -62, 3.0), rock(-10, 75, 2.0), rock(12, -78, 2.3)];
  const crates = [crate(-8, 10), crate(-9.4, 11.2), crate(9, -9), crate(10.3, -10.5),
    crate(-38, 36), crate(40, 34), crate(-40, -36), crate(38, -40), crate(-70, 4), crate(70, -4)];
  return {
    half: H,
    playerStart: { x: 0, z: -12, yaw: 0 },
    walls, rocks, crates,
    gates: [[0, H - 4], [0, -H + 4], [H - 4, 0], [-H + 4, 0]],
    atSlots: [[-30, 84, 180], [30, 84, 180], [0, 90, 180], [-88, 40, 90], [88, 40, -90], [-88, -45, 90], [88, -45, -90]],
    roads: [[0, 0, 12, H * 2, 0], [0, 0, H * 2, 12, 0]],   // [x,z,폭,길이,각도] 화면 표시용
  };
}
