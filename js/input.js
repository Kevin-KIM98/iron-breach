// 전술 지휘 입력: 화면을 끌면 전장 이동 · 두 손가락 벌리기/휠로 확대 · 짧게 누르면 선택·명령
// 키보드: 방향키·WASD 로 전장 이동, +/− 로 확대. 그 밖의 키는 onKey 로 넘긴다
// handlers: onTap(x, y) · onDragStart(x, y) · onDrag(x, y) · onDragEnd() · onZoom(배수 — 1보다 크면 멀어진다) · onKey(code)
export const IS_TOUCH = matchMedia('(pointer: coarse)').matches || 'ontouchstart' in window;

const SLOP = IS_TOUCH ? 12 : 5;      // 이만큼(px) 넘게 움직이면 누르기가 아니라 끌기
const TAP_MS = 700;

export function createInput(canvas, h = {}) {
  if (IS_TOUCH) document.body.classList.add('touch');
  const pts = new Map();            // pointerId → { x, y, sx, sy, t, moved }
  const keys = new Set();
  let dragging = false, pinch = 0;
  const two = () => { const [a, b] = [...pts.values()]; return Math.hypot(a.x - b.x, a.y - b.y); };

  canvas.addEventListener('pointerdown', (e) => {
    if (e.pointerType === 'mouse' && e.button !== 0) return;
    e.preventDefault();
    try { canvas.setPointerCapture(e.pointerId); } catch (err) { /* 잡을 수 없는 포인터 — 무시 */ }
    pts.set(e.pointerId, { x: e.clientX, y: e.clientY, sx: e.clientX, sy: e.clientY, t: performance.now(), moved: false });
    if (pts.size === 2) {
      // 두 손가락: 확대. 끌던 것은 멈추고, 둘 다 누르기로 치지 않는다
      if (dragging) { dragging = false; if (h.onDragEnd) h.onDragEnd(); }
      for (const p of pts.values()) p.moved = true;
      pinch = two();
    }
  });
  canvas.addEventListener('pointermove', (e) => {
    const p = pts.get(e.pointerId);
    if (!p) return;
    p.x = e.clientX; p.y = e.clientY;
    if (pts.size === 1) {
      if (!p.moved && Math.hypot(p.x - p.sx, p.y - p.sy) > SLOP) { p.moved = true; dragging = true; if (h.onDragStart) h.onDragStart(p.sx, p.sy); }
      if (dragging && h.onDrag) h.onDrag(p.x, p.y);
    } else if (pts.size === 2) {
      const d = two();
      if (pinch > 0 && d > 0 && h.onZoom) h.onZoom(pinch / d);
      pinch = d;
    }
  });
  const end = (e, tap) => {
    const p = pts.get(e.pointerId);
    if (!p) return;
    pts.delete(e.pointerId);
    if (dragging) { dragging = false; if (h.onDragEnd) h.onDragEnd(); }
    else if (tap && !p.moved && performance.now() - p.t < TAP_MS && h.onTap) h.onTap(p.x, p.y);
    // 두 손가락 중 하나를 떼면 남은 손가락으로 다시 끌 수 있다 (누르기로는 치지 않는다)
    for (const q of pts.values()) { q.sx = q.x; q.sy = q.y; q.moved = false; q.t = 0; }
    pinch = 0;
  };
  canvas.addEventListener('pointerup', (e) => end(e, true));
  canvas.addEventListener('pointercancel', (e) => end(e, false));
  canvas.addEventListener('wheel', (e) => { e.preventDefault(); if (h.onZoom) h.onZoom(Math.exp(e.deltaY * (h.wheel || 0.0012))); }, { passive: false });
  addEventListener('contextmenu', (e) => e.preventDefault());

  addEventListener('keydown', (e) => {
    if (e.target && /^(INPUT|TEXTAREA|SELECT)$/.test(e.target.tagName)) return;
    keys.add(e.code);
    if (!e.repeat && h.onKey) h.onKey(e.code);
  });
  addEventListener('keyup', (e) => keys.delete(e.code));
  addEventListener('blur', () => { keys.clear(); pts.clear(); dragging = false; });

  const has = (...codes) => codes.some((c) => keys.has(c));
  return {
    // 누르고 있는 키: panX (+ = 화면 오른쪽) · panY (+ = 화면 아래) · zoom (+ = 멀어진다)
    poll() {
      return {
        panX: (has('ArrowRight', 'KeyD') ? 1 : 0) - (has('ArrowLeft', 'KeyA') ? 1 : 0),
        panY: (has('ArrowDown', 'KeyS') ? 1 : 0) - (has('ArrowUp', 'KeyW') ? 1 : 0),
        zoom: (has('Minus', 'NumpadSubtract') ? 1 : 0) - (has('Equal', 'NumpadAdd') ? 1 : 0),
      };
    },
    get dragging() { return dragging; },
  };
}
