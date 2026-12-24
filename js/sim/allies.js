// 내 부대 AI (아군 전차 · 보병 · 전술 지휘에서는 지휘 전차도): 스스로 조준해 쏜다
// 지휘를 따른다 — 전체 명령(전진 / 자리 사수 / 집중 사격) 또는 부대마다 내린 명령(이동 / 공격 / 정지)
import { CONFIG } from '../config.js';
import { DEG, clamp, wrapAngle } from './math.js';
import { makeTank, allyCfg, moveTank, aimTurretAt, fireShell, emit } from './core.js';
import { newAi, hasLOS, leadAim, driveToward, seeDist } from './ai.js';
import { findPath } from './path.js';

// (gx, gz) 로 간다. 전술 지휘에서는 벽·바위를 돌아가는 길을 찾아 길목을 따라간다 (목표가 움직이면 가끔 다시 찾는다)
function goTo(world, a, gx, gz, stop, dt) {
  if (!world.tactical) return driveToward(world, a, gx, gz, 1, stop, dt);
  const ai = a.ai, P = CONFIG.path;
  let nv = ai.nav;
  if (nv) nv.t += dt;
  if (!nv || (Math.hypot(nv.gx - gx, nv.gz - gz) > P.replanDist && nv.t >= P.replan)) {
    nv = ai.nav = { gx, gz, t: 0, i: 0, pts: findPath(world, a.x, a.z, gx, gz) };
  }
  if (Math.hypot(gx - a.x, gz - a.z) < stop) return [0, 0];
  while (nv.i < nv.pts.length - 1 && Math.hypot(nv.pts[nv.i][0] - a.x, nv.pts[nv.i][1] - a.z) < P.reach) nv.i++;
  const last = nv.i >= nv.pts.length - 1, wp = last ? [gx, gz] : nv.pts[nv.i];
  if (last && Math.hypot(nv.pts[nv.i][0] - gx, nv.pts[nv.i][1] - gz) > 1 && Math.hypot(nv.pts[nv.i][0] - a.x, nv.pts[nv.i][1] - a.z) >= P.reach) {
    return driveToward(world, a, nv.pts[nv.i][0], nv.pts[nv.i][1], 1, 0, dt);        // 목표가 움직였어도 찾아 둔 길 끝까지는 간다
  }
  return driveToward(world, a, wp[0], wp[1], 1, last ? stop : 0, dt);
}

// 전술 지휘: 지휘 전차(내 탱크)도 다른 부대처럼 스스로 싸우고 명령을 따른다
export function makeCommandUnit(world) {
  const p = world.player;
  p.adef = { ...CONFIG.tactics.command, name: '지휘 전차', body: world.tankKey, cost: 0 };
  p.ai = newAi(world, p.x, p.z);
  p.slot = -1;
}

export function spawnAlly(world, type, x, z, yaw, slot = -1) {
  const a = makeTank('ally', 'player', allyCfg(type, world.cmd ? world.cmd.ally : 0), x, z, yaw, { allyType: type });
  a.adef = CONFIG.allies.types[type];
  a.slot = slot;
  a.ai = newAi(world, x, z);
  world.allies.push(a);
  emit(world, { type: 'allySpawn', id: a.id, allyType: type, pos: [x, 1, z] });
  return a;
}

// 「아군 강화」를 사면 이미 배치한 아군에도 바로 반영한다
export function refreshAllies(world) {
  for (const a of world.allies) {
    if (!a.alive) continue;
    const full = a.hp >= a.maxHp;
    a.cfg = allyCfg(a.allyType, world.cmd.ally);
    a.maxHp = a.cfg.hp;
    a.hp = full ? a.maxHp : Math.min(a.hp, a.maxHp);
  }
}

// 내 탱크가 직접 본 적은 「발견」 상태가 된다 (아군이 그 적을 쏠 수 있다)
function spotByPlayer(world, dt) {
  const p = world.player, A = CONFIG.allies;
  if (!world.mission || !p.alive || world.tactical) return;     // 전술 지휘에서는 지휘 전차도 아래 pickEnemy 로 본다
  world.spotT = (world.spotT || 0) - dt;
  if (world.spotT > 0) return;
  world.spotT = CONFIG.ai.losInterval;
  const dOf = (e) => Math.hypot(e.x - p.x, e.z - p.z);
  const near = world.enemies.filter((e) => e.alive && dOf(e) <= seeDist(e, A.playerSight)).sort((a, b) => dOf(a) - dOf(b));
  for (let i = 0; i < near.length && i < A.losChecks; i++) if (hasLOS(world, p, near[i])) near[i].spot = Math.max(near[i].spot, A.spotTime);
}

// 쏠 적 고르기: 직접 보이는 적은 발견 처리하고, 사거리 안에서 (직접 봤거나 발견된) 가장 가까운 적
// 공격 명령으로 찍어 준 적 → 집중 사격 대상 → 가까운 순. 숲에 숨은 적은 가까이 가야 보인다
function pickEnemy(world, a, focus) {
  const def = a.adef, A = CONFIG.allies;
  const reach = Math.max(def.sight, def.range);
  const dOf = (e) => Math.hypot(e.x - a.x, e.z - a.z);
  const atk = a.ai.order === 'attack' ? a.ai.atk : null;
  const rank = (e) => (e.id === atk ? 2 : e === focus ? 1 : 0);
  const list = world.enemies.filter((e) => e.alive && dOf(e) <= reach).sort((x, y) => rank(y) - rank(x) || dOf(x) - dOf(y));
  let best = null;
  for (let i = 0; i < list.length && i < A.losChecks; i++) {
    const e = list[i], d = dOf(e);
    if (!hasLOS(world, a, e)) continue;
    if (d <= seeDist(e, def.sight)) e.spot = Math.max(e.spot, A.spotTime);
    if (!best && d <= def.range && e.spot > 0) best = e;
  }
  return best;
}

export function updateAllies(world, dt) {
  const A = CONFIG.allies, M = world.mission, g = CONFIG.world.gravity;
  spotByPlayer(world, dt);
  const units = world.tactical ? [world.player, ...world.allies] : world.allies;
  if (!units.length) return;
  const focus = M && M.focus.t > 0 ? world.enemies.find((e) => e.id === M.focus.id && e.alive) || null : null;
  for (const a of units) {
    if (!a.alive) {
      if (a === world.player) continue;          // 내 탱크의 잔해는 world.js 가 움직인다
      a.wreckAge += dt;
      a.pop.vy -= g * dt; a.pop.y += a.pop.vy * dt;
      if (a.pop.y > 0) a.pop.rot += dt * 4;
      if (a.pop.y < 0) { a.pop.y = 0; a.pop.vy = 0; }
      continue;
    }
    const ai = a.ai, def = a.adef;
    a.reload = Math.max(0, a.reload - dt);
    a.recoil = Math.max(0, a.recoil - dt * 2.5);
    a.engineDmg = Math.max(0, a.engineDmg - dt);

    ai.losT -= dt;
    if (ai.losT <= 0) {
      ai.losT = CONFIG.ai.losInterval;
      const was = ai.los;
      ai.target = pickEnemy(world, a, focus);
      ai.los = !!ai.target;
      if (ai.los && !was) ai.react = A.react;
    }
    if (ai.target && !ai.target.alive) { ai.target = null; ai.los = false; }
    ai.react = Math.max(0, ai.react - dt);

    const tg = ai.target;
    const dist = tg ? Math.hypot(tg.x - a.x, tg.z - a.z) : Infinity;
    if (tg) ai.aligned = aimTurretAt(a, leadAim(a, tg, A.lead, null), dt);
    else { aimTurretAt(a, [a.x + Math.sin(a.yaw) * 60, 1.5, a.z + Math.cos(a.yaw) * 60], dt); ai.aligned = false; }

    // 부대마다 내린 명령이 있으면 그것, 없으면 전체 명령
    const [fwd, turn] = allyMove(world, a, tg, dist, ai.order || (M ? M.order : 'hold'), dt);
    moveTank(world, a, fwd, turn, dt);

    if (world.state === 'playing' && tg && ai.react <= 0 && a.reload <= 0 && ai.aligned && dist <= def.range) {
      const err = def.aimErr * DEG * (world.tactical ? CONFIG.tactics.aimErrMul : 1);
      a.ammo = 'AP';
      fireShell(world, a, (world.rng() * 2 - 1) * err, (world.rng() * 2 - 1) * err * 0.3);
    }
  }
}

function allyMove(world, a, tg, dist, order, dt) {
  const ai = a.ai, def = a.adef, A = CONFIG.allies, M = world.mission;
  if (ai.reverseT > 0) { ai.reverseT -= dt; return [-1, ai.reverseTurn]; }
  const face = (ang) => [0, clamp(wrapAngle(ang - a.yaw) * 2.5, -1, 1)];
  const toTg = tg ? Math.atan2(tg.x - a.x, tg.z - a.z) : 0;
  const T = CONFIG.tactics;
  const stay = () => { a.home = { x: a.x, z: a.z, yaw: a.yaw }; ai.order = 'hold'; ai.dest = null; ai.atk = null; ai.nav = null; ai.slowT = 0; };
  if (order === 'move' && ai.dest) {
    // 이동: 포탑은 계속 싸우고, 차체는 찍어 준 곳까지 간다. 도착하면 그 자리를 지킨다
    const left = Math.hypot(ai.dest[0] - a.x, ai.dest[1] - a.z);
    // 도착점 가까이에서 막혀 못 움직이면(다른 부대가 서 있는 자리) 거기서 선다
    ai.slowT = Math.abs(a.speed) < 0.6 && left < T.formation * 1.5 ? (ai.slowT || 0) + dt : 0;
    if (left <= T.moveStop || ai.slowT > CONFIG.path.giveUp) { stay(); return face(tg ? toTg : a.yaw); }
    return goTo(world, a, ai.dest[0], ai.dest[1], T.moveStop, dt);
  }
  if (order === 'attack') {
    // 공격: 찍어 준 적이 사거리 안에서 보일 때까지 다가가 멈춰서 쏜다. 적이 없어지면 그 자리를 지킨다
    const e = world.enemies.find((x) => x.id === ai.atk && x.alive);
    if (!e) { stay(); return face(tg ? toTg : a.yaw); }
    if (tg === e && dist <= def.range * T.attackStop) return face(toTg);
    return goTo(world, a, e.x, e.z, 6, dt);
  }
  if (order === 'advance' && M) {
    // 전진: 쏠 수 있는 적이 충분히 가까우면 멈춰서(정면을 돌리고) 쏜다
    if (tg && dist <= def.range * A.advanceStop) return face(toTg);
    // 발견된 가장 가까운 적 쪽으로, 없으면 기지 안으로
    let goal = null, gd = Infinity;
    for (const e of world.enemies) {
      if (!e.alive || e.spot <= 0) continue;
      const d = Math.hypot(e.x - a.x, e.z - a.z);
      if (d < gd) { gd = d; goal = e; }
    }
    if (goal) return goTo(world, a, goal.x, goal.z, 10, dt);
    if (!M.base) return face(tg ? toTg : a.yaw);            // 매복 미션: 보이는 적이 없으면 기다린다
    const r = M.base.r * A.advanceRing;
    const out = goTo(world, a, M.base.x + Math.sin(ai.slot) * r, M.base.z + Math.cos(ai.slot) * r, 3, dt);
    return out[0] === 0 && out[1] === 0 && tg ? face(toTg) : out;
  }
  // 자리 사수: 자리에서 벗어났으면 돌아가고, 자리에서는 적(없으면 정면) 쪽으로 차체를 돌린다
  const h = a.home;
  if (Math.hypot(a.x - h.x, a.z - h.z) > A.holdReturn) return goTo(world, a, h.x, h.z, 2, dt);
  return face(tg ? toTg : h.yaw);
}
