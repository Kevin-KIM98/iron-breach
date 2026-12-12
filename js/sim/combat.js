// 충돌 검사와 장갑 판정 (순수 로직)
import { CONFIG } from '../config.js';
import { worldToLocal } from './math.js';

// 선분 p0→p1 과 회전 상자(box: x,y,z 중심, yaw, hw,hh,hl 반크기)의 첫 교차.
// 반환 { t(0..1), n:[nx,ny,nz] 로컬 법선, d:[dx,dy,dz] 로컬 진행방향 } 또는 null
export function segmentBox(p0, p1, box) {
  const [ox, oz] = worldToLocal(p0[0] - box.x, p0[2] - box.z, box.yaw);
  const oy = p0[1] - box.y;
  const [dx, dz] = worldToLocal(p1[0] - p0[0], p1[2] - p0[2], box.yaw);
  const dy = p1[1] - p0[1];
  const o = [ox, oy, oz], d = [dx, dy, dz], h = [box.hw, box.hh, box.hl];
  let tmin = 0, tmax = 1, axis = -1, sign = 0;
  for (let i = 0; i < 3; i++) {
    if (Math.abs(d[i]) < 1e-9) {
      if (o[i] < -h[i] || o[i] > h[i]) return null;
      continue;
    }
    let t1 = (-h[i] - o[i]) / d[i];
    let t2 = (h[i] - o[i]) / d[i];
    let s = -1;                       // t1 은 -면 진입
    if (t1 > t2) { const tmp = t1; t1 = t2; t2 = tmp; s = 1; }
    if (t1 > tmin) { tmin = t1; axis = i; sign = s; }
    if (t2 < tmax) tmax = t2;
    if (tmin > tmax) return null;
  }
  if (axis < 0) return null;          // 시작점이 이미 상자 안 — 무시
  const n = [0, 0, 0]; n[axis] = sign;
  return { t: tmin, n, d };
}

// 선분과 구(바위)
export function segmentSphere(p0, p1, c, r) {
  const dx = p1[0] - p0[0], dy = p1[1] - p0[1], dz = p1[2] - p0[2];
  const fx = p0[0] - c[0], fy = p0[1] - c[1], fz = p0[2] - c[2];
  const a = dx * dx + dy * dy + dz * dz;
  const b = 2 * (fx * dx + fy * dy + fz * dz);
  const cc = fx * fx + fy * fy + fz * fz - r * r;
  const disc = b * b - 4 * a * cc;
  if (disc < 0 || a < 1e-12) return null;
  const t = (-b - Math.sqrt(disc)) / (2 * a);
  if (t < 0 || t > 1) return null;
  return { t };
}

// 로컬 법선 → 맞은 면
export function faceOf(n) {
  if (Math.abs(n[1]) > 0.5) return 'top';
  if (n[2] > 0.5) return 'front';
  if (n[2] < -0.5) return 'rear';
  return 'side';
}

// 법선에서 벗어난 각도(도). 0 = 수직으로 정면 명중, 90 = 스치듯
export function impactAngleDeg(d, n) {
  const len = Math.hypot(d[0], d[1], d[2]) || 1;
  const dot = Math.abs((d[0] * n[0] + d[1] * n[1] + d[2] * n[2]) / len);
  return Math.acos(Math.min(1, dot)) * 180 / Math.PI;
}

// 장갑 판정: { face, angle, ricochet, mul }
// frontRicochet: 정면 장갑이 더 단단한 전차(중전차)는 정면 도탄 각도가 더 작다
export function armorCheck(hit, ammoKey, frontRicochet) {
  const face = faceOf(hit.n);
  const angle = impactAngleDeg(hit.d, hit.n);
  const ammo = CONFIG.ammo[ammoKey];
  const limit = face === 'front' && frontRicochet ? frontRicochet : CONFIG.armor.ricochetAngle;
  const ricochet = !!(ammo && ammo.ricochet && angle > limit);
  const mul = ricochet ? 0 : CONFIG.armor[face];
  return { face, angle, ricochet, mul };
}
