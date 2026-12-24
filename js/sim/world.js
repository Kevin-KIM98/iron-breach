// 게임 시뮬레이션 진입점 (화면과 분리 — 브라우저 없이도 돌아간다)
import { CONFIG } from '../config.js';
import { DEG, localToWorld, dirFromYawPitch, makeRng, wrapAngle } from './math.js';
import { armorCheck } from './combat.js';
import {
  makeTank, turretPivot, gunDir, muzzlePos, tankBoxes, castSegment, castRay, moveTank, aimTurretAt,
  fireShell, shellHit, applyDamage, damageDrone, damageStatic, emit,
} from './core.js';
import { rangeLayout, missionLayout, MISSION_COUNT, newId, inWoods } from './map.js';
import { updateEnemies, updateDrones } from './ai.js';
import { updatePickups, updateScraps } from './field.js';
import { newUpgrades, newCommand, cleanLevels, playerCfg } from './shop.js';
import { updateAllies, makeCommandUnit } from './allies.js';
import { initMission, updateMission } from './mission.js';

export { turretPivot, gunDir, muzzlePos, tankBoxes, castSegment, castRay, fireShell, applyDamage, makeTank };

// mode: 'range' (사격장) | 'mission' (기지 탈환 미션, mission = 번호)
// unlocked: 해금해 둔 탱크 키 배열, tank: 타고 시작할 탱크 (해금된 것만)
// upgrades · cmd · scrap: 저장된 내 탱크 업그레이드 · 지휘 업그레이드 단계 · 스크랩, best: 이 미션에서 받은 가장 많은 별
// tactical: 전술 지휘(게임이 쓰는 방식) — 내 탱크(지휘 전차)도 명령으로 움직이고 스스로 싸운다. 끄면 입력(input)으로 직접 조종한다
export function createWorld({ mode = 'range', mission = 1, seed = 7, unlocked = [], tank = 'medium', upgrades = null, cmd = null, scrap = 0, best = 0, tactical = false } = {}) {
  const isMission = mode === 'mission';
  const n = Math.max(1, Math.min(MISSION_COUNT, Math.floor(mission) || 1));
  const L = isMission ? missionLayout(n) : rangeLayout();
  const s = L.playerStart;
  const owned = ['medium', ...unlocked.filter((k) => k !== 'medium' && CONFIG.tanks[k])];
  const tankKey = isMission && owned.includes(tank) ? tank : 'medium';
  const up = cleanLevels(isMission ? upgrades : null, CONFIG.upgrades, newUpgrades());
  const player = makeTank('player', 'player', playerCfg(tankKey, up), s.x, s.z, s.yaw);
  const world = {
    mode, half: L.half, time: 0, hitstop: 0, slowmo: 0, state: 'playing', rng: makeRng(seed), godMode: false,
    tactical: isMission && !!tactical, woods: [],
    player, allies: [], targets: [], enemies: [], drones: [], pickups: [],
    walls: L.walls, rocks: L.rocks, crates: L.crates, roads: L.roads,
    shells: [], tracers: [], events: [],
    stats: { shots: 0, hits: 0, damage: 0, kills: 0, ricochets: 0, taken: 0 },
    scrap: isMission ? Math.max(0, Math.floor(scrap) || 0) : 0, scraps: [],
    mission: null, diff: null,
    tankKey, upgrades: up, cmd: cleanLevels(isMission ? cmd : null, CONFIG.command, newCommand()), unlocked: [...new Set(owned)],
  };
  if (!isMission) {
    const T = (x, dist, yawDeg, extra) =>
      makeTank('target', 'target', CONFIG.tanks.medium, x, -90 + dist, yawDeg * DEG, { hp: CONFIG.target.hp, ...extra });
    world.targets = [
      T(0, 40, 180, { label: '정면 40m' }),
      T(-18, 60, 90, { label: '측면 60m' }),
      T(18, 80, 0, { label: '후면 80m' }),
      T(0, 100, 135, { label: '비스듬히 100m' }),
      T(-28, 120, 180, { label: '회전 120m', spinRate: 25 }),
      T(0, 140, 90, { label: '이동 140m', rail: { ax: -32, az: 50, bx: 32, bz: 50, speed: 5 } }),
      T(14, 175, 180, { label: '원거리 175m' }),
    ];
  } else {
    initMission(world, n, L, best);
    if (world.tactical) makeCommandUnit(world);
  }
  return world;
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
    const hit = castSegment(world, p, p1, t.id, t.team);
    if (hit) {
      let verdict = 'neutral';
      if (hit.kind === 'tank') verdict = armorCheck(hit.hit, t.ammo, hit.obj.def && hit.obj.def.frontRicochet).ricochet ? 'ricochet' : 'pen';
      else if (hit.kind === 'drone') verdict = 'pen';
      return { point: hit.point, kind: hit.kind, verdict, time };
    }
    p = p1;
  }
  return null;
}

// ── 한 스텝 ──
// input: { forward, turn, aimPoint:[x,y,z]|null, fire, mg, ammoSelect:'AP'|'HE'|null }
// 미션의 배치 단계에서는 아무것도 움직이지 않는다 (시간도 흐르지 않는다)
export function stepWorld(world, input, dt) {
  input = input || {};
  if (world.mission && world.mission.phase === 'deploy') return;
  world.time += dt;
  updateCover(world, dt);
  updatePlayer(world, input, dt);
  updateTargets(world, dt);
  updateAllies(world, dt);
  updateEnemies(world, dt);
  updateDrones(world, dt);
  updateShells(world, dt);
  updateTracers(world, dt);
  updatePickups(world);
  updateScraps(world, dt);
  updateMission(world, dt);
}

// 숲에 들어가 있나 · 포를 쏴서 드러난 시간
function updateCover(world, dt) {
  const woods = world.woods;
  for (const t of [world.player, ...world.allies, ...world.enemies]) {
    if (t.revealT > 0) t.revealT = Math.max(0, t.revealT - dt);
    t.cover = woods.length > 0 && t.alive && inWoods(woods, t.x, t.z);
  }
}

function updatePlayer(world, input, dt) {
  const p = world.player;
  if (!p.alive) {
    p.pop.vy -= CONFIG.world.gravity * dt; p.pop.y += p.pop.vy * dt;
    if (p.pop.y > 0) p.pop.rot += dt * 4;
    if (p.pop.y < 0) { p.pop.y = 0; p.pop.vy = 0; }
    p.speed = 0;
    return;
  }
  if (world.tactical) return;              // 전술 지휘: 지휘 전차는 명령으로 움직인다 (allies.js)
  const playing = world.state === 'playing';
  moveTank(world, p, playing ? input.forward : 0, playing ? input.turn : 0, dt);
  if (input.aimPoint) aimTurretAt(p, input.aimPoint, dt);

  if (input.ammoSelect === 'AP' && p.ammo !== 'AP') { p.ammo = 'AP'; emit(world, { type: 'ammo', ammo: 'AP' }); }
  if (input.ammoSelect === 'HE' && p.ammo !== 'HE') {
    if (p.heAmmo > 0) { p.ammo = 'HE'; emit(world, { type: 'ammo', ammo: 'HE' }); }
    else emit(world, { type: 'ammoDenied' });
  }

  p.reload = Math.max(0, p.reload - dt);
  p.recoil = Math.max(0, p.recoil - dt * 2.5);
  if (playing && input.fire && p.reload <= 0) fireShell(world, p);

  p.mgCool -= dt;
  const mg = CONFIG.mg;
  if (p.mgLock > 0) {
    p.mgLock -= dt;
    p.mgHeat = Math.max(0, p.mgHeat - mg.coolPerSec * 1.5 * dt);
    if (p.mgLock <= 0) p.mgHeat = 0;
  } else if (playing && input.mg && p.mgCool <= 0) {
    fireTracer(world, p, input.aimPoint);
    p.mgCool = 1 / mg.rate;
    p.mgHeat += mg.heatPerShot;
    if (p.mgHeat >= 1) { p.mgHeat = 1; p.mgLock = mg.lockTime; emit(world, { type: 'overheat' }); }
  } else if (!input.mg) {
    p.mgHeat = Math.max(0, p.mgHeat - mg.coolPerSec * dt);
  }
}

// 동축 기관총: 포탑 방향으로 쏘되, 상하는 조준점에 바로 맞춘다 (탄도 낙차 없음)
function fireTracer(world, p, aimPoint) {
  const mg = CONFIG.mg, c = p.cfg;
  const m = muzzlePos(p);
  const piv = turretPivot(p);
  const [rx, rz] = localToWorld(-0.5, 0, p.turretYaw);
  const start = [piv[0] + rx + (m[0] - piv[0]) * 0.45, piv[1] + 0.1, piv[2] + rz + (m[2] - piv[2]) * 0.45];
  let pitch = p.gunPitch, yaw = p.turretYaw;
  if (aimPoint) {
    const h = Math.hypot(aimPoint[0] - start[0], aimPoint[2] - start[2]);
    pitch = Math.max(c.gunMinPitch * DEG, Math.min(c.gunMaxPitch * DEG, Math.atan2(aimPoint[1] - start[1], h)));
    // 기관총은 포 옆에 달려 있어서 그대로 쏘면 옆으로 빗나간다 → 포탑이 거의 맞았으면 조준점으로 모아 쏜다
    const off = wrapAngle(Math.atan2(aimPoint[0] - start[0], aimPoint[2] - start[2]) - p.turretYaw);
    if (Math.abs(off) <= mg.convergeDeg * DEG) yaw += off;
  }
  const s = mg.spreadDeg * DEG;
  const d = dirFromYawPitch(yaw + (world.rng() - 0.5) * s, pitch + (world.rng() - 0.5) * s);
  if (world.tracers.length >= CONFIG.perf.maxTracers) world.tracers.shift();
  world.tracers.push({ id: newId(), pos: start, vel: [d[0] * mg.speed, d[1] * mg.speed, d[2] * mg.speed], owner: p.id, team: p.team, age: 0 });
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
      if (t.pop.y > 0) t.pop.rot += dt * 4;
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
  const g = CONFIG.world.gravity, H = world.half + 40;
  const keep = [];
  for (const s of world.shells) {
    s.age += dt;
    s.vel[1] -= g * dt;
    const p0 = s.pos;
    const p1 = [p0[0] + s.vel[0] * dt, p0[1] + s.vel[1] * dt, p0[2] + s.vel[2] * dt];
    const hit = castSegment(world, p0, p1, s.owner, s.team);
    if (hit) { shellHit(world, s, hit); continue; }
    s.pos = p1;
    if (s.age < CONFIG.shell.life && Math.abs(p1[0]) < H && Math.abs(p1[2]) < H) keep.push(s);
  }
  world.shells = keep;
}

function updateTracers(world, dt) {
  const keep = [];
  for (const tr of world.tracers) {
    tr.age += dt;
    const p0 = tr.pos;
    const p1 = [p0[0] + tr.vel[0] * dt, p0[1] + tr.vel[1] * dt, p0[2] + tr.vel[2] * dt];
    const hit = castSegment(world, p0, p1, tr.owner, tr.team);
    if (hit) {
      if (hit.kind === 'tank') {
        emit(world, { type: 'mgHit', pos: hit.point, id: hit.obj.id, dmg: CONFIG.mg.damage });
        applyDamage(world, hit.obj, CONFIG.mg.damage, tr.owner, p0);
      } else if (hit.kind === 'drone') {
        emit(world, { type: 'mgHit', pos: hit.point, id: hit.obj.id, dmg: CONFIG.mg.damage });
        damageDrone(world, hit.obj, CONFIG.mg.damage, tr.owner);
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
