// 미션 화면 (HTML): 미션 고르기 · 배치 지도 · 결과 — 시뮬레이션 상태를 읽어 그리기만 하고, 바꾸는 일은 handlers 로 넘긴다
import { CONFIG } from './config.js';
import { MISSION_COUNT, missionDef, ALLY_KEYS, deployPoints, deployUsed } from './sim/mission.js';

const $ = (id) => document.getElementById(id);
const stars = (n) => '★'.repeat(n) + '☆'.repeat(3 - n);
const mmss = (t) => `${Math.floor(t / 60)}분 ${String(Math.floor(t % 60)).padStart(2, '0')}초`;
const SHORT = { light: '경', medium: '중형', heavy: '중전', inf: '보병' };
const DENY = { points: '배치 포인트가 모자랍니다 — 지도의 부대를 눌러 빼세요', taken: '이미 부대가 있는 자리입니다', closed: '전투 중에는 바꿀 수 없습니다' };

// save.stars = 미션별 최고 별 수. handlers: onMission(n) · onPlace(slot, type) 지도의 자리 · onPick(type) 전차 카드 · onAuto · onClear · onStart · onShop · onBack
export function createMissionUI(world, save, handlers = {}) {
  const M = world.mission;
  const el = {
    cards: $('missionCards'), info: $('missionInfo'), deploy: $('deploy'), title: $('depTitle'), msg: $('depMsg'), points: $('depPoints'),
    map: $('depMap'), brief: $('depBrief'), types: $('depTypes'), start: $('depStart'), shop: $('depShop'),
    result: $('result'), resTitle: $('resTitle'), resStars: $('resStars'), resSub: $('resSub'), resStats: $('resStats'), resNext: $('resNext'), again: $('again'),
  };
  const best = (n) => save.stars[n - 1] || 0;
  const open = (n) => n === 1 || best(n - 1) > 0;      // 앞 미션을 깨야 열린다

  // ── 미션 카드 (시작 화면) ──
  for (let n = 1; n <= MISSION_COUNT; n++) {
    const d = missionDef(n), b = document.createElement('button');
    b.className = 'card mission' + (M && M.n === n ? ' cur' : '') + (open(n) ? '' : ' off lock');
    // 카드는 작게(10개가 두 줄에): 번호·종류 + 별 / 이름 / 보상. 설명은 고른 미션만 카드 아래에 보여 준다
    b.innerHTML = '<div class="no"><span></span><span class="pips"></span></div><div class="t"><span></span></div><div class="price"></div>';
    const kind = `${d.kind === 'ambush' ? '매복' : '점령'}${d.theme === 'snow' ? ' · 설원' : ''}`;
    b.querySelector('.no span').textContent = `${n} · ${kind}`;
    b.querySelector('.t span').textContent = d.name;
    b.querySelector('.pips').textContent = stars(best(n));
    const max = d.reward + d.starBonus * 2, mul = best(n) > 0 ? CONFIG.missions.repeatMul : 1;
    const reward = `보상 ${Math.round(d.reward * mul)}~${Math.round(max * mul)}`;
    b.querySelector('.price').textContent = !open(n) ? `🔒 미션 ${n - 1} 후` : reward;
    if (M && M.n === n) el.info.textContent = `미션 ${n} 「${d.name}」 — ${d.sub} · ${reward} 스크랩${best(n) > 0 ? ' (다시 하기)' : ''}`;
    b.addEventListener('click', () => { if (open(n) && handlers.onMission) handlers.onMission(n); });
    el.cards.appendChild(b);
  }
  if (!M) return { openDeploy() {}, closeDeploy() {}, refresh() {}, onEvent() {}, showResult() {}, get deployOpen() { return false; } };

  // ── 배치 ──
  let sel = 'medium', depOpen = false, msgT = null;
  const typeBtns = new Map();
  for (const key of ALLY_KEYS) {
    const a = CONFIG.allies.types[key], b = document.createElement('button');
    b.className = 'card ally';
    b.innerHTML = '<div class="t"><span></span><span class="pips"></span></div><div class="fx"></div>';
    b.querySelector('.t span').textContent = a.name;
    b.querySelector('.pips').textContent = '●'.repeat(a.cost);
    b.querySelector('.fx').textContent = `${a.role}\n사거리 ${a.range}m · 시야 ${a.sight}m`;
    b.addEventListener('click', () => { sel = key; refresh(); if (handlers.onPick) handlers.onPick(key); });     // 카드를 누르면 빈 자리에 바로
    el.types.appendChild(b);
    typeBtns.set(key, b);
  }
  const say = (text, cls = 'bad') => {
    el.msg.textContent = text; el.msg.className = `show ${cls}`;
    clearTimeout(msgT); msgT = setTimeout(() => el.msg.classList.remove('show'), 2600);
  };
  const d = M.def;
  el.title.textContent = `미션 ${M.n} 「${d.name}」`;

  // 지도: 위 = 북쪽(적 기지). 이 게임에서는 화면 오른쪽이 -x 다
  const W = el.map.width, k = (W / 2 - 8) / world.half, c = el.map.getContext('2d');
  const X = (x) => W / 2 - x * k, Z = (z) => W / 2 - z * k;
  const snow = M.theme === 'snow';
  function draw() {
    c.fillStyle = snow ? '#c9d2db' : '#b99468'; c.fillRect(0, 0, W, W);
    c.fillStyle = snow ? 'rgba(96,88,80,.6)' : 'rgba(70,60,52,.5)';
    for (const [rx, rz, rw, rl, yaw = 0] of world.roads) {
      c.save(); c.translate(X(rx), Z(rz)); c.rotate(-yaw); c.fillRect(-rw * k / 2, -rl * k / 2, rw * k, rl * k); c.restore();
    }
    // 숲: 안에 놓은 부대는 포를 쏘기 전까지 적에게 보이지 않는다
    c.font = 'bold 15px system-ui, sans-serif'; c.textAlign = 'center'; c.textBaseline = 'middle';
    for (const w of world.woods) {
      c.save(); c.translate(X(w.x), Z(w.z)); c.rotate(-w.yaw);
      c.fillStyle = 'rgba(46,92,58,.55)'; c.strokeStyle = 'rgba(30,70,40,.9)'; c.lineWidth = 2;
      c.fillRect(-w.hw * k, -w.hl * k, w.hw * k * 2, w.hl * k * 2); c.strokeRect(-w.hw * k, -w.hl * k, w.hw * k * 2, w.hl * k * 2);
      c.restore();
    }
    // 매복 미션: 적 행렬이 지나가는 길 (동쪽에서 나와 서쪽으로 빠진다)
    if (M.route) {
      const pts = [[M.entry.x, M.entry.z], ...M.route];
      c.strokeStyle = '#d2321e'; c.lineWidth = 4; c.setLineDash([12, 8]);
      c.beginPath(); pts.forEach(([x, z], i) => (i ? c.lineTo(X(x), Z(z)) : c.moveTo(X(x), Z(z)))); c.stroke(); c.setLineDash([]);
      const [ax, az] = pts[pts.length - 1], [bx, bz] = pts[pts.length - 2], ang = Math.atan2(Z(az) - Z(bz), X(ax) - X(bx));
      c.fillStyle = '#d2321e'; c.save(); c.translate(X(ax), Z(az)); c.rotate(ang);
      c.beginPath(); c.moveTo(12, 0); c.lineTo(-8, -10); c.lineTo(-8, 10); c.closePath(); c.fill(); c.restore();
      c.font = 'bold 17px system-ui, sans-serif'; c.fillStyle = '#5a140a';
      c.fillText(`적 행렬 ${M.total}대 →`, X(M.entry.x) + 78, Z(M.entry.z) - 18);
      c.fillText('빠져나가는 곳 →', X(ax) - 78, Z(az) - 20);
    }
    // 적이 있는 구역 (정확한 자리는 가서 봐야 안다)
    c.font = 'bold 17px system-ui, sans-serif'; c.textAlign = 'center'; c.textBaseline = 'middle';
    for (const L of M.lines) {
      const x0 = X(L.x1), x1 = X(L.x0), z0 = Z(L.z1), z1 = Z(L.z0);
      c.fillStyle = 'rgba(200,50,30,.22)'; c.strokeStyle = 'rgba(200,50,30,.7)'; c.lineWidth = 2;
      c.fillRect(x0, z0, x1 - x0, z1 - z0); c.strokeRect(x0, z0, x1 - x0, z1 - z0);
      c.fillStyle = '#5a140a'; c.fillText(`적 ${L.count}대`, (x0 + x1) / 2, z1 - 12);
    }
    c.fillStyle = '#6b5a48';
    for (const w of world.walls) {
      if (!w.alive) continue;
      c.save(); c.translate(X(w.x), Z(w.z)); c.rotate(-w.yaw);
      c.fillRect(-Math.max(2, w.hw * k), -Math.max(2, w.hl * k), Math.max(4, w.hw * k * 2), Math.max(4, w.hl * k * 2)); c.restore();
    }
    c.fillStyle = '#8a7a66';
    for (const r of world.rocks) { c.beginPath(); c.arc(X(r.x), Z(r.z), Math.max(3, r.r * k), 0, Math.PI * 2); c.fill(); }
    for (const p of world.pickups) { c.fillStyle = p.type === 'repair' ? '#3fbf5a' : '#e8c23a'; c.fillRect(X(p.x) - 5, Z(p.z) - 5, 10, 10); }
    // 적 기지
    const b = M.base;
    if (b) {
      c.strokeStyle = '#d2321e'; c.lineWidth = 4; c.setLineDash([8, 5]);
      c.beginPath(); c.arc(X(b.x), Z(b.z), b.r * k, 0, Math.PI * 2); c.stroke(); c.setLineDash([]);
      c.fillStyle = '#d2321e'; c.font = 'bold 26px system-ui, sans-serif'; c.fillText('⚑', X(b.x), Z(b.z));
      c.font = 'bold 17px system-ui, sans-serif'; c.fillStyle = '#5a140a'; c.fillText('적 기지', X(b.x), Z(b.z) - b.r * k - 40);
    }
    // 놓은 아군의 사거리
    for (const s of M.slots) {
      if (!s.type) continue;
      c.strokeStyle = 'rgba(40,110,50,.55)'; c.lineWidth = 1.5;
      c.beginPath(); c.arc(X(s.x), Z(s.z), CONFIG.allies.types[s.type].range * k, 0, Math.PI * 2); c.stroke();
    }
    // 배치 자리
    for (const s of M.slots) {
      const x = X(s.x), z = Z(s.z);
      if (s.type) {
        c.fillStyle = '#2f8a3c'; c.strokeStyle = '#eaffd8'; c.lineWidth = 3;
        c.beginPath(); c.arc(x, z, 25, 0, Math.PI * 2); c.fill(); c.stroke();
        c.fillStyle = '#fff'; c.font = 'bold 19px system-ui, sans-serif'; c.fillText(SHORT[s.type], x, z + 1);
      } else {
        c.fillStyle = 'rgba(255,250,235,.3)'; c.strokeStyle = '#fffbe8'; c.lineWidth = 2.5; c.setLineDash([5, 4]);
        c.beginPath(); c.arc(x, z, 23, 0, Math.PI * 2); c.fill(); c.stroke(); c.setLineDash([]);
        c.fillStyle = '#fffbe8'; c.font = 'bold 30px system-ui, sans-serif'; c.fillText('+', x, z + 1);
      }
    }
    // 내 탱크
    const p = world.player;
    c.fillStyle = '#2a5fd0'; c.strokeStyle = '#fff'; c.lineWidth = 2;
    c.beginPath(); c.moveTo(X(p.x), Z(p.z) - 13); c.lineTo(X(p.x) + 10, Z(p.z) + 9); c.lineTo(X(p.x) - 10, Z(p.z) + 9); c.closePath(); c.fill(); c.stroke();
    c.fillStyle = '#12306e'; c.font = 'bold 17px system-ui, sans-serif'; c.fillText('지휘', X(p.x), Z(p.z) + 24);
  }
  el.map.addEventListener('pointerdown', (e) => {
    e.preventDefault();
    const r = el.map.getBoundingClientRect();
    const mx = (e.clientX - r.left) * W / r.width, mz = (e.clientY - r.top) * W / r.height;
    let hit = null, bd = 56;        // 손가락으로 누르기 쉽게 넉넉히 (자리끼리는 이보다 멀다)
    for (const s of M.slots) { const dd = Math.hypot(X(s.x) - mx, Z(s.z) - mz); if (dd < bd) { bd = dd; hit = s; } }
    if (!hit) { say('＋ 자리를 누르세요 (전차 카드를 누르면 빈 자리에 바로 놓입니다)', 'info'); return; }
    if (handlers.onPlace) handlers.onPlace(hit.i, sel);     // 아군이 있으면 빼고, 비었으면 놓는다
  });
  $('depAuto').addEventListener('click', () => handlers.onAuto && handlers.onAuto());
  $('depClear').addEventListener('click', () => handlers.onClear && handlers.onClear());
  $('depShop').addEventListener('click', () => handlers.onShop && handlers.onShop());
  $('depBack').addEventListener('click', () => handlers.onBack && handlers.onBack());
  el.start.addEventListener('click', () => handlers.onStart && handlers.onStart());

  function refresh() {
    const used = deployUsed(world), max = deployPoints(world), left = max - used;
    el.points.textContent = `배치 포인트 ${used} / ${max}`;
    el.points.classList.toggle('full', left <= 0);
    for (const [key, b] of typeBtns) {
      b.classList.toggle('cur', key === sel);
      b.classList.toggle('off', CONFIG.allies.types[key].cost > left);
    }
    const sup = M.support, parts = [M.kind === 'ambush' ? `적 행렬 ${M.total}대` : `적 ${world.enemies.length}대`];
    if (sup.recon.max > 0) parts.push(`정찰 드론 ${sup.recon.max}회`);
    if (sup.strike.max > 0) parts.push(`자폭 드론 ${sup.strike.max}회`);
    if (sup.recon.max + sup.strike.max === 0) parts.push('드론 지원 없음');
    const goal = M.kind === 'ambush' ? `★ 행렬 저지 (${d.maxEscape}대까지 놓쳐도 됨)  ★ 손실 ${d.starLosses} 이하  ★ 한 대도 안 놓침` : `★ 점령  ★ 손실 ${d.starLosses} 이하  ★ ${Math.round(d.starTime / 60)}분 안`;
    el.brief.textContent = `${parts.join(' · ')}\n${goal}\n부대 카드를 누르면 빈 자리에 놓입니다 · 지도의 ＋ 로 자리 지정 · 놓은 부대를 누르면 뺍니다${world.woods.length ? '\n초록 숲 안의 부대는 쏘기 전까지 적에게 보이지 않습니다' : ''}`;
    el.shop.textContent = `정비소 (스크랩 ${world.scrap})`;
    el.start.textContent = world.allies.length ? `전투 시작 — 지휘 전차 + ${world.allies.length}개 부대` : '전투 시작 (지휘 전차만)';
    draw();
  }

  function onEvent(ev) {
    if (ev.type === 'deployDenied') say(ev.why === 'full' ? `부대는 최대 ${CONFIG.missions.maxAllies}개까지 놓을 수 있습니다` : DENY[ev.why] || '놓을 수 없습니다');
    else if (ev.type === 'deployed' && !ev.auto) {
      const name = CONFIG.allies.types[ev.ally].name;
      say(ev.wanted ? `포인트가 모자라 ${name}로 놓았습니다` : `${name} 배치`, 'good');
    }
    if (depOpen && (ev.type === 'deployed' || ev.type === 'undeployed' || ev.type === 'removed' || ev.type === 'bought')) refresh();
  }

  // ── 결과 ──
  // unlocks = 이번에 해금한 탱크 키 목록. onNext(n) = 다음 미션으로
  function showResult(unlocks = []) {
    const R = M.result || { won: world.state === 'won', stars: 0, reward: 0, losses: M.losses, time: M.time }, s = world.stats;
    const ambush = M.kind === 'ambush', slipped = ambush && M.escaped > d.maxEscape;
    el.resTitle.textContent = R.won ? (ambush ? '매복 성공!' : '기지 탈환!') : slipped ? '적을 놓쳤습니다' : '부대 전멸';
    el.resTitle.className = R.won ? 'win' : '';
    el.resStars.textContent = R.won ? stars(R.stars) : '';
    const sub = [`미션 ${M.n} 「${d.name}」`];
    if (R.won) sub.push(`보상 +${R.reward} 스크랩${R.first ? '' : ' (다시 깨서 절반)'}`);
    else sub.push('얻은 스크랩은 그대로 남습니다. 정비소에서 강화하고 다시 도전하세요');
    for (const key of unlocks) sub.push(`🔓 ${CONFIG.tanks[key].cls} 「${CONFIG.tanks[key].name}」 해금!`);
    if (R.won && M.n >= MISSION_COUNT) sub.push('여기까지가 지금 준비된 미션입니다. 다음 미션은 업데이트로 추가됩니다');
    el.resSub.textContent = sub.join('\n');
    const rows = [
      ambush ? ['걸린 시간', mmss(R.time)] : ['걸린 시간', `${mmss(R.time)}${R.won ? (R.timeOk ? ' ★' : ` (★ ${Math.round(d.starTime / 60)}분 안)`) : ''}`],
      ['잃은 부대', `${R.losses}${R.won ? (R.lossOk ? ' ★' : ` (★ ${d.starLosses} 이하)`) : ''}`],
      ['격파', s.kills],
      ambush ? ['놓친 적', `${M.escaped}대${R.won ? (R.timeOk ? ' ★' : ' (★ 0대)') : ` (${d.maxEscape}대까지)`}`] : ['점령', `${Math.round(M.capture * 100)}%`],
      ['남은 부대', world.allies.filter((a) => a.alive).length + (world.player.alive ? 1 : 0)],
      ['가진 스크랩', world.scrap],
    ];
    el.resStats.innerHTML = '';
    for (const [key, v] of rows) {
      const row = document.createElement('div');
      row.innerHTML = '<span></span><b></b>';
      row.firstChild.textContent = key; row.lastChild.textContent = v;
      el.resStats.appendChild(row);
    }
    const next = R.won && M.n < MISSION_COUNT;
    el.resNext.style.display = next ? '' : 'none';
    if (next) el.resNext.textContent = `다음 미션 ${M.n + 1} 「${missionDef(M.n + 1).name}」`;
    el.again.className = next ? 'sec' : 'big';
    el.again.textContent = R.won ? '미션 선택 · 정비소' : '다시 도전 (미션 선택 · 정비소)';
    el.result.classList.add('show');
  }

  return {
    openDeploy() { depOpen = true; el.deploy.classList.add('show'); refresh(); },
    closeDeploy() { depOpen = false; el.deploy.classList.remove('show'); },
    refresh, onEvent, showResult, say,
    get deployOpen() { return depOpen; },
  };
}
