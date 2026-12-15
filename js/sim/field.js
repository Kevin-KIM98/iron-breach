// 전장에 놓인 것: 보급 상자(수리·탄약) · 스크랩 (가까이 가면 줍는다)
import { CONFIG } from '../config.js';
import { emit } from './core.js';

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
