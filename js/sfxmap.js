// 사건 → 효과음 대응표 (순수 로직 — 브라우저 없이 테스트한다)
// 실제 소리 합성은 audio.js 가 맡는다. 여기서는 "무슨 소리를, 얼마나 크게, 어느 쪽에서" 만 정한다.
import { CONFIG } from './config.js';

// 거리에 따른 크기: 가까우면 1, refDist 에서 절반, hearDist 밖은 0
export function distGain(d) {
  const A = CONFIG.audio;
  if (d >= A.hearDist) return 0;
  const k = d / A.refDist;
  return 1 / (1 + k * k);
}

// 좌우 위치: -1(왼쪽) ~ +1(오른쪽). 듣는 쪽 = 카메라가 보는 방향(yaw)
export function panOf(x, z, L) {
  const dx = x - L.x, dz = z - L.z;
  const d = Math.hypot(dx, dz);
  if (d < 1) return 0;
  // 카메라 기준 오른쪽 성분 (이 게임 좌표에서는 화면 오른쪽 = -x 로컬)
  const right = -(dx * Math.cos(L.yaw) - dz * Math.sin(L.yaw)) / d;
  return Math.max(-1, Math.min(1, right)) * CONFIG.audio.panWidth;
}

// ev: 시뮬레이션 이벤트, L: { x, z, yaw, playerId } (내 탱크 위치·카메라 방향)
// 반환: [{ cue, vol(0~1), pan(-1~1) }]
export function cuesFor(ev, L) {
  const A = CONFIG.audio;
  const at = (cue, min = 0, mul = 1) => {
    const d = ev.pos ? Math.hypot(ev.pos[0] - L.x, ev.pos[2] - L.z) : 0;
    const vol = Math.max(min, distGain(d)) * mul;
    return vol > A.minVol ? [{ cue, vol: Math.min(1, vol), pan: ev.pos ? panOf(ev.pos[0], ev.pos[2], L) : 0 }] : [];
  };
  const ui = (cue, vol = 1) => [{ cue, vol, pan: 0 }];

  switch (ev.type) {
    case 'fire':
      if (ev.player) return ui('fire');
      return at(ev.sub != null ? 'fireSmall' : 'fireFar');
    case 'mg': return ui('mg');
    case 'hit':
      if (ev.id === L.playerId) return [];                       // 내가 맞은 소리는 playerHit 가 낸다
      if (!ev.byPlayer) return at('clang');
      return at(ev.engine ? 'clangBig' : 'clang', A.feedbackMin);   // 내가 맞힌 소리는 멀어도 들리게
    case 'crit': return at('crit', A.feedbackMin);
    case 'ricochet': return ev.byPlayer ? at('ricochet', A.feedbackMin) : ui('ricochet');
    case 'playerHit': return ui('hurt', Math.min(1, 0.55 + ev.dmg / 200));
    case 'mgHit': return at('tick', 0, 0.5);
    case 'impact': return at('thud');
    case 'explosion': return at('explosion');
    case 'destroyed':
      if (ev.id === L.playerId) return ui('destroyed');
      return ev.enemyType === 'boss' ? ui('bossDown') : at('destroyed', A.feedbackMin);
    case 'droneDown': return at('pop', A.feedbackMin);
    case 'droneArm': return at('arm', A.feedbackMin);
    case 'broken': return at(ev.kind === 'wall' ? 'crumble' : 'crate');
    case 'atWarn': return ui('warn');
    case 'pickup': return ui('pickup');
    case 'scrapGet': return ui('coin');
    case 'bought': return ui('buy');
    case 'shopDenied': case 'ammoDenied': return ui('deny');
    case 'swapDenied': return ev.why === 'same' ? [] : ui('deny');
    case 'tankSwap': return ui('swap');
    case 'unlock': return ui('unlock');
    case 'ammo': return ui('click');
    case 'overheat': return ui('hiss');
    case 'waveStart': return ui(ev.boss ? 'alarm' : 'horn');
    case 'waveClear': return ui('clear');
    case 'gameOver': return ui(ev.won ? 'win' : 'lose');
    default: return [];    // spawn · scrapDrop · splash · mgImpact · respawn · removed · atCancel · droneBoom(→ explosion 이 따로 온다)
  }
}

// 이 표에 나오는 모든 효과음 이름 (audio.js 가 전부 만들 수 있어야 한다)
export const CUES = [
  'fire', 'fireFar', 'fireSmall', 'mg', 'clang', 'clangBig', 'crit', 'ricochet', 'hurt', 'tick', 'thud', 'explosion',
  'destroyed', 'bossDown', 'pop', 'arm', 'crumble', 'crate', 'warn', 'pickup', 'coin', 'buy', 'deny', 'swap', 'unlock',
  'click', 'hiss', 'horn', 'alarm', 'clear', 'win', 'lose', 'reload',
];
