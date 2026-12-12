// IRON BREACH — 모든 능력치 숫자는 여기에만 둔다. 밸런스 조정은 이 파일만 고친다.
// 단위: 거리 m, 시간 초, 각도 도(°)

export const CONFIG = {
  sim: { hz: 60 },

  world: {
    halfSize: 130,          // 사격장 경계 (±130m)
    gravity: 9.8,
  },

  // 내 탱크 3종 (M1 사격장에서는 중형전차만 사용)
  tanks: {
    medium: {
      name: '스틸혼', hp: 500, damage: 70, reload: 2.0,
      maxSpeed: 12, reverseSpeed: 6, accel: 8, brake: 16,
      turnRate: 50, turretRate: 60, gunPitchRate: 22,
      gunMinPitch: -8, gunMaxPitch: 20,
      radius: 2.8,
      hull: { w: 3.4, h: 1.3, l: 6.2, y: 0.85 },     // y = 상자 중심 높이
      turret: { w: 2.4, h: 0.8, l: 2.8, y: 1.9, back: 0.3 },
      gunLength: 4.2,
    },
    light: {
      name: '바이퍼', hp: 320, damage: 45, reload: 1.2,
      maxSpeed: 17, reverseSpeed: 8, accel: 11, brake: 20,
      turnRate: 70, turretRate: 90, gunPitchRate: 28,
      gunMinPitch: -8, gunMaxPitch: 20, radius: 2.5,
      hull: { w: 3.0, h: 1.1, l: 5.4, y: 0.75 },
      turret: { w: 2.0, h: 0.7, l: 2.3, y: 1.65, back: 0.3 },
      gunLength: 3.6,
    },
    heavy: {
      name: '모놀리스', hp: 850, damage: 115, reload: 3.2,
      maxSpeed: 8, reverseSpeed: 4, accel: 5, brake: 12,
      turnRate: 35, turretRate: 35, gunPitchRate: 16,
      gunMinPitch: -6, gunMaxPitch: 18, radius: 3.2,
      hull: { w: 3.8, h: 1.5, l: 7.0, y: 0.95 },
      turret: { w: 2.8, h: 1.0, l: 3.2, y: 2.15, back: 0.4 },
      gunLength: 4.8,
    },
  },

  ammo: {
    AP: { name: '철갑탄', speed: 180, damageMul: 1.0, ricochet: true, splash: 0 },
    HE: { name: '고폭탄', speed: 110, damageMul: 0.7, ricochet: false, splash: 6, start: 10 },
  },

  // 맞은 면에 따른 피해 배수와 도탄 각도
  armor: { front: 0.7, side: 1.0, rear: 1.5, top: 1.0, ricochetAngle: 70 },

  mg: { rate: 10, damage: 4, speed: 400, spreadDeg: 0.8, heatPerShot: 0.055, coolPerSec: 0.35, lockTime: 2.0, life: 1.0 },

  shell: { life: 6, maxCount: 40 },

  // 사격장 표적 (움직이지 않는 더미 전차)
  target: { hp: 300, respawn: 4, popVy: 9 },
  wall: { hp: 400 },
  crate: { hp: 50 },

  feel: {
    hitstop: 0.05,
    shakeFire: 0.35, shakeHit: 0.25, shakeDuration: 0.15,
    recoil: 0.45,
  },

  camera: {
    fov: 65, sightFov: 18,
    dist: 13, minDist: 7, maxDist: 20, height: 2.6,
    sens: 0.0022, sightSens: 0.0008,
    minPitch: -25, maxPitch: 35,
  },

  perf: { maxParticles: 300, trackMarks: 200, maxTracers: 60 },
};
