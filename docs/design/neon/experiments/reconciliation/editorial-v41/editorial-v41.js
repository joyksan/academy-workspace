(() => {
'use strict';

const db = structuredClone(window.RECONCILE_SEED);
const $ = (selector, scope = document) => scope.querySelector(selector);
const $$ = (selector, scope = document) => Array.from(scope.querySelectorAll(selector));
const root = document.documentElement;
const inspector = $('[data-role="inspector"]');
const palette = $('[data-role="command-palette"]');
const guard = $('#guard');
const search = $('[data-role="search-input"]');
const money = new Intl.NumberFormat('ko-KR');
const fmt = value => money.format(value);
const signed = value => value < 0 ? `−${fmt(-value)}` : value > 0 ? `+${fmt(value)}` : '0';
const html = value => String(value ?? '').replace(/[&<>"']/g, ch => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'})[ch]);
const num = value => `<span data-numeric>${html(value)}</span>`;
const sum = (rows, read) => rows.reduce((total, row) => total + read(row), 0);
const tracks = {
  receipt: {rows:db.receipts, serial:'01', index:'RECEIPT', title:'입금 배분', ledger:'통장 입금 원장'},
  line: {rows:db.lines, serial:'02', index:'SETTLEMENT', title:'정산 대조', ledger:'PG·단말 정산 원장'},
  request: {rows:db.requests, serial:'03', index:'REFUND', title:'환불 결재', ledger:'환불 신청 원장'}
};
const state = {mode:'receipt', id:'', query:'', exceptions:false, sort:'', direction:1, checked:new Set(), draft:null, dirty:false, saving:false};
const logs = new Map();
const rows = () => tracks[state.mode].rows;
const current = () => rows().find(r => r.id === state.id);
const invoice = id => db.invoices.find(item => item.id === id);
const party = r => r.payer ?? r.merchant ?? r.name;
const amount = r => r.amount ?? r.net ?? r.payment.amount;
const day = r => r.day ?? r.dueDay;
const delta = r => r.actual == null ? null : r.actual - r.net;
const due = item => item.amount - item.received;
const targetTitle = r => r.snapshot.target?.title || r.snapshot.targetTitle || r.title;
function refundLimit(r) {
  const b = r.snapshot.basis;
  return b ? Math.max(0, Math.floor(b.paid * b.numerator / b.denominator) - b.previousRefunded) : null;
}
function difference(r, mode = state.mode) {
  if (mode === 'receipt') return r.remaining;
  if (mode === 'line') return delta(r);
  const limit = refundLimit(r);
  return limit === null ? null : Math.max(0,amount(r) - limit);
}
function status(r, mode = state.mode) {
  if (mode === 'receipt') return r.remaining ? 'action' : 'complete';
  if (mode === 'line') return r.confirmed ? 'complete' : r.actual == null ? 'pending' : 'action';
  if (r.state === 'done') return 'complete';
  if (r.allowed === false || r.state === 'declined') return 'rejected';
  return r.allowed ? 'pending' : 'action';
}
const labels = {
  receipt:{complete:'배분 완료',action:'미배분'},
  line:{complete:'대사 완료',pending:'미확인',action:'입금 차이'},
  request:{complete:'환불 완료',pending:'승인 · 실행 대기',action:'결재 대기',rejected:'반려'}
};
const statusText = (r,mode = state.mode) => r.state === 'declined' ? '환불 거절' : labels[mode][status(r,mode)];
const outstanding = (r,mode) => ['pending','action'].includes(status(r,mode));
const isException = (r,mode) => outstanding(r,mode) || (mode === 'line' && delta(r) !== 0);
const actor = db.operators.find(op => op.id === db.actor).name;
const formatter = new Intl.DateTimeFormat('en-GB', {timeZone:'Asia/Seoul', hour:'2-digit', minute:'2-digit', second:'2-digit', hourCycle:'h23'});
const kstDate = new Intl.DateTimeFormat('sv-SE',{timeZone:'Asia/Seoul',year:'numeric',month:'2-digit',day:'2-digit'});
const slots = [
  ['04:00','05:44','dawn',1,'새벽 마감 전','#252A3D #39405C #555A7A #7C7390','#151B33 #232C4E #3A4069 #5A5079','#3A4069','#F7F8FC',0.06],
  ['05:45','06:29','dawn',1,'이른 개원 준비','#333E5C #52658A #8C9CB8 #C7BDC6','#1E2A4F #2F426E #425985 #556182','#425985','#F7F8FC',0.12],
  ['06:30','07:44','dawn',1,'오전 개원 준비','#5A678A #988AA6 #D4A5A2 #DFC4A8','#C9CFE0 #D9CEE0 #EBCDC8 #F2DDC6','#D9CEE0','#1A1A18',0.19],
  ['07:45','10:59','morning',1,'오전 개원 · 수납','#8EA9C4 #B6C8D9 #DCE2E8 #ECE7DF','#B4CBE0 #CEE0EE #E4EBF0 #F1EBE1','#CEE0EE','#1A1A18',0.30],
  ['11:00','14:29','noon',2,'정오 수납 · 점검','#527FA8 #799EC2 #B0C6DC #DFE7F0','#9FC2E3 #BCD7F0 #D6E6F5 #EAF2FA','#BCD7F0','#141920',0.46],
  ['14:30','16:59','golden',3,'16:00 은행 마감 임박','#7A9BB8 #B6C0CA #DDD2BE #DFC19E','#B6CBE0 #CED7E0 #E7DEC9 #EED3B3','#CED7E0','#1A1A18',0.62],
  ['17:00','18:09','golden',3,'정산 대조 마감','#CFB072 #CE966A #C27B6E #96616D','#E8C67D #E8AE74 #E29A85 #D6999E','#E29A85','#1A1A18',0.72],
  ['18:10','18:39','dusk',4,'일일 정산 마감','#463959 #82516A #BE6E68 #D8A778','#2E2246 #61314F #8F4247 #6E3843','#61314F','#FBF8F5',0.79],
  ['18:40','20:59','dusk',4,'야간 환불·결재 마감','#2D324A #534870 #89678A #C5918F','#1B1F3C #3B2F5E #62446B #7C4E5D','#62446B','#FAF7F9',0.87],
  ['21:00','03:59','night',4,'심야 자동 마감','#1C202E #273045 #384660 #4D5E78','#0D1221 #141D33 #1E2C4A #293B5E','#1E2C4A','#F5F7FA',0.94]
];
const slotLabel = slot => `0${slot[3]} ${slot[4]}`;
let pinned = null;
let paintedSlot = -1;
function updateClock() {
  const time = formatter.format(new Date());
  const hm = time.slice(0,5);
  const index = pinned ?? slots.findLastIndex(([start]) => hm >= start);
  const slot = slots.at(index);
  $('#clock').textContent = `KST ${time}`;
  $('.preview').hidden = pinned === null;
  if (paintedSlot === slot) return;
  paintedSlot = slot;
  root.dataset.tod = slot[2];
  const bay = $('.sky-bay');
  const bayStops = slot[6].split(' ');
  bay.style.backgroundColor = slot[7];
  bay.style.backgroundImage = `linear-gradient(96deg,${bayStops[0]} 0%,${bayStops[1]} 36%,${bayStops[2]} 72%,${bayStops[3]} 100%)`;
  bay.style.color = slot[8];
  const t = slot[9];
  const ax = 192 + t * 142;
  const ay = 42 - Math.sin(t * Math.PI) * 26;
  $('.sky-arc').innerHTML = `<path d="M162 50Q263-4 364 50" fill="none" stroke="currentColor" stroke-width="1" stroke-opacity="0.22"/><path d="M${ax.toFixed(1)} 0V58" fill="none" stroke="currentColor" stroke-width="1" stroke-opacity="0.14"/><circle cx="${ax.toFixed(1)}" cy="${ay.toFixed(1)}" r="7" fill="none" stroke="currentColor" stroke-width="1" stroke-opacity="0.28"/><circle cx="${ax.toFixed(1)}" cy="${ay.toFixed(1)}" r="2.6" fill="currentColor" fill-opacity="0.85"/>`;
  $('#slot').textContent = slotLabel(slot);
  $('.steps').innerHTML = [1,2,3,4].map(n => `<i class="${n === slot[3] ? 'active' : n < slot[3] ? 'done' : ''}"></i>`).join('');
}
const signals = {vermilion:'버밀리온',blue:'스틸 블루',rose:'더스티 로즈'};
function syncAppearance() {
  $('[data-action="signal"]').textContent = `강조: ${signals[root.dataset.signal]}`;
  $('[data-action="theme"]').textContent = `테마: ${root.dataset.theme === 'dark' ? '다크' : '라이트'}`;
}
function cycleSignal() {
  const keys = Object.keys(signals);
  root.dataset.signal = keys[(keys.indexOf(root.dataset.signal) + 1) % keys.length];
}
function toggleTheme() { root.dataset.theme = root.dataset.theme === 'light' ? 'dark' : 'light'; }
new MutationObserver(syncAppearance).observe(root,{attributes:true,attributeFilter:['data-signal','data-theme']});

function visibleRows() {
  const term = state.query.trim().toLocaleLowerCase();
  const list = rows().filter(r => (!state.exceptions || isException(r,state.mode)) &&
    [r.id,party(r),day(r),r.reference,r.account,r.invoice,r.issuer,r.orderId,r.paymentKey,r.bankReference,
      r.bankReceipt,r.title,r.snapshot?.target?.title,statusText(r)].some(value => value && value.toLocaleLowerCase().includes(term)));
  if (!state.sort) return list;
  const read = {day,amount,difference,status:statusText}[state.sort];
  return list.sort((a,b) => {
    const x = read(a), y = read(b);
    if (x == null || y == null) return Number(x == null) - Number(y == null);
    return state.direction * (typeof x === 'number' ? x - y : x.localeCompare(y,'ko'));
  });
}
function orderedRows() {
  const list = visibleRows();
  return state.mode === 'receipt' ? [...list.filter(r => r.purpose === 'tuition'), ...list.filter(r => r.purpose === 'settlement')] : list;
}
function svg(label, body, height = 8) {
  return `<svg data-telemetry viewBox="0 0 100 ${height}" preserveAspectRatio="none" role="img" aria-label="${html(label)}">${body}</svg>`;
}
function bar(label, parts, max, marker = null) {
  let x = 0;
  const unit = 100 / Math.max(1,max);
  const bands = parts.map(([value,paint]) => {
    const width = Math.max(0,Math.min(100-x,value*unit));
    const rect = `<rect x="${x}" y="2" width="${width}" height="4" fill="var(--${paint})"/>`;
    x += width;
    return rect;
  }).join('');
  const mark = marker == null ? '' : `<path d="M${Math.min(99.8,marker*unit)} 0v8" stroke="var(--ink-1)" vector-effect="non-scaling-stroke"/>`;
  return svg(label,`<rect x="0" y="3" width="100" height="2" fill="var(--hairline)"/>${bands}${mark}`);
}
function summary() {
  let all = 0, finished = 0;
  $('.summary-tabs').innerHTML = Object.entries(tracks).map(([key,t]) => {
    const done = t.rows.filter(r => status(r,key) === 'complete').length;
    const exceptions = t.rows.filter(r => isException(r,key));
    all += t.rows.length;
    finished += done;
    const rate = (100*done/t.rows.length).toFixed(1);
    const quantity = key === 'request' ? sum(exceptions,amount) : sum(exceptions,r => Math.abs(difference(r,key) ?? 0));
    const caption = {receipt:'미배분',line:'차액 절댓값 합계',request:'처리 대기'}[key];
    return `<button data-mode="${key}" aria-pressed="${state.mode === key}">
      <span class="tab-heading"><b class="serial" data-numeric>${t.serial}</b><strong>${t.title}</strong><span class="index">${t.index}</span><span class="counter">예외 ${num(exceptions.length)}</span></span>
      <span class="meter">${num('0%')}${bar('처리율 '+rate+'%',[[done,'ink-1']],t.rows.length)}${num('100%')}</span>
      <span class="tab-metric"><b data-numeric>${rate}%</b> ${num(done+'/'+t.rows.length)} <span>${caption} ${num(fmt(quantity))}원</span></span></button>`;
  }).join('');
  $('#rate').innerHTML = `전체 ${num(finished+'/'+all)} · ${num((100*finished/all).toFixed(1)+'%')}`;
}

const sortLabels = {day:'일자',amount:'금액',difference:'예외/차액',status:'상태'};
function sortControl(key,short = false) {
  const direction = state.sort === key ? (state.direction === 1 ? '↑' : '↓') : '↕';
  const text = short && key === 'difference' ? '예외' : sortLabels[key];
  return `<button data-sort="${key}" aria-label="${text} 정렬 ${direction}" aria-pressed="${state.sort === key}">${text}${short && state.sort !== key ? '' : ' '+direction}</button>`;
}
function columnHeaders() {
  const split = !!state.id && desktop.matches;
  const head = key => `<span class="col-${key}">${split ? '' : sortControl(key)}<span class="static-label">${sortLabels[key]}</span></span>`;
  $('.columns').innerHTML = `<span></span><span>전표번호</span>${head('day')}<span>대상 / 가맹점</span><span class="evidence">${{receipt:'입금액 중 배분 · 미배분',line:'거래일 → 예정일 · 정산 근거',request:'반환 기준 대조'}[state.mode]}</span>${head('amount')}${head('difference')}${head('status')}`;
  $('.sort-bar').innerHTML = split ? '정렬: '+Object.keys(sortLabels).map(k => sortControl(k,true)).join('<span aria-hidden="true">·</span>') : '';
}
function timeline(r) {
  const days = Math.round((Date.parse(r.dueDay)-Date.parse(r.tradeDay))/86400000);
  const max = Math.max(1,...db.lines.map(l => (Date.parse(l.dueDay)-Date.parse(l.tradeDay))/86400000));
  const end = 2 + 96*days/max;
  const range = `${r.tradeDay.slice(5)} → ${r.dueDay.slice(5)} (T+${days})`;
  return `${svg(range,`<path d="M2 4H98" stroke="var(--hairline)" vector-effect="non-scaling-stroke"/><path d="M2 1v6 M2 4H${end} M${end} 1v6" stroke="var(--ink-2)" fill="none" vector-effect="non-scaling-stroke"/>`)}
    <small>${num(range)} · ${html(r.issuer)} · 수수료 ${num(fmt(r.fee))}</small>`;
}
function refundChart(r) {
  const b = r.snapshot.basis, prior = b?.previousRefunded ?? r.snapshot.refunded;
  const limit = refundLimit(r), within = Math.min(amount(r),limit ?? 0);
  return bar('기환불 · 신청액 · 반환 기준선',[[prior,'ink-3'],[within,'ink-1'],[amount(r)-within,limit == null ? 'hairline-strong' : 'signal']],
    Math.max(b?.paid ?? r.snapshot.received,prior+amount(r)),limit == null ? null : prior+limit);
}
function refundLegend(r) {
  const b = r.snapshot.basis;
  if (!b) return '<div class="chart-legend">반환 기준 미확인</div>';
  return `<div class="chart-legend">기환불 ${num(fmt(b.previousRefunded))} · 기준 내 ${num(fmt(Math.min(amount(r),refundLimit(r))))} · 초과 ${num(signed(difference(r,'request')))} | 기준선</div>`;
}
function rowMarkup(r) {
  const mode = state.mode, diff = difference(r), kind = status(r), st = statusText(r);
  let chart, diffText;
  if (mode === 'receipt') {
    chart = bar('입금액 중 배분 및 미배분',[[r.amount-r.remaining,'ink-2'],[r.remaining,'signal']],r.purpose === 'tuition' ? 700000 : 2500000);
    diffText = fmt(diff);
  } else if (mode === 'line') {
    chart = timeline(r);
    diffText = diff == null ? '미확인' : `Δ ${signed(diff)}`;
  } else {
    chart = refundChart(r);
    diffText = diff == null ? '미확인' : signed(diff);
  }
  const ref = r.reference ?? r.invoice;
  return `<div class="entry" role="group" aria-label="${html(r.id+' '+party(r))}" tabindex="0" data-record-id="${r.id}" data-selected="${state.id === r.id}" data-exception="${isException(r,mode)}" data-status="${kind}">
    <label class="check"><input data-bulk-check type="checkbox" aria-label="${r.id} 선택" ${state.checked.has(r.id) ? 'checked' : ''}></label>
    <span class="reference" data-numeric>${r.id}</span><time class="col-day" datetime="${day(r)}" data-numeric><span class="year">${day(r).slice(0,5)}</span>${day(r).slice(5)}</time>
    <span class="party" title="${html(party(r))}"><b>${html(party(r))}</b><small data-numeric>${html(ref)}</small></span>
    <span class="evidence">${chart}</span><b class="col-amount" data-numeric>${fmt(amount(r))}</b>
    <span class="col-difference ${diff ? 'exception' : ''}" ${diff == null ? '' : 'data-numeric'}>${diffText}</span>
    <span class="state-cell"><span class="badge ${kind}"><i aria-hidden="true">${{action:'◈',pending:'○',complete:'●',rejected:'×'}[kind]}</i> ${st}</span></span></div>`;
}
function bulkRows() { return rows().filter(r => state.checked.has(r.id)); }
function renderBulk() {
  const checked = bulkRows(), n = checked.length, k = checked.filter(r => status(r) === 'complete').length;
  $('#bulk').hidden = !n;
  $('#bulk-count').innerHTML = `선택 ${num(n)}건 · 합계 ${num(fmt(sum(checked,amount)))}원`;
  $('#bulk-eligibility').textContent = `검토 가능 ${k}건 · 미처리 ${n-k}건(개별 처리)`;
  $('[data-action="bulk"]').textContent = `검토 완료 기록 (${k}건)`;
  $('[data-action="bulk"]').disabled = k === 0;
}
function renderLedger() {
  const list = orderedRows(), total = fmt(sum(list,amount));
  $('#ledger-title').textContent = tracks[state.mode].ledger;
  $('#ledger-total').innerHTML = `${num(list.length)}건 · 합계 ${num(total)}원`;
  $('[data-action="filter-exception"]').setAttribute('aria-pressed',String(state.exceptions));
  columnHeaders();
  if (state.mode === 'receipt') {
    $('#entries').innerHTML = [['tuition','개별 수강료 입금','70'],['settlement','PG·단말 일괄 정산 입금','250']].map(([purpose,label,scale]) => {
      const group = list.filter(r => r.purpose === purpose);
      return group.length ? `<div class="group-heading">${label} <span>· 0원–${scale}만 원 축</span></div>${group.map(rowMarkup).join('')}` : '';
    }).join('');
  } else $('#entries').innerHTML = list.map(rowMarkup).join('');
  $('[data-role="empty-state"]').hidden = !!list.length;
  $('#empty-title').textContent = state.query ? '검색 결과가 없습니다.' : rows().every(r => status(r) === 'complete') ? '100% 완료 · 남은 예외가 없습니다.' : '남은 예외가 없습니다.';
  const pending = list.filter(r => outstanding(r,state.mode));
  const quantity = state.mode === 'request' ? sum(pending,amount) : sum(list,r => Math.abs(difference(r) ?? 0));
  const type = {receipt:'미배분 합계',line:'차액 절댓값 합계',request:'미처리 합계'}[state.mode];
  const unknown = state.mode === 'line' ? list.filter(r => delta(r) == null).length : 0;
  $('.print-totals').textContent = `합계 ${list.length}건 · 총액 ${total}원 · ${type} ${fmt(quantity)}원${unknown ? ' · 미확인 '+unknown+'건' : ''}`;
  renderBulk();
}
function details(items) {
  return `<dl class="details">${items.filter(([,value]) => value != null && value !== '').map(([label,value,mono = false,exception = false]) =>
    `<dt>${html(label)}</dt><dd${mono ? ' data-numeric' : ''}${exception ? ' class="exception"' : ''}>${html(value)}</dd>`).join('')}</dl>`;
}
const section = (title,body,cls = '') => `<section class="v-section ${cls}"><h3>${title}</h3>${body}</section>`;
const pair = (a,b) => `${fmt(a)} / ${fmt(b)}원`;
const won = n => `${fmt(n)}원`;
function invoiceDetails(item,basis) {
  if (!item) return '<p>연결된 원청구가 없습니다.</p>';
  const grouped = item.groupMode || (basis && basis.paid !== item.received);
  return details([['청구번호',item.id,true],['과목명',item.title],['청구액',won(item.amount),true],
    [grouped ? '원청구 실납부(묶음) / 기환불' : '원청구 실납부 / 기환불',pair(item.received,item.refunded),true]]);
}
function trace(r) { return `<button class="trace" data-jump="${r.id}">${num(r.id)} · ${html(party(r))} 열기 →</button>`; }
function bankMatches(bank,line) {
  return bank.purpose === 'settlement' && (bank.reference === line.bankReference || bank.payer.includes(line.merchant));
}
function readOnly(r) {
  if (state.mode === 'request') {
    const b = r.snapshot.basis, limit = refundLimit(r), diff = limit == null ? null : amount(r)-limit;
    return section('전표 명세',details([['대상 과목',targetTitle(r)],['신청 사유',r.payment.reason],['결재 근거',r.decisionReason]])) +
      section('반환 기준',details(b ? [
        ['과목 실납부(교습비) / 기환불',pair(b.paid,b.previousRefunded),true],
        ['경과 시간 / 반환 비율',`${b.elapsedMinutes}분 / ${b.numerator}/${b.denominator}`,true],
        ['신청액 − 기준액',`${signed(diff)}원`,true,diff>0]
      ] : [['산정 근거','반환 기준 미확인']])+refundChart(r)+refundLegend(r),'refund-basis') +
      section('원청구 내역',invoiceDetails(invoice(r.invoice),b),'original');
  }
  if (state.mode === 'line') {
    const diff = delta(r);
    const linked = db.receipts.filter(b => r.bankReceipt ? r.bankReceipt === b.id : bankMatches(b,r));
    const span = Math.max(1,Math.abs(diff ?? 0),...db.lines.map(l => Math.abs(delta(l) ?? 0)));
    const point = 50+48*(diff ?? 0)/span;
    const spectrum = svg('입금 차이 '+(diff == null ? '미확인' : signed(diff)),`<path d="M2 4h96 M50 0v8" stroke="var(--hairline-strong)" vector-effect="non-scaling-stroke"/>${diff == null ? '' : `<path d="M50 4H${point} M${point} 0v8" stroke="var(--signal)" vector-effect="non-scaling-stroke"/>`}`);
    const posting = db.postings.find(p => p.invoice === (state.draft.posting || r.orderId));
    return section('전표 명세',details([['거래번호',r.reference,true],['카드사',r.issuer],['거래일 / 예정일',`${r.tradeDay} / ${r.dueDay}`,true],['매출 / 수수료',pair(r.gross,r.fee),true]])+spectrum) +
      section('원청구 내역',invoiceDetails(invoice(state.draft.posting || r.orderId)) +
        details([['수납 참조번호',posting?.reference,true],['주문번호',r.orderId,true],['결제 식별자',r.paymentKey,true],['통장 거래번호',r.bankReference,true]])) +
      section('통장 입금 근거',linked.map(trace).join('') || '연결 가능한 통장 입금이 없습니다.','original');
  }
  const history = db.allocations.filter(a => a.receipt === r.id);
  const dispositions = db.dispositions.filter(d => d.receipt === r.id);
  const evidence = history.map(a => details([['청구번호',a.invoice,true],['수납 과목',a.title],['배분액',won(a.amount),true],['처리 근거',a.reason]])).join('')+
    dispositions.map(d => details([['이월액',won(d.amount),true],['처리 근거',d.reason]])).join('');
  const links = db.lines.filter(l => bankMatches(r,l));
  return section('전표 명세',details([['입금자',r.payer],['계좌',r.account,true],['거래번호',r.reference,true],['입금일',r.day,true]])) +
    section('수납 근거',evidence || (links.length ? links.map(trace).join('') : '연결된 청구가 없습니다.'));
}

function newDraft(r) {
  return {action:'single',invoice:'',secondInvoice:'',amount:'',secondAmount:'',reason:'',decision:'',
    bankReceipt:r.bankReceipt ?? '',posting:r.invoice ?? '',actual:r.actual ?? ''};
}
function options(key,r) {
  if (key === 'bankReceipt') return db.receipts.filter(b => bankMatches(b,r) && b.remaining > 0)
    .map(b => ({id:b.id,label:b.payer,value:b.remaining}));
  if (key === 'posting') {
    const ids = db.postings.filter(p => p.merchant === r.merchant && (p.evidence === r.reference ||
      (p.paymentKey && p.paymentKey === r.paymentKey) || p.invoice === r.orderId)).map(p => p.invoice);
    return [...new Set([r.invoice,...ids])].map(invoice).filter(Boolean)
      .map(i => ({id:i.id,label:`${i.name} · ${i.title}`,value:i.received}));
  }
  return db.invoices.filter(i => i.provider === 'manual' && due(i)>0).map(i => ({id:i.id,label:`${i.name} · ${i.title}`,value:due(i)}));
}
function combo(key,label,r) {
  const choice = options(key,r).find(o => o.id === state.draft[key]);
  return `<div class="field" data-field="${key}"><span id="${key}-label">${label}</span>
    <button role="combobox" aria-expanded="false" aria-haspopup="listbox" aria-controls="choices" aria-labelledby="${key}-label ${key}-choice">
    <span id="${key}-choice">${html(choice?.label ?? '선택하세요')}</span><span aria-hidden="true">▾</span></button></div>`;
}
function radios(key,label,choices) {
  const selected = state.draft[key];
  return `<div class="segments" role="radiogroup" aria-label="${label}" data-field="${key}">${choices.map(([value,text],i) =>
    `<button role="radio" data-value="${value}" aria-checked="${value === selected}" tabindex="${value === selected || (!selected && !i) ? 0 : -1}" ${value === 'split' ? 'data-action="add-split"' : ''}>${text}</button>`).join('')}</div>`;
}
function numberField(key,label) {
  const value = state.draft[key];
  return `<label class="field">${label} · 원<input data-field="${key}" data-numeric inputmode="numeric" value="${value === '' ? '' : fmt(value)}" autocomplete="off" placeholder="0"></label>`;
}
function reasonField() {
  return `<label class="field">처리 근거<input data-field="reason" value="${html(state.draft.reason)}" autocomplete="off" placeholder="확인한 내용 입력"></label>`;
}
function actionForm(r) {
  if (!outstanding(r,state.mode)) return '';
  if (state.mode === 'receipt') {
    if (r.purpose === 'settlement') return '';
    const pair = (key,amt,label) => `<div class="field-pair">${combo(key,label+' 청구',r)}${numberField(amt,label+' 배분액')}</div>`;
    return section('청구별 배분',radios('action','배분 방식',[['single','단일 배분'],['split','분할 배분']]) +
      pair('invoice','amount','1차') + (state.draft.action === 'split' ? pair('secondInvoice','secondAmount','2차') : '') +
      `<div class="projection"><span>입력 금액 <b data-role="amount-helper" data-numeric></b></span><span>예상 미배분 <b data-role="live-remaining" data-numeric></b></span><div id="allocation-flow"></div></div>`+reasonField(),'action-form');
  }
  if (state.mode === 'line') return section('입금 대조',`<div class="field-pair">${combo('posting','수납 전표',r)}${combo('bankReceipt','통장 입금',r)}</div>
    <div class="field-pair">${numberField('actual','실입금액')}${reasonField()}</div><div id="line-reading"></div>`,'action-form');
  if (r.allowed === true) return section('환불 실행',`승인된 신청액 ${num(won(amount(r)))}을 환불합니다.`,'action-form');
  return section('결재 결과',radios('decision','결재 결과',[['yes','승인'],['no','반려']])+reasonField(),'action-form');
}
function addHistory(id,time,operator,message) {
  if (!logs.has(id)) logs.set(id,[]);
  logs.get(id).unshift({time,actor:operator,message});
}
function audit(id,message) {
  const now = new Date();
  addHistory(id,kstDate.format(now)+' '+formatter.format(now)+' KST',actor,message);
}
function loadHistory() {
  for (const a of db.allocations) addHistory(a.receipt,a.day,'',`${a.invoice} · ${won(a.amount)} · ${a.reason}`);
  for (const d of db.dispositions) addHistory(d.receipt,d.day,'',`${won(d.amount)} · ${d.reason}`);
  for (const r of db.requests.filter(r => r.decidedBy)) {
    const reviewer = db.operators.find(op => op.id === r.decidedBy);
    addHistory(r.id,'',reviewer?.name ?? r.decidedBy,`${r.allowed ? '승인' : '반려'} · ${r.decisionReason}`);
  }
}
function auditSection(r) {
  const entries = logs.get(r.id) ?? [];
  return section('<span class="index">AUDIT</span> 처리 이력',entries.length ? `<ol>${entries.map(e =>
    `<li>${[e.time && num(e.time),html(e.actor)].filter(Boolean).join(' · ')}<br>${html(e.message)}</li>`).join('')}</ol>` : '<p>처리 이력이 없습니다.</p>','audit');
}
function metrics(r) {
  if (state.mode === 'receipt') return [['입금액',amount(r),false,false],['기배분',amount(r)-r.remaining,false,false],['미배분',r.remaining,false,r.remaining>0]];
  if (state.mode === 'line') {
    const d = delta(r);
    return [['예정 입금',r.net,false,false],['실입금',r.actual,false,false],['입금 차이 Δ',d,true,d != null && d !== 0]];
  }
  return [['신청액',amount(r),false,false],['반환 기준액',refundLimit(r),false,false],['기환불',r.snapshot.basis?.previousRefunded ?? r.snapshot.refunded,false,false]];
}
function renderVoucher() {
  const r = current(), open = !!r;
  inspector.hidden = !open;
  inspector.dataset.open = String(open);
  inspector.dataset.empty = String(!open);
  $('.workspace').classList.toggle('split',open);
  syncOverlay();
  $('.veil').hidden = !open;
  if (!open) {
    delete inspector.dataset.recordId;
    $('.voucher-scroll').replaceChildren();
    $('#voucher-id').textContent = '';
    return;
  }
  inspector.dataset.recordId = r.id;
  const name = party(r), stage = status(r);
  $('#voucher-id').innerHTML = `<span class="index">VOUCHER</span> · ${num(r.id)} · ${html(name)}`;
  $('#voucher-id').title = $('#voucher-id').textContent;
  syncRecordNav();
  $('.voucher-scroll').innerHTML = `<div class="voucher-title"><div><small>${html(tracks[state.mode].title)} · ${num(day(r))}</small><h2>${html(name)}</h2></div><b class="${stage === 'action' ? 'exception' : ''}">${html(statusText(r))}</b></div>
    <dl class="key-metrics">${metrics(r).map(([label,value,isSigned,isExc]) => `<div><dt>${label}</dt><dd${value == null ? '' : ' data-numeric'}${isExc ? ' class="exception"' : ''}>${value == null ? '미확인' : isSigned ? `${signed(value)}원` : won(value)}</dd></div>`).join('')}</dl>
    <div class="read-grid ${state.mode}">${readOnly(r)}</div>${actionForm(r)}${auditSection(r)}`;
  updateForm();
}
function splits(d) {
  const fields = [[d.invoice,Number(d.amount)]];
  if (d.action === 'split') fields.push([d.secondInvoice,Number(d.secondAmount)]);
  return fields;
}
function validation(r,d) {
  if (!outstanding(r,state.mode) || r.purpose === 'settlement') return {};
  if (state.mode === 'receipt') {
    const entries = splits(d);
    if (sum(entries,e => e[1]) > r.remaining) return {error:'배분 가능 잔액을 초과했습니다.'};
    if (entries.length === 2 && d.invoice && d.invoice === d.secondInvoice) return {error:'2차 청구는 1차와 다른 청구를 선택하세요.'};
    if (entries.some(([id,n]) => id && n > due(invoice(id)))) return {error:'선택한 청구의 미수 잔액을 초과했습니다.'};
    return {ready:d.reason.trim() && entries.every(([id,n]) => id && n>0 && Number.isSafeInteger(n))};
  }
  if (state.mode === 'line') {
    const bank = options('bankReceipt',r).find(o => o.id === d.bankReceipt);
    if (d.actual !== '' && d.actual !== r.net) return {error:'실입금액과 예정 입금액의 차이를 확인하세요.'};
    if (bank && d.actual > bank.value) return {error:'통장 입금의 미배분 잔액을 초과했습니다.'};
    return {ready:d.reason.trim() && bank && d.actual === r.net && options('posting',r).some(o => o.id === d.posting)};
  }
  if (r.approver !== db.actor || r.owner === db.actor) return {error:'지정 결재 담당자를 확인하세요.'};
  if (r.allowed == null) {
    if (d.decision === 'no' && !d.reason.trim()) return {error:'반려 사유를 입력하세요.'};
    return {ready:d.decision && d.reason.trim()};
  }
  const item = invoice(r.invoice);
  if (amount(r) > item.received-item.refunded) return {error:'환불 가능 잔액을 초과했습니다.'};
  return {ready:r.state === 'approved'};
}
function updateForm() {
  const r = current(), d = state.draft, result = validation(r,d);
  const submit = $('[data-action="submit-command"]'), alert = $('[role="alert"]',inspector);
  submit.textContent = {receipt:'배분 확정',line:'입금 대조 저장',request:r.allowed ? '승인된 환불 실행' : '결재 결과 저장'}[state.mode];
  submit.hidden = !outstanding(r,state.mode) || r.purpose === 'settlement';
  submit.disabled = state.saving || !result.ready;
  alert.textContent = result.error ?? '';
  alert.hidden = !result.error;
  $('#voucher-state').textContent = state.dirty ? '작성 중 · 미저장' : statusText(r);
  if ($('#allocation-flow')) {
    const entries = splits(d), total = sum(entries,e => e[1]);
    $('[data-role="amount-helper"]').textContent = total < 10000 ? won(total) : `${fmt(Math.floor(total/10000))}만${total%10000 ? ' '+fmt(total%10000) : ''} 원`;
    $('[data-role="live-remaining"]').textContent = `${won(r.remaining)} → ${won(r.remaining-total)}`;
    $('#allocation-flow').innerHTML = bar('기배분 · 이번 배분 · 예상 미배분',[[r.amount-r.remaining,'ink-2'],...entries.map(([,n]) => [n,'signal'])],r.amount);
  }
  if ($('#line-reading')) $('#line-reading').innerHTML = `입금 차이 Δ ${d.actual === '' ? '미확인' : num(signed(d.actual-r.net)+'원')}`;
}
function commit() {
  const r = current(), d = state.draft;
  if (!r || state.saving || !validation(r,d).ready) return;
  state.saving = true;
  inspector.inert = true;
  inspector.setAttribute('aria-busy','true');
  search.disabled = true;
  const submit = $('[data-action="submit-command"]');
  submit.disabled = true;
  submit.textContent = '저장 중';
  setTimeout(() => {
    let message;
    if (state.mode === 'receipt') {
      for (const [id,n] of splits(d)) {
        const item = invoice(id);
        item.received += n;
        r.remaining -= n;
        db.allocations.push({receipt:r.id,invoice:id,title:item.title,name:item.name,amount:n,reason:d.reason.trim()});
      }
      message = `배분 확정 · 미배분 ${won(r.remaining)}`;
    } else if (state.mode === 'line') {
      const bank = db.receipts.find(b => b.id === d.bankReceipt);
      bank.remaining -= d.actual;
      Object.assign(r,{confirmed:true,actual:d.actual,day:bank.day,bankReference:bank.reference,bankReceipt:bank.id,invoice:d.posting});
      message = `입금 대조 완료 · ${won(d.actual)}`;
      audit(bank.id,`${r.id} · ${message}`);
    } else if (r.allowed == null) {
      r.allowed = d.decision === 'yes';
      Object.assign(r,{state:r.allowed ? 'approved' : null,decisionReason:d.reason.trim(),decidedBy:db.actor});
      message = statusText(r);
    } else {
      invoice(r.invoice).refunded += amount(r);
      r.state = 'done';
      message = `환불 완료 · ${won(amount(r))}`;
    }
    audit(r.id,message+(d.reason.trim() ? ' · '+d.reason.trim() : ''));
    state.saving = false;
    inspector.inert = false;
    inspector.removeAttribute('aria-busy');
    search.disabled = false;
    select(visibleRows().includes(r) ? r : null);
    summary();
    $('#notice').textContent = `${r.id} · ${message}`;
  },160);
}

let continuation = null, composing = false, lastEditor = null;
const rowElement = id => $(`.entry[data-record-id="${id}"]`);
function guarded(action) {
  if (state.saving || guard.open) return;
  if (!state.dirty) return action();
  continuation = action;
  guard.showModal();
  $('[data-action="stay"]').focus();
}
function resolveGuard(discard) {
  const next = continuation;
  continuation = null;
  guard.close();
  if (discard) {
    state.dirty = false;
    next?.();
  } else (lastEditor?.isConnected ? lastEditor : $('[data-action="close-drawer"]')).focus();
}
function select(r) {
  closeCombo();
  state.id = r?.id ?? '';
  state.draft = r ? newDraft(r) : null;
  state.dirty = false;
  lastEditor = null;
  renderLedger();
  renderVoucher();
  if (r) {
    $('.voucher-scroll').scrollTop = 0;
    $('[data-action="close-drawer"]').focus({preventScroll:true});
  }
}
function changeMode(mode,id = '') {
  if (mode === state.mode && (!id || id === state.id)) return;
  guarded(() => {
    state.mode = mode;
    state.checked.clear();
    Object.assign(state,{query:'',exceptions:false,sort:'',direction:1});
    search.value = '';
    select(rows().find(r => r.id === id));
    summary();
    if (!id) $(`[data-mode="${mode}"]`).focus({preventScroll:true});
  });
}
function openRow(r) { if (r && r.id !== state.id) guarded(() => select(r)); }
function jump(id) {
  const mode = Object.keys(tracks).find(key => tracks[key].rows.some(r => r.id === id));
  if (mode) changeMode(mode,id);
}
function closeVoucher() {
  const id = state.id;
  guarded(() => { select(null); (rowElement(id) ?? search).focus({preventScroll:true}); });
}
function filter(query,exceptions) {
  const before = state.query, previous = state.exceptions, r = current();
  Object.assign(state,{query,exceptions});
  const keep = r && visibleRows().includes(r);
  Object.assign(state,{query:before,exceptions:previous});
  const apply = () => {
    Object.assign(state,{query,exceptions});
    search.value = query;
    const ids = new Set(visibleRows().map(item => item.id));
    for (const id of state.checked) if (!ids.has(id)) state.checked.delete(id);
    if (r && !keep) select(null);
    else {
      renderLedger();
      if (r) syncRecordNav();
    }
  };
  if (r && !keep && state.dirty) {
    search.value = before;
    guarded(apply);
  } else apply();
}
function syncRecordNav() {
  const list = orderedRows(), index = list.indexOf(current());
  $('[data-action="prev-record"]').disabled = index <= 0;
  $('[data-action="next-record"]').disabled = index >= list.length-1;
}
function syncOverlay() {
  const modal = !!state.id && !desktop.matches;
  inspector.setAttribute('role',modal ? 'dialog' : 'complementary');
  if (modal) inspector.setAttribute('aria-modal','true');
  else inspector.removeAttribute('aria-modal');
  for (const part of [$('header'),$('.ledger'),$('footer')]) part.inert = modal;
  document.body.classList.toggle('overlay-open',modal);
}
function stepRecord(step) {
  const list = orderedRows();
  openRow(list[list.indexOf(current())+step]);
}
function reviewBulk() {
  const eligible = bulkRows().filter(r => status(r) === 'complete');
  if (!eligible.length) return;
  for (const r of eligible) audit(r.id,'검토 완료 기록');
  state.checked.clear();
  renderLedger();
  if (eligible.includes(current())) renderVoucher();
  $('#notice').textContent = `검토 완료 기록 · ${eligible.length}건`;
}
let comboKey = null;
const menu = document.createElement('div');
menu.className = 'combo-menu';
menu.hidden = true;
menu.innerHTML = '<input id="choice-search" aria-label="후보 검색" placeholder="이름 또는 번호 검색" autocomplete="off"><div id="choices" role="listbox" aria-label="선택 후보"></div>';
inspector.append(menu);
const trigger = key => $(`[data-field="${key}"] [role="combobox"]`,inspector);
function closeCombo(restore = false) {
  if (!comboKey) return;
  const button = trigger(comboKey);
  button?.setAttribute('aria-expanded','false');
  menu.hidden = true;
  comboKey = null;
  if (restore) button?.focus();
}
function filterChoices() {
  const term = $('#choice-search').value.trim().toLowerCase();
  const choices = options(comboKey,current()).filter(o => `${o.id} ${o.label}`.toLowerCase().includes(term));
  $('#choices').innerHTML = choices.map(o => `<button role="option" data-value="${o.id}" aria-selected="${o.id === state.draft[comboKey]}"><span>${o.id === state.draft[comboKey] ? '● ' : ''}${html(o.label)}<small data-numeric>${o.id}</small></span>${num(won(o.value))}</button>`).join('') || '<p>일치하는 후보가 없습니다.</p>';
}
function positionMenu() {
  if (!comboKey) return;
  const rect = trigger(comboKey).getBoundingClientRect();
  const width = Math.min(Math.max(rect.width,300),innerWidth-16);
  const height = Math.min(240,Math.max(innerHeight-rect.bottom-8,rect.top-8));
  Object.assign(menu.style,{width:`${width}px`,maxHeight:`${height}px`,left:`${Math.min(innerWidth-width-8,Math.max(8,rect.left))}px`,
    top:`${innerHeight-rect.bottom >= height+4 ? rect.bottom+2 : Math.max(4,rect.top-height-2)}px`});
}
function openCombo(key) {
  if (comboKey === key) return closeCombo(true);
  closeCombo();
  comboKey = key;
  trigger(key).setAttribute('aria-expanded','true');
  menu.hidden = false;
  $('#choice-search').value = '';
  filterChoices();
  positionMenu();
  $('#choice-search').focus({preventScroll:true});
}
function choose(key,value) {
  closeCombo();
  state.draft[key] = value;
  state.dirty = true;
  renderVoucher();
  const field = $(`[data-field="${key}"]`,inspector);
  (trigger(key) ?? $('[aria-checked="true"]',field))?.focus({preventScroll:true});
}
function editMoney(input) {
  const before = input.value, cursor = input.selectionStart ?? before.length;
  const digits = before.replace(/\D/g,'').replace(/^0+(?=\d)/,'').slice(0,15);
  input.value = digits ? fmt(Number(digits)) : '';
  const right = before.slice(cursor).replace(/\D/g,'').length;
  let place = input.value.length, remaining = right;
  while (place && remaining) if (/\d/.test(input.value[--place])) remaining--;
  input.setSelectionRange(place,place);
  return digits ? Number(digits) : '';
}
let scheduleOnly = false, shownCommands = [], paletteOrigin = null;
function commands() {
  const pin = index => { pinned = index; updateClock(); };
  const schedule = [{label:'AUTO (실시간 KST)',run:() => pin(null)},...slots.map((s,i) => ({
    label:slotLabel(s),sub:`${s[0]}–${s[1]} KST`,colors:s[6],run:() => pin(i)
  }))];
  if (scheduleOnly) return schedule;
  return [
    ...Object.entries(tracks).map(([mode,t]) => ({label:`${t.serial} ${t.title}`,run:() => changeMode(mode)})),
    {label:'예외만 보기 전환',run:() => filter(state.query,!state.exceptions)},
    {label:'테마 전환',sub:$('[data-action="theme"]').textContent,run:toggleTheme},
    {label:'강조색 전환',sub:$('[data-action="signal"]').textContent,run:cycleSignal},
    ...Object.values(tracks).flatMap(t => t.rows.map(r => ({label:`${r.id} · ${party(r)}`,sub:r.title ?? r.reference,run:() => jump(r.id)}))),
    ...schedule
  ];
}
function renderCommands() {
  const term = $('#command-search').value.trim().toLowerCase();
  shownCommands = commands().filter(c => `${c.label} ${c.sub ?? ''}`.toLowerCase().includes(term));
  $('#commands').innerHTML = shownCommands.map((c,i) => `<button class="command" data-command="${i}"><span>${html(c.label)}</span>${c.sub ? `<small>${html(c.sub)}</small>` : ''}${c.colors ? `<i class="spectrum" data-atmosphere="ribbon" aria-hidden="true" style="background-image:linear-gradient(90deg,${c.colors.split(' ').map((v,j) => `${v} ${25*j}% ${25*(j+1)}%`).join(',')})"></i>` : ''}</button>`).join('') || '<p>일치하는 명령 또는 전표가 없습니다.</p>';
}
function showPalette(sky = false) {
  if (guard.open || palette.open || state.saving) return;
  closeCombo();
  paletteOrigin = document.activeElement;
  scheduleOnly = sky;
  $('#dialog-title').textContent = sky ? '학원 영업 시간표' : '명령 검색';
  $('#command-search').value = '';
  $('#command-search').hidden = sky;
  renderCommands();
  palette.showModal();
  (sky ? $('.command') : $('#command-search')).focus();
}
function closePalette() { palette.close(); paletteOrigin?.focus?.({preventScroll:true}); }
function runCommand(index) {
  const command = shownCommands[index];
  if (!command) return;
  closePalette();
  command.run();
}
const actions = {
  theme:toggleTheme,signal:cycleSignal,print:() => window.print(),
  'filter-exception':() => filter(state.query,!state.exceptions),reset:() => filter('',false),
  'open-palette':() => showPalette(), 'close-palette':closePalette,
  'prev-record':() => stepRecord(-1),'next-record':() => stepRecord(1),'close-overlay':closeVoucher,'close-drawer':closeVoucher,
  'submit-command':commit,stay:() => resolveGuard(false),discard:() => resolveGuard(true),
  bulk:reviewBulk,'clear-bulk':() => { state.checked.clear(); renderLedger(); }
};
document.addEventListener('click',e => {
  const t = e.target;
  if (state.saving) return;
  if (comboKey && !t.closest('.combo-menu,[role="combobox"]')) closeCombo();
  const button = t.closest('button');
  if (button) {
    if (button.dataset.mode) return changeMode(button.dataset.mode);
    if (button.dataset.sort) {
      const key = button.dataset.sort, inStrip = !!button.closest('.sort-bar');
      state.direction = state.sort === key ? -state.direction : 1;
      state.sort = key;
      renderLedger();
      if (current()) syncRecordNav();
      $(`[data-sort="${key}"]`,inStrip ? $('.sort-bar') : $('.columns')).focus();
      return;
    }
    if (button.matches('[data-role="kst-sky"]')) return showPalette(true);
    if (button.hasAttribute('data-command')) return runCommand(Number(button.dataset.command));
    if (button.dataset.jump) return jump(button.dataset.jump);
    if (button.matches('[role="radio"]')) return choose(button.closest('[data-field]').dataset.field,button.dataset.value);
    if (button.matches('[role="combobox"]')) return openCombo(button.closest('[data-field]').dataset.field);
    if (button.matches('[role="option"]')) return choose(comboKey,button.dataset.value);
    actions[button.dataset.action]?.();
    return;
  }
  const row = t.closest('.entry');
  if (row && !t.closest('.check')) openRow(rows().find(r => r.id === row.dataset.recordId));
});
document.addEventListener('change',e => {
  if (!e.target.matches('[data-bulk-check]')) return;
  const id = e.target.closest('.entry').dataset.recordId;
  if (e.target.checked) state.checked.add(id); else state.checked.delete(id);
  renderBulk();
});
document.addEventListener('input',e => {
  const el = e.target;
  if (el === search) { if (!composing && !e.isComposing) filter(el.value,state.exceptions); return; }
  if (el.id === 'command-search') return renderCommands();
  if (el.id === 'choice-search') return filterChoices();
  if (!el.matches('input[data-field]') || state.saving) return;
  state.draft[el.dataset.field] = el.hasAttribute('data-numeric') ? editMoney(el) : el.value;
  state.dirty = true;
  updateForm();
});
document.addEventListener('focusin',e => {
  if (e.target.closest('.action-form')) lastEditor = e.target;
});
document.addEventListener('compositionstart',() => { composing = true; });
document.addEventListener('compositionend',e => {
  composing = false;
  if (e.target === search) filter(search.value,state.exceptions);
});
guard.addEventListener('cancel',e => { e.preventDefault(); resolveGuard(false); });
palette.addEventListener('cancel',e => { e.preventDefault(); closePalette(); });
function listKeys(e,list) {
  if (!list.length || !['ArrowDown','ArrowUp','Enter'].includes(e.key)) return;
  const i = list.indexOf(document.activeElement);
  e.preventDefault();
  if (e.key === 'Enter') (list[i] ?? list[0]).click();
  else list[(i === -1 ? (e.key === 'ArrowUp' ? list.length-1 : 0) : (i+(e.key === 'ArrowUp' ? -1 : 1)+list.length)%list.length)].focus();
}
document.addEventListener('keydown',e => {
  if (composing || e.isComposing || e.keyCode === 229 || state.saving || guard.open) return;
  const key = e.key.toLowerCase(), t = e.target;
  if (palette.open) {
    if (t.closest('#commands') || t.id === 'command-search') listKeys(e,$$('.command'));
    return;
  }
  if ((e.ctrlKey || e.metaKey) && key === 'k') { e.preventDefault(); showPalette(); return; }
  if (e.ctrlKey || e.metaKey || e.altKey) return;
  if (comboKey) {
    if (key === 'tab') { closeCombo(true); return; }
    if (key === 'escape') { e.preventDefault(); closeCombo(true); }
    else listKeys(e,$$('[role="option"]',menu));
    return;
  }
  if (key === 'escape') {
    if (state.id) closeVoucher();
    else if (t === search) { filter('',state.exceptions); search.blur(); }
    return;
  }
  if (key === 'tab' && inspector.getAttribute('aria-modal') === 'true') {
    const focusable = $$('button:not(:disabled),input:not(:disabled)',inspector)
      .filter(el => el.tabIndex >= 0 && !el.closest('[hidden]'));
    const target = e.shiftKey ? focusable.at(-1) : focusable[0];
    if (t === (e.shiftKey ? focusable[0] : focusable.at(-1))) {
      e.preventDefault();
      target?.focus();
    }
    return;
  }
  if (t.matches('input,textarea')) {
    if (key === 'enter' && t === search) openRow(orderedRows()[0]);
    return;
  }
  if (t.matches('[role="radio"]') && ['arrowleft','arrowright'].includes(key)) {
    e.preventDefault();
    const group = t.closest('[role="radiogroup"]'), buttons = $$('button',group);
    buttons[(buttons.indexOf(t)+(key === 'arrowright' ? 1 : -1)+buttons.length)%buttons.length].click();
    return;
  }
  if (['1','2','3'].includes(key)) return changeMode(Object.keys(tracks)[Number(key)-1]);
  if (key === 'i') return toggleTheme();
  if (key === 'c') return cycleSignal();
  if (key === '/') {
    e.preventDefault();
    if (inspector.getAttribute('aria-modal') === 'true') guarded(() => { select(null); search.focus(); });
    else search.focus();
    return;
  }
  if (['j','k','arrowdown','arrowup'].includes(key)) {
    e.preventDefault();
    const step = key === 'j' || key === 'arrowdown' ? 1 : -1;
    if (state.id && inspector.contains(t)) return stepRecord(step);
    const items = $$('.entry'), index = items.indexOf(t.closest('.entry'));
    items[Math.min(items.length-1,Math.max(0,index+step))]?.focus();
  } else if (key === 'enter' && t.matches('.entry')) {
    e.preventDefault();
    openRow(rows().find(r => r.id === t.dataset.recordId));
  }
});
window.addEventListener('resize',positionMenu);
const desktop = matchMedia('(min-width:1025px)');
desktop.addEventListener('change',() => { columnHeaders(); syncOverlay(); });
new ResizeObserver(() => {
  const height = $('header').getBoundingClientRect().bottom + window.scrollY;
  root.style.setProperty('--chrome',height+'px');
}).observe($('header'));
$('.voucher-scroll').addEventListener('scroll',positionMenu);
$('#academy').textContent = `${db.meta.academy} · ${db.meta.period}`;
$('#month').textContent = db.meta.period.slice(-2);
$('#as-of').textContent = `원장 기준 ${db.meta.asOf} · 담당 ${actor}`;
$('#print-actor').textContent = `작성자 · ${actor}`;
syncAppearance();
loadHistory();
updateClock();
setInterval(updateClock,1000);
summary();
renderLedger();
})();
