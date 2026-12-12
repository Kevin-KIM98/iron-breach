// 키보드 · 마우스 입력 (Pointer Lock 으로 마우스를 화면에 가둔다)
export function createInput(canvas, onLockChange) {
  const keys = new Set();
  const pressed = new Set();         // 이번 프레임에 새로 눌린 키
  let dx = 0, dy = 0, wheel = 0;
  let left = false, right = false;
  let locked = false;

  addEventListener('keydown', (e) => {
    if (['Space', 'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'Tab'].includes(e.code)) e.preventDefault();
    if (!keys.has(e.code)) pressed.add(e.code);
    keys.add(e.code);
  });
  addEventListener('keyup', (e) => keys.delete(e.code));
  addEventListener('blur', () => { keys.clear(); left = right = false; });

  canvas.addEventListener('mousedown', (e) => {
    if (!locked) return;
    if (e.button === 0) left = true;
    if (e.button === 2) right = true;
  });
  addEventListener('mouseup', (e) => {
    if (e.button === 0) left = false;
    if (e.button === 2) right = false;
  });
  addEventListener('contextmenu', (e) => e.preventDefault());
  addEventListener('mousemove', (e) => {
    if (!locked) return;
    dx += e.movementX || 0; dy += e.movementY || 0;
  });
  addEventListener('wheel', (e) => { if (locked) { wheel += e.deltaY; e.preventDefault(); } }, { passive: false });

  document.addEventListener('pointerlockchange', () => {
    locked = document.pointerLockElement === canvas;
    if (!locked) { left = right = false; keys.clear(); }
    onLockChange && onLockChange(locked);
  });

  function requestLock() {
    const r = canvas.requestPointerLock && canvas.requestPointerLock();
    if (r && r.catch) r.catch(() => {});
  }

  function poll() {
    const s = {
      dx, dy, wheel, left, right, locked,
      forward: (keys.has('KeyW') || keys.has('ArrowUp') ? 1 : 0) - (keys.has('KeyS') || keys.has('ArrowDown') ? 1 : 0),
      turn: (keys.has('KeyA') || keys.has('ArrowLeft') ? 1 : 0) - (keys.has('KeyD') || keys.has('ArrowRight') ? 1 : 0),
      mg: keys.has('Space'),
      freeLook: keys.has('ShiftLeft') || keys.has('ShiftRight'),
      ammoSelect: pressed.has('Digit1') ? 'AP' : pressed.has('Digit2') ? 'HE' : null,
      help: pressed.has('KeyH'),
    };
    dx = dy = wheel = 0;
    pressed.clear();
    return s;
  }

  return { poll, requestLock, get locked() { return locked; } };
}
