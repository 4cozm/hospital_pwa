'use strict';
/* ================= 설정값 (병동 구조) =================
   1201~1219 → "1호~19호"로 호출. 앞 12는 생략.
   1~11호 일반(4인), 12~18호 특실(1인), 19호 특실이지만 2인실. */
const ROOMS = Array.from({ length: 19 }, (_, i) => {
  const no = i + 1;
  return { no, code: 1200 + no, vip: no >= 12, cap: no <= 11 ? 4 : no === 19 ? 2 : 1 };
});
const roomOf = no => ROOMS.find(r => r.no === Number(no));
/* 이동수단 (표시 순서: 혼자, 워커, 베드, 휠체어). escort=true 이면 모시러 가야 해서 이송→복귀 2단계, 혼자만 확인 1단계 */
const MOB = {
  walk:   { label: '혼자',   escort: false },
  walker: { label: '워커',   escort: true },     // 보조가 필요해서 모시러 간다
  bed:    { label: '베드',   escort: true },
  wheel:  { label: '휠체어', escort: true },
};
const KEY = 'ward-schedule-v1';
const ICS_ALARM_MIN = 10;      // 캘린더로 내보낸 일정의 알람: 시작 10분 전

/* ================= 저장소 (localStorage 전용) ================= */
function uid() { return Math.random().toString(36).slice(2, 10); }
let db = load();
function load() {
  try {
    const d = JSON.parse(localStorage.getItem(KEY));
    if (d && d.patients && d.entries) return migrate({ status: {}, stamps: {}, settings: { lead: 10 }, cats: [], surgeries: [], ...d });
  } catch (e) {}
  return { patients: [], entries: [], status: {}, stamps: {}, settings: { lead: 10 }, cats: [], surgeries: [] };
}
/* v1 → v2: 이동방식은 환자가 아니라 일정(entry)의 속성, 치료는 카테고리(cats) 참조 */
function migrate(d) {
  d.cats = sortCats(d.cats || []);                 // 기존 저장 데이터도 불러올 때 한 번 정렬
  d.surgeries = d.surgeries || [];
  d.stamps = d.stamps || {};                       // 이송/복귀 시각 기록 { 'id|날짜': {out, back} }
  d.surgeries.forEach(x => { x.dur = x.dur || 60; delete x.mob; });   // 예상 수술 소요시간(분). 수술의 이동 방식은 직전에 정해지므로 저장하지 않음
  d.settings = d.settings || { lead: 10 };
  const P = id => d.patients.find(p => p.id === id);
  for (const e of d.entries) {
    if (!e.mob) e.mob = P(e.pid)?.mob || 'walk';
    if (!e.tid && !Array.isArray(e.tids)) {
      const label = (e.tx || '').trim() || '미지정';
      let c = d.cats.find(c => c.label === label);
      if (!c) d.cats.push(c = { id: uid(), label, memo: '' });
      e.tid = c.id;
    }
    delete e.tx;
    if (!Array.isArray(e.tids)) e.tids = e.tid ? [e.tid] : [];   // v4: 일정 하나에 시술 여러 개
    delete e.tid;
    delete e.daily;                       // v5: 매일 반복 기능 제거
  }
  d.patients.forEach(p => delete p.mob);
  for (const p of d.patients) {           // v3: 병실 내 자리 번호(bed). 없으면 빈 번호부터 순서대로
    if (p.bed) continue;
    const used = new Set(d.patients.filter(x => x.room === p.room && x.bed).map(x => x.bed));
    let b = 1; while (used.has(b)) b++;
    p.bed = b;
  }
  return d;
}
/* 시술 목록은 저장할 때마다(추가·수정·삭제·가져오기) 이름 오름차순으로 정렬해 둔다 → 설정·치료일정 선택 등 모든 곳이 같은 순서 */
function sortCats(cats) { return cats.sort((a, b) => a.label.localeCompare(b.label, 'ko', { numeric: true })); }   // 함수 선언: load()가 먼저 호출되므로 호이스팅 필요
function save() {
  sortCats(db.cats);
  try { db.savedAt = Date.now(); localStorage.setItem(KEY, JSON.stringify(db)); }
  catch (e) { toast('저장 실패', '브라우저 저장공간이 가득 찼거나 차단되었습니다'); }
}

/* ================= 저장 상태 / 백업 ================= */
const fmtTs = ts => { if (!ts) return '없음'; const d = new Date(ts); return `${d.getMonth() + 1}/${d.getDate()} ${pad(d.getHours())}:${pad(d.getMinutes())}`; };
function storageInfo() {
  let chars = 0; try { chars = (localStorage.getItem(KEY) || '').length; } catch (e) {}
  const kb = chars / 1024;
  return { kb, text: kb < 1024 ? `${kb.toFixed(1)}KB` : `${(kb / 1024).toFixed(2)}MB`, pct: (chars / 5e6 * 100) };   // localStorage 한도 약 5M자 (브라우저별 상이)
}
async function persistState() {
  if (!navigator.storage?.persisted) return 'unsupported';
  try { return (await navigator.storage.persisted()) ? 'granted' : 'default'; } catch (e) { return 'unsupported'; }
}

/* ================= 유틸 ================= */
const $ = s => document.querySelector(s);
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const pad = n => String(n).padStart(2, '0');
const ymd = d => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const todayStr = () => ymd(new Date());
const nowMin = () => { const d = new Date(); return d.getHours() * 60 + d.getMinutes(); };
const tmin = t => { const [h, m] = t.split(':').map(Number); return h * 60 + m; };
const addDays = (s, n) => { const d = new Date(s + 'T00:00:00'); d.setDate(d.getDate() + n); return ymd(d); };
const fmtDate = s => {
  const d = new Date(s + 'T00:00:00');
  return `${d.getMonth() + 1}/${d.getDate()} (${'일월화수목금토'[d.getDay()]})`;
};
const patient = id => db.patients.find(p => p.id === id);
const patientAt = (room, bed, exceptId) => db.patients.find(p => p.room === room && p.bed === bed && p.id !== exceptId);
const bedLabel = p => (roomOf(p.room)?.cap > 1 && p.bed ? `${p.bed}번` : '');
const mobOf = e => (MOB[e.mob] ? e.mob : 'walk');
const isSx = e => e.kind === 'sx';
const catsOf = e => isSx(e) ? [] : (e.tids || []).map(id => db.cats.find(c => c.id === id)).filter(Boolean);
const txLabel = e => isSx(e) ? `수술 ${e.name}` : (catsOf(e).map(c => c.label).join(' + ') || '(치료 미지정)');
const memoOf = e => isSx(e) ? e.memo : catsOf(e).filter(c => c.memo).map(c => catsOf(e).length > 1 ? `${c.label}: ${c.memo}` : c.memo).join('\n');
/* 시술마다 필 하나. 눌러서 그 시술의 장소 메모 확인 */
const txPill = (e, tag = 'button') => {
  const attr = (extra = '') => tag === 'button' ? `data-act="pill" data-id="${e.id}" ${extra}` : '';
  const one = (label, memo, cls, extra) => `<${tag} class="pill ${cls}" ${attr(extra)}>${esc(label)}${memo ? ' <i>ⓘ</i>' : ''}</${tag}>`;
  if (isSx(e)) return `<span class="pills">${one(txLabel(e), e.memo, 'sx', '')}</span>`;
  const cs = catsOf(e);
  return `<span class="pills">${cs.map(c => one(c.label, c.memo, '', `data-cid="${c.id}"`)).join('') || '<span class="note">(시술 미지정)</span>'}</span>`;
};
const findItem = id => db.entries.find(e => e.id === id) || db.surgeries.find(e => e.id === id);

let tab = 'today';
let date = todayStr();       // 오늘 탭이 보는 날짜
let sxDate = todayStr();     // 수술일정 탭이 보는 날짜 (오늘 탭과 분리: 수술일정에서 다른 날을 봐도 오늘 탭은 그대로)

/* 해당 날짜의 치료 일정 */
function entriesOn(d) {
  return db.entries
    .filter(e => patient(e.pid) && e.date === d)
    .sort((a, b) => tmin(a.time) - tmin(b.time) || roomNo(a) - roomNo(b));
}
/* 오늘 화면용: 치료 + 수술을 시간순으로 합친 목록 */
function itemsOn(d) {
  return [...entriesOn(d), ...surgeriesOn(d)].sort((a, b) => tmin(a.time) - tmin(b.time) || roomNo(a) - roomNo(b));
}
const surgeriesOn = d => db.surgeries.filter(s => patient(s.pid) && s.date === d).sort((a, b) => tmin(a.time) - tmin(b.time));
const roomNo = e => patient(e.pid)?.room ?? 99;
const fmtDur = n => n >= 60 ? `${Math.floor(n / 60)}시간${n % 60 ? ' ' + n % 60 + '분' : ''}` : `${n}분`;
const hhmm = ts => { const x = new Date(ts); return `${pad(x.getHours())}:${pad(x.getMinutes())}`; };
/* 이송→복귀 2단계 대상: 휠체어/베드 환자, 그리고 수술은 이동 방식과 상관없이 항상 */
const isEscort = e => isSx(e) || MOB[mobOf(e)].escort;     // 모시러 가는 항목: 이송 → 복귀 요청 → 복귀 완료 (혼자는 확인 1단계)
const stKey = (e, d) => `${e.id}|${d}`;
const stampOf = (e, d) => db.stamps[stKey(e, d)];
function setStamp(e, d, patch) { const k = stKey(e, d); if (patch) db.stamps[k] = { ...(db.stamps[k] || {}), ...patch }; else delete db.stamps[k]; }
/* 하루가 지난 기록은 자연스럽게 사라지도록 삭제 (환자/병실 배정은 유지) */
/* 하루마다 일정이 새로 시작: 자정이 지나면 어제까지의 치료/수술 일정과 이송 기록은 상태와 관계없이 모두 삭제
   (환자와 병실 배정은 유지, 오늘 이후 날짜로 미리 잡아 둔 수술 일정도 유지) */
function purgeOld() {
  const t = todayStr(), size = () => db.entries.length + db.surgeries.length + Object.keys(db.status).length + Object.keys(db.stamps).length;
  const before = size();
  db.entries = db.entries.filter(e => e.date >= t);
  db.surgeries = db.surgeries.filter(x => x.date >= t);
  for (const k of Object.keys(db.status)) if (k.split('|')[1] < t) delete db.status[k];
  for (const k of Object.keys(db.stamps)) if (k.split('|')[1] < t) delete db.stamps[k];
  const moved = date < t || sxDate < t;                 // 앱을 켜 둔 채 자정이 지나 화면이 어제 날짜에 머문 경우
  if (date < t) date = t;
  if (sxDate < t) sxDate = t;
  if (size() === before) return moved;
  save(); return true;
}
/* 상태 → 테두리 색: 시간 전=무색, 이송 완료=초록, 복귀 요청=주황, 이송이 늦음(시간이 지났는데 아직 이송 전)=빨강, 완료=흐림 */
const isLate = (e, d = date) => d === todayStr() && stOf(e, d) === 0 && tmin(e.time) < nowMin();
const stOf = (e, d) => db.status[stKey(e, d)] || 0;   // 0 대기 → 4 이송 요청 받음(이송 중) → 1 이송 완료 → 3 복귀 요청 받음 → 2 완료
const sameTids = (a, b) => a.length === b.length && a.every(x => b.includes(x));
const isAway = st => st === 4 || st === 1 || st === 3;   // 진행 중인 상태 (이송 중 / 이송 완료 / 복귀 요청 받음) → 되돌리기 가능
/* 일정이 지워지거나(삭제·퇴원·시술 삭제) 진행 기록이 무의미해질 때 그 일정의 상태·시각 기록을 함께 지운다 (고아 기록 방지) */
function forgetState(ids) {
  const s = new Set(ids);
  for (const k of Object.keys(db.status)) if (s.has(k.split('|')[0])) delete db.status[k];
  for (const k of Object.keys(db.stamps)) if (s.has(k.split('|')[0])) delete db.stamps[k];
}
/* 진행 중(이송 중·이송 완료·복귀 요청)인 일정의 환자나 이동 방식이 바뀌어 기록이 맞지 않게 되면 대기로 되돌린다.
   (예: 휠체어로 이송 중에 '혼자'로 바꾸면 혼자 환자가 이송 완료 상태로 남던 문제) */
function reconcileState(e, before) {
  const st = stOf(e, e.date || date);
  if (!isAway(st)) return false;
  if (e.pid === before.pid && (isSx(e) || isEscort(e))) return false;
  forgetState([e.id]); return true;
}
function setSt(e, d, v) { if (v) db.status[stKey(e, d)] = v; else delete db.status[stKey(e, d)]; save(); }

/* ================= 렌더 ================= */
function render() {
  purgeOld();                                            // 화면을 그리기 전에 항상 어제까지의 기록부터 정리
  document.querySelectorAll('#tabs button').forEach(b => b.classList.toggle('on', b.dataset.tab === tab));
  $('#fab').classList.toggle('hide', tab === 'settings' || tab === 'today');
  $('#fab').dataset.view = tab;                          // 추가 버튼 색도 탭 색을 따름 (치료=파랑, 수술=보라)
  $('#fab').setAttribute('aria-label', { tx: '치료 일정 추가', sx: '수술 일정 추가', rooms: '환자 추가' }[tab] || '추가');
  if (tab !== 'rooms') roomQuery = '';
  ({ today: renderToday, tx: renderTx, sx: renderSx, rooms: renderRooms, settings: renderSettings })[tab]();
}

/* 이동 방식: 색 대신 '모시러 가야 하나'만 구분 (모시러=진한 칩, 혼자=외곽선 칩) */
function mobBadge(k) { return `<span class="chip ${MOB[k].escort ? 'escort' : 'solo'}">${MOB[k].label}</span>`; }
/* 호수-자리번호 요약 표기: 5호 1번 → 5-1 (1인실은 호수만) */
const roomTag = p => (roomOf(p.room)?.cap > 1 && p.bed ? `${p.room}-${p.bed}` : String(p.room));
function roomBox(p) {
  return `<div class="room ${roomOf(p.room)?.vip ? 'vip' : ''}"><b>${roomTag(p)}</b></div>`;
}

function renderToday() {
  const isToday = date === todayStr();
  const list = itemsOn(date);
  const total = list.length;
  const done = list.filter(e => stOf(e, date) === 2).length;
  const cnt = v => list.filter(e => stOf(e, date) === v).length, carryN = cnt(4), outN = cnt(1), askN = cnt(3);   // 이송 중 / 이송 완료 / 복귀 요청 받음

  $('#top').innerHTML = `
    <div class="hrow">
      <h1>${isToday ? '오늘 ' : ''}${fmtDate(date)}</h1>
      <div class="datenav">
        <button data-act="day" data-n="-1" aria-label="전날" ${date <= todayStr() ? 'disabled' : ''}>‹</button>
        <button class="dl" data-act="day" data-n="0">오늘</button>
        <button data-act="day" data-n="1" aria-label="다음날">›</button>
      </div>
    </div>
    <div class="sum"><span>남은 <b>${total - done}</b></span><span>완료 <b>${done}</b></span><span>전체 <b>${total}</b></span>${carryN ? `<span class="hc">이송 중 <b>${carryN}</b></span>` : ''}${outN ? `<span>이송 완료 <b>${outN}</b></span>` : ''}${askN ? `<span>복귀 요청 받음 <b>${askN}</b></span>` : ''}</div>`;

  let html = '';
  const now = nowMin();

  if (!total) {
    html += `<div class="empty-msg">이 날짜에 일정이 없습니다.<br>
      <button class="btn pri" data-tab="tx">치료일정에서 입력하기</button>
      ${db.patients.length ? '' : '<br><button class="btn" data-act="demo">예시 데이터 불러오기</button>'}</div>`;
  } else {
    /* 현재 시각 줄: 완료 여부와 상관없이 "지금 이후 첫 시간대" 바로 위에 빨간 가로줄. 전부 지났으면 맨 아래, 전부 이후면 맨 위 */
    const isToday = date === todayStr(), nowHm = `${pad(Math.floor(now / 60))}:${pad(now % 60)}`;
    const nowLine = `<div class="nowline" role="separator" aria-label="현재 시각 ${nowHm}"></div>`;
    let placed = !isToday;
    for (const t of [...new Set(list.map(e => e.time))]) {
      if (!placed && tmin(t) >= now) { html += nowLine; placed = true; }
      const g = list.filter(e => e.time === t);
      const late = g.some(e => isLate(e));
      html += `<section class="grp"><div class="gh ${late ? 'late' : ''}"><span class="gt">${t}</span>
        <span class="gc">${g.length}명${late ? ' · 지연' : ''}</span></div>${g.map(card).join('')}</section>`;
    }
    if (!placed) html += nowLine;
  }
  $('#view').innerHTML = html;
}

const advShort = (e, st) => (isEscort(e) ? { 0: '이송 요청 받음', 4: '이송 완료', 1: '복귀 요청 받음', 3: '복귀 완료' }[st] : '확인');
/* 이송 후 경과: 이송 완료를 누른 뒤 얼마나 지났는지, 복귀 요청 후에는 요청 후 경과도 (표시만, 경고 없음) */
function awayHtml(e) {
  const st = stOf(e, date);
  if (isSx(e) || !isAway(st)) return '';                       // 수술은 자체 타이머가 있음
  const s = stampOf(e, date); if (!s) return '';
  const mins = ts => Math.max(0, Math.floor((Date.now() - ts) / 60000));
  if (st === 4) return s.call ? `<div class="away">이송 요청 받은 지 <b>${fmtDur(mins(s.call))}</b></div>` : '';
  if (!s.out) return '';
  return `<div class="away">이송 후 <b>${fmtDur(mins(s.out))}</b> 경과${st === 3 && s.req ? ` · 복귀 요청 후 <b>${fmtDur(mins(s.req))}</b>` : ''}</div>`;
}
/* 수술: 이송 완료 시점부터 예상 소요시간을 세어 예상 종료 시각 표시 (지연되면 지연 시간 표시) */
function sxLine(e) {
  if (!isSx(e)) return '';
  const st = stOf(e, date), s = stampOf(e, date);
  if (st === 0) return `<div class="sxt">예상 소요 <b>${fmtDur(e.dur || 60)}</b></div>`;
  if (st === 4) return `<div class="sxt">${s && s.call ? `이송 요청 ${hhmm(s.call)} · ` : ''}예상 소요 <b>${fmtDur(e.dur || 60)}</b></div>`;
  if (!s) return '';
  if (st === 1) {
    const end = s.out + (e.dur || 60) * 60000, left = Math.ceil((end - Date.now()) / 60000);
    return `<div class="sxt">시작 ${hhmm(s.out)} · 예상 종료 <b>${hhmm(end)}</b> · <span class="${left < 0 ? 'over' : ''}">${left >= 0 ? `${fmtDur(left)} 남음` : `${fmtDur(-left)} 지연`}</span></div>`;
  }
  if (st === 3) return `<div class="sxt">시작 ${hhmm(s.out)}${s.req ? ` · 복귀 요청 ${hhmm(s.req)}` : ''}</div>`;
  return `<div class="sxt">이송 ${hhmm(s.out)}${s.req ? ` · 복귀 요청 ${hhmm(s.req)}` : ''}${s.back ? ` → 복귀 ${hhmm(s.back)}` : ''}</div>`;
}

/* 목적지: 어디로 가는지(시술/수술 + 장소 메모)를 누르지 않아도 바로 보이게 */
function destItems(e) {
  /* 수술 안내 메모는 아래 강조 줄(.tm)에 따로 표시하므로 여기서는 비움 */
  return isSx(e) ? [{ label: e.name, memo: '', cid: '' }] : catsOf(e).map(c => ({ label: c.label, memo: c.memo, cid: c.id }));
}
function destInline(e) {
  const it = destItems(e);
  if (!it.length) return '<span class="note">(시술 미지정)</span>';
  return it.map(i => `<button class="d" data-act="pill" data-id="${e.id}" data-cid="${i.cid}"><span class="ar">→</span><span class="dn">${esc(i.label)}</span>${i.memo ? `<span class="dm">${esc(i.memo.replace(/\s*\n\s*/g, ' · '))}</span>` : ''}</button>`).join('');
}

/* 수술 환자를 데려오기 전 X-Ray 재확인 (있다고 확인하면 카드에 X-Ray 칩 표시) */
function askXray(e) {
  const p = patient(e.pid);
  openSheet(`<h2>X-Ray 확인</h2>
    <p class="xrq"><b>${esc(roomTag(p))} ${esc(p.name)}</b> 님은 X-Ray가 있나요?</p>
    <p class="note">있다고 확인하면 카드에 <span class="chip xr">X-Ray</span> 칩이 표시됩니다.</p>
    <div class="xrbtns">
      <button class="xy" data-act="xrYes" data-id="${e.id}">X-Ray 있음</button>
      <button class="xn" data-act="xrNo" data-id="${e.id}">X-Ray 없음</button>
      <button class="xc" data-act="close">취소</button>
    </div>`);
}

/* 오늘 시간표의 한 줄 카드: 왼쪽 정보, 오른쪽 큰 버튼 하나 */
function card(e) {
  const p = patient(e.pid), st = stOf(e, date), sx = isSx(e);
  const note = esc(p.note || '');                       // 환자 메모(계속 유효) — 흐리게
  const memo = (e.memo || '').trim();                   // 일정 메모(그날의 특이사항) — 포스트잇처럼 강조
  if (st === 2) {                                       // 끝난 일정은 호수·이름·되돌리기만 남긴 한 줄로 접어 화면을 비움
    return `<article class="tc done compact"><div class="tb"><div class="t1"><b class="rt">${roomTag(p)}</b><span class="n">${esc(p.name)}</span></div></div>
      <div class="ta"><button class="mini" data-act="undo" data-id="${e.id}">되돌리기</button></div></article>`;
  }
  const side = `<button class="ab ${!isEscort(e) ? '' : st === 0 ? 'call' : st === 4 ? 'arr' : st === 1 ? 'req' : 'back'} ${advShort(e, st).length > 5 ? 'long' : ''}" data-act="adv" data-id="${e.id}">${advShort(e, st)}</button>${isAway(st) ? `<button class="mini" data-act="undo" data-id="${e.id}">되돌리기</button>` : ''}`;
  return `<article class="tc ${st === 4 ? 'carrying' : ''} ${st === 1 ? 'moving' : ''} ${st === 3 ? 'asking' : ''} ${isLate(e) ? 'late' : ''} ${st === 2 ? 'done' : ''}"${st === 3 || st === 4 ? ` style="--ph:-${Date.now() % 800}ms"` : ''}>
    <div class="tb">
      <div class="t1"><b class="rt">${roomTag(p)}</b><span class="n">${esc(p.name)}</span>${sx ? '<span class="chip sx">수술</span>' : mobBadge(mobOf(e))}${stampOf(e, date)?.xray ? '<span class="chip xr">X-Ray</span>' : ''}</div>
      <div class="t2">${destInline(e)}</div>
      ${memo ? `<div class="tm">${esc(memo)}</div>` : ''}
      ${note || awayHtml(e) || sxLine(e) ? `<div class="t3">${note}${awayHtml(e)}${sxLine(e)}</div>` : ''}
    </div>
    <div class="ta">${side}</div>
  </article>`;
}

let roomQuery = '';
/* 병실 검색: 입력할 때 화면을 다시 그리지 않고(포커스 유지) 결과 목록·카드 강조만 갱신 */
function applyRoomFilter() {
  const q = roomQuery.trim(), res = $('#rres'); if (!res) return;
  const hits = q ? db.patients.filter(p => patientMatch(p, q)).sort((a, b) => a.room - b.room || a.bed - b.bed) : [];
  const ids = new Set(hits.map(p => p.id));
  res.innerHTML = !q ? '' : hits.length
    ? `<div class="sec">검색 결과 ${hits.length}명 · 누르면 병실이 열립니다</div>` + hits.slice(0, 10).map(p =>
        `<button class="pl" data-act="room" data-no="${p.room}">${roomBox(p)}<div><div class="who"><span class="n">${esc(p.name)}</span></div>${p.note ? `<div class="note">${esc(p.note)}</div>` : ''}</div></button>`).join('')
    : '<div class="empty-msg" style="padding:14px">일치하는 환자가 없습니다</div>';
  document.querySelectorAll('#view .slot[data-pid]').forEach(el => el.classList.toggle('hit', ids.has(el.dataset.pid)));
  document.querySelectorAll('#view .rc').forEach(el => el.classList.toggle('dim', !!q && !el.querySelector('.slot.hit')));
}
function renderRooms() {
  $('#top').innerHTML = `<div class="hrow"><h1>병실 현황</h1></div>
    <div class="sum"><span>입원 <b>${db.patients.length}</b>명</span></div>
    <input id="rsearch" class="sbox" type="search" enterkeyhint="search" placeholder="이름 또는 호수 검색 (예: 김영, ㄱㅇㅅ, 5)" autocomplete="off" value="${esc(roomQuery)}">`;
  const card_ = r => {
    const slots = Array.from({ length: r.cap }, (_, i) => {
      const pa = patientAt(r.no, i + 1), bn = r.cap > 1 ? `<span class="bn">${i + 1}</span>` : '';
      return pa ? `<div class="slot" data-pid="${pa.id}">${bn}${esc(pa.name)}</div>` : `<div class="slot empty">${bn}빈 자리</div>`;
    }).join('');
    return `<button class="rc ${r.vip ? 'vip' : ''}" data-act="room" data-no="${r.no}">
      <div class="rh"><b>${r.no}호</b><span>${r.code} · ${r.vip ? '특실' : '일반'} ${r.cap}인</span></div>${slots}</button>`;
  };
  $('#view').innerHTML = `<div id="rres"></div><div class="sec">일반실 (1~11호)</div><div class="rgrid">${ROOMS.filter(r => !r.vip).map(card_).join('')}</div>
    <div class="sec">특실 (12~19호)</div><div class="rgrid">${ROOMS.filter(r => r.vip).map(card_).join('')}</div>`;
  const box = $('#rsearch');
  box.oninput = () => { roomQuery = box.value; applyRoomFilter(); };
  box.onkeydown = ev => { if (ev.key === 'Enter') { ev.preventDefault(); box.blur(); } };   // 키보드 닫기
  applyRoomFilter();
}

function dateHdr(title, sum, d = date) {
  $('#top').innerHTML = `<div class="hrow"><h1>${title} · ${fmtDate(d)}</h1>
    <div class="datenav"><button data-act="day" data-n="-1" aria-label="전날">‹</button>
    <button class="dl" data-act="day" data-n="0">오늘</button>
    <button data-act="day" data-n="1" aria-label="다음날">›</button></div></div>
    <div class="sum">${sum}</div>`;
}
/* 입력/편집용 목록 행 (체크 버튼 없음, 누르면 수정) */
function editRows(list, act) {
  let html = '';
  for (const t of [...new Set(list.map(e => e.time))]) {
    html += `<section class="grp"><div class="gh"><span class="gt">${t}</span><span class="gc">${list.filter(e => e.time === t).length}명</span></div>
      ${list.filter(e => e.time === t).map(e => {
        const p = patient(e.pid);
        return `<button class="pl row-edit" data-act="${act}" data-id="${e.id}">${roomBox(p)}
          <div><div class="who"><span class="n">${esc(p.name)}</span>${isSx(e) ? '' : mobBadge(mobOf(e))}</div>
          <div>${txPill(e, 'span')}${isSx(e) ? ` <span class="note">· 예상 소요 ${fmtDur(e.dur || 60)}</span>` : ''}</div>
          ${e.memo ? `<div class="note">${esc(e.memo)}</div>` : ''}</div></button>`;
      }).join('')}</section>`;
  }
  return html;
}
function renderTx() {
  const today = todayStr(), list = entriesOn(today);
  $('#top').innerHTML = `<div class="hrow"><h1>치료일정 · 오늘 ${fmtDate(today)}</h1><button class="btn" data-act="bulk" style="margin:0">일괄 입력</button></div>
    <div class="sum"><span>${list.length}건</span><span>＋ 버튼으로 추가 · 항목을 눌러 수정</span></div>`;
  $('#view').innerHTML = list.length ? editRows(list, 'editEntry')
    : `<div class="empty-msg">오늘 치료 일정이 없습니다.<br><button class="btn pri" data-act="addEntry">＋ 치료 일정 추가</button></div>`;
}
function renderSx() {
  const list = surgeriesOn(sxDate);
  const up = db.surgeries.filter(s => patient(s.pid) && s.date > sxDate).length;
  dateHdr('수술일정', `<span>${list.length}건</span>${up ? `<span>이후 예정 ${up}건</span>` : ''}`, sxDate);
  $('#view').innerHTML = list.length ? editRows(list, 'editEntry')
    : `<div class="empty-msg">이 날짜의 수술 일정이 없습니다.<br><button class="btn pri" data-act="addSx">＋ 수술 일정 추가</button></div>`;
}

function renderSettings() {
  $('#top').innerHTML = `<div class="hrow"><h1>설정</h1></div>`;
  const si = storageInfo();
  $('#view').innerHTML = `
  <div class="set"><h3>저장 상태</h3>
    <p>이 기기의 브라우저에만 저장됩니다. 서버로 전송되지 않습니다.</p>
    <p>마지막 저장 <b>${fmtTs(db.savedAt)}</b> · 사용 <b>${si.text}</b> <span class="note">(한도 약 5MB 중 ${si.pct < 0.1 ? '0.1% 미만' : si.pct.toFixed(1) + '%'})</span></p>
    <p>환자 <b>${db.patients.length}</b> · 치료 일정 <b>${db.entries.length}</b> · 수술 <b>${db.surgeries.length}</b> · 시술 <b>${db.cats.length}</b></p>
    <p>영구 저장 <b id="persistState">확인 중…</b></p>
    <button class="btn" data-act="persist">영구 저장 요청</button></div>
  <div class="set"><h3>치료 시술</h3>
    <p>치료일정에서는 여기에 등록한 시술만 선택할 수 있습니다. 시술 이름과 장소 메모를 미리 써두세요. 누르면 수정·삭제합니다.</p>
    ${db.cats.map(c => `<button class="pl" data-act="editCat" data-id="${c.id}"><div><div class="who"><span class="pill">${esc(c.label)}</span></div>
      <div class="note" style="margin-top:4px">${c.memo ? esc(c.memo) : '장소 메모 없음'}${(c.alias || []).length ? ` · 별칭: ${esc(c.alias.join(', '))}` : ''}</div></div></button>`).join('') || '<p class="note">아직 등록된 시술이 없습니다.</p>'}
    <button class="btn pri" data-act="addCat">＋ 시술 추가</button></div>
  <div class="set"><h3>폰 캘린더로 내보내기 (서버 없이 확실한 알람)</h3>
    <p>${fmtDate(date)} 일정을 .ics 파일로 받아 폰 캘린더에 넣으면 시작 ${ICS_ALARM_MIN}분 전에 OS가 알람을 울려줍니다. (앱이 꺼져 있어도 울립니다)</p>
    <button class="btn" data-act="ics">${fmtDate(date)} 일정 내보내기</button></div>
  <div class="set"><h3>백업</h3>
    <p>브라우저 데이터 삭제·기기 변경 시 사라지니 필요하면 백업하세요. 마지막 백업: <b>${db.settings.lastBackup ? fmtTs(db.settings.lastBackup) : '없음'}</b></p>
    <button class="btn" data-act="export">JSON 내보내기</button>
    <button class="btn" data-act="import">JSON 불러오기</button>
    <input type="file" id="file" accept="application/json" hidden></div>
  <div class="set"><h3>데이터</h3>
    <button class="btn" data-act="demo">예시 데이터 불러오기</button>
    <button class="btn danger" data-act="wipe">전체 삭제</button></div>
  <p class="note" style="text-align:center">환자 정보는 외부로 전송되지 않습니다 · 모든 데이터는 로컬 저장</p>`;
  persistState().then(v => { const el = $('#persistState'); if (el) el.textContent = { granted: '허용됨 (브라우저가 임의로 지우지 않음)', default: '아직 허용되지 않음 (홈 화면에 추가하면 허용될 수 있음)', unsupported: '이 브라우저는 미지원' }[v]; });
  $('#file').onchange = importFile;
}

/* ================= 시트(모달) ================= */
const sheet = $('#sheet');
/* 아이폰: 입력칸에 포커스하면 키보드가 가려지지 않게 Safari가 페이지를 스크롤하고, 키보드를 닫아도 되돌리지 않는다.
   시트를 열 때 스크롤 위치를 기억했다가 닫힐 때(저장·취소·바깥 탭·ESC 모두) 그 위치로 복원한다. */
let sheetY = null;
function openSheet(html) { sheet.innerHTML = `<div class="sh">${html}</div>`; if (!sheet.open) { sheetY = window.scrollY; sheet.showModal(); } }
sheet.addEventListener('close', () => {
  const y = sheetY; sheetY = null; if (y === null) return;
  const back = () => { if (!sheet.open && Math.abs(window.scrollY - y) > 1) window.scrollTo(0, y); };
  back(); requestAnimationFrame(back); setTimeout(back, 350);   // 키보드가 내려가는 애니메이션 뒤에 한 번 더
});
function closeSheet() { if (sheet.open) sheet.close(); }
sheet.addEventListener('click', e => { if (e.target === sheet) closeSheet(); });

function roomOptions(sel) {
  const opts = ROOMS.map(r => {
    const n = db.patients.filter(p => p.room === r.no).length;
    const full = n >= r.cap && r.no !== sel;
    return `<option value="${r.no}" ${sel === r.no ? 'selected' : ''} ${full ? 'disabled' : ''}>${r.no}호 ${n}/${r.cap}${r.vip ? ' 특실' : ''}${full ? ' (만실)' : ''}</option>`;
  }).join('');
  return (sel ? '' : '<option value="">병실을 선택하세요</option>') + opts;
}
/* 자리 번호: 사용 중인 자리는 누가 쓰는지 보여주되 선택 불가 */
function bedOptions(room, selfId, sel) {
  const r = roomOf(room);
  if (!r) return '<select name="bed" disabled><option>병실을 먼저 선택하세요</option></select>';
  if (r.cap === 1) return '<input type="hidden" name="bed" value="1"><div class="note">1인실</div>';
  const opts = Array.from({ length: r.cap }, (_, i) => {
    const b = i + 1, o = patientAt(room, b, selfId);
    return `<option value="${b}" ${sel === b ? 'selected' : ''} ${o ? 'disabled' : ''}>${b}번${o ? ` — ${esc(o.name)} (사용 중)` : ''}</option>`;
  }).join('');
  return `<select name="bed" required>${sel ? '' : '<option value="">자리 번호를 선택하세요</option>'}${opts}</select>`;
}

function patientForm(p, presetRoom, presetBed) {
  const isNew = !p;
  p = p || { name: '', room: presetRoom || null, bed: presetBed || null, note: '' };
  openSheet(`<h2>${isNew ? '환자 추가' : '환자 수정'}</h2>
  <form id="pf">
    <div class="f"><label>이름</label><input name="name" value="${esc(p.name)}" required autocomplete="off"></div>
    <div class="row">
      <div class="f"><label>병실</label><select name="room" required>${roomOptions(p.room)}</select></div>
      <div class="f"><label>자리 번호</label><div id="bedwrap">${bedOptions(p.room, p.id, p.bed)}</div></div>
    </div>
    <div class="f"><label>메모 (선택)</label><input name="note" value="${esc(p.note)}" placeholder="예: 왼쪽 어깨 주의, 보호자 동행" autocomplete="off"></div>
    <div class="acts">
      ${isNew ? '' : '<button type="button" class="danger" data-act="delPatient">퇴원</button>'}
      <button type="button" data-act="close">취소</button>
      <button class="pri">저장</button></div>
  </form>`);
  $('#pf [name=room]').onchange = ev => {    // 병실을 바꾸면 자리 번호를 다시 고르게 함
    const room = Number(ev.target.value) || null;
    $('#bedwrap').innerHTML = bedOptions(room, p.id, room === p.room ? p.bed : null);
  };
  $('#pf').onsubmit = ev => {
    ev.preventDefault();
    const f = new FormData(ev.target);
    const room = Number(f.get('room')), bed = Number(f.get('bed'));
    if (!roomOf(room) || !bed) return toast('병실과 자리 번호를 선택하세요', '');
    const other = patientAt(room, bed, p.id);
    if (other) return toast(`${room}호 ${bed}번은 ${other.name} 님이 사용 중입니다`, '');
    const data = { name: f.get('name').trim(), room, bed, note: f.get('note').trim() };
    if (isNew) db.patients.push({ id: uid(), ...data }); else Object.assign(p, data);
    save(); closeSheet(); render();
  };
  sheet.dataset.pid = p.id || '';
}

function noPatientSheet() {
  openSheet(`<h2>등록된 환자가 없습니다</h2>
    <p class="note">일정은 병실에 등록된 환자에게만 추가할 수 있습니다. 병실 탭에서 환자를 먼저 배정하세요.</p>
    <div class="acts"><button data-act="close">닫기</button><button class="pri" data-act="goRooms">병실로 이동</button></div>`);
}
/* 환자 선택: 호수 → 그 병실의 환자 (기본값 없음, 목록이 길어지지 않게 2단계) */
function patientOptions(room, sel) {
  if (!room) return '<select name="pid" disabled><option>호수 먼저</option></select>';
  const ps = db.patients.filter(p => p.room === room).sort((a, b) => a.bed - b.bed);
  const auto = ps.length === 1 && roomOf(room).cap === 1;     // 1인실은 환자가 한 명뿐이라 자동 선택
  return `<select name="pid" required>${sel || auto ? '' : '<option value="">환자 선택</option>'}${ps.map(p =>
    `<option value="${p.id}" ${p.id === sel || auto ? 'selected' : ''}>${bedLabel(p) ? bedLabel(p) + ' ' : ''}${esc(p.name)}</option>`).join('')}</select>`;
}
/* 이름 검색: 부분 일치 또는 초성 (예: '김영', 'ㄱㅇㅅ') */
const CHO = 'ㄱㄲㄴㄷㄸㄹㅁㅂㅃㅅㅆㅇㅈㅉㅊㅋㅌㅍㅎ';
const choOf = str => [...str].map(ch => { const c = ch.charCodeAt(0) - 0xAC00; return c >= 0 && c < 11172 ? CHO[Math.floor(c / 588)] : ch; }).join('');
/* 검색: 숫자만(또는 '5호', '1205') 입력하면 그 호수 환자 전원, 그 외는 이름 일부/초성 */
const patientMatch = (p, q) => {
  q = q.trim().toLowerCase(); if (!q) return false;
  if (/^\d+호?$/.test(q)) { const n = q.replace('호', ''); return n === String(p.room) || n === String(1200 + p.room); }
  return p.name.toLowerCase().includes(q) || choOf(p.name).includes(q);
};
function pickerHtml(selPid) {
  const room = patient(selPid)?.room || null;
  const rooms = ROOMS.filter(r => db.patients.some(p => p.room === r.no));
  return `<div class="f"><label>환자 검색 (이름 · 호수)</label>
    <input id="psearch" type="search" enterkeyhint="search" placeholder="이름 또는 호수 (예: 김영, ㄱㅇㅅ, 5)" autocomplete="off">
    <div id="presults" class="presults"></div></div>
  <div class="row">
    <div class="f"><label>호수</label><select name="room" required>${room ? '' : '<option value="">호수 선택</option>'}${rooms.map(r =>
      `<option value="${r.no}" ${r.no === room ? 'selected' : ''}>${r.no}호 (${db.patients.filter(p => p.room === r.no).length}명)</option>`).join('')}</select></div>
    <div class="f"><label>환자</label><div id="ppwrap">${patientOptions(room, selPid)}</div></div></div>`;
}
function bindPicker(onPick) {
  const bindPid = () => { const s = $('#sheet [name=pid]'); if (s) s.onchange = () => s.value && onPick?.(s.value); };
  // --- 이름 검색: 결과를 눌러 선택 (입력만으로 자동 선택하지 않음)
  const box = $('#psearch'), res = $('#presults');
  const choose = pid => {
    const p = patient(pid); if (!p) return;
    $('#sheet [name=room]').value = String(p.room);
    $('#ppwrap').innerHTML = patientOptions(p.room, pid); bindPid();
    box.value = ''; res.innerHTML = ''; onPick?.(pid);
  };
  const find = () => db.patients.filter(p => patientMatch(p, box.value)).sort((a, b) => a.room - b.room || a.bed - b.bed);
  box.oninput = () => {
    const hits = find();
    res.innerHTML = !box.value.trim() ? '' : hits.length
      ? hits.slice(0, 8).map(p => `<button type="button" class="pr" data-pid="${p.id}">${p.room}호 ${bedLabel(p) ? bedLabel(p) + ' ' : ''}${esc(p.name)}</button>`).join('')
      : '<span class="note">일치하는 환자가 없습니다</span>';
  };
  box.onkeydown = ev => {            // Enter로 폼이 저장되지 않게. 결과가 한 명뿐이면 그 환자 선택
    if (ev.key !== 'Enter') return;
    ev.preventDefault(); const hits = find(); if (hits.length === 1) choose(hits[0].id);
  };
  res.onclick = ev => { const b = ev.target.closest('.pr'); if (b) choose(b.dataset.pid); };
  $('#sheet [name=room]').onchange = ev => {
    $('#ppwrap').innerHTML = patientOptions(Number(ev.target.value) || null, null);
    bindPid();
    const s = $('#sheet [name=pid]'); if (s && s.value) onPick?.(s.value);   // 1인실 자동 선택 시
  };
  bindPid();
}
function noCatSheet() {
  openSheet(`<h2>등록된 치료 시술이 없습니다</h2>
    <p class="note">치료 일정은 설정에 등록한 시술만 선택할 수 있습니다. 설정에서 시술 이름과 장소 메모를 먼저 등록하세요.</p>
    <div class="acts"><button data-act="close">닫기</button><button class="pri" data-act="goSettings">설정으로 이동</button></div>`);
}
function lastMob(pid) {
  const l = db.entries.filter(x => x.pid === pid).pop();
  return l ? mobOf(l) : 'walk';
}
let txSel = [];
function renderTxPicker() {
  const chips = $('#txchips'), pick = $('#txpick'); if (!chips || !pick) return;
  chips.innerHTML = txSel.map(id => `<span class="pill">${esc(db.cats.find(c => c.id === id).label)} <button type="button" class="x" data-act="rmTx" data-cid="${id}" aria-label="제거">×</button></span>`).join('');
  const rest = db.cats.filter(c => !txSel.includes(c.id));
  pick.innerHTML = `<option value="">${rest.length ? (txSel.length ? '＋ 시술 더 추가' : '시술을 선택하세요') : '모든 시술이 선택됨'}</option>` + rest.map(c => `<option value="${c.id}">${esc(c.label)}</option>`).join('');
  pick.disabled = !rest.length;
}
function entryForm(e, presetPid) {
  if (!db.patients.length) return noPatientSheet();
  if (!db.cats.length) return noCatSheet();
  const isNew = !e;
  txSel = [];                                           // 선택 중인 시술은 폼을 열 때마다 비운 뒤 시작 (새 일정은 항상 빈 상태)
  e = e || { pid: presetPid || '', time: currentTime(), tids: [], mob: presetPid ? lastMob(presetPid) : 'walk', memo: '' };
  openSheet(`<h2>${isNew ? `치료 일정 추가 · 오늘 ${fmtDate(todayStr())}` : '치료 일정 수정'}</h2>
  <form id="ef">
    ${pickerHtml(e.pid)}
    <div class="f"><label>시간</label><input type="time" name="time" value="${e.time}" required></div>
    <div class="f"><label>이동 방식</label><div class="seg">
      ${Object.entries(MOB).map(([k, v]) => `<label><input type="radio" name="mob" value="${k}" ${mobOf(e) === k ? 'checked' : ''}><span class="${k}">${v.label}</span></label>`).join('')}
    </div></div>
    <div class="f"><label>치료 시술 (같은 시간에 여러 개 선택 가능)</label>
      <div id="txchips" class="pills"></div>
      <select id="txpick"></select></div>
    <div class="f"><label>일정 메모 (선택)</label><input name="memo" value="${esc(e.memo)}" autocomplete="off"></div>
    <div class="acts">
      ${isNew ? '' : '<button type="button" class="danger" data-act="delEntry">삭제</button>'}
      <button type="button" data-act="close">취소</button>
      <button class="pri">저장</button></div>
  </form>`);
  sheet.dataset.eid = e.id || '';
  txSel = (e.tids || []).filter(id => db.cats.some(c => c.id === id));
  renderTxPicker();
  $('#txpick').onchange = ev => { if (ev.target.value) { txSel.push(ev.target.value); renderTxPicker(); } };
  bindPicker(isNew ? pid => {   // 환자를 고르면 그 환자의 지난 이동 방식을 기본값으로
    const r = $(`#ef [name=mob][value=${lastMob(pid)}]`); if (r) r.checked = true;
  } : null);
  $('#ef').onsubmit = ev => {
    ev.preventDefault();
    const f = new FormData(ev.target);
    if (!patient(f.get('pid'))) return toast('병실에 등록된 환자를 선택하세요', '');
    if (!txSel.length) return toast('치료 시술을 하나 이상 선택하세요', '');
    const data = { pid: f.get('pid'), time: f.get('time'), tids: [...txSel], mob: f.get('mob'), memo: f.get('memo').trim() };
    const same = db.entries.find(x => x !== e && x.date === todayStr() && x.pid === data.pid && x.time === data.time && sameTids(x.tids, data.tids));
    if (same) return toast('같은 시간에 같은 치료가 이미 있습니다', '시간이나 시술을 바꾸거나, 기존 일정을 수정하세요');
    let reset = false;
    if (isNew) db.entries.push({ id: uid(), date: todayStr(), ...data });   // 날짜는 항상 오늘
    else { const before = { pid: e.pid }; Object.assign(e, data); reset = reconcileState(e, before); }
    save(); closeSheet(); render();
    if (reset) toast('이송 진행 상태를 초기화했습니다', '환자 또는 이동 방식이 바뀌어 대기 상태로 되돌렸습니다');
  };
}
function catForm(c) {
  const isNew = !c;
  c = c || { label: '', memo: '' };
  openSheet(`<h2>${isNew ? '치료 시술 추가' : '치료 시술 수정'}</h2>
  <form id="cf">
    <div class="f"><label>시술 이름 (일정에 필로 표시)</label><input name="label" value="${esc(c.label)}" required autocomplete="off" placeholder="예: 3층 PT"></div>
    <div class="f"><label>장소 메모 (필을 누르면 표시)</label><textarea name="memo" rows="3" placeholder="예: 3층 쭉 들어가서 좌측">${esc(c.memo)}</textarea></div>
    <div class="f"><label>별칭 (선택 · 일괄 입력에서 같은 시술로 인식, 쉼표로 구분)</label><input name="alias" value="${esc((c.alias || []).join(', '))}" autocomplete="off" placeholder="예: PT, 피티"></div>
    <div class="acts">
      ${isNew ? '' : '<button type="button" class="danger" data-act="delCat">삭제</button>'}
      <button type="button" data-act="close">취소</button>
      <button class="pri">저장</button></div>
  </form>`);
  sheet.dataset.cid = c.id || '';
  $('#cf').onsubmit = ev => {
    ev.preventDefault();
    const f = new FormData(ev.target), data = { label: f.get('label').trim(), memo: f.get('memo').trim(), alias: [...new Set(f.get('alias').split(/[,，、]/).map(x => x.trim()).filter(Boolean))] };
    if (isNew) db.cats.push({ id: uid(), ...data }); else Object.assign(c, data);
    save(); closeSheet(); render();
  };
}
function sxForm(e, presetPid) {
  if (!db.patients.length) return noPatientSheet();
  const isNew = !e;
  e = e || { kind: 'sx', pid: presetPid || '', date: sxDate, time: '08:00', name: '', dur: 60, memo: '' };
  openSheet(`<h2>${isNew ? '수술 일정 추가' : '수술 일정 수정'}</h2>
  <form id="sf">
    ${pickerHtml(e.pid)}
    <div class="row">
      <div class="f"><label>날짜</label><input type="date" name="date" value="${e.date}" required></div>
      <div class="f"><label>시간</label><input type="time" name="time" value="${e.time}" required></div>
    </div>
    <div class="f"><label>수술명</label><input name="name" value="${esc(e.name)}" required autocomplete="off" placeholder="예: 무릎 인공관절"></div>
    <div class="f"><label>예상 수술 소요시간 (이송 완료 시점부터 계산)</label>
      <select name="dur" required>${[30, 60, 90, 120, 150, 180, 210, 240, 300, 360, 480].map(n => `<option value="${n}" ${(e.dur || 60) === n ? 'selected' : ''}>${fmtDur(n)}</option>`).join('')}</select></div>
    <div class="f"><label>안내 메모 (필을 누르면 표시)</label><textarea name="memo" rows="3" placeholder="예: 금식, 수술실 3번, 보호자 동행">${esc(e.memo)}</textarea></div>
    <div class="acts">
      ${isNew ? '' : '<button type="button" class="danger" data-act="delSx">삭제</button>'}
      <button type="button" data-act="close">취소</button>
      <button class="pri">저장</button></div>
  </form>`);
  sheet.dataset.eid = e.id || '';
  bindPicker(null);
  $('#sf').onsubmit = ev => {
    ev.preventDefault();
    const f = new FormData(ev.target);
    if (!patient(f.get('pid'))) return toast('병실에 등록된 환자를 선택하세요', '');
    const data = { kind: 'sx', pid: f.get('pid'), date: f.get('date'), time: f.get('time'), name: f.get('name').trim(), dur: Number(f.get('dur')) || 60, memo: f.get('memo').trim() };
    let reset = false;
    if (isNew) db.surgeries.push({ id: uid(), ...data });
    else {                                               // 진행 기록은 (일정, 날짜)에 묶여 있으므로 날짜나 환자가 바뀌면 대기로 되돌림
      reset = (e.date !== data.date || e.pid !== data.pid) && Object.keys(db.status).some(k => k.split('|')[0] === e.id);
      if (e.date !== data.date || e.pid !== data.pid) forgetState([e.id]);
      Object.assign(e, data);
    }
    sxDate = data.date; save(); closeSheet(); render();
    if (reset) toast('이송 진행 상태를 초기화했습니다', '날짜 또는 환자가 바뀌어 대기 상태로 되돌렸습니다');
  };
}
function pillSheet(e, cid) {
  const c = isSx(e) ? null : db.cats.find(x => x.id === cid) || catsOf(e)[0];
  const title = isSx(e) ? txLabel(e) : (c?.label || '(시술 없음)'), memo = isSx(e) ? e.memo : c?.memo;
  const others = isSx(e) ? [] : catsOf(e).filter(x => x !== c);
  /* 오늘 탭에서 자주 하는 일은 장소 메모(설정에서 관리)가 아니라 그날의 일정 메모 수정 → 여기서 바로 고친다.
     수술은 장소 메모가 따로 없고 안내 메모(e.memo) 하나뿐이라 그 입력칸만 보여 준다. */
  openSheet(`<h2>${esc(title)}</h2>
    ${isSx(e) ? '' : memo ? `<p style="font-size:20px;line-height:1.5;margin:0 0 8px;white-space:pre-wrap">${esc(memo)}</p>` : `<p class="note">장소 메모가 없습니다. 설정의 치료 시술에서 추가할 수 있습니다.</p>`}
    ${others.length ? `<p class="note">같은 일정의 다른 시술: ${others.map(x => esc(x.label)).join(', ')}</p>` : ''}
    <form id="mf">
      <div class="f"><label>${isSx(e) ? '안내 메모' : '일정 메모 (오늘 특이사항)'}</label><input name="memo" value="${esc(e.memo || '')}" autocomplete="off" enterkeyhint="done"></div>
      <div class="acts"><button type="button" data-act="close">닫기</button><button class="pri">저장</button></div>
    </form>`);
  $('#mf').onsubmit = ev => {
    ev.preventDefault();
    e.memo = new FormData(ev.target).get('memo').trim();
    save(); closeSheet(); render();
  };
}
function currentTime() { // 입력 기본값: 지금 시각 (HH:MM, 24시간)
  const d = new Date();
  return `${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

function roomSheet(no) {
  const r = roomOf(no);
  const rows = Array.from({ length: r.cap }, (_, i) => {
    const b = i + 1, p = patientAt(no, b), bn = r.cap > 1 ? `<span class="bn">${b}</span>` : '';
    return p
      ? `<button class="pl" data-act="editPatient" data-id="${p.id}">${bn}<div><div class="who"><span class="n">${esc(p.name)}</span></div>${p.note ? `<div class="note">${esc(p.note)}</div>` : ''}</div></button>`
      : `<button class="pl emptyslot" data-act="addPatientTo" data-no="${no}" data-bed="${b}">${bn}<span class="note">＋ ${r.cap > 1 ? b + '번 자리에 ' : ''}환자 배정</span></button>`;
  }).join('');
  openSheet(`<h2>${no}호 <small style="font-weight:500;color:var(--sub)">${r.code} · ${r.vip ? '특실' : '일반'} ${r.cap}인</small></h2>
    ${rows}<div class="acts"><button data-act="close">닫기</button></div>`);
}

/* ================= 액션 ================= */
document.addEventListener('click', ev => {
  const t = ev.target.closest('[data-tab],[data-act]');
  if (!t) return;
  if (t.dataset.tab) {
    tab = t.dataset.tab;
    if (tab === 'today') date = todayStr();      // 오늘 탭에 들어오면 항상 오늘부터
    if (tab === 'sx') sxDate = todayStr();
    render(); scrollTo(0, 0); return;
  }
  const id = t.dataset.id, act = t.dataset.act;
  const entry = () => findItem(id);
  switch (act) {
    case 'day': {
      const n = Number(t.dataset.n), move = d => (n === 0 ? todayStr() : addDays(d, n));
      if (tab === 'sx') sxDate = move(sxDate); else date = move(date);
      render(); break;
    }
    case 'addEntry': entryForm(); break;
    case 'addPatient': patientForm(); break;
    case 'addPatientTo': patientForm(null, Number(t.dataset.no), Number(t.dataset.bed) || 1); break;
    case 'editPatient': patientForm(patient(id)); break;
    case 'editEntry': { const x = entry(); isSx(x) ? sxForm(x) : entryForm(x); break; }
    case 'addSx': sxForm(); break;
    case 'delSx': {
      const eid = sheet.dataset.eid;
      if (confirm('이 수술 일정을 삭제할까요?')) { db.surgeries = db.surgeries.filter(x => x.id !== eid); forgetState([eid]); save(); closeSheet(); render(); }
      break;
    }
    case 'room': roomSheet(Number(t.dataset.no)); break;
    case 'close': closeSheet(); break;
    case 'bulk': openBulk(); break;
    case 'impCopy': impCopyPrompt(); break;
    case 'impSample': impSample(); break;
    case 'impFile': $('#impFile').click(); break;
    case 'impAllWarn': impAllWarn(); break;
    case 'impPm': impPm(Number(t.dataset.i)); break;
    case 'impCell': impCell(Number(t.dataset.i), t.dataset.k); break;
    case 'impAdd': impAdd(); break;
    case 'impDel': impDel(Number(t.dataset.i)); break;
    case 'impAllPm': impAllPm(); break;
    case 'impGo': impGo(); break;
    case 'goSettings': sheetY = null; closeSheet(); tab = 'settings'; render(); scrollTo(0, 0); break;
    case 'goRooms': sheetY = null; closeSheet(); tab = 'rooms'; render(); scrollTo(0, 0); break;
    case 'pill': pillSheet(entry(), t.dataset.cid); break;
    case 'rmTx': txSel = txSel.filter(x => x !== t.dataset.cid); renderTxPicker(); break;
    case 'addCat': catForm(); break;
    case 'editCat': catForm(db.cats.find(c => c.id === id)); break;
    case 'delCat': {
      const cid = sheet.dataset.cid, hit = db.entries.filter(e => e.tids.includes(cid)), gone = hit.filter(e => e.tids.length === 1).length;
      const msg = hit.length ? `이 시술이 들어간 일정 ${hit.length}개에서 제거됩니다.${gone ? ` (이 시술뿐인 ${gone}개는 일정이 삭제됩니다)` : ''} 삭제할까요?` : '이 시술을 삭제할까요?';
      if (confirm(msg)) {
        db.cats = db.cats.filter(c => c.id !== cid);
        db.entries.forEach(e => { e.tids = e.tids.filter(x => x !== cid); });
        forgetState(db.entries.filter(e => !e.tids.length).map(e => e.id));
        db.entries = db.entries.filter(e => e.tids.length); save(); closeSheet(); render();
      }
      break;
    }
    case 'adv': {
      const e = entry(), st = stOf(e, date);
      if (!isEscort(e)) setSt(e, date, 2);                                              // 혼자: 확인 한 번
      else if (st === 0) { setStamp(e, date, { call: Date.now() }); setSt(e, date, 4); }  // 이송 요청 받음 (이송 중)
      else if (st === 4) { setStamp(e, date, { out: Date.now() }); setSt(e, date, 1); }   // 이송 완료
      else if (st === 1 && isSx(e)) { askXray(e); break; }                                // 수술: 복귀 요청 받음 전에 X-Ray 재확인
      else if (st === 1) { setStamp(e, date, { req: Date.now() }); setSt(e, date, 3); }   // 복귀 요청
      else if (st === 3) { setStamp(e, date, { back: Date.now() }); setSt(e, date, 2); }  // 복귀 완료
      render(); break;
    }
    case 'xrYes': case 'xrNo': {                                                         // X-Ray 확인 결과와 함께 복귀 요청 받음 처리
      const e = entry();
      if (e && stOf(e, date) === 1) { setStamp(e, date, { req: Date.now(), xray: act === 'xrYes' }); setSt(e, date, 3); }
      closeSheet(); render(); break;
    }
    case 'undo': {
      const e = entry(), st = stOf(e, date);
      const s = stampOf(e, date);                                                       // 한 단계씩만 뒤로
      if (st === 2 && isEscort(e)) { if (s) delete s.back; setSt(e, date, 3); }
      else if (st === 3) { if (s) { delete s.req; delete s.xray; } setSt(e, date, 1); }   // 복귀 요청 받음을 취소하면 X-Ray 확인도 초기화
      else if (st === 1) { if (s) delete s.out; setSt(e, date, 4); }                       // 이송 완료 취소 → 다시 이송 중
      else { setStamp(e, date, null); setSt(e, date, 0); }
      render(); break;
    }
    case 'delEntry': {
      const eid = sheet.dataset.eid;
      if (confirm('이 일정을 삭제할까요?')) { db.entries = db.entries.filter(e => e.id !== eid); forgetState([eid]); save(); closeSheet(); render(); }
      break;
    }
    case 'delPatient': {
      const pid = sheet.dataset.pid, p = patient(pid);
      if (confirm(`${p.name} 환자를 퇴원 처리하고 일정도 모두 삭제할까요?`)) {
        forgetState([...db.entries, ...db.surgeries].filter(x => x.pid === pid).map(x => x.id));
        db.patients = db.patients.filter(x => x.id !== pid); db.entries = db.entries.filter(e => e.pid !== pid); db.surgeries = db.surgeries.filter(x => x.pid !== pid);
        save(); closeSheet(); render();
      }
      break;
    }
    case 'ics': exportIcs(); break;
    case 'export':
      download(`ward-backup-${todayStr()}.json`, 'application/json', JSON.stringify(db, null, 1));
      db.settings.lastBackup = Date.now(); save(); render(); toast('백업 파일을 저장했습니다', ''); break;
    case 'persist':
      if (!navigator.storage?.persist) { toast('이 브라우저는 영구 저장을 지원하지 않습니다', ''); break; }
      navigator.storage.persist().then(ok => { toast(ok ? '영구 저장이 허용되었습니다' : '브라우저가 허용하지 않았습니다', ok ? '' : '홈 화면에 추가해서 쓰면 허용될 수 있습니다'); render(); }); break;
    case 'import': $('#file').click(); break;
    case 'demo': demo(); break;
    case 'wipe':
      if (confirm('모든 환자·일정 데이터를 삭제합니다. 되돌릴 수 없습니다.')) { db = { ...db, patients: [], entries: [], surgeries: [], status: {}, stamps: {} }; save(); render(); }
      break;
  }
});
$('#fab').onclick = () => tab === 'rooms' ? patientForm() : tab === 'sx' ? sxForm() : entryForm();

/* ================= 내보내기/가져오기 ================= */
function download(name, type, text) {
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob([text], { type }));
  a.download = name; document.body.appendChild(a); a.click(); a.remove();
}
function importFile(ev) {
  const f = ev.target.files[0]; if (!f) return;
  f.text().then(txt => {
    const d = JSON.parse(txt);
    if (!Array.isArray(d.patients) || !Array.isArray(d.entries)) throw 0;
    if (!confirm('현재 데이터를 백업 파일로 덮어쓸까요?')) return;
    db = migrate({ status: {}, stamps: {}, settings: { lead: 10 }, cats: [], surgeries: [], ...d }); save(); render(); toast('불러오기 완료', '');
  }).catch(() => toast('불러오기 실패', '올바른 백업 파일이 아닙니다'));
}
function exportIcs() {
  const ics = s => s.replace(/[\\;,]/g, m => '\\' + m).replace(/\n/g, '\\n');
  const d0 = date.replace(/-/g, '');
  const ev = itemsOn(date).map(e => {
    const p = patient(e.pid), [h, m] = e.time.split(':');
    const end = tmin(e.time) + 30;
    return ['BEGIN:VEVENT', `UID:${e.id}-${d0}@ward-schedule`, `DTSTAMP:${d0}T000000`,
      `DTSTART:${d0}T${h}${m}00`, `DTEND:${d0}T${pad(Math.floor(end / 60) % 24)}${pad(end % 60)}00`,
      `SUMMARY:${ics(`${p.room}호 ${p.name} ${txLabel(e)}${isSx(e) ? '' : ` (${MOB[mobOf(e)].label})`}`)}`, `DESCRIPTION:${ics(memoOf(e) || '')}`,
      'BEGIN:VALARM', 'ACTION:DISPLAY', 'DESCRIPTION:치료 이송', `TRIGGER:-PT${ICS_ALARM_MIN}M`, 'END:VALARM', 'END:VEVENT'].join('\r\n');
  });
  if (!ev.length) return toast('내보낼 일정이 없습니다', '');
  download(`schedule-${date}.ics`, 'text/calendar', ['BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//ward-schedule//KO', ...ev, 'END:VCALENDAR'].join('\r\n'));
}

/* ================= 알림 (앱이 열려 있는 동안) ================= */
/* 짧은 안내 메시지 (저장 완료 등, 4초 후 사라짐) */
function toast(title, sub) {
  const el = document.createElement('div'); el.className = 'toast';
  el.innerHTML = `<div>${esc(title)}${sub ? `<small>${esc(sub)}</small>` : ''}</div>`;
  $('#toasts').appendChild(el);
  setTimeout(() => el.remove(), 4000);
}
/* 20초마다: 하루 지난 기록 정리 + 오늘 탭의 지연/경과 시간 갱신 */
function tick() {
  purgeOld();
  if (tab === 'today' && date === todayStr() && !sheet.open) renderToday();
}

/* ================= 예시 데이터 ================= */
function demo() {
  if ((db.patients.length || db.cats.length) && !confirm('현재 데이터에 예시 데이터를 추가합니다.')) return;
  const C = (label, memo) => { const c = { id: uid(), label, memo }; db.cats.push(c); return c.id; };
  const pt = C('3층 PT', '3층 쭉 들어가서 좌측'), ot = C('2층 OT', '엘리베이터 내려서 우측 첫 번째 방'),
    xr = C('1층 방사선', '원무과 옆 복도 끝'), ex = C('3층 운동치료', '');
  const P = (name, room, bed, note = '') => { const p = { id: uid(), name, room, bed, note }; db.patients.push(p); return p.id; };
  const a = P('김영수', 1, 1), b = P('박순자', 1, 3, '낙상 주의'), c = P('이철민', 2, 1, '우측 편마비'), d = P('최미숙', 5, 4),
    e = P('정대호', 7, 2), f = P('한지원', 12, 1), g = P('오세훈', 15, 1), h = P('윤정자', 19, 1), i = P('강민수', 19, 2);
  const E = (pid, time, tid, mob) => db.entries.push({ id: uid(), pid, date, time, tids: [].concat(tid), mob, memo: '' });
  [[a, '09:00', [pt, ot], 'walk'], [b, '09:00', pt, 'wheel'], [c, '09:30', ex, 'bed'], [d, '09:30', pt, 'walk'],
    [e, '10:00', ot, 'wheel'], [f, '10:30', pt, 'walk'], [g, '10:30', xr, 'bed'], [h, '11:00', ex, 'wheel'],
    [i, '11:00', pt, 'walk'], [a, '14:00', ot, 'walk'], [c, '15:00', pt, 'bed']].forEach(x => E(...x));
  db.surgeries.push({ id: uid(), kind: 'sx', pid: c, date, time: '13:00', name: '무릎 인공관절', dur: 120, memo: '금식 확인, 수술실 3번' });
  save(); render(); toast('예시 데이터를 불러왔습니다', '');
}

/* ================= 시작 ================= */
purgeOld();
render();
try { navigator.storage?.persist?.(); } catch (e) {}   // 브라우저가 임의로 데이터를 지우지 못하도록 요청 (허용 여부는 브라우저 판단)
setInterval(tick, 20000); tick();
document.addEventListener('visibilitychange', () => { if (!document.hidden) { tick(); if (tab === 'today') render(); } });
/* 핀치 줌 전역 차단. iOS Safari는 viewport의 user-scalable=no를 무시하므로(접근성 정책) 제스처 이벤트와
   두 손가락 터치를 직접 막는다. 한 손가락 스크롤/탭/길게 누르기에는 영향 없음 */
['gesturestart', 'gesturechange', 'gestureend'].forEach(t => document.addEventListener(t, e => e.preventDefault(), { passive: false }));
['touchstart', 'touchmove'].forEach(t => document.addEventListener(t, e => { if (e.touches.length > 1) e.preventDefault(); }, { passive: false }));   // 두 번째 손가락이 닿는 순간부터 차단
if ('serviceWorker' in navigator && location.protocol !== 'file:') navigator.serviceWorker.register('sw.js').catch(() => {});
