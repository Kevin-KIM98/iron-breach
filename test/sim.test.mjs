// M1 사격장 자동 검수 — 브라우저 없이 시뮬레이션만 돌려서 완료 기준을 확인한다
// 실행: node test/sim.test.mjs
import { CONFIG } from '../js/config.js';
import { DEG, solvePitch } from '../js/sim/math.js';
import { segmentBox, armorCheck } from '../js/sim/combat.js';
import {
  createWorld, stepWorld, turretPivot, muzzlePos, predictImpact, castRay, applyDamage, fireShell,
} from '../js/sim/world.js';
import { difficulty, spawnEnemy, spawnDrone, newAi, hasLOS, driveToward } from '../js/sim/ai.js';
import {
  deployAlly, undeployAlly, placeAlly, placeNext, clearDeploy, autoDeploy, deployPoints, deployUsed, startBattle, setOrder, toggleOrder, callFocus, callSupport,
  missionResult, enemiesLeft, MISSION_COUNT,
} from '../js/sim/mission.js';
import { missionLayout } from '../js/sim/map.js';
import { leadPoint, assistAim, leadHint } from '../js/sim/aim.js';
import { allyCfg, aimHeight } from '../js/sim/core.js';
import { aimTurretAt, damageDrone, dropScrap, tankBoxes, engineBox, spawnShell, moveTank } from '../js/sim/core.js';
import { buy, shopItem, shopItems, upgradeCost, canShop, swapTank, tankList } from '../js/sim/shop.js';
import { cuesFor, vibrateFor, distGain, CUES } from '../js/sfxmap.js';
import { RECIPES } from '../js/audio.js';
import { readFileSync, existsSync } from 'node:fs';
import { createFpsMeter, fpsLine } from '../js/fpsmeter.js';
import * as THREE from '../vendor/three/three.module.js';
import { makeVehicleMesh, addBossParts, makeDroneMesh } from '../js/models.js';
import { enemyCfg } from '../js/sim/core.js';
import { decodeModel, partBounds, modelFit, recolor } from '../js/modelformat.js';
import { statSync } from 'node:fs';

const DT = 1 / CONFIG.sim.hz;
let pass = 0, fail = 0;
function check(name, cond, info = '') {
  if (cond) { pass++; console.log('  ✔', name); }
  else { fail++; console.log('  ✘', name, info); }
}
// 한 방 격파(쉬운 난이도)를 잠깐 끄고 원래 피해 계산(면별 배수·업그레이드·치명타)을 확인할 때 쓴다
function rawDamage(fn) {
  const keep = CONFIG.oneShot.enabled;
  CONFIG.oneShot.enabled = false;
  try { return fn(); } finally { CONFIG.oneShot.enabled = keep; }
}
function run(world, input, seconds) {
  const n = Math.round(seconds / DT);
  for (let i = 0; i < n; i++) stepWorld(world, typeof input === 'function' ? input(i) : input, DT);
}
// 표적만 남기고 장애물 제거 (사격 판정 테스트용)
function clearRange(world, keepTargets = []) {
  world.walls = []; world.rocks = []; world.crates = [];
  world.targets = world.targets.filter((t, i) => keepTargets.includes(i));
}
// 표적 하나를 지정한 거리·방향에 세우고 차체 정중앙을 노려 쏜다
function shootAt(face, ammo = 'AP') {
  const w = createWorld();
  clearRange(w, [0]);
  const t = w.targets[0];
  t.x = 0; t.z = -50; // 플레이어(0,-90)에서 40m
  t.yaw = { front: Math.PI, side: Math.PI / 2, rear: 0 }[face];
  t.turretYaw = t.yaw;
  const p = w.player;
  if (ammo === 'HE') p.ammo = 'HE';
  const aim = [t.x, t.cfg.hull.y, t.z];
  run(w, { aimPoint: aim }, 2);          // 포탑 돌리기
  w.events = [];
  run(w, { aimPoint: aim, fire: true }, DT);
  run(w, { aimPoint: aim }, 1);
  return { w, t, hit: w.events.find(e => e.type === 'hit' && e.id === t.id), all: w.events };
}

console.log('\n[조작]');
{
  const w = createWorld();
  const p = w.player, z0 = p.z;
  run(w, { forward: 1 }, 2);
  check('W로 전진한다', p.z > z0 + 5, `z ${z0}→${p.z.toFixed(1)}`);
  const z1 = p.z;
  run(w, { forward: -1 }, 3);
  check('S로 후진한다', p.z < z1, `z ${z1.toFixed(1)}→${p.z.toFixed(1)}`);
  const w2 = createWorld(); const p2 = w2.player; const x0 = p2.x, zz = p2.z;
  run(w2, { turn: 1 }, 1);
  check('A/D로 제자리 회전한다 (위치 그대로)', Math.abs(p2.yaw - 50 * DEG) < 0.02 && Math.hypot(p2.x - x0, p2.z - zz) < 0.01, `yaw ${(p2.yaw / DEG).toFixed(1)}°`);
  check('최고 속도를 넘지 않는다', Math.abs(p.speed) <= CONFIG.tanks.medium.maxSpeed + 1e-6);
}
{
  const w = createWorld(); clearRange(w);
  const p = w.player;
  const piv = turretPivot(p);
  const aim = [piv[0] + 100, 0, piv[2]]; // 오른쪽 90°
  run(w, { aimPoint: aim }, 0.5);
  check('포탑이 정해진 속도(60°/초)로만 돈다', Math.abs(p.turretYaw / DEG - 30) < 1, `0.5초 후 ${(p.turretYaw / DEG).toFixed(1)}°`);
  run(w, { aimPoint: aim, turn: 1 }, 2);
  check('포탑 방향은 차체 회전과 무관하게 목표를 유지한다', Math.abs(p.turretYaw / DEG - 90) < 1, `${(p.turretYaw / DEG).toFixed(1)}°`);
}
{
  const w = createWorld(); clearRange(w);
  run(w, { aimPoint: [0, 0, 0], fire: true }, 1.5);
  check('장전 시간(2초) 전에는 다시 쏠 수 없다', w.stats.shots === 1, `1.5초 동안 발사 ${w.stats.shots}`);
  run(w, { aimPoint: [0, 0, 0], fire: true }, 1.0);
  check('장전이 끝나면 다시 쏜다', w.stats.shots === 2, `발사 ${w.stats.shots}`);
}
{
  const w = createWorld(); const p = w.player;
  p.heAmmo = 0;
  run(w, { ammoSelect: 'HE' }, DT);
  check('고폭탄이 0발이면 고폭탄으로 바뀌지 않는다', p.ammo === 'AP');
  p.heAmmo = 2;
  run(w, { ammoSelect: 'HE' }, DT);
  check('고폭탄이 있으면 2번 키로 바뀐다', p.ammo === 'HE');
  run(w, { ammoSelect: 'AP' }, DT);
  check('1번 키로 철갑탄으로 돌아온다', p.ammo === 'AP');
}

console.log('\n[전투]');
{
  const w = createWorld(); clearRange(w);
  const p = w.player;
  run(w, { aimPoint: [0, 0, 60] }, 1); // 150m 앞 바닥
  const m = muzzlePos(p);
  run(w, { aimPoint: [0, 0, 60], fire: true }, DT);
  const s = w.shells[0];
  const vy0 = s.vel[1];
  run(w, {}, 0.5);
  check('포탄이 날아가며 아래로 떨어진다(포물선)', s.vel[1] < vy0 - 4, `vy ${vy0.toFixed(1)}→${s.vel[1].toFixed(1)}`);
  check('먼 곳을 노리면 포신이 자동으로 들린다', p.gunPitch > 0.5 * DEG, `${(p.gunPitch / DEG).toFixed(2)}°`);
  void m;
}
{
  const f = shootAt('front'), sd = shootAt('side'), r = shootAt('rear');
  const D = CONFIG.tanks.medium.damage;
  check('정면 명중 피해 = 0.7배', f.hit && f.hit.face === 'front' && f.hit.dmg === Math.round(D * 0.7), JSON.stringify(f.hit));
  check('측면 명중 피해 = 1.0배', sd.hit && sd.hit.face === 'side' && sd.hit.dmg === D, JSON.stringify(sd.hit));
  check('후면 명중 피해 = 1.5배', r.hit && r.hit.face === 'rear' && r.hit.dmg === Math.round(D * 1.5), JSON.stringify(r.hit));
}
{
  // 도탄: 상자 정면을 75° 비스듬히 맞힘
  const box = { x: 0, y: 1, z: 0, yaw: 0, hw: 1.7, hh: 0.65, hl: 3.1 };
  const a = 75 * DEG;
  const p1 = [0.2, 1, 3.1]; // 정면 위 한 점
  const p0 = [p1[0] - Math.sin(a) * 5, 1, p1[2] + Math.cos(a) * 5];
  const pEnd = [p1[0] + Math.sin(a) * 0.5, 1, p1[2] - Math.cos(a) * 0.5];
  const h = segmentBox(p0, pEnd, box);
  const ap = h && armorCheck(h, 'AP');
  const he = h && armorCheck(h, 'HE');
  check('철갑탄이 70° 넘게 비스듬히 맞으면 도탄(피해 0)', ap && ap.face === 'front' && ap.ricochet && ap.mul === 0, JSON.stringify(ap));
  check('고폭탄은 도탄되지 않는다', he && !he.ricochet && he.mul > 0, JSON.stringify(he));
  const h2 = segmentBox([0.2, 1, 10], [0.2, 1, 2], box);
  check('수직으로 맞으면 도탄 없음', h2 && !armorCheck(h2, 'AP').ricochet);
}
{
  // 실제 비행 도탄: 스치는 각도로 쏘기
  const w = createWorld(); clearRange(w, [0]);
  const t = w.targets[0];
  t.x = 0; t.z = -50; t.yaw = Math.PI - 77 * DEG; t.turretYaw = t.yaw;
  // 정면 판의 한 점 (로컬 0.6, 3.1) → 월드
  const fx = Math.sin(t.yaw), fz = Math.cos(t.yaw), rx = Math.cos(t.yaw), rz = -Math.sin(t.yaw);
  const pt = [t.x + fx * 3.15 + rx * 0.3, t.cfg.hull.y, t.z + fz * 3.15 + rz * 0.3];
  run(w, { aimPoint: pt }, 2.5); w.events = [];
  run(w, { aimPoint: pt, fire: true }, DT); run(w, { aimPoint: pt }, 1);
  const ev = w.events.find(e => e.type === 'ricochet' || e.type === 'hit');
  check('실사격: 비스듬한 정면에 맞으면 "도탄" 이벤트', ev && ev.type === 'ricochet' && t.hp === t.maxHp, JSON.stringify(ev));
}
{
  // 격파 → 포탑 튐 → 재생성
  const w = createWorld(); clearRange(w, [0]);
  const t = w.targets[0]; t.x = 0; t.z = -50; t.yaw = 0; t.turretYaw = 0; // 후면 105 피해
  const aim = [0, t.cfg.hull.y, -50];
  run(w, { aimPoint: aim }, 2);
  run(w, { aimPoint: aim, fire: true }, 6.5); // 3발 = 315
  check('체력이 0이 되면 격파된다', !t.alive || w.stats.kills === 1, `hp ${t.hp}, kills ${w.stats.kills}`);
  check('격파 시 포탑이 위로 튄다', w.events.some(e => e.type === 'destroyed'));
  const w3 = createWorld(); clearRange(w3, [0]);
  const t3 = w3.targets[0]; t3.hp = 1;
  w3.targets[0].x = 0; w3.targets[0].z = -50;
  run(w3, { aimPoint: [0, 1, -50] }, 2);
  run(w3, { aimPoint: [0, 1, -50], fire: true }, DT);
  run(w3, {}, 0.4);
  check('격파 직후 포탑 높이가 올라간다', !t3.alive && t3.pop.y > 0.5, `pop ${t3.pop.y.toFixed(2)}`);
  run(w3, {}, CONFIG.target.respawn + 0.2);
  check('표적은 4초 뒤 다시 살아난다', t3.alive && t3.hp === t3.maxHp);
}
{
  // 벽은 부서지고 바위는 안 부서진다
  const w = createWorld();
  w.targets = []; w.crates = [];
  const wall = w.walls[0];
  w.walls = [wall]; wall.x = 0; wall.z = -60; wall.yaw = 0; wall.hp = 100;
  run(w, { aimPoint: [0, 1.4, -60] }, 2);
  run(w, { aimPoint: [0, 1.4, -60], fire: true }, 4.2);
  check('벽은 포탄에 부서진다', !wall.alive, `hp ${wall.hp}`);
  const w2 = createWorld(); w2.targets = []; w2.crates = []; w2.walls = [];
  const rock = w2.rocks[0]; w2.rocks = [rock]; rock.x = 0; rock.z = -60;
  run(w2, { aimPoint: [0, rock.y, -60] }, 2); w2.events = [];
  run(w2, { aimPoint: [0, rock.y, -60], fire: true }, 4.2);
  check('바위는 맞아도 그대로다', w2.rocks.length === 1 && w2.events.some(e => e.type === 'impact' && e.kind === 'rock'));
}
{
  // 고폭탄 범위 피해
  const w = createWorld(); clearRange(w, [0]);
  const t = w.targets[0]; t.x = 0; t.z = -50; t.yaw = Math.PI;
  w.player.ammo = 'HE';
  const aim = [3.5, 0.05, -50 + 0]; // 표적 옆 땅
  run(w, { aimPoint: aim }, 2); w.events = [];
  run(w, { aimPoint: aim, fire: true }, DT); run(w, {}, 1);
  check('고폭탄은 근처 땅에 맞아도 범위 피해를 준다', w.events.some(e => e.type === 'splash' && e.id === t.id) && t.hp < t.maxHp, `hp ${t.hp}`);
  check('고폭탄은 1발 쓰면 줄어든다', w.player.heAmmo === CONFIG.ammo.HE.start - 1);
}
{
  // 기관총 과열
  const w = createWorld(); clearRange(w);
  run(w, { aimPoint: [0, 0, 0], mg: true }, 2.5);
  check('기관총을 계속 쏘면 과열로 잠긴다', w.player.mgLock > 0 || w.events.some(e => e.type === 'overheat'));
  const shots = w.events.filter(e => e.type === 'mg').length;
  check('기관총은 초당 약 10발', shots >= 15 && shots <= 21, `${shots}발`);
}
{
  // 상자는 밟으면 부서진다
  const w = createWorld();
  const c = w.crates[0]; c.x = 0; c.z = -84;
  w.crates = [c]; w.rocks = []; w.walls = [];
  run(w, { forward: 1 }, 1.5);
  check('나무 상자는 밟고 지나가면 부서진다', !c.alive);
}
{
  // 바위에 막힌다
  const w = createWorld(); w.crates = []; w.walls = []; w.targets = [];
  const rk = w.rocks[0]; rk.x = 0; rk.z = -80; w.rocks = [rk];
  run(w, { forward: 1 }, 4);
  check('바위를 통과하지 못한다', w.player.z < rk.z, `z ${w.player.z.toFixed(1)}`);
}

console.log('\n[조준 표시]');
{
  const w = createWorld(); clearRange(w, [0]);
  const t = w.targets[0]; t.x = 0; t.z = -50; t.yaw = Math.PI / 2;
  const aim = [0, 1, -50];
  run(w, { aimPoint: aim }, 2);
  const pr = predictImpact(w, w.player);
  check('예상 낙하 지점이 표적 위에 찍히고 "관통"으로 표시된다', pr && pr.kind === 'tank' && pr.verdict === 'pen', JSON.stringify(pr));
  const ray = castRay(w, [0, 5, -100], [0, -0.05, 1], 400, w.player.id);
  check('조준 광선이 표적이나 땅에 맞는다', !!ray);
  const w2 = createWorld(); clearRange(w2);
  run(w2, { aimPoint: [0, 0, 5000] }, 0.1);
  check('사거리 밖을 노리면 "사거리 밖"으로 표시된다', w2.player.outOfRange === true);
  check('탄도 공식: 180m/s로 175m는 닿는다', solvePitch(180, 9.8, 175, 0) !== null);
}

console.log('\n[성능]');
{
  const w = createWorld();
  const t0 = performance.now();
  run(w, i => ({ forward: 1, turn: Math.sin(i / 50), aimPoint: [0, 0, 40], fire: true, mg: true }), 20);
  const ms = (performance.now() - t0) / (20 * 60);
  check('시뮬레이션 1스텝 1ms 미만', ms < 1, `${ms.toFixed(3)}ms`);
  check('포탄 수가 상한(40)을 넘지 않는다', w.shells.length <= CONFIG.shell.maxCount);
}

// ════════════════════ M2: 적 AI ════════════════════
// 빈 평지: 미션 규칙 없이 적만 직접 세워 본다 (내 탱크는 (0, -12) 에서 북쪽을 본다)
function arena() {
  const w = createWorld({ mode: 'mission' });
  w.walls = []; w.rocks = []; w.crates = []; w.enemies = []; w.pickups = []; w.mission = null; w.diff = null;
  const p = w.player;
  p.x = 0; p.z = -12; p.yaw = 0; p.turretYaw = 0;
  return w;
}
// 미션 규칙은 그대로 두고 적·장애물·보급 상자만 치운 전장 (배치 단계)
function missionField(n = 1, opts = {}) {
  const w = createWorld({ mode: 'mission', mission: n, ...opts });
  w.walls = []; w.rocks = []; w.crates = []; w.enemies = []; w.pickups = [];
  return w;
}
// 움직이지도 보지도 않는 적 (과녁 역할)
function dummy(w, type, x, z, yaw = Math.PI) {
  const e = spawnEnemy(w, type, x, z, yaw);
  e.cfg = { ...e.cfg, maxSpeed: 0, turnRate: 0 }; e.def = { ...e.def, sight: 0 };
  return e;
}
function firesBy(w, id) { return w.events.filter(e => e.type === 'fire' && e.id === id); }
function runLog(w, input, seconds, onStep) {
  const n = Math.round(seconds / DT);
  for (let i = 0; i < n; i++) {
    stepWorld(w, typeof input === 'function' ? input(i) : input, DT);
    if (onStep) onStep(i * DT + DT);
  }
}

console.log('\n[M2 적 AI]');
{
  const w = arena(); w.godMode = true;
  const e = spawnEnemy(w, 'main', 0, 80, Math.PI);  // 플레이어(0,-12)에서 92m
  run(w, {}, 15);
  const d = Math.hypot(e.x - w.player.x, e.z - w.player.z);
  check('주력 전차가 사거리(70m) 안으로 다가와 실제로 쏜다', firesBy(w, e.id).length > 0 && d <= 72, `거리 ${d.toFixed(1)}, 발사 ${firesBy(w, e.id).length}`);
}
{
  const w = arena();
  const e = spawnEnemy(w, 'atgun', 0, 160, Math.PI);   // 172m: 시야(150) 밖
  run(w, {}, 8);
  check('시야 밖(150m 넘음)의 대전차포는 쏘지 않는다', firesBy(w, e.id).length === 0);
  const w2 = arena();
  const e2 = spawnEnemy(w2, 'atgun', 0, 60, Math.PI);
  w2.walls = [{ id: 1, x: 0, z: 20, yaw: 0, hw: 8, hh: 2.5, hl: 0.5, y: 2.5, hp: 99999, maxHp: 99999, alive: true }];
  run(w2, {}, 8);
  check('벽에 가려 안 보이면 쏘지 않는다', firesBy(w2, e2.id).length === 0);
}
{
  const w = arena(); w.godMode = true;
  const e = spawnEnemy(w, 'main', 0, 40, Math.PI);   // 52m, 정면으로 마주봄
  let first = null;
  runLog(w, {}, 4, (t) => { if (first === null && firesBy(w, e.id).length) first = t; });
  check(`발견 후 반응 시간(${difficulty(1).react}초) 전에는 쏘지 않는다`, first !== null && first >= difficulty(1).react, `첫 발사 ${first && first.toFixed(2)}초`);
}
{
  const w = arena(); w.godMode = true;
  const e = spawnEnemy(w, 'scout', 0, 70, Math.PI);
  run(w, {}, 14);
  const p = w.player;
  const toX = e.x - p.x, toZ = e.z - p.z, d = Math.hypot(toX, toZ);
  const front = (Math.sin(p.yaw) * toX + Math.cos(p.yaw) * toZ) / d; // 1 = 정면
  check('정찰 경전차가 정면이 아닌 측면·후방으로 돌아 들어온다', front < 0.3, `정면 성분 ${front.toFixed(2)}`);
}
{
  const box = { x: 0, y: 1, z: 0, yaw: 0, hw: 1.9, hh: 0.75, hl: 3.5 };
  const a = 65 * DEG, p1 = [0.2, 1, 3.5];
  const h = segmentBox([p1[0] - Math.sin(a) * 5, 1, p1[2] + Math.cos(a) * 5], [p1[0] + Math.sin(a) * 0.5, 1, p1[2] - Math.cos(a) * 0.5], box);
  check('중전차 정면은 60°만 넘어도 도탄 (일반은 70°)', h && armorCheck(h, 'AP', 60).ricochet && !armorCheck(h, 'AP').ricochet);
}
{
  const w = arena(); w.godMode = true;
  const e = spawnEnemy(w, 'atgun', 0, 60, Math.PI);
  let warnT = null, fireT = null;
  runLog(w, {}, 10, (t) => {
    if (warnT === null && w.events.some(ev => ev.type === 'atWarn' && ev.id === e.id)) warnT = t;
    if (fireT === null && firesBy(w, e.id).length) fireT = t;
  });
  check('대전차포는 발사 1초 전에 조준선 경고를 보낸다', warnT !== null && fireT !== null && fireT - warnT >= 0.99, `경고 ${warnT}, 발사 ${fireT}`);
}
{
  const w = arena();
  spawnDrone(w, 0, 30);
  run(w, {}, 6);
  check('자폭 드론이 다가와 터지면 내 체력이 준다', w.events.some(e => e.type === 'droneBoom') && w.player.hp < w.player.maxHp, `hp ${w.player.hp}`);
  const w2 = arena();
  const dr = spawnDrone(w2, 0, 60);
  run(w2, () => ({ aimPoint: dr.alive ? [dr.x, dr.y, dr.z] : null, mg: true }), 5);
  check('기관총으로 자폭 드론을 격추할 수 있다', w2.events.some(e => e.type === 'droneDown') && w2.player.hp === w2.player.maxHp, `hp ${w2.player.hp}`);
}
{
  const w = arena();
  const a = spawnEnemy(w, 'main', 0, 40, Math.PI);
  const b = spawnEnemy(w, 'main', 0, 14, Math.PI);
  b.ai.losT = 999; a.ai.losT = 999;
  for (let i = 0; i < 120; i++) aimTurretAt(a, [0, 1, -12], DT);
  fireShell(w, a);
  run(w, {}, 1);
  check('적 포탄은 다른 적을 다치게 하지 않는다 (아군 오사 없음)', b.hp === b.maxHp && w.player.hp < w.player.maxHp, `b ${b.hp}, 나 ${w.player.hp}`);
}
{
  const D = CONFIG.difficulty;
  const d1 = difficulty(1), dMax = difficulty(D.levels);
  check(`난이도 1 → ${D.levels}: 조준 오차 ${D.aimErrStart}° → ${D.aimErrEnd}°, 반응 ${D.reactStart} → ${D.reactEnd}초`, Math.abs(d1.aimErr - D.aimErrStart) < 1e-9 && Math.abs(dMax.aimErr - D.aimErrEnd) < 1e-9 && Math.abs(d1.react - D.reactStart) < 1e-9 && Math.abs(dMax.react - D.reactEnd) < 1e-9 && dMax.aimErr < d1.aimErr);
  check('난이도: 예측 조준 0% → 30%(난이도 4) → 60%(난이도 8)', difficulty(3).lead === 0 && difficulty(4).lead === 0.3 && difficulty(7).lead === 0.3 && difficulty(8).lead === 0.6 && difficulty(10).lead === 0.6);
  const ws = [1, 3, 4].map((n) => createWorld({ mode: 'mission', mission: n }));
  check('미션이 올라갈수록 적의 조준이 정확해진다 (미션마다 난이도 숫자가 다르다)', ws[0].diff.aimErr > ws[1].diff.aimErr && ws[1].diff.aimErr > ws[2].diff.aimErr && ws[0].diff.react > ws[2].diff.react,
    ws.map((w) => w.diff.aimErr.toFixed(2)).join(' > '));
}

{
  const w = arena(); w.godMode = true;
  const es = [-30, -15, 0, 15, 30].map(x => spawnEnemy(w, 'main', x, 45, Math.PI));
  const shooters = new Set();
  run(w, {}, 12);
  for (const e of w.events) if (e.type === 'fire' && !e.player) shooters.add(e.id);
  let maxAtOnce = 0;
  const w2 = arena(); w2.godMode = true;
  [-30, -15, 0, 15, 30].forEach(x => spawnEnemy(w2, 'main', x, 45, Math.PI));
  const recent = [];
  runLog(w2, {}, 12, (t) => {
    for (const e of w2.events) if (e.type === 'fire' && !e.player) recent.push([t, e.id]);
    w2.events.length = 0;
    const ids = new Set(recent.filter(([tt]) => t - tt < CONFIG.enemies.main.reload * 0.9).map(([, id]) => id));
    maxAtOnce = Math.max(maxAtOnce, ids.size);
  });
  check(`동시에 나를 쏘는 적 전차는 ${CONFIG.ai.maxShooters}대까지`, maxAtOnce <= CONFIG.ai.maxShooters && maxAtOnce >= 1, `최대 ${maxAtOnce}`);
  void es; void shooters;
}

// ════════════════════ M5: 기지 탈환 미션 ════════════════════
console.log('\n[미션 — 배치]');
{
  const w = createWorld({ mode: 'mission', mission: 1 });
  const M = w.mission;
  check('미션은 배치 단계로 시작하고, 적은 자기 자리에 서 있다', M.phase === 'deploy' && w.enemies.length === 6 && w.enemies.every(e => e.ai.post) && w.allies.length === 0 && w.state === 'playing');
  const before = w.enemies.map(e => [e.x, e.z]);
  run(w, { forward: 1, fire: true, aimPoint: [0, 1, 0] }, 3);
  check('배치 중에는 적도 나도 시간도 움직이지 않는다',
    w.time === 0 && w.player.z === -86 && w.stats.shots === 0 && w.enemies.every((e, i) => e.x === before[i][0] && e.z === before[i][1]));
  check(`미션 1의 배치 포인트는 ${M.def.deploy}`, deployPoints(w) === CONFIG.missions.list[0].deploy && deployUsed(w) === 0);
  const r1 = deployAlly(w, 4, 'heavy');
  const a = w.allies[0];
  check('중전차(3점)를 놓으면 그 자리에 아군이 생기고 포인트가 준다',
    r1.ok && w.allies.length === 1 && a.x === M.slots[4].x && a.z === M.slots[4].z && a.team === 'player' && a.kind === 'ally' && deployUsed(w) === 3 && M.slots[4].type === 'heavy');
  const r2 = deployAlly(w, 0, 'medium');
  check('포인트가 모자라면 놓을 수 없다', !r2.ok && r2.why === 'points' && w.allies.length === 1 && w.events.some(e => e.type === 'deployDenied'));
  const r3 = deployAlly(w, 4, 'light');
  check('이미 놓은 자리에는 또 놓을 수 없다', !r3.ok && r3.why === 'taken' && w.allies.length === 1);
  check('경전차(1점)는 놓을 수 있다 → 포인트를 다 쓴다', deployAlly(w, 0, 'light').ok && deployUsed(w) === deployPoints(w));
  undeployAlly(w, 4);
  check('빼면 아군이 사라지고 포인트가 돌아온다', w.allies.length === 1 && deployUsed(w) === 1 && M.slots[4].type === null && w.events.some(e => e.type === 'removed' && e.id === a.id));
  const A = CONFIG.allies.types;
  check('아군 능력치는 config.allies 그대로 (경 1점 · 중형 2점 · 중전차 3점)',
    A.light.cost === 1 && A.medium.cost === 2 && A.heavy.cost === 3 && allyCfg('heavy').hp === A.heavy.hp && allyCfg('light').maxSpeed === A.light.maxSpeed
    && A.heavy.range > A.medium.range && A.medium.range > A.light.range && A.light.sight > A.heavy.sight);
}
{
  const w = createWorld({ mode: 'mission', mission: 3, cmd: { deploy: 3 } });
  check('「배치 포인트」 업그레이드만큼 포인트가 늘어난다', deployPoints(w) === CONFIG.missions.list[2].deploy + 3);
  let placed = 0, last = null;
  for (let i = 0; i < w.mission.slots.length; i++) { last = deployAlly(w, i, 'light'); if (last.ok) placed++; }
  check(`아군은 동시에 ${CONFIG.missions.maxAllies}대를 넘지 못한다`, placed === CONFIG.missions.maxAllies && !last.ok && last.why === 'full', `${placed}대`);
  clearDeploy(w);
  check('모두 빼면 처음으로 돌아간다', w.allies.length === 0 && deployUsed(w) === 0);
}
{
  // 폰에서 쉽게 놓기: 카드를 누르면 빈 자리에 · 지도의 자리를 누르면 놓기/빼기 · 포인트가 모자라면 더 싼 전차로
  const w = createWorld({ mode: 'mission', mission: 1 });
  const M = w.mission, H = (i) => M.slots[i].hint;
  const r1 = placeNext(w, 'heavy');
  check('전차 카드를 누르면 그 전차에 맞는 빈 자리에 바로 놓인다', r1.ok && r1.type === 'heavy' && w.allies.length === 1 && H(r1.slot) === 'heavy');
  const r2 = placeNext(w, 'heavy');
  check('포인트가 모자라면 더 싼 전차로 놓고, 무엇을 골랐는지 알린다',
    r2.ok && r2.type === 'light' && deployUsed(w) === deployPoints(w) && w.events.some(e => e.type === 'deployed' && e.ally === 'light' && e.wanted === 'heavy'));
  const free = M.slots.find(s => !s.type);
  const r3 = placeAlly(w, free.i, 'medium');
  check('포인트를 다 쓰면 놓지 못하고 이유(points)를 알린다', !r3.ok && r3.why === 'points' && w.events.some(e => e.type === 'deployDenied' && e.why === 'points'));
  const r4 = placeAlly(w, r1.slot, 'medium');
  check('아군이 있는 자리를 누르면 뺀다', r4.ok && r4.removed && !M.slots[r1.slot].type && deployUsed(w) === 1);
  const r5 = placeAlly(w, r1.slot, 'medium');
  check('빈 자리를 누르면 고른 전차를 놓는다', r5.ok && r5.type === 'medium' && M.slots[r1.slot].type === 'medium');
  clearDeploy(w);
  let n = 0; while (placeNext(w, 'light').ok) n++;
  const last = placeNext(w, 'light');
  check('빈 자리가 없거나 최대 대수면 카드를 눌러도 놓이지 않는다', n === Math.min(M.slots.length, CONFIG.missions.maxAllies, deployPoints(w)) && !last.ok);
  autoDeploy(w);
  check('추천 배치가 놓은 아군은 auto 표시가 붙는다 (안내 문구를 한 번만 띄우려고)', w.events.filter(e => e.type === 'deployed' && e.auto).length === w.allies.length);
  startBattle(w);
  const r6 = placeAlly(w, M.slots.find(s => s.type).i, 'light');
  check('전투가 시작되면 지도를 눌러도 빼거나 놓을 수 없다', !r6.ok && r6.why === 'closed' && w.allies.length > 0);
}
{
  let ok = true, info = [];
  for (let n = 1; n <= MISSION_COUNT; n++) {
    const w = createWorld({ mode: 'mission', mission: n });
    const count = autoDeploy(w);
    const types = w.allies.map(a => a.allyType);
    info.push(`${n}: ${types.join('+')}`);
    if (count < 2 || deployUsed(w) > deployPoints(w) || deployUsed(w) < deployPoints(w) - 1 || !types.includes('heavy') || !types.includes('light')) ok = false;
    const heavy = w.allies.find(a => a.allyType === 'heavy'), light = w.allies.find(a => a.allyType === 'light');
    if (!(heavy.z < light.z)) ok = false;                 // 중전차가 더 뒤(남쪽)
    autoDeploy(w);
    if (w.allies.length !== count) ok = false;            // 다시 눌러도 겹쳐 놓이지 않는다
  }
  check('자동 배치: 포인트 안에서 뒤에 중전차, 앞에 경전차를 놓는다 (다시 눌러도 그대로)', ok, info.join(' / '));
}
{
  const w = createWorld({ mode: 'mission', mission: 1 });
  autoDeploy(w); w.events = [];
  const ok = startBattle(w);
  check('「전투 시작」을 누르면 전투 단계가 된다', ok && w.mission.phase === 'battle' && w.events.some(e => e.type === 'missionStart' && e.allies === 2 && e.enemies === 6));
  const r = deployAlly(w, 1, 'light');
  check('전투 중에는 배치를 바꿀 수 없다', !r.ok && r.why === 'closed' && !undeployAlly(w, 0).ok && !startBattle(w));
  run(w, { forward: 1 }, 2);
  check('전투가 시작되면 시간이 흐르고 탱크가 움직인다', w.time > 1.9 && w.player.z > -86 && w.mission.time > 1.9);
}

console.log('\n[미션 — 전장]');
{
  let ok = true, clear = true, counts = [], info = '';
  const M = CONFIG.missions;
  for (let n = 1; n <= MISSION_COUNT; n++) {
    const L = missionLayout(n);
    const ambush = M.list[n - 1].kind === 'ambush';
    counts.push(L.enemies.length + L.convoy.length);
    if (L.enemies.length + L.convoy.length > M.maxEnemies || L.slots.length < 6 || !L.slots.some(s => s.row === 'front') || !L.slots.some(s => s.row === 'rear')) ok = false;
    const spots = [L.playerStart, ...L.slots, ...L.enemies, ...L.pickups];
    for (const s of spots) {
      if (Math.abs(s.x) > L.half - 6 || Math.abs(s.z) > L.half - 6) { clear = false; info = `밖 ${s.x},${s.z}`; }
      for (const wl of L.walls) {
        const c = Math.cos(wl.yaw), sn = Math.sin(wl.yaw), dx = s.x - wl.x, dz = s.z - wl.z;
        const lx = dx * c - dz * sn, lz = dx * sn + dz * c;
        if (Math.abs(lx) < wl.hw + 3.4 && Math.abs(lz) < wl.hl + 3.4) { clear = false; info = `미션 ${n} 벽 ${s.x},${s.z}`; }
      }
      for (const r of L.rocks) if (Math.hypot(s.x - r.x, s.z - r.z) < r.r + 3.4) { clear = false; info = `미션 ${n} 바위 ${s.x},${s.z}`; }
    }
    // 배치 자리는 출발 쪽(남쪽), 기지는 북쪽. 대전차포는 기지 원 밖 (원 안에 있으면 못 움직여서 점령을 계속 막는다)
    if (ambush) {
      // 매복: 기지 없음. 적 행렬은 길 들머리(동쪽 끝)에서 나와 서쪽 끝으로 빠진다. 배치 자리는 길보다 남쪽
      const last = L.route[L.route.length - 1];
      if (L.base || L.enemies.length || !L.convoy.length || !(L.entry.x > 80) || !(last[0] < -80) || !L.slots.every(s => s.z < 20) || !L.woods.length) ok = false;
      if (L.convoy.some((c, i) => i > 0 && c.t <= L.convoy[i - 1].t)) ok = false;
      continue;
    }
    if (!L.slots.every(s => s.z < -20) || L.base.z < 50) ok = false;
    if (L.enemies.some(e => e.type === 'atgun' && Math.hypot(e.x - L.base.x, e.z - L.base.z) <= M.capture.radius + 2)) ok = false;
    if (!L.enemies.some(e => Math.hypot(e.x - L.base.x, e.z - L.base.z) <= M.capture.radius)) ok = false;   // 기지 수비대가 있다
  }
  check(`미션 ${MISSION_COUNT}개: 적은 ${M.maxEnemies}대 이하, 배치 자리는 남쪽·기지는 북쪽, 기지에 수비대가 있다 (매복 미션은 기지 대신 적 행렬의 길)`, ok && MISSION_COUNT === M.list.length, counts.join(' / '));
  check('출발 자리·배치 자리·적의 자리·보급 상자가 벽·바위와 겹치지 않는다', clear, info);
  check('미션이 올라갈수록 적이 많아지고 보상이 커진다',
    counts[0] < counts[1] && counts[1] < counts[2] && counts[2] < counts[3] && M.list.every((m, i) => i === 0 || m.reward > M.list[i - 1].reward) && M.list[0].diff < M.list[3].diff, counts.join(' < '));
  const w3 = createWorld({ mode: 'mission', mission: 4 });
  check('미션 4에는 대전차포 3문이 있고, 전장에 보급 상자가 놓여 있다', w3.enemies.filter(e => e.enemyType === 'atgun').length === 3 && w3.pickups.length >= 2);
  const wx = createWorld({ mode: 'mission', mission: 99 });
  check('없는 미션 번호는 마지막 미션으로 연다', wx.mission.n === MISSION_COUNT);
}

console.log('\n[미션 — 아군 전차]');
{
  // 아군(중형)이 64m 앞의 적을 보고 쏜다. 그 사이에 내 탱크가 서 있어도 다치지 않는다
  const w = missionField(1);
  deployAlly(w, 2, 'medium'); startBattle(w);
  const a = w.allies[0], p = w.player;
  const e = dummy(w, 'main', a.x, 10);
  p.x = a.x; p.z = -20;
  run(w, {}, 14);
  const fires = firesBy(w, a.id);
  check('아군이 보이는 적을 스스로 조준해 쏘고 실제로 피해를 준다', fires.length >= 3 && e.hp < e.maxHp && fires.every(f => !f.player && f.team === 'player'), `발사 ${fires.length}, 적 체력 ${e.hp}`);
  check('아군 포탄은 사이에 있는 내 탱크를 다치게 하지 않는다 (아군 오사 없음)', p.hp === p.maxHp && w.stats.taken === 0);
  check('아군이 쏜 것은 내 발사 기록에 들어가지 않는다', w.stats.shots === 0 && w.stats.hits === 0);
  check('아군이 본 적은 「발견」 상태가 된다', e.spot > 0);
}
{
  const w = missionField(1);
  deployAlly(w, 2, 'medium'); startBattle(w);
  const a = w.allies[0];
  dummy(w, 'main', a.x, 10);
  w.walls = [{ id: 1, x: a.x, z: -20, yaw: 0, hw: 10, hh: 2.5, hl: 0.5, y: 2.5, hp: 99999, maxHp: 99999, alive: true }];
  w.player.x = 90; w.player.z = -90;
  run(w, {}, 8);
  check('벽 뒤의 적은 쏘지 않는다', firesBy(w, a.id).length === 0);
}
{
  // 중전차: 시야 75m 밖 · 사거리 140m 안의 적 — 발견되기 전에는 쏘지 않고, 정찰 드론이 발견하면 쏜다
  const w = missionField(4);
  deployAlly(w, 5, 'heavy'); startBattle(w);
  const a = w.allies[0], p = w.player, R = CONFIG.support.recon;
  p.x = 90; p.z = -95;                                   // 내 탱크는 멀리 (내 시야 150m 밖)
  const e = dummy(w, 'main', -70, 50);
  const d = Math.hypot(e.x - a.x, e.z - a.z);
  run(w, {}, 8);
  check('발견되지 않은 시야 밖의 적은 사거리 안이어도 쏘지 않는다', d > a.adef.sight && d < a.adef.range && firesBy(w, a.id).length === 0 && e.spot === 0, `거리 ${d.toFixed(0)}m`);
  w.events = [];
  const r = callSupport(w, 'recon', [e.x, 0, e.z]);
  check('정찰 드론을 부르면 횟수가 줄고 드론이 날아간다', r.ok && w.mission.support.recon.charges === w.mission.support.recon.max - 1 && w.drones.length === 1 && w.drones[0].team === 'player' && w.drones[0].role === 'recon');
  run(w, {}, 16);
  const on = w.events.find(ev => ev.type === 'reconOn');
  check('정찰 드론이 도착하면 반지름 안의 적이 발견되고, 뒤쪽 중전차가 원거리 사격을 한다', !!on && on.found === 1 && e.spot > 0 && firesBy(w, a.id).length >= 1 && e.hp < e.maxHp, `발사 ${firesBy(w, a.id).length}, 적 체력 ${e.hp}`);
  run(w, {}, R.time + CONFIG.allies.spotTime + 2);
  w.events = [];
  run(w, {}, 6);
  check(`정찰 드론은 ${R.time}초 뒤 돌아가고, 그 뒤에는 발견이 풀려 다시 쏘지 않는다`, w.drones.length === 0 && e.spot === 0 && firesBy(w, a.id).length === 0);
}
{
  // 내 탱크가 직접 본 적도 발견된다
  const w = missionField(1);
  deployAlly(w, 4, 'heavy'); startBattle(w);
  const a = w.allies[0], p = w.player;
  const e = dummy(w, 'main', a.x, 40);                   // 중전차에서 112m: 시야(75) 밖, 사거리(140) 안
  p.x = a.x + 30; p.z = -10;                             // 나는 58m 거리에서 본다
  run(w, {}, 10);
  check('내가 본 적은 발견되어 뒤쪽 아군이 쏜다', e.spot > 0 && firesBy(w, a.id).length >= 1);
}
{
  const w = missionField(1);
  deployAlly(w, 2, 'medium'); deployAlly(w, 0, 'light'); startBattle(w);
  const [a, b] = w.allies, base = w.mission.base;
  const d0 = Math.hypot(a.x - base.x, a.z - base.z);
  w.events = [];
  check('처음 지휘 상태는 「자리 사수」', w.mission.order === 'hold');
  run(w, {}, 5);
  check('자리 사수: 적이 없으면 배치한 자리에 그대로 있다', Math.hypot(a.x - a.home.x, a.z - a.home.z) < 1 && Math.hypot(b.x - b.home.x, b.z - b.home.z) < 1);
  check('「전진」 명령', setOrder(w, 'advance').ok && w.mission.order === 'advance' && w.events.some(e => e.type === 'order' && e.order === 'advance'));
  run(w, {}, 15);
  const d1 = Math.hypot(a.x - base.x, a.z - base.z);
  check('전진: 아군이 적 기지 쪽으로 나아간다', d0 - d1 > 60, `${d0.toFixed(0)}m → ${d1.toFixed(0)}m`);
  run(w, {}, 25);
  check('전진: 적이 없으면 기지 원 안까지 들어간다', Math.hypot(a.x - base.x, a.z - base.z) < base.r && Math.hypot(b.x - base.x, b.z - base.z) < base.r);
  toggleOrder(w);
  check('버튼을 다시 누르면 「자리 사수」로 바뀐다', w.mission.order === 'hold');
  run(w, {}, 40);
  check('자리 사수: 배치한 자리로 돌아온다', Math.hypot(a.x - a.home.x, a.z - a.home.z) <= CONFIG.allies.holdReturn && Math.hypot(b.x - b.home.x, b.z - b.home.z) <= CONFIG.allies.holdReturn,
    `${Math.hypot(a.x - a.home.x, a.z - a.home.z).toFixed(1)}m, ${Math.hypot(b.x - b.home.x, b.z - b.home.z).toFixed(1)}m`);
}
{
  // 전진 중에 적이 보이면 사거리 안에서 멈춰 쏜다
  const w = missionField(1);
  deployAlly(w, 2, 'medium'); startBattle(w); setOrder(w, 'advance');
  const a = w.allies[0];
  const e = dummy(w, 'heavy', a.x, 40);
  run(w, {}, 30);
  const d = Math.hypot(e.x - a.x, e.z - a.z);
  check('전진: 적이 보이면 사거리 안에서 멈춰서 쏜다 (들이받지 않는다)', d > 25 && d <= a.adef.range && firesBy(w, a.id).length >= 3 && Math.abs(a.speed) < 0.5, `거리 ${d.toFixed(0)}m`);
}
{
  const w = missionField(1);
  deployAlly(w, 2, 'medium'); startBattle(w);
  const a = w.allies[0];
  const near = dummy(w, 'main', a.x - 12, 0), far = dummy(w, 'main', a.x + 14, 20);
  run(w, {}, 1.5);
  check('보통은 가장 가까운 적을 노린다', a.ai.target === near);
  w.events = [];
  const none = callFocus(w, [80, 0, 80]);
  check('집중 사격: 조준한 곳에 적이 없으면 걸리지 않는다', !none.ok && none.why === 'none' && w.events.some(e => e.type === 'cmdDenied'));
  const r = callFocus(w, [far.x + 3, 0, far.z - 2]);
  run(w, {}, 0.5);
  check('집중 사격: 지정한 적을 모든 아군이 먼저 노린다', r.ok && r.id === far.id && w.mission.focus.id === far.id && a.ai.target === far);
  run(w, {}, CONFIG.allies.focusTime + 0.5);
  check(`집중 사격은 ${CONFIG.allies.focusTime}초 뒤 풀리고 다시 가까운 적을 노린다`, w.mission.focus.id === null && a.ai.target === near);
}
{
  // 아군이 격파돼도 게임은 계속되고, 격파 수·스크랩에 들어가지 않는다
  const w = missionField(1);
  deployAlly(w, 2, 'medium'); deployAlly(w, 0, 'light'); startBattle(w);
  w.events = [];
  for (const a of w.allies) applyDamage(w, a, 9999);
  run(w, {}, 1);
  check('아군이 전멸해도 패배가 아니다 (아군 손실로만 센다)',
    w.state === 'playing' && w.mission.losses === 2 && w.stats.kills === 0 && w.scraps.length === 0 && w.events.filter(e => e.type === 'destroyed' && e.team === 'player').length === 2);
}
{
  const U = CONFIG.command.ally, A = CONFIG.allies.types.medium;
  const w = missionField(1, { cmd: { ally: 2 } });
  deployAlly(w, 2, 'medium');
  const a = w.allies[0];
  check('「아군 강화」 단계만큼 아군의 체력·피해가 오른다', a.maxHp === Math.round(A.hp * (1 + U.hp * 2)) && Math.abs(a.cfg.damage - A.damage * (1 + U.damage * 2)) < 1e-9, `${a.maxHp}, ${a.cfg.damage}`);
}

console.log('\n[미션 — 자폭 드론 편대]');
{
  const S = CONFIG.support.strike;
  const w = missionField(4);
  deployAlly(w, 1, 'medium'); startBattle(w);
  const a = w.allies[0], p = w.player;
  const gun = dummy(w, 'atgun', 0, 40), tank = dummy(w, 'main', 7, 45), far = dummy(w, 'main', 60, 40);
  a.x = 3; a.z = 34; a.home = { x: 3, z: 34, yaw: 0 };   // 아군이 폭발 바로 옆에 있다
  a.cfg = { ...a.cfg, damage: 0 };                       // (아군 사격이 결과에 섞이지 않게)
  p.x = -4; p.z = 30;
  w.events = [];
  const r = callSupport(w, 'strike', [2, 0, 42]);
  check(`자폭 드론 편대: ${S.count}대가 날아간다`, r.ok && w.drones.filter(d => d.role === 'strike' && d.team === 'player').length === S.count && w.mission.support.strike.charges === w.mission.support.strike.max - 1);
  const again = callSupport(w, 'strike', [2, 0, 42]);
  check('재사용 대기 중에는 다시 부를 수 없다', !again.ok && again.why === 'cooldown' && w.drones.length === S.count);
  run(w, {}, 8);
  const booms = w.events.filter(e => e.type === 'droneBoom').length;
  check('지정한 곳 주변의 적에게 하나씩 내리꽂혀 터진다 (대전차포는 한 대에 격파)', booms === S.count && !gun.alive && tank.hp < tank.maxHp && w.drones.length === 0, `터짐 ${booms}, 포 ${gun.hp}, 전차 ${tank.hp}`);
  check('지정한 곳에서 먼 적은 다치지 않는다', far.hp === far.maxHp);
  check('나와 아군은 폭발에 다치지 않는다', p.hp === p.maxHp && a.hp === a.maxHp);
  check('내가 부른 드론의 격파는 내 격파로 친다 (슬로모션·격파 표시)', w.events.some(e => e.type === 'destroyed' && e.id === gun.id && e.byPlayer) && w.stats.kills >= 1);
  run(w, {}, S.cooldown);
  check(`${S.cooldown}초 뒤에는 다시 부를 수 있고, 횟수를 다 쓰면 못 부른다`, callSupport(w, 'strike', [60, 0, 40]).ok && w.mission.support.strike.charges === 0
    && (run(w, {}, S.cooldown + 1), !callSupport(w, 'strike', [60, 0, 40]).ok) && w.events.some(e => e.type === 'cmdDenied' && e.why === 'empty'));
  check('조준한 곳이 없으면(하늘) 부를 수 없다', callSupport(w, 'recon', null).why === 'aim');
}
{
  const w = missionField(4); startBattle(w); w.events = [];
  callSupport(w, 'strike', [0, 0, 20]);
  run(w, {}, 8);
  check('적이 없는 곳에 보내면 그 자리에 떨어져 터진다', w.events.filter(e => e.type === 'droneBoom').length === CONFIG.support.strike.count && w.drones.length === 0);
  const w1 = missionField(1); startBattle(w1);
  const r = callSupport(w1, 'strike', [0, 0, 20]), r2 = callSupport(w1, 'recon', [0, 0, 20]);
  check('미션 1에서는 드론 지원을 쓸 수 없다', !r.ok && r.why === 'locked' && !r2.ok && r2.why === 'locked' && w1.drones.length === 0);
  const w2 = missionField(3, { cmd: { drone: 2 } });
  check('「드론 지원」 업그레이드는 그 미션에서 쓸 수 있는 드론만 늘린다 (미션 3: 정찰 2 → 4, 자폭 0 그대로)',
    w2.mission.support.recon.max === CONFIG.missions.list[2].support.recon + 2 && w2.mission.support.recon.charges === w2.mission.support.recon.max && w2.mission.support.strike.max === 0);
  const wd = missionField(4);
  check('배치 중에는 드론·지휘를 쓸 수 없다', !callSupport(wd, 'recon', [0, 0, 0]).ok && !setOrder(wd, 'advance').ok && !callFocus(wd, [0, 0, 0]).ok && wd.mission.order === 'hold');
}
{
  // 아군 드론이 적의 포탄에 맞아 떨어져도 격파 수·스크랩이 생기지 않는다
  const w = missionField(4); startBattle(w);
  callSupport(w, 'recon', [0, 0, 20]);
  const d = w.drones[0];
  w.events = [];
  damageDrone(w, d, 999);
  check('아군 드론이 떨어져도 내 격파 수·스크랩이 늘지 않는다', !d.alive && w.stats.kills === 0 && w.scraps.length === 0 && w.events.some(e => e.type === 'droneDown' && e.team === 'player'));
}

console.log('\n[미션 — 적의 방어]');
{
  const G = CONFIG.missions.guard;
  const w = createWorld({ mode: 'mission', mission: 1 });
  w.godMode = true; startBattle(w);
  let worst = 0, moved = 0;
  runLog(w, {}, 60, () => {
    for (const e of w.enemies) {
      if (!e.alive) continue;
      const d = Math.hypot(e.x - e.ai.post.x, e.z - e.ai.post.z);
      worst = Math.max(worst, d - (e.enemyType === 'scout' ? G.scoutLeash : G.leash));
      moved = Math.max(moved, d);
    }
  });
  check(`적은 자기 자리에서 정해진 거리(주력 ${G.leash}m · 정찰 ${G.scoutLeash}m) 밖으로 나오지 않는다 (달리던 힘으로 5m 까지는 봐준다)`, worst <= 5, `넘은 거리 ${worst.toFixed(1)}m, 가장 멀리 ${moved.toFixed(0)}m`);
  check('적은 맵 가장자리에서 더 나오지 않는다 (처음 배치된 적이 전부)', w.enemies.length === 6);
}
{
  // 아무도 안 보이면 자리를 지키고, 보이면 정찰 경전차가 나와 싸운다
  const w = missionField(1); startBattle(w);
  w.player.x = 90; w.player.z = -95;
  const post = { x: 0, z: 60, yaw: Math.PI };
  const e = spawnEnemy(w, 'scout', 0, 60, Math.PI, post);
  e.def = { ...e.def, sight: 100 };
  run(w, {}, 8);
  check('아무도 보이지 않으면 자기 자리에 그대로 있다', Math.hypot(e.x - post.x, e.z - post.z) < CONFIG.missions.guard.postStop + 0.5);
  w.player.x = 0; w.player.z = -20; w.godMode = true;
  run(w, {}, 10);
  check('상대가 보이면 자리에서 나와 쏜다', Math.hypot(e.x - post.x, e.z - post.z) > 10 && firesBy(w, e.id).length > 0, `${Math.hypot(e.x - post.x, e.z - post.z).toFixed(0)}m`);
  w.player.x = 90; w.player.z = -95;
  run(w, {}, CONFIG.ai.alertTime + 25);
  check('상대가 사라지면 자리로 돌아간다', Math.hypot(e.x - post.x, e.z - post.z) < CONFIG.missions.guard.postStop + 0.5, `${Math.hypot(e.x - post.x, e.z - post.z).toFixed(1)}m`);
}
{
  // 적은 나와 아군 중 보이는 가까운 쪽을 쏜다
  const w = missionField(1);
  deployAlly(w, 2, 'medium'); startBattle(w);
  const a = w.allies[0], p = w.player;
  a.x = 10; a.z = 0; a.home = { x: 10, z: 0, yaw: 0 }; a.cfg = { ...a.cfg, damage: 0 };
  p.x = -10; p.z = -20;
  w.diff = { ...w.diff, aimErr: 0 };                     // (빗나가서 결과가 흔들리지 않게)
  const e = spawnEnemy(w, 'main', 0, 40, Math.PI, { x: 0, z: 40, yaw: Math.PI });
  e.cfg = { ...e.cfg, maxSpeed: 0, turnRate: 0 };
  run(w, {}, 12);
  check('아군이 더 가까우면 아군을 노리고, 실제로 아군이 맞는다', e.ai.target === a && a.hp < a.maxHp && p.hp === p.maxHp, `아군 ${a.hp}/${a.maxHp}`);
  applyDamage(w, a, 9999);
  run(w, {}, 6);
  check('노리던 아군이 격파되면 나를 노린다', e.ai.target === p && p.hp < p.maxHp, `내 체력 ${p.hp}`);
}
{
  const w = missionField(1); startBattle(w);
  const p = w.player; p.x = 0; p.z = -40;
  const e = spawnEnemy(w, 'main', 0, 40, 0, { x: 0, z: 40, yaw: 0 });
  e.def = { ...e.def, sight: 0 };                        // 못 보는 적 (등을 돌리고 있다고 치자)
  run(w, {}, 1);
  const yaw0 = e.turretYaw;
  applyDamage(w, e, 10, p.id);
  run(w, {}, 3);
  check('안 보이는 곳에서 맞은 적은 쏜 쪽을 경계한다 (포탑을 그쪽으로 돌린다)', e.ai.alert > 0 && Math.abs(e.ai.lastSeen[0] - p.x) < 0.01 && Math.abs(e.ai.lastSeen[1] - p.z) < 0.01 && Math.abs(e.turretYaw - yaw0) > 1);
}
{
  // 대전차포: 차체가 낮아 차체를 겨누면 윗면에 스쳐 도탄된다 → 방패(포탑) 가운데를 겨눈다
  const w = missionField(4); startBattle(w);
  const p = w.player; p.x = 0; p.z = -20;
  const g = dummy(w, 'atgun', 0, 40);
  check('대전차포는 방패 가운데를 겨눈다 (전차는 차체)', aimHeight(g) === g.cfg.turret.y && aimHeight(p) === p.cfg.hull.y + 0.3);
  const aim = leadPoint(p, g);
  run(w, { aimPoint: aim }, 1.5); w.events = [];
  run(w, { aimPoint: aim, fire: true }, DT); run(w, { aimPoint: aim }, 1);
  check('예측 지점을 쏘면 대전차포가 도탄 없이 격파된다', !g.alive && !w.events.some(e => e.type === 'ricochet'));
}

console.log('\n[미션 — 점령 · 승패]');
{
  const C = CONFIG.missions.capture;
  const w = missionField(1); startBattle(w);
  const p = w.player, M = w.mission, b = M.base;
  run(w, {}, 2);
  check('기지 밖에서는 점령 게이지가 차지 않는다', M.capture === 0 && !M.inBase && !M.rally);
  p.x = b.x; p.z = b.z - 5; w.events = [];
  run(w, {}, C.time / 2);
  check(`기지 원 안에 머물면 게이지가 찬다 (${C.time}초에 가득 → 절반 시간에 절반)`, M.inBase && Math.abs(M.capture - 0.5) < 0.02 && w.events.some(e => e.type === 'captureStart') && M.rally, `${M.capture.toFixed(2)}`);
  const e = dummy(w, 'main', b.x + 6, b.z + 4);
  run(w, {}, 3);
  check('원 안에 살아 있는 적이 있으면 점령이 멈춘다', M.contested && Math.abs(M.capture - 0.5) < 0.03, `${M.capture.toFixed(2)}`);
  p.x = b.x; p.z = b.z - b.r - 20;
  const c0 = M.capture;
  run(w, {}, 5);
  check(`원을 벗어나면 천천히 줄어든다 (초당 ${C.decay * 100}%)`, Math.abs((c0 - M.capture) - C.decay * 5) < 0.01 && w.state === 'playing', `${c0.toFixed(2)} → ${M.capture.toFixed(2)}`);
  applyDamage(w, e, 9999);
  p.x = b.x; p.z = b.z - 5; w.events = [];
  const scrap0 = w.scrap;
  run(w, {}, C.time);
  const over = w.events.find(ev => ev.type === 'gameOver');
  check('게이지가 가득 차면 승리', w.state === 'won' && M.capture >= 1 && !!over && over.won && w.events.some(ev => ev.type === 'captured') && M.result.won);
  check('승리하면 보상 스크랩을 받는다', w.scrap === scrap0 + M.result.reward && M.result.reward > 0 && over.reward === M.result.reward && over.stars === M.result.stars);
}
{
  const L = CONFIG.missions.list;
  const res = (n, losses, time, best = 0) => {
    const w = missionField(n, { best }); startBattle(w);
    w.mission.losses = losses; w.mission.time = time;
    return missionResult(w);
  };
  const a = res(1, 0, 60), b = res(1, L[0].starLosses + 1, 60), c = res(1, L[0].starLosses + 1, L[0].starTime + 1), d = res(1, L[0].starLosses, L[0].starTime);
  check('별: 클리어 ★ + 아군 손실 기준 이하 ★ + 기준 시간 안 ★', a.stars === 3 && b.stars === 2 && c.stars === 1 && d.stars === 3 && a.lossOk && !b.lossOk && b.timeOk && !c.timeOk);
  check('보상 = 기본 + 별 보너스 × (별 − 1)', a.reward === L[0].reward + L[0].starBonus * 2 && b.reward === L[0].reward + L[0].starBonus && c.reward === L[0].reward, `${a.reward} / ${b.reward} / ${c.reward}`);
  const again = res(1, 0, 60, 3);
  check('이미 깬 미션을 다시 깨면 보상이 절반', again.reward === Math.round(a.reward * CONFIG.missions.repeatMul) && !again.first && a.first);
  check('미션이 올라갈수록 같은 별에서 보상이 크다', res(2, 0, 60).reward > a.reward && res(3, 0, 60).reward > res(2, 0, 60).reward);
}
{
  const win = (n, opts = {}) => {
    const w = missionField(n, opts); startBattle(w);
    w.player.x = w.mission.base.x; w.player.z = w.mission.base.z;
    w.events = [];
    run(w, {}, CONFIG.missions.capture.time + 0.1);
    return w;
  };
  const w1 = win(1);
  check('미션 1을 깨면 경전차 「바이퍼」가 해금된다', w1.state === 'won' && w1.unlocked.includes('light') && !w1.unlocked.includes('heavy') && w1.events.some(e => e.type === 'unlock' && e.tank === 'light'));
  // 미션 2(매복)는 기지가 없다: 적 행렬이 모두 격파되면 이긴다
  const w2 = missionField(2, { unlocked: ['light'] }); startBattle(w2);
  w2.mission.queue = []; w2.events = [];
  run(w2, {}, 0.1);
  check('미션 2를 깨도 중전차는 아직 잠겨 있다', w2.state === 'won' && !w2.unlocked.includes('heavy') && !w2.events.some(e => e.type === 'unlock'));
  const w3 = win(3, { unlocked: ['light'] });
  check('미션 3을 깨면 중전차 「모놀리스」가 해금된다', w3.unlocked.includes('heavy') && w3.events.some(e => e.type === 'unlock' && e.tank === 'heavy'));
}
{
  const w = createWorld({ mode: 'mission', mission: 3 });
  autoDeploy(w); startBattle(w);
  w.events = [];
  applyDamage(w, w.player, 9999);
  run(w, {}, DT);
  check('내 체력이 0이 되면 패배 (별·보상 없음)', w.state === 'lost' && w.events.some(e => e.type === 'gameOver' && !e.won) && w.mission.result && !w.mission.result.won && w.mission.result.stars === 0 && w.mission.result.reward === 0);
}
{
  const w = arena();
  const p = w.player;
  p.hp = 200;
  w.pickups = [{ id: 1, type: 'repair', x: p.x, z: p.z }, { id: 2, type: 'ammo', x: p.x, z: p.z }];
  const he = p.heAmmo;
  run(w, {}, DT);
  check('수리 상자는 체력을 30% 회복, 탄약 상자는 고폭탄 +3', p.hp === 200 + 150 && p.heAmmo === he + 3, `hp ${p.hp}, HE ${p.heAmmo}`);
}

console.log('\n[미션 — 끝까지 깨기 (봇)]');
{
  // 간단한 봇: 보이는 가장 가까운 적의 예측 지점을 쏘고, 적이 없으면 기지로 들어가 버틴다. 드론 지원도 쓴다
  const bot = (w) => {
    const p = w.player, M = w.mission;
    if (!p.ai) p.ai = newAi(w, p.x, p.z);
    const dOf = (e) => Math.hypot(e.x - p.x, e.z - p.z);
    const live = w.enemies.filter(e => e.alive).sort((a, b) => dOf(a) - dOf(b));
    let tg = null;
    for (const e of live.slice(0, 4)) if (dOf(e) <= 150 && hasLOS(w, p, e)) { tg = e; break; }
    let goal = [M.base.x, M.base.z], stop = 2;
    if (!M.inBase && !M.rally && live.length) { goal = [live[0].x, live[0].z]; stop = 45; }
    let fwd = 0, turn = 0;
    if (p.ai.reverseT > 0) { p.ai.reverseT -= DT; fwd = -1; turn = p.ai.reverseTurn; }
    else if (!(tg && dOf(tg) < 55 && !M.inBase)) [fwd, turn] = driveToward(w, p, goal[0], goal[1], 1, stop, DT);
    return { forward: fwd, turn, aimPoint: tg ? leadPoint(p, tg) : [p.x + Math.sin(p.yaw) * 50, 1.5, p.z + Math.cos(p.yaw) * 50], fire: !!tg };
  };
  let allWon = true, info = [], steps = 0, ms = 0, scrapOk = true, usedDrone = false;
  for (let n = 1; n <= MISSION_COUNT; n++) {
    if (CONFIG.missions.list[n - 1].kind === 'ambush' || n > 4) continue;       // 매복 미션과 미션 5~10 은 아래 [전술 지휘] 에서 깬다 (직접 조종은 게임에서 뺐다 — 규칙이 남아 있는 1~4 만 본다)
    const w = createWorld({ mode: 'mission', mission: n, seed: 3 });
    autoDeploy(w); startBattle(w);
    const t0 = performance.now();
    let t = 0;
    while (t < 480 && w.state === 'playing') {
      if (Math.abs(t - 15) < DT / 2) setOrder(w, 'advance');
      if (Math.round(t / DT) % 300 === 0) {
        const live = w.enemies.filter(e => e.alive);
        const at = live.find(e => e.enemyType === 'atgun') || live[0];
        if (at && (callSupport(w, 'strike', [at.x, 0, at.z]).ok || callSupport(w, 'recon', [at.x, 0, at.z]).ok)) usedDrone = true;
      }
      stepWorld(w, bot(w), DT); w.events.length = 0; t += DT; steps++;
    }
    ms += performance.now() - t0;
    if (w.state !== 'won') allWon = false;
    if (!(w.scrap > 0)) scrapOk = false;
    info.push(`${n}: ${w.state} ${Math.round(w.mission.time)}초 ★${w.mission.result ? w.mission.result.stars : 0} 손실 ${w.mission.losses} 체력 ${Math.round(w.player.hp)}`);
  }
  check(`직접 조종 봇이 점령 미션을 끝까지 깬다 (배치 → 전투 → 드론 → 점령)`, allWon && usedDrone, info.join(' / '));
  check('미션을 깨면 스크랩이 쌓인다 (보상 + 주운 것)', scrapOk);
  check('미션 시뮬레이션 1스텝 평균 1.5ms 미만', ms / steps < 1.5, `${(ms / steps).toFixed(3)}ms`);
}
{
  // 가만히 서 있기만 하면 이길 수 없다 (기지 점령은 내가 직접 해야 한다)
  const w = createWorld({ mode: 'mission', mission: 1, seed: 3 });
  autoDeploy(w); startBattle(w); setOrder(w, 'advance');
  run(w, {}, 240);
  check('내가 움직이지 않으면 아군만으로는 점령되지 않는다', w.state === 'playing' && w.mission.capture === 0);
}

console.log('\n[조준 도움 — 예측 조준 · 조준 보정]');
{
  // 사격장의 「이동 140m」 표적 (초속 5m 로 좌우 이동)
  const shoot = (useLead) => {
    const w = createWorld();
    clearRange(w, [5]);
    const t = w.targets[0], p = w.player;
    const aim = () => (useLead ? leadPoint(p, t) : [t.x, t.cfg.hull.y + 0.3, t.z]);
    t.rail.s = 0.3;
    run(w, () => ({ aimPoint: aim() }), 2); w.events = [];
    run(w, () => ({ aimPoint: aim(), fire: true }), DT);
    run(w, () => ({ aimPoint: aim() }), 1.5);
    return w.events.some(e => e.type === 'hit' && e.id === t.id);
  };
  check('움직이는 표적: 예측 지점을 쏘면 맞는다', shoot(true));
  check('움직이는 표적: 지금 있는 자리를 쏘면 빗나간다 (예측이 필요한 이유)', !shoot(false));
}
{
  const A = CONFIG.aim;
  const w = arena();
  const p = w.player;
  const e = dummy(w, 'main', 0, 60);
  const cam = [0, 5, -24];
  const toward = (deg) => {            // 적을 향한 방향에서 옆으로 deg 만큼 빗나간 조준선
    const to = [e.x - cam[0], aimHeight(e) - cam[1], e.z - cam[2]], len = Math.hypot(...to);
    const yaw = Math.atan2(to[0], to[2]) + deg * DEG, pitch = Math.asin(to[1] / len);
    return [Math.sin(yaw) * Math.cos(pitch), Math.sin(pitch), Math.cos(yaw) * Math.cos(pitch)];
  };
  const near = assistAim(w, cam, toward(A.assistTouch - 1), A.assistTouch);
  check(`조준 보정: 조준선이 적에서 ${A.assistTouch}° 안이면 그 적의 예측 지점을 겨눈다`, !!near && near.target === e && Math.abs(near.point[0] - e.x) < 0.01 && Math.abs(near.point[2] - e.z) < 0.01);
  check('조준 보정: 각도 밖이면 잡지 않는다', assistAim(w, cam, toward(A.assistTouch + 1.5), A.assistTouch) === null);
  check('조준 보정: 끄면(0°) 아무것도 잡지 않는다', assistAim(w, cam, toward(0), 0) === null);
  check('가만히 있는 적에는 예측 표시가 뜨지 않는다', leadHint(w, cam, toward(1)) === null);
  e.speed = 8; e.yaw = Math.PI / 2;
  const h = leadHint(w, cam, toward(1));
  check('움직이는 적에는 예측 표시가 앞쪽에 뜬다', !!h && h.target === e && h.point[0] - e.x > 1.5, `${h && (h.point[0] - e.x).toFixed(2)}m 앞`);
  e.speed = 0;
  w.walls = [{ id: 1, x: 0, z: 30, yaw: 0, hw: 12, hh: 3, hl: 0.5, y: 3, hp: 99999, maxHp: 99999, alive: true }];
  check('조준 보정: 벽 뒤의 적은 잡지 않는다', assistAim(w, cam, toward(0.5), A.assistTouch) === null);
  w.walls = [];
  const ally = createWorld({ mode: 'mission', mission: 1 });
  deployAlly(ally, 0, 'light');
  const al = ally.allies[0];
  ally.enemies = [];
  check('조준 보정: 아군은 잡지 않는다', assistAim(ally, [al.x, 5, al.z - 30], [0, -0.1, 0.995], 10) === null);
  check('조준 보정 각도: 폰이 PC보다 넓고, 조준경에서는 더 좁다', A.assistTouch > A.assistPc && A.sightMul < 1 && A.sightMul > 0);
}
{
  // 조준 보정으로 움직이는 적을 맞힌다: 조준선은 적이 "지금 있는 곳"을 따라가기만 한다
  const w = arena(); w.godMode = true;
  const p = w.player;
  const e = spawnEnemy(w, 'main', -30, 70, Math.PI / 2);
  e.def = { ...e.def, sight: 0 }; e.ai.post = null;
  const cam = [p.x, 5, p.z - 12];
  let hit = false;
  const step = (fire) => {
    e.speed = 7; e.x += 7 * DT;                           // 옆으로 초속 7m
    const to = [e.x - cam[0], aimHeight(e) - cam[1], e.z - cam[2]], len = Math.hypot(...to);
    const as = assistAim(w, cam, to.map(v => v / len), CONFIG.aim.assistTouch);
    stepWorld(w, { aimPoint: as ? as.point : [e.x, aimHeight(e), e.z], fire }, DT);
    e.x -= e.speed * DT * 0;                              // (적 AI 가 스스로 움직이지 않게 속도만 유지)
    if (w.events.some(ev => ev.type === 'hit' && ev.id === e.id && ev.byPlayer)) hit = true;
    w.events.length = 0;
  };
  e.cfg = { ...e.cfg, maxSpeed: 0, turnRate: 0, accel: 0, brake: 0 };
  for (let i = 0; i < 120; i++) step(false);
  step(true);
  for (let i = 0; i < 90; i++) step(false);
  check('조준 보정: 움직이는 적을 따라가며 쏘기만 해도 맞는다', hit);
}

console.log('\n[타격감 — 격파 슬로모션]');
{
  const F = CONFIG.feel;
  const w = arena();
  const e = dummy(w, 'main', 0, 40);
  const aim = [0, 1, 40];
  run(w, { aimPoint: aim }, 1.5); w.events = [];
  run(w, { aimPoint: aim, fire: true }, DT); run(w, { aimPoint: aim }, 0.5);
  const ev = w.events.find(x => x.type === 'destroyed' && x.id === e.id);
  check('내가 격파하면 슬로모션이 걸린다', !e.alive && !!ev && ev.byPlayer && w.slowmo === F.killSlow.time && F.killSlow.scale > 0 && F.killSlow.scale < 1);
  const w2 = arena();
  const e2 = dummy(w2, 'main', 0, 40);
  applyDamage(w2, e2, 9999, 123456);
  check('다른 쪽이 격파하면 슬로모션이 걸리지 않는다', !e2.alive && w2.slowmo === 0 && w2.events.some(x => x.type === 'destroyed' && !x.byPlayer));
  const w3 = createWorld();
  applyDamage(w3, w3.targets[0], 9999, w3.player.id);
  check('사격장 표적은 격파해도 슬로모션이 없다', w3.slowmo === 0);
}

console.log('\n[M3 스크랩]');
{
  // 빈 경기장: 적만 직접 세운다
  const field = () => {
    const w = arena();
    w.player.x = 0; w.player.z = 0; w.player.yaw = 0;
    return w;
  };
  const w = field();
  const e = spawnEnemy(w, 'main', 0, 40, Math.PI);
  w.events = [];
  applyDamage(w, e, 9999);
  const k = w.scraps[0];
  check('격파하면 그 자리에 스크랩이 떨어진다 (바로 쌓이지 않음)',
    w.scrap === 0 && w.scraps.length === 1 && k.amount === CONFIG.enemies.main.scrap && Math.hypot(k.x - e.x, k.z - e.z) < 6
    && w.events.some(ev => ev.type === 'scrapDrop'), `scrap ${w.scrap}, 땅 ${w.scraps.length}`);
  run(w, {}, 3);
  check('멀리 있으면 그대로 땅에 남는다', w.scrap === 0 && w.scraps.length === 1 && w.scraps[0].x === k.x && w.scraps[0].z === k.z);
  // 가까이 간다
  w.player.x = k.x; w.player.z = k.z - CONFIG.scrap.magnet + 1;
  w.events = [];
  run(w, {}, 1.5);
  check('가까이 가면 빨려와 흡수되고 스크랩이 쌓인다', w.scrap === CONFIG.enemies.main.scrap && w.scraps.length === 0 && w.events.some(ev => ev.type === 'scrapGet'), `scrap ${w.scrap}`);

  const w2 = field();
  const amounts = {};
  for (const type of ['scout', 'main', 'heavy', 'atgun']) {
    const t = spawnEnemy(w2, type, 60, 60, 0);
    applyDamage(w2, t, 9999);
    amounts[type] = w2.scraps[w2.scraps.length - 1].amount;
  }
  const d = spawnDrone(w2, -60, 60);
  w2.events = [];
  run(w2, { aimPoint: [0, 1, 50] }, DT);   // 드론이 아직 멀리 있을 때 기관총 대신 직접 피해
  const dz = d.z, dx = d.x;
  check('종류별 스크랩: 정찰 10 / 주력 20 / 중전차 40 / 대전차포 30',
    amounts.scout === 10 && amounts.main === 20 && amounts.heavy === 40 && amounts.atgun === 30, JSON.stringify(amounts));
  damageDrone(w2, d, 999);
  const last = w2.scraps[w2.scraps.length - 1];
  check('드론을 격추하면 그 아래 땅에 스크랩 5가 떨어진다', last.amount === 5 && Math.hypot(last.x - dx, last.z - dz) < 1, `${last.amount}`);

  const w3 = field();
  let total = 0;
  for (let i = 0; i < CONFIG.scrap.maxOnField + 15; i++) { dropScrap(w3, 50 + i, 50, 10); total += 10; }
  check(`땅의 스크랩은 ${CONFIG.scrap.maxOnField}개를 넘지 않고, 합친 금액은 그대로다`,
    w3.scraps.length === CONFIG.scrap.maxOnField && w3.scraps.reduce((a, s) => a + s.amount, 0) === total, `${w3.scraps.length}개`);
}

console.log('\n[M3 정비소]');
{
  // 미션을 시작하기 전(배치 단계)의 정비소
  const atShop = (scrap = 0, opts = {}) => {
    const w = createWorld({ mode: 'mission', scrap, ...opts });
    w.walls = []; w.rocks = []; w.crates = []; w.events = [];
    return w;
  };
  // 배치 단계를 벗어나 빈 전장에서 직접 움직여 본다
  const freeRun = (w) => { w.mission = null; w.enemies = []; w.pickups = []; };
  const U = CONFIG.upgrades, T = CONFIG.tanks.medium, C = CONFIG.command;
  {
    const w = atShop(1000), p = w.player;
    check('미션을 시작하기 전(배치 단계)에는 정비소를 열 수 있다', canShop(w) && w.mission.phase === 'deploy' && w.scrap === 1000);
    p.hp = 300;
    const r = buy(w, 'armor');
    check('장갑 강화: 최대 체력 500 → 550, 현재 체력도 +50, 스크랩 80 차감',
      r.ok && p.maxHp === 550 && p.hp === 350 && w.scrap === 920 && w.upgrades.armor === 1, `max ${p.maxHp}, hp ${p.hp}, scrap ${w.scrap}`);
    check('가격이 단계마다 오른다 (장갑 80 → 120, 장전 100 → 150, 엔진 70 → 105)',
      shopItem(w, 'armor').cost === 120 && upgradeCost('loader', 1) === 150 && upgradeCost('engine', 1) === 105 && upgradeCost('gun', 4) === 300);
  }
  {
    const w = atShop(99999), p = w.player;
    for (let i = 0; i < U.armor.max; i++) buy(w, 'armor');
    const scrap = w.scrap;
    const r = buy(w, 'armor');
    check('최대 5단계를 넘겨 살 수 없다 (5단계 = 체력 +50%)', !r.ok && r.why === 'max' && w.upgrades.armor === 5 && p.maxHp === 750 && w.scrap === scrap, `${p.maxHp}`);
    for (let i = 0; i < 9; i++) buy(w, 'engine');
    check('엔진은 최대 4단계', w.upgrades.engine === 4);
  }
  {
    const w = atShop(100), p = w.player;
    buy(w, 'loader');
    check('장전 장치: 장전 시간 2.0 → 1.84초', Math.abs(p.cfg.reload - 1.84) < 1e-9 && w.scrap === 0, `${p.cfg.reload}`);
    freeRun(w);
    w.events = [];
    const times = [];
    runLog(w, { aimPoint: [0, 1.5, 60], fire: true }, 6, (t) => {
      for (const e of w.events) if (e.type === 'fire' && e.player) times.push(t);
      w.events.length = 0;
    });
    const gap = times[1] - times[0];
    check('장전 장치: 실제 발사 간격이 1.84초로 줄어든다', times.length >= 3 && Math.abs(gap - 1.84) < 0.03, `${gap}`);
  }
  {
    // 포 강화: 같은 표적을 측면으로 쏴서 피해 비교
    const sideHit = (levels) => {
      const w = atShop(99999), p = w.player;
      for (let i = 0; i < levels; i++) buy(w, 'gun');
      freeRun(w);
      p.x = 0; p.z = 0; p.yaw = 0; p.turretYaw = 0;
      const e = dummy(w, 'heavy', 0, 40, Math.PI / 2);
      run(w, { aimPoint: [0, e.cfg.hull.y, 40] }, 1.5); w.events = [];
      run(w, { aimPoint: [0, e.cfg.hull.y, 40], fire: true }, DT); run(w, { aimPoint: [0, e.cfg.hull.y, 40] }, 1);
      const h = w.events.find(ev => ev.type === 'hit' && ev.byPlayer);
      return h ? h.dmg : -1;
    };
    const [d0, d1, d5] = rawDamage(() => [sideHit(0), sideHit(1), sideHit(5)]);
    check('포 강화: 실사격 피해 70 → 77 (1단계) → 105 (5단계)', d0 === 70 && d1 === 77 && d5 === 105, `${d0}, ${d1}, ${d5}`);
  }
  {
    const w = atShop(70), p = w.player;
    buy(w, 'engine');
    check('엔진: 최고 속도 12 → 12.84, 포탑 회전 60 → 66°/초',
      Math.abs(p.cfg.maxSpeed - T.maxSpeed * 1.07) < 1e-9 && Math.abs(p.cfg.turretRate - T.turretRate * 1.1) < 1e-9, `${p.cfg.maxSpeed}, ${p.cfg.turretRate}`);
    freeRun(w); p.x = 0; p.z = -60; p.yaw = 0;
    run(w, { forward: 1 }, 5);
    check('엔진: 실제로 더 빨리 달린다', Math.abs(p.speed - 12.84) < 0.01, `${p.speed}`);
    const y0 = p.turretYaw;
    run(w, { aimPoint: [p.x - 100, 1.5, p.z] }, 0.5);
    const rate = Math.abs(p.turretYaw - y0) / DEG / 0.5;
    check('엔진: 포탑이 실제로 더 빨리 돈다', Math.abs(rate - 66) < 1, `${rate}`);
  }
  {
    const w = atShop(79), p = w.player;
    w.events = [];
    const r = buy(w, 'armor');
    check('스크랩이 모자라면 살 수 없다 (스크랩·능력치 그대로)',
      !r.ok && r.why === 'scrap' && w.scrap === 79 && p.maxHp === 500 && w.events.some(e => e.type === 'shopDenied'));
  }
  {
    // 지휘 업그레이드
    const w = atShop(99999, { mission: 4 });
    const pts = deployPoints(w), s0 = w.scrap;
    check('정비소 항목: 내 탱크 4종 + 지휘 3종 (수리·고폭탄 묶음은 없앰)',
      shopItems(w).map(i => i.key).join(',') === 'armor,loader,gun,engine,deploy,drone,ally' && shopItem(w, 'repair') === null && shopItem(w, 'he') === null);
    check('배치 포인트: 한 단계에 +1, 가격 150', buy(w, 'deploy').ok && deployPoints(w) === pts + C.deploy.points && w.scrap === s0 - C.deploy.cost && w.cmd.deploy === 1 && shopItem(w, 'deploy').cost === C.deploy.cost + C.deploy.costStep);
    const rc = w.mission.support.recon.max, st = w.mission.support.strike.max;
    check('드론 지원: 정찰·자폭 각 +1회 (바로 반영)', buy(w, 'drone').ok && w.mission.support.recon.max === rc + 1 && w.mission.support.strike.max === st + 1 && w.mission.support.strike.charges === st + 1);
    deployAlly(w, 5, 'heavy');
    const a = w.allies[0], hp0 = a.maxHp;
    check('아군 강화: 이미 배치한 아군에도 바로 반영된다 (체력·피해 +12%)',
      buy(w, 'ally').ok && a.maxHp === Math.round(hp0 * (1 + C.ally.hp)) && a.hp === a.maxHp && Math.abs(a.cfg.damage - CONFIG.allies.types.heavy.damage * (1 + C.ally.damage)) < 1e-9, `${hp0} → ${a.maxHp}`);
    for (let i = 0; i < 9; i++) { buy(w, 'deploy'); buy(w, 'drone'); buy(w, 'ally'); }
    check('지휘 업그레이드도 최대 단계를 넘지 않는다', w.cmd.deploy === C.deploy.max && w.cmd.drone === C.drone.max && w.cmd.ally === C.ally.max && buy(w, 'ally').why === 'max');
  }
  {
    const w = atShop(1000);
    startBattle(w);
    const r = buy(w, 'armor');
    check('전투 중에는 살 수 없다', !canShop(w) && !r.ok && r.why === 'closed' && w.scrap === 1000 && w.player.maxHp === 500);
    const rw = createWorld({ mode: 'range' });
    rw.scrap = 1000;
    check('사격장에서는 정비소가 열리지 않는다', !canShop(rw) && !buy(rw, 'armor').ok);
  }
  {
    // 저장해 둔 스크랩·업그레이드로 시작한다 (값이 이상해도 안전하게)
    const w = createWorld({ mode: 'mission', scrap: 345, upgrades: { armor: 2, gun: 99, loader: -3, engine: 1.9 }, cmd: { deploy: 2, drone: 'x' } });
    check('저장된 스크랩·업그레이드 단계로 시작한다 (범위를 벗어난 값은 다듬는다)',
      w.scrap === 345 && w.upgrades.armor === 2 && w.upgrades.gun === U.gun.max && w.upgrades.loader === 0 && w.upgrades.engine === 1
      && w.cmd.deploy === 2 && w.cmd.drone === 0 && w.cmd.ally === 0 && w.player.maxHp === 600, JSON.stringify([w.upgrades, w.cmd]));
  }
}

console.log('\n[M3 탱크 해금]');
{
  const atShop = (opts = {}) => {
    const w = createWorld({ mode: 'mission', ...opts });
    w.walls = []; w.rocks = []; w.crates = []; w.events = [];
    return w;
  };
  const freeRun = (w) => { w.mission = null; w.enemies = []; w.pickups = []; };
  const w0 = atShop();
  check('처음에는 스틸혼만 탈 수 있다', w0.unlocked.length === 1 && w0.unlocked[0] === 'medium');
  const r0 = swapTank(w0, 'light');
  check('해금 전에는 바꿔 탈 수 없다', !r0.ok && r0.why === 'locked' && w0.tankKey === 'medium' && w0.player.cfg.name === '스틸혼');
  check('해금 조건: 미션 1 → 바이퍼, 미션 3 → 모놀리스', CONFIG.unlocks.light === 1 && CONFIG.unlocks.heavy === 3 && tankList(w0).find(t => t.key === 'heavy').unlockMission === 3);

  {
    const w = atShop({ unlocked: ['light'] }), p = w.player, L = CONFIG.tanks.light;
    const r = swapTank(w, 'light');
    check('정비소에서 바이퍼로 바꿔 타면 능력치가 바뀐다 (체력 320 · 피해 45 · 장전 1.2 · 속도 17 · 포탑 90)',
      r.ok && w.tankKey === 'light' && p.maxHp === 320 && p.hp === 320 && p.cfg.damage === L.damage && p.cfg.reload === L.reload
      && p.cfg.maxSpeed === L.maxSpeed && p.cfg.turretRate === L.turretRate && w.events.some(e => e.type === 'tankSwap'), `hp ${p.maxHp}`);
    freeRun(w); p.x = 0; p.z = -60; p.yaw = 0;
    run(w, { forward: 1 }, 5);
    check('바이퍼는 실제로 17 m/s 로 달린다', Math.abs(p.speed - 17) < 0.01, `${p.speed}`);
  }
  {
    const w = atShop({ unlocked: ['light', 'heavy'], scrap: 99999 }), p = w.player;
    buy(w, 'armor'); buy(w, 'armor'); buy(w, 'gun'); buy(w, 'loader'); buy(w, 'engine');
    const he = p.heAmmo;
    p.hp = Math.round(p.maxHp / 2);       // 600 중 300
    swapTank(w, 'heavy');
    const H = CONFIG.tanks.heavy;
    check('바꿔 타도 업그레이드 단계가 유지된다 (모놀리스 체력 850 × 1.2 = 1020, 피해 115 × 1.1)',
      w.upgrades.armor === 2 && p.maxHp === 1020 && Math.abs(p.cfg.damage - H.damage * 1.1) < 1e-9
      && Math.abs(p.cfg.reload - H.reload * 0.92) < 1e-9 && Math.abs(p.cfg.maxSpeed - H.maxSpeed * 1.07) < 1e-9, `max ${p.maxHp}, dmg ${p.cfg.damage}`);
    check('바꿔 탈 때 체력 비율이 유지된다 (50% → 50%), 고폭탄 수도 그대로', p.hp === 510 && p.heAmmo === he, `hp ${p.hp}`);
    swapTank(w, 'medium');
    check('다시 스틸혼으로 돌아올 수 있다 (업그레이드 그대로)', w.tankKey === 'medium' && p.maxHp === 600 && p.hp === 300);
    const list = tankList(w);
    check('탱크 목록: 3종, 지금 타는 탱크 표시', list.length === 3 && list.filter(t => t.current).length === 1 && list.every(t => t.unlocked));
    startBattle(w);
    const r = swapTank(w, 'light');
    check('전투 중에는 바꿔 탈 수 없다', !r.ok && r.why === 'closed' && w.tankKey === 'medium');
  }
  {
    // 모놀리스 실사격: 측면 115
    const w = atShop({ unlocked: ['light', 'heavy'] }), p = w.player;
    swapTank(w, 'heavy');
    freeRun(w); p.x = 0; p.z = 0; p.yaw = 0; p.turretYaw = 0;
    const e = dummy(w, 'heavy', 0, 40, Math.PI / 2);
    const aim = [0, e.cfg.hull.y, 40];
    run(w, { aimPoint: aim }, 1.5); w.events = [];
    rawDamage(() => { run(w, { aimPoint: aim, fire: true }, DT); run(w, { aimPoint: aim }, 1); });
    const h = w.events.find(ev => ev.type === 'hit' && ev.byPlayer);
    check('모놀리스의 포는 실제로 115 피해를 준다 (측면)', h && h.dmg === 115, `${h && h.dmg}`);
  }
  {
    const w = createWorld({ mode: 'mission', unlocked: ['light', '없는탱크'], tank: 'light' });
    check('저장된 해금 기록이 있으면 처음부터 그 탱크로 시작할 수 있다', w.tankKey === 'light' && w.player.maxHp === 320 && w.unlocked.length === 2);
    const w2 = createWorld({ mode: 'mission', tank: 'heavy' });
    check('해금하지 않은 탱크로는 시작할 수 없다', w2.tankKey === 'medium' && w2.player.maxHp === 500);
  }
}

console.log('\n[M3 보스 「요새전차」]');
{
  const B = CONFIG.enemies.boss, S = CONFIG.boss.sub;
  // 빈 경기장에 보스 하나. still: 움직이지도 보지도 않는 과녁 상태
  const bossArena = (x, z, yaw, still = false) => {
    const w = arena();
    w.player.x = 0; w.player.z = 0; w.player.yaw = 0; w.player.turretYaw = 0;
    const b = spawnEnemy(w, 'boss', x, z, yaw);
    if (still) { b.cfg = { ...b.cfg, maxSpeed: 0, reverseSpeed: 0, turnRate: 0 }; b.def = { ...b.def, sight: 0 }; }
    return [w, b];
  };
  {
    const [w, b] = bossArena(0, 100, Math.PI);
    const parts = tankBoxes(b).map(x => x.part);
    check('보스 체력 1200, 포탑 3개(주포탑 1 + 보조 2), 엔진 블록 1개',
      b.hp === 1200 && b.maxHp === 1200 && b.subs.length === 2 && parts.filter(p => p === 'turret').length === 1
      && parts.filter(p => p === 'sub').length === 2 && parts.filter(p => p === 'engine').length === 1, parts.join(','));
    w.godMode = true;
    let vmax = 0;
    runLog(w, {}, 10, () => { vmax = Math.max(vmax, Math.abs(b.speed)); });
    check('보스는 4 m/s 로 천천히 다가온다', vmax <= 4.0001 && vmax > 3.5 && b.z < 100 - 25, `최고 ${vmax.toFixed(2)}, z ${b.z.toFixed(1)}`);
  }
  {
    // 정면 50m: 세 포탑이 모두 쏜다
    const [w, b] = bossArena(0, 50, Math.PI);
    w.godMode = true;
    const shots = { main: [], 0: [], 1: [] };
    runLog(w, {}, 15, (t) => {
      for (const e of w.events) if (e.type === 'fire' && e.id === b.id) shots[e.sub ?? 'main'].push([t, e.damage]);
      w.events.length = 0;
    });
    check('포탑 3개가 각자 쏜다 (주포 피해 80, 보조 포탑 피해 20)',
      shots.main.length >= 3 && shots[0].length >= 3 && shots[1].length >= 3
      && shots.main.every(([, d]) => d === 80) && [...shots[0], ...shots[1]].every(([, d]) => d === 20),
      `주포 ${shots.main.length}발, 보조 ${shots[0].length}/${shots[1].length}발`);
    const gap = shots.main[1][0] - shots.main[0][0];
    check('보스 주포 장전 3.0초', Math.abs(gap - B.reload) < 0.1, `${gap.toFixed(2)}`);
    const subGap = shots[0][1][0] - shots[0][0][0];
    check('보조 포탑 장전 3.0초', Math.abs(subGap - 3.0) < 0.1 && S.reload === 3.0, `${subGap.toFixed(2)}`);
    check('보스 포탄에 맞으면 내 체력이 실제로 준다 (무적 아닐 때)', (() => {
      const [w2] = bossArena(0, 30, Math.PI);
      run(w2, {}, 12);
      return w2.player.hp < w2.player.maxHp;
    })());
  }
  {
    // 보스는 조준 오차가 일반 적보다 크다 (aimErrMul) — 주포가 너무 잘 맞던 것을 낮춤
    const [w, b] = bossArena(0, 45, Math.PI);
    w.godMode = true;
    const base = difficulty(1).aimErr, mul = B.aimErrMul, tol = CONFIG.ai.aimTolerance + 0.2;
    let maxDev = 0, n = 0;
    runLog(w, {}, 75, () => {
      for (const e of w.events) if (e.type === 'fire' && e.id === b.id && e.sub == null) {
        const want = Math.atan2(w.player.x - e.pos[0], w.player.z - e.pos[2]);
        const got = Math.atan2(e.dir[0], e.dir[2]);
        maxDev = Math.max(maxDev, Math.abs(Math.atan2(Math.sin(got - want), Math.cos(got - want))) / DEG); n++;
      }
      w.events.length = 0;
    });
    check(`보스 조준 오차는 일반 적의 ${mul}배 (±${base}° → ±${base * mul}°)`, mul === 1.5 && n >= 20 && maxDev <= base * mul + tol && maxDev > base + tol, `${n}발, 최대 ${maxDev.toFixed(1)}°`);
  }
  {
    // 보스도 「동시 사격 2대」에 들어간다 → 보스가 쏘는 동안 호위는 한 번에 1대만
    const [w, b] = bossArena(0, 45, Math.PI);
    w.godMode = true;
    const escorts = [-30, -15, 15, 30].map(x => spawnEnemy(w, 'main', x, 45, Math.PI));
    const recent = [];
    let maxEscort = 0, bossFired = 0, escortFired = 0;
    runLog(w, {}, 20, (t) => {
      for (const e of w.events) if (e.type === 'fire' && !e.player) {
        if (e.id === b.id) bossFired++; else { escortFired++; recent.push([t, e.id]); }
      }
      w.events.length = 0;
      const ids = new Set(recent.filter(([tt]) => t - tt < CONFIG.enemies.main.reload * 0.9).map(([, id]) => id));
      maxEscort = Math.max(maxEscort, ids.size);
    });
    check('보스가 나를 쏘는 동안 호위 전차는 한 번에 1대만 쏜다', bossFired >= 5 && escortFired >= 3 && maxEscort === 1, `보스 ${bossFired}발, 호위 ${escortFired}발, 동시 ${maxEscort}대`);
    void escorts;
  }
  {
    // 바로 뒤에 붙으면 보조 포탑은 못 쏘고(뒤쪽 120° 사각), 주포탑만 쏜다
    const [w, b] = bossArena(0, 30, 0, true);     // 보스가 나를 등지고 서 있다
    b.def = { ...b.def, sight: 120 };
    w.godMode = true;
    let main = 0, sub = 0;
    runLog(w, {}, 15, () => {
      for (const e of w.events) if (e.type === 'fire' && e.id === b.id) { if (e.sub == null) main++; else sub++; }
      w.events.length = 0;
    });
    check('보스 뒤쪽은 보조 포탑의 사각이다 (주포탑만 쏜다)', main >= 2 && sub === 0, `주포 ${main}, 보조 ${sub}`);
  }
  {
    // 엔진 2배: 같은 철갑탄으로 측면 / 뒤쪽 차체 / 뒤쪽 엔진
    const shot = (bossYaw, aimOf) => {
      const [w, b] = bossArena(0, 40, bossYaw, true);
      const aim = aimOf(b);
      run(w, { aimPoint: aim }, 2); w.events = [];
      run(w, { aimPoint: aim, fire: true }, DT); run(w, { aimPoint: aim }, 1);
      const h = w.events.find(e => e.type === 'hit' && e.byPlayer);
      return h ? { dmg: h.dmg, part: h.part, engine: h.engine, hp: b.hp } : {};
    };
    const side = shot(Math.PI / 2, (b) => [b.x, b.cfg.hull.y, b.z]);
    const eng = shot(0, (b) => { const e = engineBox(b); return [e.x, e.y, e.z]; });
    const rearHull = shot(0, (b) => [b.x + b.cfg.hull.w / 2 - 0.4, 0.6, b.z - b.cfg.hull.l / 2]);
    check('보스 뒤쪽 엔진은 2배 피해 (측면 70 → 엔진 140)', side.dmg === 70 && eng.dmg === 140 && eng.part === 'engine' && eng.engine === true && eng.hp === 1200 - 140,
      `측면 ${side.dmg}, 엔진 ${eng.dmg}(${eng.part})`);
    check('엔진을 벗어난 뒤쪽 차체는 보통 후면 피해 (1.5배 = 105)', rearHull.dmg === 105 && rearHull.part === 'hull', `${rearHull.dmg}(${rearHull.part})`);
  }
  {
    const [w, b] = bossArena(60, 60, 0, true);
    applyDamage(w, b, 1199);
    check('체력이 남아 있으면 보스는 죽지 않는다', b.alive && b.hp === 1);
    applyDamage(w, b, 1);
    const drop = w.scraps[w.scraps.length - 1];
    check('보스를 격파하면 스크랩 200이 떨어진다', !b.alive && drop && drop.amount === 200, `${drop && drop.amount}`);
  }
  {
    // 보스는 벽에 막히지 않고 부수고 온다
    const [w, b] = bossArena(0, 90, Math.PI);
    w.godMode = true;
    const wall = { id: 999001, x: 0, z: 60, yaw: 0, hw: 6, hh: 1.4, hl: 0.45, y: 1.4, hp: 400, maxHp: 400, alive: true };
    w.walls = [wall];
    run(w, {}, 20);
    check('보스는 벽을 부수고 다가온다', !wall.alive && b.z < 58, `벽 ${wall.alive ? '남음' : '부서짐'}, z ${b.z.toFixed(1)}`);
  }
}

console.log('\n[M4 치명타 · 엔진 손상] (한 방 격파를 껐을 때의 규칙 — 켜 두면 적이 먼저 격파되어 나오지 않는다)');
rawDamage(() => {
  const C = CONFIG.crit;
  // 적 한 대를 세워 두고, 지정한 면 바로 앞에서 내 철갑탄을 한 발 맞힌다. roll = 주사위 값(0~1) 고정
  const shotAt = (type, face, roll, opt = {}) => {
    const w = arena(); w.godMode = true;
    const e = spawnEnemy(w, type, 0, 40, 0);
    e.def = { ...e.def, sight: 0 };
    if (opt.hp) e.hp = opt.hp;
    if (roll != null) w.rng = () => roll;
    const h = e.cfg.hull, x = opt.x ?? 0, y = opt.y ?? 1.0;
    const from = { rear: [[x, y, 40 - h.l / 2 - 2], [0, 0, 1]], front: [[x, y, 40 + h.l / 2 + 2], [0, 0, -1]], side: [[-(h.w / 2 + 2), y, 40], [1, 0, 0]] }[face];
    w.events = [];
    spawnShell(w, from[0], from[1], 'AP', w.player, 70);
    stepWorld(w, {}, DT);
    return { w, e, hit: w.events.find(v => v.type === 'hit' && v.id === e.id), crit: w.events.find(v => v.type === 'crit') };
  };
  {
    const a = shotAt('heavy', 'rear', 0.10);
    check('후면 명중 + 주사위 15% 안 → 치명타(엔진 손상 5초)', a.hit && a.hit.face === 'rear' && a.hit.crit === true && !!a.crit && a.crit.id === a.e.id && a.e.engineDmg === C.duration && C.duration === 5 && C.chance === 0.15,
      `face ${a.hit && a.hit.face}, engineDmg ${a.e.engineDmg}`);
    const b = shotAt('heavy', 'rear', 0.20);
    check('후면 명중이어도 주사위가 15% 밖이면 치명타 없음', b.hit && b.hit.face === 'rear' && !b.hit.crit && !b.crit && b.e.engineDmg === 0);
    check('치명타는 피해량을 바꾸지 않는다 (후면 1.5배 = 105 그대로)', a.hit.dmg === 105 && b.hit.dmg === 105, `${a.hit.dmg}, ${b.hit.dmg}`);
  }
  {
    const f = shotAt('heavy', 'front', 0), s = shotAt('heavy', 'side', 0);
    check('정면·측면 명중은 치명타가 나지 않는다', f.hit && f.hit.face === 'front' && !f.crit && s.hit && s.hit.face === 'side' && !s.crit && f.e.engineDmg === 0 && s.e.engineDmg === 0,
      `정면 ${f.hit && f.hit.face}, 측면 ${s.hit && s.hit.face}`);
  }
  {
    const boss = shotAt('boss', 'rear', 0, { x: CONFIG.bossBody.hull.w / 2 - 0.4, y: 0.6 });
    const gun = shotAt('atgun', 'rear', 0);
    check('보스와 대전차포는 치명타가 나지 않는다', boss.hit && boss.hit.face === 'rear' && !boss.crit && boss.e.engineDmg === 0 && gun.hit && !gun.crit && gun.e.engineDmg === 0,
      `보스 ${boss.hit && boss.hit.face}, 대전차포 ${gun.hit && gun.hit.face}`);
    const dead = shotAt('scout', 'rear', 0, { hp: 50 });
    check('그 한 발로 격파되면 치명타 표시를 하지 않는다', !dead.e.alive && !dead.crit && !dead.hit.crit);
  }
  {
    // 내가 후면에 맞아도 느려지지 않는다
    const w = arena();
    w.player.x = 0; w.player.z = 0; w.player.yaw = 0; w.player.turretYaw = 0;
    const e = spawnEnemy(w, 'main', 0, -60, 0);
    w.rng = () => 0; w.events = [];
    spawnShell(w, [0, 1.0, -(w.player.cfg.hull.l / 2 + 2)], [0, 0, 1], 'AP', e, 45);
    stepWorld(w, {}, DT);
    const ph = w.events.find(v => v.type === 'hit' && v.id === w.player.id);
    check('내 탱크는 후면에 맞아도 엔진 손상이 없다', ph && ph.face === 'rear' && !ph.crit && w.player.engineDmg === 0 && !w.events.some(v => v.type === 'crit'), `${ph && ph.face}`);
  }
  {
    // 엔진 손상 중 최고 속도 50%
    const w = arena();
    const e = spawnEnemy(w, 'main', 0, 0, 0);
    w.player.x = 80; w.player.z = 80;
    e.engineDmg = C.duration;
    for (let i = 0; i < 300; i++) moveTank(w, e, 1, 0, DT);
    const slowSp = e.speed;
    e.engineDmg = 0;
    for (let i = 0; i < 300; i++) moveTank(w, e, 1, 0, DT);
    check('엔진 손상 중에는 최고 속도가 50% (주력 전차 10 → 5 m/s)', Math.abs(slowSp - 5) < 1e-6 && Math.abs(e.speed - 10) < 1e-6 && C.slow === 0.5, `${slowSp} → ${e.speed}`);
  }
  {
    // 5초 뒤 회복
    const a = shotAt('heavy', 'rear', 0);
    a.w.rng = () => 0.5;
    run(a.w, {}, C.duration - 0.2);
    const mid = a.e.engineDmg;
    run(a.w, {}, 0.4);
    check('엔진 손상은 5초 뒤 풀린다', mid > 0 && a.e.engineDmg === 0, `4.8초 ${mid.toFixed(2)}, 5.2초 ${a.e.engineDmg}`);
    // 손상 중 다시 치명타 → 시간이 다시 5초로
    const b = shotAt('heavy', 'rear', 0);
    run(b.w, {}, 3);
    spawnShell(b.w, [b.e.x - Math.sin(b.e.yaw) * (b.e.cfg.hull.l / 2 + 2), 1.0, b.e.z - Math.cos(b.e.yaw) * (b.e.cfg.hull.l / 2 + 2)], [Math.sin(b.e.yaw), 0, Math.cos(b.e.yaw)], 'AP', b.w.player, 70);
    stepWorld(b.w, {}, DT);
    check('손상 중에 다시 치명타가 나면 5초가 새로 시작된다', Math.abs(b.e.engineDmg - C.duration) < 0.05, `${b.e.engineDmg}`);
  }
  {
    // 실제 주사위로 2000발: 15% 근처
    const w = arena(); w.godMode = true;
    const e = spawnEnemy(w, 'heavy', 0, 40, 0);
    e.def = { ...e.def, sight: 0 }; e.cfg = { ...e.cfg, turnRate: 0 };
    let crits = 0;
    const N = 2000;
    for (let i = 0; i < N; i++) {
      e.hp = e.maxHp; e.x = 0; e.z = 40; e.yaw = 0; e.speed = 0; w.events = [];
      spawnShell(w, [0, 1.0, 40 - e.cfg.hull.l / 2 - 2], [0, 0, 1], 'AP', w.player, 70);
      stepWorld(w, {}, DT);
      if (w.events.some(v => v.type === 'crit')) crits++;
    }
    check('후면 2000발 중 치명타 비율이 15% 근처 (12~18%)', crits / N > 0.12 && crits / N < 0.18, `${(crits / N * 100).toFixed(1)}%`);
  }
});

console.log('\n[M4 사운드 — 사건 → 효과음 대응]');
{
  const A = CONFIG.audio;
  const L = { x: 0, z: 0, yaw: 0, playerId: 1 };       // 내 탱크 (0,0), 카메라는 +z 를 본다
  const one = (ev) => cuesFor(ev, L)[0] || null;
  const name = (ev) => { const c = one(ev); return c ? c.cue : null; };
  check('효과음 설계도가 대응표의 모든 이름을 만들 수 있다', CUES.every(c => typeof RECIPES[c] === 'function') && CUES.length >= 30, CUES.filter(c => typeof RECIPES[c] !== 'function').join(','));
  {
    const mine = one({ type: 'fire', player: true, pos: [0, 2, 3] });
    const near = one({ type: 'fire', player: false, pos: [0, 2, 20] }), far = one({ type: 'fire', player: false, pos: [0, 2, 120] });
    check('내 주포 = 가장 큰 소리, 적 포성은 멀수록 작다', mine.cue === 'fire' && mine.vol === 1 && near.cue === 'fireFar' && near.vol > far.vol && far.vol > 0, `${near.vol.toFixed(2)} > ${far.vol.toFixed(2)}`);
    check('들리는 거리(170m) 밖의 포성은 나지 않는다', cuesFor({ type: 'fire', player: false, pos: [0, 2, A.hearDist + 5] }, L).length === 0 && distGain(A.refDist) === 0.5);
    check('보스 보조 포탑은 작은 포성', name({ type: 'fire', player: false, sub: 0, pos: [0, 2, 20] }) === 'fireSmall');
  }
  {
    const r = one({ type: 'explosion', pos: [-40, 1, 40] }), l = one({ type: 'explosion', pos: [40, 1, 40] }), c = one({ type: 'explosion', pos: [0, 1, 40] });
    check('화면 오른쪽에서 난 소리는 오른쪽, 왼쪽은 왼쪽에서 들린다', r.pan > 0.3 && l.pan < -0.3 && Math.abs(c.pan) < 1e-9, `${r.pan.toFixed(2)} / ${l.pan.toFixed(2)}`);
    const back = cuesFor({ type: 'explosion', pos: [-40, 1, 40] }, { ...L, yaw: Math.PI })[0];
    check('카메라를 뒤로 돌리면 좌우가 바뀐다', back.pan < -0.3, `${back.pan.toFixed(2)}`);
  }
  {
    const hitFar = one({ type: 'hit', byPlayer: true, id: 9, pos: [0, 1, 150] });
    const eng = one({ type: 'hit', byPlayer: true, id: 9, engine: true, pos: [0, 1, 30] });
    check('내가 맞힌 금속음은 멀어도 들린다 (최소 크기 보장)', hitFar.cue === 'clang' && hitFar.vol >= A.feedbackMin && eng.cue === 'clangBig', `${hitFar.vol}`);
    check('도탄·치명타는 각자 다른 소리', name({ type: 'ricochet', byPlayer: true, pos: [0, 1, 30] }) === 'ricochet' && name({ type: 'crit', id: 9, pos: [0, 1, 30] }) === 'crit');
    const weak = one({ type: 'playerHit', dmg: 20 }), strong = one({ type: 'playerHit', dmg: 120 });
    check('피격음은 피해가 클수록 크다', weak.cue === 'hurt' && strong.vol > weak.vol && strong.vol <= 1, `${weak.vol.toFixed(2)} → ${strong.vol.toFixed(2)}`);
    check('같은 사건에 소리가 겹치지 않는다 (내가 맞은 hit · 드론 자폭은 다른 사건이 소리를 낸다)',
      cuesFor({ type: 'hit', byPlayer: false, id: 1, pos: [0, 1, 0] }, L).length === 0 && cuesFor({ type: 'droneBoom', pos: [0, 1, 3] }, L).length === 0);
  }
  {
    check('미션 시작 나팔 / 점령 시작 / 점령 완료 / 승패', name({ type: 'missionStart', n: 1 }) === 'horn' && name({ type: 'captureStart' }) === 'capture'
      && name({ type: 'captured' }) === 'clear' && name({ type: 'gameOver', won: true }) === 'win' && name({ type: 'gameOver', won: false }) === 'lose');
    check('배치·지휘·드론: 놓기 / 빼기 / 거절 / 명령 / 집중 사격 / 드론 호출 / 정찰 도착',
      name({ type: 'deployed' }) === 'place' && name({ type: 'undeployed' }) === 'click' && name({ type: 'deployDenied' }) === 'deny' && name({ type: 'cmdDenied' }) === 'deny'
      && name({ type: 'order', order: 'advance' }) === 'order' && name({ type: 'focus' }) === 'focus' && name({ type: 'support', kind: 'strike' }) === 'radio' && name({ type: 'reconOn', pos: [0, 0, 50] }) === 'ping');
    const kill = cuesFor({ type: 'destroyed', id: 9, kind: 'enemy', enemyType: 'main', byPlayer: true, pos: [0, 1, 150] }, L).map(c => c.cue);
    const byAlly = cuesFor({ type: 'destroyed', id: 9, kind: 'enemy', enemyType: 'main', byPlayer: false, pos: [0, 1, 40] }, L).map(c => c.cue);
    const lost = cuesFor({ type: 'destroyed', id: 8, kind: 'ally', team: 'player', pos: [0, 1, 40] }, L).map(c => c.cue);
    check('내가 격파하면 멀어도 폭발 + 격파 확인음, 아군이 격파하면 폭발만, 아군을 잃으면 알림음', kill.join() === 'destroyed,kill' && byAlly.join() === 'destroyed' && lost.join() === 'destroyed,allyDown');
    check('대전차포 조준 경고는 나를 겨눌 때만 울린다', name({ type: 'atWarn', target: L.playerId }) === 'warn' && name({ type: 'atWarn', target: 777 }) === null);
    const V = A.vibrate;
    check('폰 진동: 내 발사 · 내가 맞음 · 내가 맞힘 · 내가 격파 (아군·남의 것은 없음)',
      vibrateFor({ type: 'fire', player: true }, L) === V.fire && vibrateFor({ type: 'fire', player: false, team: 'player' }, L) === 0
      && vibrateFor({ type: 'playerHit', dmg: 30 }, L) === V.hit && vibrateFor({ type: 'hit', byPlayer: true, id: 9 }, L) === V.hitEnemy && vibrateFor({ type: 'hit', byPlayer: false, id: 9 }, L) === 0
      && vibrateFor({ type: 'destroyed', byPlayer: true, kind: 'enemy', id: 9 }, L) === V.kill && vibrateFor({ type: 'destroyed', kind: 'ally', id: 8 }, L) === 0);
    check('정비소: 구매·거절·바꿔 타기·해금, 전투: 스크랩·보급·경고', name({ type: 'bought' }) === 'buy' && name({ type: 'shopDenied' }) === 'deny' && name({ type: 'tankSwap' }) === 'swap'
      && name({ type: 'unlock' }) === 'unlock' && name({ type: 'scrapGet', pos: [0, 0, 0] }) === 'coin' && name({ type: 'pickup', pos: [0, 0, 0] }) === 'pickup'
      && name({ type: 'atWarn' }) === 'warn' && name({ type: 'droneArm', pos: [0, 2, 3] }) === 'arm' && name({ type: 'swapDenied', why: 'same' }) === null);
    check('격파: 일반 폭발 / 보스는 큰 연쇄 폭발', name({ type: 'destroyed', id: 9, enemyType: 'main', pos: [0, 1, 40] }) === 'destroyed' && name({ type: 'destroyed', id: 9, enemyType: 'boss', pos: [0, 1, 40] }) === 'bossDown');
  }
  {
    // 실제 한 판에서 나오는 모든 사건이 아는 효과음으로만 바뀐다
    const w = createWorld({ mode: 'mission', mission: 4 });
    const used = new Set(), bad = [];
    const hear = () => {
      const ear = { x: w.player.x, z: w.player.z, yaw: w.player.turretYaw, playerId: w.player.id };
      for (const ev of w.events) for (const c of cuesFor(ev, ear)) {
        used.add(c.cue);
        if (!CUES.includes(c.cue) || !(c.vol > 0 && c.vol <= 1) || !(Math.abs(c.pan) <= 1)) bad.push(`${ev.type}→${c.cue} ${c.vol}`);
      }
      w.events.length = 0;
    };
    w.godMode = true;
    autoDeploy(w); deployAlly(w, 0, 'heavy'); hear();
    startBattle(w); setOrder(w, 'advance'); callSupport(w, 'strike', [0, 0, 40]); hear();
    runLog(w, () => {
      const p = w.player; let best = null, bd = 1e9;
      for (const e of w.enemies) if (e.alive) { const d = Math.hypot(e.x - p.x, e.z - p.z); if (d < bd) { bd = d; best = [e.x, aimHeight(e), e.z]; } }
      return { aimPoint: best, fire: !!best, mg: true, forward: 1 };
    }, 90, hear);
    check('실제 전투 90초: 모든 사건이 아는 효과음·정상 크기로 바뀐다',
      bad.length === 0 && ['fire', 'fireFar', 'mg', 'horn', 'place', 'deny', 'order', 'radio', 'destroyed'].every(c => used.has(c)) && used.size >= 12, `${[...used].join(',')} ${bad.slice(0, 3).join(' | ')}`);
  }
}

console.log('\n[M4 텍스처 파일]');
{
  // JPEG 머리말에서 가로·세로를 읽는다
  const jpegSize = (buf) => {
    for (let i = 2; i < buf.length - 9;) {
      if (buf[i] !== 0xff) return null;
      const m = buf[i + 1], len = buf.readUInt16BE(i + 2);
      if (m >= 0xc0 && m <= 0xcf && m !== 0xc4 && m !== 0xc8 && m !== 0xcc) return [buf.readUInt16BE(i + 7), buf.readUInt16BE(i + 5)];
      i += 2 + len;
    }
    return null;
  };
  const root = new URL('../', import.meta.url);
  const pow2 = (n) => n > 0 && (n & (n - 1)) === 0;
  let total = 0;
  // 땅(사막) · 길 · 벽 + 설원의 땅
  const tiles = { ground: CONFIG.look.ground, road: CONFIG.look.road, wall: CONFIG.look.wall, 'snow ground': CONFIG.look.themes.snow.ground };
  for (const key of Object.keys(tiles)) {
    const L = tiles[key], file = new URL(L.url, root);
    const ok = existsSync(file);
    const buf = ok ? readFileSync(file) : null;
    const sz = buf ? jpegSize(buf) : null;
    if (buf) total += buf.length;
    check(`${key}: ${L.url} 이 있고, 정사각형 2의 거듭제곱 크기(최대 1024), 타일 길이가 정해져 있다`,
      ok && sz && sz[0] === sz[1] && pow2(sz[0]) && sz[0] <= 1024 && L.tile > 0 && typeof L.color === 'number', `${sz}`);
  }
  // 요철(노멀) 그림: 질감마다 한 장씩, 정사각형 2의 거듭제곱(최대 512), 세기가 정해져 있다
  for (const key of Object.keys(tiles)) {
    const L = tiles[key], file = L.bump ? new URL(L.bump, root) : null, buf = file && existsSync(file) ? readFileSync(file) : null, sz = buf ? jpegSize(buf) : null;
    if (buf) total += buf.length;
    check(`${key}: 요철 그림 ${L.bump} 이 있고, 정사각형 2의 거듭제곱 크기(최대 512), 세기(relief)가 정해져 있다`,
      !!buf && sz && sz[0] === sz[1] && pow2(sz[0]) && sz[0] <= 512 && L.relief > 0 && L.relief <= 3 && L.bump !== L.url, `${sz}`);
  }
  {
    const ssrc = readFileSync(new URL('../js/scenery.js', import.meta.url), 'utf8'), msrc = readFileSync(new URL('../js/main.js', import.meta.url), 'utf8');
    check('요철 그림은 색 그림과 같은 간격으로 깔고(못 받으면 요철 없이), 가장 낮은 화질까지 내려가면 끈다',
      ssrc.includes('mat.normalMap = mat.userData.bump') && ssrc.includes('export function setRelief') && msrc.includes('R.setRelief(false)') && CONFIG.look.quality.reliefOffAtMin === true
      && existsSync(new URL('../tools/textures/bump.py', import.meta.url)));
  }
  check(`텍스처 8장(질감 4 + 요철 4) 전체 용량 ${Math.round(CONFIG.perf.textureBytes / 1024)}KB 이하 (폰에서 빨리 받게)`, total > 0 && total <= CONFIG.perf.textureBytes, `${Math.round(total / 1024)}KB`);
  check('테마마다 땅 그림이 다르다 (사막 = 모래, 설원 = 눈) — 길·벽 그림은 같이 쓴다', CONFIG.look.ground.url !== CONFIG.look.themes.snow.ground.url && CONFIG.look.themes.snow.ground.url === 'textures/snow.jpg' && CONFIG.look.ground.url === 'textures/sand.jpg'
    && CONFIG.look.themes.snow.road.url === CONFIG.look.road.url && !CONFIG.look.themes.desert.ground);
}

console.log('\n[M4 탱크 모델 — 생김새와 판정이 어긋나지 않는다]');
{
  // 모델은 화면 전용이지만 three.js 도형 계산은 브라우저 없이도 돈다 → 크기·삼각형 수를 숫자로 확인
  const tris = (o) => { let n = 0; o.traverse((c) => { if (c.isMesh) n += (c.geometry.index ? c.geometry.index.count : c.geometry.attributes.position.count) / 3; }); return n; };
  const meshes = (o) => { let n = 0; o.traverse((c) => { if (c.isMesh) n++; }); return n; };
  const box = (objs) => { const b = new THREE.Box3(); objs.forEach((o) => b.expandByObject(o)); return b; };
  const col = [0x667744, 0x333322];
  const list = [
    ...Object.keys(CONFIG.tanks).map((k) => ['내 ' + CONFIG.tanks[k].cls, CONFIG.tanks[k], k, false]),
    ...['scout', 'main', 'heavy', 'boss'].map((k) => ['적 ' + CONFIG.enemies[k].name, enemyCfg(k), CONFIG.enemies[k].body, k === 'boss']),
  ];
  const over = CONFIG.perf.modelOverhang;
  const shapes = new Set();
  for (const [name, cfg, style, boss] of list) {
    const v = makeVehicleMesh(cfg, col, style);
    if (boss) addBossParts(v, cfg, col);
    v.group.updateMatrixWorld(true);
    const n = tris(v.group);
    const hb = box(v.group.children.filter((c) => c.isMesh));
    const tb = box(v.turret.children.filter((c) => c.isMesh));
    const h = cfg.hull, tu = cfg.turret;
    const rear = h.l / 2 + (cfg.engine ? cfg.engine.l - cfg.engine.overlap : 0);   // 보스는 뒤로 튀어나온 엔진 블록(약점 판정)까지
    const hullOk = hb.max.x <= h.w / 2 + over && hb.min.x >= -h.w / 2 - over && hb.max.z <= h.l / 2 + over && hb.min.z >= -rear - over
      && hb.max.x >= h.w / 2 - over && hb.max.z >= h.l / 2 - over && hb.min.z <= -rear + over && hb.max.y >= h.y + h.h / 2 - over;
    const turOk = tb.max.x <= tu.w / 2 + over && tb.min.x >= -tu.w / 2 - over && tb.max.z <= -tu.back + tu.l / 2 + over && tb.min.z >= -tu.back - tu.l / 2 - over
      && tb.max.x >= tu.w / 2 - over && tb.min.y <= tu.y - tu.h / 2 + over;
    check(`${name}: 삼각형 ${n}개 ≤ ${CONFIG.perf.tankTriangles}, 차체·포탑이 판정 상자와 ${over}m 안에서 맞는다`,
      n > 300 && n <= CONFIG.perf.tankTriangles && hullOk && turOk,
      `tris ${n} hull ${[hb.min.x, hb.max.x, hb.min.z, hb.max.z].map((x) => x.toFixed(2))} turret ${[tb.min.x, tb.max.x, tb.min.z, tb.max.z].map((x) => x.toFixed(2))}`);
    // 포탑 회전축·포 기울임 축이 sim 의 turretPivot·muzzlePos 계산과 같은 자리
    const t = { x: 0, z: 0, yaw: 0, turretYaw: 0, gunPitch: 0, cfg };
    const piv = turretPivot(t), mz = muzzlePos(t);
    const gp = new THREE.Vector3(); v.gunPivot.getWorldPosition(gp);
    const tip = box([v.barrel]).max.z;
    check(`${name}: 포탑 축·포구 위치가 시뮬레이션과 같다 (포신 끝 오차 0.5m 이내)`,
      Math.abs(v.turret.position.y - piv[1]) < 1e-6 && Math.abs(v.turret.position.z - piv[2]) < 1e-6
      && Math.abs(gp.z - (mz[2] - cfg.gunLength)) < 1e-6 && Math.abs(tip - mz[2]) <= 0.5, `tip ${tip.toFixed(2)} muzzle ${mz[2].toFixed(2)}`);
    if (!boss) check(`${name}: 그리기 호출을 아끼게 메시 4개(차체·포탑·포방패·포신)`, meshes(v.group) === 4, `${meshes(v.group)}`);
    shapes.add(`${style}:${n}`);
  }
  check('경·중형·중전차·보스 생김새가 서로 다르다 (삼각형 수가 모두 다름)', new Set([...shapes].map((s) => s.split(':')[1])).size === 4, [...shapes].join(' '));
  const at = makeVehicleMesh(enemyCfg('atgun'), col, 'atgun');
  const dr = makeDroneMesh();
  check('대전차포·드론 모델도 만들어지고 탱크 상한 안', tris(at.group) > 100 && tris(at.group) <= CONFIG.perf.tankTriangles && tris(dr.group) > 20 && tris(dr.group) <= CONFIG.perf.tankTriangles,
    `${tris(at.group)} ${tris(dr.group)}`);
  // 최악 장면(미션: 내 탱크 + 아군 최대 + 적 최대) 을 전부 가장 무거운 모델로 쳐도 삼각형 상한의 일부
  const worst = Math.max(...list.map(([, cfg, style, boss]) => { const v = makeVehicleMesh(cfg, col, style); if (boss) addBossParts(v, cfg, col); return tris(v.group); }));
  const FIELD = 1 + CONFIG.missions.maxAllies + CONFIG.missions.maxEnemies;
  check(`코드 조립 탱크 ${FIELD}대가 모두 가장 무거운 모델이어도 삼각형 상한의 1/4 이하`, worst * FIELD <= CONFIG.perf.maxTriangles / 4, `${worst * FIELD}`);
}

console.log('\n[실사풍 3D 모델 (models/) — 파일이 온전하고 판정과 어긋나지 않는다]');
{
  const M = CONFIG.look.models, over = CONFIG.perf.modelOverhang;
  const dir = new URL('../' + M.dir, import.meta.url);
  let bytes = 0, maxTris = 0;
  const seen = new Set();
  for (const name of M.names) {
    const file = (ext) => new URL(name + ext, dir);
    const have = ['.json', '.bin', '.jpg'].every((e) => existsSync(file(e)));
    check(`${name}: 모델 파일 3개(json·bin·jpg)가 있다`, have);
    if (!have) continue;
    bytes += ['.json', '.bin', '.jpg'].reduce((a, e) => a + statSync(file(e)).size, 0);
    const meta = JSON.parse(readFileSync(file('.json'), 'utf8'));
    const raw = readFileSync(file('.bin'));
    const parts = decodeModel(meta, raw.buffer.slice(raw.byteOffset, raw.byteOffset + raw.byteLength));
    const fit = modelFit(CONFIG, name), h = fit.hull, tu = fit.turret;
    // 판정 상자 숫자를 바꾸고 모델을 다시 만들지 않으면 여기서 걸린다
    check(`${name}: 만들 때 쓴 판정 크기가 지금 config 와 같다 (다르면 node tools/models/build.mjs)`, JSON.stringify(meta.fit) === JSON.stringify(fit));
    const n = parts.hull.tris + parts.turret.tris + parts.gun.tris;
    maxTris = Math.max(maxTris, n); seen.add(n);
    const idxOk = Object.values(parts).every((p) => p.idx.length === p.tris * 3 && Math.max(...p.idx) < p.pos.length / 3
      && p.nor.every((v) => Math.abs(v) <= 1.001) && p.uv.every((v) => v >= 0 && v <= 1));
    const hb = partBounds(parts.hull), tb = partBounds(parts.turret), gb = partBounds(parts.gun);
    const top = h.y + h.h / 2;
    // 장식(판정 없음)이 뒤로 더 나와도 되는 길이: 대전차포의 다리·포 뒷부분만 (config.look.models.decor). 나머지 면은 똑같이 ${over}m
    const dec = (M.decor || {})[name] || {}, rearOk = (min, half, extra = 0) => min + half >= -(over + extra) && min + half <= over;
    const hullOk = Math.abs(hb.max[0] - h.w / 2) <= over && Math.abs(hb.min[0] + h.w / 2) <= over && Math.abs(hb.max[2] - h.l / 2) <= over && rearOk(hb.min[2], h.l / 2, dec.hullRear)
      && Math.abs(hb.min[1]) < 0.01 && Math.abs(hb.max[1] - top) <= over;
    const turOk = Math.abs(tb.max[0] - tu.w / 2) <= over && Math.abs(tb.min[0] + tu.w / 2) <= over && Math.abs(tb.max[2] - tu.l / 2) <= over && rearOk(tb.min[2], tu.l / 2, dec.turretRear)
      && Math.abs(tb.max[1] - tu.h / 2) <= over && Math.abs(tb.min[1] + tu.h / 2) <= over;
    check(`${name}: 삼각형 ${n}개 ≤ ${CONFIG.perf.tankTriangles}, 자료가 온전하고 차체·포탑이 판정 상자와 ${over}m 안에서 맞는다${dec.hullRear ? ' (뒤쪽 다리·포 뒷부분은 장식)' : ''}`,
      n > 1000 && n <= CONFIG.perf.tankTriangles && n === meta.tris && idxOk && hullOk && turOk,
      `tris ${n} idx ${idxOk} hull ${[...hb.min, ...hb.max].map((x) => x.toFixed(2))} turret ${[...tb.min, ...tb.max].map((x) => x.toFixed(2))}`);
    // 포신: 기울임 축에서 시작해 포구가 정확히 gunLength (sim 의 muzzlePos 와 같은 자리), 좌우·위아래로 치우치지 않는다
    check(`${name}: 포신 끝이 시뮬레이션의 포구 위치와 같다 (오차 5cm 이내)`,
      Math.abs(gb.max[2] - fit.gunLength) <= 0.05 && gb.min[2] < 0.6 && gb.min[2] > -0.6 && Math.abs(gb.max[0] + gb.min[0]) < 0.2 && gb.max[1] < 0.6 && gb.min[1] > -0.8,
      `gun ${[...gb.min, ...gb.max].map((x) => x.toFixed(2))} L ${fit.gunLength}`);
  }
  check(`모델 ${M.names.length}종의 생김새가 서로 다르다`, seen.size === M.names.length, [...seen].join(' '));
  check('장식 예외는 대전차포에만 있다 (탱크는 예외 없이 판정 상자에 맞춘다)', Object.keys(M.decor).join() === 'atgun' && M.decor.atgun.hullRear <= 0.8 && M.decor.atgun.turretRear <= 0.6);
  // 통짜 모델 (바위 · 폐허 건물 · 드론): 한 덩어리, 바닥이 y=0, 삼각형 상한 안
  const propTris = {}, propPart = {};
  for (const name of M.props) {
    const file = (ext) => new URL(name + ext, dir);
    const have = ['.json', '.bin', '.jpg'].every((e) => existsSync(file(e)));
    check(`통짜 모델 ${name}: 모델 파일 3개(json·bin·jpg)가 있다`, have);
    if (!have) continue;
    bytes += ['.json', '.bin', '.jpg'].reduce((a, e) => a + statSync(file(e)).size, 0);
    const meta = JSON.parse(readFileSync(file('.json'), 'utf8'));
    const raw = readFileSync(file('.bin'));
    const parts = decodeModel(meta, raw.buffer.slice(raw.byteOffset, raw.byteOffset + raw.byteLength));
    const p = parts.hull, bb = partBounds(p);
    propTris[name] = p.tris; propPart[name] = p;
    check(`통짜 모델 ${name}: 한 덩어리 · 삼각형 ${p.tris}개 ≤ ${CONFIG.perf.propTriangles} · 바닥이 y=0 이고 가로세로 약 1 (게임에서 크기를 곱해 쓴다)`,
      Object.keys(parts).join() === 'hull' && p.tris > 200 && p.tris <= CONFIG.perf.propTriangles && p.idx.length === p.tris * 3 && Math.max(...p.idx) < p.pos.length / 3
      && Math.abs(bb.min[1]) < 0.02 && bb.max[1] > 0.3 && Math.abs(bb.max[2] - bb.min[2] - 1) < 0.05 && bb.max[0] - bb.min[0] > 0.6 && bb.max[0] - bb.min[0] < 1.4,
      `${[...bb.min, ...bb.max].map((x) => x.toFixed(2))}`);
  }
  // 실사풍 드론: 크기를 곱한 모양이 판정 상자에서 0.4m 넘게 벗어나지 않고, 프로펠러 원판이 모델의 모터 축 끝에 놓인다
  if (propPart.drone) {
    const D = M.drone, E = CONFIG.enemies.drone, P = propPart.drone.pos, bb = partBounds(propPart.drone);
    const half = [0, 1, 2].map((i) => (bb.max[i] - bb.min[i]) / 2 * D.size);
    check(`드론 모델(길이 ${D.size}m)이 판정 상자(${E.hw * 2}×${E.hh * 2}×${E.hl * 2}m)에서 ${over}m 넘게 벗어나지 않는다`,
      half[0] <= E.hw + over && half[1] <= E.hh + over && half[2] <= E.hl + over && half[0] >= E.hw - over && half[2] >= E.hl - over,
      half.map((x) => x.toFixed(2)).join(' '));
    // 귀퉁이마다 가장 높은 점 = 모터 축 끝
    let rotorOk = true; const tops = [];
    for (const sx of [-1, 1]) for (const sz of [-1, 1]) {
      let top = null;
      for (let i = 0; i < P.length; i += 3) if (P[i] * sx > 0.3 && P[i + 2] * sz > 0.25 && (!top || P[i + 1] > top[1])) top = [P[i], P[i + 1], P[i + 2]];
      tops.push(top.map((x) => x.toFixed(2)).join(','));
      rotorOk = rotorOk && Math.hypot(top[0] - sx * D.rotor[0], top[2] - sz * D.rotor[2]) <= 0.03 && Math.abs(top[1] - D.rotor[1]) <= 0.02;
    }
    check('드론 프로펠러 원판 네 장이 모델의 모터 축 끝(오차 3cm 이내)에 놓이고 서로 겹치지 않는다',
      rotorOk && D.rotorR < D.rotor[0] && D.rotorR < D.rotor[2] && D.rotorR * D.size > 0.25, tops.join(' | '));
    check('드론 경고등이 몸통 위쪽 앞에 있다 (모델 범위 안)', D.light[2] > 0.1 && D.light[2] < bb.max[2] && D.light[1] > bb.max[1] * 0.5 && D.light[1] <= bb.max[1] + 0.02 && Math.abs(D.light[0]) < 0.1);
  }
  check('드론도 실사풍 모델을 쓴다 (통짜 모델 목록에 있다)', M.props.includes(M.drone.name));
  check(`받는 양(탱크 모델 + 통짜 모델 전체) ≤ ${(M.maxBytes / 1e6).toFixed(1)}MB`, bytes > 0 && bytes <= M.maxBytes, `${bytes}`);
  // 최악 장면(미션: 내 탱크 + 아군 최대 6 + 적 최대 15)을 전부 가장 무거운 모델로 쳐도 삼각형 상한의 절반 이하 (그림자까지 두 번 그려도 상한 안)
  const FIELD = 1 + CONFIG.missions.maxAllies + CONFIG.missions.maxEnemies;
  check(`실사풍 탱크 ${FIELD}대(나 + 아군 최대 + 적 최대)가 모두 가장 무거운 모델이어도 삼각형 상한의 절반 이하`, FIELD === 22 && maxTris * FIELD <= CONFIG.perf.maxTriangles / 2, `${maxTris * FIELD}`);
  check('모든 차체 종류(경·중형·중전차·보스·대전차포)에 실사풍 모델이 있다',
    [...Object.keys(CONFIG.tanks), ...['scout', 'main', 'heavy', 'boss', 'atgun'].map((k) => CONFIG.enemies[k].body)].every((b) => M.names.includes(b)) && M.names.includes(M.subModel));
  // 파일이 깨졌으면 조용히 이상한 모양을 그리지 않고 거절한다 (→ 코드 조립 모델로 대신 그림)
  let rejected = 0;
  try { decodeModel({ v: 2, bytes: 8, parts: {} }, new ArrayBuffer(4)); } catch { rejected++; }
  try { decodeModel({ v: 1, bytes: 4, parts: {} }, new ArrayBuffer(4)); } catch { rejected++; }
  check('크기·버전이 다른 모델 파일은 거절한다', rejected === 2);
  // 적 색 바꾸기: 올리브색이 회색 쪽으로 (채도가 줄고), 투명도는 그대로
  const px = recolor(new Uint8ClampedArray([110, 120, 70, 255, 0, 0, 0, 255, 250, 250, 250, 200]), M.enemy);
  const spread = (i) => Math.max(px[i], px[i + 1], px[i + 2]) - Math.min(px[i], px[i + 1], px[i + 2]);
  check('적 색 바꾸기: 채도가 크게 줄고 검정은 검정, 넘치지 않고 투명도는 그대로', spread(0) < 20 && px[0] > 60 && px[4] === 0 && px[8] <= 255 && px[3] === 255 && px[11] === 200,
    [...px].join(','));
  check('종류별 색 곱이 모두 정해져 있다', ['player', 'target', 'scout', 'main', 'heavy', 'atgun', 'boss', 'bossSub'].every((k) => Number.isFinite(M.color[k])));

  console.log('\n[배경 (js/scenery.js) — 화면 장식일 뿐 판정을 바꾸지 않고, 삼각형 상한 안]');
  const SC = await import('../js/scenery.js');
  const L = CONFIG.look, S = L.scenery, wv = createWorld({ mode: 'mission', mission: 3 }), rg = createWorld({ mode: 'range' });
  // 벽: 윗선이 낮아질 뿐 판정 상자보다 높아지거나 길어지지 않는다
  let wallOk = true, cols = 0, maxDrop = 0;
  for (const w of [...wv.walls, ...rg.walls]) {
    const cs = SC.wallColumns(w); cols += cs.length;
    wallOk = wallOk && cs.length >= 2 && Math.abs(cs[0].x0 + w.hw) < 1e-9 && Math.abs(cs.at(-1).x1 - w.hw) < 1e-9
      && cs.every((c, i) => c.drop >= 0 && c.drop <= S.wallDrop + S.wallEndDrop && c.drop < w.hh * 2 * 0.5 && (i === 0 || Math.abs(c.x0 - cs[i - 1].x1) < 1e-9));
    maxDrop = Math.max(maxDrop, ...cs.map((c) => c.drop));
  }
  check(`벽 그림은 판정 상자를 벗어나지 않는다: 칸이 빈틈없이 이어지고 윗선만 최대 ${(S.wallDrop + S.wallEndDrop).toFixed(2)}m 낮아진다 (벽 높이의 절반 미만)`, wallOk && maxDrop > 0.1, `cols ${cols} maxDrop ${maxDrop.toFixed(2)}`);
  check('같은 벽은 볼 때마다 같은 모양이다 (난수가 고정돼 있다)', JSON.stringify(SC.wallColumns(wv.walls[0])) === JSON.stringify(SC.wallColumns(wv.walls[0])));
  // 잔돌: 정한 수만큼, 맵 안에, 길 위는 피해서
  const peb = SC.pebbleSpots(wv.half, wv.roads);
  const onRoad = (p) => wv.roads.some(([rx, rz, w, l]) => Math.abs(p.x - rx) < w / 2 && Math.abs(p.z - rz) < l / 2);
  check(`잔돌 ${S.pebbles}개가 맵 안에 깔리고 길 위에는 없다 (크기 ${S.pebbleMin}~${S.pebbleMax}m: 밟고 지나가는 장식)`,
    peb.length === S.pebbles && peb.every((p) => Math.abs(p.x) <= wv.half && Math.abs(p.z) <= wv.half && !onRoad(p) && p.size >= S.pebbleMin && p.size <= S.pebbleMax) && S.pebbleMax < 0.5);
  // 언덕·먼 건물은 전부 맵 밖 (갈 수 없는 곳)
  const far0 = wv.half - CONFIG.world.mapHalf, sky = SC.skylineSpots(far0), ruins = SC.ruinSpots(sky);
  {
    // 맵 둘레의 언덕 띠: 맵 안과 가장자리 바로 옆은 평지(0), 띠 안에서만 솟고, 띠 밖(먼 건물 쪽)은 다시 평지
    const HK = S.hills, Hh = wv.half, hs = [];
    let flatIn = true, flatOut = true;
    for (let a = -Hh - HK.start - HK.reach - 20; a <= Hh + HK.start + HK.reach + 20; a += 3.7) for (let b = -Hh - HK.start - HK.reach - 20; b <= Hh + HK.start + HK.reach + 20; b += 3.7) {
      const h = SC.hillHeight(a, b, Hh), d = Math.max(Math.abs(a), Math.abs(b)) - Hh;
      if (d <= HK.start && h !== 0) flatIn = false;
      if (d >= HK.start + HK.reach && h !== 0) flatOut = false;
      if (d > HK.start && d < HK.start + HK.reach) hs.push(h);
    }
    const top = Math.max(...hs), grid = SC.hillCells(Hh), inner = Hh + HK.start;
    check(`언덕은 전부 맵 가장자리 바깥에 있다 (맵 안은 평지, 띠 ${HK.reach}m 안에서만 솟는다, 가장 높은 곳 ${top.toFixed(1)}m)`,
      flatIn && flatOut && top > HK.maxH * 0.6 && top <= HK.maxH + HK.rough + 1e-9 && hs.every((h) => h >= -HK.rough) && hs.filter((h) => h > 2).length > hs.length * 0.4, `${top}`);
    check('언덕 격자는 맵 안쪽(평지)을 그리지 않는다 (솟은 곳은 빠짐없이 덮는다)',
      grid.cells.length > 500 && grid.cells.length < grid.n * grid.n * 0.75
      && grid.cells.every(([ci, cj]) => { const x0 = -grid.E + ci * grid.cell, z0 = -grid.E + cj * grid.cell; return Math.max(Math.abs(x0), Math.abs(x0 + grid.cell), Math.abs(z0), Math.abs(z0 + grid.cell)) >= inner - grid.cell - 1e-9; }),
      `${grid.cells.length} / ${grid.n * grid.n}`);
    // 덤불·눈 더미: 맵 안에 무리 지어 흩어지고, 길(비스듬한 길 포함)과 벽 자리에는 없다
    const m5 = createWorld({ mode: 'mission', mission: 5 }), sc = SC.scrubSpots(m5.half, m5.roads, m5.walls), K2 = S.scrub;
    const onR = (p) => m5.roads.some(([rx, rz, w, l, yaw = 0]) => { const dx = p.x - rx, dz = p.z - rz, cs = Math.cos(yaw), sn = Math.sin(yaw); return Math.abs(dx * cs - dz * sn) < w / 2 && Math.abs(dx * sn + dz * cs) < l / 2; });
    check(`덤불 ${sc.length}개(≤ ${K2.count}): 맵 안, 길·벽 자리에는 없다, 크기 ${K2.min}~${K2.max}m, 늘 같은 자리`,
      sc.length > K2.count * 0.6 && sc.length <= K2.count && m5.roads.some((r) => r[4]) && sc.every((p) => Math.abs(p.x) <= m5.half && Math.abs(p.z) <= m5.half && !onR(p) && p.size >= K2.min && p.size <= K2.max
        && !m5.walls.some((w) => Math.hypot(p.x - w.x, p.z - w.z) < Math.min(w.hw, w.hl)))
      && JSON.stringify(SC.scrubSpots(m5.half, m5.roads, m5.walls)) === JSON.stringify(sc) && K2.max < 1.6, `${sc.length}`);
  }
  check(`먼 건물 ${L.skyline.count}채는 전부 맵 밖 멀리(가장자리에서 40m 넘게) 있고, 그중 가까운 ${L.skyline.ruins}채(탑 제외)가 폐허 모델`,
    sky.length === L.skyline.count && sky.every((s) => s.d >= far0 + L.skyline.near && s.d <= far0 + L.skyline.far + 1 && s.d > wv.half + 40) && ruins.size === L.skyline.ruins && [...ruins].every((i) => !sky[i].tower));
  const bp = sky.map(SC.buildingParts);
  check('상자 건물은 칸마다 높이가 다른 무너진 윤곽이고, 원래 높이를 넘지 않는다',
    bp.every((ps, i) => ps.length >= 2 && ps.some((p) => Math.abs(p.h - sky[i].h) < 1e-9) && ps.every((p) => p.h <= sky[i].h + 1e-9 && p.h >= sky[i].h * (1 - L.skyline.boxDrop) - 1e-9))
    && bp.some((ps) => new Set(ps.map((p) => p.h.toFixed(2))).size > 1));
  // 하늘: 지평선은 안개 색과 같아 먼 물체가 자연스럽게 묻히고, 위로 갈수록 푸르다
  const flat = () => 0, sun = [0.5, 0.6, 0.62], hex = (h) => [(h >> 16) & 255, (h >> 8) & 255, h & 255];
  const horizon = SC.skyPixel([-0.8, 0, -0.6], sun, flat), zenith = SC.skyPixel([0, 1, 0], sun, flat), fogC = hex(L.sky.horizon);
  check('하늘: 지평선(해 반대쪽)은 안개 색과 거의 같고, 꼭대기는 더 푸르다',
    horizon.every((v, i) => Math.abs(v - fogC[i]) <= 12) && zenith[2] - zenith[0] > horizon[2] - horizon[0] + 20,
    `horizon ${horizon.map(Math.round)} fog ${fogC} zenith ${zenith.map(Math.round)}`);
  const cloudy = SC.skyPixel([0.3, 0.5, -0.8], sun, () => 1), clear = SC.skyPixel([0.3, 0.5, -0.8], sun, () => 0);
  check('하늘: 구름이 낀 곳은 맑은 곳과 색이 다르고, 모든 값이 0~255 안', cloudy.some((v, i) => Math.abs(v - clear[i]) > 8) && [...cloudy, ...clear, ...zenith, ...horizon].every((v) => v >= 0 && v <= 255));
  // 삼각형: 배경을 하나도 가리지 않고 전부 그린다고 쳐도 상한 안 (언덕 = 격자 칸 × 2, 잔돌·덤불 20면체 = 20, 그림자용 돌 = 80)
  const tri = (world) => {
    const boxes = sky.filter((_, i) => !ruins.has(i)).map(SC.buildingParts).reduce((a, ps) => a + ps.length * 10, 0);
    return S.groundSeg * S.groundSeg * 2 + SC.hillCells(world.half).cells.length * 2 * 2      // 언덕은 그림자도 드리운다 (두 번 그린다)
      + (S.pebbles + world.walls.length * S.rubblePerWall + SC.scrubSpots(world.half, world.roads, world.walls).length) * 20 + S.scorch * 2
      + world.walls.reduce((a, w) => a + SC.wallColumns(w).length * 12, 0)
      + world.rocks.length * ((propTris.rock || 0) + 80 * 2) + L.skyline.ruins * (propTris.ruin || 0) + boxes;
  };
  const tw = Math.max(...Array.from({ length: MISSION_COUNT }, (_, i) => tri(createWorld({ mode: 'mission', mission: i + 1 })))), tr = tri(rg);
  check(`배경 삼각형: 미션 맵(가장 무거운 것) ${tw} · 사격장 ${tr} ≤ ${CONFIG.perf.sceneryTriangles}`, tw > 20000 && tw <= CONFIG.perf.sceneryTriangles && tr <= CONFIG.perf.sceneryTriangles);
  const FLD = 1 + CONFIG.missions.maxAllies + CONFIG.missions.maxEnemies;
  check(`배경 전부 + 가장 무거운 탱크 ${FLD}대 + 드론 10대를 그려도 삼각형 상한 안`, CONFIG.perf.sceneryTriangles + maxTris * FLD + (propTris.drone || 0) * 10 <= CONFIG.perf.maxTriangles,
    `${CONFIG.perf.sceneryTriangles + maxTris * FLD + (propTris.drone || 0) * 10}`);
  check('배경 숫자가 config.look 에 있다 (sky · scenery · skyline)',
    [L.sky.w, L.sky.h, L.sky.cloudCover, S.groundSeg, S.hills.cell, S.hills.maxH, S.scrub.count, S.pebbles, S.scorch, S.wallSeg, L.skyline.ruins, L.skyline.boxTile, L.skyline.towerMaxH].every(Number.isFinite));
}

console.log('\n[포탑 자세 — 격파된 표적이 되살아나면 포탑·포신이 제자리로 돌아온다]');
{
  const { turretPose } = await import('../js/pose.js');
  const w = createWorld({ mode: 'range' }), t = w.targets.find((x) => x.label.startsWith('비스듬히')), p = w.player;
  check('살아 있는 탱크의 포탑은 제자리 (높이 0 · 기울기 0)', JSON.stringify(turretPose(t)) === JSON.stringify({ y: 0, rx: 0, rz: 0 }));
  applyDamage(w, t, 99999, p.id, [p.x, 1, p.z]);
  let maxY = 0, tiltWhenDown = 0;
  for (let i = 0; i < 60 * 3; i++) { stepWorld(w, {}, 1 / 60); const q = turretPose(t); maxY = Math.max(maxY, q.y); if (!t.alive && t.pop.y === 0) tiltWhenDown = Math.max(tiltWhenDown, Math.abs(q.rx)); }
  check('격파되면 포탑이 튀어 올랐다가 기울어진 채 내려앉는다', !t.alive && maxY > 1 && tiltWhenDown > 0.3 && turretPose(t).y === 0, `maxY ${maxY.toFixed(2)} tilt ${tiltWhenDown.toFixed(2)}`);
  for (let i = 0; i < 60 * (CONFIG.target.respawn + 1); i++) stepWorld(w, {}, 1 / 60);
  check('되살아난 표적은 포탑이 다시 제자리다 (격파 때 기울기가 남지 않는다)', t.alive && JSON.stringify(turretPose(t)) === JSON.stringify({ y: 0, rx: 0, rz: 0 }));
  // 기울기가 남아 있는 상태값을 일부러 넣어도 살아 있으면 0 (화면은 이 값을 매 프레임 그대로 쓴다)
  check('살아 있으면 남은 튐 값과 무관하게 제자리', JSON.stringify(turretPose({ alive: true, pop: { y: 0, vy: 0, rot: 2.4 } })) === JSON.stringify({ y: 0, rx: 0, rz: 0 }));
  const render = readFileSync(new URL('../js/render.js', import.meta.url), 'utf8');
  check('화면은 포탑 자세를 매 프레임 계산값 그대로 적용한다', render.includes('const pose = turretPose(t);') && render.includes('v.turret.rotation.x = pose.rx;') && !render.includes('t.pop.rot * 0.5'));
}

console.log('\n[멈춤 방지 — 한 부분의 오류가 게임 전체를 세우지 않는다 · 파일이 섞여 받아지지 않는다]');
{
  const { createGuard } = await import('../js/guard.js');
  const told = [];
  const guard = createGuard((label, e) => told.push(`${label}:${e.message}`), 2);
  let after = 0;
  for (let i = 0; i < 5; i++) { guard('화면', () => { throw new Error('boom'); }); guard('HUD', () => { after++; }); }
  check('오류가 난 부분 다음 부분은 매 프레임 그대로 돈다', after === 5 && guard('값', () => 7) === 7 && guard('화면', () => { throw new Error('boom'); }) === undefined);
  check('같은 오류는 한 번만 알린다', told.length === 1 && told[0] === '화면:boom' && guard.count() === 6, told.join(' '));
  guard('소리', () => { throw new Error('a'); }); guard('소리', () => { throw new Error('b'); });
  check('서로 다른 오류도 정한 수(2)까지만 알린다 (화면을 글로 덮지 않게)', told.length === 2, told.join(' '));
  const main = readFileSync(new URL('../js/main.js', import.meta.url), 'utf8');
  check('게임 루프: 다음 프레임 예약이 오류와 무관하게 실행되고, 화면·소리·HUD 가 각각 감싸져 있다',
    /function frame\(now\) \{\s*guard\('진행', \(\) => tick\(now\)\);\s*requestAnimationFrame\(frame\);\s*\}/.test(main)
    && ["guard('화면', () => R.sync(dt))", "guard('화면', () => R.updateTactical(cam))", "guard('그리기', () => R.render())", "guard('연출', () => R.onEvent(ev))", "guard('HUD', () => ui.update(", "guard('배치', () => mui.onEvent(ev))", "guard('소리', () => audio.onEvent(ev, ear))"].every((t) => main.includes(t)));
  // 판 번호: index.html 에 찍힌 번호·모듈 목록이 지금 파일과 같다 (js·css 를 고치고 안 찍으면 여기서 걸린다)
  const { currentStamp, readStamp } = await import('../tools/stamp.mjs');
  const now = currentStamp(), html = readStamp();
  check('index.html 의 판 번호가 지금 js·css 와 같다 (다르면 node tools/stamp.mjs)', !!html && html.version === now.version && html.cssVersion === now.version, `${html && html.version} vs ${now.version}`);
  check('판 번호를 붙여 받는 모듈 목록이 js/ 의 모든 파일과 같다', !!html && JSON.stringify(html.files) === JSON.stringify(now.files) && now.files.includes('js/sim/core.js') && now.files.length >= 20);
}

console.log('\n[M4 성능 표시 (?fps)]');
{
  const P = CONFIG.perf;
  const m = createFpsMeter(P.fpsInterval);
  let out = null, calls = 0;
  for (let i = 0; i < 60 && !out; i++) { out = m.tick(1 / 60); calls++; }
  check(`1/60초씩 넣으면 ${P.fpsInterval}초 뒤에 FPS 60 을 알려 준다`, out && out.fps === 60 && out.worstMs === 17 && Math.abs(calls - P.fpsInterval * 60) <= 1, `${JSON.stringify(out)} ${calls}`);
  let slow = null;
  for (let i = 0; i < 100 && !slow; i++) slow = m.tick(i === 3 ? 0.2 : 1 / 30);
  check('끊긴 프레임이 있으면 가장 느린 프레임(ms)에 잡힌다', slow && slow.worstMs === 200 && slow.fps < 30, JSON.stringify(slow));
  const okLine = fpsLine({ fps: 58, worstMs: 20 }, { calls: 120, triangles: 80000, particles: 50 }, P);
  check('상한 안이면 경고 없음, 줄에 FPS·그리기·삼각형·파티클이 다 나온다', !okLine.warn && /FPS 58/.test(okLine.text) && /그리기 120/.test(okLine.text) && /삼각형 80,000/.test(okLine.text) && /파티클 50/.test(okLine.text), okLine.text);
  check('FPS 가 낮거나 상한(그리기·삼각형·파티클)을 넘으면 경고',
    fpsLine({ fps: P.fpsWarn - 1, worstMs: 40 }, { calls: 1, triangles: 1, particles: 1 }, P).warn
    && fpsLine({ fps: 60, worstMs: 17 }, { calls: P.maxCalls + 1, triangles: 1, particles: 1 }, P).warn
    && fpsLine({ fps: 60, worstMs: 17 }, { calls: 1, triangles: P.maxTriangles + 1, particles: 1 }, P).warn
    && fpsLine({ fps: 60, worstMs: 17 }, { calls: 1, triangles: 1, particles: P.maxParticles + 1 }, P).warn);
}

console.log('\n[쉬운 난이도 — 한 방 격파 · 낮춘 피해]');
{
  const O = CONFIG.oneShot;
  check('한 방 격파가 켜져 있고 보스는 제외', O.enabled === true && O.boss === false);
  // 적 한 대를 세워 두고 지정한 면 바로 앞에서 포탄 한 발. owner = 누가 쐈나
  const shoot = (type, face, ammo = 'AP', owner = null, dmg = 45) => {
    const w = arena(); w.godMode = true;
    const e = spawnEnemy(w, type, 0, 40, 0);
    e.def = { ...e.def, sight: 0 };
    const h = e.cfg.hull, y = type === 'boss' ? 0.6 : 1.0;
    const from = { rear: [[0, y, 40 - h.l / 2 - 2], [0, 0, 1]], front: [[0, y, 40 + h.l / 2 + 2], [0, 0, -1]], side: [[-(h.w / 2 + 2), y, 40], [1, 0, 0]] }[face];
    w.events = [];
    spawnShell(w, from[0], from[1], ammo, owner || w.player, dmg);
    for (let i = 0; i < 4; i++) stepWorld(w, {}, DT);     // 고폭탄은 느려서 몇 스텝 걸린다
    return { w, e, hit: w.events.find(v => v.type === 'hit' && v.id === e.id), dead: w.events.some(v => v.type === 'destroyed' && v.id === e.id) };
  };
  {
    // 가장 약한 포(경전차 45)로 가장 단단한 면(정면 0.7배)을 맞혀도 격파
    const all = ['scout', 'main', 'heavy', 'atgun'].map((t) => [t, shoot(t, 'front')]);
    check('정찰·주력·중전차·대전차포: 정면에 한 발(피해 45짜리 포) 맞으면 바로 격파', all.every(([, r]) => r.hit && r.hit.oneShot && !r.e.alive && r.dead && r.e.hp === 0),
      all.map(([t, r]) => `${t}:${r.e.hp}`).join(' '));
    const hv = all[2][1];
    check('피해 숫자는 남은 체력만큼 뜬다 (중전차 650)', hv.hit.dmg === 650, `${hv.hit && hv.hit.dmg}`);
    const he = shoot('heavy', 'side', 'HE');
    check('고폭탄 직격도 한 발에 격파', he.hit && !he.e.alive);
    check('격파하면 스크랩이 떨어진다', hv.w.scraps.length === 1 && hv.w.scraps[0].amount === CONFIG.enemies.heavy.scrap);
  }
  {
    const b = shoot('boss', 'side', 'AP', null, 70);
    check('보스는 한 방에 죽지 않는다 (측면 70 피해만)', b.hit && !b.hit.oneShot && b.hit.dmg === 70 && b.e.alive && b.e.hp === CONFIG.enemies.boss.hp - 70, `${b.hit && b.hit.dmg}, hp ${b.e.hp}`);
  }
  {
    // 비스듬히 맞아 튕기면(도탄) 그대로 피해 0
    const w = arena(); w.godMode = true;
    const e = spawnEnemy(w, 'main', 0, 40, 0); e.def = { ...e.def, sight: 0 };
    const h = e.cfg.hull, d = [Math.sin(10 * DEG), 0, Math.cos(10 * DEG)];      // 옆면을 80° 로 스침 (면과 거의 나란히)
    const hitAt = [-h.w / 2, 1.0, 40];
    w.events = [];
    spawnShell(w, [hitAt[0] - d[0] * 3, 1.0, hitAt[2] - d[2] * 3], d, 'AP', w.player, 70);
    for (let i = 0; i < 4; i++) stepWorld(w, {}, DT);
    check('도탄은 그대로 피해 0 (한 방 격파 아님)', w.events.some(v => v.type === 'ricochet' && v.id === e.id) && e.alive && e.hp === e.maxHp);
  }
  {
    // 기관총·범위 피해·적의 포탄은 원래 숫자대로
    const w = arena(); w.godMode = true;
    const e = spawnEnemy(w, 'heavy', 0, 40, 0); e.def = { ...e.def, sight: 0 };
    applyDamage(w, e, 50, w.player.id, [0, 1, 0]);
    check('직격이 아닌 피해(기관총·범위)는 원래대로 깎인다', e.alive && e.hp === 600);
    const p = w.player; p.x = 0; p.z = 0; p.yaw = 0;
    const before = p.hp; w.godMode = false; w.events = [];
    spawnShell(w, [0, 1.0, p.cfg.hull.l / 2 + 2], [0, 0, -1], 'AP', e, CONFIG.enemies.heavy.damage);
    stepWorld(w, {}, DT);
    check('나는 한 방에 죽지 않는다 (적 중전차 정면 한 발 = 50 × 0.7 = 35)', p.alive && before - p.hp === 35, `${before - p.hp}`);
  }
  {
    const w = createWorld({ mode: 'range' });
    const t = w.targets[0], hp0 = t.hp;
    w.events = [];
    spawnShell(w, [t.x - 6, 1.0, t.z], [1, 0, 0], 'AP', w.player, 70);
    for (let i = 0; i < 5; i++) stepWorld(w, {}, DT);
    const h = w.events.find(v => v.type === 'hit' && v.id === t.id);
    check('사격장 표적은 한 방 격파 대상이 아니다 (피해 숫자 연습용)', !h || (!h.oneShot && t.hp === hp0 - h.dmg), `${h && h.dmg}`);
  }
  {
    const E = CONFIG.enemies, D = CONFIG.difficulty;
    check('적 피해를 낮췄다 (정찰 15 · 주력 30 · 중전차 50 · 대전차포 60 · 드론 40 · 보스 80/20)',
      E.scout.damage === 15 && E.main.damage === 30 && E.heavy.damage === 50 && E.atgun.damage === 60 && E.drone.damage === 40 && E.boss.damage === 80 && CONFIG.boss.sub.damage === 20
      && enemyCfg('boss').damage === 80 && enemyCfg('atgun').damage === 60);
    check('조준 오차 10° → 4°, 반응 1.4 → 0.8초 (난이도 1 → 10)', D.aimErrStart === 10 && D.aimErrEnd === 4 && D.reactStart === 1.4 && D.reactEnd === 0.8);
  }
  {
    // 미션 1: 아군을 자동 배치하고, 출발 자리 근처에서 보이는 적만 쏴도 쉽게 격파되지 않는다
    const w = createWorld({ mode: 'mission', mission: 1 });
    autoDeploy(w); startBattle(w); setOrder(w, 'advance');
    const input = () => {
      const p = w.player;
      let best = null, bd = 1e9;
      for (const e of w.enemies) if (e.alive && hasLOS(w, p, e)) { const d = Math.hypot(e.x - p.x, e.z - p.z); if (d < bd) { bd = d; best = e; } }
      return best ? { aimPoint: leadPoint(p, best), fire: true } : {};
    };
    const n = Math.round(120 / DT);
    for (let i = 0; i < n && w.state === 'playing'; i++) { stepWorld(w, input(), DT); w.events.length = 0; }
    check('미션 1: 제자리에서 쏘기만 해도 2분 동안 체력이 절반 이상 남는다 (쉬운 난이도)', w.state === 'playing' && w.player.hp >= w.player.maxHp * 0.5,
      `체력 ${Math.round(w.player.hp)}/${w.player.maxHp}, 남은 적 ${enemiesLeft(w)}, 아군 손실 ${w.mission.losses}`);
  }
}

console.log('\n[전술 지휘 — 위에서 내려다보며 여러 부대를 지휘한다 (기획서 ⑭)]');
{
  const { orderMove, orderAttack, orderStop, orderAdvance, supportReady } = await import('../js/sim/mission.js');
  const { myUnits, bodyCfg, castSegment } = await import('../js/sim/core.js');
  const { findPath, navGrid, clearLine } = await import('../js/sim/path.js');
  const { seeDist } = await import('../js/sim/ai.js');
  const { inWoods } = await import('../js/sim/map.js');
  const { createTactics } = await import('../js/tactics.js');
  const { makeSquadMesh, squadSpots } = await import('../js/models.js');
  const SC = await import('../js/scenery.js');
  const T = CONFIG.tactics;
  const tac = (n, extra = {}) => createWorld({ mode: 'mission', mission: n, tactical: true, seed: 7, ...extra });
  const run = (w, sec, each) => { const n = Math.round(sec / DT); for (let i = 0; i < n && w.state === 'playing'; i++) { if (each && each(i) === false) break; stepWorld(w, {}, DT); w.events.length = 0; } };
  const dist = (a, b) => Math.hypot(a.x - b.x, a.z - b.z);

  {
    const old = createWorld({ mode: 'mission', mission: 1 });
    const w = tac(1);
    check('전술 지휘는 켰을 때만 (기본값은 예전 직접 조종 — 예전 테스트 그대로)', old.tactical === false && !old.player.ai && w.tactical === true);
    check('지휘 전차도 부대 하나: 스스로 싸우는 두뇌(ai)와 시야·사거리를 가진다', !!w.player.ai && w.player.adef.sight === T.command.sight && w.player.adef.range === T.command.range && w.player.team === 'player');
    autoDeploy(w); startBattle(w);
    w.enemies.length = 0;                                   // 보이는 적이 없으면 스스로도 쏘지 않는다
    const p = w.player, x0 = p.x, z0 = p.z;
    for (let i = 0; i < 120; i++) { stepWorld(w, { moveY: 1, turn: 1, fire: true, aimPoint: [0, 0, 50] }, DT); w.events.length = 0; }
    check('탱크 시점 조작은 없다: 조이스틱·발사 입력을 줘도 지휘 전차가 움직이거나 쏘지 않는다', dist(p, { x: x0, z: z0 }) < 0.5 && w.stats.shots === 0, `${dist(p, { x: x0, z: z0 }).toFixed(2)}m, ${w.stats.shots}발`);
    check('전투가 시작되면 모든 부대가 제자리를 지킨다 (명령을 기다린다)', myUnits(w).every((u) => u.ai.order === 'hold'));
  }

  // ── 이동 명령 · 길찾기 ──
  {
    const w = tac(1);
    autoDeploy(w); startBattle(w);
    w.enemies.length = 0;                                   // 싸움 없이 이동만 본다
    const us = myUnits(w), ids = us.map((u) => u.id);
    const r = orderMove(w, ids, 10, -30);
    const dests = us.map((u) => u.ai.dest);
    const gaps = [];
    for (let i = 0; i < dests.length; i++) for (let j = i + 1; j < dests.length; j++) gaps.push(Math.hypot(dests[i][0] - dests[j][0], dests[i][1] - dests[j][1]));
    check('이동 명령: 고른 부대 모두가 찍은 곳 둘레에 간격을 두고 설 자리를 받는다', r.ok && r.n === us.length && us.every((u) => u.ai.order === 'move') && Math.min(...gaps) >= T.formation * 0.8
      && dests.every((d) => Math.hypot(d[0] - 10, d[1] + 30) <= T.formation * 2.5), `간격 ${gaps.map((g) => g.toFixed(1))}`);
    check('이동 명령은 사건으로 알린다 (화면의 도착 표시·소리)', w.events.some((e) => e.type === 'unitOrder' && e.kind === 'move' && e.n === us.length && e.pos[0] === 10));
    w.events.length = 0;
    run(w, 40);
    check('부대가 찍은 곳에 도착하면 그 자리를 지킨다', us.every((u, i) => Math.hypot(u.x - dests[i][0], u.z - dests[i][1]) <= T.moveStop + T.formation && u.ai.order === 'hold' && Math.abs(u.speed) < 1),
      us.map((u, i) => `${Math.hypot(u.x - dests[i][0], u.z - dests[i][1]).toFixed(1)}m ${u.ai.order}`).join(' · '));
    check('남의 부대·격파된 부대·전투 밖에서는 명령이 듣지 않는다', !orderMove(w, [999999], 0, 0).ok && !orderMove(tac(1), ids, 0, 0).ok);
  }
  {
    // 미션 3 (폐허): 벽 너머로 보내면 돌아서 간다
    const w = tac(3);
    const G = navGrid(w), wall = w.walls[Math.floor(w.walls.length / 2)];
    const blockedCells = G.blocked.reduce((a, v) => a + v, 0);
    const path = findPath(w, 0, -86, 12, 66);
    let ok = path.length >= 2, px = 0, pz = -86;
    for (const [x, z] of path) { if (!clearLine(G, px, pz, x, z)) ok = false; px = x; pz = z; }
    check('길찾기: 벽·바위가 막은 칸을 지나지 않는 길목을 돌려준다 (미션 3 출발점 → 적 기지)', ok && blockedCells > 20 && Math.hypot(px - 12, pz - 66) < CONFIG.path.cell * 2, `${path.length}개 길목, 막힌 칸 ${blockedCells}`);
    const inWall = findPath(w, 0, -86, wall.x, wall.z), end = inWall[inWall.length - 1];
    check('벽 속을 찍으면 가장 가까운 빈 곳으로 간다', Math.hypot(end[0] - wall.x, end[1] - wall.z) > 0.5 && Math.hypot(end[0] - wall.x, end[1] - wall.z) < 16 && clearLine(G, end[0], end[1], end[0], end[1]));
    check('막힌 것이 없으면 곧장 간다 (길목 1개)', findPath(tac(1), 0, -86, 0, -70).length === 1);
    autoDeploy(w); startBattle(w);
    w.enemies.length = 0;
    const u = w.player;
    orderMove(w, [u.id], 12, 66);
    run(w, 90);
    check('지휘 전차가 폐허 사이를 지나 적 기지까지 간다 (벽에 걸려 멈추지 않는다)', Math.hypot(u.x - 12, u.z - 66) < 12, `남은 거리 ${Math.hypot(u.x - 12, u.z - 66).toFixed(1)}m`);
  }

  // ── 공격 · 정지 · 돌격 ──
  {
    const w = tac(1);
    autoDeploy(w); startBattle(w);
    const us = myUnits(w), ids = us.map((u) => u.id), e = w.enemies[0];
    e.spot = 0;
    check('공격 명령은 「발견된 적」에게만 내릴 수 있다', !orderAttack(w, ids, e.id).ok && w.events.some((v) => v.type === 'cmdDenied' && v.why === 'none'));
    e.spot = 5;
    const r = orderAttack(w, ids, e.id);
    check('공격 명령: 고른 부대가 그 적을 노린다', r.ok && us.every((u) => u.ai.order === 'attack' && u.ai.atk === e.id));
    const d0 = Math.min(...us.map((u) => dist(u, e)));
    run(w, 60, () => e.alive);
    check('공격 명령을 받은 부대가 다가가서 그 적을 격파한다', !e.alive, `처음 거리 ${d0.toFixed(0)}m, 체력 ${e.hp}`);
    w.events.length = 0;
    const s = orderStop(w, ids);
    check('정지: 지금 있는 자리를 지킨다', s.ok && myUnits(w).every((u) => u.ai.order === 'hold' && Math.hypot(u.home.x - u.x, u.home.z - u.z) < 0.01) && w.events.some((v) => v.type === 'unitOrder' && v.kind === 'stop'));
    const a = orderAdvance(w, [w.player.id]);
    check('돌격: 고른 부대만 스스로 나아간다', a.ok && a.n === 1 && w.player.ai.order === 'advance' && w.allies.filter((u) => u.alive).every((u) => u.ai.order === 'hold'));
    setOrder(w, 'advance');
    check('전군 명령(돌격/정지)은 부대마다 내린 명령을 지운다', w.mission.order === 'advance' && myUnits(w).every((u) => u.ai.order === null));
  }

  // ── 승패 규칙 ──
  {
    const w = tac(1);
    autoDeploy(w); startBattle(w);
    const scrap0 = w.scrap, e = w.enemies[0];
    applyDamage(w, e, 9999, w.allies[0].id);
    check('격파 보상(스크랩)은 바로 들어온다 (주우러 갈 필요 없다)', w.scrap > scrap0 && w.events.some((v) => v.type === 'scrapGet') && !w.pickups.some((k) => k.kind === 'scrap'));
    applyDamage(w, w.player, 99999);
    check('지휘 전차를 잃어도 다른 부대가 남아 있으면 계속된다 (손실 1)', !w.player.alive && w.state === 'playing' && w.mission.losses === 1);
    w.events.length = 0;
    for (const a of w.allies) applyDamage(w, a, 99999);
    const over = w.events.find((v) => v.type === 'gameOver');
    check('모든 부대를 잃으면 패배 (부대 전멸)', w.state === 'lost' && !!over && !over.won && over.why === 'wiped');
  }
  {
    const w = tac(1);
    autoDeploy(w); startBattle(w);
    const M = w.mission, a = w.allies[0];
    w.enemies.length = 0;
    a.x = M.base.x; a.z = M.base.z; a.home = { x: a.x, z: a.z, yaw: 0 };
    run(w, 3);
    check('기지 점령: 지휘 전차가 아니라 어느 부대든 원 안에 있으면 점령이 오른다', M.capture > 0 && M.inBase && dist(w.player, M.base) > M.base.r);
    run(w, CONFIG.missions.capture.time + 5);
    check('점령을 끝내면 승리', w.state === 'won' && M.result && M.result.won && M.result.stars >= 1);
  }
  {
    const w = tac(3);
    w.godMode = true;
    autoDeploy(w); startBattle(w);
    const hp = myUnits(w).map((u) => u.hp);
    for (const u of myUnits(w)) applyDamage(w, u, 50);
    check('검수용 무적(&god)은 내 부대 모두에게 듣는다', myUnits(w).every((u, i) => u.hp === hp[i]));
  }

  // ── 보병 ──
  {
    const A = CONFIG.allies.types.inf, B = CONFIG.infBody;
    check('보병 분대: 값싸고(포인트 1) 느리고 사거리가 짧다. 장갑이 없다(soft)', A.cost === 1 && A.range < CONFIG.allies.types.light.range && A.maxSpeed < CONFIG.allies.types.heavy.maxSpeed && B.soft === true && bodyCfg('inf') === B && !!CONFIG.enemies.inf);
    const w = tac(3);
    const r = placeNext(w, 'inf');
    const inf = w.allies.find((a) => a.allyType === 'inf');
    check('보병 분대를 배치할 수 있다', r.ok && !!inf && inf.cfg.soft === true && deployUsed(w) === A.cost);
    placeNext(w, 'heavy'); startBattle(w);
    // 정면에서 아주 비스듬히 맞아도 도탄이 없다 (전차라면 튕긴다)
    const squad = w.allies.find((a) => a.allyType === 'inf');
    const foe = w.enemies.find((e) => e.alive && !e.cfg.soft);
    w.events.length = 0;
    spawnShell(w, [squad.x + 6, 1.0, squad.z + 0.2], [-1, 0, -0.02], 'AP', foe, 30);
    for (let i = 0; i < 6; i++) stepWorld(w, {}, DT);
    check('보병은 맞으면 도탄 없이 그대로 피해를 입는다', !w.events.some((v) => v.type === 'ricochet' && v.id === squad.id) && squad.hp < squad.maxHp, `체력 ${squad.hp}/${squad.maxHp}`);
    const eInf = w.enemies.find((e) => e.enemyType === 'inf');
    check('미션 3에는 적 보병도 있다', !!eInf && eInf.cfg.soft === true);
    const from = [eInf.x - 8, 1, eInf.z], to = [eInf.x + 8, 1, eInf.z];
    const live = castSegment(w, from, to, -1, null);
    applyDamage(w, eInf, 9999, w.player.id);
    const dead = castSegment(w, from, to, -1, null);
    check('쓰러진 보병 분대는 포탄을 막지 않는다 (전차 잔해와 다르다)', !!live && live.obj === eInf && (!dead || dead.obj !== eInf));
    const m = makeSquadMesh(B, [0x4a5a3a, 0x2a3324]);
    m.group.updateMatrixWorld(true);
    const box = new THREE.Box3().setFromObject(m.group), tol = 0.4;
    check('보병 생김새는 판정 상자를 0.4m 넘게 벗어나지 않는다', m.squad && m.men.length === B.men && squadSpots(B).length === B.men
      && box.min.x >= -B.hull.w / 2 - tol && box.max.x <= B.hull.w / 2 + tol && box.min.z >= -B.hull.l / 2 - tol && box.max.z <= B.hull.l / 2 + tol && box.max.y <= B.hull.y + B.hull.h / 2 + tol && box.min.y >= -0.05,
      `x ${box.min.x.toFixed(2)}~${box.max.x.toFixed(2)} z ${box.min.z.toFixed(2)}~${box.max.z.toFixed(2)} y ${box.max.y.toFixed(2)}`);
  }

  // ── 숲 은폐 ──
  {
    const Wd = CONFIG.woods;
    const w = tac(2);
    autoDeploy(w); startBattle(w);
    run(w, 1);
    const hidden = myUnits(w).filter((u) => inWoods(w.woods, u.x, u.z));
    check('매복 미션: 추천 배치의 모든 부대가 숲 안에서 시작한다', hidden.length === myUnits(w).length && hidden.every((u) => u.cover === true), `${hidden.length}/${myUnits(w).length}`);
    const u = w.player;
    check('숲 안의 부대는 가까이(woods.sight) 와야 보인다. 보병은 더 가까이', seeDist(u, 100) === Wd.sight && seeDist(w.allies.find((a) => a.allyType === 'inf'), 100) === Wd.softSight && Wd.softSight < Wd.sight);
    fireShell(w, u);
    check('포를 쏘면 잠깐(woods.reveal 초) 드러난다', u.revealT === Wd.reveal && seeDist(u, 100) === 100);
    run(w, Wd.reveal + 0.5);
    check('시간이 지나면 다시 숨는다', u.revealT === 0 && seeDist(u, 100) === Wd.sight);
    const open = tac(1); autoDeploy(open); startBattle(open); run(open, 0.2);
    check('숲이 없는 전장에서는 숨을 수 없다', open.woods.length === 0 && myUnits(open).every((t) => !t.cover) && seeDist(open.player, 100) === 100);
  }

  // ── 매복 미션 ──
  {
    const d = CONFIG.missions.list[1], L = missionLayout(2);
    const w = tac(2);
    const M = w.mission;
    check('미션 2 는 매복: 기지가 없고, 길을 따라 지나갈 적 행렬이 정해져 있다', d.kind === 'ambush' && d.theme === 'snow' && M.kind === 'ambush' && M.base === null && M.queue.length === L.convoy.length && M.total === 8 && w.enemies.length === 0 && enemiesLeft(w) === 8);
    w.godMode = true;
    startBattle(w);
    w.player.x = 95; w.player.z = -95; w.player.home = { x: 95, z: -95, yaw: 0 };       // 길에서 멀리: 아무도 막지 않는다
    let first = null, convoyEv = 0, maxAlive = 0;
    const n = Math.round(240 / DT);
    for (let i = 0; i < n && w.state === 'playing'; i++) {
      stepWorld(w, {}, DT);
      if (!first && w.enemies.length) first = { t: w.time, x: w.enemies[0].x, z: w.enemies[0].z, route: !!w.enemies[0].ai.route };
      convoyEv += w.events.filter((e) => e.type === 'convoy').length;
      maxAlive = Math.max(maxAlive, w.enemies.length);
      w.events.length = 0;
    }
    check('적 행렬은 정해진 때에 동쪽 길 끝에서 나타나 길을 따라간다', !!first && Math.abs(first.t - L.convoy[0].t) < 0.5 && Math.hypot(first.x - L.entry.x, first.z - L.entry.z) < 3 && first.route && convoyEv === 1, JSON.stringify(first));
    check(`막지 않으면 적이 서쪽으로 빠져나가고, ${d.maxEscape}대를 넘기면 패배한다`, w.state === 'lost' && M.escaped === d.maxEscape + 1 && M.result && !M.result.won, `${w.state} 놓침 ${M.escaped}`);
    check('빠져나간 적은 전장에서 사라진다 (남아서 싸우지 않는다)', w.enemies.every((e) => !e.escaped) && maxAlive <= CONFIG.missions.maxEnemies);
  }
  {
    // 나오는 대로 격파하면 승리. 한 대도 안 놓치면 세 번째 별
    const win = (leak) => {
      const w = tac(2);
      autoDeploy(w); startBattle(w);
      w.godMode = true;
      for (const u of myUnits(w)) { u.x = 90 - u.id % 7; u.z = -95; u.home = { x: u.x, z: u.z, yaw: 0 }; }     // 싸움에 끼지 않는다
      let leaked = 0;
      const n = Math.round(300 / DT);
      for (let i = 0; i < n && w.state === 'playing'; i++) {
        stepWorld(w, {}, DT);
        w.events.length = 0;
        for (const e of w.enemies) if (e.alive && e.x < 40) { if (leaked < leak) { if (!e.leak) { e.leak = true; leaked++; } } if (!e.leak) applyDamage(w, e, 99999, w.player.id); }
      }
      return w;
    };
    const clean = win(0), one = win(1);
    check('매복 성공: 행렬을 모두 막으면 승리, 손실·놓침이 없으면 별 3개', clean.state === 'won' && clean.mission.result.stars === 3 && clean.mission.escaped === 0 && clean.mission.result.reward > 0, `${clean.state} ★${clean.mission.result && clean.mission.result.stars}`);
    check('한 대를 놓치면 이겨도 별 2개', one.state === 'won' && one.mission.escaped === 1 && one.mission.result.stars === 2, `${one.state} 놓침 ${one.mission.escaped} ★${one.mission.result && one.mission.result.stars}`);
  }
  {
    // 숲을 지나오는 행렬은 숲을 빠져나오기 전에는 발견되지 않는다 → 싸움이 길 한가운데서 벌어진다
    const w = tac(2);
    autoDeploy(w); startBattle(w);
    const east = w.woods[w.woods.length - 1];
    let early = 0, seen = false;
    run(w, 30, () => {
      for (const e of w.enemies) {
        if (!e.alive) continue;
        if (e.spot > 0) seen = true;
        if (e.spot > 0 && e.cover && !(e.revealT > 0) && myUnits(w).every((u) => dist(u, e) > CONFIG.woods.sight)) early++;
      }
    });
    check('동쪽 숲 속의 적 행렬은 숲을 빠져나와야 발견된다', inWoods([east], missionLayout(2).entry.x, missionLayout(2).entry.z) && early === 0 && seen, `숲 속에서 발견된 횟수 ${early}`);
  }

  // ── 조작 규칙 (js/tactics.js): 무엇을 눌렀는가 → 선택 · 이동 · 공격 · 드론 ──
  {
    const w = tac(3);
    autoDeploy(w); startBattle(w);
    const Tc = createTactics(w), us = myUnits(w), a = us[1], e = w.enemies[0];
    check('처음에는 아무도 고르지 않았다 → 땅을 눌러도 명령이 나가지 않는다', Tc.selected.size === 0 && Tc.tap([0, 0, -40]).type === 'none' && us.every((u) => u.ai.order === 'hold'));
    const s1 = Tc.tap([a.x + 1, 0, a.z - 1]);
    check('부대를 누르면 고른다', s1.type === 'select' && s1.on && Tc.selected.has(a.id) && Tc.selected.size === 1);
    const s2 = Tc.tap([w.player.x, 0, w.player.z]);
    check('다른 부대를 누르면 함께 고른다 (여러 부대)', s2.type === 'select' && Tc.selected.size === 2 && Tc.selected.has(w.player.id));
    check('고른 부대를 다시 누르면 뺀다', Tc.tap([w.player.x, 0, w.player.z]).on === false && Tc.selected.size === 1);
    const mv = Tc.tap([a.x + 20, 0, a.z + 25]);
    check('땅을 누르면 고른 부대만 이동한다', mv.type === 'move' && mv.ok && a.ai.order === 'move' && us.filter((u) => u !== a).every((u) => u.ai.order === 'hold'));
    e.spot = 0;
    const hid = Tc.tap([e.x, 0, e.z]);
    check('발견되지 않은 적은 누를 수 없다 (그곳으로 이동할 뿐)', hid.type === 'move');
    e.spot = 5;
    const at = Tc.tap([e.x + 2, 0, e.z]);
    check('발견된 적을 누르면 고른 부대가 공격한다', at.type === 'attack' && at.ok && at.id === e.id && a.ai.order === 'attack' && a.ai.atk === e.id);
    Tc.command('all');
    check('전체 선택 버튼: 모든 부대를 고른다. 다시 누르면 해제', Tc.allSelected() && Tc.selected.size === us.length && (Tc.command('all'), Tc.selected.size === 0));
    Tc.command('advance');
    check('아무도 안 고르고 돌격·정지를 누르면 모든 부대에게 내린다', us.every((u) => u.ai.order === 'advance') && (Tc.command('stop'), us.every((u) => u.ai.order === 'hold')));
    const left = w.mission.support.recon.charges;
    const rc = Tc.command('recon');
    check('정찰 드론 버튼을 누르면 보낼 곳을 고르는 상태가 된다', rc.ok && Tc.mode === 'recon' && supportReady(w, 'recon').ok && w.mission.support.recon.charges === left);
    const sp = Tc.tap([e.x, 0, e.z]);
    check('그다음 누른 곳으로 드론이 간다 (횟수 1 줄어듦)', sp.type === 'support' && sp.ok && Tc.mode === null && w.mission.support.recon.charges === left - 1 && w.drones.some((d) => d.team === 'player'));
    check('준비가 안 된 드론(대기 중·이 미션에 없음)은 고르는 상태로 들어가지 않는다', !Tc.command('recon').ok && Tc.mode === null && !Tc.command('strike').ok && Tc.mode === null);
    Tc.selectAll();
    applyDamage(w, a, 99999);
    Tc.prune();
    check('격파된 부대는 선택에서 빠진다', !Tc.selected.has(a.id) && Tc.selected.size === myUnits(w).length);
    check('하늘(땅이 아닌 곳)을 누르면 아무 일도 없다', Tc.tap(null).type === 'none');
  }

  // ── 전술 지휘 봇: 네 미션을 모두 깬다 (지휘만으로 — 전진 → 적이 없어지면 기지로) ──
  {
    const results = [];
    let slow = 0;
    for (let n = 1; n <= MISSION_COUNT; n++) {
      // 미션 8~10 은 정비소에서 한 단계씩 강화한 부대로 (그때까지 번 스크랩으로 충분히 살 수 있다)
      const lv = n >= 8 ? 1 : 0;
      const w = tac(n, { seed: 5, cmd: { deploy: lv, drone: lv, ally: lv }, upgrades: lv ? { armor: lv, reload: lv, gun: lv, engine: lv } : null });
      autoDeploy(w); startBattle(w);
      const M = w.mission;
      let moved = false, step = 0, kinds = new Set();
      const t0 = performance.now();
      while (M.time < 600 && w.state === 'playing') {
        if (M.kind === 'capture') {
          if (step === 180) setOrder(w, 'advance');
          if (step % 300 === 0 && step > 0) {
            const live = w.enemies.filter((e) => e.alive);
            const at = live.find((e) => e.enemyType === 'atgun') || live.find((e) => e.enemyType === 'boss') || live[0];
            if (at) callSupport(w, 'strike', [at.x, 0, at.z]).ok || callSupport(w, 'recon', [at.x, 0, at.z]);
            const near = live.filter((e) => Math.hypot(e.x - M.base.x, e.z - M.base.z) < 40);
            if (M.time > 20 && !near.length) { orderMove(w, myUnits(w).map((u) => u.id), M.base.x, M.base.z); moved = true; }
            else if (near.length && moved) { moved = false; setOrder(w, 'advance'); }
          }
        }
        stepWorld(w, {}, DT);
        for (const e of w.events) kinds.add(e.type);
        w.events.length = 0; step++;
      }
      slow = Math.max(slow, (performance.now() - t0) / step);
      results.push({ n, state: w.state, t: Math.round(M.time), stars: M.result ? M.result.stars : 0, losses: M.losses, kinds });
    }
    check(`전술 지휘 봇이 미션 1~${MISSION_COUNT} 을 모두 깬다 (8~10 은 한 단계 강화한 부대로)`, results.every((r) => r.state === 'won' && r.stars >= 1), results.map((r) => `m${r.n} ${r.state} ${r.t}초 ★${r.stars} 손실 ${r.losses}`).join(' · '));
    check('미션 1 은 쉽다: 봇이 손실 1 이하로 2분 안에 깬다', results[0].losses <= 1 && results[0].t <= 120, `${results[0].t}초 손실 ${results[0].losses}`);
    check(`길찾기를 써도 한 스텝이 가볍다 (가장 느린 미션 평균 ${slow.toFixed(3)}ms ≤ 2ms)`, slow <= 2);
    // 소리: 전술 전투에서 나오는 모든 사건이 아는 효과음으로만 바뀐다
    const ear = { x: 0, z: 0, yaw: 0, playerId: 1, tactical: true, distMul: CONFIG.audio.tacticalDist };
    const all = new Set(results.flatMap((r) => [...r.kinds]));
    const bad = [];
    for (const type of all) for (const ev of [{ type, pos: [10, 1, 20], team: 'player', kind: 'ally', why: 'wiped', won: false, dmg: 30, id: 1 }, { type, pos: [10, 1, 20], team: 'enemy', kind: 'enemy', soft: true, dmg: 30, id: 2 }]) {
      for (const c of cuesFor(ev, ear)) if (!CUES.includes(c.cue) || !(c.vol > 0 && c.vol <= 1) || Math.abs(c.pan) > 1) bad.push(`${type}:${c.cue}`);
    }
    check('전술 전투의 모든 사건이 아는 효과음·정상 크기로 바뀐다', bad.length === 0 && all.has('unitOrder') && all.has('convoy') && all.has('destroyed'), bad.join(' '));
    const cue = (ev) => (cuesFor(ev, ear)[0] || {}).cue;
    check('지휘 전차가 맞아도 다른 부대와 같은 소리 (화면 전체가 울리는 「내가 맞았다」 소리는 없다)',
      cue({ type: 'hit', id: 1, pos: [0, 1, 10] }) === 'clang' && cuesFor({ type: 'playerHit', dmg: 40 }, ear).length === 0 && vibrateFor({ type: 'playerHit', dmg: 40 }, ear) === 0);
    check('명령·행렬 등장·놓침에 소리가 난다', cue({ type: 'unitOrder', kind: 'move', n: 2 }) === 'order' && cue({ type: 'convoy' }) === 'warn' && cue({ type: 'escaped' }) === 'warn');
    check('전술 지휘에서는 내 부대의 포성도 거리만큼 (화면이 보는 곳 기준), 보병은 폭발음이 없다',
      cue({ type: 'fire', player: true, team: 'player', pos: [0, 2, 10] }) === 'fire' && cuesFor({ type: 'fire', player: true, team: 'player', pos: [0, 2, 10] }, ear)[0].vol > cuesFor({ type: 'fire', player: true, team: 'player', pos: [0, 2, 150] }, ear)[0].vol
      && cuesFor({ type: 'destroyed', team: 'enemy', kind: 'enemy', soft: true, pos: [0, 1, 10] }, ear).every((c) => c.cue !== 'destroyed'));
  }

  // ── 화면: 나무숲 · 테마 · 필요한 화면 요소 ──
  {
    const Wd = CONFIG.look.woods, tol = Wd.jitter + 0.01;
    let ok = true, total = 0, onRoad = 0, heavy = 0;
    for (let n = 1; n <= MISSION_COUNT; n++) {
      const w = tac(n), spots = SC.treeSpots(w.woods, w.roads);
      total += spots.length;
      if (spots.length > Wd.maxTrees) ok = false;
      for (const s of spots) {
        if (!inWoods(w.woods.map((v) => ({ ...v, hw: v.hw + tol, hl: v.hl + tol })), s.x, s.z)) ok = false;
        if (w.roads.some(([rx, rz, rw, rl, yaw = 0]) => { const dx = s.x - rx, dz = s.z - rz, c = Math.cos(yaw), sn = Math.sin(yaw); return Math.abs(dx * c - dz * sn) <= rw / 2 && Math.abs(dx * sn + dz * c) <= rl / 2; })) onRoad++;
      }
      const built = SC.buildWoods({ add() {} }, w.woods, SC.lookFor(w.mission.theme), w.roads);
      heavy = Math.max(heavy, built ? built.triangles : 0);
      if ((w.woods.length > 0) !== !!built) ok = false;
    }
    check(`나무는 숲 구역 안에만, 길 위에는 서지 않는다 (모두 ${total}그루)`, ok && total > 100 && onRoad === 0, `길 위 ${onRoad}`);
    check(`나무숲 삼각형 ${heavy} — 배경 상한의 1/4 안`, heavy > 0 && heavy <= CONFIG.perf.sceneryTriangles / 4);
    const th = CONFIG.look.themes;
    check('전장 테마: 사막 · 설원 (짝수 미션은 설원)', !!th.desert && !!th.snow && SC.lookFor('snow').name === 'snow' && SC.lookFor(undefined).name === 'desert'
      && CONFIG.missions.list.map((m) => m.theme).join() === 'desert,snow,desert,snow,desert,snow,desert,snow,desert,snow');
    check('폭발·연기 숫자가 config.look.fx 에 있고, 연기 기둥 수에 상한이 있다', CONFIG.look.fx.column.max <= 8 && CONFIG.look.fx.column.time >= 20 && CONFIG.look.fx.fireball.count > 0 && CONFIG.look.fx.decals <= 64);
    // 화면 요소: 코드가 찾는 id 가 index.html 에 모두 있다 (하나라도 없으면 화면이 뜨지 않는다)
    const html = readFileSync(new URL('../index.html', import.meta.url), 'utf8');
    const missing = [];
    for (const f of ['ui.js', 'missionui.js', 'main.js']) {
      const src = readFileSync(new URL(`../js/${f}`, import.meta.url), 'utf8');
      for (const m of src.matchAll(/\$\('([A-Za-z0-9_]+)'\)/g)) if (!html.includes(`id="${m[1]}"`)) missing.push(`${f}:${m[1]}`);
    }
    check('코드가 찾는 화면 요소(id)가 index.html 에 모두 있다', missing.length === 0, missing.join(' '));
    check('탱크 시점 화면(조준선·조이스틱·발사 버튼)은 없앴다', !/id="(crosshair|touch|tFire|stickZone|radar|ammoBox)"/.test(html) && ['all', 'advance', 'stop', 'recon', 'strike'].every((k) => html.includes(`data-cmd="${k}"`)));
    const main = readFileSync(new URL('../js/main.js', import.meta.url), 'utf8');
    check('게임은 전술 지휘로 시작한다 (main.js)', /createWorld\(\{[^}]*tactical: true/s.test(main) && main.includes("createTactics(world)"));
  }
}

console.log('\n[미션 10개 — 5~10 (기획서 ⑮)]');
{
  const { myUnits } = await import('../js/sim/core.js');
  const { inWoods } = await import('../js/sim/map.js');
  const L = CONFIG.missions.list;
  const tac = (n, extra = {}) => createWorld({ mode: 'mission', mission: n, tactical: true, seed: 7, ...extra });
  check('미션은 10개: 매복은 2·5·8, 나머지는 점령', MISSION_COUNT === 10 && L.length === 10 && L.map((m, i) => (m.kind === 'ambush' ? i + 1 : 0)).filter(Boolean).join() === '2,5,8');
  check('뒤로 갈수록 적이 정확해지고(난이도) 보상이 커진다. 마지막 미션은 난이도 10', L.every((m, i) => i === 0 || (m.diff >= L[i - 1].diff && m.reward > L[i - 1].reward)) && L[9].diff === CONFIG.difficulty.levels);
  check('모든 미션에 이름·설명·별 조건이 있다', L.every((m) => m.name && m.sub && m.starBonus > 0 && m.starLosses >= 1 && (m.kind === 'ambush' ? m.maxEscape >= 1 : m.starTime > 0) && m.deploy >= 4));
  const counts = Array.from({ length: 10 }, (_, i) => { const l = missionLayout(i + 1); return l.enemies.length + l.convoy.length; });
  check(`미션 5~10 의 적은 미션 4(12대) 이상, 상한 ${CONFIG.missions.maxEnemies}대 이하`, counts.slice(4).every((c) => c >= counts[3] - 2 && c <= CONFIG.missions.maxEnemies) && Math.max(...counts) > counts[3], counts.join(' / '));
  {
    const w = tac(10), M = w.mission, boss = w.enemies.find((e) => e.enemyType === 'boss');
    check('미션 10: 보스 「요새전차」가 기지의 원 안을 지킨다 (격파해야 점령된다)', !!boss && Math.hypot(boss.x - M.base.x, boss.z - M.base.z) <= M.base.r && boss.maxHp === CONFIG.enemies.boss.hp && !!boss.ai.post
      && w.enemies.filter((e) => e.enemyType === 'boss').length === 1 && Array.from({ length: 9 }, (_, i) => missionLayout(i + 1)).every((l) => !l.enemies.some((e) => e.type === 'boss')));
    autoDeploy(w); startBattle(w);
    const hp = boss.hp;
    applyDamage(w, boss, 100, w.player.id);
    check('보스는 한 방에 격파되지 않는다 (체력을 깎아야 한다)', boss.alive && boss.hp === hp - 100 && CONFIG.oneShot.boss === false);
  }
  {
    const w6 = tac(6), w9 = tac(9);
    for (const w of [w6, w9]) { autoDeploy(w); startBattle(w); stepWorld(w, {}, DT); }
    const hid6 = w6.enemies.filter((e) => e.enemyType === 'heavy' && e.cover), guns = w9.enemies.filter((e) => e.enemyType === 'atgun');
    check('미션 6: 첫 방어선의 중전차가 나무 띠에 숨어 있다 · 미션 9: 대전차포 4문이 모두 덤불숲에 숨어 있다 (쏘기 전에는 안 보인다)',
      hid6.length >= 2 && guns.length === 4 && guns.every((g) => g.cover && inWoods(w9.woods, g.x, g.z)), `${hid6.length} · ${guns.filter((g) => g.cover).length}`);
    const w7 = tac(7);
    check('미션 7 시가전: 벽이 가장 많고(골목), 적 보병이 5분대', w7.walls.length > Math.max(...[1, 3, 4, 6, 9, 10].map((n) => tac(n).walls.length)) && w7.enemies.filter((e) => e.enemyType === 'inf').length === 5, `${w7.walls.length}`);
    const l8 = missionLayout(8), gap = Math.max(...l8.convoy.map((c, i) => (i ? c.t - l8.convoy[i - 1].t : 0)));
    check('미션 8: 적 행렬 12대가 두 무리로 나뉘어 온다 (사이가 30초 넘게 뜬다)', l8.convoy.length === 12 && gap >= 30 && L[7].maxEscape === 3, `${gap}`);
  }
  {
    // 행렬이 잔해에 갇히지 않는다: 들머리를 잔해로 빙 둘러 막아도 밀고 지나간다 (예전에는 마지막 한 대가 숲에서 못 나와 미션이 끝나지 않았다)
    const C = CONFIG.missions.convoy;
    const trial = (jam) => {
      const keep = C.jam;
      C.jam = jam;
      try {
        const w = tac(2);
        w.godMode = true;
        startBattle(w);
        w.player.x = 95; w.player.z = -95; w.player.home = { x: 95, z: -95, yaw: 0 };
        const en = w.mission.entry;
        for (let i = 0; i < 8; i++) {
          const a = (i / 8) * Math.PI * 2, e = spawnEnemy(w, 'heavy', en.x + Math.sin(a) * 9, en.z + Math.cos(a) * 9, a + Math.PI / 2);
          applyDamage(w, e, 99999);
        }
        let pushed = false;
        const n = Math.round(150 / DT);
        for (let i = 0; i < n && w.state === 'playing' && w.mission.escaped === 0; i++) {
          stepWorld(w, {}, DT); w.events.length = 0;
          if (w.enemies.some((e) => e.alive && e.pushT > 0)) pushed = true;
        }
        return { escaped: w.mission.escaped, pushed, far: Math.max(0, ...w.enemies.filter((e) => e.alive).map((e) => Math.hypot(e.x - en.x, e.z - en.z))) };
      } finally { C.jam = keep; }
    };
    const off = trial(1e9), on = trial(C.jam);
    check('잔해에 둘러싸인 행렬: 그냥 두면 못 나오지만(검사용), 잠깐 잔해를 밀고 지나가 길 끝까지 간다', off.escaped === 0 && !off.pushed && off.far < 14 && on.pushed && on.escaped >= 1,
      `끈 경우 놓침 ${off.escaped} 멀리 ${off.far.toFixed(0)}m · 켠 경우 놓침 ${on.escaped} 밀기 ${on.pushed}`);
  }
}

console.log('\n[화면 켜 두기 — 전투 중에는 폰 화면이 꺼지지 않는다]');
{
  const { createWakeLock } = await import('../js/wakelock.js');
  const tick = () => new Promise((r) => setTimeout(r, 0));
  const fakeDoc = () => { const h = {}; return { visibilityState: 'visible', addEventListener: (t, f) => { h[t] = f; }, fire: (t) => h[t] && h[t]() }; };
  const fakeNav = (fail = false) => {
    const nav = { asked: 0, released: 0, locks: [] };
    nav.wakeLock = { request: async (kind) => {
      nav.asked++;
      if (fail || kind !== 'screen') throw new Error('denied');
      const l = { on: null, addEventListener: (t, f) => { l.on = f; }, release: async () => { nav.released++; if (l.on) l.on(); } };
      nav.locks.push(l);
      return l;
    } };
    return nav;
  };
  {
    const nav = fakeNav(), doc = fakeDoc(), wl = createWakeLock(nav, doc);
    wl.set(true); await tick();
    check('전투가 시작되면 화면 켜 두기를 요청한다', wl.supported && wl.held && nav.asked === 1);
    wl.set(true); await tick();
    check('이미 켜 두었으면 다시 요청하지 않는다', nav.asked === 1);
    // 다른 앱을 봤다가 돌아옴: 브라우저가 잠금을 풀어 버린다 → 다시 요청
    doc.visibilityState = 'hidden'; nav.locks[0].on(); doc.fire('visibilitychange'); await tick();
    const hiddenAsked = nav.asked;
    doc.visibilityState = 'visible'; doc.fire('visibilitychange'); await tick();
    check('화면을 가렸다가 돌아오면 다시 켜 둔다 (가려진 동안에는 요청하지 않는다)', hiddenAsked === 1 && nav.asked === 2 && wl.held);
    wl.set(false); await tick();
    check('일시정지·결과 화면에서는 풀어 준다', !wl.held && nav.released === 1);
  }
  {
    const nav = fakeNav(true), doc = fakeDoc(), wl = createWakeLock(nav, doc);
    wl.set(true); await tick();
    const first = nav.asked;
    doc.fire('pointerdown'); await tick();
    check('거절당해도 게임은 멈추지 않고, 화면을 누를 때 다시 요청한다', !wl.held && first === 1 && nav.asked === 2);
    const none = createWakeLock({}, fakeDoc());
    none.set(true); await tick();
    check('지원하지 않는 브라우저에서는 아무 일도 하지 않는다 (오류 없음)', none.supported === false && !none.held);
  }
  const main = readFileSync(new URL('../js/main.js', import.meta.url), 'utf8');
  check('게임 루프가 전투 중일 때만 화면을 켜 둔다 (main.js)', main.includes('createWakeLock()') && main.includes('wake.set(playing())'));
}

console.log('\n[화질 — 선명하게 시작하고, 버거우면 화소 배율을 낮춘다]');
{
  const { createQuality } = await import('../js/quality.js');
  const K = CONFIG.look.quality;
  const run = (q, fps, sec) => { const out = []; for (let t = 0; t < sec; t += 1 / fps) { const r = q.sample(1 / fps); if (r) out.push(r); } return out; };
  {
    const q = createQuality(K.ratio);
    check('60프레임이 나오면 처음 화질(가장 선명) 그대로 둔다', run(q, 60, 40).length === 0 && q.ratio === K.ratio);
  }
  {
    const q = createQuality(K.ratio);
    const early = run(q, 25, K.warmup + K.lowTime - 0.5);
    const first = run(q, 25, 1.5);
    check('프레임이 계속 낮으면 한 단계 낮춘다 (잠깐 지켜본 뒤에)', early.length === 0 && first.length === 1 && first[0] === K.ratio - K.step, `${early} / ${first}`);
    const rest = run(q, 25, 120);
    check(`계속 버거우면 ${K.min} 까지 내려가고 그 아래로는 안 내려간다 (한 번에 한 단계씩)`, q.ratio === K.min && rest[rest.length - 1] === K.min && rest.every((r, i) => (i ? rest[i - 1] : first[0]) - r === K.step), `${rest}`);
  }
  {
    const q = createQuality(K.ratio);
    run(q, 60, K.warmup + 1);
    for (let i = 0; i < 40; i++) q.sample(1.5);          // 다른 앱을 보다 돌아온 긴 프레임들
    check('아주 긴 프레임(탭을 가렸다 돌아옴)은 세지 않는다', q.ratio === K.ratio);
    const spike = [];
    for (let i = 0; i < 600; i++) { const r = q.sample(i % 30 === 0 ? 1 / 20 : 1 / 60); if (r) spike.push(r); }
    check('가끔 한 번 튀는 프레임으로는 낮추지 않는다', spike.length === 0);
  }
  {
    const q = createQuality(K.ratio);
    run(q, 25, K.warmup + K.lowTime + 1);                 // 한 단계 내려감
    const low = q.ratio;
    const up = run(q, 60, K.settle + K.highTime + 1);     // 여유가 오래 이어짐 → 한 번 올려 본다
    const down = run(q, 25, K.settle + K.lowTime + 1);    // 올렸더니 다시 버거움 → 내리고, 그 배율을 상한으로
    const again = run(q, 60, 120);
    check('여유가 생기면 한 번 올려 보고, 다시 버거우면 내린 뒤로는 올리지 않는다 (오르락내리락하지 않는다)',
      low === K.ratio - K.step && up.length === 1 && up[0] === K.ratio && down[0] === low && again.length === 0 && q.ratio === low && q.cap === low, `${up} / ${down} / ${again}`);
  }
  {
    const q = createQuality(1);
    check('화소 배율이 원래 낮은 화면(1배)은 더 낮추지 않는다', run(q, 20, 60).length === 0 && q.ratio === 1);
  }
  const rsrc = readFileSync(new URL('../js/render.js', import.meta.url), 'utf8'), msrc = readFileSync(new URL('../js/main.js', import.meta.url), 'utf8');
  check('폰에서도 계단 현상 없이 그리고(안티에일리어싱), 화질 조절은 게임 루프에서 guard 로 감싼다',
    rsrc.includes('antialias: true') && rsrc.includes('QL.ratio') && rsrc.includes('function setRatio') && msrc.includes("guard('화질'") && msrc.includes('quality.sample(rawDt)'));
  const hsrc = readFileSync(new URL('../index.html', import.meta.url), 'utf8'), csrc = readFileSync(new URL('../css/style.css', import.meta.url), 'utf8');
  check('화면 가장자리 어둡기(비네트)는 누르기를 가로막지 않는다', hsrc.includes('id="vignette"') && /#vignette \{[^}]*pointer-events: none/.test(csrc));
}

console.log('\n[폭발·연기 무늬 — 뭉게뭉게한 연기 · 너울거리는 불꽃]');
{
  const { puffAtlas } = await import('../js/fxtex.js');
  const F = CONFIG.look.fx, PK = F.puff;
  for (const kind of ['smoke', 'fire']) {
    const a = puffAtlas(kind), cell = a.cell, at = (c, i, j, ch) => a.data[(((c > 1 ? cell : 0) + j) * a.size + (c % 2) * cell + i) * 4 + ch] / 255;
    let edgeMax = 0, coreSum = 0, coreN = 0, ringMin = 1, ringMax = 0, diff = 0, diffN = 0, up = 0, upW = 0, dn = 0, dnW = 0, hotIn = 0, hotInN = 0, hotOut = 0, hotOutN = 0;
    for (let c = 0; c < 4; c++) for (let j = 0; j < cell; j++) for (let i = 0; i < cell; i++) {
      const u = ((i + 0.5) / cell) * 2 - 1, v = ((j + 0.5) / cell) * 2 - 1, r = Math.hypot(u, v), d = at(c, i, j, 1), sh = at(c, i, j, 0);
      if (i < 2 || j < 2 || i >= cell - 2 || j >= cell - 2) edgeMax = Math.max(edgeMax, d);
      if (r < 0.25) { coreSum += d; coreN++; }
      if (Math.abs(r - 0.66) < 0.02) { ringMin = Math.min(ringMin, d); ringMax = Math.max(ringMax, d); }
      if (c > 0) { diff += Math.abs(d - at(0, i, j, 1)); diffN++; }
      if (d > 0.3) { if (v < -0.15) { up += sh * d; upW += d; } else if (v > 0.15) { dn += sh * d; dnW += d; } }
      if (d > 0.05) { if (r < 0.3) { hotIn += sh; hotInN++; } else if (r > 0.6) { hotOut += sh; hotOutN++; } }
    }
    check(`${kind}: 덩이 4개가 한 장(${a.size}px)에 담기고, 칸의 가장자리는 완전히 투명하다 (네모난 테두리가 보이지 않는다)`, a.size === cell * 2 && a.data.length === a.size * a.size * 4 && cell === PK.cell && edgeMax === 0, `${edgeMax}`);
    check(`${kind}: 가운데는 짙고, 윤곽은 들쭉날쭉하다 (매끈한 동그라미가 아니다)`, coreSum / coreN > 0.5 && ringMax - ringMin > 0.5, `가운데 ${(coreSum / coreN).toFixed(2)} · 윤곽 ${ringMin.toFixed(2)}~${ringMax.toFixed(2)}`);
    check(`${kind}: 덩이 4개의 모양이 서로 다르고, 늘 같은 그림이 나온다`, diff / diffN > 0.05 && Buffer.compare(Buffer.from(puffAtlas(kind).data), Buffer.from(a.data)) === 0, `${(diff / diffN).toFixed(3)}`);
    if (kind === 'smoke') check('연기: 덩이의 윗면이 햇빛을 받아 아랫면보다 밝다', up / upW > dn / dnW + 0.08, `${(up / upW).toFixed(2)} vs ${(dn / dnW).toFixed(2)}`);
    else check('불꽃: 가운데가 가장자리보다 뜨겁다(밝다)', hotIn / hotInN > hotOut / hotOutN + 0.2, `${(hotIn / hotInN).toFixed(2)} vs ${(hotOut / hotOutN).toFixed(2)}`);
  }
  const nFire = Math.floor(CONFIG.perf.maxParticles * 0.38), nSmoke = Math.floor(CONFIG.perf.maxParticles * 0.42);
  check('격파 폭발 한 번에 한꺼번에 나오는 입자는 풀의 절반 이하 (여러 대가 같이 터져도 모자라지 않게)',
    F.fireball.count + F.core.count + F.embers <= nFire / 2 && 6 + F.dustRing.count <= nSmoke / 2 && F.core.count >= 1 && F.dustRing.count >= 6 && F.embers >= 6,
    `불꽃 ${F.fireball.count + F.core.count + F.embers}/${nFire} · 연기 ${6 + F.dustRing.count}/${nSmoke}`);
  const rsrc = readFileSync(new URL('../js/render.js', import.meta.url), 'utf8');
  check('입자는 계산해 만든 덩이 무늬를 쓰고(받을 파일 없음), 입자마다 무늬 칸을 고른다. 연기는 조금만 기울인다',
    rsrc.includes("puffTexture('fire')") && rsrc.includes("puffTexture('smoke')") && rsrc.includes('instCell') && !rsrc.includes('softTexture') && PK.tilt < 1 && PK.spin.smoke < PK.spin.fire);
}

console.log('\n[궤도 자국 · 이동 흙먼지]');
{
  const { treadTile } = await import('../js/fxtex.js');
  const F = CONFIG.look.fx, TK = F.tread, TR = F.trail, a = treadTile();
  const at = (i, j, ch) => a.data[(j * a.w + i) * 4 + ch] / 255, mid = Math.floor(a.w / 2);
  let sideMax = 0, flips = 0, prev = null, seam = 0, bodyShade = 0, ridgeShade = 0, ridgeAlpha = 0;
  const ri = Math.round(((TK.body + 1) / 2 + 0.03) * a.w);          // 밀려난 둔덕이 있는 열
  for (let j = 0; j < a.h; j++) {
    sideMax = Math.max(sideMax, at(0, j, 1), at(a.w - 1, j, 1));
    const dark = at(mid, j, 0) < TK.flat - TK.groove / 2;            // 마디 홈 안인가
    if (prev !== null && dark !== prev) flips++;
    prev = dark;
    bodyShade += at(mid, j, 0) / a.h; ridgeShade += at(ri, j, 0) / a.h; ridgeAlpha += at(ri, j, 1) / a.h;
  }
  for (let i = 0; i < a.w; i++) seam += Math.abs(at(i, 0, 1) - at(i, a.h - 1, 1)) / a.w;
  check(`궤도 자국 무늬: ${a.w}×${a.h} 화소, 양옆 끝은 투명하다`, a.w === TK.texW && a.h === TK.texH && a.data.length === a.w * a.h * 4 && sideMax === 0, `${sideMax}`);
  check(`한 토막에 마디 홈이 ${TK.cleats}줄 눌려 있다 (매끈한 띠가 아니다)`, flips >= TK.cleats * 2 - 1 && flips <= TK.cleats * 2 + 1, `어두움↔밝음 ${flips}번`);
  check('궤도가 지나간 자리는 어둡고, 양옆으로 밀려난 둔덕은 밝다', ridgeShade > bodyShade + 0.25 && ridgeAlpha > 0.15, `${bodyShade.toFixed(2)} vs ${ridgeShade.toFixed(2)}`);
  check('토막을 길이 방향으로 이어 붙여도 끊긴 자리가 보이지 않고, 늘 같은 그림이 나온다', seam < 0.12 && Buffer.compare(Buffer.from(treadTile().data), Buffer.from(a.data)) === 0, `${seam.toFixed(3)}`);
  const widest = Math.min(...['light', 'medium', 'heavy'].map((k) => CONFIG.tanks[k].hull.w));
  check('자국 두 줄이 차체 폭 안에 들어가고 서로 겹치지 않는다', TK.width * 2 < widest && TK.step > 0 && CONFIG.perf.trackMarks * TK.step / 2 >= 400, `폭 ${TK.width}m × 2 < ${widest}m · 남는 길이 ${CONFIG.perf.trackMarks * TK.step / 2}m`);
  check('테마마다 자국 색(눌린 자리·둔덕)과 먼지 색이 있다', Object.values(CONFIG.look.themes).every((t) => t.track && t.track[1] > 0 && t.track[1] <= 1 && t.trackLight > t.track[0]) && TR.color > 0);
  check('이동 흙먼지는 연기 입자의 절반까지만 쓴다 (폭발 연기가 먼저다) · 길 위에서는 덜 난다', TR.busy <= 0.5 && TR.road < 1 && TR.every >= 1 && TR.minSpeed > 0 && TR.back >= 0.5);
  const rsrc = readFileSync(new URL('../js/render.js', import.meta.url), 'utf8');
  check('화면: 자국은 계산한 무늬를 쓰고, 오래된 자국부터 옅어지며, 길 위에는 남지 않는다', rsrc.includes('treadTile()') && rsrc.includes('fadeMarks()') && rsrc.includes('if (onRoad(cx, cz)) return false') && rsrc.includes('TR.busy'));
}

console.log(`\n결과: ${pass} 통과 / ${fail} 실패`);
process.exit(fail ? 1 : 0);
