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
// 전술 지휘에서는 L: { x, z = 화면이 보는 곳, yaw: 0, playerId, tactical: true, distMul = 거리 배수 (멀리 내려다보므로 화면 안의 소리는 가깝게 들리게) }
// 반환: [{ cue, vol(0~1), pan(-1~1) }]
export function cuesFor(ev, L) {
  const A = CONFIG.audio;
  const at = (cue, min = 0, mul = 1) => {
    const d = ev.pos ? Math.hypot(ev.pos[0] - L.x, ev.pos[2] - L.z) * (L.distMul || 1) : 0;
    const vol = Math.max(min, distGain(d)) * mul;
    return vol > A.minVol ? [{ cue, vol: Math.min(1, vol), pan: ev.pos ? panOf(ev.pos[0], ev.pos[2], L) : 0 }] : [];
  };
  const ui = (cue, vol = 1) => [{ cue, vol, pan: 0 }];

  switch (ev.type) {
    case 'fire':
      if (L.tactical) return at(ev.sub != null ? 'fireSmall' : ev.team === 'player' ? 'fire' : 'fireFar', A.feedbackMin);    // 지휘 전차도 부대 하나: 거리만큼
      if (ev.player) return ui('fire');
      return at(ev.sub != null ? 'fireSmall' : 'fireFar');
    case 'mg': return ui('mg');
    case 'hit':
      if (L.tactical) return at(ev.engine ? 'clangBig' : 'clang');
      if (ev.id === L.playerId) return [];                       // 내가 맞은 소리는 playerHit 가 낸다
      if (!ev.byPlayer) return at('clang');
      return at(ev.engine ? 'clangBig' : 'clang', A.feedbackMin);   // 내가 맞힌 소리는 멀어도 들리게
    case 'crit': return at('crit', A.feedbackMin);
    case 'ricochet': return ev.byPlayer ? at('ricochet', A.feedbackMin) : ui('ricochet');
    case 'playerHit': return L.tactical ? [] : ui('hurt', Math.min(1, 0.55 + ev.dmg / 200));     // 전술 지휘: 지휘 전차도 부대 하나 (hit 의 소리로 충분)
    case 'mgHit': return at('tick', 0, 0.5);
    case 'impact': return at('thud');
    case 'explosion': return at('explosion');
    case 'destroyed':
      if (L.tactical) {
        if (ev.soft) return ev.team === 'player' ? ui('allyDown', 0.8) : at('thud', A.feedbackMin);        // 보병 분대는 폭발하지 않는다
        if (ev.team === 'player') return [...at('destroyed', A.feedbackMin), ...ui('allyDown', 0.8)];
        return ev.enemyType === 'boss' ? ui('bossDown') : [...at('destroyed', A.feedbackMin), ...ui('kill', 0.7)];
      }
      if (ev.id === L.playerId) return ui('destroyed');
      if (ev.enemyType === 'boss') return ui('bossDown');
      if (ev.kind === 'ally') return [...at('destroyed'), ...ui('allyDown', 0.8)];          // 아군을 잃었다
      // 내가 격파: 멀어도 들리는 폭발 + 격파 확인음. 아군이 격파한 것은 거리만큼만
      return ev.byPlayer ? [...at('destroyed', A.feedbackMin), ...ui('kill', 0.9)] : at('destroyed');
    case 'droneDown': return at('pop', A.feedbackMin);
    case 'droneArm': return at('arm', A.feedbackMin);
    case 'broken': return at(ev.kind === 'wall' ? 'crumble' : 'crate');
    case 'atWarn': return L.tactical || ev.target == null || ev.target === L.playerId ? ui('warn') : [];   // 직접 조종할 때 아군을 겨누는 경고는 울리지 않는다
    case 'pickup': return ui('pickup');
    case 'scrapGet': return ui('coin');
    case 'bought': return ui('buy');
    case 'shopDenied': case 'ammoDenied': return ui('deny');
    case 'swapDenied': return ev.why === 'same' ? [] : ui('deny');
    case 'tankSwap': return ui('swap');
    case 'unlock': return ui('unlock');
    case 'ammo': return ui('click');
    case 'overheat': return ui('hiss');
    case 'missionStart': return ui('horn');
    case 'deployed': return ui('place');
    case 'undeployed': return ui('click');
    case 'deployDenied': case 'cmdDenied': return ui('deny');
    case 'order': return ui('order');
    case 'unitOrder': return ui('order', 0.7);         // 부대에 내린 명령 (이동 · 공격 · 돌격 · 정지)
    case 'convoy': case 'escaped': return ui('warn');  // 적 행렬이 나타났다 · 빠져나갔다
    case 'focus': return ui('focus');
    case 'support': return ui('radio');
    case 'reconOn': return ui('ping');
    case 'captureStart': return ui('capture');
    case 'captured': return ui('clear');
    case 'gameOver': return ui(ev.won ? 'win' : 'lose');
    default: return [];    // spawn · allySpawn · scrapDrop · splash · mgImpact · respawn · removed · atCancel · reconOff · droneBoom(→ explosion 이 따로 온다)
  }
}

// 사건 → 폰 진동 (없으면 0). 숫자는 config.audio.vibrate
export function vibrateFor(ev, L) {
  const V = CONFIG.audio.vibrate;
  if (L.tactical) return ev.type === 'destroyed' && !ev.soft ? (ev.team === 'player' ? V.hit : V.kill) : 0;      // 전술 지휘: 격파될 때만
  if (ev.type === 'fire' && ev.player) return V.fire;
  if (ev.type === 'playerHit' && ev.dmg > 0) return V.hit;
  if (ev.type === 'destroyed' && ev.byPlayer && ev.kind !== 'ally' && ev.id !== L.playerId) return V.kill;
  if (ev.type === 'hit' && ev.byPlayer) return V.hitEnemy;
  return 0;
}

// 이 표에 나오는 모든 효과음 이름 (audio.js 가 전부 만들 수 있어야 한다)
export const CUES = [
  'fire', 'fireFar', 'fireSmall', 'mg', 'clang', 'clangBig', 'crit', 'ricochet', 'hurt', 'tick', 'thud', 'explosion',
  'destroyed', 'bossDown', 'pop', 'arm', 'crumble', 'crate', 'warn', 'pickup', 'coin', 'buy', 'deny', 'swap', 'unlock',
  'click', 'hiss', 'horn', 'clear', 'win', 'lose', 'reload',
  'kill', 'allyDown', 'place', 'order', 'focus', 'radio', 'ping', 'capture',
];
