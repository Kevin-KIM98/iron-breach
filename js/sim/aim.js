// 조준 도움: 움직이는 적의 예측 지점(여기를 쏘면 맞는다) · 조준 보정 (순수 계산 — 화면과 무관)
import { CONFIG } from '../config.js';
import { DEG } from './math.js';
import { turretPivot, castSegment, aimHeight } from './core.js';

// 목표가 지금 속도로 계속 움직일 때, shooter 가 지금 쏘면 맞는 지점 [x, y, z]
export function leadPoint(shooter, target, ammoKey = shooter.ammo) {
  const speed = CONFIG.ammo[ammoKey].speed;
  const piv = turretPivot(shooter);
  const y = target.cfg ? aimHeight(target) : target.y;
  const v = target.cfg ? [Math.sin(target.yaw) * target.speed, Math.cos(target.yaw) * target.speed] : [0, 0];
  let x = target.x, z = target.z;
  for (let i = 0; i < CONFIG.aim.leadIters; i++) {
    const t = Math.hypot(x - piv[0], z - piv[2]) / speed;
    x = target.x + v[0] * t; z = target.z + v[1] * t;
  }
  return [x, y, z];
}

// 조준할 수 있는 상대: 살아 있는 적 전차·대전차포, 사격장 표적, 적 드론
function candidates(world) {
  return [...world.enemies, ...world.targets, ...world.drones.filter((d) => d.team !== 'player')].filter((t) => t.alive);
}

// 조준선(camPos → camDir)에서 가장 가까운 상대와 그 예측 지점. maxDeg 안에 없으면 null
// needLos: 벽·바위 뒤의 상대는 잡지 않는다
export function nearestToAim(world, camPos, camDir, maxDeg, needLos = true) {
  const p = world.player, A = CONFIG.aim;
  let best = null;
  for (const t of candidates(world)) {
    if (Math.hypot(t.x - p.x, t.z - p.z) > A.maxDist) continue;
    const pt = leadPoint(p, t);
    const dx = pt[0] - camPos[0], dy = pt[1] - camPos[1], dz = pt[2] - camPos[2];
    const len = Math.hypot(dx, dy, dz);
    if (len < 1) continue;
    const cos = (dx * camDir[0] + dy * camDir[1] + dz * camDir[2]) / len;
    const angle = Math.acos(Math.max(-1, Math.min(1, cos))) / DEG;
    if (angle > maxDeg || (best && angle >= best.angle)) continue;
    best = { target: t, point: pt, angle };
  }
  if (!best || !needLos) return best;
  const t = best.target, piv = turretPivot(p);
  const to = [t.x, t.cfg ? aimHeight(t) : t.y, t.z];
  const hit = castSegment(world, [piv[0], piv[1] + 0.3, piv[2]], to, p.id, p.team);
  return hit && hit.obj === t ? best : null;
}

// 조준 보정: 조준선이 상대의 예측 지점에서 deg 안이면 그 지점을 돌려준다 (포가 그곳을 겨눈다). 아니면 null
export function assistAim(world, camPos, camDir, deg) {
  if (!(deg > 0) || !world.player.alive) return null;
  return nearestToAim(world, camPos, camDir, deg, true);
}

// 예측 조준 표시: 조준선 근처에서 움직이는 상대의 예측 지점 (가만히 있는 상대는 표시하지 않는다)
export function leadHint(world, camPos, camDir) {
  const A = CONFIG.aim;
  if (!world.player.alive) return null;
  const n = nearestToAim(world, camPos, camDir, A.leadShow, true);
  if (!n || !n.target.cfg || Math.abs(n.target.speed) < A.leadMinSpeed) return null;
  return n;
}
