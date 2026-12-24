// 화질 조절기: 선명하게(화소 배율을 높게) 시작하고, 기기가 버거워 프레임이 떨어지면 배율을 한 단계씩 낮춘다
// 여유가 오래 이어지면 한 번 올려 보고, 올렸다가 또 떨어지면 그 배율을 이 기기의 상한으로 삼는다 (오르락내리락하지 않게)
// 화면·three.js 를 모른다 — 프레임 시간만 받아 '바꿀 배율'을 알려 준다 (숫자는 config.look.quality)
import { CONFIG } from './config.js';

export function createQuality(start, K = CONFIG.look.quality) {
  const floor = Math.min(start, K.min);
  let ratio = start, cap = start, lowT = 0, highT = 0, wait = K.warmup, raised = false;
  return {
    get ratio() { return ratio; },
    get cap() { return cap; },
    // 한 프레임의 실제 시간(초)을 넣는다. 배율을 바꿔야 하면 새 배율, 아니면 0
    sample(dt) {
      if (!(dt > 0) || dt > K.skipDt) return 0;          // 탭을 가렸다 돌아온 프레임 등은 세지 않는다
      if (wait > 0) { wait -= dt; return 0; }             // 시작 직후·바꾼 직후에는 잠깐 지켜본다
      const fps = 1 / dt;
      lowT = fps < K.lowFps ? lowT + dt : 0;
      highT = fps >= K.highFps ? highT + dt : 0;
      if (lowT >= K.lowTime && ratio > floor) {
        if (raised) cap = Math.max(floor, ratio - K.step);     // 올려 봤더니 버거웠다 → 다시는 여기까지 올리지 않는다
        ratio = Math.max(floor, ratio - K.step);
        lowT = highT = 0; wait = K.settle; raised = false;
        return ratio;
      }
      if (highT >= K.highTime && ratio < cap) {
        ratio = Math.min(cap, ratio + K.step);
        lowT = highT = 0; wait = K.settle; raised = true;
        return ratio;
      }
      return 0;
    },
  };
}
