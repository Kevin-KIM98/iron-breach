// 화면 위 표시 (HTML · 2D 캔버스) — 시뮬레이션 상태를 읽어 갱신만 한다
// 전술 지휘 화면: 부대 목록(왼쪽) · 미니맵(오른쪽 위) · 명령 버튼(아래) · 부대 위의 체력 막대와 명령 선(캔버스) · 정비소
import * as THREE from '../vendor/three/three.module.js';
import { CONFIG } from './config.js';
import { shopItems, playerCfg, tankList } from './sim/shop.js';
import { deployPoints, enemiesLeft } from './sim/mission.js';
import { myUnits } from './sim/core.js';

const $ = (id) => document.getElementById(id);
const UNIT_NAME = { light: '경전차', medium: '중형', heavy: '중전차', inf: '보병' };
export const unitName = (u) => (u.kind === 'player' ? '지휘' : UNIT_NAME[u.allyType] || '전차');

// handlers: onBuy(key) · onSwap(key) · onChip(id) 부대 목록을 눌렀다 · onMini(x, z) 미니맵을 눌렀다 · corners() 지금 화면 네 귀퉁이가 보는 땅
export function createUI(world, handlers = {}) {
  const el = {
    floaters: $('floaters'), toast: $('toast'), mode: $('modeText'), scrap: $('scrap'), banner: $('banner'), objective: $('objective'), hint: $('hint'),
    shop: $('shop'), shopItems: $('shopItems'), shopCmd: $('shopCmd'), shopScrap: $('shopScrap'), shopMsg: $('shopMsg'),
    capBar: $('capBar'), capFill: $('capFill'), capText: $('capText'),
    cAll: $('cAll'), cAdvance: $('cAdvance'), cStop: $('cStop'), cRecon: $('cRecon'), cStrike: $('cStrike'),
    shopTanks: $('shopTanks'), startTanks: $('startTanks'),
    over: $('tacOver'), chips: $('unitChips'), mini: $('mini'),
  };
  const v = new THREE.Vector3();
  const floaters = [];
  let toastT = 0, bannerT = 0, hintT = 0;
  const octx = el.over.getContext('2d'), mctx = el.mini.getContext('2d');
  const LT = CONFIG.look.tactics;
  const hex = (n) => '#' + n.toString(16).padStart(6, '0');

  function project(pos, camera) {
    v.set(pos[0], pos[1], pos[2]).project(camera);
    return { x: (v.x + 1) / 2 * innerWidth, y: (1 - v.y) / 2 * innerHeight, front: v.z < 1 && v.z > -1 };
  }

  function floater(pos, text, cls) {
    const d = document.createElement('div');
    d.className = cls; d.textContent = text;
    el.floaters.appendChild(d);
    floaters.push({ d, pos: [pos[0], pos[1] + 1.2, pos[2]], t: 0, life: 1.3, dx: (Math.random() - 0.5) * 30 });
    if (floaters.length > 24) floaters.shift().d.remove();
    return d;
  }
  function toast(text, time = 1.8) { el.toast.textContent = text; el.toast.classList.add('show'); toastT = time; }
  function banner(big, small = '') {
    el.banner.innerHTML = '';
    el.banner.append(big);
    if (small) { const s = document.createElement('small'); s.textContent = small; el.banner.append(s); }
    el.banner.classList.add('show'); bannerT = 2.6;
  }
  // 아래쪽 안내 글 (조작법 · 드론 보낼 곳 고르기). time 이 0 이면 지울 때까지 남는다
  function hint(text, time = 0) {
    el.hint.textContent = text || '';
    el.hint.classList.toggle('show', !!text);
    hintT = text ? time : 0;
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
    (it.group === 'command' ? el.shopCmd : el.shopItems).appendChild(b);
    cards.set(it.key, { b, name: b.querySelector('.t span'), pips: b.querySelector('.pips'), fx: b.querySelector('.fx'), price: b.querySelector('.price') });
  }
  // 탱크 카드 (정비소와 시작 화면에 같은 것을 한 벌씩)
  const tankCards = [];
  const tankLabel = (t) => `${t.cls} 「${t.name}」`;
  function buildTankCards(host) {
    if (!host || !world.mission) return;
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
      setText(c.price, t.current ? '✔ 지휘 전차' : t.unlocked ? '이 전차로 바꾸기' : `🔒 미션 ${t.unlockMission} 클리어 시 해금`);
      c.b.classList.toggle('cur', t.current);
      c.b.classList.toggle('lock', !t.unlocked);
      c.b.classList.toggle('off', !t.unlocked);
    }
    const cur = list.find((x) => x.current);
  }

  const WHY = { closed: '전투 중에는 살 수 없습니다', max: '이미 최대 단계입니다' };
  const pct = (v) => `${Math.round(v * 100)}%`;
  const f1 = (v) => (Math.round(v * 10) / 10).toString();
  function effectText(it) {
    const p = world.player, cur = p.cfg;
    const maxed = it.level >= it.max;
    const C = CONFIG.command;
    if (it.key === 'deploy') {
      const now = world.mission ? deployPoints(world) : 0;
      return maxed ? `이 미션 배치 포인트 ${now}` : `아군을 더 많이 배치\n이 미션 ${now} → ${now + C.deploy.points} 포인트`;
    }
    if (it.key === 'drone') return `정찰·자폭 드론 +${C.drone.charges}회씩\n(드론을 쓸 수 있는 미션에서)`;
    if (it.key === 'ally') return maxed ? `아군 체력·피해 +${pct(C.ally.hp * it.level)}` : `아군 체력·피해 +${pct(C.ally.hp * it.level)} → +${pct(C.ally.hp * (it.level + 1))}`;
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
      const done = it.why === 'max';
      setText(c.price, done ? '최대 단계' : `${it.cost} 스크랩`);
      c.b.classList.toggle('off', !it.ok);
      c.b.classList.toggle('done', done);
    }
    setText(el.shopScrap, `스크랩 ${world.scrap}`);
    refreshTanks();
  }
  function shopMsg(text, cls) {
    el.shopMsg.textContent = text; el.shopMsg.className = `show ${cls}`; shopMsgT = 1.8;
  }
  function setShop(open) {
    shopOpen = open;
    el.shop.classList.toggle('show', open);
    if (open) { el.shopMsg.className = ''; refreshShop(); }
  }

  const CMD_WHY = { locked: '이 미션에서는 쓸 수 없습니다', empty: '남은 횟수가 없습니다', cooldown: '아직 준비 중입니다', aim: '보낼 곳을 누르세요', none: '발견된 적만 공격할 수 있습니다', nobody: '먼저 부대를 고르세요' };
  const WHY_LOST = { escaped: ['작전 실패', '적이 너무 많이 빠져나갔습니다'], wiped: ['부대 전멸', '모든 부대를 잃었습니다'] };
  function onEvent(ev) {
    const M = world.mission;
    switch (ev.type) {
      case 'ricochet': floater(ev.pos, '도탄', 'f-ric f-small'); break;
      case 'destroyed':
        if (ev.team === 'player') {
          floater([ev.pos[0], ev.pos[1] + 1.5, ev.pos[2]], '격파됨', 'f-lost');
          toast(`${ev.kind === 'player' ? '지휘 전차' : CONFIG.allies.types[ev.allyType] ? CONFIG.allies.types[ev.allyType].name : '전차'}를 잃었습니다`);
        } else if (ev.kind === 'enemy') floater([ev.pos[0], ev.pos[1] + 1.5, ev.pos[2]], ev.enemyType === 'boss' ? '요새전차 격파!' : '격파!', 'f-kill');
        break;
      case 'droneDown': floater(ev.pos, ev.team === 'player' ? '드론 격추됨' : '격추!', ev.team === 'player' ? 'f-lost f-small' : 'f-kill f-small'); break;
      case 'atWarn': toast('⚠ 대전차포가 조준 중!'); break;
      case 'pickup': if (ev.kind === 'repair') floater(ev.pos, `+${ev.amount} 수리`, 'f-heal'); break;
      case 'bought': {
        const c = cards.get(ev.key);
        if (c) { c.b.classList.remove('flash'); void c.b.offsetWidth; c.b.classList.add('flash'); }
        shopMsg(`${(CONFIG.upgrades[ev.key] || CONFIG.command[ev.key]).name} 구매 (-${ev.cost} 스크랩)`, 'good');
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
        shopMsg(`지휘 전차: ${t.cls} 「${t.name}」`, 'good');
        refreshShop();
        break;
      }
      case 'swapDenied':
        shopMsg(ev.why === 'locked' ? `미션 ${CONFIG.unlocks[ev.tank]} 클리어 시 해금됩니다` : ev.why === 'same' ? '지금 지휘 전차입니다' : '전투를 시작하기 전에만 바꿀 수 있습니다', ev.why === 'same' ? 'good' : 'bad');
        break;
      case 'unlock': {
        const t = CONFIG.tanks[ev.tank];
        toast(`🔓 ${t.cls} 「${t.name}」 해금!`, 5);
        break;
      }
      case 'scrapGet': floater(ev.pos, `+${ev.amount} 스크랩`, 'f-scrap'); break;
      case 'missionStart':
        if (M.kind === 'ambush') banner(`미션 ${ev.n} 「${M.def.name}」`, `길을 지나는 적 ${M.total}대를 격파하세요 — ${M.def.maxEscape}대까지는 놓쳐도 됩니다`);
        else banner(`미션 ${ev.n} 「${M.def.name}」`, `적 기지를 점령하세요 — 적 ${ev.enemies}대 · 내 부대 ${ev.allies + 1}`);
        break;
      case 'convoy': toast('⚠ 적 행렬이 나타났습니다 — 화면 왼쪽 위 길', 3); break;
      case 'escaped': toast(`적 1대가 빠져나갔습니다 (${M.escaped} / ${M.def.maxEscape}대까지)`, 2.4); break;
      case 'order': toast(ev.order === 'advance' ? '▲ 전군 돌격!' : '■ 전군 정지'); break;
      case 'unitOrder':
        if (ev.kind === 'advance') toast(`▲ 돌격 — ${ev.n}개 부대가 보이는 적에게 나아갑니다`);
        else if (ev.kind === 'stop') toast(`■ 정지 — ${ev.n}개 부대`);
        break;
      case 'support': toast(ev.kind === 'recon' ? `◉ 정찰 드론 출격 (남은 ${ev.left}회)` : `✹ 자폭 드론 편대 출격 (남은 ${ev.left}회)`); break;
      case 'reconOn': toast(ev.found ? `◉ 정찰 드론: 적 ${ev.found}대 발견` : '◉ 정찰 드론 도착 — 근처에 적이 없습니다'); break;
      case 'cmdDenied': { const t = CMD_WHY[ev.why]; if (t) toast(t); break; }
      case 'captureStart': toast('⚑ 기지 점령 시작! 원 안에서 버티세요', 2.4); break;
      case 'captured': if (ev.kind === 'ambush') banner('매복 성공!', '적 행렬을 막았습니다'); else banner('기지 탈환!', '임무 완수'); break;
      case 'gameOver': if (!ev.won) { const w = WHY_LOST[ev.why] || WHY_LOST.wiped; banner(w[0], w[1]); } break;
    }
  }

  // ── 부대 목록 (왼쪽): 누르면 고르거나 뺀다 ──
  const chips = new Map();        // 부대 id → { b, name, fill }
  function chipFor(u) {
    let c = chips.get(u.id);
    if (!c) {
      const b = document.createElement('button');
      b.className = 'chip';
      b.innerHTML = '<b></b><i><u></u></i>';
      b.addEventListener('pointerdown', (e) => { e.preventDefault(); if (handlers.onChip) handlers.onChip(u.id); });
      el.chips.appendChild(b);
      c = { b, name: b.querySelector('b'), fill: b.querySelector('u'), hp: -1 };
      chips.set(u.id, c);
      setText(c.name, unitName(u));
    }
    return c;
  }

  // ── 미니맵 (오른쪽 위): 위 = 북쪽, 전장 화면과 같은 방향 (오른쪽이 −x). 누르면 그곳을 본다 ──
  const MW = el.mini.width, mk = (MW / 2 - 4) / world.half;
  const MX = (x) => MW / 2 - x * mk, MZ = (z) => MW / 2 - z * mk;
  const miniGo = (e) => {
    e.preventDefault();
    const r = el.mini.getBoundingClientRect();
    const mx = (e.clientX - r.left) * MW / r.width, mz = (e.clientY - r.top) * MW / r.height;
    if (handlers.onMini) handlers.onMini((MW / 2 - mx) / mk, (MW / 2 - mz) / mk);
  };
  let miniDown = false;
  el.mini.addEventListener('pointerdown', (e) => { miniDown = true; el.mini.setPointerCapture(e.pointerId); miniGo(e); });
  el.mini.addEventListener('pointermove', (e) => { if (miniDown) miniGo(e); });
  for (const type of ['pointerup', 'pointercancel']) el.mini.addEventListener(type, () => { miniDown = false; });
  // 바뀌지 않는 것(땅·길·숲·벽·바위)은 한 번만 그려 둔다
  const miniBack = document.createElement('canvas'); miniBack.width = miniBack.height = MW;
  {
    const c = miniBack.getContext('2d'), snow = world.mission && world.mission.theme === 'snow';
    c.fillStyle = snow ? '#aeb8c2' : '#a98a62'; c.fillRect(0, 0, MW, MW);
    c.fillStyle = snow ? 'rgba(90,84,78,.6)' : 'rgba(70,60,52,.55)';
    for (const [rx, rz, rw, rl, yaw = 0] of world.roads) { c.save(); c.translate(MX(rx), MZ(rz)); c.rotate(-yaw); c.fillRect(-rw * mk / 2, -rl * mk / 2, rw * mk, rl * mk); c.restore(); }
    c.fillStyle = 'rgba(40,82,50,.75)';
    for (const w of world.woods || []) { c.save(); c.translate(MX(w.x), MZ(w.z)); c.rotate(-w.yaw); c.fillRect(-w.hw * mk, -w.hl * mk, w.hw * mk * 2, w.hl * mk * 2); c.restore(); }
    c.fillStyle = '#5d5044';
    for (const w of world.walls) { c.save(); c.translate(MX(w.x), MZ(w.z)); c.rotate(-w.yaw); c.fillRect(-Math.max(1, w.hw * mk), -Math.max(1, w.hl * mk), Math.max(2, w.hw * mk * 2), Math.max(2, w.hl * mk * 2)); c.restore(); }
    c.fillStyle = '#7d705f';
    for (const r of world.rocks) { c.beginPath(); c.arc(MX(r.x), MZ(r.z), Math.max(1.5, r.r * mk), 0, 6.3); c.fill(); }
  }
  function drawMini(T) {
    const c = mctx, M = world.mission;
    c.drawImage(miniBack, 0, 0);
    if (M.base) {
      c.strokeStyle = M.capture > 0 ? '#8dff9a' : '#ff5a3c'; c.lineWidth = 3;
      c.beginPath(); c.arc(MX(M.base.x), MZ(M.base.z), M.base.r * mk, 0, 6.3); c.stroke();
    }
    if (M.route) {
      c.strokeStyle = 'rgba(255,90,60,.8)'; c.lineWidth = 2; c.setLineDash([6, 5]);
      c.beginPath(); c.moveTo(MX(M.entry.x), MZ(M.entry.z));
      for (const [x, z] of M.route) c.lineTo(MX(x), MZ(z));
      c.stroke(); c.setLineDash([]);
    }
    for (const k of world.pickups) { c.fillStyle = '#3fbf5a'; c.fillRect(MX(k.x) - 3, MZ(k.z) - 3, 6, 6); }
    for (const e of world.enemies) {
      if (!e.alive || !(e.spot > 0)) continue;
      c.fillStyle = '#ff3a22'; c.beginPath(); c.arc(MX(e.x), MZ(e.z), 4.5, 0, 6.3); c.fill();
    }
    for (const u of myUnits(world)) {
      const sel = T.selected.has(u.id);
      c.fillStyle = sel ? '#8dff9a' : '#2f9a45'; c.strokeStyle = '#06200c'; c.lineWidth = 1.5;
      c.beginPath(); c.arc(MX(u.x), MZ(u.z), u.kind === 'player' ? 6 : 5, 0, 6.3); c.fill(); c.stroke();
    }
    // 지금 화면이 보는 범위
    const cs = handlers.corners ? handlers.corners() : null;
    if (cs) {
      c.strokeStyle = 'rgba(255,255,255,.85)'; c.lineWidth = 2;
      c.beginPath();
      cs.forEach((g, i) => { if (i) c.lineTo(MX(g[0]), MZ(g[2])); else c.moveTo(MX(g[0]), MZ(g[2])); });
      c.closePath(); c.stroke();
    }
  }

  // ── 전장 위 표시 (캔버스): 내 부대의 체력 막대 · 발견된 적 표시 · 고른 부대의 이동·공격 선 ──
  let oW = 0, oH = 0, oS = 1;
  function fitOverlay() {
    const s = Math.min(window.devicePixelRatio || 1, 2), w = Math.round(innerWidth * s), h = Math.round(innerHeight * s);
    if (w !== oW || h !== oH) { oW = el.over.width = w; oH = el.over.height = h; oS = s; }
  }
  function drawOverlay(camera, T) {
    fitOverlay();
    const c = octx;
    c.setTransform(oS, 0, 0, oS, 0, 0);
    c.clearRect(0, 0, innerWidth, innerHeight);
    const units = myUnits(world);
    // 명령 선: 고른 부대 → 갈 곳(초록) / 공격할 적(빨강)
    c.lineWidth = 2; c.setLineDash([7, 6]);
    for (const u of units) {
      if (!T.selected.has(u.id) || !u.ai) continue;
      let to = null, col = hex(LT.moveColor);
      if (u.ai.order === 'move' && u.ai.dest) to = [u.ai.dest[0], 0.3, u.ai.dest[1]];
      else if (u.ai.order === 'attack') { const e = world.enemies.find((x) => x.id === u.ai.atk && x.alive); if (e) { to = [e.x, 1.5, e.z]; col = hex(LT.attackColor); } }
      if (!to) continue;
      const a = project([u.x, 0.5, u.z], camera), b = project(to, camera);
      if (!a.front || !b.front) continue;
      c.strokeStyle = col; c.globalAlpha = 0.8;
      c.beginPath(); c.moveTo(a.x, a.y); c.lineTo(b.x, b.y); c.stroke();
      c.beginPath(); c.arc(b.x, b.y, 5, 0, 6.3); c.stroke();
    }
    c.setLineDash([]); c.globalAlpha = 1;
    c.font = '700 11px system-ui, sans-serif'; c.textAlign = 'center'; c.textBaseline = 'bottom';
    for (const u of units) {
      const p = project([u.x, u.cfg.hull.y + u.cfg.hull.h + 2.2, u.z], camera);
      if (!p.front) continue;
      const w = u.kind === 'player' ? 44 : 36, k = Math.max(0, u.hp / u.maxHp), hid = u.cover && !(u.revealT > 0);
      c.fillStyle = 'rgba(0,0,0,.6)'; c.fillRect(p.x - w / 2 - 1, p.y - 1, w + 2, 7);
      c.fillStyle = k < 0.35 ? '#ff7a4a' : '#6dff8a'; c.fillRect(p.x - w / 2, p.y, w * k, 5);
      c.lineWidth = 3; c.strokeStyle = 'rgba(0,0,0,.75)'; c.fillStyle = hid ? hex(LT.hiddenColor) : '#eaffd8';
      const label = unitName(u) + (hid ? ' · 숨음' : '');
      c.strokeText(label, p.x, p.y - 2); c.fillText(label, p.x, p.y - 2);
    }
    // 발견된 적: 머리 위에 빨간 세모
    c.fillStyle = hex(LT.attackColor); c.strokeStyle = 'rgba(0,0,0,.7)'; c.lineWidth = 1.5;
    for (const e of world.enemies) {
      if (!e.alive || !(e.spot > 0)) continue;
      const p = project([e.x, e.cfg.hull.y + e.cfg.hull.h + 2.4, e.z], camera);
      if (!p.front) continue;
      c.beginPath(); c.moveTo(p.x - 7, p.y - 9); c.lineTo(p.x + 7, p.y - 9); c.lineTo(p.x, p.y + 1); c.closePath(); c.fill(); c.stroke();
    }
  }

  let wasBattle = false;
  // T = 조작 상태 (js/tactics.js): 고른 부대 · 드론을 보낼 곳을 고르는 중인가
  function update(dt, camera, T) {
    const M = world.mission;
    const battle = M.phase === 'battle';
    if (battle !== wasBattle) { wasBattle = battle; document.body.classList.toggle('battle', battle); }
    setText(el.mode, `미션 ${M.n} 「${M.def.name}」`);
    setText(el.scrap, `스크랩 ${world.scrap}`);

    for (let i = floaters.length - 1; i >= 0; i--) {
      const f = floaters[i];
      f.t += dt;
      if (f.t >= f.life) { f.d.remove(); floaters.splice(i, 1); continue; }
      const p = project(f.pos, camera), k = f.t / f.life;
      f.d.style.display = p.front ? '' : 'none';
      f.d.style.left = `${p.x + f.dx * k}px`; f.d.style.top = `${p.y - 46 * k}px`;
      f.d.style.opacity = String(1 - k * k);
    }
    if (toastT > 0) { toastT -= dt; if (toastT <= 0) el.toast.classList.remove('show'); }
    if (bannerT > 0) { bannerT -= dt; if (bannerT <= 0) el.banner.classList.remove('show'); }
    if (hintT > 0) { hintT -= dt; if (hintT <= 0) el.hint.classList.remove('show'); }
    if (shopMsgT > 0) { shopMsgT -= dt; if (shopMsgT <= 0) el.shopMsg.classList.remove('show'); }
    if (shopOpen) { shopRefreshT -= dt; if (shopRefreshT <= 0) { shopRefreshT = 0.5; refreshShop(); } }
    if (!battle) { octx.setTransform(1, 0, 0, 1, 0, 0); octx.clearRect(0, 0, el.over.width, el.over.height); return; }

    // 목표 · 점령 게이지
    const mine = myUnits(world).length;
    if (M.kind === 'ambush') {
      const killed = M.total - M.queue.length - world.enemies.filter((e) => e.alive).length - M.escaped;
      setText(el.objective, `적 행렬 격파 ${killed} / ${M.total} · 놓침 ${M.escaped} / ${M.def.maxEscape} · 내 부대 ${mine}`);
      el.capBar.classList.remove('show');
    } else {
      setText(el.objective, `남은 적 ${enemiesLeft(world)} · 내 부대 ${mine} · ⚑ 기지의 빨간 원 안으로 부대를 보내면 점령`);
      const show = M.inBase || M.capture > 0;
      el.capBar.classList.toggle('show', show);
      document.body.classList.toggle('cap', show);
      if (show) {
        el.capBar.classList.toggle('bad', M.contested);
        setText(el.capText, M.contested ? '기지 안에 적이 있습니다 — 먼저 격파하세요' : M.inBase ? `기지 점령 중 ${Math.round(M.capture * 100)}%` : `점령이 풀리는 중 ${Math.round(M.capture * 100)}%`);
        el.capFill.style.width = `${M.capture * 100}%`;
      }
    }
    // 명령 버튼
    el.cAll.classList.toggle('on', T.allSelected());
    for (const kind of ['recon', 'strike']) {
      const s = M.support[kind], b = kind === 'recon' ? el.cRecon : el.cStrike;
      b.style.display = s.max > 0 ? '' : 'none';
      setText(b.querySelector('em'), String(s.charges));
      b.classList.toggle('off', s.charges <= 0);
      b.classList.toggle('on', T.mode === kind);
      b.querySelector('i').style.height = `${s.cd > 0 ? Math.min(100, s.cd / CONFIG.support[kind].cooldown * 100) : 0}%`;
    }
    // 부대 목록
    for (const u of [world.player, ...world.allies]) {
      const c = chipFor(u), hp = u.alive ? Math.round(u.hp / u.maxHp * 100) : 0;
      if (c.hp !== hp) { c.hp = hp; c.fill.style.width = `${hp}%`; c.b.classList.toggle('low', hp < 35); c.b.classList.toggle('dead', !u.alive); }
      c.b.classList.toggle('sel', T.selected.has(u.id));
      c.b.classList.toggle('hid', u.alive && u.cover && !(u.revealT > 0));
    }
    drawOverlay(camera, T);
    drawMini(T);
  }

  return { onEvent, update, toast, banner, hint, setShop, refreshShop };
}
