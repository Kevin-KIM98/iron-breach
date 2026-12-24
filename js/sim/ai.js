// 적 AI: 정찰 경전차 · 주력 전차 · 중전차 · 대전차포 · 자폭 드론 (+ 아군 지원 드론의 비행)
import { CONFIG } from '../config.js';
import { DEG, clamp, wrapAngle, approach, solvePitch, dirFromYawPitch } from './math.js';
import {
  makeTank, enemyCfg, moveTank, aimTurretAt, fireShell, castSegment, turretPivot, emit, explode, spawnShell, subPos, applyDamage, aimHeight,
} from './core.js';
import { newId } from './map.js';

// 미션 난이도(1 ~ levels) → 적의 조준 숫자
export function difficulty(n) {
  const D = CONFIG.difficulty;
  const k = clamp((n - 1) / (D.levels - 1), 0, 1);
  let lead = 0;
  for (const [from, v] of D.lead) if (n >= from) lead = v;
  return {
    aimErr: D.aimErrStart + (D.aimErrEnd - D.aimErrStart) * k,
    react: D.reactStart + (D.reactEnd - D.reactStart) * k,
    lead,
  };
}

// 전차 AI 가 쓰는 기억 (적과 아군이 같이 쓴다)
export function newAi(world, x, z) {
  const r = world.rng;
  return {
    los: false, losT: r() * CONFIG.ai.losInterval, react: 0, alert: 0, lastSeen: null,
    slot: r() * Math.PI * 2, side: r() < 0.5 ? -1 : 1,
    stuckT: 0, stuckRef: [x, z], reverseT: 0, reverseTurn: 1,
    avoidT: 0, avoidOff: 0, detourT: 0, detourOff: 0, relocate: null, warn: 0, aligned: false, token: false,
    target: null, post: null, hurtFrom: null,
    order: null, dest: null, atk: null,        // 내 부대: 부대마다 내린 명령 ('move' | 'attack' | 'hold', 없으면 전체 명령)
    route: null, wp: 0,                        // 적 행렬: 따라갈 길목 [[x, z], …] · 지금 향하는 길목
  };
}

// 상대(target)가 보이는 거리: 숲에 숨어 포를 쏘지 않은 부대는 가까이 가야 보인다. 보병은 작아서 덜 보인다
export function seeDist(target, sight) {
  const W = CONFIG.woods, soft = !!target.cfg.soft;
  if (target.cover && !(target.revealT > 0)) return Math.min(sight, soft ? W.softSight : W.sight);
  return soft ? sight * W.openSoftMul : sight;
}

// post: { x, z, yaw } 를 주면 그 자리를 지키는 적(미션), route: [[x, z], …] 를 주면 길을 따라가는 행렬, 둘 다 없으면 목표를 쫓아오는 적
export function spawnEnemy(world, type, x, z, yaw, post = null, route = null) {
  const t = makeTank('enemy', 'enemy', enemyCfg(type), x, z, yaw, { enemyType: type });
  t.ai = newAi(world, x, z);
  t.ai.post = post;
  t.ai.route = route;
  if (type === 'boss') {
    // 보조 포탑 2개: rel = 차체 정면 기준 각도
    const S = CONFIG.boss.sub;
    t.subs = S.mounts.map(([ox, oz], i) => ({ ox, oz, rel: 0, pitch: 0, reload: S.firstShot[i], recoil: 0 }));
  }
  world.enemies.push(t);
  emit(world, { type: 'spawn', id: t.id, enemyType: type, pos: [x, 1, z] });
  return t;
}

export function spawnDrone(world, x, z) {
  const c = CONFIG.enemies.drone;
  const d = { id: newId(), kind: 'drone', team: 'enemy', role: null, x, y: c.cruiseY, z, yaw: 0, hp: c.hp, maxHp: c.hp, alive: true, fuse: -1 };
  world.drones.push(d);
  emit(world, { type: 'spawn', id: d.id, enemyType: 'drone', pos: [x, d.y, z] });
  return d;
}

// 아군 지원 드론: role = 'recon'(정찰) | 'strike'(자폭), goal = 보낼 곳 [x, z]
export function spawnAllyDrone(world, role, x, z, goal) {
  const S = CONFIG.support;
  const d = { id: newId(), kind: 'drone', team: 'player', role, x, y: S[role].y, z, yaw: Math.atan2(goal[0] - x, goal[1] - z),
    hp: S.hp, maxHp: S.hp, alive: true, fuse: -1, goal: [goal[0], goal[1]], tgt: null, pickT: 0, arrived: false, life: 0, ang: 0 };
  world.drones.push(d);
  return d;
}

// from 이 to 를 직접 볼 수 있나 (같은 편 전차는 가리지 않는다. 벽·바위·잔해·다른 편 전차는 가린다)
export function hasLOS(world, from, to) {
  const a = turretPivot(from);
  const hit = castSegment(world, [a[0], a[1] + 0.3, a[2]], [to.x, to.cfg.hull.y + 0.4, to.z], from.id, from.team);
  return !!hit && hit.kind === 'tank' && hit.obj === to;
}

// 조준할 지점: 목표의 움직임을 lead 비율만큼 앞질러 겨눈다. lastSeen 이 있으면 마지막으로 본 자리
export function leadAim(e, p, lead, lastSeen) {
  if (lastSeen) return [lastSeen[0], aimHeight(p), lastSeen[1]];
  const dist = Math.hypot(p.x - e.x, p.z - e.z);
  const t = dist / CONFIG.ammo.AP.speed;
  const vx = Math.sin(p.yaw) * p.speed, vz = Math.cos(p.yaw) * p.speed;
  return [p.x + vx * t * lead, aimHeight(p), p.z + vz * t * lead];
}

function fireAt(world, e, diff, tg) {
  const err = diff.aimErr * DEG * (e.def.aimErrMul || 1) * (world.tactical ? CONFIG.tactics.enemyAimMul : tg.kind === 'ally' ? CONFIG.allies.enemyAimMul : 1);
  e.ammo = 'AP';
  fireShell(world, e, (world.rng() * 2 - 1) * err, (world.rng() * 2 - 1) * err * 0.3);
  if (e.enemyType === 'main') {
    // 쏘고 나면 옆으로 자리를 옮긴다
    const ang = Math.atan2(tg.x - e.x, tg.z - e.z) + e.ai.side * Math.PI / 2;
    const d = e.def.relocate;
    e.ai.relocate = [e.x + Math.sin(ang) * d, e.z + Math.cos(ang) * d];
    e.ai.side *= -1;
  }
}

// 발사 권한(동시 사격 제한)과 상관없이 쏘는 적: 대전차포
const freeFire = (e) => e.enemyType === 'atgun';

// 보스 보조 포탑: 각자 조준해서 쏜다. 차체 정면 기준 ±arc 밖(뒤쪽)은 돌릴 수 없다
function updateSubs(world, e, dt, diff, dist, p) {
  const S = e.cfg.sub, ai = e.ai;
  const arc = S.arc * DEG, tol = CONFIG.ai.aimTolerance * DEG;
  e.subs.forEach((s, i) => {
    s.reload = Math.max(0, s.reload - dt);
    s.recoil = Math.max(0, s.recoil - dt * 2.5);
    const [mx, mz] = subPos(e, s);
    let want = 0, canAim = false;
    if (ai.los || ai.alert > 0) {
      const tp = leadAim(e, p, diff.lead, ai.los ? null : ai.lastSeen);
      const d = wrapAngle(Math.atan2(tp[0] - mx, tp[2] - mz) - e.yaw);
      canAim = Math.abs(d) <= arc;
      want = clamp(d, -arc, arc);
      const sol = solvePitch(CONFIG.ammo.AP.speed, CONFIG.world.gravity, Math.hypot(tp[0] - mx, tp[2] - mz), tp[1] - S.y);
      s.pitch = clamp(sol ?? 0, e.cfg.gunMinPitch * DEG, e.cfg.gunMaxPitch * DEG);
    }
    s.rel = approach(s.rel, want, S.turretRate * DEG * dt);
    const aligned = canAim && Math.abs(s.rel - want) < tol;
    if (world.state === 'playing' && ai.los && ai.react <= 0 && s.reload <= 0 && aligned && dist <= S.range) {
      const err = diff.aimErr * DEG * (e.def.aimErrMul || 1);
      const dir = dirFromYawPitch(e.yaw + s.rel + (world.rng() * 2 - 1) * err, s.pitch + (world.rng() * 2 - 1) * err * 0.3);
      const pos = [mx + dir[0] * S.gunLength, S.y + dir[1] * S.gunLength, mz + dir[2] * S.gunLength];
      spawnShell(world, pos, dir, 'AP', e, S.damage);
      s.reload = S.reload; s.recoil = 1;
      emit(world, { type: 'fire', pos, dir, ammo: 'AP', id: e.id, player: false, team: e.team, damage: S.damage, sub: i });
    }
  });
}

// 노릴 상대 고르기: 지금 노리던 상대가 계속 보이면 그대로, 아니면 시야 안에서 보이는 가장 가까운 상대 (나 또는 아군)
function pickTarget(world, e, foes) {
  const sight = e.def.sight, cur = e.ai.target;
  const dOf = (t) => Math.hypot(t.x - e.x, t.z - e.z);
  if (cur && cur.alive && dOf(cur) <= seeDist(cur, sight) && hasLOS(world, e, cur)) return cur;
  const near = foes.filter((t) => t !== cur && dOf(t) <= seeDist(t, sight)).sort((a, b) => dOf(a) - dOf(b));
  for (let i = 0; i < near.length && i < CONFIG.allies.losChecks; i++) if (hasLOS(world, e, near[i])) return near[i];
  return null;
}

export function updateEnemies(world, dt) {
  const player = world.player;
  const diff = world.diff || difficulty(1);
  const g = CONFIG.world.gravity;
  const foes = [player, ...world.allies].filter((t) => t.alive);
  // 발사 권한: 나를 보고 있는 적 중 maxShooters 대만. 보스가 항상 먼저, 그다음 이미 가진 적, 빈자리는 가까운 순
  // (아군을 노리는 적은 권한 없이 쏜다)
  const cand = world.enemies.filter((e) => e.alive && e.ai.los && e.ai.target === player && !freeFire(e));
  const bosses = cand.filter((e) => e.enemyType === 'boss');
  const keep = cand.filter((e) => e.ai.token && !bosses.includes(e));
  const rest = cand.filter((e) => !keep.includes(e) && !bosses.includes(e))
    .sort((a, b) => Math.hypot(a.x - player.x, a.z - player.z) - Math.hypot(b.x - player.x, b.z - player.z));
  const shooters = [...bosses, ...keep, ...rest].slice(0, CONFIG.ai.maxShooters);
  for (const e of world.enemies) e.ai.token = shooters.includes(e);
  for (const e of world.enemies) {
    if (!e.alive) {
      e.wreckAge += dt;
      e.pop.vy -= g * dt; e.pop.y += e.pop.vy * dt;
      if (e.pop.y > 0) e.pop.rot += dt * 4;
      if (e.pop.y < 0) { e.pop.y = 0; e.pop.vy = 0; }
      continue;
    }
    const ai = e.ai, def = e.def;
    e.spot = Math.max(0, e.spot - dt);
    e.reload = Math.max(0, e.reload - dt);
    e.recoil = Math.max(0, e.recoil - dt * 2.5);
    e.engineDmg = Math.max(0, e.engineDmg - dt);

    // 시야 확인 · 노릴 상대 고르기 (주기적으로)
    ai.losT -= dt;
    if (ai.losT <= 0) {
      ai.losT = CONFIG.ai.losInterval;
      const was = ai.los;
      const seen = pickTarget(world, e, foes);
      ai.los = !!seen;
      if (seen) ai.target = seen;
      if (ai.los && !was) ai.react = diff.react;
    }
    if (ai.target && !ai.target.alive) { ai.target = null; ai.los = false; }
    // p = 지금 상대하는 쪽 (본 적이 없으면 내 탱크)
    const p = ai.target || player;
    const dist = Math.hypot(p.x - e.x, p.z - e.z);
    if (ai.los) { ai.alert = CONFIG.ai.alertTime; ai.lastSeen = [p.x, p.z]; }
    else {
      if (ai.hurtFrom) { ai.alert = CONFIG.ai.alertTime; ai.lastSeen = ai.hurtFrom; }   // 안 보이는 곳에서 맞음 → 그쪽을 경계
      ai.alert = Math.max(0, ai.alert - dt);
    }
    ai.hurtFrom = null;
    ai.react = Math.max(0, ai.react - dt);

    // 조준
    if (ai.los || ai.alert > 0) ai.aligned = aimTurretAt(e, leadAim(e, p, diff.lead, ai.los ? null : ai.lastSeen), dt);
    else { aimTurretAt(e, [e.x + Math.sin(e.yaw) * 60, 1.5, e.z + Math.cos(e.yaw) * 60], dt); ai.aligned = false; }

    // 이동
    if (e.cfg.maxSpeed > 0) {
      const [fwd, turn] = ai.route ? convoyMove(world, e, p, dist, dt) : ai.post ? guardMove(world, e, p, dist, dt) : decideMove(world, e, p, dist, dt);
      moveTank(world, e, fwd, turn, dt);
    }
    if (e.escaped) continue;

    // 발사
    const token = freeFire(e) || ai.token || p !== player;
    const canFire = world.state === 'playing' && token && ai.los && ai.react <= 0 && e.reload <= 0 && ai.aligned && dist <= def.range;
    if (e.enemyType === 'atgun') {
      if (ai.warn > 0) {
        ai.warn -= dt;
        if (!ai.los) { ai.warn = 0; emit(world, { type: 'atCancel', id: e.id }); }
        else if (ai.warn <= 0) { fireAt(world, e, diff, p); ai.warn = 0; }
      } else if (canFire) {
        ai.warn = def.warn;
        emit(world, { type: 'atWarn', id: e.id, time: def.warn, target: p.id });
      }
    } else if (canFire) fireAt(world, e, diff, p);
    if (e.subs) updateSubs(world, e, dt, diff, dist, p);
  }

  // 길 끝까지 빠져나간 행렬은 전장에서 사라진다
  if (world.enemies.some((e) => e.escaped)) {
    for (const e of world.enemies) if (e.escaped) emit(world, { type: 'removed', id: e.id });
    world.enemies = world.enemies.filter((e) => !e.escaped);
  }

  // 잔해가 너무 많으면 오래된 것부터 치움
  const wrecks = world.enemies.filter((e) => !e.alive);
  if (wrecks.length > CONFIG.ai.wreckMax) {
    wrecks.sort((a, b) => b.wreckAge - a.wreckAge);
    const drop = new Set(wrecks.slice(0, wrecks.length - CONFIG.ai.wreckMax));
    for (const e of drop) emit(world, { type: 'removed', id: e.id });
    world.enemies = world.enemies.filter((e) => !drop.has(e));
  }
}

// ── 자리를 지키는 적 (미션): 자기 자리에서 leash 밖으로는 나오지 않는다 ──
function guardMove(world, e, p, dist, dt) {
  const ai = e.ai, def = e.def, G = CONFIG.missions.guard, M = world.mission;
  if (ai.reverseT > 0) { ai.reverseT -= dt; return [-1, ai.reverseTurn]; }
  let post = ai.post;
  if (M && M.rally) {
    // 기지가 점령당하는 중: 기지 안으로 모여 막는다
    const r = M.base.r * G.rally;
    post = { x: M.base.x + Math.sin(ai.slot) * r, z: M.base.z + Math.cos(ai.slot) * r, yaw: post.yaw };
  }
  const leash = e.enemyType === 'scout' ? G.scoutLeash : G.leash;
  const held = (gx, gz) => {
    const dx = gx - post.x, dz = gz - post.z, d = Math.hypot(dx, dz);
    return d > leash ? [post.x + dx / d * leash, post.z + dz / d * leash] : [gx, gz];
  };
  const face = (ang) => [0, clamp(wrapAngle(ang - e.yaw) * 2.5, -1, 1)];
  const toP = Math.atan2(p.x - e.x, p.z - e.z);
  // 싸우다가 자리에서 너무 멀어졌으면 먼저 돌아온다 (포탑은 계속 쏜다)
  if (Math.hypot(e.x - post.x, e.z - post.z) > leash) return driveToward(world, e, post.x, post.z, 1, G.postStop, dt);
  if (ai.los) {
    if (e.enemyType === 'scout') {
      // 상대의 옆·뒤로 돌아 들어가되 자리에서 너무 멀어지지 않는다 (멈추지 않고 쏜다)
      const ang = p.yaw + Math.PI + ai.side * 50 * DEG;
      const [gx, gz] = held(p.x + Math.sin(ang) * def.flankDist, p.z + Math.cos(ang) * def.flankDist);
      if (Math.hypot(gx - e.x, gz - e.z) < 6) ai.side *= -1;
      return driveToward(world, e, gx, gz, 1, 0, dt);
    }
    if (dist <= def.range) {
      if (e.enemyType === 'main' && ai.relocate && e.reload > 0.4) {
        const [gx, gz] = held(ai.relocate[0], ai.relocate[1]);
        const r = driveToward(world, e, gx, gz, 0.8, 2, dt);
        if (r[0] === 0) ai.relocate = null;
        return r;
      }
      return e.enemyType === 'heavy' || e.enemyType === 'boss' ? face(toP) : [0, 0];
    }
    const [gx, gz] = held(p.x, p.z);
    const r = driveToward(world, e, gx, gz, 0.9, 2, dt);
    return r[0] === 0 && r[1] === 0 ? face(toP) : r;
  }
  if (ai.alert > 0 && ai.lastSeen) {
    const [gx, gz] = held(ai.lastSeen[0], ai.lastSeen[1]);
    const r = driveToward(world, e, gx, gz, 0.8, 4, dt);
    return r[0] === 0 && r[1] === 0 ? face(Math.atan2(ai.lastSeen[0] - e.x, ai.lastSeen[1] - e.z)) : r;
  }
  const r = driveToward(world, e, post.x, post.z, 0.8, G.postStop, dt);
  return r[0] === 0 && r[1] === 0 ? face(post.yaw) : r;
}

// ── 길을 따라가는 적 행렬 (매복 미션): 사거리 안에 보이는 상대가 있으면 멈춰서 싸우고, 아니면 길 끝까지 달린다 ──
function convoyMove(world, e, p, dist, dt) {
  const ai = e.ai, def = e.def, C = CONFIG.missions.convoy;
  if (ai.reverseT > 0) { ai.reverseT -= dt; return [-1, ai.reverseTurn]; }
  if (!ai.jamRef) ai.jamRef = [e.x, e.z];
  if (ai.los && dist <= def.range) { ai.jamT = 0; ai.jamRef = [e.x, e.z]; return [0, clamp(wrapAngle(Math.atan2(p.x - e.x, p.z - e.z) - e.yaw) * 2.5, -1, 1)]; }
  const wp = ai.route[ai.wp];
  if (Math.hypot(wp[0] - e.x, wp[1] - e.z) <= C.reach) {
    if (ai.wp >= ai.route.length - 1) {
      e.escaped = true;
      if (world.mission) world.mission.escaped++;
      emit(world, { type: 'escaped', id: e.id, enemyType: e.enemyType, pos: [e.x, 1, e.z] });
      return [0, 0];
    }
    ai.wp++;
  }
  const next = ai.route[ai.wp], sp = Math.min(1, C.speed / e.cfg.maxSpeed);
  // 앞서 격파된 차의 잔해에 막혀 jam 초 동안 거의 못 갔으면, 잠깐(push 초) 잔해를 밀고 곧장 지나간다
  // (행렬이 길에서 갇혀 미션이 끝나지 않는 일을 막는다)
  ai.jamT = (ai.jamT || 0) + dt;
  if (ai.jamT >= C.jam) {
    if (Math.hypot(e.x - ai.jamRef[0], e.z - ai.jamRef[1]) < C.jamMove) e.pushT = C.push;
    ai.jamT = 0; ai.jamRef = [e.x, e.z];
  }
  if (e.pushT > 0) {
    e.pushT -= dt;
    const d = wrapAngle(Math.atan2(next[0] - e.x, next[1] - e.z) - e.yaw);
    return [Math.abs(d) > 1.2 ? 0.2 : sp, clamp(d * 2.5, -1, 1)];
  }
  return driveToward(world, e, next[0], next[1], sp, 0, dt);
}

// ── 쫓아오는 적의 종류별 이동 결정: [전진, 회전] ──
function decideMove(world, e, p, dist, dt) {
  const ai = e.ai, def = e.def;
  if (ai.reverseT > 0) { ai.reverseT -= dt; return [-1, ai.reverseTurn]; }
  const toPlayer = Math.atan2(p.x - e.x, p.z - e.z);

  switch (e.enemyType) {
    case 'scout': {
      // 상대 뒤쪽 옆으로 돌아 들어간다 (멈추지 않고 쏜다)
      const ang = p.yaw + Math.PI + ai.side * 50 * DEG;
      const gx = p.x + Math.sin(ang) * def.flankDist, gz = p.z + Math.cos(ang) * def.flankDist;
      if (Math.hypot(gx - e.x, gz - e.z) < 6) ai.side *= -1;
      return driveToward(world, e, gx, gz, 1, 0, dt);
    }
    case 'boss': {
      // 천천히 밀고 들어온 뒤, 정면 장갑을 상대 쪽으로 돌리며 버틴다
      // (벽에 가려 안 보이면 보일 때까지 더 밀고 들어온다)
      const stop = ai.los ? CONFIG.boss.holdDist : CONFIG.boss.closeDist;
      if (dist > stop) return driveToward(world, e, p.x, p.z, 1, stop, dt);
      const d = wrapAngle(toPlayer - e.yaw);
      return [0, clamp(d * 2.5, -1, 1)];
    }
    case 'heavy': {
      if (ai.los && dist <= def.range) {
        // 정면 장갑을 상대 쪽으로 유지하며 버틴다
        const d = wrapAngle(toPlayer - e.yaw);
        return [0, clamp(d * 2.5, -1, 1)];
      }
      return driveToward(world, e, p.x, p.z, 0.9, def.range - 8, dt);
    }
    case 'main':
    default: {
      if (ai.los && dist <= def.range) {
        if (ai.relocate && e.reload > 0.4) {
          const r = driveToward(world, e, ai.relocate[0], ai.relocate[1], 0.8, 2, dt);
          if (r[0] === 0) ai.relocate = null;
          return r;
        }
        return [0, 0];
      }
      // 상대를 둘러싸는 자기 자리(반지름 ringDist)로
      const gx = p.x + Math.sin(ai.slot) * def.ringDist, gz = p.z + Math.cos(ai.slot) * def.ringDist;
      return driveToward(world, e, gx, gz, 1, 3, dt);
    }
  }
}

export function driveToward(world, e, gx, gz, speed, stopDist, dt) {
  const ai = e.ai;
  const dx = gx - e.x, dz = gz - e.z;
  const d = Math.hypot(dx, dz);
  if (d < stopDist) return [0, 0];
  let heading = Math.atan2(dx, dz);

  // 장애물 피하기 (0.25초마다 탐색)
  ai.avoidT -= dt;
  if (ai.avoidT <= 0) { ai.avoidT = 0.25; ai.avoidOff = findOpening(world, e, heading); }
  // 끼었다가 후진한 직후에는 잠깐 옆으로 크게 돌아간다 (벽과 잔해 사이에 갇히지 않게, 끼일 때마다 좌우를 바꿔서)
  if (ai.detourT > 0) { ai.detourT -= dt; heading += ai.detourOff; }
  else heading += ai.avoidOff;

  const diff = wrapAngle(heading - e.yaw);
  const turn = clamp(diff * 2.5, -1, 1);
  const a = Math.abs(diff);
  const fwd = a > 1.6 ? 0.15 : speed * (a > 0.7 ? 0.5 : 1);

  // 끼임 감지 → 잠깐 후진
  ai.stuckT += dt;
  if (ai.stuckT >= CONFIG.ai.stuckCheck) {
    const moved = Math.hypot(e.x - ai.stuckRef[0], e.z - ai.stuckRef[1]);
    if (moved < CONFIG.ai.stuckMove && fwd > 0.2) {
      ai.reverseT = CONFIG.ai.reverseTime;
      ai.reverseTurn = world.rng() < 0.5 ? -1 : 1;
      ai.side *= -1;
      ai.detourT = CONFIG.ai.detourTime; ai.detourOff = ai.side * CONFIG.ai.detourAngle * DEG;
    }
    ai.stuckT = 0; ai.stuckRef = [e.x, e.z];
  }
  return [fwd, turn];
}

function blockedAt(world, e, heading) {
  const L = CONFIG.ai.probeDist + e.cfg.radius;
  const from = [e.x, 1.0, e.z];
  const to = [e.x + Math.sin(heading) * L, 1.0, e.z + Math.cos(heading) * L];
  const hit = castSegment(world, from, to, e.id, null);
  if (!hit) return false;
  if (hit.kind === 'crate' || hit.kind === 'ground' || hit.kind === 'drone') return false;
  if (hit.kind === 'tank' && hit.obj === world.player) return false;
  return true;
}

function findOpening(world, e, heading) {
  if (!blockedAt(world, e, heading)) return 0;
  const step = CONFIG.ai.probeAngle * DEG;
  const s = e.ai.side;
  for (const k of [1, 2, 3]) {
    if (!blockedAt(world, e, heading + s * step * k)) return s * step * k;
    if (!blockedAt(world, e, heading - s * step * k)) return -s * step * k;
  }
  return s * Math.PI / 2;
}

// ── 드론: 적 자폭 드론 · 아군 정찰 드론 · 아군 자폭 드론 ──
export function updateDrones(world, dt) {
  for (const d of world.drones) {
    if (!d.alive) continue;
    if (d.role === 'recon') stepRecon(world, d, dt);
    else if (d.role === 'strike') stepStrike(world, d, dt);
    else stepSuicide(world, d, dt);
  }
  if (world.drones.some((d) => !d.alive)) world.drones = world.drones.filter((d) => d.alive);
}

// 적 자폭 드론: 가장 가까운 상대(나 또는 아군)에게 날아가 터진다
function stepSuicide(world, d, dt) {
  const c = CONFIG.enemies.drone;
  let p = world.player, best = Infinity;
  for (const t of [world.player, ...world.allies]) {
    if (!t.alive) continue;
    const dd = Math.hypot(t.x - d.x, t.z - d.z);
    if (dd < best) { best = dd; p = t; }
  }
  const dx = p.x - d.x, dz = p.z - d.z;
  const hd = Math.hypot(dx, dz);
  if (d.fuse >= 0) {
    d.fuse -= dt;
    d.y = approach(d.y, 1.4, 6 * dt);
    if (d.fuse < 0) {
      d.alive = false; d.exploded = true;
      emit(world, { type: 'droneBoom', id: d.id, pos: [d.x, d.y, d.z], team: d.team });
      explode(world, [d.x, d.y, d.z], c.splash, c.damage, 'enemy', d.id, null, null, c.splashMin);
    }
    return;
  }
  if (p.alive && hd > 0.3) {
    const sp = Math.min(c.speed * dt, hd);
    d.x += dx / hd * sp; d.z += dz / hd * sp;
    d.yaw = Math.atan2(dx, dz);
  }
  d.y = approach(d.y, hd > c.diveDist ? c.cruiseY : 1.4, 5 * dt);
  if (p.alive && hd < c.trigger) {
    d.fuse = c.fuse;
    emit(world, { type: 'droneArm', id: d.id, pos: [d.x, d.y, d.z], target: p.id });
  }
}

// 아군 정찰 드론: 지정한 곳 위를 맴돌며 radius 안의 적을 「발견」 상태로 만든다
function stepRecon(world, d, dt) {
  const R = CONFIG.support.recon;
  const mark = () => {
    let n = 0;
    for (const e of world.enemies) {
      if (!e.alive || Math.hypot(e.x - d.goal[0], e.z - d.goal[1]) > R.radius) continue;
      e.spot = Math.max(e.spot, CONFIG.allies.spotTime); n++;
    }
    return n;
  };
  d.y = approach(d.y, R.y, 8 * dt);
  if (!d.arrived) {
    const dx = d.goal[0] - d.x, dz = d.goal[1] - d.z, hd = Math.hypot(dx, dz);
    if (hd <= R.orbit + 0.5) {
      d.arrived = true; d.life = R.time; d.ang = Math.atan2(d.x - d.goal[0], d.z - d.goal[1]);
      emit(world, { type: 'reconOn', id: d.id, pos: [d.goal[0], 0, d.goal[1]], radius: R.radius, time: R.time, found: mark() });
    } else {
      const sp = Math.min(R.speed * dt, hd - R.orbit);
      d.x += dx / hd * sp; d.z += dz / hd * sp; d.yaw = Math.atan2(dx, dz);
    }
    return;
  }
  d.life -= dt;
  d.ang += R.orbitRate * dt;
  d.x = d.goal[0] + Math.sin(d.ang) * R.orbit; d.z = d.goal[1] + Math.cos(d.ang) * R.orbit;
  d.yaw = d.ang + Math.PI / 2;
  mark();
  if (d.life <= 0) { d.alive = false; emit(world, { type: 'reconOff', id: d.id, pos: [d.x, d.y, d.z] }); }
}

// 아군 자폭 드론: 지정한 곳 주변(radius)의 적 하나를 골라 내리꽂힌다. 적이 없으면 지정한 곳에 떨어진다
function stepStrike(world, d, dt) {
  const S = CONFIG.support.strike;
  d.pickT -= dt;
  if (d.pickT <= 0 || (d.tgt && !d.tgt.alive)) {
    d.pickT = S.retarget;
    let best = null, bs = Infinity;
    for (const e of world.enemies) {
      if (!e.alive || Math.hypot(e.x - d.goal[0], e.z - d.goal[1]) > S.radius) continue;
      // 다른 드론이 덜 노리는 적을 먼저 (한 대에 몰리지 않게)
      const others = world.drones.filter((o) => o !== d && o.alive && o.role === 'strike' && o.tgt === e).length;
      const score = others * 1000 + Math.hypot(e.x - d.x, e.z - d.z);
      if (score < bs) { bs = score; best = e; }
    }
    d.tgt = best;
  }
  const tx = d.tgt ? d.tgt.x : d.goal[0], tz = d.tgt ? d.tgt.z : d.goal[1];
  const dx = tx - d.x, dz = tz - d.z, hd = Math.hypot(dx, dz);
  if (hd > 0.01) {
    const sp = Math.min(S.speed * dt, hd);
    d.x += dx / hd * sp; d.z += dz / hd * sp; d.yaw = Math.atan2(dx, dz);
  }
  d.y = approach(d.y, hd > S.diveDist ? S.y : 1.4, S.diveRate * dt);
  if (hd < S.trigger) {
    d.alive = false; d.exploded = true;
    const pos = [d.x, d.y, d.z], owner = world.player.id;       // 내가 부른 드론의 전과는 내 격파로 친다
    emit(world, { type: 'droneBoom', id: d.id, pos, team: d.team });
    const tgt = d.tgt && d.tgt.alive ? d.tgt : null;
    if (tgt) {
      emit(world, { type: 'splash', pos: [tgt.x, 2, tgt.z], id: tgt.id, dmg: S.damage });
      applyDamage(world, tgt, S.damage, owner, pos);
    }
    explode(world, pos, S.splash, S.splashDamage, 'player', owner, tgt, null, S.splashMin);
  }
}
