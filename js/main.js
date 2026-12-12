// 게임 시작점: 고정 타임스텝 루프 (시뮬레이션 60Hz, 화면은 가능한 만큼)
import { CONFIG } from './config.js';
import { DEG, clamp } from './sim/math.js';
import { createWorld, stepWorld, castRay, predictImpact } from './sim/world.js';
import { createRenderer } from './render.js';
import { createInput } from './input.js';
import { createUI } from './ui.js';

const TEST = new URLSearchParams(location.search).has('test');
const overlay = document.getElementById('overlay');
const startBtn = document.getElementById('start');

let world, R, ui, input;
try {
  world = createWorld();
  R = createRenderer(document.getElementById('game'), world);
  ui = createUI(world);
} catch (e) {
  document.getElementById('err').textContent = '3D 화면을 시작하지 못했습니다: ' + e.message;
  throw e;
}

let started = false;
input = createInput(R.renderer.domElement, (locked) => {
  if (locked) { started = true; overlay.classList.remove('show'); }
  else if (!TEST) {
    overlay.classList.add('show');
    startBtn.textContent = started ? '일시정지 — 클릭해서 계속' : '클릭해서 시작';
  }
});
startBtn.addEventListener('click', () => input.requestLock());
R.renderer.domElement.addEventListener('click', () => { if (!input.locked && !TEST) input.requestLock(); });

const DT = 1 / CONFIG.sim.hz;
let aimYaw = 0, aimPitch = 3 * DEG, camDist = CONFIG.camera.dist;
let aimPoint = null, aimDist = null;
let pendingAmmo = null;
let acc = 0, last = performance.now();
let testInput = null;
let sight = false;

function castBack(origin, dir, len) {
  const h = castRay(world, origin, dir, len, world.player.id);
  return h;
}

function frame(now) {
  const dt = Math.min(0.1, (now - last) / 1000);
  last = now;
  const inp = testInput ? { ...blankInput(), ...testInput, locked: true } : input.poll();
  const active = inp.locked || TEST;

  if (inp.locked) {
    const sens = inp.right ? CONFIG.camera.sightSens : CONFIG.camera.sens;
    aimYaw -= inp.dx * sens;
    aimPitch = clamp(aimPitch - inp.dy * sens, CONFIG.camera.minPitch * DEG, CONFIG.camera.maxPitch * DEG);
    camDist = clamp(camDist + inp.wheel * 0.01, CONFIG.camera.minDist, CONFIG.camera.maxDist);
  }
  if (testInput && testInput.aimYaw != null) { aimYaw = testInput.aimYaw; aimPitch = testInput.aimPitch ?? aimPitch; }
  if (inp.ammoSelect) pendingAmmo = inp.ammoSelect;
  if (inp.help) { overlay.classList.add('show'); document.exitPointerLock && document.exitPointerLock(); }

  const nowSight = !!(inp.right && active);
  if (nowSight !== sight) { sight = nowSight; R.setSightMode(sight); }

  const cam = R.updateCamera(world.player, aimYaw, aimPitch, camDist, sight, castBack);

  // 화면 가운데가 가리키는 곳 = 포탑이 노릴 곳 (Shift 누르면 포탑 고정)
  if (!inp.freeLook || !aimPoint) {
    const hit = castRay(world, cam.pos, cam.dir, 600, world.player.id);
    aimPoint = hit ? hit.point : [cam.pos[0] + cam.dir[0] * 600, cam.pos[1] + cam.dir[1] * 600, cam.pos[2] + cam.dir[2] * 600];
    const p = world.player;
    aimDist = hit ? Math.hypot(aimPoint[0] - p.x, aimPoint[2] - p.z) : null;
  }

  if (active) {
    const simIn = {
      forward: inp.forward, turn: inp.turn, aimPoint,
      fire: inp.left, mg: inp.mg, ammoSelect: pendingAmmo,
    };
    if (world.hitstop > 0) {
      world.hitstop -= dt;            // 명중 순간 잠깐 멈춤 (화면은 계속)
    } else {
      acc += dt;
      while (acc >= DT) {
        stepWorld(world, simIn, DT);
        simIn.ammoSelect = pendingAmmo = null;
        acc -= DT;
        if (world.hitstop > 0) { acc = 0; break; }
      }
    }
  }

  for (const ev of world.events) { R.onEvent(ev); ui.onEvent(ev); }
  world.events.length = 0;

  R.sync(dt);
  R.render();
  const pred = predictImpact(world, world.player);
  ui.update(dt, R.camera, aimYaw, pred, aimDist, sight);

  stats.frames++;
  requestAnimationFrame(frame);
}

function blankInput() {
  return { dx: 0, dy: 0, wheel: 0, left: false, right: false, forward: 0, turn: 0, mg: false, freeLook: false, ammoSelect: null, help: false };
}

const stats = { frames: 0 };
// 개발·검수용 손잡이
window.__IB = {
  world, R, stats,
  setInput(v) { testInput = v; },
  info() { return { calls: R.renderer.info.render.calls, triangles: R.renderer.info.render.triangles, particles: R.fx.count }; },
};
if (TEST) { overlay.classList.remove('show'); started = true; }

requestAnimationFrame(frame);
