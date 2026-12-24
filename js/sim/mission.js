// 기지 탈환 미션: 배치 → 전투·지휘 → 드론 지원 → 점령 → 결과(별·보상)
import { CONFIG } from '../config.js';
import { clamp } from './math.js';
import { emit, myUnits } from './core.js';
import { spawnAlly } from './allies.js';
import { spawnEnemy, spawnAllyDrone, difficulty } from './ai.js';
import { enemyLines, newId, MISSION_COUNT } from './map.js';
import { findPath } from './path.js';
import { unlockForMission } from './shop.js';

export { MISSION_COUNT };
export const missionDef = (n) => CONFIG.missions.list[n - 1];
export const ALLY_KEYS = Object.keys(CONFIG.allies.types);
export const SUPPORT_KEYS = ['recon', 'strike'];

// best: 이 미션에서 지금까지 받은 가장 많은 별 (0 = 아직 못 깸)
export function initMission(world, n, L, best = 0) {
  const def = missionDef(n);
  world.diff = difficulty(def.diff);
  world.woods = L.woods || [];
  const queue = (L.convoy || []).map((c) => ({ ...c }));
  world.mission = {
    n, def, phase: 'deploy', best,
    kind: def.kind || 'capture', theme: def.theme || 'desert',
    slots: L.slots.map((s, i) => ({ ...s, i, type: null, id: null })),
    lines: enemyLines(L.enemies),
    // 점령 미션: 적 기지. 매복 미션: 기지 없이 적 행렬이 route 를 따라 지나간다 (queue = 아직 안 나온 적)
    base: L.base ? { x: L.base.x, z: L.base.z, r: CONFIG.missions.capture.radius } : null,
    route: L.route || null, entry: L.entry || null, queue, total: L.enemies.length + queue.length, escaped: 0, convoyOn: false,
    order: 'hold', focus: { id: null, t: 0 },
    support: { recon: { max: 0, charges: 0, cd: 0 }, strike: { max: 0, charges: 0, cd: 0 } },
    capture: 0, inBase: false, contested: false, rally: false,
    losses: 0, time: 0, result: null,
  };
  for (const e of L.enemies) spawnEnemy(world, e.type, e.x, e.z, e.yaw, { x: e.x, z: e.z, yaw: e.yaw });
  for (const k of L.pickups) if (!world.tactical || k.type === 'repair') world.pickups.push({ id: newId(), type: k.type, x: k.x, z: k.z });   // 전술 지휘: 고폭탄 상자는 쓸 일이 없다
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
const CHEAPER = { heavy: ['heavy', 'medium', 'light'], medium: ['medium', 'light'], light: ['light'], inf: ['inf'] };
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
  if (world.tactical) for (const u of myUnits(world)) { u.ai.order = 'hold'; u.home = { x: u.x, z: u.z, yaw: u.yaw }; }
  emit(world, { type: 'missionStart', n: M.n, allies: world.allies.length, enemies: enemiesLeft(world) });
  return true;
}

export const enemiesLeft = (world) => world.enemies.filter((e) => e.alive).length + world.drones.filter((d) => d.team === 'enemy').length
  + (world.mission ? world.mission.queue.length : 0);
export const alliesLeft = (world) => world.allies.filter((a) => a.alive).length;

// ── 지휘 ──
const inBattle = (world) => !!world.mission && world.mission.phase === 'battle' && world.state === 'playing';
function deny(world, cmd, why) { emit(world, { type: 'cmdDenied', cmd, why }); return { ok: false, why }; }

// order: 'advance' 전진 | 'hold' 자리 사수
export function setOrder(world, order) {
  if (!inBattle(world)) return deny(world, 'order', 'closed');
  if (order !== 'advance' && order !== 'hold') return deny(world, 'order', 'unknown');
  world.mission.order = order;
  for (const u of myUnits(world)) if (u.ai) {      // 부대마다 내렸던 명령은 지운다 (자리 사수 = 지금 있는 자리)
    if (world.tactical && order === 'hold') u.home = { x: u.x, z: u.z, yaw: u.yaw };
    u.ai.order = null; u.ai.dest = null; u.ai.atk = null; u.ai.nav = null;
  }
  emit(world, { type: 'order', order });
  return { ok: true, why: null };
}

// ── 부대마다 내리는 명령 (전술 지휘). ids = 부대 id 배열 (내 부대가 아니거나 격파된 것은 빼고 센다) ──
function pickUnits(world, ids) {
  const set = new Set(ids);
  return myUnits(world).filter((u) => set.has(u.id) && u.ai);
}
// 이동: 여러 부대는 찍은 곳 둘레에 간격을 두고 선다 (지금 서 있는 모양 순서대로 — 서로 엇갈리지 않게)
export function orderMove(world, ids, x, z) {
  if (!inBattle(world)) return deny(world, 'move', 'closed');
  const units = pickUnits(world, ids);
  if (!units.length) return deny(world, 'move', 'nobody');
  const H = world.half - 4, T = CONFIG.tactics;
  const cx = units.reduce((a, u) => a + u.x, 0) / units.length, cz = units.reduce((a, u) => a + u.z, 0) / units.length;
  const head = Math.atan2(x - cx, z - cz), rx = Math.cos(head), rz = -Math.sin(head);       // 진행 방향의 오른쪽
  // 가는 방향에 가로로 줄을 선다: 지금 오른쪽에 있는 부대가 오른쪽 자리로
  const sorted = [...units].sort((a, b) => ((a.x - cx) * rx + (a.z - cz) * rz) - ((b.x - cx) * rx + (b.z - cz) * rz));
  const per = 4;                                   // 한 줄에 4 부대
  sorted.forEach((u, i) => {
    const row = Math.floor(i / per), inRow = Math.min(per, sorted.length - row * per), col = i % per;
    const side = (col - (inRow - 1) / 2) * T.formation, back = row * T.formation;
    u.ai.order = 'move'; u.ai.atk = null; u.ai.slowT = 0;
    // 찍은 자리가 벽·바위 속이면 가장 가까운 빈 곳으로 (길찾기가 고쳐 준다)
    const pts = findPath(world, u.x, u.z, clamp(x + rx * side - Math.sin(head) * back, -H, H), clamp(z + rz * side - Math.cos(head) * back, -H, H));
    u.ai.dest = pts[pts.length - 1];
    u.ai.nav = { gx: u.ai.dest[0], gz: u.ai.dest[1], t: 0, i: 0, pts };
  });
  emit(world, { type: 'unitOrder', kind: 'move', pos: [x, 0.2, z], n: units.length });
  return { ok: true, why: null, n: units.length };
}
// 공격: 찍은 적(발견된 적만)을 사거리 안에서 보일 때까지 다가가 쏜다
export function orderAttack(world, ids, enemyId) {
  if (!inBattle(world)) return deny(world, 'attack', 'closed');
  const units = pickUnits(world, ids);
  if (!units.length) return deny(world, 'attack', 'nobody');
  const e = world.enemies.find((t) => t.id === enemyId && t.alive);
  if (!e || !(e.spot > 0)) return deny(world, 'attack', 'none');
  for (const u of units) { u.ai.order = 'attack'; u.ai.atk = e.id; u.ai.dest = null; u.ai.nav = null; }
  emit(world, { type: 'unitOrder', kind: 'attack', id: e.id, pos: [e.x, 0.2, e.z], n: units.length });
  return { ok: true, why: null, n: units.length };
}
// 돌격: 발견된 가장 가까운 적 쪽으로 스스로 나아가며 싸운다 (적이 안 보이면 기지로 — 매복 미션에서는 기다린다)
export function orderAdvance(world, ids) {
  if (!inBattle(world)) return deny(world, 'advance', 'closed');
  const units = pickUnits(world, ids);
  if (!units.length) return deny(world, 'advance', 'nobody');
  for (const u of units) { u.ai.order = 'advance'; u.ai.dest = null; u.ai.atk = null; u.ai.nav = null; }
  emit(world, { type: 'unitOrder', kind: 'advance', n: units.length });
  return { ok: true, why: null, n: units.length };
}
// 정지: 지금 있는 자리를 지킨다
export function orderStop(world, ids) {
  if (!inBattle(world)) return deny(world, 'stop', 'closed');
  const units = pickUnits(world, ids);
  if (!units.length) return deny(world, 'stop', 'nobody');
  for (const u of units) { u.ai.order = 'hold'; u.ai.dest = null; u.ai.atk = null; u.ai.nav = null; u.home = { x: u.x, z: u.z, yaw: u.yaw }; }
  emit(world, { type: 'unitOrder', kind: 'stop', n: units.length });
  return { ok: true, why: null, n: units.length };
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
// 드론을 지금 부를 수 있나 (화면에서 「드론 버튼 → 땅 누르기」의 첫 단계). 안 되면 까닭을 알린다
export function supportReady(world, kind) {
  if (!inBattle(world)) return deny(world, kind, 'closed');
  const s = world.mission.support[kind];
  if (!s) return deny(world, kind, 'unknown');
  if (s.max <= 0) return deny(world, kind, 'locked');
  if (s.charges <= 0) return deny(world, kind, 'empty');
  if (s.cd > 0) return deny(world, kind, 'cooldown');
  return { ok: true, why: null };
}
export function callSupport(world, kind, point) {
  if (!inBattle(world)) return deny(world, kind, 'closed');
  const M = world.mission, s = M.support[kind], S = CONFIG.support;
  if (!s) return deny(world, kind, 'unknown');
  if (s.max <= 0) return deny(world, kind, 'locked');
  if (s.charges <= 0) return deny(world, kind, 'empty');
  if (s.cd > 0) return deny(world, kind, 'cooldown');
  if (!point) return deny(world, kind, 'aim');
  const H = world.half;
  let p = world.player;
  if (world.tactical) {                      // 전술 지휘: 내 부대들의 가운데 뒤쪽에서 날아온다
    const us = myUnits(world);
    if (us.length) p = { x: us.reduce((a, u) => a + u.x, 0) / us.length, z: us.reduce((a, u) => a + u.z, 0) / us.length };
  }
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
// 별 = 클리어 1 + 아군 손실이 기준 이하 1 + (점령: 기준 시간 안 / 매복: 한 대도 놓치지 않음) 1
// 보상 = 기본 + 별 보너스 × (별 − 1), 다시 깨면 repeatMul
export function missionResult(world) {
  const M = world.mission, def = M.def;
  const lossOk = M.losses <= def.starLosses;
  const timeOk = M.kind === 'ambush' ? M.escaped === 0 : M.time <= def.starTime;
  const stars = 1 + (lossOk ? 1 : 0) + (timeOk ? 1 : 0);
  const first = M.best <= 0;
  const reward = Math.round((def.reward + def.starBonus * (stars - 1)) * (first ? 1 : CONFIG.missions.repeatMul));
  return { won: true, stars, reward, first, lossOk, timeOk, losses: M.losses, time: M.time, escaped: M.escaped };
}
const lostResult = (M) => ({ won: false, stars: 0, reward: 0, first: M.best <= 0, lossOk: false, timeOk: false, losses: M.losses, time: M.time, escaped: M.escaped });
function win(world, pos) {
  const M = world.mission, R = missionResult(world);
  M.result = R;
  world.scrap += R.reward;
  world.state = 'won';
  emit(world, { type: 'captured', pos, kind: M.kind });
  unlockForMission(world, M.n);
  emit(world, { type: 'gameOver', won: true, stars: R.stars, reward: R.reward });
}

// 매복 미션: 때가 되면 적 행렬이 길 들머리에 하나씩 나타난다 (들머리가 막혀 있으면 기다린다)
function updateConvoy(world) {
  const M = world.mission, C = CONFIG.missions.convoy;
  while (M.queue.length && M.queue[0].t <= M.time) {
    const en = M.entry;
    if (world.enemies.some((e) => e.alive && Math.hypot(e.x - en.x, e.z - en.z) < C.gap)) break;
    const c = M.queue.shift();
    const e = spawnEnemy(world, c.type, en.x, en.z, en.yaw, null, M.route);
    if (!M.convoyOn) { M.convoyOn = true; emit(world, { type: 'convoy', pos: [en.x, 1, en.z], total: M.total }); }
    e.ai.wp = 0;
  }
  // 승패: 너무 많이 놓치면 바로 실패. 행렬이 모두 격파되거나 지나가면 끝
  if (M.escaped > M.def.maxEscape) {
    world.state = 'lost';
    emit(world, { type: 'gameOver', won: false, why: 'escaped' });
    return;
  }
  if (!M.queue.length && !world.enemies.some((e) => e.alive)) win(world, [M.route[M.route.length - 1][0], 1, M.route[M.route.length - 1][1]]);
}

// ── 매 스텝: 지휘 시간 · 점령 · 승패 ──
export function updateMission(world, dt) {
  const M = world.mission;
  if (!M || M.phase !== 'battle') return;
  if (world.state === 'lost') {
    if (!M.result) M.result = lostResult(M);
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

  if (M.kind === 'ambush') {
    updateConvoy(world);
    if (world.state === 'lost' && !M.result) M.result = lostResult(M);
    return;
  }

  // 점령: 내 탱크(전술 지휘에서는 내 부대 아무나)가 원 안에 있고 원 안에 살아 있는 적이 없으면 게이지가 찬다
  const C = CONFIG.missions.capture, b = M.base, p = world.player;
  const inside = (t) => Math.hypot(t.x - b.x, t.z - b.z) <= b.r;
  M.inBase = world.tactical ? myUnits(world).some(inside) : p.alive && inside(p);
  M.contested = world.enemies.some((e) => e.alive && inside(e));
  if (M.inBase && !M.rally) {
    M.rally = true;                         // 남은 적이 기지로 몰려와 막는다
    emit(world, { type: 'captureStart', pos: [b.x, 1, b.z] });
  }
  if (M.inBase && !M.contested) M.capture = Math.min(1, M.capture + dt / C.time);
  else if (!M.inBase) M.capture = Math.max(0, M.capture - C.decay * dt);
  if (M.capture >= 1) win(world, [b.x, 1, b.z]);
}
