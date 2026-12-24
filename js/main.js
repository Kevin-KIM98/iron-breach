// 게임 시작점: 고정 타임스텝 루프 (시뮬레이션 60Hz, 화면은 가능한 만큼)
// 흐름: 미션 선택(시작 화면) → 배치 → 전투(위에서 내려다보며 부대를 지휘) → 결과
import { CONFIG } from './config.js';
import { DEG, clamp } from './sim/math.js';
import { createWorld, stepWorld } from './sim/world.js';
import { myUnits } from './sim/core.js';
import { createRenderer } from './render.js';
import { createInput } from './input.js';
import { createUI } from './ui.js';
import { createMissionUI } from './missionui.js';
import { createTactics } from './tactics.js';
import { canShop, buy, swapTank } from './sim/shop.js';
import { MISSION_COUNT, placeAlly, placeNext, clearDeploy, autoDeploy, startBattle, setOrder } from './sim/mission.js';
import { createAudio } from './audio.js';
import { createFpsMeter, fpsLine } from './fpsmeter.js';
import { createGuard } from './guard.js';
import { createWakeLock } from './wakelock.js';
import { createQuality } from './quality.js';

const params = new URLSearchParams(location.search);
const TEST = params.has('test');
const $ = (id) => document.getElementById(id);
const overlay = $('overlay');

// 이 기기에 저장: 스크랩 · 업그레이드 · 해금 · 미션별 별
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
      if (typeof s.assist === 'boolean') out.assist = s.assist;       // 예전 조준 보정 설정 (지금은 쓰지 않지만 지우지 않는다)
    }
  } catch (e) { /* 저장된 것이 없거나 읽을 수 없음 — 처음부터 */ }
  return out;
}
const KEEP = !TEST || params.has('save');      // ?test 에서는 저장 기록을 읽지도 쓰지도 않는다 (&save 를 붙이면 씀)
const save = KEEP ? loadSave() : blankSave();
function storeSave() {
  if (!KEEP) return;
  save.scrap = world.scrap; save.upgrades = world.upgrades; save.cmd = world.cmd;
  save.unlocked = world.unlocked; save.tank = world.tankKey;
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

// 전투 중에는 화면이 저절로 꺼지지 않게 한다 (일시정지·결과 화면에서는 풀어 준다)
const wake = createWakeLock();
let quality = null;      // 화질 조절기 (프레임이 떨어지면 화소 배율을 낮춘다)
const QL = CONFIG.look.quality;

const TC = CONFIG.tactics.camera;
// 카메라가 보는 곳: 화면 가운데의 땅 (x, z) · 거리. 처음(시작·배치 화면 뒤)에는 전장 전체를 멀리서
const cam = { x: 0, z: 0, dist: TC.maxDist };

let world, R, ui, mui, input, T;
try {
  world = createWorld({
    mode: 'mission', mission: missionN, seed: (Date.now() % 100000) + 1, tactical: true,
    unlocked: save.unlocked, tank: save.tank, upgrades: save.upgrades, cmd: save.cmd, scrap: save.scrap, best: save.stars[missionN - 1] || 0,
  });
  R = createRenderer($('game'), world);
  quality = createQuality(R.ratio);
  T = createTactics(world);
  ui = createUI(world, {
    onBuy: (key) => buy(world, key),
    onSwap: (key) => swapTank(world, key),
    onChip: (id) => { if (playing()) { T.toggle(id); T.mode = null; ui.hint(''); R.setSelection(T.selected); } },
    onMini: (x, z) => { cam.x = x; cam.z = z; clampCam(); },
    corners: () => {
      const r = R.renderer.domElement.getBoundingClientRect();
      const cs = [[r.left, r.top], [r.right, r.top], [r.right, r.bottom], [r.left, r.bottom]].map(([x, y]) => R.groundAt(x, y));
      return cs.every(Boolean) ? cs : null;
    },
  });
  mui = createMissionUI(world, save, {
    onMission: (n) => go(`m${n}`),
    onPlace: (i, type) => placeAlly(world, i, type),
    onPick: (type) => placeNext(world, type),
    onAuto: () => { if (autoDeploy(world)) { mui.refresh(); mui.say('추천 배치로 놓았습니다', 'good'); } else mui.say('놓을 수 있는 부대가 없습니다'); },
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

function clampCam() {
  const H = world.half + 10;
  cam.x = clamp(cam.x, -H, H); cam.z = clamp(cam.z, -H, H);
  cam.dist = clamp(cam.dist, TC.minDist, TC.maxDist);
}
// 내 부대가 화면 아래쪽에 오게 본다 (위쪽 = 적 쪽이 넓게 보이게)
function focusUnits() {
  const us = myUnits(world);
  if (!us.length) return;
  cam.dist = TC.dist;
  cam.x = us.reduce((a, u) => a + u.x, 0) / us.length;
  cam.z = Math.min(...us.map((u) => u.z)) + cam.dist * TC.lead;       // 맨 뒤 부대가 명령 버튼에 가리지 않게
  clampCam();
}

// ── 시작 · 일시정지 ──
let paused = false, shopOpen = false, warnedEmpty = false, endTimer = -1;
const inBattle = () => M.phase === 'battle';
const playing = () => inBattle() && !paused && world.state === 'playing';      // 명령을 내릴 수 있는 상태인가
const startBtn = $('startBtn');
const go = (hash) => { location.hash = hash; location.reload(); };
function setPlaying(on) {
  paused = !on;
  document.body.classList.toggle('playing', on);
  overlay.classList.toggle('show', !on);
  if (!on) startBtn.textContent = '계속하기';
}
// 배치를 마치고 전투 시작: 모든 부대를 골라 둔다 (바로 땅을 눌러 움직일 수 있게)
function beginBattle() {
  if (M.phase !== 'deploy') return;
  if (!world.allies.length && !warnedEmpty) { warnedEmpty = true; mui.say('부대를 하나도 놓지 않았습니다 — 지휘 전차만으로 시작하려면 한 번 더 누르세요'); return; }
  if (!startBattle(world)) return;
  closeShop();
  mui.closeDeploy();
  document.body.classList.add('started', 'battle');
  T.selectAll(); R.setSelection(T.selected);
  focusUnits();
  setPlaying(true);
  ui.hint(M.kind === 'ambush'
    ? '숲에 숨어 기다리다 적 행렬이 오면 쏩니다 · 부대를 누르면 고르기 · 땅을 누르면 이동 · 화면을 끌면 전장 이동'
    : '부대를 누르면 고르기 · 땅을 누르면 이동 · 빨간 세모(적)를 누르면 공격 · 화면을 끌면 전장 이동 · 두 손가락으로 확대', 9);
}
// 배치 화면: 처음 열 때 아무도 없으면 추천 배치로 채워 둔다 (그대로 시작해도 되고, 눌러서 바꿔도 된다)
let deploySeen = false;
function openDeploy() {
  overlay.classList.remove('show');
  if (!deploySeen && M.phase === 'deploy' && !world.allies.length) autoDeploy(world);
  mui.openDeploy();
  if (!deploySeen && world.allies.length) mui.say('추천 배치로 놓았습니다 — 바꾸려면 지도의 부대를 누르세요', 'good');
  deploySeen = true;
}
startBtn.addEventListener('click', () => { if (inBattle()) setPlaying(true); else openDeploy(); });
$('startShop').addEventListener('click', () => openShop());
$('quitBtn').addEventListener('click', () => location.reload());
setMuted(muted);
$('soundBtn').addEventListener('click', () => setMuted(!muted));
$('tMute').addEventListener('pointerdown', (e) => { e.preventDefault(); setMuted(!muted); });
$('tPause').addEventListener('pointerdown', (e) => { e.preventDefault(); if (playing()) setPlaying(false); });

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
  mui.showResult(unlocks);
  document.body.classList.remove('playing');
}

// ── 지휘: 버튼(아래) · 전장 누르기 ──
const HINT = { recon: '◉ 정찰 드론을 보낼 곳을 누르세요 (버튼을 다시 누르면 취소)', strike: '✹ 자폭 드론 편대를 보낼 곳을 누르세요 (버튼을 다시 누르면 취소)' };
function command(kind) {
  if (!playing()) return;
  if (kind === 'order') { setOrder(world, M.order === 'advance' ? 'hold' : 'advance'); return; }     // 검수용: 전군 돌격 ↔ 정지
  T.command(kind);
  R.setSelection(T.selected);
  ui.hint(T.mode ? HINT[T.mode] : '');
}
// 전장의 땅 (x, z) 를 눌렀다. px = 그 자리에서 화면 1px 이 몇 m 인가 (손가락이 가리는 만큼 넉넉하게 고른다)
function tapGround(point, px = 0.15) {
  if (!playing()) return null;
  const P = CONFIG.tactics.pick;
  const r = T.tap(point, P.unit * px, P.enemy * px);
  R.setSelection(T.selected);
  ui.hint('');
  if (r.type === 'none' && r.why === 'noSelection') ui.toast('먼저 부대를 누르거나 ◎ 전체 선택을 누르세요');
  return r;
}
for (const b of document.querySelectorAll('#cmdBtns button')) {
  b.addEventListener('pointerdown', (e) => {
    e.preventDefault();
    command(b.dataset.cmd);
    b.classList.add('tap'); setTimeout(() => b.classList.remove('tap'), 140);
  });
}

let grab = null;       // 끌기 시작할 때 손가락 밑에 있던 땅: 끄는 동안 그 땅이 손가락을 따라온다
const KEY_CMD = { Digit1: 'all', Digit2: 'advance', Digit3: 'stop', Digit4: 'recon', Digit5: 'strike' };
input = createInput(R.renderer.domElement, {
  wheel: TC.wheel,
  onTap(x, y) {
    const g = R.groundAt(x, y), g2 = R.groundAt(x + 20, y);
    tapGround(g, g && g2 ? Math.hypot(g2[0] - g[0], g2[2] - g[2]) / 20 : 0.15);
  },
  onDragStart(x, y) { grab = playing() ? R.groundAt(x, y) : null; },
  onDrag(x, y) {
    if (!grab) return;
    const g = R.groundAt(x, y);
    if (!g) return;
    cam.x += grab[0] - g[0]; cam.z += grab[2] - g[2];
    clampCam();
    R.updateTactical(cam);         // 같은 프레임에 끌기가 또 와도 어긋나지 않게 바로 반영
  },
  onDragEnd() { grab = null; },
  onZoom(k) { if (!playing()) return; cam.dist *= k; clampCam(); R.updateTactical(cam); },
  onKey(code) {
    if (code === 'KeyM') { setMuted(!muted); ui.toast(muted ? '🔇 소리 끔 (M)' : '🔊 소리 켬 (M)'); }
    else if (code === 'Escape' || code === 'KeyP') {
      if (shopOpen) closeShop();
      else if (playing()) setPlaying(false);
      else if (inBattle() && paused && world.state === 'playing') setPlaying(true);
    }
    else if (code === 'Enter' && mui.deployOpen && !shopOpen) beginBattle();
    else if (KEY_CMD[code]) command(KEY_CMD[code]);
  },
});

// 한 부분(화면·소리·HUD)에서 오류가 나도 조작과 게임 진행은 멈추지 않게 한다. 오류 내용은 화면 위쪽에 한 번 보여 준다 (폰에서 캡처해 알릴 수 있게)
const runErr = $('runErr');
const guard = createGuard((label, e) => {
  console.error('[IRON BREACH]', label, e);
  if (runErr) { runErr.textContent = `화면 오류(${label}): ${e && e.message} — 게임은 계속됩니다. 이 글을 캡처해 알려 주세요.`; runErr.classList.add('show'); }
});

const DT = 1 / CONFIG.sim.hz;
let acc = 0, last = performance.now();

function frame(now) {
  guard('진행', () => tick(now));
  requestAnimationFrame(frame);
}

function tick(now) {
  const rawDt = (now - last) / 1000;
  const dt = Math.min(0.1, rawDt);
  last = now;
  if (shopOpen && !canShop(world)) closeShop();
  wake.set(playing());

  // 키보드로 전장 이동 · 확대 (화면 오른쪽 = −x, 화면 위 = +z)
  const k = input.poll();
  if (playing() && (k.panX || k.panY || k.zoom)) {
    const sp = TC.panKey * cam.dist * dt;
    cam.x -= k.panX * sp; cam.z -= k.panY * sp / Math.sin(TC.pitch * DEG);
    cam.dist *= 1 + k.zoom * dt;
    clampCam();
  }
  guard('화면', () => R.updateTactical(cam));

  // 전투 중(멈추지 않았을 때)과 끝난 뒤(잔해·연기)에만 시간이 흐른다
  if ((inBattle() && !paused) || world.state !== 'playing') {
    acc += dt;
    while (acc >= DT) { stepWorld(world, {}, DT); acc -= DT; }
  }
  T.prune();
  guard('화면', () => R.setSelection(T.selected));

  // 소리는 화면이 보는 곳을 기준으로 (멀리 내려다보므로 거리를 줄여서 듣는다)
  const ear = { x: cam.x, z: cam.z, yaw: 0, playerId: world.player.id, tactical: true, distMul: CONFIG.audio.tacticalDist };
  for (const ev of world.events) {
    guard('연출', () => R.onEvent(ev)); guard('HUD', () => ui.onEvent(ev)); guard('배치', () => mui.onEvent(ev)); guard('소리', () => audio.onEvent(ev, ear));
    if (ev.type === 'unlock') unlocks.push(ev.tank);
    if (ev.type === 'gameOver') {
      endTimer = ev.won ? 3.0 : 2.5;
      if (ev.won) save.stars[M.n - 1] = Math.max(save.stars[M.n - 1] || 0, ev.stars);
      storeSave();                       // 보상·스크랩·별은 이기든 지든 여기서 저장된다
    }
    if (ev.type === 'unlock' || ev.type === 'tankSwap' || ev.type === 'bought') storeSave();
  }
  world.events.length = 0;
  if (endTimer > 0) { endTimer -= dt; if (endTimer <= 0) showResult(); }

  guard('소리', () => audio.update(world, playing() && !shopOpen, false));
  guard('화면', () => R.sync(dt));
  guard('그리기', () => R.render());
  guard('HUD', () => ui.update(dt, R.camera, T));
  // 화질: 전투 중 프레임이 떨어지면 화소 배율을 낮춘다 (멈춘 화면에서는 재지 않는다)
  if (playing()) guard('화질', () => {
    const r = quality.sample(rawDt);
    if (!r) return;
    R.setRatio(r);
    if (QL.reliefOffAtMin && r <= QL.min) R.setRelief(false);      // 가장 낮은 화질까지 내려갔으면 요철 효과도 끈다
  });

  stats.frames++;
  if (fpsEl) {
    const m = fpsMeter.tick(rawDt);
    if (m) { const l = fpsLine(m, window.__IB.info(), CONFIG.perf); stats.fps = m.fps; fpsEl.textContent = l.text; fpsEl.classList.toggle('warn', l.warn); }
  }
}

const stats = { frames: 0, fps: null };
// 주소에 ?fps 를 붙이면 화면 아래에 프레임 수·그리기 호출·삼각형·파티클 수를 보여 준다 (폰 성능 확인용)
const fpsEl = params.has('fps') ? $('fps') : null;
const fpsMeter = createFpsMeter(CONFIG.perf.fpsInterval);
if (fpsEl) fpsEl.classList.add('show');
// 화면 검수용 손잡이
window.__IB = {
  world, R, T, cam, stats, audio, guard, save, wake, get quality() { return quality; },
  openShop, closeShop, beginBattle, showResult, openDeploy,
  command,                                             // 'all' | 'advance' | 'stop' | 'recon' | 'strike' (버튼과 같다) · 'order' = 전군 돌격 ↔ 정지
  tap(x, z) { return tapGround([x, 0, z]); },          // 전장의 땅 (x, z) 를 누른 것과 같다
  look(x, z, dist) { cam.x = x; cam.z = z; if (dist) cam.dist = dist; clampCam(); },
  setInput() { /* 직접 조종은 없앴다 (전술 지휘) — 예전 검수 스크립트가 불러도 오류가 나지 않게 남겨 둔다 */ },
  get shopOpen() { return shopOpen; },
  info() { return { calls: R.renderer.info.render.calls, triangles: R.renderer.info.render.triangles, particles: R.fx.count }; },
};
// 화면 검수(?test): 시작 화면 없이 추천 배치로 전투까지 바로 시작한다 (&menu = 시작 화면에서 멈춤, &deploy = 배치 화면에서 멈춤, &god = 내 부대 무적)
if (TEST) {
  if (params.has('god')) world.godMode = true;
  if (params.has('menu')) { /* 시작 화면 그대로 */ }
  else if (params.has('deploy')) openDeploy();
  else { autoDeploy(world); warnedEmpty = true; beginBattle(); }
}

requestAnimationFrame(frame);
