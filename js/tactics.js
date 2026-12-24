// 전술 지휘의 조작 규칙 (DOM·three.js 없이 — 테스트 가능): 무엇을 눌렀는가 → 선택 / 이동 / 공격 / 드론
// 화면(js/main.js · js/ui.js)은 여기의 selected · mode 를 읽어 그리기만 한다
import { myUnits } from './sim/core.js';
import { orderMove, orderAttack, orderStop, orderAdvance, callSupport, supportReady } from './sim/mission.js';

export function createTactics(world) {
  const T = {
    selected: new Set(),      // 고른 내 부대의 id
    mode: null,               // 'recon' | 'strike' = 드론 버튼을 눌렀고 보낼 곳을 고르는 중
  };
  const units = () => myUnits(world);
  const ids = () => [...T.selected];
  // 격파된 부대는 선택에서 뺀다
  T.prune = () => { const live = new Set(units().map((u) => u.id)); for (const id of T.selected) if (!live.has(id)) T.selected.delete(id); };
  T.selectAll = () => { T.selected = new Set(units().map((u) => u.id)); };
  T.clear = () => { T.selected.clear(); };
  T.allSelected = () => { const us = units(); return us.length > 0 && us.every((u) => T.selected.has(u.id)); };
  // 부대 하나를 골랐다 뺐다 한다 (여러 부대를 차례로 눌러 함께 고를 수 있다)
  T.toggle = (id) => {
    if (!units().some((u) => u.id === id)) return false;
    if (T.selected.has(id)) T.selected.delete(id); else T.selected.add(id);
    return T.selected.has(id);
  };
  // 버튼: all = 전체 선택(모두 골라져 있으면 해제) · advance = 돌격 · stop = 정지 · recon / strike = 드론 (다음에 누른 곳으로)
  // 돌격·정지는 고른 부대에게, 아무도 안 골랐으면 모두에게
  T.command = (kind) => {
    T.prune();
    const who = T.selected.size ? ids() : units().map((u) => u.id);
    if (kind === 'all') { if (T.allSelected()) T.clear(); else T.selectAll(); T.mode = null; return { ok: true }; }
    if (kind === 'advance') { T.mode = null; return orderAdvance(world, who); }
    if (kind === 'stop') { T.mode = null; return orderStop(world, who); }
    if (kind === 'recon' || kind === 'strike') {
      if (T.mode === kind) { T.mode = null; return { ok: true, cancel: true }; }
      const r = supportReady(world, kind);
      T.mode = r.ok ? kind : null;
      return r;
    }
    return { ok: false };
  };
  // 전장을 눌렀다. point = 누른 땅 [x, 0, z], rUnit · rEnemy = 그 둘레 몇 m 안의 부대·적을 누른 것으로 볼지
  // 돌려주는 값: { type: 'support' | 'select' | 'attack' | 'move' | 'none', … }
  T.tap = (point, rUnit = 5, rEnemy = 6) => {
    T.prune();
    if (!point) return { type: 'none', why: 'sky' };
    if (T.mode) {
      const kind = T.mode, r = callSupport(world, kind, point);
      T.mode = null;
      return { type: 'support', kind, ok: r.ok };
    }
    const dOf = (t) => Math.hypot(t.x - point[0], t.z - point[2]);
    let unit = null, ud = Infinity;
    for (const u of units()) { const d = dOf(u); if (d <= rUnit + u.cfg.radius * 0.5 && d < ud) { ud = d; unit = u; } }
    if (unit) return { type: 'select', id: unit.id, on: T.toggle(unit.id) };
    let foe = null, fd = Infinity;
    for (const e of world.enemies) { if (!e.alive || !(e.spot > 0)) continue; const d = dOf(e); if (d <= rEnemy + e.cfg.radius * 0.5 && d < fd) { fd = d; foe = e; } }
    if (!T.selected.size) return { type: 'none', why: 'noSelection' };
    if (foe) { const r = orderAttack(world, ids(), foe.id); return { type: 'attack', id: foe.id, ok: r.ok }; }
    const r = orderMove(world, ids(), point[0], point[2]);
    return { type: 'move', ok: r.ok };
  };
  return T;
}
