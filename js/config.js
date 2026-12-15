// IRON BREACH — 모든 능력치 숫자는 여기에만 둔다. 밸런스 조정은 이 파일만 고친다.
// 단위: 거리 m, 시간 초, 각도 도(°)

export const CONFIG = {
  sim: { hz: 60 },

  world: {
    halfSize: 130,          // 사격장 경계 (±130m)
    mapHalf: 100,           // 미션 전장 경계 (±100m → 200×200m)
    gravity: 9.8,
  },

  // 내 탱크 3종 (M1 사격장에서는 중형전차만 사용)
  tanks: {
    medium: {
      cls: '중형전차', name: '스틸혼', hp: 500, damage: 70, reload: 2.0,
      maxSpeed: 12, reverseSpeed: 6, accel: 8, brake: 16,
      turnRate: 50, turretRate: 60, gunPitchRate: 22,
      gunMinPitch: -8, gunMaxPitch: 20,
      radius: 2.8,
      hull: { w: 3.4, h: 1.3, l: 6.2, y: 0.85 },     // y = 상자 중심 높이
      turret: { w: 2.4, h: 0.8, l: 2.8, y: 1.9, back: 0.3 },
      gunLength: 4.2,
    },
    light: {
      cls: '경전차', name: '바이퍼', hp: 320, damage: 45, reload: 1.2,
      maxSpeed: 17, reverseSpeed: 8, accel: 11, brake: 20,
      turnRate: 70, turretRate: 90, gunPitchRate: 28,
      gunMinPitch: -8, gunMaxPitch: 20, radius: 2.5,
      hull: { w: 3.0, h: 1.1, l: 5.4, y: 0.75 },
      turret: { w: 2.0, h: 0.7, l: 2.3, y: 1.65, back: 0.3 },
      gunLength: 3.6,
    },
    heavy: {
      cls: '중전차', name: '모놀리스', hp: 850, damage: 115, reload: 3.2,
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

  // 치명타: 적 전차의 후면에 맞히면 chance 확률로 엔진 손상 → duration 초 동안 최고 속도 × slow
  // (대전차포·보스는 제외 — 보스는 엔진 블록 2배 피해 약점이 따로 있다)
  // 한 방 격파(쉬운 난이도): 내 주포가 적 전차·대전차포를 관통하면 남은 체력과 상관없이 그 한 발로 격파한다.
  // 도탄은 그대로 피해 0, 기관총·고폭탄 범위 피해는 원래 숫자대로. boss: false = 보스는 체력을 깎아야 한다
  oneShot: { enabled: true, boss: false },
  crit: { chance: 0.15, slow: 0.5, duration: 5 },

  mg: { rate: 10, damage: 4, speed: 400, spreadDeg: 0.8, heatPerShot: 0.055, coolPerSec: 0.35, lockTime: 2.0, life: 1.0,
    convergeDeg: 3 },   // 포탑이 이 각도 안으로 맞으면 기관총을 조준점으로 모아 쏜다

  shell: { life: 6, maxCount: 40 },

  // 사격장 표적 (움직이지 않는 더미 전차)
  target: { hp: 300, respawn: 4, popVy: 9 },
  wall: { hp: 400 },
  crate: { hp: 50 },

  feel: {
    hitstop: 0.06,
    shakeFire: 0.35, shakeHit: 0.38, shakeDuration: 0.15,
    shakeKill: 0.7,                      // 내가 격파했을 때 카메라 흔들림
    // 타격감(기지 탈환 미션 때 강화): 내가 격파하면 time 초(실제 시간) 동안 게임이 scale 배속으로 느려진다
    killSlow: { time: 0.45, scale: 0.3 },
    hitMark: 0.22, killMark: 0.55,       // 조준점 명중 표시(✕)가 보이는 시간: 명중 / 격파
    shockwave: { count: 4, time: 0.45, radius: 9, killRadius: 15 },   // 폭발 충격파 고리: 동시 개수 · 퍼지는 시간 · 반지름(일반 / 격파)
    shellTrail: 3.2,                     // 내 포탄을 이 배수만큼 길게 그린다 (어디로 날아가는지 보이게)
    recoil: 0.45,
    // 차체 흔들림(화면 전용): 쏘면 포 반대쪽으로 살짝 들렸다가 돌아온다. 맞아도 흔들린다
    hullKick: 1.1, hullHitKick: 0.8,     // 발사 / 피격 때 주는 회전 속도 (rad/s)
    hullSpring: 90, hullDamp: 9,         // 되돌아오는 힘 / 흔들림 줄어드는 정도
    hullKickMax: 0.14,                   // 최대 기울기 (rad)
    wreckTilt: [0.5, 0.3],               // 격파돼 튀어 오른 포탑이 기우는 정도 (앞뒤 · 좌우, 회전량에 곱함)
  },

  // ── M4: 소리 (크기는 0~1) ──
  audio: {
    master: 0.8,
    refDist: 30, hearDist: 170,      // 이 거리에서 소리 크기 절반 / 이 거리 밖은 안 들림
    feedbackMin: 0.45,               // 내가 맞힌 소리·격파 소리는 멀어도 최소 이만큼
    minVol: 0.02,                    // 이보다 작으면 아예 내지 않는다
    panWidth: 0.8,                   // 좌우로 갈라 들리는 정도 (0 = 가운데만)
    maxVoices: 22,                   // 동시에 나는 효과음 수 (폰 성능 보호)
    engineVol: 0.15, trackVol: 0.05, droneVol: 0.2,
    enginePitch: { light: 1.25, medium: 1.0, heavy: 0.8 },   // 탱크별 엔진 음높이
    vibrate: { fire: 25, hit: 45, hitEnemy: 18, kill: [0, 45, 40, 90] },  // 폰 진동 길이(ms) — 안드로이드만 지원. hitEnemy = 내가 맞혔을 때, kill = 격파(쉬었다 한 번 더)
  },

  // ── M4: 표면 텍스처 (Higgsfield 로 만든 이음새 없는 타일). tile = 타일 한 장이 덮는 길이(m)
  look: {
    ground: { url: 'textures/sand.jpg', tile: 12, color: 0xd8ac76 },
    road: { url: 'textures/road.jpg', tile: 10, color: 0x796d61 },
    wall: { url: 'textures/wall.jpg', tile: 5, color: 0xba9d7b },
    skyline: { count: 46, near: 150, far: 215,      // 맵 밖 멀리 보이는 폐허 실루엣 (웨이브 맵)
      ruins: 10, ruinMinH: 13, ruinMaxH: 24, ruinSink: 0.45, ruinColor: 0xf2e4d0,   // 그중 가까운 10채는 폐허 건물 모델 (높이 m · 땅에 묻히는 비율 · 색 곱)
      // 나머지는 창문 무늬를 입힌 상자 건물: 벽 색 · 무늬 한 장의 크기(m) · 한 장의 창문 줄 수 · 칸마다 낮아지는 비율 · 아래쪽 어둡기 · 탑 높이
      boxColor: 0xc4a47c, boxTile: 9, boxWindows: 2, boxDrop: 0.5, boxBaseShade: 0.7, towerMinH: 16, towerMaxH: 26 },
    // 하늘 (불러올 그림 없이 기기에서 한 번 그린다). horizon 은 안개 색과 같아야 먼 물체가 자연스럽게 묻힌다
    sky: { w: 1024, h: 512, horizon: 0xe6c8a2, mid: 0xdcc9b4, zenith: 0x8fa9c4, sun: 0xfff2d2, cloud: 0xfff4e4, cloudShade: 0xc9b6a6,
      cloudScale: 1.6, cloudCover: 0.5, cloudAmount: 0.8, sunGlow: 0.45 },
    // 땅·언덕·잔돌·그을음·벽 모양 (전부 장식 — 충돌·판정과 무관)
    scenery: {
      groundSeg: 48, groundVar: 0.12,                 // 땅 밝기 얼룩 (타일 무늬가 반복돼 보이지 않게)
      dunes: { step: 14, far: 26, segW: 14, segH: 5, minR: 10, maxR: 19, minH: 3, maxH: 8, color: 0xdcb07c, tile: 3 },
      pebbles: 240, pebbleMin: 0.1, pebbleMax: 0.42, rubblePerWall: 5,
      scorch: 16, scorchMin: 3, scorchMax: 7.5, scorchOpacity: 0.34,
      wallSeg: 1.3, wallDrop: 0.4, wallEndDrop: 0.35, wallBaseShade: 0.72,   // 벽 윗선이 들쭉날쭉 (판정 상자에서 최대 0.75m 낮아짐)
      rockColor: 0xfff0dc,
    },
    // 실사풍 3D 모델 (models/ 폴더, tools/models/build.mjs 로 만든다). 못 불러오면 코드 조립 모델(js/models.js)로 그린다
    models: {
      dir: 'models/', names: ['light', 'medium', 'heavy', 'boss', 'atgun'], texSize: 1024,
      props: ['rock', 'ruin', 'drone'],               // 자르지 않고 통째로 쓰는 모델 (바위 · 멀리 보이는 폐허 건물 · 자폭 드론)
      // 드론: size = 앞뒤 길이(m), 아래 좌표는 모델 기준(길이 1). rotor = 모터 축 끝 [x, y, z] (네 귀퉁이에 대칭) · 도는 프로펠러 원판 반지름·투명도·회전 속도(rad/s)
      // light = 앞쪽 경고등 자리·반지름. 판정 상자(enemies.drone 의 hw·hh·hl)에서 0.4m 넘게 벗어나지 않는 크기여야 한다
      drone: { name: 'drone', size: 1.6, rotor: [0.49, 0.636, 0.42], rotorR: 0.235, rotorOpacity: 0.55, rotorSpin: 38, light: [0, 0.6, 0.33], lightR: 0.03,
        roughness: 0.7, metalness: 0.25 },
      // 판정 없는 장식이 상자 뒤로 더 나와도 되는 길이(m): 대전차포의 뒤로 뻗은 다리(차체) · 포 뒷부분(포탑)
      decor: { atgun: { hullRear: 0.75, turretRear: 0.55 } },
      roughness: 0.82, metalness: 0.08,
      maxBytes: 3000000,                              // 모델 파일 전체(받는 양) 상한
      // 적·표적은 같은 모델을 색만 바꿔 쓴다: 채도(sat)·색 곱(tint)·밝기(gain)
      enemy: { sat: 0.18, tint: [0.94, 0.99, 1.06], gain: 1.12 },
      // 종류별 색 곱 (내 탱크·보스는 원래 색 그대로). bossSub = 보스 보조 포탑
      color: { player: 0xffffff, ally: 0xd6e6c0, target: 0xe6c48e, scout: 0xffffff, main: 0xd8dce0, heavy: 0xb4b9bf, atgun: 0xcfc9b4, boss: 0xffffff, bossSub: 0xb08a80 },
      wreck: 0x6e6862,                                // 격파된 실사풍 모델에 곱하는 그을음 색
      subModel: 'light',                              // 보스 보조 포탑으로 줄여 쓰는 모델
    },
    // 기지 탈환 미션의 화면 표시 (장식): 기지 고리·깃발·빛기둥, 정찰 범위, 집중 사격 표시, 드론 불빛
    mission: {
      enemyColor: 0xff5a3c, ownColor: 0x6dff8a,       // 기지 색: 적의 것 → 점령할수록 우리 색
      ringWidth: 0.9, beamHeight: 34, beamRadius: 1.1, beamOpacity: 0.22,
      poleHeight: 10, flag: [3.6, 2.2],
      reconColor: 0x5ad0ff, reconOpacity: 0.55,
      focusColor: 0xffe14a, focusSize: 2.2, focusHeight: 6.5,
      allyDrone: 0x5ad0ff, enemyDrone: 0xff2a1a,      // 드론 불빛
      shockColor: 0xffd9a0,
    },
  },

  camera: {
    fov: 65, sightFov: 18,
    dist: 13, minDist: 7, maxDist: 20, height: 2.6,
    sens: 0.0022, sightSens: 0.0008, touchMul: 2.4,   // 터치 드래그는 마우스보다 크게 돌게
    minPitch: -25, maxPitch: 35,
  },

  perf: { maxParticles: 300, trackMarks: 200, maxTracers: 60, maxCalls: 250, maxTriangles: 400000, tankTriangles: 9000, modelOverhang: 0.4,
    propTriangles: 4000, sceneryTriangles: 110000,   // 통짜 모델(바위·폐허·드론) 1개 · 배경 전체(땅·언덕·바위·폐허·벽·잔돌)의 삼각형 상한
    fpsInterval: 0.5, fpsWarn: 30 },   // ?fps 표시: 0.5초마다 갱신, 30 아래면 주황색

  // ── M2: 적 ─────────────────────────────────────────────
  // 쉬운 난이도(2026-12-12): 피해를 약 2/3 로 낮춤 (처음 정찰 25 · 주력 45 · 중전차 80 · 대전차포 90 · 드론 60 · 보스 120, 보스 체력 2500)
  // body = 차체 크기를 빌려 올 탱크 종류 (atgun 은 아래 atgunBody)
  enemies: {
    scout: { name: '정찰 경전차', body: 'light', hp: 150, damage: 15, reload: 1.5, maxSpeed: 15, turnRate: 80, turretRate: 90,
      sight: 120, range: 70, scrap: 10, flankDist: 30 },
    main: { name: '주력 전차', body: 'medium', hp: 300, damage: 30, reload: 2.5, maxSpeed: 10, turnRate: 50, turretRate: 55,
      sight: 120, range: 70, scrap: 20, ringDist: 50, relocate: 12 },
    heavy: { name: '중전차', body: 'heavy', hp: 650, damage: 50, reload: 3.5, maxSpeed: 6, turnRate: 30, turretRate: 30,
      sight: 120, range: 60, scrap: 40, frontRicochet: 60 },
    atgun: { name: '대전차포', body: 'atgun', hp: 200, damage: 60, reload: 4.0, maxSpeed: 0, turnRate: 0, turretRate: 40,
      sight: 150, range: 150, scrap: 30, warn: 1.0 },
    boss: { name: '요새전차', body: 'boss', hp: 1200, damage: 80, reload: 3.0, maxSpeed: 4, turnRate: 14, turretRate: 28,
      sight: 120, range: 70, scrap: 200,
      aimErrMul: 1.5 },      // 조준 오차 배수 (보스 포탑 3개 모두) — 클수록 덜 맞는다. 난이도 조정: 처음 1.0
    drone: { name: '자폭 드론', hp: 40, damage: 40, speed: 20, splash: 4, splashMin: 0.6, trigger: 3, fuse: 0.5, cruiseY: 4.5, diveDist: 15, scrap: 5,
      hw: 0.6, hh: 0.3, hl: 0.6 },
  },
  // ── M3: 보스 「요새전차」 (웨이브 방식에서는 5·10·15 웨이브 — 지금은 미션 10 용으로 규칙만 남겨 둠) ──
  // 포탑 3개: 가운데 주포탑(enemies.boss 의 damage·reload) + 앞쪽 좌우 보조 포탑 2개(sub)
  boss: {
    holdDist: 40,                               // 이 거리까지 다가온 뒤 정면을 내 쪽으로 돌리며 버틴다
    closeDist: 9,                               // 벽에 가려 내가 안 보이면 여기까지 더 밀고 들어온다
    engine: { w: 3.2, h: 1.3, l: 1.4, y: 1.55, overlap: 0.15, mul: 2.0 },   // 뒤쪽 엔진 블록: 주포 직격 피해 ×2
    sub: {
      damage: 20, reload: 3.0, turretRate: 70, range: 70,   // 난이도 조정: 처음 40 / 2.5초 → 30 / 3.0초 → 20
      arc: 120,                                 // 차체 정면 기준 좌우로 돌 수 있는 각도 → 뒤쪽 120°는 못 쏜다
      y: 2.6, w: 1.5, h: 0.7, l: 1.7, gunLength: 2.4,
      mounts: [[-1.75, 3.2], [1.75, 3.2]],      // 차체 기준 [옆, 앞] 위치
      firstShot: [1.0, 2.2],                    // 첫 발 엇갈림(초) — 세 포탑이 한꺼번에 쏘지 않게
    },
  },
  bossBody: {
    hp: 1200, damage: 80, reload: 3.0, maxSpeed: 4, reverseSpeed: 2, accel: 2, brake: 8,
    turnRate: 14, turretRate: 28, gunPitchRate: 14, gunMinPitch: -6, gunMaxPitch: 18, radius: 4.6,
    hull: { w: 5.4, h: 2.0, l: 10.0, y: 1.25 },
    turret: { w: 3.4, h: 1.2, l: 3.8, y: 2.95, back: 0.8 },
    gunLength: 5.6,
    crushWalls: true, crushReach: 0.8, crushSlow: 0.5,   // 벽에 닿으면 부수고 지나간다 (닿는 거리 = 반지름×0.8, 속도 절반으로)
  },
  atgunBody: {
    hp: 200, damage: 60, reload: 4.0, maxSpeed: 0, reverseSpeed: 0, accel: 0, brake: 0,
    turnRate: 0, turretRate: 40, gunPitchRate: 15, gunMinPitch: -5, gunMaxPitch: 15, radius: 1.8,
    hull: { w: 2.2, h: 0.6, l: 2.4, y: 0.3 },
    turret: { w: 2.2, h: 1.3, l: 0.5, y: 1.15, back: 0 },
    gunLength: 3.4,
  },

  ai: {
    losInterval: 0.2,       // 시야 확인 주기(초)
    alertTime: 6,           // 놓친 뒤 마지막 위치를 기억하는 시간
    aimTolerance: 2.0,      // 이 각도(°) 안으로 포탑이 맞으면 발사
    probeDist: 9,           // 장애물 감지 거리
    probeAngle: 40,         // 좌우 탐색 각도
    stuckCheck: 2.0, stuckMove: 1.0, reverseTime: 1.2,
    detourTime: 2.5, detourAngle: 75,   // 끼었다가 후진한 뒤 이 시간(초) 동안 이 각도(°)만큼 옆으로 돌아간다
    wreckMax: 10,           // 잔해 최대 개수 (넘으면 오래된 것부터 사라짐)
    maxShooters: 2,         // 동시에 나를 쏠 수 있는 적 전차 수 (가까운 순, 대전차포 제외) — 밸런스용
                            // 보스도 한 자리를 차지한다(항상 우선) → 보스가 나를 보고 있으면 호위는 1대만 쏜다
  },

  // 난이도: 미션 난이도 1 → levels 로 선형 변화
  difficulty: {
    levels: 10,
    aimErrStart: 10, aimErrEnd: 4,          // 적의 조준 오차(°)
    reactStart: 1.4, reactEnd: 0.8,         // 발견 후 첫 발사까지(초)
    lead: [[1, 0], [4, 0.3], [8, 0.6]],     // [이 난이도부터, 예측 조준 비율]
  },

  // ── M5: 기지 탈환 미션 ─────────────────────────────────
  // 아군 전차: body = 빌려 쓰는 차체, cost = 배치 점수. sight 안에서 직접 보거나 「발견」된 적을 range 안에서 쏜다
  allies: {
    types: {
      light: { name: '경전차', role: '앞에서 적을 발견', body: 'light', cost: 1, hp: 200, damage: 15, reload: 1.6, maxSpeed: 14, turnRate: 70, turretRate: 80,
        sight: 120, range: 70, aimErr: 6 },
      medium: { name: '중형전차', role: '균형', body: 'medium', cost: 2, hp: 360, damage: 28, reload: 2.6, maxSpeed: 10, turnRate: 50, turretRate: 55,
        sight: 90, range: 95, aimErr: 5 },
      heavy: { name: '중전차', role: '뒤에서 원거리 사격', body: 'heavy', cost: 3, hp: 600, damage: 55, reload: 4.0, maxSpeed: 6, turnRate: 32, turretRate: 32,
        sight: 75, range: 140, aimErr: 3.5 },
    },
    react: 1.0, lead: 0.8,       // 발견 후 첫 발사까지(초) · 움직이는 적을 예측 조준하는 비율
    enemyAimMul: 0.6,            // 적이 아군을 쏠 때의 조준 오차 배수 (난이도의 큰 오차는 내 탱크를 봐주는 숫자라서, 아군에게는 더 잘 맞힌다)
    spotTime: 3,                 // 누가 본 적은 이 시간(초) 동안 「발견」 상태 (계속 보면 유지)
    playerSight: 150,            // 내 탱크가 적을 발견하는 거리
    losChecks: 4,                // 한 번에 시야를 확인하는 적 수 (가까운 순) — 성능 보호
    holdReturn: 5,               // 자리 사수: 자리에서 이만큼(m) 벗어나면 돌아간다
    advanceStop: 0.75,           // 전진: 적이 사거리의 이 비율 안에 보이면 멈춰서 쏜다
    advanceRing: 0.55,           // 전진: 적이 안 보이면 기지 원 반지름의 이 비율 지점까지 들어간다
    focusTime: 12, focusRadius: 12,   // 집중 사격: 지속 시간(초) · 조준점에서 이 거리 안의 적을 지정
  },

  // 미션: deploy = 배치 포인트, support = 드론 지원 횟수(0 = 그 미션에서는 못 씀), diff = 적 난이도(1~10)
  // reward = 기본 보상 스크랩, starBonus = 별 하나당 추가, starLosses·starTime = 별을 주는 아군 손실 상한·시간(초)
  missions: {
    maxAllies: 6, maxEnemies: 12,        // 화면에 동시에 나오는 상한 (성능)
    capture: { radius: 16, time: 10, decay: 0.04 },   // 기지 원 반지름(m) · 가득 채우는 시간(초) · 원 밖에서 초당 줄어드는 비율
    guard: { leash: 30, scoutLeash: 60, postStop: 3, rally: 0.5 },   // 적이 자기 자리에서 나오는 거리(주력·중전차 / 정찰) · 자리 도착 판정 · 점령당할 때 모이는 곳(기지 반지름 비율)
    repeatMul: 0.5,                      // 이미 깬 미션을 다시 깨면 보상에 곱한다
    list: [
      { name: '전초 기지', sub: '정찰대가 지키는 작은 기지. 배치와 점령을 익힌다', deploy: 4, support: { recon: 0, strike: 0 }, diff: 1,
        reward: 120, starBonus: 40, starLosses: 1, starTime: 240 },
      { name: '폐허 방어선', sub: '폐허 뒤에 숨은 방어선. 정찰 드론으로 먼저 찾는다', deploy: 5, support: { recon: 2, strike: 0 }, diff: 2,
        reward: 180, starBonus: 60, starLosses: 1, starTime: 300 },
      { name: '포대 고지', sub: '대전차포 3문이 길목을 지킨다. 자폭 드론으로 포대를 먼저 없앤다', deploy: 6, support: { recon: 2, strike: 2 }, diff: 3,
        reward: 260, starBonus: 80, starLosses: 2, starTime: 360 },
    ],
  },

  // 드론 지원 (내가 조준한 곳으로 보낸다). cooldown = 재사용 대기(초)
  support: {
    spawnBack: 45,               // 내 탱크 뒤쪽 이 거리에서 날아온다
    recon: { name: '정찰 드론', cooldown: 18, radius: 45, time: 15, speed: 34, y: 15, orbit: 10, orbitRate: 0.9 },
    // 자폭 드론: 노린 적에게 damage 를 그대로 주고, 주변에는 splashDamage 를 범위 피해로 준다
    strike: { name: '자폭 드론 편대', cooldown: 22, count: 3, radius: 16, damage: 220, splashDamage: 120, splash: 6.5, splashMin: 0.4, speed: 27, y: 8, spread: 5,
      diveDist: 20, diveRate: 12, trigger: 2.2, retarget: 0.3 },
    hp: 30,                      // 아군 드론 체력 (적의 포탄에 맞으면 떨어진다)
  },

  // 조준 도움: lead = 예측 조준 표시(움직이는 적), assist = 조준 보정 각도(°)
  aim: {
    assistTouch: 3.5, assistPc: 2.0,     // 조준점이 적의 예측 지점에서 이 각도 안이면 포가 그 지점을 겨눈다 (폰 기본 켬 · PC 기본 끔)
    sightMul: 0.4,                       // 조준경(줌) 중에는 각도를 이만큼 줄인다
    maxDist: 220,                        // 이 거리 밖의 적은 잡지 않는다
    leadShow: 9, leadMinSpeed: 1.5,      // 예측 표시: 조준점에서 이 각도 안 · 이 속도(m/s) 이상으로 움직이는 적만
    leadIters: 3,
  },

  // 지휘 업그레이드 (정비소). 가격 = cost + costStep × 현재 단계
  command: {
    deploy: { name: '배치 포인트', cost: 150, costStep: 100, max: 3, points: 1 },          // 배치 포인트 +1
    drone: { name: '드론 지원', cost: 120, costStep: 80, max: 2, charges: 1 },             // 그 미션에서 쓸 수 있는 드론 +1회
    ally: { name: '아군 강화', cost: 120, costStep: 80, max: 3, hp: 0.12, damage: 0.12 },  // 아군 체력·피해 +12%
  },

  pickups: { repair: 0.3, ammo: 3, radius: 3.2 },   // 보급 상자: 체력 30% 회복 · 고폭탄 +3 (자리는 미션 맵에 정해져 있다)

  // ── M3: 정비소 (미션 사이 — 시작 화면·배치 화면에서 연다) ──
  // 가격 = cost + costStep × 현재 단계. 효과는 단계마다 기본 능력치에 더해진다 (5단계 = +50%)
  upgrades: {
    armor: { name: '장갑 강화', cost: 80, costStep: 40, max: 5, hp: 0.10 },            // 최대 체력 +10%
    loader: { name: '장전 장치', cost: 100, costStep: 50, max: 5, reload: 0.08 },      // 장전 시간 -8%
    gun: { name: '포 강화', cost: 100, costStep: 50, max: 5, damage: 0.10 },           // 피해 +10%
    engine: { name: '엔진', cost: 70, costStep: 35, max: 4, speed: 0.07, turret: 0.10 }, // 속도 +7%, 포탑 회전 +10%
  },
  // 탱크 해금: 이 미션을 클리어하면 정비소에서 바꿔 탈 수 있다 (업그레이드 단계는 유지)
  unlocks: { light: 1, heavy: 3 },

  // ── M3: 스크랩 (적을 격파하면 땅에 떨어지고, 가까이 가면 빨려와 흡수된다) ──
  scrap: {
    dropGap: 1.2,           // 잔해 옆으로 이만큼 떨어져서 놓인다 (잔해에 가려지지 않게)
    magnet: 9,              // 이 거리 안에 들어오면 내 탱크 쪽으로 빨려온다
    collect: 2.5,           // 이 거리 안이면 흡수
    flySpeed: 26,           // 빨려오는 속도
    maxOnField: 40,         // 땅에 남는 최대 개수 (넘으면 오래된 것끼리 합쳐짐 — 금액은 유지)
  },
};
