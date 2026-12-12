// 화면 위 표시 (HTML) — 시뮬레이션 상태를 읽어 갱신만 한다
import * as THREE from '../vendor/three/three.module.js';
import { CONFIG } from './config.js';

const $ = (id) => document.getElementById(id);

export function createUI(world) {
  const el = {
    reticle: $('gunReticle'), ring: document.querySelector('#gunReticle .ring'), range: $('range'), scope: $('scope'),
    hpFill: $('hpFill'), hpText: $('hpText'), speed: $('speed'),
    iconHull: $('iconHull'), iconTurret: $('iconTurret'),
    ammoAP: $('ammoAP'), ammoHE: $('ammoHE'), heCount: $('heCount'), heat: $('heatFill'),
    shots: $('sShots'), hits: $('sHits'), acc: $('sAcc'), ric: $('sRic'), kills: $('sKills'), dmg: $('sDmg'),
    floaters: $('floaters'), bars: $('bars'), toast: $('toast'), radar: $('radar'),
  };
  const RING = 163.4;
  const v = new THREE.Vector3();
  const floaters = [];
  let toastT = 0;
  const rctx = el.radar.getContext('2d');

  // 표적 체력 막대
  const barEls = new Map();
  for (const t of world.targets) {
    const wrap = document.createElement('div');
    wrap.innerHTML = '<div class="lbl"></div><div class="tb"><i></i></div>';
    wrap.querySelector('.lbl').textContent = t.label;
    el.bars.appendChild(wrap);
    barEls.set(t.id, { wrap, lbl: wrap.querySelector('.lbl'), tb: wrap.querySelector('.tb'), fill: wrap.querySelector('i') });
  }

  function project(pos, camera) {
    v.set(pos[0], pos[1], pos[2]).project(camera);
    return { x: (v.x + 1) / 2 * innerWidth, y: (1 - v.y) / 2 * innerHeight, front: v.z < 1 };
  }

  function floater(pos, text, cls) {
    const d = document.createElement('div');
    d.className = cls; d.textContent = text;
    el.floaters.appendChild(d);
    floaters.push({ d, pos: [pos[0], pos[1] + 1.2, pos[2]], t: 0, life: 1.1, dx: (Math.random() - 0.5) * 30 });
    if (floaters.length > 24) floaters.shift().d.remove();
  }

  function toast(text) { el.toast.textContent = text; el.toast.classList.add('show'); toastT = 1.4; }

  const FACE = { front: '정면', side: '측면', rear: '후면', top: '상부' };
  function onEvent(ev) {
    switch (ev.type) {
      case 'hit': floater(ev.pos, `-${ev.dmg} ${FACE[ev.face]}`, ev.face === 'rear' ? 'f-crit' : 'f-dmg'); break;
      case 'ricochet': floater(ev.pos, '도탄!', 'f-ric'); break;
      case 'splash': floater(ev.pos, `-${ev.dmg}`, 'f-dmg f-small'); break;
      case 'mgHit': if (Math.random() < 0.35) floater(ev.pos, `-${ev.dmg}`, 'f-small'); break;
      case 'destroyed': floater([ev.pos[0], ev.pos[1] + 1.5, ev.pos[2]], '격파!', 'f-kill'); break;
      case 'ammoDenied': toast('고폭탄이 없습니다'); break;
      case 'ammo': if (ev.empty) toast('고폭탄 소진 — 철갑탄으로 전환'); break;
      case 'overheat': toast('기관총 과열!'); break;
    }
  }

  function update(dt, camera, camYaw, pred, aimDist, sight) {
    const p = world.player;
    // 조준 원 (예상 낙하 지점)
    if (pred) {
      const s = project(pred.point, camera);
      el.reticle.style.opacity = s.front ? 1 : 0;
      el.reticle.style.transform = `translate(${s.x}px, ${s.y}px)`;
    } else {
      el.reticle.style.opacity = 0.35;
      el.reticle.style.transform = `translate(${innerWidth / 2}px, ${innerHeight / 2}px)`;
    }
    const verdict = p.outOfRange ? 'out' : pred ? pred.verdict : 'neutral';
    el.reticle.className = verdict + (p.reload > 0 ? ' loading' : '');
    el.ring.style.strokeDashoffset = RING * (p.reload / p.cfg.reload);
    el.range.textContent = aimDist != null ? `${Math.round(aimDist)} m` : '— m';
    el.scope.classList.toggle('on', sight);

    // 내 탱크
    el.hpFill.style.width = `${(p.hp / p.maxHp) * 100}%`;
    el.hpText.textContent = `${p.hp} / ${p.maxHp}`;
    el.speed.textContent = `${Math.round(Math.abs(p.speed) * 3.6)} km/h`;
    el.iconHull.setAttribute('transform', `rotate(${-(p.yaw - camYaw) * 180 / Math.PI})`);
    el.iconTurret.setAttribute('transform', `rotate(${-(p.turretYaw - camYaw) * 180 / Math.PI})`);

    // 탄
    el.ammoAP.classList.toggle('sel', p.ammo === 'AP');
    el.ammoHE.classList.toggle('sel', p.ammo === 'HE');
    el.heCount.textContent = p.heAmmo;
    el.heat.style.width = `${p.mgHeat * 100}%`;
    el.heat.classList.toggle('lock', p.mgLock > 0);

    // 기록
    const st = world.stats;
    el.shots.textContent = st.shots; el.hits.textContent = st.hits;
    el.acc.textContent = st.shots ? `${Math.round(st.hits / st.shots * 100)}%` : '—';
    el.ric.textContent = st.ricochets; el.kills.textContent = st.kills; el.dmg.textContent = st.damage;

    // 떠오르는 글자
    for (let i = floaters.length - 1; i >= 0; i--) {
      const f = floaters[i];
      f.t += dt;
      if (f.t > f.life) { f.d.remove(); floaters.splice(i, 1); continue; }
      const s = project(f.pos, camera);
      f.d.style.display = s.front ? 'block' : 'none';
      f.d.style.left = `${s.x + f.dx * f.t}px`;
      f.d.style.top = `${s.y - f.t * 50}px`;
      f.d.style.opacity = Math.min(1, (f.life - f.t) * 3);
    }

    // 표적 체력 막대
    for (const t of world.targets) {
      const b = barEls.get(t.id);
      const d = Math.hypot(t.x - camera.position.x, t.z - camera.position.z);
      const s = project([t.x, 3.6, t.z], camera);
      const show = s.front && d < 220 && t.alive;
      b.wrap.style.display = show ? 'block' : 'none';
      if (!show) continue;
      b.tb.style.left = `${s.x}px`; b.tb.style.top = `${s.y}px`;
      b.lbl.style.left = `${s.x}px`; b.lbl.style.top = `${s.y - 3}px`;
      b.fill.style.width = `${t.hp / t.maxHp * 100}%`;
      b.lbl.style.display = d < 110 ? 'block' : 'none';
    }

    if (toastT > 0) { toastT -= dt; if (toastT <= 0) el.toast.classList.remove('show'); }
    drawRadar(camYaw);
  }

  // 레이더: 위쪽 = 카메라가 보는 방향, 반경 150m
  function drawRadar(camYaw) {
    const c = rctx, W = 320, R = 150, sc = (W / 2 - 8) / R;
    const p = world.player;
    c.clearRect(0, 0, W, W);
    c.save(); c.translate(W / 2, W / 2);
    c.strokeStyle = 'rgba(243,234,215,.18)'; c.lineWidth = 2;
    for (const r of [50, 100, 150]) { c.beginPath(); c.arc(0, 0, r * sc, 0, Math.PI * 2); c.stroke(); }
    const toScreen = (x, z) => {
      const dx = x - p.x, dz = z - p.z;
      const cs = Math.cos(-camYaw), sn = Math.sin(-camYaw);
      const rx = dx * cs + dz * sn, rz = -dx * sn + dz * cs; // 카메라 기준
      return [-rx * sc, -rz * sc];
    };
    // 시야 부채꼴
    c.fillStyle = 'rgba(255,240,200,.08)';
    c.beginPath(); c.moveTo(0, 0); c.arc(0, 0, R * sc, -Math.PI / 2 - 0.55, -Math.PI / 2 + 0.55); c.fill();
    c.fillStyle = 'rgba(160,150,135,.8)';
    for (const w of world.walls) if (w.alive) { const [x, y] = toScreen(w.x, w.z); c.fillRect(x - 3, y - 3, 6, 6); }
    for (const t of world.targets) {
      const [x, y] = toScreen(t.x, t.z);
      if (Math.hypot(x, y) > R * sc) continue;
      c.fillStyle = t.alive ? '#ff5a4a' : 'rgba(120,110,100,.8)';
      c.beginPath(); c.arc(x, y, 6, 0, Math.PI * 2); c.fill();
    }
    // 나
    c.rotate(-(p.yaw - camYaw));
    c.fillStyle = '#c7d18f';
    c.beginPath(); c.moveTo(0, -10); c.lineTo(7, 8); c.lineTo(-7, 8); c.closePath(); c.fill();
    c.restore();
  }

  return { onEvent, update, toast };
}
