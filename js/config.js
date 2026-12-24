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
    tacticalDist: 0.45,                  // 전술 지휘: 화면이 보는 곳에서의 거리에 곱한다 (멀리 내려다보므로 가깝게 듣는다)
  },

  // ── M4: 표면 텍스처 (Higgsfield 로 만든 이음새 없는 타일). tile = 타일 한 장이 덮는 길이(m)
  look: {
    // 실사풍 타일 질감 (textures/ — 이어 붙여도 경계가 안 보이는 1024px 그림). tile = 그림 한 장이 덮는 길이(m), color = 그림을 받기 전·못 받았을 때의 색(그림의 평균색)
    // bump = 요철(노멀) 그림 (tools/textures/bump.py 가 질감 그림에서 만든다), relief = 요철 세기 (0 = 끔)
    ground: { url: 'textures/sand.jpg', tile: 14, color: 0xd0a671, bump: 'textures/sand_n.jpg', relief: 1.6 },
    road: { url: 'textures/road.jpg', tile: 10, color: 0x7a7166, bump: 'textures/road_n.jpg', relief: 1.3 },
    wall: { url: 'textures/wall.jpg', tile: 5, color: 0xb59f82, bump: 'textures/wall_n.jpg', relief: 1.5 },
    skyline: { count: 46, near: 150, far: 215,      // 맵 밖 멀리 보이는 폐허 실루엣 (웨이브 맵)
      ruins: 10, ruinMinH: 13, ruinMaxH: 24, ruinSink: 0.45, ruinColor: 0xf2e4d0,   // 그중 가까운 10채는 폐허 건물 모델 (높이 m · 땅에 묻히는 비율 · 색 곱)
      // 나머지는 창문 무늬를 입힌 상자 건물: 벽 색 · 무늬 한 장의 크기(m) · 한 장의 창문 줄 수 · 칸마다 낮아지는 비율 · 아래쪽 어둡기 · 탑 높이
      boxColor: 0xc4a47c, boxTile: 9, boxWindows: 2, boxDrop: 0.5, boxBaseShade: 0.7, towerMinH: 16, towerMaxH: 26 },
    // 하늘 (불러올 그림 없이 기기에서 한 번 그린다). horizon 은 안개 색과 같아야 먼 물체가 자연스럽게 묻힌다
    sky: { w: 1024, h: 512, horizon: 0xe6c8a2, mid: 0xdcc9b4, zenith: 0x8fa9c4, sun: 0xfff2d2, cloud: 0xfff4e4, cloudShade: 0xc9b6a6,
      cloudScale: 1.6, cloudCover: 0.5, cloudAmount: 0.8, sunGlow: 0.45 },
    // 땅·언덕·잔돌·그을음·벽 모양 (전부 장식 — 충돌·판정과 무관)
    scenery: {
      groundSeg: 64, groundVar: 0.17,                 // 땅 밝기 얼룩 (타일 무늬가 반복돼 보이지 않게)
      dunes: { color: 0xdcb07c },                     // 맵 둘레 언덕의 색 (테마마다 다르다. shade = 골짜기 어둡기)
      // 맵 둘레의 언덕 띠 (이어진 지형 한 장): 가장자리에서 start(m) 떨어진 곳부터 솟아 reach(m) 에서 다시 땅으로 내려간다
      // cell = 격자 한 칸(m) · minH~maxH = 능선 높이 · scale = 굴곡 한 덩이의 크기(m) · rough = 잔굴곡(m) · tile = 무늬 한 장의 크기(m) · shade = 골짜기 어둡기
      hills: { start: 3, reach: 56, cell: 4.5, minH: 2.5, maxH: 17, scale: 46, rough: 1.6, tile: 16, shade: 0.3, slope: 0.9 },     // slope = 비탈일수록 어둡게 하는 정도
      // 땅에 흩어진 덤불·풀포기 (장식 — 밟고 지나간다): 수 · 크기(m) · 무리 짓는 정도(0~1) · 무리 한 덩이의 크기(m)
      scrub: { count: 300, min: 0.45, max: 1.25, clump: 0.56, scale: 30, colors: [0x7d7a45, 0x9a8a55, 0x5f6a3a] },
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
    // 전장 모습(미션마다 config.missions.list 의 theme). 적지 않은 것은 위의 기본(사막) 숫자 그대로
    // sun = 해가 있는 쪽 [x, y, z] (낮을수록 그림자가 길다), hemi = [하늘빛, 땅빛, 세기], dust = 포탄이 땅에 떨어질 때 튀는 색, dirt = 그 밑의 흙
    // track = 무한궤도 자국 [색, 진하기], fog = 전술 시점의 안개 [가까이, 멀리] (m)
    themes: {
      desert: { sun: [55, 95, -35], sunColor: 0xffe8c4, sunPower: 2.4, hemi: [0xffeccf, 0x8a6840, 1.1], dust: 0xc4a77a, dirt: 0x8a6c48, track: [0x5b4630, 0.62], trackLight: 0xedd0a0,      // track = 궤도 자국의 눌린 자리 색·짙기, trackLight = 밀려난 둔덕의 색
       
        fog: [170, 520], pebble: 0x9a876c, scorchOpacity: 0.34 },
      snow: { sun: [78, 50, -40], sunColor: 0xfff0dc, sunPower: 2.6, hemi: [0xe6eeff, 0x8d96a6, 1.05], dust: 0xf3f6fa, dirt: 0x5e4c3c, track: [0x8793a3, 0.7], trackLight: 0xffffff, trail: { life: 1.2, dense: 0.9, size: 1.6, color: 0xc8d4e4 },      // trail = 눈보라는 짙고 금방 가라앉는다
       
        fog: [170, 520], pebble: 0x8b9199, scorchOpacity: 0.62, fire: 'solid',     // fire: 'solid' = 불꽃을 색 그대로 그린다 (밝은 눈밭에서는 더하는 빛이 안 보인다)
        ground: { url: 'textures/snow.jpg', tile: 16, color: 0xdde5ef, bump: 'textures/snow_n.jpg', relief: 0.9 },
        road: { url: 'textures/road.jpg', tile: 10, color: 0x8f8579 },
        sky: { horizon: 0xdbe3ea, mid: 0xcfd9e4, zenith: 0x8ea4bd, sun: 0xfff6e6, cloud: 0xf6f8fb, cloudShade: 0xb9c2cd, cloudCover: 0.62, cloudAmount: 0.9, sunGlow: 0.35 },
        dunes: { color: 0xeef2f7, shade: 0.42 }, scrub: [0xf6f9fc, 0xe2e9f1, 0xf0f4f8, 0x6e6558] },
    },
    // 화질: 화소 배율(높을수록 선명) — 폰도 계단 현상 없이(안티에일리어싱) ratio 로 시작하고, 프레임이 lowFps 아래로 lowTime 초 이어지면 step 씩 min 까지 낮춘다
    // highFps 이상이 highTime 초 이어지면 한 번 올려 본다. warmup·settle = 시작 직후·바꾼 직후 지켜보는 시간(초), skipDt = 이보다 긴 프레임은 세지 않는다
    quality: { ratio: 2, min: 1, step: 0.25, lowFps: 42, lowTime: 2.5, highFps: 57, highTime: 15, warmup: 3, settle: 4, skipDt: 0.25,
      reflect: 0.45, reliefOffAtMin: true },     // reliefOffAtMin = 화소 배율이 min 까지 내려가면(그래도 버거운 기기) 요철 효과도 끈다     // 하늘빛 반사 세기 (탱크의 쇠 표면에 하늘이 비친다, 0 = 끔)
    // 숲의 나무 (장식 — 숨겨 주는 규칙은 config.woods): 나무 사이 간격·흩뜨림(m), 높이, 아래쪽 반지름, 색(줄기·잎·눈 얹힌 잎), 숲 바닥 색·진하기
    woods: { spacing: 4.8, jitter: 1.7, minH: 5.5, maxH: 9, radius: 1.75, trunk: 0x4a3a2a, leaf: 0x2e4a36, snowLeaf: 0xe2eaf0, floor: 0x33402f, floorOpacity: 0.3, maxTrees: 420, roadGap: 1.5 },     // roadGap = 길 가장자리에서 이만큼(m)은 나무를 세우지 않는다
    // 폭발·연기 연출 (전술 시점에서 멀리서도 보이게 크게)
    fx: {
      fireball: { count: 18, size: 3.4, rise: 8, life: 1.7 },            // 격파: 솟아오르는 불덩이 (수 · 크기 m · 오르는 속도 · 지속 초)
      jet: { time: 1.6, rate: 26, speed: 20, size: 1.7 },                // 격파 직후 위로 뿜는 불기둥 (지속 초 · 초당 수 · 속도 · 크기)
      column: { time: 45, rate: 2.2, size: 3.4, rise: 4.2, life: 6.5, wind: [1.6, 0.5], max: 6 },   // 잔해의 검은 연기 기둥 (지속 초 · 초당 수 · 크기 · 오르는 속도 · 한 덩이 수명 · 바람 · 동시에 타는 잔해 수)
      burst: { debris: 10, plume: 5, size: 1.5, height: 11 },            // 빗나간 포탄: 눈·흙이 솟는다
      decals: 48, crater: 3.2, wreckScorch: 8,                           // 땅에 남는 그을음 자국: 수 · 포탄 자국 지름 · 격파 자국 지름 (m)
      flashes: 6,                                                        // 동시에 보이는 포구 화염 수
      // 입자의 무늬 (js/fxtex.js 가 계산해 만든다): cell = 덩이 한 칸의 화소 수
      // radius·ragged·soft = 덩이의 크기·윤곽이 들쭉날쭉한 정도·가장자리가 풀리는 폭, fill = 안쪽이 고르게 짙은 정도, scale·octaves = 결의 크기·겹 수, warp·warpScale = 굽이치는 정도·크기
      // smoke 의 ambient·light·top = 그늘 밝기 · 윗면이 햇빛을 받는 정도 · 덩이 위쪽이 더 밝은 정도
      puff: { cell: 128,
        smoke: { radius: 0.74, ragged: 0.5, soft: 0.34, fill: 0.62, scale: 1.9, octaves: 4, warp: 0.16, warpScale: 1.3, ambient: 0.58, light: 1.6, top: 0.34 },
        fire: { radius: 0.7, ragged: 0.8, soft: 0.3, fill: 0.3, scale: 3.4, octaves: 4, warp: 0.36, warpScale: 2.0 },
        spin: { smoke: 0.22, fire: 1.3 }, tilt: 0.55, hot: 0.8 },     // spin = 도는 속도(rad/s), tilt = 연기 덩이가 기울 수 있는 각(rad — 윗면이 밝은 그림이라 크게 돌리지 않는다), hot = 불꽃 가운데가 밝게 타는 정도
      // 격파 폭발의 순서: 흰 섬광 덩이(core) → 불덩이(fireball) → 땅을 따라 퍼지는 흙먼지 고리(dustRing) → 튀는 불티(embers) → 검은 연기(column)
      core: { count: 3, size: 6.5, life: 0.32 },
      dustRing: { count: 10, speed: 15, size: 2.8, life: 1.5 },
      embers: 14,
      // 무한궤도 자국 (js/fxtex.js 가 무늬를 계산한다): width = 궤도 폭(m), step = 한 토막 길이(m), cleats = 한 토막의 마디 홈 수, chevron = 홈이 ∧ 모양으로 꺾인 정도
      // body = 궤도가 지나간 폭의 비율(그 바깥은 밀려난 둔덕), flat·groove = 눌린 자리의 밝기·홈이 더 어두운 정도, fill·ridge = 마디 사이·둔덕의 짙기, noise = 얼룩
      // fade = 오래된 자국이 옅어지는 구간(전체 중 비율), texW·texH = 무늬 화소 수
      tread: { width: 0.72, step: 1.2, cleats: 6, chevron: 0.3, body: 0.7, flat: 0.36, groove: 0.3, fill: 0.5, ridge: 0.7, noise: 0.16, fade: 0.3, texW: 32, texH: 128 },
      // 달리는 전차 뒤의 흙먼지·눈보라 (연기 입자를 같이 쓴다): every = 자국 몇 토막마다 한 덩이, minSpeed = 이보다 느리면 안 난다(m/s)
      // size·grow·life·dense·rise = 크기(m)·퍼지며 커지는 정도·지속(초)·짙기·오르는 속도, back = 차체 길이의 이 비율만큼 뒤에서 인다(전차를 가리지 않게), wind = 바람에 밀리는 속도 [x, z], road = 길 위에서 나는 비율, busy = 연기 입자를 이만큼 쓰고 있으면 쉰다(폭발이 먼저)
      // color = 먼지 색 (땅보다 밝아야 보인다)
      trail: { every: 1, minSpeed: 2.5, size: 1.5, grow: 1.5, back: 0.6, life: 1.6, dense: 0.8, rise: 1.0, wind: [1.2, 0.4], road: 0.35, busy: 0.5, color: 0xe9d4aa },
      shell: { len: 5, width: 2.6, mine: 0xfff0b0, enemy: 0xff8a5a },    // 포탄 궤적 (길이 배수 · 굵기 배수 · 내 편 색 · 적 색)
    },
    // 전술 시점의 화면 표시: 선택 고리 · 이동 표시 · 공격 표시 · 숨은 내 부대(숲 안) 고리 색
    tactics: { selColor: 0x7dff9a, selWidth: 0.35, moveColor: 0x7dff9a, attackColor: 0xff5a3c, hiddenColor: 0x5ad0ff, markTime: 1.6 },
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

  perf: { maxParticles: 300, trackMarks: 1200, maxTracers: 60, maxCalls: 250, maxTriangles: 400000, tankTriangles: 9000, modelOverhang: 0.4,
    textureBytes: 950 * 1024,   // 땅(모래·눈)·길·벽 질감 그림 4장 + 요철 그림 4장 전체의 용량 상한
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
    inf: { name: '적 보병', body: 'inf', hp: 120, damage: 30, reload: 5.0, maxSpeed: 4, turnRate: 240, turretRate: 240,
      sight: 70, range: 45, scrap: 8 },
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

  // 보병 분대(아군·적 공용): 사람 men 명이 한 덩어리로 움직인다. soft = 장갑 없음(도탄·정면 감쇠 없음), 격파돼도 잔해가 길을 막지 않는다
  // hull = 분대 전체의 판정 상자, turret·gunLength = 대전차 로켓이 나가는 자리
  infBody: {
    hp: 160, damage: 45, reload: 5, maxSpeed: 4.5, reverseSpeed: 2.5, accel: 20, brake: 30,
    turnRate: 240, turretRate: 240, gunPitchRate: 60, gunMinPitch: -10, gunMaxPitch: 25, radius: 1.5,
    hull: { w: 2.4, h: 1.7, l: 2.4, y: 0.85 },
    turret: { w: 0.5, h: 0.3, l: 0.5, y: 1.5, back: 0 },
    gunLength: 0.9, soft: true, men: 4,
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
      inf: { name: '보병 분대', role: '숲에 숨어 가까이서 기습', body: 'inf', cost: 1, hp: 160, damage: 45, reload: 5.0, maxSpeed: 4.5, turnRate: 240, turretRate: 240,
        sight: 80, range: 50, aimErr: 5 },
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
    maxAllies: 6, maxEnemies: 15,        // 화면에 동시에 나오는 상한 (성능 — 탱크 22대가 삼각형 상한의 절반 안)
    // 매복 미션의 적 행렬: 길을 따라 가는 속도(m/s) · 길목 도착 판정(m) · 들어오는 곳이 막혔을 때 기다리는 거리(m)
    // jam 초 동안 jamMove m 도 못 가면(잔해에 막힘) push 초 동안 잔해를 밀고 지나간다
    convoy: { speed: 6, reach: 7, gap: 9, jam: 5, jamMove: 3, push: 6 },
    capture: { radius: 16, time: 10, decay: 0.04 },   // 기지 원 반지름(m) · 가득 채우는 시간(초) · 원 밖에서 초당 줄어드는 비율
    guard: { leash: 30, scoutLeash: 60, postStop: 3, rally: 0.5 },   // 적이 자기 자리에서 나오는 거리(주력·중전차 / 정찰) · 자리 도착 판정 · 점령당할 때 모이는 곳(기지 반지름 비율)
    repeatMul: 0.5,                      // 이미 깬 미션을 다시 깨면 보상에 곱한다
    list: [
      // kind: 'capture' 적 기지 점령 | 'ambush' 길을 따라오는 적 행렬을 막는다 (maxEscape 대까지는 놓쳐도 된다 — 한 대도 안 놓치면 별 하나)
      // theme: 전장 모습 (config.look.themes)
      { name: '전초 기지', sub: '정찰대가 지키는 작은 기지. 부대 이동과 점령을 익힌다', kind: 'capture', theme: 'desert', deploy: 4, support: { recon: 0, strike: 0 }, diff: 1,
        reward: 120, starBonus: 40, starLosses: 1, starTime: 240 },
      { name: '설원 매복', sub: '눈 덮인 들판을 지나는 적 전차 행렬. 나무숲에 숨어 기습한다', kind: 'ambush', theme: 'snow', deploy: 6, support: { recon: 1, strike: 1 }, diff: 1,
        reward: 160, starBonus: 50, starLosses: 1, starTime: 0, maxEscape: 2 },
      { name: '폐허 방어선', sub: '폐허 뒤에 숨은 방어선. 정찰 드론으로 먼저 찾는다', kind: 'capture', theme: 'desert', deploy: 5, support: { recon: 2, strike: 0 }, diff: 2,
        reward: 180, starBonus: 60, starLosses: 1, starTime: 300 },
      { name: '포대 고지', sub: '눈 덮인 고지의 대전차포 3문. 자폭 드론으로 포대를 먼저 없앤다', kind: 'capture', theme: 'snow', deploy: 6, support: { recon: 2, strike: 2 }, diff: 3,
        reward: 260, starBonus: 80, starLosses: 2, starTime: 360 },
      { name: '오아시스 매복', sub: '사막 길을 지나는 보급 행렬 10대. 중전차가 섞여 있다', kind: 'ambush', theme: 'desert', deploy: 6, support: { recon: 1, strike: 2 }, diff: 4,
        reward: 300, starBonus: 90, starLosses: 2, starTime: 0, maxEscape: 2 },
      { name: '강철 능선', sub: '중전차 3대가 버티는 눈 덮인 능선. 양옆 숲으로 돌아 옆구리를 노린다', kind: 'capture', theme: 'snow', deploy: 7, support: { recon: 2, strike: 2 }, diff: 5,
        reward: 340, starBonus: 100, starLosses: 2, starTime: 420 },
      { name: '시가전', sub: '폐허 도시의 골목. 건물 뒤에 숨은 보병과 전차를 정찰 드론으로 찾아낸다', kind: 'capture', theme: 'desert', deploy: 7, support: { recon: 3, strike: 1 }, diff: 6,
        reward: 380, starBonus: 110, starLosses: 2, starTime: 480 },
      { name: '눈보라 추격', sub: '두 무리로 나눠 지나가는 적 주력 12대. 첫 무리를 막고 다음 무리를 기다린다', kind: 'ambush', theme: 'snow', deploy: 7, support: { recon: 1, strike: 2 }, diff: 6,
        reward: 430, starBonus: 120, starLosses: 2, starTime: 0, maxEscape: 3 },
      { name: '쌍둥이 포대', sub: '대전차포 4문이 길 양쪽을 지킨다. 드론과 우회로 포대를 먼저 없앤다', kind: 'capture', theme: 'desert', deploy: 8, support: { recon: 2, strike: 3 }, diff: 8,
        reward: 480, starBonus: 130, starLosses: 3, starTime: 540 },
      { name: '요새전차', sub: '적의 마지막 기지. 거대한 「요새전차」가 지킨다 — 뒤쪽 엔진이 약점', kind: 'capture', theme: 'snow', deploy: 8, support: { recon: 2, strike: 3 }, diff: 10,
        reward: 600, starBonus: 150, starLosses: 3, starTime: 600 },
    ],
  },

  // ── 전술 지휘 (기획서 ⑭): 위에서 내려다보며 내 부대(지휘 전차 + 배치한 전차·보병)를 눌러서 지휘한다 ──
  tactics: {
    command: { sight: 110, range: 110, aimErr: 2.5 },   // 지휘 전차(정비소에서 고르고 강화하는 내 탱크)가 스스로 싸울 때의 시야·사거리·조준 오차(°)
    moveStop: 2.5, formation: 8,     // 이동 명령: 도착 판정(m) · 여러 부대가 같이 갈 때 서로 벌리는 간격(m)
    attackStop: 0.85,                // 공격 명령: 사거리의 이 비율 안에 들어가 적이 보이면 멈춰서 쏜다
    // 카메라: 위에서 비스듬히 내려다본다. pitch = 내려다보는 각도(°), dist = 거리(m, 두 손가락·휠로 min~max), panKey = 키보드로 미는 속도(화면 높이/초)
    // lead = 전투를 시작할 때 맨 뒤 부대보다 얼마나 앞(적 쪽)을 보는가 (거리의 비율 — 맨 뒤 부대가 화면 아래쪽 1/4 쯤에 온다)
    camera: { fov: 40, pitch: 57, dist: 120, minDist: 55, maxDist: 230, panKey: 0.9, wheel: 0.0012, lead: 0.23 },
    pick: { unit: 30, enemy: 34 },   // 화면을 눌렀을 때 이 거리(px) 안의 부대·적을 고른다
    aimErrMul: 2.6, enemyAimMul: 0.4,   // 조준 오차 배수: 내 부대(빗나간 포탄이 눈·흙을 튀긴다) · 적 (config.difficulty 의 오차에 곱한다)
    fireSpot: 3,                     // 포를 쏜 적은 이 시간(초) 동안 드러난다
    escapeSpot: 2,                   // (화면) 적이 빠져나갈 때 표시가 남는 시간
  },
  // 길찾기(내 부대의 이동 명령): cell = 칸 크기(m), pad = 벽·바위에서 띄우는 거리(m), reach = 길목 도착 판정(m), replan = 움직이는 목표를 쫓을 때 길을 다시 찾는 간격(초)·거리(m)
  // giveUp = 도착점 가까이에서 이 시간(초) 동안 못 움직이면 그 자리에 선다 (다른 부대가 먼저 차지한 자리)
  path: { cell: 4, pad: 2.8, reach: 4.5, replan: 1.5, replanDist: 8, giveUp: 2.5 },
  // 숲(나무 줄): 안에 있는 부대는 포를 쏘기 전까지 sight m 안까지 다가온 상대에게만 보인다 (보병은 softSight). 쏘면 reveal 초 동안 드러난다
  // 포탄과 이동은 막지 않는다. openSoftMul = 숲 밖 보병이 보이는 거리 배수 (작아서 덜 보인다)
  woods: { reveal: 6, sight: 22, softSight: 12, openSoftMul: 0.7 },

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
