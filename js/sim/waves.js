// 웨이브 진행 · 보급 상자
import { CONFIG } from '../config.js';
import { worldToLocal } from './math.js';
import { emit } from './core.js';
import { spawnEnemy, spawnDrone } from './ai.js';
import { newId } from './map.js';
import { unlockForWave } from './shop.js';

export function initWaves(world) {
  world.wave = { n: 0, phase: 'break', timer: CONFIG.waves.firstDelay, queue: [], spawnT: 0, takenAtStart: 0, total: 0, repairs: 0 };
}

export function waveCount(n) { return Math.round(CONFIG.waves.baseCount + CONFIG.waves.perWave * n); }

// 웨이브 n 의 적 구성 (종류 이름 배열)
export function isBossWave(n) { return CONFIG.boss.waves.includes(n); }
export function escortCount(n) { return Math.floor(CONFIG.boss.escortBase + CONFIG.boss.escortPerWave * n); }

export function composeWave(n, rng) {
  const W = CONFIG.waves;
  // 보스 웨이브: 보스 1대 + 호위 주력 전차
  if (isBossWave(n)) return ['boss', ...Array(escortCount(n)).fill('main')];
  const total = waveCount(n);
  const list = [];
  const at = n >= W.atgunFrom ? Math.min(1 + Math.floor((n - W.atgunFrom) / W.atgunEvery), W.atgunMax) : 0;
  const drones = n >= W.droneFrom ? Math.round(total * W.droneShare) : 0;
  const heavyShare = n >= W.heavyFrom ? Math.min(W.heavyShare + W.heavyShareGrow * (n - W.heavyFrom), W.heavyShareMax) : 0;
  const heavy = Math.round(total * heavyShare);
  const scouts = Math.round(total * W.scoutShare);
  for (let i = 0; i < at; i++) list.push('atgun');
  for (let i = 0; i < drones; i++) list.push('drone');
  for (let i = 0; i < heavy; i++) list.push('heavy');
  for (let i = 0; i < scouts; i++) list.push('scout');
  while (list.length < total) list.push('main');
  list.length = total;
  // 섞기 (대전차포는 앞쪽에 두어 진지를 먼저 잡게)
  const ats = list.filter((t) => t === 'atgun');
  const rest = list.filter((t) => t !== 'atgun');
  for (let i = rest.length - 1; i > 0; i--) {
    const j = Math.floor(rng() * (i + 1));
    [rest[i], rest[j]] = [rest[j], rest[i]];
  }
  return [...ats, ...rest];
}

export function fieldCount(world) {
  return world.enemies.filter((e) => e.alive).length + world.drones.filter((d) => d.alive).length;
}

export function startWave(world) {
  const w = world.wave;
  w.n++;
  w.queue = composeWave(w.n, world.rng);
  w.total = w.queue.length;
  w.phase = 'active';
  w.spawnT = 0;
  w.takenAtStart = world.stats.taken;
  emit(world, { type: 'waveStart', n: w.n, count: w.total, boss: isBossWave(w.n) });
}

export function updateWaves(world, dt, input) {
  const w = world.wave;
  if (!w || world.state !== 'playing') return;
  if (w.phase === 'break') {
    if (!(input && input.shopOpen)) w.timer -= dt;          // 정비소를 열어 둔 동안은 멈춘다
    if (w.timer <= 0 || (input && input.nextWave)) startWave(world);
    return;
  }
  w.spawnT -= dt;
  if (w.queue.length && w.spawnT <= 0 && fieldCount(world) < CONFIG.waves.maxField) {
    spawnNext(world);
    w.spawnT = CONFIG.waves.spawnInterval;
  }
  if (!w.queue.length && fieldCount(world) === 0) waveCleared(world);
}

function spawnNext(world) {
  const w = world.wave;
  let type = w.queue.shift();
  const r = world.rng;
  if (type === 'atgun') {
    const used = world.enemies.filter((e) => e.alive && e.enemyType === 'atgun').map((e) => e.slot);
    const free = world.atSlots.map((s, i) => i).filter((i) => !used.includes(i));
    if (free.length) {
      const i = free[Math.floor(r() * free.length)];
      const [x, z, yawDeg] = world.atSlots[i];
      const e = spawnEnemy(world, 'atgun', x, z, yawDeg * Math.PI / 180);
      e.slot = i;
      return;
    }
    type = 'main';
  }
  // 플레이어에게서 먼 출입구 두 곳 중 하나
  const p = world.player;
  const gates = [...world.gates].sort((a, b) => Math.hypot(b[0] - p.x, b[1] - p.z) - Math.hypot(a[0] - p.x, a[1] - p.z));
  const [gx, gz] = gates[Math.floor(r() * Math.min(2, gates.length))];
  const x = gx + (r() - 0.5) * 10, z = gz + (r() - 0.5) * 10;
  if (type === 'drone') spawnDrone(world, x, z);
  else spawnEnemy(world, type, x, z, Math.atan2(-x, -z));
}

function waveCleared(world) {
  const w = world.wave;
  const noDamage = world.stats.taken === w.takenAtStart;
  if (noDamage) world.scrap += CONFIG.waves.noWreckBonus;
  emit(world, { type: 'waveClear', n: w.n, noDamage });
  unlockForWave(world, w.n);
  if (w.n >= CONFIG.waves.max) {
    world.state = 'won';
    emit(world, { type: 'gameOver', won: true });
    return;
  }
  w.phase = 'break';
  w.timer = CONFIG.waves.breakTime;
  w.repairs = 0;
  spawnPickups(world);
}

// ── 보급 상자 ──
export function spawnPickups(world) {
  const per = CONFIG.pickups.perBreak;
  for (const [type, count] of Object.entries(per)) {
    for (let i = 0; i < count; i++) {
      const pt = openPoint(world, 45);
      if (pt) world.pickups.push({ id: newId(), type, x: pt[0], z: pt[1] });
    }
  }
  while (world.pickups.length > 6) world.pickups.shift();
}

function openPoint(world, radius) {
  for (let tries = 0; tries < 40; tries++) {
    const a = world.rng() * Math.PI * 2, d = 10 + world.rng() * radius;
    const x = Math.sin(a) * d, z = Math.cos(a) * d;
    let ok = true;
    for (const w of world.walls) {
      const [lx, lz] = worldToLocal(x - w.x, z - w.z, w.yaw);
      if (Math.abs(lx) < w.hw + 3 && Math.abs(lz) < w.hl + 3) { ok = false; break; }
    }
    if (ok) for (const r of world.rocks) if (Math.hypot(x - r.x, z - r.z) < r.r + 3) { ok = false; break; }
    if (ok) return [x, z];
  }
  return null;
}

export function updatePickups(world) {
  const p = world.player;
  if (!p.alive || !world.pickups.length) return;
  const R = CONFIG.pickups.radius;
  world.pickups = world.pickups.filter((k) => {
    if (Math.hypot(k.x - p.x, k.z - p.z) > R + p.cfg.radius * 0.5) return true;
    if (k.type === 'repair') {
      const heal = Math.round(p.maxHp * CONFIG.pickups.repair);
      p.hp = Math.min(p.maxHp, p.hp + heal);
      emit(world, { type: 'pickup', kind: 'repair', amount: heal, pos: [k.x, 1, k.z] });
    } else {
      p.heAmmo += CONFIG.pickups.ammo;
      emit(world, { type: 'pickup', kind: 'ammo', amount: CONFIG.pickups.ammo, pos: [k.x, 1, k.z] });
    }
    return false;
  });
}

// ── 스크랩: 가까이 가면 빨려와 흡수 ──
export function updateScraps(world, dt) {
  const p = world.player;
  if (!world.scraps.length || !p.alive) return;
  const S = CONFIG.scrap;
  let got = false;
  for (const k of world.scraps) {
    const dx = p.x - k.x, dz = p.z - k.z;
    const d = Math.hypot(dx, dz);
    if (d <= S.collect) {
      world.scrap += k.amount;
      k.taken = true; got = true;
      emit(world, { type: 'scrapGet', amount: k.amount, pos: [p.x, 2.2, p.z] });
      continue;
    }
    k.pulled = d <= S.magnet;
    if (k.pulled) {
      const step = Math.min(S.flySpeed * dt, d);
      k.x += dx / d * step; k.z += dz / d * step;
    }
  }
  if (got) world.scraps = world.scraps.filter((k) => !k.taken);
}
