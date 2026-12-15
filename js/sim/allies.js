// 아군 전차 AI: 스스로 조준해 쏜다. 지휘(전진 / 자리 사수 / 집중 사격)를 따른다
import { CONFIG } from '../config.js';
import { DEG, clamp, wrapAngle } from './math.js';
import { makeTank, allyCfg, moveTank, aimTurretAt, fireShell, emit } from './core.js';
import { newAi, hasLOS, leadAim, driveToward } from './ai.js';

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
  if (!world.mission || !p.alive) return;
  world.spotT = (world.spotT || 0) - dt;
  if (world.spotT > 0) return;
  world.spotT = CONFIG.ai.losInterval;
  const dOf = (e) => Math.hypot(e.x - p.x, e.z - p.z);
  const near = world.enemies.filter((e) => e.alive && dOf(e) <= A.playerSight).sort((a, b) => dOf(a) - dOf(b));
  for (let i = 0; i < near.length && i < A.losChecks; i++) if (hasLOS(world, p, near[i])) near[i].spot = Math.max(near[i].spot, A.spotTime);
}

// 쏠 적 고르기: 직접 보이는 적은 발견 처리하고, 사거리 안에서 (직접 봤거나 발견된) 가장 가까운 적. 집중 사격 대상이 먼저
function pickEnemy(world, a, focus) {
  const def = a.adef, A = CONFIG.allies;
  const reach = Math.max(def.sight, def.range);
  const dOf = (e) => Math.hypot(e.x - a.x, e.z - a.z);
  const list = world.enemies.filter((e) => e.alive && dOf(e) <= reach).sort((x, y) => (y === focus) - (x === focus) || dOf(x) - dOf(y));
  let best = null;
  for (let i = 0; i < list.length && i < A.losChecks; i++) {
    const e = list[i], d = dOf(e);
    if (!hasLOS(world, a, e)) continue;
    if (d <= def.sight) e.spot = Math.max(e.spot, A.spotTime);
    if (!best && d <= def.range && (d <= def.sight || e.spot > 0)) best = e;
  }
  return best;
}

export function updateAllies(world, dt) {
  const A = CONFIG.allies, M = world.mission, g = CONFIG.world.gravity;
  spotByPlayer(world, dt);
  if (!world.allies.length) return;
  const order = M ? M.order : 'hold';
  const focus = M && M.focus.t > 0 ? world.enemies.find((e) => e.id === M.focus.id && e.alive) || null : null;
  for (const a of world.allies) {
    if (!a.alive) {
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

    const [fwd, turn] = allyMove(world, a, tg, dist, order, dt);
    moveTank(world, a, fwd, turn, dt);

    if (world.state === 'playing' && tg && ai.react <= 0 && a.reload <= 0 && ai.aligned && dist <= def.range) {
      const err = def.aimErr * DEG;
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
    if (goal) return driveToward(world, a, goal.x, goal.z, 1, 10, dt);
    const r = M.base.r * A.advanceRing;
    const out = driveToward(world, a, M.base.x + Math.sin(ai.slot) * r, M.base.z + Math.cos(ai.slot) * r, 1, 3, dt);
    return out[0] === 0 && out[1] === 0 && tg ? face(toTg) : out;
  }
  // 자리 사수: 자리에서 벗어났으면 돌아가고, 자리에서는 적(없으면 정면) 쪽으로 차체를 돌린다
  const h = a.home;
  if (Math.hypot(a.x - h.x, a.z - h.z) > A.holdReturn) return driveToward(world, a, h.x, h.z, 1, 2, dt);
  return face(tg ? toTg : h.yaw);
}
