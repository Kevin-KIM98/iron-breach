// 기지 탈환 미션: 배치 → 전투·지휘 → 드론 지원 → 점령 → 결과(별·보상)
import { CONFIG } from '../config.js';
import { clamp } from './math.js';
import { emit } from './core.js';
import { spawnAlly } from './allies.js';
import { spawnEnemy, spawnAllyDrone, difficulty } from './ai.js';
import { enemyLines, newId, MISSION_COUNT } from './map.js';
import { unlockForMission } from './shop.js';

export { MISSION_COUNT };
export const missionDef = (n) => CONFIG.missions.list[n - 1];
export const ALLY_KEYS = Object.keys(CONFIG.allies.types);
export const SUPPORT_KEYS = ['recon', 'strike'];

// best: 이 미션에서 지금까지 받은 가장 많은 별 (0 = 아직 못 깸)
export function initMission(world, n, L, best = 0) {
  const def = missionDef(n);
  world.diff = difficulty(def.diff);
  world.mission = {
    n, def, phase: 'deploy', best,
    slots: L.slots.map((s, i) => ({ ...s, i, type: null, id: null })),
    lines: enemyLines(L.enemies),
    base: { x: L.base.x, z: L.base.z, r: CONFIG.missions.capture.radius },
    order: 'hold', focus: { id: null, t: 0 },
    support: { recon: { max: 0, charges: 0, cd: 0 }, strike: { max: 0, charges: 0, cd: 0 } },
    capture: 0, inBase: false, contested: false, rally: false,
    losses: 0, time: 0, result: null,
  };
  for (const e of L.enemies) spawnEnemy(world, e.type, e.x, e.z, e.yaw, { x: e.x, z: e.z, yaw: e.yaw });
  for (const k of L.pickups) world.pickups.push({ id: newId(), type: k.type, x: k.x, z: k.z });
  world.events.length = 0;
  refreshSupport(world);
}

// 드론 지원 횟수: 그 미션에서 쓸 수 있는 드론만 「드론 지원」 업그레이드만큼 늘어난다 (배치 중에만 다시 센다)
export function refreshSupport(world) {
  const M = world.mission;
  if (!M || M.phase !== 'deploy') return;
  for (const k of SUPPORT_KEYS) {
    const base = M.def.support[k] || 0;
    const s = M.support[k];
    s.max = base > 0 ? base + world.cmd.drone * CONFIG.command.drone.charges : 0;
    s.charges = s.max;
  }
}

// ── 배치 ──
export function deployPoints(world) { return world.mission.def.deploy + world.cmd.deploy * CONFIG.command.deploy.points; }
export function deployUsed(world) {
  return world.mission.slots.reduce((a, s) => a + (s.type ? CONFIG.allies.types[s.type].cost : 0), 0);
}

// 자리 i 에 아군을 놓는다. 반환 { ok, why } — why: closed 전투 중 · taken 이미 있음 · full 최대 대수 · points 포인트 부족
// opts.wanted = 처음에 고른 전차(더 싼 전차로 바꿔 놓았을 때) · opts.auto = 추천 배치가 놓음
export function deployAlly(world, i, type, opts = {}) {
  const M = world.mission, def = CONFIG.allies.types[type];
  const slot = M && M.slots[i];
  let why = null;
  if (!M || M.phase !== 'deploy') why = 'closed';
  else if (!slot || !def) why = 'unknown';
  else if (slot.type) why = 'taken';
  else if (world.allies.length >= CONFIG.missions.maxAllies) why = 'full';
  else if (deployUsed(world) + def.cost > deployPoints(world)) why = 'points';
  if (why) { emit(world, { type: 'deployDenied', slot: i, ally: type, why }); return { ok: false, why }; }
  const a = spawnAlly(world, type, slot.x, slot.z, slot.yaw, i);
  slot.type = type; slot.id = a.id;
  emit(world, { type: 'deployed', slot: i, ally: type, id: a.id, pos: [slot.x, 1, slot.z], wanted: opts.wanted || null, auto: !!opts.auto });
  return { ok: true, why: null };
}

export function undeployAlly(world, i, quiet = false) {
  const M = world.mission, slot = M && M.slots[i];
  if (!M || M.phase !== 'deploy' || !slot || !slot.type) return { ok: false, why: 'none' };
  world.allies = world.allies.filter((a) => a.id !== slot.id);
  emit(world, { type: 'removed', id: slot.id });
  if (!quiet) emit(world, { type: 'undeployed', slot: i });
  slot.type = null; slot.id = null;
  return { ok: true, why: null };
}

export function clearDeploy(world) {
  const M = world.mission;
  if (!M || M.phase !== 'deploy') return;
  M.slots.forEach((s, i) => { if (s.type) undeployAlly(world, i, true); });
}

// 고른 전차가 남은 포인트에 안 맞으면 더 싼 전차로 (중전차 → 중형 → 경)
const CHEAPER = { heavy: ['heavy', 'medium', 'light'], medium: ['medium', 'light'], light: ['light'] };
const fitType = (world, type) => {
  const left = deployPoints(world) - deployUsed(world);
  return (CHEAPER[type] || [type]).find((t) => CONFIG.allies.types[t] && CONFIG.allies.types[t].cost <= left) || null;
};
// 추천 순서: 뒤(중전차 자리) · 앞(경전차 자리) · 가운데를 번갈아
function slotOrder(M) {
  const rows = { rear: [], front: [], mid: [] };
  for (const s of M.slots) rows[s.row].push(s);
  const order = [];
  for (let k = 0; k < M.slots.length; k++) for (const r of ['rear', 'front', 'mid']) if (rows[r][k]) order.push(rows[r][k]);
  return order;
}

// 지도에서 자리를 눌렀을 때: 아군이 있으면 빼고, 비었으면 놓는다 (포인트가 모자라면 더 싼 전차로)
// 반환 { ok, why, type, removed }
export function placeAlly(world, i, type) {
  const M = world.mission, slot = M && M.slots[i];
  if (!M || M.phase !== 'deploy' || !slot || !slot.type) {
    const pick = M && M.phase === 'deploy' ? fitType(world, type) || type : type;
    const r = deployAlly(world, i, pick, { wanted: pick !== type ? type : null });
    return { ...r, type: r.ok ? pick : null, removed: false };
  }
  return { ...undeployAlly(world, i), type: null, removed: true };
}

// 전차 카드를 눌렀을 때: 그 전차에 맞는 빈 자리(없으면 아무 빈 자리)에 바로 놓는다
export function placeNext(world, type) {
  const M = world.mission;
  if (!M || M.phase !== 'deploy') return deployAlly(world, -1, type);
  const free = slotOrder(M).filter((s) => !s.type);
  if (!free.length || world.allies.length >= CONFIG.missions.maxAllies) {
    emit(world, { type: 'deployDenied', slot: -1, ally: type, why: 'full' });
    return { ok: false, why: 'full', type: null };
  }
  const pick = fitType(world, type);
  if (!pick) return { ...deployAlly(world, free[0].i, type), type: null };
  const slot = free.find((s) => s.hint === pick) || free[0];
  const r = deployAlly(world, slot.i, pick, { wanted: pick !== type ? type : null });
  return { ...r, type: r.ok ? pick : null, slot: slot.i };
}

// 추천 배치: 뒤에 중전차(원거리), 앞에 경전차(발견), 가운데 중형전차 순으로 포인트가 되는 만큼
export function autoDeploy(world) {
  const M = world.mission;
  if (!M || M.phase !== 'deploy') return 0;
  clearDeploy(world);
  let n = 0;
  for (const s of slotOrder(M)) {
    if (deployPoints(world) - deployUsed(world) <= 0 || world.allies.length >= CONFIG.missions.maxAllies) break;
    const type = fitType(world, s.hint);
    if (type && deployAlly(world, s.i, type, { auto: true }).ok) n++;
  }
  return n;
}

export function startBattle(world) {
  const M = world.mission;
  if (!M || M.phase !== 'deploy' || world.state !== 'playing') return false;
  refreshSupport(world);
  M.phase = 'battle';
  emit(world, { type: 'missionStart', n: M.n, allies: world.allies.length, enemies: enemiesLeft(world) });
  return true;
}

export const enemiesLeft = (world) => world.enemies.filter((e) => e.alive).length + world.drones.filter((d) => d.team === 'enemy').length;
export const alliesLeft = (world) => world.allies.filter((a) => a.alive).length;

// ── 지휘 ──
const inBattle = (world) => !!world.mission && world.mission.phase === 'battle' && world.state === 'playing';
function deny(world, cmd, why) { emit(world, { type: 'cmdDenied', cmd, why }); return { ok: false, why }; }

// order: 'advance' 전진 | 'hold' 자리 사수
export function setOrder(world, order) {
  if (!inBattle(world)) return deny(world, 'order', 'closed');
  if (order !== 'advance' && order !== 'hold') return deny(world, 'order', 'unknown');
  world.mission.order = order;
  emit(world, { type: 'order', order });
  return { ok: true, why: null };
}
export function toggleOrder(world) { return setOrder(world, world.mission && world.mission.order === 'advance' ? 'hold' : 'advance'); }

// 집중 사격: 조준점(point)에서 가장 가까운 적을 focusTime 초 동안 모든 아군이 먼저 노린다
export function callFocus(world, point) {
  if (!inBattle(world)) return deny(world, 'focus', 'closed');
  if (!point) return deny(world, 'focus', 'aim');
  const A = CONFIG.allies;
  let best = null, bd = A.focusRadius;
  for (const e of world.enemies) {
    if (!e.alive) continue;
    const d = Math.hypot(e.x - point[0], e.z - point[2]);
    if (d <= bd) { bd = d; best = e; }
  }
  if (!best) return deny(world, 'focus', 'none');
  world.mission.focus = { id: best.id, t: A.focusTime };
  best.spot = Math.max(best.spot, A.focusTime);
  emit(world, { type: 'focus', id: best.id, pos: [best.x, 2, best.z], time: A.focusTime });
  return { ok: true, why: null, id: best.id };
}

// 드론 지원: kind = 'recon' | 'strike', point = 보낼 곳 [x, y, z] (내가 조준한 곳)
// why: locked 이 미션에서 못 씀 · empty 다 씀 · cooldown 대기 중 · aim 조준한 곳 없음
export function callSupport(world, kind, point) {
  if (!inBattle(world)) return deny(world, kind, 'closed');
  const M = world.mission, s = M.support[kind], S = CONFIG.support;
  if (!s) return deny(world, kind, 'unknown');
  if (s.max <= 0) return deny(world, kind, 'locked');
  if (s.charges <= 0) return deny(world, kind, 'empty');
  if (s.cd > 0) return deny(world, kind, 'cooldown');
  if (!point) return deny(world, kind, 'aim');
  const H = world.half, p = world.player;
  const gx = clamp(point[0], -H, H), gz = clamp(point[2], -H, H);
  // 내 탱크 뒤쪽(보낼 곳의 반대편)에서 날아온다
  const ang = Math.atan2(gx - p.x, gz - p.z);
  const ox = p.x - Math.sin(ang) * S.spawnBack, oz = p.z - Math.cos(ang) * S.spawnBack;
  if (kind === 'recon') spawnAllyDrone(world, 'recon', ox, oz, [gx, gz]);
  else {
    const n = S.strike.count;
    for (let i = 0; i < n; i++) {
      const off = (i - (n - 1) / 2) * S.strike.spread;      // 옆으로 나란히
      spawnAllyDrone(world, 'strike', ox + Math.cos(ang) * off, oz - Math.sin(ang) * off, [gx, gz]);
    }
  }
  s.charges--; s.cd = S[kind].cooldown;
  emit(world, { type: 'support', kind, pos: [gx, 0.5, gz], left: s.charges });
  return { ok: true, why: null };
}

// ── 결과 ──
// 별 = 클리어 1 + 아군 손실이 기준 이하 1 + 기준 시간 안 1. 보상 = 기본 + 별 보너스 × (별 − 1), 다시 깨면 repeatMul
export function missionResult(world) {
  const M = world.mission, def = M.def;
  const lossOk = M.losses <= def.starLosses, timeOk = M.time <= def.starTime;
  const stars = 1 + (lossOk ? 1 : 0) + (timeOk ? 1 : 0);
  const first = M.best <= 0;
  const reward = Math.round((def.reward + def.starBonus * (stars - 1)) * (first ? 1 : CONFIG.missions.repeatMul));
  return { won: true, stars, reward, first, lossOk, timeOk, losses: M.losses, time: M.time };
}

// ── 매 스텝: 지휘 시간 · 점령 · 승패 ──
export function updateMission(world, dt) {
  const M = world.mission;
  if (!M || M.phase !== 'battle') return;
  if (world.state === 'lost') {
    if (!M.result) M.result = { won: false, stars: 0, reward: 0, first: M.best <= 0, lossOk: false, timeOk: false, losses: M.losses, time: M.time };
    return;
  }
  if (world.state !== 'playing') return;
  M.time += dt;
  if (M.focus.t > 0) {
    M.focus.t -= dt;
    const e = world.enemies.find((x) => x.id === M.focus.id);
    if (!e || !e.alive || M.focus.t <= 0) M.focus = { id: null, t: 0 };
  }
  for (const k of SUPPORT_KEYS) M.support[k].cd = Math.max(0, M.support[k].cd - dt);

  // 점령: 내 탱크가 원 안에 있고 원 안에 살아 있는 적이 없으면 게이지가 찬다
  const C = CONFIG.missions.capture, b = M.base, p = world.player;
  const inside = (t) => Math.hypot(t.x - b.x, t.z - b.z) <= b.r;
  M.inBase = p.alive && inside(p);
  M.contested = world.enemies.some((e) => e.alive && inside(e));
  if (M.inBase && !M.rally) {
    M.rally = true;                         // 남은 적이 기지로 몰려와 막는다
    emit(world, { type: 'captureStart', pos: [b.x, 1, b.z] });
  }
  if (M.inBase && !M.contested) M.capture = Math.min(1, M.capture + dt / C.time);
  else if (!M.inBase) M.capture = Math.max(0, M.capture - C.decay * dt);
  if (M.capture >= 1) {
    const R = missionResult(world);
    M.result = R;
    world.scrap += R.reward;
    world.state = 'won';
    emit(world, { type: 'captured', pos: [b.x, 1, b.z] });
    unlockForMission(world, M.n);
    emit(world, { type: 'gameOver', won: true, stars: R.stars, reward: R.reward });
  }
}
