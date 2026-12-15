// 3D 모델 파일(models/<이름>.json + .bin) 읽기 — three.js·DOM 없이 숫자만 다룬다 (테스트에서도 그대로 쓴다).
// 파일은 tools/models/build.mjs 가 만든다. 부위는 hull(차체) · turret(포탑) · gun(포신) 셋이고 좌표는:
//   hull   — 차량 기준 (바닥 y=0, 앞 +z)
//   turret — 포탑 회전축 기준 (높이 원점 = config turret.y)
//   gun    — 포 기울임 축 기준 (포구가 z = gunLength)

// 모델 이름 → 그 모델이 맞춰야 하는 판정 상자 (config 에서 꺼낸다)
export function modelFit(CONFIG, name) {
  const b = name === 'boss' ? CONFIG.bossBody : name === 'atgun' ? CONFIG.atgunBody : CONFIG.tanks[name];
  return { hull: b.hull, turret: b.turret, gunLength: b.gunLength };
}

const pad4 = (n) => (n + 3) & ~3;

// meta(json) + ArrayBuffer → { hull: { pos, nor, uv, idx, tris }, turret: …, gun: … }
export function decodeModel(meta, buf) {
  if (meta.v !== 2) throw new Error('모델 형식 버전이 다르다: ' + meta.v);
  if (buf.byteLength !== meta.bytes) throw new Error(`모델 파일 크기가 다르다: ${buf.byteLength} ≠ ${meta.bytes}`);
  const out = {};
  for (const [key, p] of Object.entries(meta.parts)) {
    const n = p.verts;
    let o = p.off;
    const qp = new Uint16Array(buf, o, n * 3); o += pad4(n * 6);
    const qn = new Int8Array(buf, o, n * 3); o += pad4(n * 3);
    const qu = new Uint16Array(buf, o, n * 2); o += pad4(n * 4);
    const idx = new Uint16Array(buf, o, p.tris * 3);
    const pos = new Float32Array(n * 3), nor = new Float32Array(n * 3), uv = new Float32Array(n * 2);
    for (let i = 0; i < n * 3; i++) {
      const a = i % 3;
      pos[i] = p.min[a] + (qp[i] / 65535) * (p.max[a] - p.min[a]);
      nor[i] = qn[i] / 127;
    }
    for (let i = 0; i < n * 2; i++) uv[i] = qu[i] / 65535;
    out[key] = { pos, nor, uv, idx, tris: p.tris };
  }
  return out;
}

// 부위의 실제 크기 (min, max) — 판정 상자와 견줄 때 쓴다
export function partBounds(part) {
  const min = [Infinity, Infinity, Infinity], max = [-Infinity, -Infinity, -Infinity];
  for (let i = 0; i < part.pos.length; i++) {
    const a = i % 3, v = part.pos[i];
    if (v < min[a]) min[a] = v;
    if (v > max[a]) max[a] = v;
  }
  return { min, max };
}

// 색 바꾸기(적 탱크용): 채도를 낮추고 색을 곱한다. data = RGBA 바이트 배열 (제자리에서 바꾼다)
export function recolor(data, { sat, tint, gain }) {
  for (let i = 0; i < data.length; i += 4) {
    const r = data[i], g = data[i + 1], b = data[i + 2];
    const l = 0.299 * r + 0.587 * g + 0.114 * b;
    data[i] = Math.min(255, (l + (r - l) * sat) * tint[0] * gain);
    data[i + 1] = Math.min(255, (l + (g - l) * sat) * tint[1] * gain);
    data[i + 2] = Math.min(255, (l + (b - l) * sat) * tint[2] * gain);
  }
  return data;
}
