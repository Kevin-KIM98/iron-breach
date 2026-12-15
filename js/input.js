// 입력: PC(키보드·마우스, Pointer Lock) + 폰(터치 조이스틱·드래그 조준·버튼)
import { CONFIG } from './config.js';

export const IS_TOUCH = matchMedia('(pointer: coarse)').matches || 'ontouchstart' in window;

export function createInput(canvas, onActiveChange) {
  const keys = new Set();
  const pressed = new Set();
  let dx = 0, dy = 0, wheel = 0;
  let mouseL = false, mouseR = false;
  let locked = false;          // PC: 마우스 잠김 / 폰: 게임 진행 중
  let cmdTap = null;           // 지휘 버튼(폰): 'order' | 'focus' | 'recon' | 'strike'

  // ── 키보드 · 마우스 ──
  addEventListener('keydown', (e) => {
    if (['Space', 'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'Tab'].includes(e.code)) e.preventDefault();
    if (!keys.has(e.code)) pressed.add(e.code);
    keys.add(e.code);
  });
  addEventListener('keyup', (e) => keys.delete(e.code));
  addEventListener('blur', () => { keys.clear(); mouseL = mouseR = false; });
  canvas.addEventListener('mousedown', (e) => {
    if (!locked || IS_TOUCH) return;
    if (e.button === 0) mouseL = true;
    if (e.button === 2) mouseR = true;
  });
  addEventListener('mouseup', (e) => { if (e.button === 0) mouseL = false; if (e.button === 2) mouseR = false; });
  addEventListener('contextmenu', (e) => e.preventDefault());
  addEventListener('mousemove', (e) => { if (locked && !IS_TOUCH) { dx += e.movementX || 0; dy += e.movementY || 0; } });
  addEventListener('wheel', (e) => { if (locked) { wheel += e.deltaY; e.preventDefault(); } }, { passive: false });
  document.addEventListener('pointerlockchange', () => {
    if (IS_TOUCH) return;
    locked = document.pointerLockElement === canvas;
    if (!locked) { mouseL = mouseR = false; keys.clear(); }
    onActiveChange && onActiveChange(locked);
  });

  // ── 터치 ──
  const T = { stickId: null, sx: 0, sy: 0, vx: 0, vy: 0, aimId: null, ax: 0, ay: 0, fire: false, mg: false, sight: false, ammoTap: false };
  if (IS_TOUCH) {
    document.body.classList.add('touch');
    const $ = (id) => document.getElementById(id);
    const zone = $('stickZone'), base = $('stickBase'), knob = $('stickKnob'), aim = $('aimZone');
    const R = 60;
    const baseHome = () => { base.style.left = '90px'; base.style.top = ''; base.style.bottom = '90px'; knob.style.transform = ''; };
    zone.addEventListener('pointerdown', (e) => {
      e.preventDefault();
      if (T.stickId !== null) return;
      T.stickId = e.pointerId; try { zone.setPointerCapture(e.pointerId); } catch (_) { /* 무시 */ }
      T.sx = e.clientX; T.sy = e.clientY; T.vx = T.vy = 0;
      base.style.left = `${e.clientX}px`; base.style.bottom = ''; base.style.top = `${e.clientY - 65}px`;
      base.style.marginBottom = '0';
    });
    zone.addEventListener('pointermove', (e) => {
      if (e.pointerId !== T.stickId) return;
      let x = e.clientX - T.sx, y = e.clientY - T.sy;
      const d = Math.hypot(x, y);
      if (d > R) { x *= R / d; y *= R / d; }
      T.vx = x / R; T.vy = y / R;
      knob.style.transform = `translate(${x}px, ${y}px)`;
    });
    const stickEnd = (e) => {
      if (e.pointerId !== T.stickId) return;
      T.stickId = null; T.vx = T.vy = 0; base.style.marginBottom = ''; baseHome();
    };
    zone.addEventListener('pointerup', stickEnd);
    zone.addEventListener('pointercancel', stickEnd);

    aim.addEventListener('pointerdown', (e) => {
      e.preventDefault();
      if (T.aimId !== null) return;
      T.aimId = e.pointerId; try { aim.setPointerCapture(e.pointerId); } catch (_) { /* 무시 */ }
      T.ax = e.clientX; T.ay = e.clientY;
    });
    aim.addEventListener('pointermove', (e) => {
      if (e.pointerId !== T.aimId) return;
      dx += (e.clientX - T.ax) * CONFIG.camera.touchMul;
      dy += (e.clientY - T.ay) * CONFIG.camera.touchMul;
      T.ax = e.clientX; T.ay = e.clientY;
    });
    const aimEnd = (e) => { if (e.pointerId === T.aimId) T.aimId = null; };
    aim.addEventListener('pointerup', aimEnd);
    aim.addEventListener('pointercancel', aimEnd);

    const hold = (id, key) => {
      const b = $(id);
      const on = (e) => { e.preventDefault(); T[key] = true; b.classList.add('on'); };
      const off = () => { T[key] = false; b.classList.remove('on'); };
      b.addEventListener('pointerdown', on);
      b.addEventListener('pointerup', off); b.addEventListener('pointercancel', off); b.addEventListener('pointerleave', off);
    };
    hold('tFire', 'fire');
    hold('tMg', 'mg');
    $('tSight').addEventListener('pointerdown', (e) => { e.preventDefault(); T.sight = !T.sight; $('tSight').classList.toggle('on', T.sight); });
    $('tAmmo').addEventListener('pointerdown', (e) => { e.preventDefault(); T.ammoTap = true; });
    $('tPause').addEventListener('pointerdown', (e) => { e.preventDefault(); setActive(false); });
  }
  // 지휘·드론 버튼 (폰에서 누른다. PC 는 Q · F · 3 · 4)
  for (const b of document.querySelectorAll('#cmdBtns [data-cmd]')) {
    b.addEventListener('pointerdown', (e) => {
      e.preventDefault(); e.stopPropagation();
      cmdTap = b.dataset.cmd;
      b.classList.add('tap'); setTimeout(() => b.classList.remove('tap'), 160);
    });
  }

  function setActive(on) {
    locked = on;
    document.body.classList.toggle('playing', on);
    if (!on) { T.fire = T.mg = false; T.stickId = T.aimId = null; T.vx = T.vy = 0; }
    onActiveChange && onActiveChange(on);
  }

  // 누르고 있던 입력을 모두 놓는다 (정비소를 열 때 — 발사 버튼이 눌린 채 남지 않게)
  function clearHeld() {
    keys.clear(); mouseL = mouseR = false;
    T.fire = T.mg = false; T.stickId = T.aimId = null; T.vx = T.vy = 0;
    for (const b of document.querySelectorAll('#tFire.on, #tMg.on')) b.classList.remove('on');
    const knob = document.getElementById('stickKnob'); if (knob) knob.style.transform = '';
  }

  function requestLock() {
    if (IS_TOUCH) {
      setActive(true);
      const el = document.documentElement;
      try {
        const r = el.requestFullscreen ? el.requestFullscreen({ navigationUI: 'hide' }) : null;
        if (r && r.then) r.then(() => screen.orientation && screen.orientation.lock && screen.orientation.lock('landscape').catch(() => {})).catch(() => {});
      } catch (e) { /* 전체화면 미지원 (iPhone) */ }
      return;
    }
    document.body.classList.add('playing');
    const r = canvas.requestPointerLock && canvas.requestPointerLock();
    if (r && r.catch) r.catch(() => {});
  }

  function release() {
    if (IS_TOUCH) setActive(false);
    else if (document.exitPointerLock) document.exitPointerLock();
  }

  function poll() {
    const kf = (keys.has('KeyW') || keys.has('ArrowUp') ? 1 : 0) - (keys.has('KeyS') || keys.has('ArrowDown') ? 1 : 0);
    const kt = (keys.has('KeyA') || keys.has('ArrowLeft') ? 1 : 0) - (keys.has('KeyD') || keys.has('ArrowRight') ? 1 : 0);
    const s = {
      dx, dy, wheel, locked,
      left: mouseL || T.fire,
      right: mouseR || T.sight,
      forward: kf || -T.vy,
      turn: kt || -T.vx,
      mg: keys.has('Space') || T.mg,
      freeLook: keys.has('ShiftLeft') || keys.has('ShiftRight'),
      ammoSelect: pressed.has('Digit1') ? 'AP' : pressed.has('Digit2') ? 'HE' : T.ammoTap ? 'toggle' : null,
      help: pressed.has('KeyH'),
      enter: pressed.has('Enter') || pressed.has('NumpadEnter'),
      cmd: pressed.has('KeyQ') ? 'order' : pressed.has('KeyF') ? 'focus' : pressed.has('Digit3') ? 'recon' : pressed.has('Digit4') ? 'strike' : cmdTap,
      shop: pressed.has('KeyB'),
      esc: pressed.has('Escape'),
      mute: pressed.has('KeyM'),
      touch: IS_TOUCH,
    };
    dx = dy = wheel = 0;
    pressed.clear();
    T.ammoTap = false; cmdTap = null;
    return s;
  }

  return {
    poll, requestLock, release, clearHeld,
    get locked() { return locked; },
  };
}
