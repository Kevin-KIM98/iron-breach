// 순수 수학 도우미 (three.js 없이 동작 — 브라우저 밖 테스트용)

export const DEG = Math.PI / 180;

export function clamp(v, a, b) { return v < a ? a : v > b ? b : v; }

// 각도를 -PI..PI 로
export function wrapAngle(a) {
  a = (a + Math.PI) % (Math.PI * 2);
  if (a < 0) a += Math.PI * 2;
  return a - Math.PI;
}

// cur 를 target 쪽으로 최대 maxStep 만큼 회전
export function rotateToward(cur, target, maxStep) {
  const d = wrapAngle(target - cur);
  if (Math.abs(d) <= maxStep) return target;
  return wrapAngle(cur + Math.sign(d) * maxStep);
}

export function approach(cur, target, maxStep) {
  if (cur < target) return Math.min(cur + maxStep, target);
  return Math.max(cur - maxStep, target);
}

// yaw: 로컬 +Z(앞)가 월드 (sin yaw, 0, cos yaw) 로 향함. 로컬 +X 는 (cos, 0, -sin)
export function worldToLocal(dx, dz, yaw) {
  const c = Math.cos(yaw), s = Math.sin(yaw);
  return [dx * c - dz * s, dx * s + dz * c];
}
export function localToWorld(lx, lz, yaw) {
  const c = Math.cos(yaw), s = Math.sin(yaw);
  return [lx * c + lz * s, -lx * s + lz * c];
}

export function dirFromYawPitch(yaw, pitch) {
  const cp = Math.cos(pitch);
  return [Math.sin(yaw) * cp, Math.sin(pitch), Math.cos(yaw) * cp];
}

// 포물선 탄도: 속도 v, 중력 g, 수평거리 d, 높이차 h 를 맞히는 낮은 쪽 발사각. 못 닿으면 null
export function solvePitch(v, g, d, h) {
  if (d < 0.01) return h >= 0 ? Math.PI / 2 : -Math.PI / 2;
  const v2 = v * v;
  const disc = v2 * v2 - g * (g * d * d + 2 * h * v2);
  if (disc < 0) return null;
  return Math.atan((v2 - Math.sqrt(disc)) / (g * d));
}

// 결정론적 난수 (테스트 재현용)
export function makeRng(seed = 1) {
  let s = seed >>> 0;
  return () => {
    s = (s + 0x6D2B79F5) >>> 0;
    let t = s;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
