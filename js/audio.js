// 소리: WebAudio 로 직접 합성한다 (음원 파일 없음). 무슨 소리를 낼지는 sfxmap.js 가 정한다.
import { CONFIG } from './config.js';
import { cuesFor, vibrateFor, distGain } from './sfxmap.js';

// ── 합성 부품 (ctx 는 실제 재생용·검수용 OfflineAudioContext 둘 다 된다) ──
function makeNoise(ctx) {
  const buf = ctx.createBuffer(1, ctx.sampleRate * 2, ctx.sampleRate);
  const d = buf.getChannelData(0);
  let s = 22222;
  for (let i = 0; i < d.length; i++) { s = (s * 1103515245 + 12345) & 0x7fffffff; d[i] = s / 0x3fffffff - 1; }
  return buf;
}
const EPS = 0.0001;
function envelope(g, t, attack, peak, dur) {
  g.gain.setValueAtTime(EPS, t);
  g.gain.exponentialRampToValueAtTime(Math.max(EPS, peak), t + attack);
  g.gain.exponentialRampToValueAtTime(EPS, t + attack + dur);
}
// 잡음: type 필터를 f0 → f1 로 쓸어내리며 dur 초
function noise(K, t, { type = 'lowpass', f0, f1 = f0, q = 0.8, dur, peak, attack = 0.003 }) {
  const { ctx, dst } = K;
  const src = ctx.createBufferSource(); src.buffer = K.noise; src.loop = true;
  const f = ctx.createBiquadFilter(); f.type = type; f.Q.value = q;
  f.frequency.setValueAtTime(f0, t);
  if (f1 !== f0) f.frequency.exponentialRampToValueAtTime(f1, t + attack + dur);
  const g = ctx.createGain(); envelope(g, t, attack, peak, dur);
  src.connect(f); f.connect(g); g.connect(dst);
  src.start(t, (t * 7.13) % 1.5); src.stop(t + attack + dur + 0.05);
  K.end = Math.max(K.end, t + attack + dur);
}
// 음: f0 → f1 로 미끄러지며 dur 초. lp = 거친 파형을 부드럽게 깎는 주파수
function tone(K, t, { type = 'sine', f0, f1 = f0, dur, peak, attack = 0.004, lp = 0 }) {
  const { ctx, dst } = K;
  const o = ctx.createOscillator(); o.type = type;
  o.frequency.setValueAtTime(f0, t);
  if (f1 !== f0) o.frequency.exponentialRampToValueAtTime(f1, t + attack + dur);
  const g = ctx.createGain(); envelope(g, t, attack, peak, dur);
  if (lp) { const f = ctx.createBiquadFilter(); f.type = 'lowpass'; f.frequency.value = lp; o.connect(f); f.connect(g); } else o.connect(g);
  g.connect(dst);
  o.start(t); o.stop(t + attack + dur + 0.05);
  K.end = Math.max(K.end, t + attack + dur);
}
const boom = (K, t, { lp0, lp1, dur, peak, sub0, sub1, subDur }) => {
  noise(K, t, { f0: lp0, f1: lp1, dur, peak });
  tone(K, t, { f0: sub0, f1: sub1, dur: subDur, peak });
};
const clang = (K, t, mul, peak) => {
  [[620, 0.30, 1], [1410, 0.24, 0.7], [2230, 0.17, 0.5], [3170, 0.12, 0.3]].forEach(([f, d, a]) => tone(K, t, { f0: f * mul, dur: d / mul, peak: peak * a, attack: 0.001 }));
  noise(K, t, { type: 'bandpass', f0: 3200 * mul, q: 1.2, dur: 0.05, peak: peak * 1.1, attack: 0.001 });
};
const notes = (K, t, list, { type = 'triangle', gap, dur, peak, lp = 0 }) => list.forEach((f, i) => tone(K, t + i * gap, { type, f0: f, dur, peak, lp }));
const beeps = (K, t, n, gap, f, dur, peak) => { for (let i = 0; i < n; i++) tone(K, t + i * gap, { type: 'square', f0: f, dur, peak, lp: 3500, attack: 0.002 }); };

// ── 효과음 설계도: 이름 → (K, t) ──
export const RECIPES = {
  fire(K, t) {
    boom(K, t, { lp0: 2800, lp1: 170, dur: 0.95, peak: 0.95, sub0: 125, sub1: 32, subDur: 0.45 });
    noise(K, t, { type: 'highpass', f0: 2400, dur: 0.06, peak: 0.5, attack: 0.001 });
    noise(K, t + 0.05, { f0: 420, f1: 90, dur: 1.3, peak: 0.25, attack: 0.05 });
  },
  fireFar(K, t) { boom(K, t, { lp0: 1400, lp1: 130, dur: 0.7, peak: 0.75, sub0: 95, sub1: 34, subDur: 0.32 }); },
  fireSmall(K, t) { boom(K, t, { lp0: 2000, lp1: 220, dur: 0.32, peak: 0.55, sub0: 150, sub1: 55, subDur: 0.16 }); },
  mg(K, t) {
    noise(K, t, { type: 'bandpass', f0: 1700, q: 1, dur: 0.055, peak: 0.4, attack: 0.001 });
    tone(K, t, { type: 'square', f0: 150, f1: 75, dur: 0.04, peak: 0.22, lp: 900, attack: 0.001 });
  },
  clang(K, t) { clang(K, t, 1, 0.34); },
  clangBig(K, t) { clang(K, t, 0.7, 0.4); boom(K, t, { lp0: 900, lp1: 140, dur: 0.4, peak: 0.6, sub0: 100, sub1: 40, subDur: 0.25 }); },
  crit(K, t) {
    clang(K, t, 0.82, 0.36);
    noise(K, t + 0.03, { type: 'highpass', f0: 3600, dur: 0.9, peak: 0.22, attack: 0.03 });
    tone(K, t, { f0: 85, f1: 40, dur: 0.3, peak: 0.6 });
  },
  ricochet(K, t) {
    tone(K, t, { f0: 2900, f1: 1050, dur: 0.33, peak: 0.3, attack: 0.002 });
    tone(K, t, { type: 'triangle', f0: 3900, f1: 1500, dur: 0.25, peak: 0.13, attack: 0.002 });
    noise(K, t, { type: 'bandpass', f0: 4200, q: 2, dur: 0.03, peak: 0.35, attack: 0.001 });
  },
  hurt(K, t) {
    boom(K, t, { lp0: 1000, lp1: 110, dur: 0.45, peak: 0.9, sub0: 72, sub1: 34, subDur: 0.32 });
    [196, 277, 415].forEach((f, i) => tone(K, t, { f0: f, dur: 0.32 - i * 0.05, peak: 0.2, attack: 0.001 }));
  },
  tick(K, t) { noise(K, t, { type: 'bandpass', f0: 3500, q: 2, dur: 0.03, peak: 0.3, attack: 0.001 }); },
  thud(K, t) { boom(K, t, { lp0: 700, lp1: 150, dur: 0.22, peak: 0.6, sub0: 90, sub1: 45, subDur: 0.15 }); },
  explosion(K, t) {
    boom(K, t, { lp0: 2200, lp1: 70, dur: 1.4, peak: 1.0, sub0: 85, sub1: 26, subDur: 0.7 });
    noise(K, t + 0.04, { f0: 380, f1: 60, dur: 1.8, peak: 0.3, attack: 0.08 });
  },
  destroyed(K, t) {
    RECIPES.explosion(K, t);
    noise(K, t + 0.18, { type: 'bandpass', f0: 900, q: 0.9, dur: 0.4, peak: 0.45 });
    [310, 470].forEach((f) => tone(K, t + 0.05, { f0: f, f1: f * 0.9, dur: 0.5, peak: 0.12 }));
  },
  bossDown(K, t) {
    [0, 0.35, 0.8, 1.3].forEach((d, i) => boom(K, t + d, { lp0: 2400 - i * 300, lp1: 60, dur: 1.5, peak: 1.0, sub0: 80, sub1: 24, subDur: 0.8 }));
    noise(K, t + 0.1, { f0: 300, f1: 50, dur: 3.2, peak: 0.4, attack: 0.2 });
  },
  pop(K, t) {
    noise(K, t, { type: 'bandpass', f0: 1200, q: 0.9, dur: 0.15, peak: 0.5, attack: 0.001 });
    tone(K, t, { f0: 300, f1: 80, dur: 0.15, peak: 0.4 });
  },
  arm(K, t) { beeps(K, t, 5, 0.09, 2400, 0.05, 0.3); },
  crumble(K, t) {
    noise(K, t, { f0: 1200, f1: 200, dur: 0.7, peak: 0.55 });
    [0.08, 0.2, 0.31, 0.47].forEach((d, i) => noise(K, t + d, { type: 'bandpass', f0: 700 + i * 130, q: 1.5, dur: 0.06, peak: 0.3, attack: 0.001 }));
  },
  crate(K, t) {
    noise(K, t, { type: 'bandpass', f0: 900, q: 1, dur: 0.18, peak: 0.5, attack: 0.001 });
    tone(K, t, { type: 'triangle', f0: 240, f1: 120, dur: 0.1, peak: 0.3 });
  },
  warn(K, t) { beeps(K, t, 3, 0.17, 1760, 0.09, 0.32); },
  pickup(K, t) { notes(K, t, [660, 880, 1320], { gap: 0.07, dur: 0.14, peak: 0.28 }); },
  coin(K, t) { tone(K, t, { f0: 1568, dur: 0.06, peak: 0.2, attack: 0.002 }); tone(K, t + 0.06, { f0: 2093, dur: 0.2, peak: 0.2, attack: 0.002 }); },
  buy(K, t) {
    [0, 0.05, 0.1].forEach((d) => noise(K, t + d, { type: 'bandpass', f0: 2500, q: 2, dur: 0.02, peak: 0.3, attack: 0.001 }));
    tone(K, t + 0.16, { f0: 880, dur: 0.3, peak: 0.22 }); tone(K, t + 0.16, { f0: 1320, dur: 0.3, peak: 0.16 });
  },
  deny(K, t) { [0, 0.16].forEach((d) => tone(K, t + d, { type: 'square', f0: 160, dur: 0.11, peak: 0.2, lp: 900 })); },
  swap(K, t) {
    noise(K, t, { f0: 500, f1: 2200, dur: 0.35, peak: 0.28, attack: 0.05 });
    tone(K, t, { type: 'sawtooth', f0: 110, f1: 220, dur: 0.35, peak: 0.12, lp: 800, attack: 0.05 });
    clang(K, t + 0.38, 1.2, 0.2);
  },
  unlock(K, t) { notes(K, t, [523, 659, 784, 1047, 1319], { gap: 0.09, dur: 0.36, peak: 0.26 }); },
  click(K, t) {
    noise(K, t, { type: 'bandpass', f0: 2200, q: 2, dur: 0.025, peak: 0.4, attack: 0.001 });
    tone(K, t, { f0: 400, f1: 200, dur: 0.04, peak: 0.2 });
  },
  hiss(K, t) { noise(K, t, { type: 'highpass', f0: 4000, dur: 0.8, peak: 0.28, attack: 0.02 }); },
  horn(K, t) { [196, 247, 294].forEach((f) => tone(K, t, { type: 'sawtooth', f0: f, dur: 0.8, peak: 0.13, attack: 0.08, lp: 1400 })); },
  clear(K, t) { notes(K, t, [523, 659, 784, 1047], { gap: 0.11, dur: 0.3, peak: 0.25 }); },
  win(K, t) {
    notes(K, t, [523, 659, 784, 1047, 784, 1047], { gap: 0.13, dur: 0.28, peak: 0.24 });
    [1319, 1047, 784].forEach((f) => tone(K, t + 0.8, { type: 'triangle', f0: f, dur: 1.2, peak: 0.18, attack: 0.02 }));
  },
  lose(K, t) { notes(K, t, [330, 262, 196, 147], { type: 'sawtooth', gap: 0.28, dur: 0.5, peak: 0.15, lp: 1100 }); },
  // 격파 확인: 짧고 또렷한 두 음
  kill(K, t) {
    tone(K, t, { type: 'triangle', f0: 1320, f1: 1760, dur: 0.08, peak: 0.26, attack: 0.002 });
    tone(K, t + 0.08, { f0: 1976, dur: 0.24, peak: 0.24, attack: 0.002 });
  },
  allyDown(K, t) { notes(K, t, [392, 311], { type: 'sawtooth', gap: 0.16, dur: 0.3, peak: 0.13, lp: 1200 }); },
  place(K, t) {
    tone(K, t, { type: 'triangle', f0: 300, f1: 200, dur: 0.12, peak: 0.3, attack: 0.003 });
    noise(K, t, { type: 'bandpass', f0: 1200, q: 1, dur: 0.06, peak: 0.2, attack: 0.002 });
  },
  // 지휘 무전
  order(K, t) { notes(K, t, [440, 587], { type: 'square', gap: 0.09, dur: 0.1, peak: 0.14, lp: 1800 }); },
  focus(K, t) { beeps(K, t, 2, 0.1, 1320, 0.06, 0.26); },
  radio(K, t) {
    noise(K, t, { type: 'bandpass', f0: 1800, q: 1.5, dur: 0.12, peak: 0.16, attack: 0.005 });
    notes(K, t + 0.1, [587, 784, 988], { type: 'square', gap: 0.07, dur: 0.1, peak: 0.13, lp: 2000 });
  },
  ping(K, t) {
    tone(K, t, { f0: 1480, dur: 0.5, peak: 0.22, attack: 0.003 });
    tone(K, t + 0.28, { f0: 1480, dur: 0.6, peak: 0.1, attack: 0.003 });
  },
  capture(K, t) { notes(K, t, [392, 523, 659], { gap: 0.12, dur: 0.3, peak: 0.22 }); },
  reload(K, t) {
    [0, 0.09].forEach((d) => noise(K, t + d, { type: 'bandpass', f0: 2600, q: 2, dur: 0.022, peak: 0.32, attack: 0.001 }));
    tone(K, t + 0.09, { f0: 170, f1: 110, dur: 0.07, peak: 0.32 });
  },
};

// 검수용: 효과음 하나를 소리 없이 계산해서 최대 크기·길이를 잰다 (브라우저에서만)
export async function measureCue(name, seconds = 4) {
  const OC = window.OfflineAudioContext || window.webkitOfflineAudioContext;
  const ctx = new OC(1, 44100 * seconds, 44100);
  const K = { ctx, dst: ctx.destination, noise: makeNoise(ctx), end: 0 };
  RECIPES[name](K, 0.01);
  const d = (await ctx.startRendering()).getChannelData(0);
  let peak = 0, last = 0, sum = 0;
  for (let i = 0; i < d.length; i++) { const a = Math.abs(d[i]); if (a > peak) peak = a; if (a > 0.003) last = i; sum += a * a; }
  return { peak, length: last / 44100, rms: Math.sqrt(sum / Math.max(1, last)), planned: K.end };
}

export function createAudio({ muted = false } = {}) {
  const AC = window.AudioContext || window.webkitAudioContext;
  const A = CONFIG.audio;
  const st = { supported: !!AC, muted, played: {}, voices: 0, running: false };
  let ctx = null, master = null, noiseBuf = null, eng = null, drn = null;
  let prevReload = 0;

  function build() {
    ctx = new AC();
    master = ctx.createGain(); master.gain.value = st.muted ? 0 : A.master;
    const comp = ctx.createDynamicsCompressor();
    comp.threshold.value = -14; comp.ratio.value = 6; comp.attack.value = 0.003; comp.release.value = 0.2;
    master.connect(comp); comp.connect(ctx.destination);
    noiseBuf = makeNoise(ctx);

    // 엔진: 낮은 톱니파 두 개 + 배기 잡음, 속도에 따라 음높이·크기가 변한다. 궤도 소리는 달릴 때만.
    const g = ctx.createGain(); g.gain.value = 0;
    const lp = ctx.createBiquadFilter(); lp.type = 'lowpass'; lp.frequency.value = 260;
    const o1 = ctx.createOscillator(); o1.type = 'sawtooth'; o1.frequency.value = 36;
    const o2 = ctx.createOscillator(); o2.type = 'square'; o2.frequency.value = 18;
    const o2g = ctx.createGain(); o2g.gain.value = 0.5;
    const ex = ctx.createBufferSource(); ex.buffer = noiseBuf; ex.loop = true;
    const exf = ctx.createBiquadFilter(); exf.type = 'bandpass'; exf.frequency.value = 220; exf.Q.value = 0.7;
    const exg = ctx.createGain(); exg.gain.value = 0.9;
    o1.connect(lp); o2.connect(o2g); o2g.connect(lp); ex.connect(exf); exf.connect(exg); exg.connect(lp);
    lp.connect(g); g.connect(master);
    const tr = ctx.createBufferSource(); tr.buffer = noiseBuf; tr.loop = true;
    const trf = ctx.createBiquadFilter(); trf.type = 'bandpass'; trf.frequency.value = 1100; trf.Q.value = 2;
    const trg = ctx.createGain(); trg.gain.value = 0;
    const lfo = ctx.createOscillator(); lfo.type = 'square'; lfo.frequency.value = 8;
    const lfog = ctx.createGain(); lfog.gain.value = 0;
    lfo.connect(lfog); lfog.connect(trg.gain);
    tr.connect(trf); trf.connect(trg); trg.connect(master);
    [o1, o2, ex, tr, lfo].forEach((n) => n.start());
    eng = { g, lp, o1, o2, trg, lfo, lfog };

    // 드론: 가까이 올수록 커지는 윙 소리 (모든 드론이 한 소리를 같이 쓴다)
    const dg = ctx.createGain(); dg.gain.value = 0;
    const df = ctx.createBiquadFilter(); df.type = 'bandpass'; df.frequency.value = 650; df.Q.value = 3;
    const d1 = ctx.createOscillator(); d1.type = 'sawtooth'; d1.frequency.value = 172;
    const d2 = ctx.createOscillator(); d2.type = 'sawtooth'; d2.frequency.value = 181;
    d1.connect(df); d2.connect(df); df.connect(dg); dg.connect(master);
    d1.start(); d2.start();
    drn = { g: dg, d1, d2 };
  }

  // 첫 터치·클릭·키 입력 때 불러야 소리가 켜진다 (브라우저 규칙)
  function unlock() {
    if (!AC) return;
    try {
      if (!ctx) build();
      if (ctx.state !== 'running') ctx.resume();
    } catch (e) { st.supported = false; }
  }

  function play(cue, vol = 1, pan = 0) {
    st.played[cue] = (st.played[cue] || 0) + 1;
    if (!ctx || ctx.state !== 'running' || st.muted || !RECIPES[cue]) return;
    if (st.voices >= A.maxVoices && vol < 0.6) return;
    const t = ctx.currentTime + 0.005;
    const bus = ctx.createGain(); bus.gain.value = vol;
    let tail = bus;
    if (pan && ctx.createStereoPanner) { tail = ctx.createStereoPanner(); tail.pan.value = pan; bus.connect(tail); }
    tail.connect(master);
    const K = { ctx, dst: bus, noise: noiseBuf, end: t };
    RECIPES[cue](K, t);
    st.voices++;
    setTimeout(() => { st.voices--; try { tail.disconnect(); } catch (e) { /* 이미 끊김 */ } }, (K.end - t + 0.15) * 1000);
  }

  function vibrate(ms) {
    try { if (navigator.vibrate) navigator.vibrate(ms); } catch (e) { /* 미지원 */ }
  }

  // L: { x, z, yaw, playerId }
  function onEvent(ev, L) {
    for (const c of cuesFor(ev, L)) play(c.cue, c.vol, c.pan);
    const v = vibrateFor(ev, L);
    if (v) vibrate(v);
  }

  // 매 프레임: 엔진·궤도·드론 소리와 장전 완료음. active = 게임이 진행 중인가(일시정지·정비소가 아님)
  function update(world, active, throttle) {
    const p = world.player;
    if (p.alive && prevReload > 0 && p.reload <= 0 && !world.tactical) play('reload', 0.9);     // 직접 조종할 때만 장전 완료음
    prevReload = p.reload;
    st.running = !!ctx && ctx.state === 'running';
    if (!st.running) return;
    const t = ctx.currentTime;
    // 전술 지휘: 내 부대 가운데 가장 빨리 달리는 전차의 소리
    let lead = p;
    if (world.tactical) for (const u of world.allies) if (u.alive && (!lead.alive || Math.abs(u.speed) / u.cfg.maxSpeed > Math.abs(lead.speed) / lead.cfg.maxSpeed)) lead = u;
    const on = active && lead.alive && world.state === 'playing';
    const sp = Math.min(1, Math.abs(lead.speed) / lead.cfg.maxSpeed);
    const rpm = Math.min(1, 0.12 + 0.75 * sp + (throttle ? 0.13 : 0));
    const f = (30 + 42 * rpm) * (A.enginePitch[world.tankKey] || 1);
    eng.o1.frequency.setTargetAtTime(f, t, 0.12);
    eng.o2.frequency.setTargetAtTime(f / 2, t, 0.12);
    eng.lp.frequency.setTargetAtTime(200 + 520 * rpm, t, 0.15);
    eng.g.gain.setTargetAtTime(on ? A.engineVol * (0.55 + 0.45 * rpm) : 0, t, 0.15);
    eng.lfo.frequency.setTargetAtTime(5 + 15 * sp, t, 0.1);
    eng.trg.gain.setTargetAtTime(on ? A.trackVol * sp * 0.5 : 0, t, 0.1);
    eng.lfog.gain.setTargetAtTime(on ? A.trackVol * sp * 0.5 : 0, t, 0.1);

    let near = Infinity, armed = false;
    for (const d of world.drones) {
      if (!d.alive) continue;
      const dist = Math.hypot(d.x - p.x, d.z - p.z);
      if (dist < near) { near = dist; armed = d.fuse >= 0; }
    }
    drn.g.gain.setTargetAtTime(on && near < Infinity ? A.droneVol * distGain(near * 1.5) : 0, t, 0.1);
    const df = armed ? 1.5 : 1;
    drn.d1.frequency.setTargetAtTime(172 * df, t, 0.08);
    drn.d2.frequency.setTargetAtTime(181 * df, t, 0.08);
  }

  function setMuted(m) {
    st.muted = m;
    if (master) master.gain.setTargetAtTime(m ? 0 : A.master, ctx.currentTime, 0.02);
  }

  // 탭을 가리면 소리를 멈춘다
  document.addEventListener('visibilitychange', () => {
    if (!ctx) return;
    if (document.hidden) ctx.suspend(); else ctx.resume();
  });

  return { unlock, play, onEvent, update, setMuted, state: st, get ctx() { return ctx; } };
}
