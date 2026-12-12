// M1 사격장 자동 검수 — 브라우저 없이 시뮬레이션만 돌려서 완료 기준을 확인한다
// 실행: node test/sim.test.mjs
import { CONFIG } from '../js/config.js';
import { DEG, solvePitch } from '../js/sim/math.js';
import { segmentBox, armorCheck } from '../js/sim/combat.js';
import {
  createWorld, stepWorld, turretPivot, muzzlePos, predictImpact, castRay,
} from '../js/sim/world.js';

const DT = 1 / CONFIG.sim.hz;
let pass = 0, fail = 0;
function check(name, cond, info = '') {
  if (cond) { pass++; console.log('  ✔', name); }
  else { fail++; console.log('  ✘', name, info); }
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

console.log(`\n결과: ${pass} 통과 / ${fail} 실패`);
process.exit(fail ? 1 : 0);
