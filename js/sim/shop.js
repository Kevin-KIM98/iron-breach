// 정비소: 업그레이드 · 수리 · 고폭탄 구매 (웨이브 사이 정비 시간에만)
import { CONFIG } from '../config.js';
import { emit } from './core.js';

export const UPGRADE_KEYS = ['armor', 'loader', 'gun', 'engine'];
export const ITEM_KEYS = [...UPGRADE_KEYS, 'repair', 'he'];

export function newUpgrades() { return { armor: 0, loader: 0, gun: 0, engine: 0 }; }

export function upgradeCost(key, level) {
  const u = CONFIG.upgrades[key];
  return u.cost + u.costStep * level;
}

// 탱크 기본 능력치 + 업그레이드 단계 → 실제 능력치
export function playerCfg(tankKey, up) {
  const base = CONFIG.tanks[tankKey], U = CONFIG.upgrades;
  const speed = 1 + U.engine.speed * up.engine;
  return {
    ...base,
    hp: Math.round(base.hp * (1 + U.armor.hp * up.armor)),
    reload: base.reload * (1 - U.loader.reload * up.loader),
    damage: base.damage * (1 + U.gun.damage * up.gun),
    maxSpeed: base.maxSpeed * speed,
    reverseSpeed: base.reverseSpeed * speed,
    turretRate: base.turretRate * (1 + U.engine.turret * up.engine),
  };
}

// 지금 타고 있는 탱크와 업그레이드 단계를 내 탱크에 반영한다
export function applyLoadout(world) {
  const p = world.player;
  p.cfg = playerCfg(world.tankKey, world.upgrades);
  p.maxHp = p.cfg.hp;
  p.hp = Math.min(p.hp, p.maxHp);
}

// 정비소를 열 수 있나 (웨이브 사이 정비 시간, 살아 있을 때만)
export function canShop(world) {
  const w = world.wave;
  return !!w && world.state === 'playing' && w.phase === 'break' && world.player.alive;
}

// 한 항목의 현재 상태: { key, name, level, max, cost, ok, why }
// why: 'closed' 전투 중 · 'max' 최대 단계 · 'used' 이번 정비에 이미 씀 · 'full' 체력 가득 · 'scrap' 스크랩 부족
export function shopItem(world, key) {
  const p = world.player;
  let name, level = 0, max = 0, cost, why = null;
  if (CONFIG.upgrades[key]) {
    const u = CONFIG.upgrades[key];
    name = u.name; level = world.upgrades[key]; max = u.max;
    cost = upgradeCost(key, level);
    if (level >= max) { why = 'max'; cost = 0; }
  } else if (key === 'repair') {
    name = CONFIG.shop.repair.name; cost = CONFIG.shop.repair.cost;
    if (world.wave && world.wave.repairs >= CONFIG.shop.repair.perWave) why = 'used';
    else if (p.hp >= p.maxHp) why = 'full';
  } else if (key === 'he') {
    name = CONFIG.shop.he.name; cost = CONFIG.shop.he.cost;
  } else return null;
  if (!canShop(world)) why = 'closed';
  else if (!why && world.scrap < cost) why = 'scrap';
  return { key, name, level, max, cost, ok: !why, why };
}

export function shopItems(world) { return ITEM_KEYS.map((k) => shopItem(world, k)); }

// 구매. 반환 { ok, why }
export function buy(world, key) {
  const it = shopItem(world, key);
  if (!it) return { ok: false, why: 'unknown' };
  if (!it.ok) {
    emit(world, { type: 'shopDenied', key, why: it.why });
    return { ok: false, why: it.why };
  }
  const p = world.player;
  world.scrap -= it.cost;
  if (CONFIG.upgrades[key]) {
    const before = p.maxHp;
    world.upgrades[key]++;
    applyLoadout(world);
    if (p.maxHp > before) p.hp += p.maxHp - before;      // 늘어난 만큼 현재 체력도 같이 오른다
    p.reload = Math.min(p.reload, p.cfg.reload);
  } else if (key === 'repair') {
    p.hp = p.maxHp;
    world.wave.repairs++;
  } else if (key === 'he') {
    p.heAmmo += CONFIG.shop.he.amount;
  }
  emit(world, { type: 'bought', key, cost: it.cost, level: world.upgrades[key] ?? 0 });
  return { ok: true, why: null };
}
