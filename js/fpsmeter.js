// 프레임 수 재기 (주소에 ?fps 를 붙이면 화면에 표시) — 순수 계산만. DOM 은 main.js 가 맡는다.
// tick(dt) 를 매 프레임 부르면, 정해진 간격마다 { fps, worstMs } 를 돌려주고 그 외에는 null.
export function createFpsMeter(interval) {
  let time = 0, frames = 0, worst = 0;
  return {
    tick(dt) {
      time += dt; frames++;
      if (dt > worst) worst = dt;
      if (time < interval) return null;
      const out = { fps: Math.round(frames / time), worstMs: Math.round(worst * 1000) };
      time = 0; frames = 0; worst = 0;
      return out;
    },
  };
}

// 화면에 쓸 한 줄. 상한을 넘은 항목이 있으면 warn 이 true.
export function fpsLine(m, info, perf) {
  const warn = m.fps < perf.fpsWarn || info.calls > perf.maxCalls || info.triangles > perf.maxTriangles || info.particles > perf.maxParticles;
  return { text: `FPS ${m.fps} · 가장 느린 프레임 ${m.worstMs}ms · 그리기 ${info.calls} · 삼각형 ${info.triangles.toLocaleString('en-US')} · 파티클 ${info.particles}`, warn };
}
