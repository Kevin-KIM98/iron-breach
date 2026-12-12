// 적 AI: 정찰 경전차 · 주력 전차 · 중전차 · 대전차포 · 자폭 드론
import { CONFIG } from '../config.js';
import { DEG, clamp, wrapAngle, approach, solvePitch, dirFromYawPitch } from './math.js';
import {
  makeTank, enemyCfg, moveTank, aimTurretAt, fireShell, castSegment, turretPivot, emit, explode, spawnShell, subPos,
} from './core.js';
import { newId } from './map.js';

// 웨이브 번호 → 난이도 숫자
export function difficulty(n) {
  const D = CONFIG.difficulty;
  const k = clamp((n - 1) / (CONFIG.waves.max - 1), 0, 1);
  let lead = 0;
  for (const [from, v] of D.lead) if (n >= from) lead = v;
  return {
    aimErr: D.aimErrStart + (D.aimErrEnd - D.aimErrStart) * k,
    react: D.reactStart + (D.reactEnd - D.reactStart) * k,
    lead,
  };
}

export function spawnEnemy(world, type, x, z, yaw) {
  const t = makeTank('enemy', 'enemy', enemyCfg(type), x, z, yaw, { enemyType: type });
  const r = world.rng;
  t.ai = {
    los: false, losT: r() * CONFIG.ai.losInterval, react: 0, alert: 0, lastSeen: null,
    slot: r() * Math.PI * 2, side: r() < 0.5 ? -1 : 1,
    stuckT: 0, stuckRef: [x, z], reverseT: 0, reverseTurn: 1,
    avoidT: 0, avoidOff: 0, relocate: null, warn: 0, aligned: false, token: false,
  };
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
  const d = { id: newId(), kind: 'drone', team: 'enemy', x, y: c.cruiseY, z, yaw: 0, hp: c.hp, maxHp: c.hp, alive: true, fuse: -1 };
  world.drones.push(d);
  emit(world, { type: 'spawn', id: d.id, enemyType: 'drone', pos: [x, d.y, z] });
  return d;
}

export function hasLOS(world, e, p) {
  const a = turretPivot(e);
  const from = [a[0], a[1] + 0.3, a[2]];
  const to = [p.x, p.cfg.hull.y + 0.4, p.z];
  const hit = castSegment(world, from, to, e.id, 'enemy');
  return !!hit && hit.kind === 'tank' && hit.obj === p;
}

function aimPoint(e, p, lead, lastSeen) {
  if (lastSeen) return [lastSeen[0], p.cfg.hull.y + 0.3, lastSeen[1]];
  const dist = Math.hypot(p.x - e.x, p.z - e.z);
  const t = dist / CONFIG.ammo.AP.speed;
  const vx = Math.sin(p.yaw) * p.speed, vz = Math.cos(p.yaw) * p.speed;
  return [p.x + vx * t * lead, p.cfg.hull.y + 0.3, p.z + vz * t * lead];
}

function fireAt(world, e, diff) {
  const err = diff.aimErr * DEG * (e.def.aimErrMul || 1);
  e.ammo = 'AP';
  fireShell(world, e, (world.rng() * 2 - 1) * err, (world.rng() * 2 - 1) * err * 0.3);
  if (e.enemyType === 'main') {
    // 쏘고 나면 옆으로 자리를 옮긴다
    const p = world.player;
    const ang = Math.atan2(p.x - e.x, p.z - e.z) + e.ai.side * Math.PI / 2;
    const d = e.def.relocate;
    e.ai.relocate = [e.x + Math.sin(ang) * d, e.z + Math.cos(ang) * d];
    e.ai.side *= -1;
  }
}

// 발사 권한(동시 사격 제한)과 상관없이 쏘는 적: 대전차포
const freeFire = (e) => e.enemyType === 'atgun';

// 보스 보조 포탑: 각자 조준해서 쏜다. 차체 정면 기준 ±arc 밖(뒤쪽)은 돌릴 수 없다
function updateSubs(world, e, dt, diff, dist) {
  const S = e.cfg.sub, ai = e.ai, p = world.player;
  const arc = S.arc * DEG, tol = CONFIG.ai.aimTolerance * DEG;
  e.subs.forEach((s, i) => {
    s.reload = Math.max(0, s.reload - dt);
    s.recoil = Math.max(0, s.recoil - dt * 2.5);
    const [mx, mz] = subPos(e, s);
    let want = 0, canAim = false;
    if (ai.los || ai.alert > 0) {
      const tp = aimPoint(e, p, diff.lead, ai.los ? null : ai.lastSeen);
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
      emit(world, { type: 'fire', pos, dir, ammo: 'AP', id: e.id, player: false, damage: S.damage, sub: i });
    }
  });
}

export function updateEnemies(world, dt) {
  const p = world.player;
  const diff = difficulty(world.wave ? Math.max(1, world.wave.n) : 1);
  const g = CONFIG.world.gravity;
  // 발사 권한: 시야에 들어온 적 중 maxShooters 대만. 보스가 항상 먼저, 그다음 이미 가진 적, 빈자리는 가까운 순
  const cand = world.enemies.filter((e) => e.alive && e.ai.los && !freeFire(e));
  const bosses = cand.filter((e) => e.enemyType === 'boss');
  const keep = cand.filter((e) => e.ai.token && !bosses.includes(e));
  const rest = cand.filter((e) => !keep.includes(e) && !bosses.includes(e))
    .sort((a, b) => Math.hypot(a.x - p.x, a.z - p.z) - Math.hypot(b.x - p.x, b.z - p.z));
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
    e.reload = Math.max(0, e.reload - dt);
    e.recoil = Math.max(0, e.recoil - dt * 2.5);
    e.engineDmg = Math.max(0, e.engineDmg - dt);
    const dist = Math.hypot(p.x - e.x, p.z - e.z);

    // 시야 확인 (주기적으로)
    ai.losT -= dt;
    if (ai.losT <= 0) {
      ai.losT = CONFIG.ai.losInterval;
      const was = ai.los;
      ai.los = p.alive && dist <= def.sight && hasLOS(world, e, p);
      if (ai.los && !was) ai.react = diff.react;
    }
    if (ai.los) { ai.alert = CONFIG.ai.alertTime; ai.lastSeen = [p.x, p.z]; }
    else ai.alert = Math.max(0, ai.alert - dt);
    ai.react = Math.max(0, ai.react - dt);

    // 조준
    if (ai.los || ai.alert > 0) ai.aligned = aimTurretAt(e, aimPoint(e, p, diff.lead, ai.los ? null : ai.lastSeen), dt);
    else { aimTurretAt(e, [e.x + Math.sin(e.yaw) * 60, 1.5, e.z + Math.cos(e.yaw) * 60], dt); ai.aligned = false; }

    // 이동
    if (e.cfg.maxSpeed > 0) {
      const [fwd, turn] = decideMove(world, e, dist, dt);
      moveTank(world, e, fwd, turn, dt);
    }

    // 발사
    const token = freeFire(e) || ai.token;
    const canFire = world.state === 'playing' && token && ai.los && ai.react <= 0 && e.reload <= 0 && ai.aligned && dist <= def.range;
    if (e.enemyType === 'atgun') {
      if (ai.warn > 0) {
        ai.warn -= dt;
        if (!ai.los) { ai.warn = 0; emit(world, { type: 'atCancel', id: e.id }); }
        else if (ai.warn <= 0) { fireAt(world, e, diff); ai.warn = 0; }
      } else if (canFire) {
        ai.warn = def.warn;
        emit(world, { type: 'atWarn', id: e.id, time: def.warn });
      }
    } else if (canFire) fireAt(world, e, diff);
    if (e.subs) updateSubs(world, e, dt, diff, dist);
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

// ── 종류별 이동 결정: [전진, 회전] ──
function decideMove(world, e, dist, dt) {
  const ai = e.ai, def = e.def, p = world.player;
  if (ai.reverseT > 0) { ai.reverseT -= dt; return [-1, ai.reverseTurn]; }
  const toPlayer = Math.atan2(p.x - e.x, p.z - e.z);

  switch (e.enemyType) {
    case 'scout': {
      // 플레이어 뒤쪽 옆으로 돌아 들어간다 (멈추지 않고 쏜다)
      const ang = p.yaw + Math.PI + ai.side * 50 * DEG;
      const gx = p.x + Math.sin(ang) * def.flankDist, gz = p.z + Math.cos(ang) * def.flankDist;
      if (Math.hypot(gx - e.x, gz - e.z) < 6) ai.side *= -1;
      return driveToward(world, e, gx, gz, 1, 0, dt);
    }
    case 'boss': {
      // 천천히 밀고 들어온 뒤, 정면 장갑을 내 쪽으로 돌리며 버틴다
      // (벽에 가려 안 보이면 보일 때까지 더 밀고 들어온다)
      const stop = ai.los ? CONFIG.boss.holdDist : CONFIG.boss.closeDist;
      if (dist > stop) return driveToward(world, e, p.x, p.z, 1, stop, dt);
      const d = wrapAngle(toPlayer - e.yaw);
      return [0, clamp(d * 2.5, -1, 1)];
    }
    case 'heavy': {
      if (ai.los && dist <= def.range) {
        // 정면 장갑을 플레이어 쪽으로 유지하며 버틴다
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
      // 플레이어를 둘러싸는 자기 자리(반지름 ringDist)로
      const gx = p.x + Math.sin(ai.slot) * def.ringDist, gz = p.z + Math.cos(ai.slot) * def.ringDist;
      return driveToward(world, e, gx, gz, 1, 3, dt);
    }
  }
}

function driveToward(world, e, gx, gz, speed, stopDist, dt) {
  const ai = e.ai;
  const dx = gx - e.x, dz = gz - e.z;
  const d = Math.hypot(dx, dz);
  if (d < stopDist) return [0, 0];
  let heading = Math.atan2(dx, dz);

  // 장애물 피하기 (0.25초마다 탐색)
  ai.avoidT -= dt;
  if (ai.avoidT <= 0) { ai.avoidT = 0.25; ai.avoidOff = findOpening(world, e, heading); }
  heading += ai.avoidOff;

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

// ── 자폭 드론 ──
export function updateDrones(world, dt) {
  const c = CONFIG.enemies.drone, p = world.player;
  for (const d of world.drones) {
    if (!d.alive) continue;
    const dx = p.x - d.x, dz = p.z - d.z;
    const hd = Math.hypot(dx, dz);
    if (d.fuse >= 0) {
      d.fuse -= dt;
      d.y = approach(d.y, 1.4, 6 * dt);
      if (d.fuse < 0) {
        d.alive = false; d.exploded = true;
        emit(world, { type: 'droneBoom', id: d.id, pos: [d.x, d.y, d.z] });
        explode(world, [d.x, d.y, d.z], c.splash, c.damage, 'enemy', d.id, null, null, c.splashMin);
      }
      continue;
    }
    if (p.alive && hd > 0.3) {
      const sp = Math.min(c.speed * dt, hd);
      d.x += dx / hd * sp; d.z += dz / hd * sp;
      d.yaw = Math.atan2(dx, dz);
    }
    d.y = approach(d.y, hd > c.diveDist ? c.cruiseY : 1.4, 5 * dt);
    if (p.alive && hd < c.trigger) {
      d.fuse = c.fuse;
      emit(world, { type: 'droneArm', id: d.id, pos: [d.x, d.y, d.z] });
    }
  }
  if (world.drones.some((d) => !d.alive)) world.drones = world.drones.filter((d) => d.alive);
}
