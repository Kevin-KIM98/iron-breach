// 게임 시작점: 고정 타임스텝 루프 (시뮬레이션 60Hz, 화면은 가능한 만큼)
import { CONFIG } from './config.js';
import { DEG, clamp } from './sim/math.js';
import { createWorld, stepWorld, castRay, predictImpact } from './sim/world.js';
import { createRenderer } from './render.js';
import { createInput, IS_TOUCH } from './input.js';
import { createUI } from './ui.js';
import { canShop, buy, swapTank } from './sim/shop.js';
import { createAudio } from './audio.js';
import { createFpsMeter, fpsLine } from './fpsmeter.js';
import { createGuard } from './guard.js';

const params = new URLSearchParams(location.search);
const TEST = params.has('test');
const MODE = location.hash === '#range' ? 'range' : 'waves';
const $ = (id) => document.getElementById(id);
const overlay = $('overlay'), result = $('result');

// 해금한 탱크와 마지막에 탄 탱크는 이 기기에 저장해 다음 판에도 고를 수 있게 한다
const SAVE_KEY = 'ironbreach.save.v1';
function loadSave() {
  try {
    const s = JSON.parse(localStorage.getItem(SAVE_KEY) || '{}');
    return { unlocked: Array.isArray(s.unlocked) ? s.unlocked.filter((k) => typeof k === 'string') : [], tank: typeof s.tank === 'string' ? s.tank : 'medium' };
  } catch (e) { return { unlocked: [], tank: 'medium' }; }
}
function storeSave() {
  try { localStorage.setItem(SAVE_KEY, JSON.stringify({ unlocked: world.unlocked, tank: world.tankKey })); } catch (e) { /* 저장 불가(사생활 보호 모드 등) — 무시 */ }
}

// 소리: 켬/끔은 이 기기에 저장한다. 브라우저 규칙상 첫 터치·클릭·키 입력 뒤에야 소리가 난다
const MUTE_KEY = 'ironbreach.mute';
let muted = false;
try { muted = localStorage.getItem(MUTE_KEY) === '1'; } catch (e) { /* 저장 불가 — 무시 */ }
const audio = createAudio({ muted });
for (const type of ['pointerdown', 'keydown', 'touchend']) addEventListener(type, () => audio.unlock(), { passive: true });
function setMuted(m) {
  muted = m;
  audio.setMuted(m);
  try { localStorage.setItem(MUTE_KEY, m ? '1' : '0'); } catch (e) { /* 무시 */ }
  $('soundBtn').textContent = m ? '🔇 소리 꺼짐 — 눌러서 켜기' : '🔊 소리 켜짐 — 눌러서 끄기';
  $('tMute').textContent = m ? '🔇' : '🔊';
  $('tMute').classList.toggle('on', m);
}

let world, R, ui, input;
try {
  const save = TEST && !params.has('save') ? { unlocked: [], tank: 'medium' } : loadSave();
  world = createWorld({ mode: MODE, seed: (Date.now() % 100000) + 1, unlocked: save.unlocked, tank: save.tank });
  R = createRenderer($('game'), world);
  ui = createUI(world, { onBuy: (key) => buy(world, key), onSwap: (key) => swapTank(world, key) });
} catch (e) {
  $('err').textContent = '3D 화면을 시작하지 못했습니다: ' + e.message;
  throw e;
}

// ── 시작 · 일시정지 · 모드 ──
let started = false;
const startBtn = MODE === 'waves' ? $('startWaves') : $('startRange');
const otherBtn = MODE === 'waves' ? $('startRange') : $('startWaves');
$('subText').textContent = MODE === 'waves' ? '폐허의 교차로 · 웨이브 서바이벌 (15웨이브)' : 'M1 사격장 · 조작과 사격 연습';
if (MODE === 'range') { $('startWaves').className = 'sec'; $('startRange').className = 'big'; $('startRange').after($('startWaves')); }
const go = (mode) => { location.hash = mode; location.reload(); };

input = createInput(R.renderer.domElement, (active) => {
  if (active) { started = true; document.body.classList.add('started'); overlay.classList.remove('show'); }
  else if (!TEST && world.state === 'playing' && !shopOpen) {
    overlay.classList.add('show');
    startBtn.textContent = '계속하기';
  }
});
startBtn.addEventListener('click', () => input.requestLock());
otherBtn.addEventListener('click', () => go(MODE === 'waves' ? 'range' : 'waves'));
R.renderer.domElement.addEventListener('click', () => { if (!input.locked && !TEST && !IS_TOUCH && world.state === 'playing' && started) input.requestLock(); });
$('nextWave').addEventListener('click', () => { pendingNext = true; });
setMuted(muted);
$('soundBtn').addEventListener('click', () => setMuted(!muted));
$('tMute').addEventListener('pointerdown', (e) => { e.preventDefault(); setMuted(!muted); });

// ── 정비소: 열어 둔 동안은 게임이 멈춘다 (조작 없음 · 정비 시간 멈춤) ──
function openShop() {
  if (shopOpen || !canShop(world)) return;
  shopOpen = true;
  document.body.classList.add('shop');
  input.clearHeld();
  ui.setShop(true);
  if (!IS_TOUCH && !TEST) input.release();        // PC: 마우스를 풀어 카드를 누를 수 있게
}
function closeShop(startNext = false) {
  if (!shopOpen) return;
  shopOpen = false;
  document.body.classList.remove('shop');
  ui.setShop(false);
  if (startNext) pendingNext = true;
  if (!IS_TOUCH && !TEST && world.state === 'playing') {
    input.requestLock();
    // 마우스 잠금이 안 걸렸으면 "계속하기" 화면을 보여 준다
    setTimeout(() => { if (!input.locked && !shopOpen && world.state === 'playing') { overlay.classList.add('show'); startBtn.textContent = '계속하기'; } }, 500);
  }
}
$('shopBtn').addEventListener('click', openShop);
$('shopClose').addEventListener('click', () => closeShop());
$('shopNext').addEventListener('click', () => closeShop(true));
$('again').addEventListener('click', () => location.reload());
$('toOther').textContent = MODE === 'waves' ? '사격장 연습' : '웨이브 서바이벌';
$('toOther').addEventListener('click', () => go(MODE === 'waves' ? 'range' : 'waves'));

// ── 결과 화면 ──
function showResult(won) {
  const s = world.stats, w = world.wave;
  $('resTitle').textContent = won ? '승리!' : '격파당했습니다';
  $('resTitle').className = won ? 'win' : '';
  const rows = [
    ['도달 웨이브', w ? `${w.n} / ${CONFIG.waves.max}` : '—'],
    ['격파', s.kills],
    ['명중률', s.shots ? `${Math.round(s.hits / s.shots * 100)}%` : '—'],
    ['도탄', s.ricochets],
    ['준 피해', s.damage],
    ['받은 피해', s.taken],
    ['스크랩', world.scrap],
    ['시간', `${Math.floor(world.time / 60)}분 ${Math.floor(world.time % 60)}초`],
  ];
  $('resStats').innerHTML = '';
  for (const [k, v] of rows) {
    const d = document.createElement('div');
    d.innerHTML = '<span></span><b></b>';
    d.firstChild.textContent = k; d.lastChild.textContent = v;
    $('resStats').appendChild(d);
  }
  result.classList.add('show');
  input.release();
  document.body.classList.remove('playing');
}

const DT = 1 / CONFIG.sim.hz;
let aimYaw = world.player.yaw, aimPitch = 3 * DEG, camDist = CONFIG.camera.dist;
let aimPoint = null, aimDist = null;
let pendingAmmo = null, pendingNext = false;
let acc = 0, last = performance.now();
let testInput = null;
let sight = false;
let shopOpen = false;
let endTimer = -1;

const castBack = (origin, dir, len) => castRay(world, origin, dir, len, world.player.id);

// 한 부분(화면·소리·HUD)에서 오류가 나도 조작과 게임 진행은 멈추지 않게 한다. 오류 내용은 화면 위쪽에 한 번 보여 준다 (폰에서 캡처해 알릴 수 있게)
const runErr = $('runErr');
const guard = createGuard((label, e) => {
  console.error('[IRON BREACH]', label, e);
  if (runErr) { runErr.textContent = `화면 오류(${label}): ${e && e.message} — 게임은 계속됩니다. 이 글을 캡처해 알려 주세요.`; runErr.classList.add('show'); }
});

function frame(now) {
  guard('진행', () => tick(now));
  requestAnimationFrame(frame);
}

function tick(now) {
  const rawDt = (now - last) / 1000;
  const dt = Math.min(0.1, rawDt);
  last = now;
  const inp = testInput ? { ...blankInput(), ...testInput, locked: true } : input.poll();
  if (inp.shop && started) { if (shopOpen) closeShop(); else openShop(); }
  else if (shopOpen && inp.esc) closeShop();
  else if (shopOpen && inp.nextWave) { inp.nextWave = false; closeShop(true); }
  if (shopOpen && !canShop(world)) closeShop();
  const active = inp.locked || TEST || shopOpen;

  if (inp.locked) {
    const sens = inp.right ? CONFIG.camera.sightSens : CONFIG.camera.sens;
    aimYaw -= inp.dx * sens;
    aimPitch = clamp(aimPitch - inp.dy * sens, CONFIG.camera.minPitch * DEG, CONFIG.camera.maxPitch * DEG);
    camDist = clamp(camDist + inp.wheel * 0.01, CONFIG.camera.minDist, CONFIG.camera.maxDist);
  }
  if (testInput && testInput.aimYaw != null) { aimYaw = testInput.aimYaw; aimPitch = testInput.aimPitch ?? aimPitch; }
  if (inp.ammoSelect) pendingAmmo = inp.ammoSelect === 'toggle' ? (world.player.ammo === 'AP' ? 'HE' : 'AP') : inp.ammoSelect;
  if (inp.nextWave) pendingNext = true;
  if (inp.help && !IS_TOUCH) input.release();
  if (inp.mute) { setMuted(!muted); ui.toast(muted ? '🔇 소리 끔 (M)' : '🔊 소리 켬 (M)'); }

  const nowSight = !!(inp.right && active && world.player.alive);
  if (nowSight !== sight) { sight = nowSight; R.setSightMode(sight); }

  const cam = R.updateCamera(world.player, aimYaw, aimPitch, camDist, sight, castBack);

  if (!inp.freeLook || !aimPoint) {
    const hit = castRay(world, cam.pos, cam.dir, 600, world.player.id);
    aimPoint = hit ? hit.point : [cam.pos[0] + cam.dir[0] * 600, cam.pos[1] + cam.dir[1] * 600, cam.pos[2] + cam.dir[2] * 600];
    const p = world.player;
    aimDist = hit ? Math.hypot(aimPoint[0] - p.x, aimPoint[2] - p.z) : null;
  }

  if (active || world.state !== 'playing') {
    const simIn = shopOpen ? { aimPoint, shopOpen: true } : {
      forward: inp.forward, turn: inp.turn, aimPoint,
      fire: inp.left, mg: inp.mg, ammoSelect: pendingAmmo, nextWave: pendingNext,
    };
    if (world.hitstop > 0) {
      world.hitstop -= dt;
    } else {
      acc += dt;
      while (acc >= DT) {
        stepWorld(world, simIn, DT);
        simIn.ammoSelect = pendingAmmo = null;
        simIn.nextWave = pendingNext = false;
        acc -= DT;
        if (world.hitstop > 0) { acc = 0; break; }
      }
    }
  }

  const ear = { x: world.player.x, z: world.player.z, yaw: aimYaw, playerId: world.player.id };
  for (const ev of world.events) {
    guard('연출', () => R.onEvent(ev)); guard('HUD', () => ui.onEvent(ev)); guard('소리', () => audio.onEvent(ev, ear));
    if (ev.type === 'gameOver') endTimer = ev.won ? 2.5 : 2.0;
    if (ev.type === 'unlock' || ev.type === 'tankSwap') storeSave();
  }
  world.events.length = 0;
  if (endTimer > 0) { endTimer -= dt; if (endTimer <= 0) showResult(world.state === 'won'); }

  guard('소리', () => audio.update(world, (inp.locked || TEST) && !shopOpen, !!inp.forward));
  guard('화면', () => R.sync(dt));
  guard('그리기', () => R.render());
  const pred = world.player.alive ? predictImpact(world, world.player) : null;
  guard('HUD', () => ui.update(dt, R.camera, aimYaw, pred, aimDist, sight));

  stats.frames++;
  if (fpsEl) {
    const m = fpsMeter.tick(rawDt);
    if (m) { const l = fpsLine(m, window.__IB.info(), CONFIG.perf); stats.fps = m.fps; fpsEl.textContent = l.text; fpsEl.classList.toggle('warn', l.warn); }
  }
}

function blankInput() {
  return { dx: 0, dy: 0, wheel: 0, left: false, right: false, forward: 0, turn: 0, mg: false, freeLook: false, ammoSelect: null, help: false, nextWave: false, shop: false, esc: false, mute: false };
}

const stats = { frames: 0, fps: null };
// 주소에 ?fps 를 붙이면 화면 아래에 프레임 수·그리기 호출·삼각형·파티클 수를 보여 준다 (폰 성능 확인용)
const fpsEl = params.has('fps') ? $('fps') : null;
const fpsMeter = createFpsMeter(CONFIG.perf.fpsInterval);
if (fpsEl) fpsEl.classList.add('show');
window.__IB = {
  world, R, stats, audio, guard,
  setInput(v) { testInput = v; },
  openShop, closeShop,
  get shopOpen() { return shopOpen; },
  info() { return { calls: R.renderer.info.render.calls, triangles: R.renderer.info.render.triangles, particles: R.fx.count }; },
};
if (TEST) { overlay.classList.remove('show'); started = true; document.body.classList.add('playing'); if (params.has('god')) world.godMode = true; }

requestAnimationFrame(frame);
