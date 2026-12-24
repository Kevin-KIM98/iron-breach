// 화면 켜 두기: 전투 중에는 폰 화면이 저절로 어두워지거나 꺼지지 않게 한다 (Screen Wake Lock)
// 브라우저는 탭을 가리면 잠금을 풀어 버리므로, 다시 보일 때 또 요청한다. 지원하지 않는 브라우저에서는 아무 일도 하지 않는다
export function createWakeLock(nav = navigator, doc = document) {
  const api = nav && nav.wakeLock;
  let want = false, lock = null, busy = false;
  async function sync() {
    if (!api || busy) return;
    if (want && !lock && doc.visibilityState === 'visible') {
      busy = true;
      try {
        const l = await api.request('screen');
        l.addEventListener('release', () => { if (lock === l) lock = null; });
        lock = l;
      } catch (e) { lock = null; }          // 배터리 절약 모드 등으로 거절당함 — 다음 기회(화면을 누를 때)에 다시 요청한다
      busy = false;
      if (!want) sync();                    // 기다리는 사이에 꺼 달라고 했으면 바로 푼다
    } else if (!want && lock) {
      const l = lock;
      lock = null;
      try { await l.release(); } catch (e) { /* 이미 풀림 */ }
    }
  }
  doc.addEventListener('visibilitychange', sync);
  doc.addEventListener('pointerdown', sync, { passive: true });     // 거절당했더라도 화면을 누를 때 다시 요청
  return {
    supported: !!api,
    set(on) { if (want !== !!on) { want = !!on; sync(); } },
    get wanted() { return want; },
    get held() { return !!lock; },
  };
}
