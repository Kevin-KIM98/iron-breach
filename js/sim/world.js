// 게임 시뮬레이션 (화면과 분리 — 브라우저 없이도 돌아간다)
import { CONFIG } from '../config.js';
import {
  DEG, clamp, rotateToward, approach, worldToLocal, localToWorld,
  dirFromYawPitch, solvePitch,
} from './math.js';
import { segmentBox, segmentSphere, armorCheck } from './combat.js';

let nextId = 1;

export function makeTank(kind, typeKey, x, z, yaw, extra = {}) {
  const cfg = CONFIG.tanks[typeKey];
  const hp = kind === 'target' ? CONFIG.target.hp : cfg.hp;
  return {
    id: nextId++, kind, type: typeKey, cfg, label: extra.label || '',
    x, z, yaw, speed: 0,
    turretYaw: yaw, gunPitch: 0, desiredPitch: 0, outOfRange: false,
    hp, maxHp: hp, alive: true,
    reload: 0, recoil: 0, odo: 0,
    ammo: 'AP', heAmmo: CONFIG.ammo.HE.start,
    mgHeat: 0, mgCool: 0, mgLock: 0,
    respawn: 0, pop: { y: 0, vy: 0, rot: 0 },
    spinRate: extra.spinRate || 0,
    rail: extra.rail ? { ...extra.rail, s: 0, dir: 1 } : null,
    home: { x, z, yaw },
  };
}

// ── 사격장 배치 ──────────────────────────────────────────
export function createWorld() {
  const player = makeTank('player', 'medium', 0, -90, 0);
  const T = (x, dist, yawDeg, extra) =>
    makeTank('target', 'medium', x, -90 + dist, yawDeg * DEG, extra);

  const targets = [
    T(0, 40, 180, { label: '정면 40m' }),
    T(-18, 60, 90, { label: '측면 60m' }),
    T(18, 80, 0, { label: '후면 80m' }),
    T(0, 100, 135, { label: '비스듬히 100m' }),
    T(-28, 120, 180, { label: '회전 120m', spinRate: 25 }),
    T(0, 140, 90, { label: '이동 140m', rail: { ax: -32, az: 50, bx: 32, bz: 50, speed: 5 } }),
    T(14, 175, 180, { label: '원거리 175m' }),
  ];

  const W = (x, z, len, yawDeg) => ({
    id: nextId++, x, z, yaw: yawDeg * DEG, hw: len / 2, hh: 1.4, hl: 0.45, y: 1.4,
    hp: CONFIG.wall.hp, maxHp: CONFIG.wall.hp, alive: true,
  });
  const walls = [
    W(-30, -62, 9, 0), W(30, -58, 9, 15), W(-12, -30, 7, -10),
    W(42, -10, 10, 80), W(-46, 5, 10, 95), W(22, 30, 8, 0),
  ];

  const R = (x, z, r) => ({ id: nextId++, x, z, r, y: r * 0.45 });
  const rocks = [
    R(-20, -78, 2.2), R(24, -82, 1.8), R(-55, -40, 3.5), R(58, -35, 3.0),
    R(-8, -5, 2.6), R(48, 25, 3.8), R(-40, 45, 3.2), R(35, 70, 2.8),
    R(-60, 85, 4.0), R(65, 95, 3.6),
  ];

  const C = (x, z) => ({ id: nextId++, x, z, yaw: (x * 7 + z * 3) % 1.5, hw: 0.7, hh: 0.7, hl: 0.7, y: 0.7,
    hp: CONFIG.crate.hp, alive: true });
  const crates = [
    C(-9, -80), C(-10.5, -78.5), C(-9.3, -76.8), C(10, -74), C(11.6, -73),
    C(-4, -66), C(6, -64), C(-14, -60),
  ];

  return {
    time: 0, hitstop: 0,
    player, targets, walls, rocks, crates,
    shells: [], tracers: [], events: [],
    stats: { shots: 0, hits: 0, damage: 0, kills: 0, ricochets: 0 },
  };
}

// ── 탱크 위치 도우미 ─────────────────────────────────────
export function turretPivot(t) {
  const c = t.cfg.turret;
  const [ox, oz] = localToWorld(0, -c.back, t.yaw);
  return [t.x + ox, c.y, t.z + oz];
}

export function gunDir(t) { return dirFromYawPitch(t.turretYaw, t.gunPitch); }

export function muzzlePos(t) {
  const p = turretPivot(t);
  const fx = Math.sin(t.turretYaw), fz = Math.cos(t.turretYaw);
  const base = t.cfg.turret.l / 2 - 0.2;
  const d = gunDir(t);
  const L = t.cfg.gunLength;
  return [p[0] + fx * base + d[0] * L, p[1] + d[1] * L, p[2] + fz * base + d[2] * L];
}

export function tankBoxes(t) {
  const h = t.cfg.hull, tu = t.cfg.turret;
  const piv = turretPivot(t);
  return [
    { part: 'hull', box: { x: t.x, y: h.y, z: t.z, yaw: t.yaw, hw: h.w / 2, hh: h.h / 2, hl: h.l / 2 } },
    { part: 'turret', box: { x: piv[0], y: tu.y, z: piv[2], yaw: t.turretYaw, hw: tu.w / 2, hh: tu.h / 2, hl: tu.l / 2 } },
  ];
}

function allTanks(world) { return [world.player, ...world.targets]; }

// ── 선분 충돌 (포탄·기관총·조준 광선 공용) ────────────────
export function castSegment(world, p0, p1, ignoreId) {
  let best = null;
  const take = (t, kind, obj, extra) => {
    if (!best || t < best.t) best = { t, kind, obj, ...extra };
  };
  for (const tk of allTanks(world)) {
    if (!tk.alive || tk.id === ignoreId) continue;
    for (const { part, box } of tankBoxes(tk)) {
      const h = segmentBox(p0, p1, box);
      if (h) take(h.t, 'tank', tk, { part, hit: h });
    }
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
    best.point = [
      p0[0] + (p1[0] - p0[0]) * best.t,
      p0[1] + (p1[1] - p0[1]) * best.t,
      p0[2] + (p1[2] - p0[2]) * best.t,
    ];
  }
  return best;
}

export function castRay(world, origin, dir, maxDist, ignoreId) {
  const p1 = [origin[0] + dir[0] * maxDist, origin[1] + dir[1] * maxDist, origin[2] + dir[2] * maxDist];
  return castSegment(world, origin, p1, ignoreId);
}

// 지금 포신 방향으로 쏘면 어디에 떨어지나 (조준 표시용)
export function predictImpact(world, t, maxTime = 4) {
  const ammo = CONFIG.ammo[t.ammo];
  const g = CONFIG.world.gravity;
  const dt = 1 / 30;
  let p = muzzlePos(t);
  const d = gunDir(t);
  let v = [d[0] * ammo.speed, d[1] * ammo.speed, d[2] * ammo.speed];
  for (let time = 0; time < maxTime; time += dt) {
    v = [v[0], v[1] - g * dt, v[2]];
    const p1 = [p[0] + v[0] * dt, p[1] + v[1] * dt, p[2] + v[2] * dt];
    const hit = castSegment(world, p, p1, t.id);
    if (hit) {
      let verdict = 'neutral';
      if (hit.kind === 'tank') verdict = armorCheck(hit.hit, t.ammo).ricochet ? 'ricochet' : 'pen';
      return { point: hit.point, kind: hit.kind, verdict, time };
    }
    p = p1;
  }
  return null;
}

// ── 한 스텝 진행 ─────────────────────────────────────────
// input: { forward, turn, aimPoint:[x,y,z]|null, fire, mg, ammoSelect:'AP'|'HE'|null }
export function stepWorld(world, input, dt) {
  world.time += dt;
  updatePlayer(world, input || {}, dt);
  updateTargets(world, dt);
  updateShells(world, dt);
  updateTracers(world, dt);
}

function emit(world, ev) { world.events.push(ev); }

function updatePlayer(world, input, dt) {
  const p = world.player, c = p.cfg;
  // 이동
  const fwd = clamp(input.forward || 0, -1, 1);
  const turn = clamp(input.turn || 0, -1, 1);
  const target = fwd > 0 ? fwd * c.maxSpeed : fwd * c.reverseSpeed;
  const braking = target === 0 || (p.speed !== 0 && Math.sign(target) !== Math.sign(p.speed));
  p.speed = approach(p.speed, target, (braking ? c.brake : c.accel) * dt);
  p.yaw += turn * c.turnRate * DEG * dt;
  const nx = p.x + Math.sin(p.yaw) * p.speed * dt;
  const nz = p.z + Math.cos(p.yaw) * p.speed * dt;
  const ox = p.x, oz = p.z;
  p.x = nx; p.z = nz;
  resolveTankCollisions(world, p);
  p.odo += Math.hypot(p.x - ox, p.z - oz);

  // 포탑 조준 (포탄 낙차 자동 보정)
  if (input.aimPoint) {
    const piv = turretPivot(p);
    const dx = input.aimPoint[0] - piv[0], dz = input.aimPoint[2] - piv[2];
    const desiredYaw = Math.atan2(dx, dz);
    const dist = Math.hypot(dx, dz);
    const h = input.aimPoint[1] - piv[1];
    const sol = solvePitch(CONFIG.ammo[p.ammo].speed, CONFIG.world.gravity, dist, h);
    p.outOfRange = sol === null || sol > c.gunMaxPitch * DEG;
    p.desiredPitch = clamp(sol === null ? c.gunMaxPitch * DEG : sol, c.gunMinPitch * DEG, c.gunMaxPitch * DEG);
    p.turretYaw = rotateToward(p.turretYaw, desiredYaw, c.turretRate * DEG * dt);
  }
  p.gunPitch = approach(p.gunPitch, p.desiredPitch, c.gunPitchRate * DEG * dt);

  // 탄종 교체
  if (input.ammoSelect === 'AP' && p.ammo !== 'AP') { p.ammo = 'AP'; emit(world, { type: 'ammo', ammo: 'AP' }); }
  if (input.ammoSelect === 'HE' && p.ammo !== 'HE') {
    if (p.heAmmo > 0) { p.ammo = 'HE'; emit(world, { type: 'ammo', ammo: 'HE' }); }
    else emit(world, { type: 'ammoDenied' });
  }

  // 장전 · 발사
  p.reload = Math.max(0, p.reload - dt);
  p.recoil = Math.max(0, p.recoil - dt * 2.5);
  if (input.fire && p.reload <= 0 && p.alive) fireShell(world, p);

  // 동축 기관총
  p.mgCool -= dt;
  const mg = CONFIG.mg;
  if (p.mgLock > 0) {
    p.mgLock -= dt;
    p.mgHeat = Math.max(0, p.mgHeat - mg.coolPerSec * 1.5 * dt);
    if (p.mgLock <= 0) p.mgHeat = 0;
  } else if (input.mg && p.mgCool <= 0) {
    fireTracer(world, p);
    p.mgCool = 1 / mg.rate;
    p.mgHeat += mg.heatPerShot;
    if (p.mgHeat >= 1) { p.mgHeat = 1; p.mgLock = mg.lockTime; emit(world, { type: 'overheat' }); }
  } else if (!input.mg) {
    p.mgHeat = Math.max(0, p.mgHeat - mg.coolPerSec * dt);
  }
}

export function fireShell(world, p) {
  const ammo = CONFIG.ammo[p.ammo];
  const m = muzzlePos(p);
  const d = gunDir(p);
  if (world.shells.length >= CONFIG.shell.maxCount) world.shells.shift();
  world.shells.push({
    id: nextId++, pos: m, vel: [d[0] * ammo.speed, d[1] * ammo.speed, d[2] * ammo.speed],
    ammo: p.ammo, owner: p.id, age: 0, damage: p.cfg.damage * ammo.damageMul,
  });
  p.reload = p.cfg.reload;
  p.recoil = 1;
  world.stats.shots++;
  emit(world, { type: 'fire', pos: m, dir: d, ammo: p.ammo });
  if (p.ammo === 'HE') {
    p.heAmmo--;
    if (p.heAmmo <= 0) { p.heAmmo = 0; p.ammo = 'AP'; emit(world, { type: 'ammo', ammo: 'AP', empty: true }); }
  }
}

function fireTracer(world, p) {
  const mg = CONFIG.mg;
  const m = muzzlePos(p);
  const piv = turretPivot(p);
  // 동축 기관총은 포신 오른쪽 옆에서 나간다
  const [rx, rz] = localToWorld(-0.5, 0, p.turretYaw);
  const start = [piv[0] + rx + (m[0] - piv[0]) * 0.45, piv[1] + 0.1, piv[2] + rz + (m[2] - piv[2]) * 0.45];
  const s = mg.spreadDeg * DEG;
  const yaw = p.turretYaw + (Math.random() - 0.5) * s;
  const pitch = p.gunPitch + (Math.random() - 0.5) * s;
  const d = dirFromYawPitch(yaw, pitch);
  if (world.tracers.length >= CONFIG.perf.maxTracers) world.tracers.shift();
  world.tracers.push({ id: nextId++, pos: start, vel: [d[0] * mg.speed, d[1] * mg.speed, d[2] * mg.speed], owner: p.id, age: 0 });
  emit(world, { type: 'mg', pos: start, dir: d });
}

function updateTargets(world, dt) {
  const g = CONFIG.world.gravity;
  for (const t of world.targets) {
    if (t.alive) {
      if (t.spinRate) t.yaw += t.spinRate * DEG * dt;
      if (t.rail) {
        const r = t.rail;
        const len = Math.hypot(r.bx - r.ax, r.bz - r.az);
        r.s += r.dir * r.speed * dt / len;
        if (r.s > 1) { r.s = 1; r.dir = -1; }
        if (r.s < 0) { r.s = 0; r.dir = 1; }
        t.x = r.ax + (r.bx - r.ax) * r.s;
        t.z = r.az + (r.bz - r.az) * r.s;
        t.yaw = Math.atan2((r.bx - r.ax) * r.dir, (r.bz - r.az) * r.dir);
        t.speed = r.speed;
      }
      t.turretYaw = t.yaw;
    } else {
      t.pop.vy -= g * dt;
      t.pop.y += t.pop.vy * dt;
      t.pop.rot += dt * 4 * (t.pop.y > 0 ? 1 : 0);
      if (t.pop.y < 0) { t.pop.y = 0; t.pop.vy = 0; }
      t.respawn -= dt;
      if (t.respawn <= 0) {
        t.alive = true; t.hp = t.maxHp;
        t.pop = { y: 0, vy: 0, rot: 0 };
        if (!t.rail) { t.x = t.home.x; t.z = t.home.z; t.yaw = t.home.yaw; }
        t.turretYaw = t.yaw;
        emit(world, { type: 'respawn', id: t.id });
      }
    }
  }
}

function updateShells(world, dt) {
  const g = CONFIG.world.gravity, H = CONFIG.world.halfSize + 40;
  const keep = [];
  for (const s of world.shells) {
    s.age += dt;
    s.vel[1] -= g * dt;
    const p0 = s.pos;
    const p1 = [p0[0] + s.vel[0] * dt, p0[1] + s.vel[1] * dt, p0[2] + s.vel[2] * dt];
    const hit = castSegment(world, p0, p1, s.owner);
    if (hit) { shellHit(world, s, hit); continue; }
    s.pos = p1;
    if (s.age < CONFIG.shell.life && Math.abs(p1[0]) < H && Math.abs(p1[2]) < H) keep.push(s);
  }
  world.shells = keep;
}

function shellHit(world, s, hit) {
  const pos = hit.point;
  const ammo = CONFIG.ammo[s.ammo];
  let direct = null;
  if (hit.kind === 'tank') {
    const tk = hit.obj;
    direct = tk;
    world.stats.hits++;
    const arm = armorCheck(hit.hit, s.ammo);
    if (arm.ricochet) {
      world.stats.ricochets++;
      emit(world, { type: 'ricochet', pos, id: tk.id, angle: arm.angle, part: hit.part });
    } else {
      const dmg = Math.round(s.damage * arm.mul);
      emit(world, { type: 'hit', pos, id: tk.id, dmg, face: arm.face, angle: arm.angle, part: hit.part, ammo: s.ammo });
      applyDamage(world, tk, dmg);
    }
    world.hitstop = CONFIG.feel.hitstop;
  } else if (hit.kind === 'wall') {
    emit(world, { type: 'impact', pos, kind: 'wall' });
    damageStatic(world, hit.obj, s.damage, 'wall');
  } else if (hit.kind === 'crate') {
    emit(world, { type: 'impact', pos, kind: 'crate' });
    damageStatic(world, hit.obj, 999, 'crate');
  } else {
    emit(world, { type: 'impact', pos, kind: hit.kind });
  }

  if (ammo.splash > 0) {
    emit(world, { type: 'explosion', pos, radius: ammo.splash });
    const r = ammo.splash;
    for (const tk of allTanks(world)) {
      if (!tk.alive || tk === direct || tk.id === s.owner) continue;
      const d = Math.hypot(tk.x - pos[0], 1 - pos[1], tk.z - pos[2]);
      if (d < r + tk.cfg.radius * 0.5) {
        const dmg = Math.round(s.damage * 0.5 * clamp(1 - d / (r + tk.cfg.radius * 0.5), 0, 1));
        if (dmg > 0) { emit(world, { type: 'splash', pos: [tk.x, 2, tk.z], id: tk.id, dmg }); applyDamage(world, tk, dmg); }
      }
    }
    for (const w of world.walls) {
      if (w.alive && w !== hit.obj && Math.hypot(w.x - pos[0], w.z - pos[2]) < r + w.hw)
        damageStatic(world, w, s.damage * 0.5, 'wall');
    }
    for (const c of world.crates) {
      if (c.alive && Math.hypot(c.x - pos[0], c.z - pos[2]) < r) damageStatic(world, c, 999, 'crate');
    }
  }
}

function updateTracers(world, dt) {
  const keep = [];
  for (const tr of world.tracers) {
    tr.age += dt;
    const p0 = tr.pos;
    const p1 = [p0[0] + tr.vel[0] * dt, p0[1] + tr.vel[1] * dt, p0[2] + tr.vel[2] * dt];
    const hit = castSegment(world, p0, p1, tr.owner);
    if (hit) {
      if (hit.kind === 'tank') {
        emit(world, { type: 'mgHit', pos: hit.point, id: hit.obj.id, dmg: CONFIG.mg.damage });
        applyDamage(world, hit.obj, CONFIG.mg.damage);
      } else {
        emit(world, { type: 'mgImpact', pos: hit.point, kind: hit.kind });
        if (hit.kind === 'crate') damageStatic(world, hit.obj, CONFIG.mg.damage, 'crate');
      }
      continue;
    }
    tr.pos = p1;
    if (tr.age < CONFIG.mg.life) keep.push(tr);
  }
  world.tracers = keep;
}

export function applyDamage(world, tk, dmg) {
  if (!tk.alive || dmg <= 0) return;
  tk.hp -= dmg;
  world.stats.damage += dmg;
  if (tk.hp <= 0) {
    tk.hp = 0; tk.alive = false;
    tk.respawn = CONFIG.target.respawn;
    tk.pop = { y: 0, vy: CONFIG.target.popVy, rot: 0 };
    tk.speed = 0;
    world.stats.kills++;
    emit(world, { type: 'destroyed', id: tk.id, pos: [tk.x, 1.5, tk.z] });
  }
}

function damageStatic(world, o, dmg, kind) {
  if (!o.alive) return;
  o.hp -= dmg;
  if (o.hp <= 0) {
    o.hp = 0; o.alive = false;
    emit(world, { type: 'broken', kind, id: o.id, pos: [o.x, o.y, o.z] });
  }
}

// ── 탱크 몸체 충돌 ───────────────────────────────────────
function pushOutOfBox(t, b, r) {
  const [lx, lz] = worldToLocal(t.x - b.x, t.z - b.z, b.yaw);
  const cx = clamp(lx, -b.hw, b.hw), cz = clamp(lz, -b.hl, b.hl);
  let dx = lx - cx, dz = lz - cz;
  let d = Math.hypot(dx, dz);
  if (d >= r) return null;
  if (d < 1e-6) { // 중심이 상자 안: 가장 가까운 면으로
    const px = b.hw - Math.abs(lx), pz = b.hl - Math.abs(lz);
    if (px < pz) { dx = Math.sign(lx) || 1; dz = 0; d = 0; return push(t, b, dx * (px + r), 0); }
    dx = 0; dz = Math.sign(lz) || 1; return push(t, b, 0, dz * (pz + r));
  }
  return push(t, b, dx / d * (r - d), dz / d * (r - d));
}
function push(t, b, lx, lz) {
  const [wx, wz] = localToWorld(lx, lz, b.yaw);
  t.x += wx; t.z += wz;
  const len = Math.hypot(wx, wz) || 1;
  return [wx / len, wz / len];
}

function resolveTankCollisions(world, t) {
  const r = t.cfg.radius;
  const normals = [];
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
    const n = pushOutOfBox(t, w, r);
    if (n) normals.push(n);
  }
  for (const o of world.targets) {
    if (o === t) continue;
    const h = o.cfg.hull;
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
  const H = CONFIG.world.halfSize - r;
  if (Math.abs(t.x) > H) { t.x = clamp(t.x, -H, H); normals.push([-Math.sign(t.x), 0]); }
  if (Math.abs(t.z) > H) { t.z = clamp(t.z, -H, H); normals.push([0, -Math.sign(t.z)]); }
  // 벽에 박으면 속도 감소
  const hx = Math.sin(t.yaw) * Math.sign(t.speed), hz = Math.cos(t.yaw) * Math.sign(t.speed);
  for (const n of normals) {
    if (hx * n[0] + hz * n[1] < -0.3) t.speed *= 0.85;
  }
}
