// 게임 시작점: 고정 타임스텝 루프 (시뮬레이션 60Hz, 화면은 가능한 만큼)
// 흐름: 미션 선택(시작 화면) → 배치 → 전투·지휘 → 결과. 사격장은 바로 시작
import { CONFIG } from './config.js';
import { DEG, clamp } from './sim/math.js';
import { createWorld, stepWorld, castRay, predictImpact } from './sim/world.js';
import { createRenderer } from './render.js';
import { createInput, IS_TOUCH } from './input.js';
import { createUI } from './ui.js';
import { createMissionUI } from './missionui.js';
import { canShop, buy, swapTank } from './sim/shop.js';
import { MISSION_COUNT, placeAlly, placeNext, clearDeploy, autoDeploy, startBattle, toggleOrder, callFocus, callSupport } from './sim/mission.js';
import { assistAim, leadHint, nearestToAim } from './sim/aim.js';
import { createAudio } from './audio.js';
import { createFpsMeter, fpsLine } from './fpsmeter.js';
import { createGuard } from './guard.js';

const params = new URLSearchParams(location.search);
const TEST = params.has('test');
const MODE = location.hash === '#range' ? 'range' : 'mission';
const $ = (id) => document.getElementById(id);
const overlay = $('overlay'), result = $('result');

// 이 기기에 저장: 스크랩 · 업그레이드 · 해금 · 미션별 별 · 조준 보정 켬/끔
const SAVE_KEY = 'ironbreach.save.v2', OLD_KEY = 'ironbreach.save.v1';
const blankSave = () => ({ scrap: 0, upgrades: null, cmd: null, unlocked: [], tank: 'medium', stars: [], assist: null });
function loadSave() {
  const out = blankSave();
  try {
    const raw = localStorage.getItem(SAVE_KEY);
    const s = JSON.parse(raw || localStorage.getItem(OLD_KEY) || '{}');      // 예전(웨이브 방식) 기록에서는 해금한 탱크만 이어받는다
    if (Array.isArray(s.unlocked)) out.unlocked = s.unlocked.filter((k) => typeof k === 'string');
    if (typeof s.tank === 'string') out.tank = s.tank;
    if (raw) {
      if (Number.isFinite(s.scrap)) out.scrap = Math.max(0, Math.floor(s.scrap));
      if (s.upgrades && typeof s.upgrades === 'object') out.upgrades = s.upgrades;
      if (s.cmd && typeof s.cmd === 'object') out.cmd = s.cmd;
      if (Array.isArray(s.stars)) out.stars = s.stars.map((v) => clamp(Math.floor(+v) || 0, 0, 3));
      if (typeof s.assist === 'boolean') out.assist = s.assist;
    }
  } catch (e) { /* 저장된 것이 없거나 읽을 수 없음 — 처음부터 */ }
  return out;
}
const KEEP = !TEST || params.has('save');      // ?test 에서는 저장 기록을 읽지도 쓰지도 않는다 (&save 를 붙이면 씀)
const save = KEEP ? loadSave() : blankSave();
function storeSave() {
  if (!KEEP) return;
  if (MODE === 'mission') {
    save.scrap = world.scrap; save.upgrades = world.upgrades; save.cmd = world.cmd;
    save.unlocked = world.unlocked; save.tank = world.tankKey;
  }
  try { localStorage.setItem(SAVE_KEY, JSON.stringify(save)); } catch (e) { /* 저장 불가(사생활 보호 모드 등) — 무시 */ }
}
// 고른 미션: 주소 끝의 #m2 처럼. 없으면 아직 못 깬 첫 미션 (앞 미션을 못 깼으면 열리지 않는다)
const nextMission = () => { for (let n = 1; n <= MISSION_COUNT; n++) if (!(save.stars[n - 1] > 0)) return n; return MISSION_COUNT; };
const asked = /^#m(\d+)$/.exec(location.hash);
let missionN = asked ? clamp(+asked[1], 1, MISSION_COUNT) : nextMission();
if (!TEST && missionN > 1 && !(save.stars[missionN - 2] > 0)) missionN = nextMission();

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
  $('soundBtn').textContent = m ? '🔇 소리 꺼짐' : '🔊 소리 켜짐';
  $('tMute').textContent = m ? '🔇' : '🔊';
  $('tMute').classList.toggle('on', m);
}
// 조준 보정: 폰은 기본 켬, PC 는 기본 끔
let assistOn = save.assist ?? IS_TOUCH;
function setAssist(on, keep = true) {
  assistOn = on;
  $('assistBtn').textContent = on ? '🎯 조준 보정 켜짐' : '🎯 조준 보정 꺼짐';
  if (keep) { save.assist = on; storeSave(); }
}

let world, R, ui, mui, input;
try {
  world = createWorld({
    mode: MODE, mission: missionN, seed: (Date.now() % 100000) + 1,
    unlocked: save.unlocked, tank: save.tank, upgrades: save.upgrades, cmd: save.cmd, scrap: save.scrap, best: save.stars[missionN - 1] || 0,
  });
  R = createRenderer($('game'), world);
  ui = createUI(world, { onBuy: (key) => buy(world, key), onSwap: (key) => swapTank(world, key) });
  mui = createMissionUI(world, save, {
    onMission: (n) => go(`m${n}`),
    onPlace: (i, type) => placeAlly(world, i, type),
    onPick: (type) => placeNext(world, type),
    onAuto: () => { if (autoDeploy(world)) { mui.refresh(); mui.say('추천 배치로 놓았습니다', 'good'); } else mui.say('놓을 수 있는 아군이 없습니다'); },
    onClear: () => { clearDeploy(world); mui.refresh(); },
    onStart: () => beginBattle(),
    onShop: () => openShop(),
    onBack: () => { mui.closeDeploy(); overlay.classList.add('show'); },
  });
} catch (e) {
  $('err').textContent = '3D 화면을 시작하지 못했습니다: ' + e.message;
  throw e;
}
const M = world.mission;

// ── 시작 · 일시정지 · 모드 ──
let battle = MODE === 'range' ? false : M.phase === 'battle';     // 조종할 수 있는 상태인가 (사격장은 시작을 누른 뒤)
let warnedEmpty = false;
const startBtn = $('startBtn');
const go = (hash) => { location.hash = hash; location.reload(); };
if (MODE === 'range') {
  $('subText').textContent = '사격장 · 조작과 사격 연습';
  startBtn.textContent = '사격장 시작';
  $('startRange').textContent = '미션으로 돌아가기';
  $('startShop').style.display = 'none';
}
function pauseScreen() {
  overlay.classList.add('show');
  startBtn.textContent = '계속하기';
}
function enterPlay() {
  battle = true;
  document.body.classList.add('started');
  if (MODE === 'mission') document.body.classList.add('battle');
  overlay.classList.remove('show');
  input.requestLock();
  if (!IS_TOUCH && !TEST) setTimeout(() => { if (!input.locked && !shopOpen && world.state === 'playing') pauseScreen(); }, 600);   // 마우스 잠금이 안 걸렸으면 「계속하기」
}
// 배치를 마치고 전투 시작
function beginBattle() {
  if (MODE !== 'mission' || M.phase !== 'deploy') return;
  if (!world.allies.length && !warnedEmpty) { warnedEmpty = true; mui.say('아군을 하나도 놓지 않았습니다 — 그대로 시작하려면 한 번 더 누르세요'); return; }
  if (!startBattle(world)) return;
  closeShop();
  mui.closeDeploy();
  enterPlay();
}

input = createInput(R.renderer.domElement, (active) => {
  if (active) overlay.classList.remove('show');
  else if (!TEST && battle && world.state === 'playing' && !shopOpen) pauseScreen();
});
// 배치 화면: 처음 열 때 아무도 없으면 추천 배치로 채워 둔다 (그대로 시작해도 되고, 눌러서 바꿔도 된다)
let deploySeen = false;
function openDeploy() {
  overlay.classList.remove('show');
  if (!deploySeen && MODE === 'mission' && M.phase === 'deploy' && !world.allies.length) autoDeploy(world);
  mui.openDeploy();
  if (!deploySeen && world.allies.length) mui.say('추천 배치로 놓았습니다 — 바꾸려면 지도의 아군을 누르세요', 'good');
  deploySeen = true;
}
startBtn.addEventListener('click', () => {
  if (MODE === 'range' || battle) enterPlay();
  else openDeploy();
});
$('startRange').addEventListener('click', () => go(MODE === 'range' ? `m${missionN}` : 'range'));
$('startShop').addEventListener('click', () => openShop());
$('quitBtn').addEventListener('click', () => location.reload());
$('assistBtn').addEventListener('click', () => setAssist(!assistOn));
R.renderer.domElement.addEventListener('click', () => { if (!input.locked && !TEST && !IS_TOUCH && world.state === 'playing' && battle) input.requestLock(); });
setMuted(muted);
setAssist(assistOn, false);
$('soundBtn').addEventListener('click', () => setMuted(!muted));
$('tMute').addEventListener('pointerdown', (e) => { e.preventDefault(); setMuted(!muted); });

// ── 정비소: 미션을 시작하기 전(시작 화면 · 배치 화면)에만 연다 ──
function openShop() {
  if (shopOpen || !canShop(world)) return;
  shopOpen = true;
  document.body.classList.add('shop');
  ui.setShop(true);
}
function closeShop() {
  if (!shopOpen) return;
  shopOpen = false;
  document.body.classList.remove('shop');
  ui.setShop(false);
  mui.refresh();
}
$('shopClose').addEventListener('click', () => closeShop());
$('again').addEventListener('click', () => location.reload());
$('resNext').addEventListener('click', () => go(`m${Math.min(MISSION_COUNT, missionN + 1)}`));

// ── 결과 화면 ──
const unlocks = [];
function showResult() {
  if (MODE === 'mission') mui.showResult(unlocks);
  else {
    $('resTitle').textContent = world.state === 'won' ? '승리!' : '격파당했습니다';
    $('resStars').textContent = ''; $('resSub').textContent = ''; $('resStats').innerHTML = '';
    $('resNext').style.display = 'none'; $('again').className = 'big'; $('again').textContent = '다시 하기';
    result.classList.add('show');
  }
  input.release();
  document.body.classList.remove('playing');
}

const DT = 1 / CONFIG.sim.hz;
let aimYaw = world.player.yaw, aimPitch = 3 * DEG, camDist = CONFIG.camera.dist;
let aimPoint = null, aimDist = null, groundPoint = null;
const aimInfo = { lead: null, lock: null };
let pendingAmmo = null;
let acc = 0, last = performance.now();
let testInput = null;
let sight = false;
let shopOpen = false;
let endTimer = -1;
let lastCam = null;

const castBack = (origin, dir, len) => castRay(world, origin, dir, len, world.player.id);

// 지휘 · 드론: 조준선 근처에 적이 있으면 그 적, 없으면 조준한 땅
function command(kind, cam) {
  if (MODE !== 'mission' || M.phase !== 'battle') return;
  if (kind === 'order') { toggleOrder(world); return; }
  const near = cam ? nearestToAim(world, cam.pos, cam.dir, CONFIG.aim.leadShow, false) : null;
  const point = near && near.target.kind !== 'target' ? [near.target.x, 0, near.target.z] : groundPoint;
  if (kind === 'focus') callFocus(world, point);
  else callSupport(world, kind, point);
}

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
  if (inp.shop && !battle) { if (shopOpen) closeShop(); else openShop(); }
  else if (shopOpen && inp.esc) closeShop();
  if (shopOpen && !canShop(world)) closeShop();
  if (inp.enter && mui.deployOpen && !shopOpen) beginBattle();
  const active = (inp.locked || TEST) && battle;

  if (inp.locked) {
    const sens = inp.right ? CONFIG.camera.sightSens : CONFIG.camera.sens;
    aimYaw -= inp.dx * sens;
    aimPitch = clamp(aimPitch - inp.dy * sens, CONFIG.camera.minPitch * DEG, CONFIG.camera.maxPitch * DEG);
    camDist = clamp(camDist + inp.wheel * 0.01, CONFIG.camera.minDist, CONFIG.camera.maxDist);
  }
  if (testInput && testInput.aimYaw != null) { aimYaw = testInput.aimYaw; aimPitch = testInput.aimPitch ?? aimPitch; }
  if (inp.ammoSelect) pendingAmmo = inp.ammoSelect === 'toggle' ? (world.player.ammo === 'AP' ? 'HE' : 'AP') : inp.ammoSelect;
  if (inp.help && !IS_TOUCH) input.release();
  if (inp.mute) { setMuted(!muted); ui.toast(muted ? '🔇 소리 끔 (M)' : '🔊 소리 켬 (M)'); }

  const nowSight = !!(inp.right && active && world.player.alive);
  if (nowSight !== sight) { sight = nowSight; R.setSightMode(sight); }

  const cam = lastCam = R.updateCamera(world.player, aimYaw, aimPitch, camDist, sight, castBack);

  if (!inp.freeLook || !aimPoint) {
    // 조준선은 아군을 통과한다 (내 포탄도 아군을 맞히지 않는다)
    const hit = castRay(world, cam.pos, cam.dir, 600, world.player.id, 'player');
    groundPoint = hit ? hit.point : null;
    aimPoint = hit ? hit.point : [cam.pos[0] + cam.dir[0] * 600, cam.pos[1] + cam.dir[1] * 600, cam.pos[2] + cam.dir[2] * 600];
    // 조준 도움: 예측 지점 표시(늘) · 조준 보정(켰을 때 — 조준선 근처 적의 예측 지점을 대신 겨눈다)
    const A = CONFIG.aim, deg = assistOn ? (IS_TOUCH ? A.assistTouch : A.assistPc) * (sight ? A.sightMul : 1) : 0;
    aimInfo.lock = deg > 0 ? assistAim(world, cam.pos, cam.dir, deg) : null;
    aimInfo.lead = aimInfo.lock ? null : leadHint(world, cam.pos, cam.dir);
    if (aimInfo.lock) aimPoint = aimInfo.lock.point;
    const p = world.player;
    aimDist = hit || aimInfo.lock ? Math.hypot(aimPoint[0] - p.x, aimPoint[2] - p.z) : null;
  }
  if (inp.cmd && active) command(inp.cmd, cam);

  // 내가 격파한 직후에는 잠깐 느리게 흐른다 (타격감)
  let flow = 1;
  if (world.slowmo > 0) { world.slowmo = Math.max(0, world.slowmo - dt); flow = CONFIG.feel.killSlow.scale; }
  if (active || world.state !== 'playing') {
    const simIn = { forward: inp.forward, turn: inp.turn, aimPoint, fire: inp.left, mg: inp.mg, ammoSelect: pendingAmmo };
    if (world.hitstop > 0) {
      world.hitstop -= dt;
    } else {
      acc += dt * flow;
      while (acc >= DT) {
        stepWorld(world, simIn, DT);
        simIn.ammoSelect = pendingAmmo = null;
        acc -= DT;
        if (world.hitstop > 0) { acc = 0; break; }
      }
    }
  }

  const ear = { x: world.player.x, z: world.player.z, yaw: aimYaw, playerId: world.player.id };
  for (const ev of world.events) {
    guard('연출', () => R.onEvent(ev)); guard('HUD', () => ui.onEvent(ev)); guard('배치', () => mui.onEvent(ev)); guard('소리', () => audio.onEvent(ev, ear));
    if (ev.type === 'unlock') unlocks.push(ev.tank);
    if (ev.type === 'gameOver') {
      endTimer = ev.won ? 2.5 : 2.0;
      if (ev.won && MODE === 'mission') save.stars[M.n - 1] = Math.max(save.stars[M.n - 1] || 0, ev.stars);
      storeSave();                       // 보상·주운 스크랩·별은 이기든 지든 여기서 저장된다
    }
    if (ev.type === 'unlock' || ev.type === 'tankSwap' || ev.type === 'bought') storeSave();
  }
  world.events.length = 0;
  if (endTimer > 0) { endTimer -= dt; if (endTimer <= 0) showResult(); }

  guard('소리', () => audio.update(world, active && !shopOpen, !!inp.forward));
  guard('화면', () => R.sync(dt * flow));
  guard('그리기', () => R.render());
  const pred = world.player.alive ? predictImpact(world, world.player) : null;
  guard('HUD', () => ui.update(dt, R.camera, aimYaw, pred, aimDist, sight, aimInfo));

  stats.frames++;
  if (fpsEl) {
    const m = fpsMeter.tick(rawDt);
    if (m) { const l = fpsLine(m, window.__IB.info(), CONFIG.perf); stats.fps = m.fps; fpsEl.textContent = l.text; fpsEl.classList.toggle('warn', l.warn); }
  }
}

function blankInput() {
  return { dx: 0, dy: 0, wheel: 0, left: false, right: false, forward: 0, turn: 0, mg: false, freeLook: false, ammoSelect: null, help: false, enter: false, cmd: null, shop: false, esc: false, mute: false };
}

const stats = { frames: 0, fps: null };
// 주소에 ?fps 를 붙이면 화면 아래에 프레임 수·그리기 호출·삼각형·파티클 수를 보여 준다 (폰 성능 확인용)
const fpsEl = params.has('fps') ? $('fps') : null;
const fpsMeter = createFpsMeter(CONFIG.perf.fpsInterval);
if (fpsEl) fpsEl.classList.add('show');
window.__IB = {
  world, R, stats, audio, guard, save,
  setInput(v) { testInput = v; },
  openShop, closeShop, beginBattle, showResult,
  openDeploy,
  command(kind) { command(kind, lastCam); },
  get shopOpen() { return shopOpen; },
  info() { return { calls: R.renderer.info.render.calls, triangles: R.renderer.info.render.triangles, particles: R.fx.count }; },
};
// 화면 검수(?test): 시작 화면 없이 바로. 미션은 추천 배치로 전투까지 시작한다 (&menu = 시작 화면에서 멈춤, &deploy = 배치 화면에서 멈춤)
if (TEST) {
  if (params.has('god')) world.godMode = true;
  if (params.has('menu')) { /* 시작 화면 그대로 */ }
  else if (MODE === 'mission' && params.has('deploy')) openDeploy();
  else {
    overlay.classList.remove('show');
    if (MODE === 'mission') { autoDeploy(world); startBattle(world); document.body.classList.add('battle'); }
    battle = true;
    document.body.classList.add('started', 'playing');
  }
}

requestAnimationFrame(frame);
