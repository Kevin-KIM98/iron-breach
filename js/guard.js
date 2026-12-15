// 한 부분에서 오류가 나도 게임 전체가 멈추지 않게 감싼다 (순수 계산, 테스트 가능).
// guard(이름, 함수): 함수가 오류를 내면 삼키고 undefined 를 돌려준다. 같은 오류는 한 번만 알리고, 서로 다른 오류도 maxReports 개까지만 알린다.
export function createGuard(report, maxReports = 3) {
  const seen = new Map();
  let told = 0;
  const guard = (label, fn) => {
    try { return fn(); } catch (e) {
      const key = `${label}: ${e && e.message}`;
      const n = (seen.get(key) || 0) + 1;
      seen.set(key, n);
      if (n === 1 && told < maxReports) { told++; report(label, e); }
      return undefined;
    }
  };
  guard.count = () => [...seen.values()].reduce((a, b) => a + b, 0);
  return guard;
}
