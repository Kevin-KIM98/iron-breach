// 화면용 자세 계산 (순수 계산, 테스트 가능): sim 상태를 읽어 그릴 자세만 돌려준다
import { CONFIG } from './config.js';

// 포탑 자세: 살아 있으면 늘 제자리(0), 격파되면 튀어 오른 높이와 기울기.
// 매 프레임 이 값을 그대로 적용한다 → 되살아난 표적에 격파 때의 기울기가 남지 않는다
export function turretPose(t) {
  if (t.alive) return { y: 0, rx: 0, rz: 0 };
  const [kx, kz] = CONFIG.feel.wreckTilt;
  return { y: t.pop.y, rx: t.pop.rot * kx, rz: t.pop.rot * kz };
}
