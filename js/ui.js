// 화면 위 표시 (HTML) — 시뮬레이션 상태를 읽어 갱신만 한다
import * as THREE from '../vendor/three/three.module.js';
import { CONFIG } from './config.js';
import { wrapAngle, clamp } from './sim/math.js';
import { shopItems, playerCfg, tankList } from './sim/shop.js';
import { deployPoints, enemiesLeft, alliesLeft } from './sim/mission.js';
import { IS_TOUCH } from './input.js';

const $ = (id) => document.getElementById(id);

export function createUI(world, handlers = {}) {
  const el = {
    reticle: $('gunReticle'), ring: document.querySelector('#gunReticle .ring'), range: $('range'), scope: $('scope'),
    hpFill: $('hpFill'), hpText: $('hpText'), speed: $('speed'),
    iconHull: $('iconHull'), iconTurret: $('iconTurret'),
    ammoAP: $('ammoAP'), ammoHE: $('ammoHE'), heCount: $('heCount'), heat: $('heatFill'),
    shots: $('sShots'), hits: $('sHits'), acc: $('sAcc'), ric: $('sRic'), kills: $('sKills'), dmg: $('sDmg'),
    floaters: $('floaters'), bars: $('bars'), toast: $('toast'), radar: $('radar'),
    mode: $('modeText'), scrap: $('scrap'), banner: $('banner'),
    shop: $('shop'), shopItems: $('shopItems'), shopCmd: $('shopCmd'), shopScrap: $('shopScrap'), shopMsg: $('shopMsg'),
    capBar: $('capBar'), capFill: $('capFill'), capText: $('capText'), baseMark: $('baseMark'), baseDist: $('baseDist'),
    hitMark: $('hitMark'), leadMark: $('leadMark'), lockMark: $('lockMark'),
    cOrder: $('cOrder'), cFocus: $('cFocus'), cRecon: $('cRecon'), cStrike: $('cStrike'),
    bossBar: $('bossBar'), bossFill: $('bossFill'),
    shopTanks: $('shopTanks'), startTanks: $('startTanks'), tankName: $('tankName'),
    hitDirs: $('hitDirs'), dmgFlash: $('dmgFlash'),
    tAmmo: $('tAmmo'), tFireRing: document.querySelector('#tFire circle'), tMgFill: document.querySelector('#tMg i'),
  };
  const RING = 163.4, TRING = 182.2;
  const v = new THREE.Vector3();
  const floaters = [];
  const hitMarks = [];
  let toastT = 0, bannerT = 0, flashA = 0, markT = 0;
  const F = CONFIG.feel;
  const rctx = el.radar.getContext('2d');
  const barEls = new Map();

  function barFor(o, label, cls) {
    let b = barEls.get(o.id);
    if (!b) {
      const wrap = document.createElement('div');
      if (cls) wrap.className = cls;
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
      setText(c.price, t.current ? '✔ 타는 중' : t.unlocked ? '바꿔 타기' : `🔒 미션 ${t.unlockMission} 클리어 시 해금`);
      c.b.classList.toggle('cur', t.current);
      c.b.classList.toggle('lock', !t.unlocked);
      c.b.classList.toggle('off', !t.unlocked);
    }
    const cur = list.find((x) => x.current);
    if (cur) setText(el.tankName, tankLabel(cur));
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

  const FACE = { front: '정면', side: '측면', rear: '후면', top: '상부' };
  const CMD_WHY = { locked: '이 미션에서는 쓸 수 없습니다', empty: '남은 횟수가 없습니다', cooldown: '아직 준비 중입니다', aim: '땅이나 적을 조준하고 누르세요', none: '조준한 곳에 적이 없습니다' };
  // 조준점 명중 표시 (✕): 명중 = 흰색, 격파 = 크고 빨갛게
  function mark(cls, time) {
    if (cls === 'hit' && markT > 0 && el.hitMark.classList.contains('kill')) return;     // 격파 표시가 떠 있으면 덮지 않는다
    el.hitMark.className = cls; markT = time;
    el.hitMark.style.opacity = 1;
  }
  function onEvent(ev) {
    const p = world.player;
    switch (ev.type) {
      case 'hit':
        if (!ev.byPlayer) break;
        mark('hit', F.hitMark);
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
      case 'destroyed':
        if (ev.id === p.id) break;
        if (ev.kind === 'ally') {
          floater([ev.pos[0], ev.pos[1] + 1.5, ev.pos[2]], '아군 격파됨', 'f-lost');
          toast(`아군 ${CONFIG.allies.types[ev.allyType] ? CONFIG.allies.types[ev.allyType].name : '전차'}를 잃었습니다`);
          break;
        }
        if (ev.byPlayer) mark('kill', F.killMark);
        floater([ev.pos[0], ev.pos[1] + 1.5, ev.pos[2]], ev.enemyType === 'boss' ? '요새전차 격파!' : '격파!', ev.byPlayer ? 'f-kill' : 'f-kill f-small');
        break;
      case 'droneDown':
        if (ev.team === 'player') { floater(ev.pos, '아군 드론 격추됨', 'f-lost f-small'); break; }
        if (ev.byPlayer) mark('kill', F.hitMark);
        floater(ev.pos, '격추!', 'f-kill f-small');
        break;
      case 'ammoDenied': toast('고폭탄이 없습니다'); break;
      case 'ammo': if (ev.empty) toast('고폭탄 소진 — 철갑탄으로 전환'); break;
      case 'overheat': toast('기관총 과열!'); break;
      case 'atWarn': if (ev.target == null || ev.target === p.id) toast('⚠ 대전차포 조준! 움직이세요'); break;
      case 'droneArm': if (ev.target == null || ev.target === p.id) toast('⚠ 드론 폭발 직전!'); break;
      case 'pickup': floater(ev.pos, ev.kind === 'repair' ? `+${ev.amount} 수리` : `+${ev.amount} 고폭탄`, 'f-heal'); break;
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
        shopMsg(`${t.cls} 「${t.name}」 탑승`, 'good');
        refreshShop();
        break;
      }
      case 'swapDenied':
        shopMsg(ev.why === 'locked' ? `미션 ${CONFIG.unlocks[ev.tank]} 클리어 시 해금됩니다` : ev.why === 'same' ? '지금 타고 있는 탱크입니다' : '전투를 시작하기 전에만 바꿔 탈 수 있습니다', ev.why === 'same' ? 'good' : 'bad');
        break;
      case 'unlock': {
        const t = CONFIG.tanks[ev.tank];
        toast(`🔓 ${t.cls} 「${t.name}」 해금!`, 5);
        break;
      }
      case 'scrapGet': floater(ev.pos, `+${ev.amount} 스크랩`, 'f-scrap'); break;
      case 'missionStart':
        banner(`미션 ${ev.n} 「${world.mission.def.name}」`, `적 기지를 점령하세요 — 적 ${ev.enemies}대 · 아군 ${ev.allies}대`);
        break;
      case 'order': toast(ev.order === 'advance' ? '▲ 전군 전진!' : '■ 자리 사수 — 배치한 자리로'); break;
      case 'focus': toast('◎ 집중 사격!'); break;
      case 'support': toast(ev.kind === 'recon' ? `◉ 정찰 드론 출격 (남은 ${ev.left}회)` : `✹ 자폭 드론 편대 출격 (남은 ${ev.left}회)`); break;
      case 'reconOn': toast(ev.found ? `◉ 정찰 드론: 적 ${ev.found}대 발견 — 아군이 사격합니다` : '◉ 정찰 드론 도착 — 근처에 적이 없습니다'); break;
      case 'cmdDenied': { const t = CMD_WHY[ev.why]; if (t) toast(t); break; }
      case 'captureStart': toast('⚑ 기지 점령 시작! 원 안에서 버티세요', 2.4); break;
      case 'captured': banner('기지 탈환!', '임무 완수'); break;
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

  // aim = { lead: 움직이는 적의 예측 지점, lock: 조준 보정이 잡은 상대 } (없으면 null)
  function update(dt, camera, camYaw, pred, aimDist, sight, aim = {}) {
    const p = world.player;
    {
      const show = (node, pt) => {
        const s = pt ? project(pt, camera) : null;
        node.style.display = s && s.front ? 'block' : 'none';
        if (s && s.front) node.style.transform = `translate(${s.x}px, ${s.y}px)`;
      };
      show(el.leadMark, p.alive && aim.lead && !aim.lock ? aim.lead.point : null);
      show(el.lockMark, p.alive && aim.lock ? aim.lock.point : null);
      if (markT > 0) { markT -= dt; el.hitMark.style.opacity = Math.max(0, Math.min(1, markT * 8)); }
    }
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

    // 미션 표시
    const M = world.mission;
    if (M) {
      const battle = M.phase === 'battle';
      const title = IS_TOUCH ? `미션 ${M.n}` : `미션 ${M.n} 「${M.def.name}」`;      // 폰은 자리가 좁아 짧게
      setText(el.mode, battle ? `${title} · 적 ${enemiesLeft(world)} · 아군 ${alliesLeft(world)}/${world.allies.length}` : `${title} · 배치 중`);
      el.scrap.textContent = `스크랩 ${world.scrap}`;
      const live = battle && world.state === 'playing';
      // 점령 게이지
      const cap = live && (M.inBase || M.capture > 0) && !sight;
      el.capBar.classList.toggle('show', cap);
      document.body.classList.toggle('cap', cap);
      if (cap) {
        const c = Math.round(M.capture * 100);
        el.capFill.style.width = `${c}%`;
        el.capBar.classList.toggle('bad', M.inBase && M.contested);
        setText(el.capText, M.inBase ? (M.contested ? '⚠ 기지 안에 적이 있습니다 — 점령 멈춤' : `⚑ 기지 점령 중 ${c}%`) : `점령 ${c}% — 기지 원 안으로 돌아가세요`);
      }
      // 기지 방향 표시
      const bm = live && !M.inBase && !sight;
      el.baseMark.style.display = bm ? 'block' : 'none';
      if (bm) {
        const b = M.base, s = project([b.x, CONFIG.look.mission.poleHeight + 3, b.z], camera);
        let x, y;
        if (s.front) { x = clamp(s.x, 70, innerWidth - 70); y = clamp(s.y, 96, innerHeight - 150); }
        else { x = wrapAngle(Math.atan2(b.x - p.x, b.z - p.z) - camYaw) > 0 ? 70 : innerWidth - 70; y = innerHeight * 0.45; }
        el.baseMark.style.transform = `translate(${x}px, ${y}px)`;
        setText(el.baseDist, `적 기지 ${Math.round(Math.hypot(b.x - p.x, b.z - p.z))}m`);
      }
      // 지휘 · 드론 버튼
      const adv = M.order === 'advance';
      el.cOrder.classList.toggle('on', adv);
      setText(el.cOrder.children[0], adv ? '▲' : '■');
      setText(el.cOrder.children[1], adv ? '전진 중' : '자리 사수');
      el.cFocus.classList.toggle('on', M.focus.id != null);
      setText(el.cFocus.children[1], M.focus.id != null ? `집중 ${Math.ceil(M.focus.t)}초` : '집중 사격');
      for (const [k, node] of [['recon', el.cRecon], ['strike', el.cStrike]]) {
        const s = M.support[k];
        node.style.display = s.max > 0 ? '' : 'none';
        if (s.max <= 0) continue;
        setText(node.querySelector('em'), `${s.charges}`);
        node.classList.toggle('off', s.charges <= 0);
        node.querySelector('i').style.height = `${s.charges > 0 ? s.cd / CONFIG.support[k].cooldown * 100 : 0}%`;
      }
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
    const showBar = (o, y, label, cls) => {
      live.add(o.id);
      const b = barFor(o, label, cls);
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
    for (const a of world.allies) if (a.alive) showBar(a, a.cfg.turret.y + 1.4, null, 'ally');
    for (const d of world.drones) showBar(d, d.y + 1.0, null, d.team === 'player' ? 'ally' : '');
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
    const M = world.mission;
    if (M) {
      // 적 기지: 범위 안이면 원, 밖이면 가장자리에 방향 표시
      const b = M.base, [bx, by] = toScreen(b.x, b.z), bd = Math.hypot(bx, by);
      const col = M.capture > 0 ? '#8dff9a' : '#ff8a6a';
      c.strokeStyle = col; c.fillStyle = col; c.lineWidth = 3;
      if (bd <= R * sc) { c.beginPath(); c.arc(bx, by, b.r * sc, 0, Math.PI * 2); c.stroke(); c.fillRect(bx - 3, by - 9, 3, 18); c.fillRect(bx, by - 9, 9, 7); }
      else {
        const k = (R * sc - 6) / bd, ex = bx * k, ey = by * k, a = Math.atan2(by, bx);
        c.save(); c.translate(ex, ey); c.rotate(a);
        c.beginPath(); c.moveTo(6, 0); c.lineTo(-8, -8); c.lineTo(-8, 8); c.closePath(); c.fill();
        c.restore();
      }
      // 아군 전차
      for (const a of world.allies) {
        const [x, y] = toScreen(a.x, a.z); if (!inside(x, y)) continue;
        c.fillStyle = a.alive ? '#7dff8a' : 'rgba(120,130,110,.6)';
        c.beginPath(); c.arc(x, y, a.alive ? 6 : 4, 0, Math.PI * 2); c.fill();
      }
    }
    for (const t of [...world.targets, ...world.enemies]) {
      const [x, y] = toScreen(t.x, t.z);
      if (!inside(x, y)) continue;
      if (M && t.alive && !(t.spot > 0)) continue;       // 미션: 발견된 적만 보인다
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
    for (const d of world.drones) {
      const [x, y] = toScreen(d.x, d.z); if (!inside(x, y)) continue;
      c.fillStyle = d.team === 'player' ? '#5ad0ff' : '#ff5a4a';
      c.beginPath(); c.moveTo(x, y - 6); c.lineTo(x + 5, y + 4); c.lineTo(x - 5, y + 4); c.closePath(); c.fill();
    }
    c.rotate(-(p.yaw - camYaw));
    c.fillStyle = '#c7d18f';
    c.beginPath(); c.moveTo(0, -10); c.lineTo(7, 8); c.lineTo(-7, 8); c.closePath(); c.fill();
    c.restore();
  }

  refreshTanks();
  return { onEvent, update, toast, setShop, refreshShop };
}
