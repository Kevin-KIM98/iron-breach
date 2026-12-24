// 탱크·포탄·충돌의 공용 규칙 (플레이어와 적이 같이 쓴다)
import { CONFIG } from '../config.js';
import {
  DEG, clamp, rotateToward, approach, worldToLocal, localToWorld, dirFromYawPitch, solvePitch,
} from './math.js';
import { segmentBox, segmentSphere, armorCheck } from './combat.js';
import { newId } from './map.js';

export function emit(world, ev) { world.events.push(ev); }

// 차체(판정 상자·기본 움직임) 이름 → 숫자 묶음
export function bodyCfg(name) {
  return name === 'atgun' ? CONFIG.atgunBody : name === 'boss' ? CONFIG.bossBody : name === 'inf' ? CONFIG.infBody : CONFIG.tanks[name];
}

export function enemyCfg(type) {
  const def = CONFIG.enemies[type];
  const body = bodyCfg(def.body);
  const extra = def.body === 'boss' ? { engine: CONFIG.boss.engine, sub: CONFIG.boss.sub } : {};
  return {
    ...body, ...extra, name: def.name, hp: def.hp, damage: def.damage, reload: def.reload,
    maxSpeed: def.maxSpeed, reverseSpeed: def.maxSpeed * 0.5,
    turnRate: def.turnRate, turretRate: def.turretRate,
  };
}

// 아군 전차 능력치: 빌려 쓰는 차체 + 종류별 숫자 + 「아군 강화」 단계
export function allyCfg(type, level = 0) {
  const def = CONFIG.allies.types[type], U = CONFIG.command.ally;
  return {
    ...bodyCfg(def.body), cls: def.name, name: def.name,
    hp: Math.round(def.hp * (1 + U.hp * level)), damage: def.damage * (1 + U.damage * level), reload: def.reload,
    maxSpeed: def.maxSpeed, reverseSpeed: def.maxSpeed * 0.5,
    turnRate: def.turnRate, turretRate: def.turretRate,
  };
}

export function makeTank(kind, team, cfg, x, z, yaw, extra = {}) {
  const hp = extra.hp ?? cfg.hp;
  return {
    id: newId(), kind, team, cfg, label: extra.label || '', enemyType: extra.enemyType || null,
    def: extra.enemyType ? CONFIG.enemies[extra.enemyType] : null,
    allyType: extra.allyType || null, spot: 0,
    cover: false, revealT: 0, pushT: 0,          // 숲 안에 있나 · 포를 쏴서 드러난 남은 시간
    x, z, yaw, speed: 0,
    turretYaw: yaw, gunPitch: 0, desiredPitch: 0, outOfRange: false,
    hp, maxHp: hp, alive: true,
    reload: 0, recoil: 0, odo: 0, engineDmg: 0,
    ammo: 'AP', heAmmo: CONFIG.ammo.HE.start,
    mgHeat: 0, mgCool: 0, mgLock: 0,
    respawn: 0, wreckAge: 0, pop: { y: 0, vy: 0, rot: 0 },
    spinRate: extra.spinRate || 0,
    rail: extra.rail ? { ...extra.rail, s: 0, dir: 1 } : null,
    home: { x, z, yaw },
    ai: null,
  };
}

// 겨눌 높이: 보통은 차체 가운데 조금 위. 대전차포처럼 차체가 낮고 방패(포탑)가 큰 것은 방패 가운데
// (낮은 차체를 겨누면 포탄이 윗면을 스쳐 도탄된다)
export function aimHeight(t) {
  const c = t.cfg;
  return c.turret.h > c.hull.h ? c.turret.y : c.hull.y + 0.3;
}

export function allTanks(world) { return [world.player, ...world.allies, ...world.targets, ...world.enemies]; }
// 내 편에서 살아 있는 부대 (지휘 전차 + 배치한 전차·보병)
export function myUnits(world) { return [world.player, ...world.allies].filter((t) => t.alive); }

// ── 위치 도우미 ──
export function turretPivot(t) {
  const c = t.cfg.turret;
  const [ox, oz] = localToWorld(0, -c.back, t.yaw);
  return [t.x + ox, c.y, t.z + oz];
}
export function gunDir(t) { return dirFromYawPitch(t.turretYaw, t.gunPitch); }
export function muzzlePos(t, d = gunDir(t)) {
  const p = turretPivot(t);
  const fx = Math.sin(t.turretYaw), fz = Math.cos(t.turretYaw);
  const base = t.cfg.turret.l / 2 - 0.2;
  const L = t.cfg.gunLength;
  return [p[0] + fx * base + d[0] * L, p[1] + d[1] * L, p[2] + fz * base + d[2] * L];
}
export function hullBox(t) {
  const h = t.cfg.hull;
  return { x: t.x, y: h.y, z: t.z, yaw: t.yaw, hw: h.w / 2, hh: h.h / 2, hl: h.l / 2 };
}
export function tankBoxes(t) {
  const tu = t.cfg.turret;
  const piv = turretPivot(t);
  const boxes = [
    { part: 'hull', box: hullBox(t) },
    { part: 'turret', box: { x: piv[0], y: tu.y, z: piv[2], yaw: t.turretYaw, hw: tu.w / 2, hh: tu.h / 2, hl: tu.l / 2 } },
  ];
  if (t.cfg.engine) boxes.push({ part: 'engine', box: engineBox(t) });
  if (t.subs) {
    const S = t.cfg.sub;
    for (const s of t.subs) {
      const [x, z] = subPos(t, s);
      boxes.push({ part: 'sub', box: { x, y: S.y, z, yaw: t.yaw + s.rel, hw: S.w / 2, hh: S.h / 2, hl: S.l / 2 } });
    }
  }
  return boxes;
}
// 보스: 차체 뒤로 튀어나온 엔진 블록 (약점)
export function engineBox(t) {
  const E = t.cfg.engine, h = t.cfg.hull;
  const [ox, oz] = localToWorld(0, -(h.l / 2 + E.l / 2 - E.overlap), t.yaw);
  return { x: t.x + ox, y: E.y, z: t.z + oz, yaw: t.yaw, hw: E.w / 2, hh: E.h / 2, hl: E.l / 2 };
}
// 보스 보조 포탑의 월드 위치 [x, z]
export function subPos(t, s) {
  const [ox, oz] = localToWorld(s.ox, s.oz, t.yaw);
  return [t.x + ox, t.z + oz];
}
export function droneBox(d) {
  const c = CONFIG.enemies.drone;
  return { x: d.x, y: d.y, z: d.z, yaw: 0, hw: c.hw, hh: c.hh, hl: c.hl };
}

// ── 선분 충돌 (포탄·기관총·조준·시야 공용) ──
// ignoreTeam: 같은 편 살아있는 탱크·드론은 통과 (아군 오사 없음). 잔해는 누구에게나 엄폐물.
export function castSegment(world, p0, p1, ignoreId, ignoreTeam) {
  let best = null;
  const take = (t, kind, obj, extra) => { if (!best || t < best.t) best = { t, kind, obj, ...extra }; };
  for (const tk of allTanks(world)) {
    if (tk.id === ignoreId) continue;
    if (tk.alive) {
      if (ignoreTeam && tk.team === ignoreTeam) continue;
      for (const { part, box } of tankBoxes(tk)) {
        const h = segmentBox(p0, p1, box);
        if (h) take(h.t, 'tank', tk, { part, hit: h });
      }
    } else if (!tk.cfg.soft) {           // 쓰러진 보병은 아무것도 가리지 않는다
      const h = segmentBox(p0, p1, hullBox(tk));
      if (h) take(h.t, 'wreck', tk, { hit: h });
    }
  }
  for (const d of world.drones) {
    if (!d.alive || (ignoreTeam && d.team === ignoreTeam)) continue;
    const h = segmentBox(p0, p1, droneBox(d));
    if (h) take(h.t, 'drone', d, { hit: h });
  }
  for (const w of world.walls) {
    if (!w.alive) continue;
    const h = segmentBox(p0, p1, w);
    if (h) take(h.t, 'wall', w, { hit: h });
  }
  for (const c of world.crates) {
    if (!c.alive) continue;
    const h = segmentBox(p0, p1, c);
    if (h) take(h.t, 'crate', c, { hit: h });
  }
  for (const r of world.rocks) {
    const h = segmentSphere(p0, p1, [r.x, r.y, r.z], r.r);
    if (h) take(h.t, 'rock', r, {});
  }
  if (p1[1] <= 0 && p0[1] > 0) take(p0[1] / (p0[1] - p1[1]), 'ground', null, {});
  if (best) {
    best.point = [p0[0] + (p1[0] - p0[0]) * best.t, p0[1] + (p1[1] - p0[1]) * best.t, p0[2] + (p1[2] - p0[2]) * best.t];
  }
  return best;
}
export function castRay(world, origin, dir, maxDist, ignoreId, ignoreTeam) {
  const p1 = [origin[0] + dir[0] * maxDist, origin[1] + dir[1] * maxDist, origin[2] + dir[2] * maxDist];
  return castSegment(world, origin, p1, ignoreId, ignoreTeam);
}

// ── 이동 ──
export function moveTank(world, t, fwd, turn, dt) {
  const c = t.cfg;
  fwd = clamp(fwd || 0, -1, 1); turn = clamp(turn || 0, -1, 1);
  const slow = t.engineDmg > 0 ? CONFIG.crit.slow : 1;       // 엔진 손상(치명타) 중에는 느려진다
  const target = (fwd > 0 ? fwd * c.maxSpeed : fwd * c.reverseSpeed) * slow;
  const braking = target === 0 || (t.speed !== 0 && Math.sign(target) !== Math.sign(t.speed));
  t.speed = approach(t.speed, target, (braking ? c.brake : c.accel) * dt);
  t.yaw += turn * c.turnRate * DEG * dt;
  const ox = t.x, oz = t.z;
  t.x += Math.sin(t.yaw) * t.speed * dt;
  t.z += Math.cos(t.yaw) * t.speed * dt;
  resolveTankCollisions(world, t);
  t.odo += Math.hypot(t.x - ox, t.z - oz);
}

// 목표 지점을 향해 포탑·포신을 돌린다 (탄도 낙차 자동 보정). 반환: 조준이 맞았는지
export function aimTurretAt(t, point, dt, ammoKey = t.ammo) {
  const c = t.cfg;
  const piv = turretPivot(t);
  const dx = point[0] - piv[0], dz = point[2] - piv[2];
  const desiredYaw = Math.atan2(dx, dz);
  const dist = Math.hypot(dx, dz);
  const sol = solvePitch(CONFIG.ammo[ammoKey].speed, CONFIG.world.gravity, dist, point[1] - piv[1]);
  t.outOfRange = sol === null || sol > c.gunMaxPitch * DEG;
  t.desiredPitch = clamp(sol === null ? c.gunMaxPitch * DEG : sol, c.gunMinPitch * DEG, c.gunMaxPitch * DEG);
  t.turretYaw = rotateToward(t.turretYaw, desiredYaw, c.turretRate * DEG * dt);
  t.gunPitch = approach(t.gunPitch, t.desiredPitch, c.gunPitchRate * DEG * dt);
  const tol = CONFIG.ai.aimTolerance * DEG;
  return Math.abs(Math.atan2(Math.sin(desiredYaw - t.turretYaw), Math.cos(desiredYaw - t.turretYaw))) < tol
    && Math.abs(t.gunPitch - t.desiredPitch) < tol;
}

// ── 발사 ──
export function spawnShell(world, pos, dir, ammoKey, owner, damage) {
  const ammo = CONFIG.ammo[ammoKey];
  if (world.shells.length >= CONFIG.shell.maxCount) world.shells.shift();
  world.shells.push({
    id: newId(), pos, vel: [dir[0] * ammo.speed, dir[1] * ammo.speed, dir[2] * ammo.speed],
    ammo: ammoKey, owner: owner.id, team: owner.team, age: 0, damage,
  });
}
export function fireShell(world, t, errYaw = 0, errPitch = 0) {
  const ammo = CONFIG.ammo[t.ammo];
  const d = dirFromYawPitch(t.turretYaw + errYaw, t.gunPitch + errPitch);
  const m = muzzlePos(t, gunDir(t));
  const damage = t.cfg.damage * ammo.damageMul;
  spawnShell(world, m, d, t.ammo, t, damage);
  t.reload = t.cfg.reload;
  t.recoil = 1;
  t.revealT = CONFIG.woods.reveal;     // 쏘면 숲에 숨어 있어도 드러난다
  if (world.tactical && t.team === 'enemy') t.spot = Math.max(t.spot, CONFIG.tactics.fireSpot);
  if (t === world.player) world.stats.shots++;
  emit(world, { type: 'fire', pos: m, dir: d, ammo: t.ammo, id: t.id, player: t === world.player, team: t.team, damage });
  if (t.ammo === 'HE') {
    t.heAmmo--;
    if (t.heAmmo <= 0) { t.heAmmo = 0; t.ammo = 'AP'; emit(world, { type: 'ammo', ammo: 'AP', empty: true }); }
  }
}

export function shellHit(world, s, hit) {
  const pos = hit.point;
  const ammo = CONFIG.ammo[s.ammo];
  const byPlayer = s.owner === world.player.id;
  let direct = null;
  if (hit.kind === 'tank') {
    const tk = hit.obj;
    direct = tk;
    if (byPlayer) world.stats.hits++;
    // 보병(soft)은 장갑이 없다: 도탄 없이 그대로 피해
    const arm = tk.cfg.soft ? { face: 'side', angle: 0, ricochet: false, mul: 1 } : armorCheck(hit.hit, s.ammo, tk.def && tk.def.frontRicochet);
    if (arm.ricochet) {
      if (byPlayer) world.stats.ricochets++;
      emit(world, { type: 'ricochet', pos, id: tk.id, angle: arm.angle, part: hit.part, byPlayer });
    } else {
      const engine = hit.part === 'engine';                 // 보스 엔진: 맞은 면과 상관없이 ×2
      const base = Math.round(s.damage * (engine ? tk.cfg.engine.mul : arm.mul));
      // 쉬운 난이도: 관통하면 그 한 발로 격파 (전술 지휘에서는 내 부대 모두의 포탄이 그렇다)
      const oneShot = (byPlayer || (world.tactical && s.team === 'player')) && oneShotTarget(tk);
      const dmg = oneShot ? Math.max(base, tk.hp) : base;
      const crit = rollCrit(world, tk, arm.face, dmg);
      emit(world, { type: 'hit', pos, id: tk.id, dmg, face: arm.face, angle: arm.angle, part: hit.part, ammo: s.ammo, byPlayer, engine, crit, oneShot });
      applyDamage(world, tk, dmg, s.owner, pos);
      if (crit) {
        tk.engineDmg = CONFIG.crit.duration;
        emit(world, { type: 'crit', id: tk.id, pos, time: CONFIG.crit.duration });
      }
    }
    if (byPlayer && !world.tactical) world.hitstop = CONFIG.feel.hitstop;
  } else if (hit.kind === 'drone') {
    if (byPlayer) world.stats.hits++;
    emit(world, { type: 'hit', pos, id: hit.obj.id, dmg: Math.round(s.damage), face: 'side', angle: 0, part: 'drone', byPlayer });
    damageDrone(world, hit.obj, s.damage, s.owner);
  } else if (hit.kind === 'wall') {
    emit(world, { type: 'impact', pos, kind: 'wall' });
    damageStatic(world, hit.obj, s.damage, 'wall');
  } else if (hit.kind === 'crate') {
    emit(world, { type: 'impact', pos, kind: 'crate' });
    damageStatic(world, hit.obj, 999, 'crate');
  } else {
    emit(world, { type: 'impact', pos, kind: hit.kind });
  }
  if (ammo.splash > 0) explode(world, pos, ammo.splash, s.damage * 0.5, s.team, s.owner, direct, hit.obj);
}

// 한 방 격파 대상: 적 전차·대전차포 (사격장 표적은 아님). 보스는 config.oneShot.boss 가 true 일 때만
function oneShotTarget(tk) {
  const O = CONFIG.oneShot;
  return O.enabled && tk.kind === 'enemy' && (O.boss || !tk.cfg.engine);
}

// 치명타 판정: 움직이는 적 전차의 후면에 직격했고, 그 한 발로 죽지 않을 때만 주사위를 굴린다
function rollCrit(world, tk, face, dmg) {
  if (face !== 'rear' || !tk.def || tk.cfg.engine || !(tk.cfg.maxSpeed > 0) || dmg >= tk.hp) return false;
  return world.rng() < CONFIG.crit.chance;
}

// 범위 피해. team 과 다른 편만 맞는다
// minFrac: 가장자리에서도 남는 피해 비율 (0 = 가장자리 0)
export function explode(world, pos, radius, maxDmg, team, ownerId, skipTank, skipStatic, minFrac = 0) {
  emit(world, { type: 'explosion', pos, radius });
  for (const tk of allTanks(world)) {
    if (!tk.alive || tk === skipTank || tk.id === ownerId || tk.team === team) continue;
    const reach = radius + tk.cfg.radius * 0.5;
    const d = Math.hypot(tk.x - pos[0], 1 - pos[1], tk.z - pos[2]);
    if (d < reach) {
      const dmg = Math.round(maxDmg * (minFrac + (1 - minFrac) * clamp(1 - d / reach, 0, 1)));
      if (dmg > 0) {
        emit(world, { type: 'splash', pos: [tk.x, 2, tk.z], id: tk.id, dmg });
        applyDamage(world, tk, dmg, ownerId, pos);
      }
    }
  }
  for (const d of world.drones) {
    if (!d.alive || d.team === team) continue;
    if (Math.hypot(d.x - pos[0], d.y - pos[1], d.z - pos[2]) < radius) damageDrone(world, d, maxDmg, ownerId);
  }
  for (const w of world.walls) {
    if (w.alive && w !== skipStatic && Math.hypot(w.x - pos[0], w.z - pos[2]) < radius + w.hw) damageStatic(world, w, maxDmg, 'wall');
  }
  for (const c of world.crates) {
    if (c.alive && Math.hypot(c.x - pos[0], c.z - pos[2]) < radius) damageStatic(world, c, 999, 'crate');
  }
}

export function applyDamage(world, tk, dmg, sourceId, fromPos) {
  if (!tk.alive || dmg <= 0) return;
  if (world.godMode && (tk === world.player || (world.tactical && tk.team === 'player'))) dmg = 0;      // 검수용 무적 (전술 지휘: 내 부대 모두)
  const byPlayer = sourceId != null && sourceId === world.player.id;
  tk.hp -= dmg;
  if (tk === world.player) {
    world.stats.taken += dmg;
    emit(world, { type: 'playerHit', dmg, from: fromPos ? [fromPos[0], fromPos[2]] : null });
  } else if (tk.team !== 'player') world.stats.damage += dmg;
  // 안 보이는 곳에서 맞은 적은 쏜 쪽을 향해 경계한다
  if (tk.kind === 'enemy' && tk.ai && sourceId != null) {
    const src = allTanks(world).find((t) => t.id === sourceId);
    if (src) tk.ai.hurtFrom = [src.x, src.z];
  }
  if (tk.hp <= 0) {
    tk.hp = 0; tk.alive = false; tk.speed = 0;
    tk.pop = { y: 0, vy: CONFIG.target.popVy, rot: 0 };
    tk.wreckAge = 0;
    emit(world, { type: 'destroyed', id: tk.id, pos: [tk.x, 1.5, tk.z], enemyType: tk.enemyType, allyType: tk.allyType, kind: tk.kind, team: tk.team, byPlayer, soft: !!tk.cfg.soft });
    if (tk.team === 'player' && world.tactical) {
      // 전술 지휘: 지휘 전차도 부대 하나다. 내 부대를 모두 잃어야 진다
      if (world.mission) world.mission.losses++;
      if (!myUnits(world).length) {
        world.state = 'lost';
        emit(world, { type: 'gameOver', won: false, why: 'wiped' });
      }
    } else if (tk === world.player) {
      world.state = 'lost';
      emit(world, { type: 'gameOver', won: false });
    } else if (tk.kind === 'ally') {
      if (world.mission) world.mission.losses++;
    } else {
      world.stats.kills++;
      if (byPlayer && tk.kind === 'enemy' && !world.tactical) world.slowmo = CONFIG.feel.killSlow.time;   // 직접 조종할 때 내가 격파: 잠깐 슬로모션
      if (tk.kind === 'target') tk.respawn = CONFIG.target.respawn;
      if (tk.def) {
        // 잔해에 가려지지 않게 차체 바로 옆에 떨어뜨린다
        const a = world.rng() * Math.PI * 2, d = tk.cfg.radius + CONFIG.scrap.dropGap;
        dropScrap(world, tk.x + Math.sin(a) * d, tk.z + Math.cos(a) * d, tk.def.scrap);
      }
    }
  }
}

export function damageDrone(world, d, dmg, sourceId) {
  if (!d.alive) return;
  d.hp -= dmg;
  if (d.hp <= 0) {
    d.alive = false;
    if (d.team !== 'player') {
      world.stats.kills++;
      dropScrap(world, d.x, d.z, CONFIG.enemies.drone.scrap);
    }
    emit(world, { type: 'droneDown', id: d.id, pos: [d.x, d.y, d.z], team: d.team, byPlayer: sourceId != null && sourceId === world.player.id });
  }
}

// 스크랩을 땅에 떨어뜨린다 (바로 쌓이지 않는다 — 가까이 가서 주워야 한다)
export function dropScrap(world, x, z, amount) {
  if (amount <= 0) return;
  if (world.tactical) {                // 전술 지휘: 주우러 가지 않아도 바로 들어온다
    world.scrap += amount;
    emit(world, { type: 'scrapGet', amount, pos: [x, 2.2, z] });
    return;
  }
  const S = CONFIG.scrap;
  world.scraps.push({ id: newId(), x, z, amount, pulled: false });
  if (world.scraps.length > S.maxOnField) {
    const old = world.scraps.shift();
    world.scraps[0].amount += old.amount;
  }
  emit(world, { type: 'scrapDrop', pos: [x, 0.6, z], amount });
}

export function damageStatic(world, o, dmg, kind) {
  if (!o.alive) return;
  o.hp -= dmg;
  if (o.hp <= 0) {
    o.hp = 0; o.alive = false;
    emit(world, { type: 'broken', kind, id: o.id, pos: [o.x, o.y, o.z] });
  }
}

// ── 몸체 충돌 ──
function pushOutOfBox(t, b, r) {
  const [lx, lz] = worldToLocal(t.x - b.x, t.z - b.z, b.yaw);
  const cx = clamp(lx, -b.hw, b.hw), cz = clamp(lz, -b.hl, b.hl);
  const dx = lx - cx, dz = lz - cz;
  const d = Math.hypot(dx, dz);
  if (d >= r) return null;
  if (d < 1e-6) {
    const px = b.hw - Math.abs(lx), pz = b.hl - Math.abs(lz);
    if (px < pz) return push(t, b, (Math.sign(lx) || 1) * (px + r), 0);
    return push(t, b, 0, (Math.sign(lz) || 1) * (pz + r));
  }
  return push(t, b, dx / d * (r - d), dz / d * (r - d));
}
function push(t, b, lx, lz) {
  const [wx, wz] = localToWorld(lx, lz, b.yaw);
  t.x += wx; t.z += wz;
  const len = Math.hypot(wx, wz) || 1;
  return [wx / len, wz / len];
}

export function resolveTankCollisions(world, t) {
  const r = t.cfg.radius;
  const normals = [];
  t.blocked = false;
  for (const rk of world.rocks) {
    const dx = t.x - rk.x, dz = t.z - rk.z;
    const d = Math.hypot(dx, dz), min = r + rk.r * 0.85;
    if (d < min && d > 1e-6) {
      t.x += dx / d * (min - d); t.z += dz / d * (min - d);
      normals.push([dx / d, dz / d]);
    }
  }
  for (const w of world.walls) {
    if (!w.alive) continue;
    if (t.cfg.crushWalls) {
      // 요새전차는 벽에 막히지 않고 밀어 부순다 (잠깐 느려짐)
      const [lx, lz] = worldToLocal(t.x - w.x, t.z - w.z, w.yaw);
      if (Math.hypot(lx - clamp(lx, -w.hw, w.hw), lz - clamp(lz, -w.hl, w.hl)) < r * t.cfg.crushReach) {
        damageStatic(world, w, w.hp, 'wall');
        t.speed *= t.cfg.crushSlow;
      }
      continue;
    }
    const n = pushOutOfBox(t, w, r);
    if (n) normals.push(n);
  }
  for (const o of allTanks(world)) {
    if (o === t || (!o.alive && (o.cfg.soft || t.pushT > 0))) continue;      // 쓰러진 보병은 안 막는다 · 잔해를 밀고 가는 중(pushT)인 행렬
    const h = o.cfg.hull;
    if (Math.abs(o.x - t.x) > 12 || Math.abs(o.z - t.z) > 12) continue;
    const n = pushOutOfBox(t, { x: o.x, z: o.z, yaw: o.yaw, hw: h.w / 2, hl: h.l / 2 }, r * 0.8);
    if (n) normals.push(n);
  }
  for (const c of world.crates) {
    if (!c.alive) continue;
    if (Math.hypot(t.x - c.x, t.z - c.z) < r + 0.7) {
      c.alive = false; c.hp = 0;
      emit(world, { type: 'broken', kind: 'crate', id: c.id, pos: [c.x, c.y, c.z], crushed: true });
    }
  }
  const H = world.half - r;
  if (Math.abs(t.x) > H) { t.x = clamp(t.x, -H, H); normals.push([-Math.sign(t.x), 0]); }
  if (Math.abs(t.z) > H) { t.z = clamp(t.z, -H, H); normals.push([0, -Math.sign(t.z)]); }
  const hx = Math.sin(t.yaw) * Math.sign(t.speed), hz = Math.cos(t.yaw) * Math.sign(t.speed);
  for (const n of normals) {
    if (hx * n[0] + hz * n[1] < -0.3) { t.speed *= 0.85; t.blocked = true; }
  }
}
