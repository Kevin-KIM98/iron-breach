// 화면 위 표시 (HTML) — 시뮬레이션 상태를 읽어 갱신만 한다
import * as THREE from '../vendor/three/three.module.js';
import { CONFIG } from './config.js';
import { shopItems, playerCfg, canShop, tankList } from './sim/shop.js';

const $ = (id) => document.getElementById(id);

export function createUI(world, handlers = {}) {
  const el = {
    reticle: $('gunReticle'), ring: document.querySelector('#gunReticle .ring'), range: $('range'), scope: $('scope'),
    hpFill: $('hpFill'), hpText: $('hpText'), speed: $('speed'),
    iconHull: $('iconHull'), iconTurret: $('iconTurret'),
    ammoAP: $('ammoAP'), ammoHE: $('ammoHE'), heCount: $('heCount'), heat: $('heatFill'),
    shots: $('sShots'), hits: $('sHits'), acc: $('sAcc'), ric: $('sRic'), kills: $('sKills'), dmg: $('sDmg'),
    floaters: $('floaters'), bars: $('bars'), toast: $('toast'), radar: $('radar'),
    mode: $('modeText'), scrap: $('scrap'), breakBtns: $('breakBtns'), banner: $('waveBanner'),
    shop: $('shop'), shopItems: $('shopItems'), shopScrap: $('shopScrap'), shopTimer: $('shopTimer'), shopMsg: $('shopMsg'),
    bossBar: $('bossBar'), bossFill: $('bossFill'),
    shopTanks: $('shopTanks'), startTanks: $('startTanks'), tankName: $('tankName'),
    hitDirs: $('hitDirs'), dmgFlash: $('dmgFlash'),
    tAmmo: $('tAmmo'), tFireRing: document.querySelector('#tFire circle'), tMgFill: document.querySelector('#tMg i'),
  };
  const RING = 163.4, TRING = 182.2;
  const v = new THREE.Vector3();
  const floaters = [];
  const hitMarks = [];
  let toastT = 0, bannerT = 0, flashA = 0;
  const rctx = el.radar.getContext('2d');
  const barEls = new Map();

  function barFor(o, label) {
    let b = barEls.get(o.id);
    if (!b) {
      const wrap = document.createElement('div');
      wrap.innerHTML = '<div class="lbl"></div><div class="tb"><i></i></div>';
      wrap.querySelector('.lbl').textContent = label || '';
      el.bars.appendChild(wrap);
      b = { wrap, lbl: wrap.querySelector('.lbl'), tb: wrap.querySelector('.tb'), fill: wrap.querySelector('i'), hasLabel: !!label };
      barEls.set(o.id, b);
    }
    return b;
  }

  function project(pos, camera) {
    v.set(pos[0], pos[1], pos[2]).project(camera);
    return { x: (v.x + 1) / 2 * innerWidth, y: (1 - v.y) / 2 * innerHeight, front: v.z < 1 && v.z > -1 };
  }

  function floater(pos, text, cls) {
    const d = document.createElement('div');
    d.className = cls; d.textContent = text;
    el.floaters.appendChild(d);
    floaters.push({ d, pos: [pos[0], pos[1] + 1.2, pos[2]], t: 0, life: 1.1, dx: (Math.random() - 0.5) * 30 });
    if (floaters.length > 24) floaters.shift().d.remove();
    return d;
  }
  function toast(text, time = 1.6) { el.toast.textContent = text; el.toast.classList.add('show'); toastT = time; }
  function banner(big, small = '') {
    el.banner.innerHTML = '';
    el.banner.append(big);
    if (small) { const s = document.createElement('small'); s.textContent = small; el.banner.append(s); }
    el.banner.classList.add('show'); bannerT = 2.2;
  }

  // ── 정비소 ──
  let shopOpen = false, shopMsgT = 0, shopRefreshT = 0;
  const cards = new Map();
  const setText = (node, text) => { if (node.textContent !== text) node.textContent = text; };
  for (const it of shopItems(world)) {
    const b = document.createElement('button');
    b.className = 'card';
    b.innerHTML = '<div class="t"><span></span><span class="pips"></span></div><div class="fx"></div><div class="price"></div>';
    b.addEventListener('click', () => handlers.onBuy && handlers.onBuy(it.key));
    el.shopItems.appendChild(b);
    cards.set(it.key, { b, name: b.querySelector('.t span'), pips: b.querySelector('.pips'), fx: b.querySelector('.fx'), price: b.querySelector('.price') });
  }
  // 탱크 카드 (정비소와 시작 화면에 같은 것을 한 벌씩)
  const tankCards = [];
  const tankLabel = (t) => `${t.cls} 「${t.name}」`;
  function buildTankCards(host) {
    if (!host || !world.wave) return;
    for (const t of tankList(world)) {
      const b = document.createElement('button');
      b.className = 'card tank';
      b.innerHTML = '<div class="t"><span></span></div><div class="fx"></div><div class="price"></div>';
      b.addEventListener('click', () => handlers.onSwap && handlers.onSwap(t.key));
      host.appendChild(b);
      tankCards.push({ key: t.key, b, name: b.querySelector('.t span'), fx: b.querySelector('.fx'), price: b.querySelector('.price') });
    }
  }
  buildTankCards(el.shopTanks);
  if (world.unlocked.length > 1) buildTankCards(el.startTanks);   // 시작 화면: 해금한 탱크가 있을 때만 고르기
  function refreshTanks() {
    const list = tankList(world);
    for (const c of tankCards) {
      const t = list.find((x) => x.key === c.key);
      setText(c.name, tankLabel(t));
      setText(c.fx, `체력 ${t.cfg.hp} · 피해 ${Math.round(t.cfg.damage)}\n장전 ${t.cfg.reload.toFixed(1)}초 · 속도 ${f1(t.cfg.maxSpeed)} m/s`);
      setText(c.price, t.current ? '✔ 타는 중' : t.unlocked ? '바꿔 타기' : `🔒 웨이브 ${t.unlockWave} 클리어 시 해금`);
      c.b.classList.toggle('cur', t.current);
      c.b.classList.toggle('lock', !t.unlocked);
      c.b.classList.toggle('off', !t.unlocked);
    }
    const cur = list.find((x) => x.current);
    if (cur) setText(el.tankName, tankLabel(cur));
  }

  const WHY = { closed: '전투 중에는 살 수 없습니다', max: '이미 최대 단계입니다', used: '수리는 웨이브당 1회입니다', full: '체력이 이미 가득합니다' };
  const f1 = (v) => (Math.round(v * 10) / 10).toString();
  function effectText(it) {
    const p = world.player, cur = p.cfg;
    if (it.key === 'repair') return it.why === 'used' ? '이번 정비에 이미 수리함' : `체력 ${p.hp} → ${p.maxHp} (전부 회복)`;
    if (it.key === 'he') return `고폭탄 ${p.heAmmo}발 → ${p.heAmmo + CONFIG.shop.he.amount}발`;
    const maxed = it.level >= it.max;
    const nx = maxed ? cur : playerCfg(world.tankKey, { ...world.upgrades, [it.key]: it.level + 1 });
    const arrow = (a, b, unit = '') => (maxed ? `${a}${unit}` : `${a} → ${b}${unit}`);
    switch (it.key) {
      case 'armor': return `최대 체력 ${arrow(cur.hp, nx.hp)}`;
      case 'loader': return `장전 ${arrow(cur.reload.toFixed(2), nx.reload.toFixed(2), '초')}`;
      case 'gun': return `포 피해 ${arrow(Math.round(cur.damage), Math.round(nx.damage))}`;
      case 'engine': return `속도 ${arrow(f1(cur.maxSpeed), f1(nx.maxSpeed), ' m/s')}\n포탑 회전 ${arrow(Math.round(cur.turretRate), Math.round(nx.turretRate), '°/초')}`;
    }
    return '';
  }
  function refreshShop() {
    for (const it of shopItems(world)) {
      const c = cards.get(it.key);
      setText(c.name, it.name);
      setText(c.pips, it.max ? '●'.repeat(it.level) + '○'.repeat(it.max - it.level) : '');
      setText(c.fx, effectText(it));
      const done = it.why === 'max' || it.why === 'used' || it.why === 'full';
      setText(c.price, it.why === 'max' ? '최대 단계' : it.why === 'used' ? '다음 정비 시간에' : it.why === 'full' ? '수리 필요 없음' : `${it.cost} 스크랩`);
      c.b.classList.toggle('off', !it.ok);
      c.b.classList.toggle('done', done);
    }
    setText(el.shopScrap, `스크랩 ${world.scrap}`);
    refreshTanks();
    const w = world.wave;
    setText(el.shopTimer, w ? `남은 정비 시간 ${Math.ceil(w.timer)}초 (여기서는 멈춤)` : '');
  }
  function shopMsg(text, cls) {
    el.shopMsg.textContent = text; el.shopMsg.className = `show ${cls}`; shopMsgT = 1.8;
  }
  function setShop(open) {
    shopOpen = open;
    el.shop.classList.toggle('show', open);
    if (open) { el.shopMsg.className = ''; refreshShop(); }
  }

  const FACE = { front: '정면', side: '측면', rear: '후면', top: '상부' };
  function onEvent(ev) {
    const p = world.player;
    switch (ev.type) {
      case 'hit':
        if (!ev.byPlayer) break;
        if (ev.oneShot) break;                 // 한 방 격파: 바로 뜨는 「격파!」와 겹치지 않게 피해 숫자는 생략
        if (ev.crit) {
          const d = floater(ev.pos, `치명타! -${ev.dmg}`, 'f-engine');
          const sm = document.createElement('small');
          sm.textContent = `엔진 손상 · ${CONFIG.crit.duration}초간 느려짐`;
          d.appendChild(sm);
        }
        else if (ev.engine) floater(ev.pos, `엔진! -${ev.dmg}`, 'f-engine');
        else floater(ev.pos, ev.part === 'drone' ? `-${ev.dmg}` : `-${ev.dmg} ${FACE[ev.face]}`, ev.face === 'rear' ? 'f-crit' : 'f-dmg');
        break;
      case 'ricochet': if (ev.byPlayer) floater(ev.pos, '도탄!', 'f-ric'); else floater([p.x, 2.5, p.z], '도탄!', 'f-ric f-small'); break;
      case 'splash': if (ev.id !== p.id) floater(ev.pos, `-${ev.dmg}`, 'f-dmg f-small'); break;
      case 'mgHit': if (ev.id !== p.id && Math.random() < 0.35) floater(ev.pos, `-${ev.dmg}`, 'f-small'); break;
      case 'destroyed': if (ev.id !== p.id) floater([ev.pos[0], ev.pos[1] + 1.5, ev.pos[2]], ev.enemyType === 'boss' ? '요새전차 격파!' : '격파!', 'f-kill'); break;
      case 'droneDown': floater(ev.pos, '격추!', 'f-kill f-small'); break;
      case 'ammoDenied': toast('고폭탄이 없습니다'); break;
      case 'ammo': if (ev.empty) toast('고폭탄 소진 — 철갑탄으로 전환'); break;
      case 'overheat': toast('기관총 과열!'); break;
      case 'atWarn': toast('⚠ 대전차포 조준! 움직이세요'); break;
      case 'droneArm': toast('⚠ 드론 폭발 직전!'); break;
      case 'pickup': floater(ev.pos, ev.kind === 'repair' ? `+${ev.amount} 수리` : `+${ev.amount} 고폭탄`, 'f-heal'); break;
      case 'bought': {
        const c = cards.get(ev.key);
        if (c) { c.b.classList.remove('flash'); void c.b.offsetWidth; c.b.classList.add('flash'); }
        shopMsg(`${(CONFIG.upgrades[ev.key] || CONFIG.shop[ev.key]).name} 구매 (-${ev.cost} 스크랩)`, 'good');
        refreshShop();
        break;
      }
      case 'shopDenied': {
        const need = shopItems(world).find((i) => i.key === ev.key);
        shopMsg(ev.why === 'scrap' ? `스크랩이 ${need.cost - world.scrap} 모자랍니다` : WHY[ev.why] || '살 수 없습니다', 'bad');
        break;
      }
      case 'tankSwap': {
        const t = CONFIG.tanks[ev.tank];
        shopMsg(`${t.cls} 「${t.name}」 탑승`, 'good');
        refreshShop();
        break;
      }
      case 'swapDenied':
        shopMsg(ev.why === 'locked' ? `웨이브 ${CONFIG.unlocks[ev.tank]} 클리어 시 해금됩니다` : ev.why === 'same' ? '지금 타고 있는 탱크입니다' : '정비 시간에만 바꿔 탈 수 있습니다', ev.why === 'same' ? 'good' : 'bad');
        break;
      case 'unlock': {
        const t = CONFIG.tanks[ev.tank];
        toast(`🔓 ${t.cls} 「${t.name}」 해금! 정비소에서 바꿔 탈 수 있습니다`, 5);
        break;
      }
      case 'scrapGet': floater(ev.pos, `+${ev.amount} 스크랩`, 'f-scrap'); break;
      case 'waveStart': banner(ev.boss ? `웨이브 ${ev.n} · 보스` : `웨이브 ${ev.n}`, ev.boss ? `요새전차 + 호위 ${ev.count - 1}대 — 뒤쪽 엔진을 노리세요` : `적 ${ev.count}대`); break;
      case 'waveClear': banner('웨이브 클리어!', ev.noDamage ? `무피격 보너스 +${CONFIG.waves.noWreckBonus} 스크랩` : '스크랩을 줍고 정비소에서 강화하세요'); break;
      case 'playerHit': {
        flashA = Math.min(1, flashA + ev.dmg / 80);
        if (ev.from) {
          const ang = Math.atan2(ev.from[0] - p.x, ev.from[1] - p.z);
          const d = document.createElement('div');
          el.hitDirs.appendChild(d);
          hitMarks.push({ d, ang, t: 0 });
          if (hitMarks.length > 6) hitMarks.shift().d.remove();
        }
        break;
      }
    }
  }

  function update(dt, camera, camYaw, pred, aimDist, sight) {
    const p = world.player;
    if (pred && p.alive) {
      const s = project(pred.point, camera);
      el.reticle.style.opacity = s.front ? 1 : 0;
      el.reticle.style.transform = `translate(${s.x}px, ${s.y}px)`;
    } else {
      el.reticle.style.opacity = 0.35;
      el.reticle.style.transform = `translate(${innerWidth / 2}px, ${innerHeight / 2}px)`;
    }
    const verdict = p.outOfRange ? 'out' : pred ? pred.verdict : 'neutral';
    el.reticle.className = verdict + (p.reload > 0 ? ' loading' : '');
    const rk = p.reload / p.cfg.reload;
    el.ring.style.strokeDashoffset = RING * rk;
    if (el.tFireRing) el.tFireRing.style.strokeDashoffset = TRING * rk;
    el.range.textContent = aimDist != null ? `${Math.round(aimDist)} m` : '— m';
    el.scope.classList.toggle('on', sight);

    el.hpFill.style.width = `${(p.hp / p.maxHp) * 100}%`;
    el.hpFill.classList.toggle('low', p.hp / p.maxHp < 0.3);
    el.hpText.textContent = `${p.hp} / ${p.maxHp}`;
    el.speed.textContent = `${Math.round(Math.abs(p.speed) * 3.6)} km/h`;
    el.iconHull.setAttribute('transform', `rotate(${-(p.yaw - camYaw) * 180 / Math.PI})`);
    el.iconTurret.setAttribute('transform', `rotate(${-(p.turretYaw - camYaw) * 180 / Math.PI})`);

    el.ammoAP.classList.toggle('sel', p.ammo === 'AP');
    el.ammoHE.classList.toggle('sel', p.ammo === 'HE');
    el.heCount.textContent = p.heAmmo;
    el.heat.style.width = `${p.mgHeat * 100}%`;
    el.heat.classList.toggle('lock', p.mgLock > 0);
    if (el.tAmmo) el.tAmmo.textContent = p.ammo === 'AP' ? '철갑탄' : `고폭 ${p.heAmmo}`;
    if (el.tMgFill) { el.tMgFill.style.height = `${p.mgHeat * 100}%`; el.tMgFill.style.background = p.mgLock > 0 ? 'rgba(255,60,40,.6)' : ''; }

    const st = world.stats;
    el.shots.textContent = st.shots; el.hits.textContent = st.hits;
    el.acc.textContent = st.shots ? `${Math.round(st.hits / st.shots * 100)}%` : '—';
    el.ric.textContent = st.ricochets; el.kills.textContent = st.kills; el.dmg.textContent = st.damage;

    // 웨이브 표시
    const w = world.wave;
    if (w) {
      const left = w.queue.length + world.enemies.filter((e) => e.alive).length + world.drones.length;
      if (w.phase === 'break') el.mode.textContent = w.n === 0 ? `첫 웨이브까지 ${Math.ceil(w.timer)}초` : `정비 시간 ${Math.ceil(w.timer)}초 · 다음 웨이브 ${w.n + 1}`;
      else el.mode.textContent = `웨이브 ${w.n} / ${CONFIG.waves.max} · 남은 적 ${left}`;
      el.scrap.textContent = `스크랩 ${world.scrap}`;
      const brk = canShop(world) && !shopOpen;
      el.breakBtns.classList.toggle('show', brk);
      document.body.classList.toggle('break', brk);
    } else {
      el.mode.textContent = 'M1 사격장';
    }
    // 보스 체력 막대
    const boss = world.enemies.find((e) => e.alive && e.enemyType === 'boss');
    el.bossBar.classList.toggle('show', !!boss && !sight);
    document.body.classList.toggle('boss', !!boss);
    if (boss) el.bossFill.style.width = `${boss.hp / boss.maxHp * 100}%`;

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

    // 체력 막대 (표적 · 적 · 드론)
    const live = new Set();
    const showBar = (o, y, label) => {
      live.add(o.id);
      const b = barFor(o, label);
      const d = Math.hypot(o.x - camera.position.x, o.z - camera.position.z);
      const s = project([o.x, y, o.z], camera);
      const show = s.front && d < 170 && o.alive && !sight;
      b.wrap.style.display = show ? 'block' : 'none';
      if (!show) return;
      b.tb.style.left = `${s.x}px`; b.tb.style.top = `${s.y}px`;
      b.lbl.style.left = `${s.x}px`; b.lbl.style.top = `${s.y - 3}px`;
      b.fill.style.width = `${o.hp / o.maxHp * 100}%`;
      if (b.hasLabel) b.lbl.style.display = d < 110 ? 'block' : 'none';
    };
    for (const t of world.targets) showBar(t, 3.6, t.label);
    for (const e of world.enemies) if (e.alive) showBar(e, e.cfg.turret.y + 1.4);
    for (const d of world.drones) showBar(d, d.y + 1.0);
    for (const [id, b] of barEls) if (!live.has(id)) { b.wrap.remove(); barEls.delete(id); }

    // 피격 방향
    for (let i = hitMarks.length - 1; i >= 0; i--) {
      const h = hitMarks[i];
      h.t += dt;
      if (h.t > 1.2) { h.d.remove(); hitMarks.splice(i, 1); continue; }
      h.d.style.transform = `rotate(${-(h.ang - camYaw) * 180 / Math.PI}deg)`;
      h.d.style.opacity = 1 - h.t / 1.2;
    }
    flashA = Math.max(0, flashA - dt * 1.5);
    el.dmgFlash.style.opacity = flashA;

    if (shopOpen) {
      shopRefreshT -= dt;
      if (shopRefreshT <= 0) { shopRefreshT = 0.25; refreshShop(); }
      if (shopMsgT > 0) { shopMsgT -= dt; if (shopMsgT <= 0) el.shopMsg.classList.remove('show'); }
    }
    if (toastT > 0) { toastT -= dt; if (toastT <= 0) el.toast.classList.remove('show'); }
    if (bannerT > 0) { bannerT -= dt; if (bannerT <= 0) el.banner.classList.remove('show'); }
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
    const cs = Math.cos(-camYaw), sn = Math.sin(-camYaw);
    const toScreen = (x, z) => {
      const dx = x - p.x, dz = z - p.z;
      const rx = dx * cs + dz * sn, rz = -dx * sn + dz * cs;
      return [-rx * sc, -rz * sc];
    };
    const inside = (x, y) => Math.hypot(x, y) <= R * sc;
    c.fillStyle = 'rgba(255,240,200,.08)';
    c.beginPath(); c.moveTo(0, 0); c.arc(0, 0, R * sc, -Math.PI / 2 - 0.55, -Math.PI / 2 + 0.55); c.fill();
    c.fillStyle = 'rgba(160,150,135,.75)';
    for (const w of world.walls) if (w.alive) { const [x, y] = toScreen(w.x, w.z); if (inside(x, y)) c.fillRect(x - 3, y - 3, 6, 6); }
    for (const k of world.pickups) {
      const [x, y] = toScreen(k.x, k.z); if (!inside(x, y)) continue;
      c.fillStyle = k.type === 'repair' ? '#6dff8a' : '#ffd84a';
      c.fillRect(x - 6, y - 6, 12, 12);
    }
    c.fillStyle = '#ffcf6a';
    for (const k of world.scraps) {
      const [x, y] = toScreen(k.x, k.z); if (!inside(x, y)) continue;
      c.beginPath(); c.moveTo(x, y - 5); c.lineTo(x + 5, y); c.lineTo(x, y + 5); c.lineTo(x - 5, y); c.closePath(); c.fill();
    }
    for (const t of [...world.targets, ...world.enemies]) {
      const [x, y] = toScreen(t.x, t.z);
      if (!inside(x, y)) continue;
      if (!t.alive) { c.fillStyle = 'rgba(120,110,100,.6)'; c.beginPath(); c.arc(x, y, 4, 0, Math.PI * 2); c.fill(); continue; }
      if (t.enemyType === 'atgun') { c.fillStyle = t.ai && t.ai.warn > 0 ? '#ffffff' : '#ff9a3c'; c.fillRect(x - 6, y - 6, 12, 12); continue; }
      c.fillStyle = '#ff5a4a';
      if (t.enemyType === 'boss') {
        c.beginPath(); c.arc(x, y, 12, 0, Math.PI * 2); c.fill();
        c.strokeStyle = '#ffd0c0'; c.lineWidth = 3; c.beginPath(); c.arc(x, y, 16, 0, Math.PI * 2); c.stroke();
        continue;
      }
      c.beginPath(); c.arc(x, y, t.enemyType === 'heavy' ? 8 : 6, 0, Math.PI * 2); c.fill();
    }
    c.fillStyle = '#ff5a4a';
    for (const d of world.drones) {
      const [x, y] = toScreen(d.x, d.z); if (!inside(x, y)) continue;
      c.beginPath(); c.moveTo(x, y - 6); c.lineTo(x + 5, y + 4); c.lineTo(x - 5, y + 4); c.closePath(); c.fill();
    }
    c.rotate(-(p.yaw - camYaw));
    c.fillStyle = '#c7d18f';
    c.beginPath(); c.moveTo(0, -10); c.lineTo(7, 8); c.lineTo(-7, 8); c.closePath(); c.fill();
    c.restore();
  }

  refreshTanks();
  return { onEvent, update, toast, setShop };
}
