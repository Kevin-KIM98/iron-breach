// 정비소: 내 탱크 업그레이드 · 지휘 업그레이드(배치 포인트·드론 지원·아군 강화) · 탱크 바꿔 타기 (미션 사이에만)
import { CONFIG } from '../config.js';
import { emit, resolveTankCollisions } from './core.js';
import { DEG, clamp } from './math.js';
import { refreshAllies } from './allies.js';
import { refreshSupport } from './mission.js';

export const UPGRADE_KEYS = ['armor', 'loader', 'gun', 'engine'];
export const COMMAND_KEYS = ['deploy', 'drone', 'ally'];
export const ITEM_KEYS = [...UPGRADE_KEYS, ...COMMAND_KEYS];

export function newUpgrades() { return { armor: 0, loader: 0, gun: 0, engine: 0 }; }
export function newCommand() { return { deploy: 0, drone: 0, ally: 0 }; }
// 저장된 단계 값을 0 ~ 최대 단계의 정수로 다듬는다 (저장 내용이 깨졌어도 안전하게)
export function cleanLevels(saved, table, blank) {
  const out = { ...blank };
  for (const k of Object.keys(out)) {
    const v = saved && Number.isFinite(saved[k]) ? Math.floor(saved[k]) : 0;
    out[k] = Math.max(0, Math.min(table[k].max, v));
  }
  return out;
}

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

// 정비소를 열 수 있나 (미션 사이 — 배치를 끝내고 전투를 시작하기 전까지)
export function canShop(world) {
  const M = world.mission;
  return !!M && world.state === 'playing' && M.phase === 'deploy' && world.player.alive;
}

// 한 항목의 현재 상태: { key, name, level, max, cost, ok, why }
// why: 'closed' 전투 중 · 'max' 최대 단계 · 'scrap' 스크랩 부족
export function shopItem(world, key) {
  const u = CONFIG.upgrades[key] || CONFIG.command[key];
  if (!u) return null;
  const tank = !!CONFIG.upgrades[key];
  const level = tank ? world.upgrades[key] : world.cmd[key];
  let cost = u.cost + u.costStep * level, why = null;
  if (level >= u.max) { why = 'max'; cost = 0; }
  if (!canShop(world)) why = 'closed';
  else if (!why && world.scrap < cost) why = 'scrap';
  return { key, name: u.name, group: tank ? 'tank' : 'command', level, max: u.max, cost, ok: !why, why };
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
  if (it.group === 'tank') {
    const before = p.maxHp;
    world.upgrades[key]++;
    applyLoadout(world);
    if (p.maxHp > before) p.hp += p.maxHp - before;      // 늘어난 만큼 현재 체력도 같이 오른다
    p.reload = Math.min(p.reload, p.cfg.reload);
  } else {
    world.cmd[key]++;
    if (key === 'ally') refreshAllies(world);            // 이미 배치한 아군에도 바로 반영
    if (key === 'drone') refreshSupport(world);
  }
  emit(world, { type: 'bought', key, cost: it.cost, level: it.level + 1 });
  return { ok: true, why: null };
}

// ── 탱크 해금 · 바꿔 타기 ──
export const TANK_KEYS = Object.keys(CONFIG.tanks);

// 미션 n 을 클리어했을 때 새로 풀리는 탱크를 해금한다. 반환: 새로 해금된 탱크 키 배열
export function unlockForMission(world, n) {
  const fresh = [];
  for (const [key, need] of Object.entries(CONFIG.unlocks)) {
    if (n >= need && !world.unlocked.includes(key)) {
      world.unlocked.push(key); fresh.push(key);
      emit(world, { type: 'unlock', tank: key });
    }
  }
  return fresh;
}

// 탱크 목록: { key, cls, name, unlocked, current, unlockMission, cfg(업그레이드 반영 능력치) }
export function tankList(world) {
  return TANK_KEYS.map((key) => ({
    key, cls: CONFIG.tanks[key].cls, name: CONFIG.tanks[key].name,
    unlocked: world.unlocked.includes(key), current: world.tankKey === key,
    unlockMission: CONFIG.unlocks[key] || 0,
    cfg: playerCfg(key, world.upgrades),
  }));
}

// 바꿔 타기 (미션 사이에만, 무료). 업그레이드 단계·고폭탄 수는 그대로, 체력은 비율을 유지한다
export function swapTank(world, key) {
  let why = null;
  if (!CONFIG.tanks[key]) why = 'unknown';
  else if (!canShop(world)) why = 'closed';
  else if (!world.unlocked.includes(key)) why = 'locked';
  else if (world.tankKey === key) why = 'same';
  if (why) {
    emit(world, { type: 'swapDenied', tank: key, why });
    return { ok: false, why };
  }
  const p = world.player;
  const ratio = p.hp / p.maxHp;
  world.tankKey = key;
  if (p.adef) p.adef.body = key;         // 전술 지휘: 지휘 전차의 생김새
  applyLoadout(world);
  p.hp = Math.max(1, Math.round(p.maxHp * ratio));
  p.speed = 0;
  p.reload = Math.min(p.reload, p.cfg.reload);
  p.gunPitch = clamp(p.gunPitch, p.cfg.gunMinPitch * DEG, p.cfg.gunMaxPitch * DEG);
  resolveTankCollisions(world, p);
  emit(world, { type: 'tankSwap', tank: key });
  return { ok: true, why: null };
}
