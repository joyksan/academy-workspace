'use strict';

// GRAMMAR_V2 §2.7 / §6 and the shared seed define this in-memory ledger.
// Keep the receipt balance, invoice posting and voucher history in one commit.
const book = structuredClone(window.RECONCILE_SEED);
const $ = (selector, root = document) => root.querySelector(selector);
const $$ = (selector, root = document) => Array.from(root.querySelectorAll(selector));
const esc = value => String(value ?? '').replace(/[&<>"']/g, ch => ({
  '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'
})[ch]);
const moneyFormat = new Intl.NumberFormat('ko-KR');
const fmt = value => moneyFormat.format(value).replace('-', '−');
const signed = value => (value > 0 ? '+' : '') + fmt(value);
const num = value => '<span data-numeric>' + esc(value) + '</span>';
const sum = (rows, read) => rows.reduce((total, row) => total + read(row), 0);
const invoice = id => book.invoices.find(item => item.id === id);
const due = item => item.amount - item.received;
const tracks = {
  receipt: { index:'01', label:'RECEIPT', title:'입금 배분', rows:book.receipts },
  line: { index:'02', label:'SETTLEMENT', title:'정산 대조', rows:book.lines },
  request: { index:'03', label:'REFUND', title:'환불 결재', rows:book.requests }
};
const state = {
  mode:'receipt', id:'', query:'', only:false, sort:'', direction:1,
  checked:new Set(), reviewed:new Set(), audit:new Map(), draft:null, dirty:false, busy:false
};
const inspector = $('[data-role="inspector"]');
const search = $('[data-role="search-input"]');
const palette = $('[data-role="command-palette"]');
const guard = $('#guard');
const actor = book.meta.actor.split(' · ')[0];
const clock = new Intl.DateTimeFormat('en-GB', {
  timeZone:'Asia/Seoul', hour:'2-digit', minute:'2-digit', second:'2-digit', hourCycle:'h23'
});
const dateKst = new Intl.DateTimeFormat('sv-SE', {timeZone:'Asia/Seoul'});
const nowTime = () => clock.format(new Date());
const bands = [
  [240,'Astronomical Dawn','새벽 마감 전','#0B1026 #1B2350 #3A3F7A #6E5A93'],
  [345,'Blue Hour','이른 개원 준비','#1E2A5A #3E5A9A #8FA6CF #D7C3D3'],
  [390,'First Light','개원 준비','#4B5E9C #A58CB8 #F2A7A0 #FFD3A5'],
  [465,'Morning Haze','등원·오전 수납','#8FB8E0 #BFD6EC #E8EEF3 #F7EFE2'],
  [660,'High Noon','정오 수납·점검','#2D7FD3 #5FA4E8 #A9CFF3 #E9F4FD'],
  [870,'Afternoon Gold','오후 수납 · 16:00 은행 마감 임박','#6FA3D8 #B9C9D9 #EBD7B1 #F6C58A'],
  [1020,'Golden Hour','정산 대조 마감','#F2C14E #F29A4A #E8644C #A63D55'],
  [1090,'Sunset Fire','일일 정산 마감','#2B1B4A #8A2F5E #E8554A #FFB45E'],
  [1120,'Dusk Violet','야간 환불·결재 마감','#141B3D #3D2C6B #8C4F8E #E58A86'],
  [1260,'Midnight','심야 자동 마감','#04060F #0A1024 #14213F #22355E']
];
let preview = null;
let displayedBand = '';
const bandLabel = i => String(i + 1).padStart(2,'0') + '/10 ' + bands[i][1];
function updateSky() {
  const time = nowTime();
  $('#clock').textContent = 'KST ' + time;
  const minute = Number(time.slice(0,2)) * 60 + Number(time.slice(3,5));
  const live = bands.findLastIndex(band => minute >= band[0]);
  const index = preview ?? (live < 0 ? 9 : live);
  const key = index + '/' + preview;
  if (displayedBand === key) return;
  displayedBand = key;
  const colors = bands[index][3].split(' ');
  $('.sky-ribbon').style.backgroundImage = 'linear-gradient(90deg,' + colors.join(',') + ')';
  $$('.sky .sky-chip').forEach((chip,i) => { chip.style.backgroundColor = colors[i]; });
  $('#sky-band').textContent = bandLabel(index);
  $('.sky-preview').hidden = preview === null;
  $('#cutoff').textContent = bands[index][2];
}
function status(row, mode = state.mode) {
  if (mode === 'receipt') return row.remaining > 0 ? 'action' : 'complete';
  if (mode === 'line') return row.confirmed ? 'complete' : row.actual == null ? 'pending' : 'action';
  if (row.state === 'done') return 'complete';
  if (row.allowed === false || row.state === 'declined') return 'rejected';
  return row.allowed === true ? 'pending' : 'action';
}
const isOpen = (r,mode) => ['action','pending'].includes(status(r,mode));
const names = {
  receipt:{action:'미배분',complete:'배분 완료'},
  line:{action:'입금 차이',pending:'미확인',complete:'대사 완료'},
  request:{action:'결재 대기',pending:'승인 · 실행 대기',complete:'환불 완료',rejected:'반려'}
};
function statusText(row,mode = state.mode) {
  return row.state === 'declined' ? '환불 거절' : names[mode][status(row,mode)];
}
function badge(row) {
  const key = status(row);
  return '<span class="badge ' + key + '"><span aria-hidden="true">' +
    ({action:'◈',pending:'○',complete:'●',rejected:'✕'})[key] + '</span>' + statusText(row) + '</span>';
}
const current = () => tracks[state.mode].rows.find(row => row.id === state.id);
const party = row => row.payer ?? row.merchant ?? row.name;
const amount = row => row.amount ?? row.net ?? row.payment.amount;
const day = row => row.day ?? row.dueDay;
const delta = row => row.actual == null ? null : row.actual - row.net;
function refundLimit(row) {
  const basis = row.snapshot.basis;
  return basis ? Math.max(0,Math.floor(basis.paid * basis.numerator / basis.denominator) - basis.previousRefunded) : null;
}
function deviation(row, mode = state.mode) {
  if (mode === 'receipt') return row.remaining;
  if (mode === 'line') return delta(row);
  const limit = refundLimit(row);
  return limit == null ? null : Math.max(0,row.payment.amount - limit);
}
function visibleRows() {
  const term = state.query.trim().toLocaleLowerCase();
  const rows = tracks[state.mode].rows.filter(r => (!state.only || isOpen(r,state.mode)) &&
    [r.id,party(r),day(r),r.reference,r.account,r.issuer,r.invoice,r.bankReceipt,r.orderId,r.bankReference,
      r.title,statusText(r)].some(value => value && String(value).toLocaleLowerCase().includes(term)));
  if (!state.sort) return rows;
  const read = {day,amount,difference:deviation,status:statusText}[state.sort];
  return rows.sort((a,b) => {
    const x = read(a), y = read(b);
    if (x == null || y == null) return Number(x == null) - Number(y == null);
    return state.direction * (typeof x === 'number' ? x - y : x.localeCompare(y,'ko'));
  });
}
const filled = 'var(--ink-1)', signal = 'var(--signal)', neutral = 'var(--hairline)';
function bar(parts, maximum, label) {
  let x = 0;
  const rects = parts.map(([value,fill]) => {
    const width = Math.max(0,Math.min(100 - x,value / (maximum || 1) * 100));
    const rect = '<rect x="' + x + '" y="1" width="' + width + '" height="4" fill="' + fill + '"/>';
    x += width;
    return rect;
  });
  return '<svg data-telemetry role="img" aria-label="' + esc(label) + '" viewBox="0 0 100 6" preserveAspectRatio="none"><path d="M0 3H100" stroke="' + neutral + '" stroke-width="1"/>' + rects.join('') + '</svg>';
}
function deltaBar(diff, magnitude) {
  const ratio = Math.min(Math.abs(diff ?? 0) / Math.max(magnitude,1),1) * 48;
  const end = 50 + Math.sign(diff ?? 0) * ratio;
  return '<svg data-telemetry role="img" aria-label="' + (diff == null ? '실입금 미확인' : '입금 차이 ' + signed(diff)) +
    '" viewBox="0 0 100 8" preserveAspectRatio="none"><path d="M0 4H100" stroke="' + neutral +
    '"/><path d="M50 0V8" stroke="' + filled + '"/><path d="M50 4H' + end + '" stroke="' + signal + '" stroke-width="4"/></svg>';
}
function metrics(mode) {
  const rows = tracks[mode].rows;
  const done = rows.filter(r => status(r,mode) === 'complete').length;
  const open = rows.filter(r => isOpen(r,mode)).length;
  let label, value;
  if (mode === 'receipt') { label = '미배분 ' + open + '건'; value = fmt(sum(rows,r => r.remaining)) + '원'; }
  if (mode === 'line') {
    label = '차이 ' + rows.filter(r => delta(r) != null && delta(r) !== 0).length + '건 · 미확인 ' + rows.filter(r => r.actual == null).length + '건';
    value = 'Δ ' + signed(sum(rows,r => delta(r) ?? 0)) + '원';
  }
  if (mode === 'request') {
    const waiting = rows.filter(r => status(r,mode) === 'action').length;
    label = '결재 대기 ' + waiting + '건 · 실행 대기 ' + (open - waiting) + '건';
    value = fmt(sum(rows.filter(r => isOpen(r,mode)),r => r.payment.amount)) + '원';
  }
  return {done,open,total:rows.length,label,value};
}
function renderSummary() {
  let completed = 0, total = 0;
  const tabs = [], cards = [];
  for (const [mode,track] of Object.entries(tracks)) {
    const m = metrics(mode);
    completed += m.done; total += m.total;
    const rate = (100 * m.done / m.total).toFixed(1) + '%';
    cards.push('<button class="track-card" data-track="' + mode + '" aria-label="' + track.title + ' 원장 열기"><span class="card-top"><span><span class="serial" data-numeric>' + track.index + '</span> ' + track.title + '</span><span aria-hidden="true">↗</span></span>' +
      '<span class="card-rate"><strong data-numeric>' + rate + '</strong><small data-numeric>' + m.done + '/' + m.total + '</small></span><span class="scale" data-numeric>0%' +
      bar([[m.done,filled],[m.open,signal]],m.total,'완료 ' + rate + ' · 미처리 ' + m.open + '건') +
      '100%</span><span class="card-detail' + (m.open ? ' exception' : '') + '">' + m.label + '　<b data-numeric>' + m.value + '</b></span></button>');
    tabs.push('<button data-mode="' + mode + '" aria-pressed="' + (state.mode === mode) + '">' + track.index + ' ' + track.title + '<span data-numeric class="' + (m.open ? 'counter' : '') + '" aria-label="미처리 ' + m.open + '건">' + m.open + '</span></button>');
  }
  $('#cards').innerHTML = cards.join('');
  $('#tracks').innerHTML = tabs.join('');
  $('#overall').textContent = '전체 완료 ' + completed + ' / ' + total + '　' + (100 * completed / total).toFixed(1) + '%';
}
function groupHead(title,axis,mid,max) {
  return '<div class="group-head"><h3>' + title + '</h3><span class="ruler" data-numeric><span>0</span> / <span>' +
    mid + '</span> / <span>' + max + '</span></span><span class="axis-unit">' + axis + '</span></div>';
}
function sortButton(key,label,cls='') {
  const active = state.sort === key;
  return '<button class="' + cls + '" data-sort="' + key + '" aria-label="' + label + ' 정렬" aria-pressed="' + active + '">' + label +
    '<span class="sortmark" aria-hidden="true">' + (active ? state.direction === 1 ? ' ↑' : ' ↓' : ' ↕') + '</span></button>';
}
function rowMarkup(r) {
  let chart;
  const diff = deviation(r);
  if (state.mode === 'receipt') {
    chart = bar([[r.amount-r.remaining,filled],[r.remaining,signal]],r.purpose === 'settlement' ? 2500000 : 700000,'입금 ' + fmt(r.amount) + '원 · 미배분 ' + fmt(r.remaining) + '원');
  } else if (state.mode === 'line') {
    chart = deltaBar(diff,Math.max(...book.lines.map(l => Math.abs(delta(l) ?? 0))));
  } else {
    chart = refundChart(r);
  }
  const difference = diff == null ? '—' : state.mode === 'receipt' ? fmt(diff) : signed(diff);
  let splitDiff = '';
  if (diff) {
    const label = {receipt:'미배분 ' + difference,line:'Δ ' + difference,request:difference + ' 초과'}[state.mode];
    splitDiff = '<small class="split-diff">' + label + '</small>';
  }
  return '<div class="record" tabindex="0" role="group" aria-label="' + esc(r.id + ' ' + party(r)) + '" data-record-id="' + r.id + '" data-selected="' + (r.id === state.id) +
    '" data-status="' + status(r) + '" data-exception="' + isOpen(r,state.mode) + '">' +
    '<label class="check-cell"><input type="checkbox" data-bulk-check="' + r.id + '" aria-label="' + r.id + ' 검토 선택"' + (state.checked.has(r.id) ? ' checked' : '') + '></label>' +
    '<span class="record-id" data-numeric>' + r.id + '</span><span class="wide date" data-numeric>' + esc(day(r)) + '</span>' +
    '<span class="party" title="' + esc(party(r)) + '">' + esc(party(r)) + '</span><span class="wide chart">' + chart + '</span>' +
    '<span class="right money" data-numeric>' + fmt(amount(r)) + splitDiff + '</span><span class="right difference' + (diff ? ' exception' : '') + '" data-numeric>' +
    (state.mode === 'line' && diff ? 'Δ ' : '') + difference +
    (state.mode === 'request' && diff > 0 ? ' 초과' : '') + '</span><span class="state-cell">' + badge(r) +
    (state.reviewed.has(r.id) ? '<span class="review-mark" title="검토 확인">✓</span>' : '') + '</span></div>';
}
function renderBulk() {
  $('#bulk').hidden = state.checked.size === 0;
  $('#bulk-count').textContent = '검토 ' + state.checked.size + '건';
}
function placeSortButtons() {
  const slot = $('#toolbar-date-sort');
  const split = window.innerWidth > 1024 && Boolean(current());
  const tablet = window.innerWidth > 768 && window.innerWidth <= 1024;
  for (const [key,inToolbar,next] of [['day',tablet || split,'.party-label'],['difference',split,'[data-sort="status"]']]) {
    const button = $('[data-sort="' + key + '"]');
    if (inToolbar && button.parentElement !== slot) slot.append(button);
    if (!inToolbar && button.parentElement === slot) $('#columns ' + next).before(button);
  }
}
function renderLedger() {
  const mode = state.mode, track = tracks[mode], rows = visibleRows(), m = metrics(mode);
  $('#ledger-index').textContent = track.index + ' ' + track.label;
  $('#ledger-title').textContent = track.title + ' 원장';
  $('#ledger-total').innerHTML = ({receipt:'미배분 합계',line:'입금 차이 합계',request:'결재·실행 대기액'})[mode] +
    '<b data-numeric class="' + (m.open ? 'exception' : '') + '">' + m.value + '</b>';
  $('#count').textContent = rows.length + '건 / ' + track.rows.length + '건';
  $('[data-action="filter-exception"]').setAttribute('aria-pressed',state.only);
  $('#toolbar-date-sort').replaceChildren();
  $('#columns').innerHTML = '<span class="check-label"></span><span class="id-label">전표번호</span>' +
    sortButton('day','일자','wide date') + '<span class="party-label">' + (mode === 'line' ? '가맹점' : '대상') + '</span><span class="wide chart">' +
    ({receipt:'입금액 · 배분 현황',line:'입금 차이 Δ',request:'신청액 · 반환 기준'})[mode] + '</span>' +
    sortButton('amount','금액','right') + sortButton('difference','예외/차액','right difference') + sortButton('status','상태');
  if (mode === 'receipt') {
    $('#entries').innerHTML = [false,true].map(settlement => {
      const group = rows.filter(r => (r.purpose === 'settlement') === settlement);
      if (!group.length) return '';
      return (settlement ? groupHead('PG·단말 일괄 정산 입금','0원–250만 원 축','125만','250만') :
        groupHead('개별 수강료 입금','0원–70만 원 축','35만','70만')) + group.map(rowMarkup).join('');
    }).join('');
  } else $('#entries').innerHTML = rows.map(rowMarkup).join('');
  $('[data-role="empty-state"]').hidden = rows.length > 0;
  $('#empty-title').textContent = state.query ? '검색 결과가 없습니다.' : m.done === m.total ? '100% 완료 · 남은 예외가 없습니다.' : '남은 예외가 없습니다.';
  placeSortButtons();
  renderBulk();
}
function refundChart(r) {
  const basis = r.snapshot.basis, limit = refundLimit(r), paid = basis?.paid ?? r.snapshot.received;
  const prior = basis?.previousRefunded ?? r.snapshot.refunded;
  const scale = Math.max(paid,prior + r.payment.amount,1);
  const normal = Math.min(r.payment.amount,limit ?? Math.max(0,paid - prior));
  const marker = limit == null ? '' : '<path d="M' + (prior + limit) / scale * 100 + ' 0v6" stroke="var(--ink-1)"/>';
  return bar([[prior,neutral],[normal,filled],[r.payment.amount-normal,signal]],scale,
    '신청 ' + fmt(r.payment.amount) + '원 · 반환 기준 ' + (limit == null ? '미확인' : fmt(limit) + '원')).replace('</svg>',marker + '</svg>');
}
function audit(id,message) {
  if (!state.audit.has(id)) state.audit.set(id,[]);
  state.audit.get(id).push({time:nowTime(),actor,message});
}
function details(items) {
  return '<dl class="details">' + items.filter(([,value]) => value != null && value !== '').map(([key,value]) =>
    '<dt>' + esc(key) + '</dt><dd data-numeric>' + esc(value) + '</dd>').join('') + '</dl>';
}
function section(label,content) {
  return '<section class="v-section"><h3>' + label + '</h3>' + content + '</section>';
}
function voucherSummary(items) {
  return '<div class="voucher-summary"><span class="label">DETAILS</span><dl>' +
    items.map(([label,value]) => '<div><dt>' + esc(label) + '</dt><dd data-numeric>' + esc(value) + '</dd></div>').join('') + '</dl></div>';
}
function invoiceDetails(id) {
  const item = invoice(id);
  return item ? details([['원 청구',id],['학생',item.student + ' · ' + item.name],['과목',item.title],
    ['청구액',fmt(item.amount) + '원'],['실납부 / 기환불',fmt(item.received) + ' / ' + fmt(item.refunded) + '원']]) : '';
}
function traceButton(id,label) {
  return '<button class="trace" data-jump="' + id + '">' + esc(label) + ' ' + num(id) + ' 열기 →</button>';
}
function newDraft(r) {
  return {action:'single',invoice:'',secondInvoice:'',amount:'',secondAmount:'',reason:'',
    posting:r.invoice ?? '',bankReceipt:r.bankReceipt ?? '',actual:r.actual ?? '',decision:''};
}
const currency = value => value === '' ? '' : fmt(value);
function amountField(key,label) {
  return '<label class="field">' + label + ' · 원<input data-field="' + key + '" data-numeric inputmode="numeric" autocomplete="off" value="' + currency(state.draft[key]) + '" placeholder="0"></label>';
}
const reasonField = () => '<label class="field">처리 근거<input data-field="reason" autocomplete="off" value="' + esc(state.draft.reason) + '" placeholder="확인한 내용 입력"></label>';
function radios(key,label,options) {
  return '<div class="segments" role="radiogroup" aria-label="' + label + '" data-field="' + key + '">' +
    options.map(([value,text],i) => {
      const active = state.draft[key] === value;
      return '<button role="radio" aria-checked="' + active + '" tabindex="' + (active || (!state.draft[key] && i === 0) ? 0 : -1) +
        '" data-value="' + value + '"' + (value === 'split' ? ' data-action="add-split"' : '') + '>' + text + '</button>';
    }).join('') + '</div>';
}
function matchesSettlement(bank,line) {
  return bank.purpose === 'settlement' && (bank.reference === line.bankReference || bank.payer.includes(line.merchant));
}
function optionsFor(key,r) {
  if (key === 'posting') {
    const choices = book.postings.filter(p => p.merchant === r.merchant &&
      (p.evidence === r.reference || (p.paymentKey && p.paymentKey === r.paymentKey) || p.invoice === r.orderId))
      .map(p => ({id:p.invoice,label:p.name + ' · ' + p.title,value:p.amount}));
    if (r.invoice && !choices.some(p => p.id === r.invoice)) {
      const item = invoice(r.invoice);
      if (item) choices.push({id:item.id,label:item.name + ' · ' + item.title,value:r.gross});
    }
    return choices;
  }
  if (key === 'bankReceipt') {
    return book.receipts.filter(b => matchesSettlement(b,r) && b.remaining > 0)
      .map(b => ({id:b.id,label:b.payer,value:b.remaining}));
  }
  return book.invoices.filter(i => i.provider === 'manual' && due(i) > 0)
    .map(i => ({id:i.id,label:i.name + ' · ' + i.title,value:due(i)}));
}
function combo(key,label,r) {
  const selected = optionsFor(key,r).find(item => item.id === state.draft[key]);
  return '<div class="field combobox" data-field="' + key + '"><span id="label-' + key + '">' + label +
    '</span><button role="combobox" aria-labelledby="label-' + key + ' choice-' + key + '" aria-haspopup="listbox" aria-expanded="false" aria-controls="list-' + key +
    '" class="combo-trigger"><span id="choice-' + key + '">' + (selected ? esc(selected.label) : '선택하세요') +
    '</span><span>' + (selected ? num(fmt(selected.value)) : '') + ' ▾</span></button><div class="combo-menu" popover="manual" hidden>' +
    '<input class="option-search" aria-label="' + label + ' 후보 검색" placeholder="이름 또는 번호 검색" autocomplete="off"><div role="listbox" aria-labelledby="label-' +
    key + '" id="list-' + key + '" class="options"></div></div></div>';
}
function receiptForm(r) {
  let html = voucherSummary([['기배분',fmt(r.amount-r.remaining) + '원'],['미배분',fmt(r.remaining) + '원']]);
  if (r.purpose === 'settlement') {
    const linked = book.lines.filter(l => l.bankReceipt === r.id);
    const candidates = book.lines.filter(l => !l.confirmed && matchesSettlement(r,l));
    html += section('정산 명세',linked.map(l => traceButton(l.id,'연결 정산')).join('') +
      candidates.map(l => traceButton(l.id,'대조 후보')).join(''));
  } else if (r.remaining) {
    const allocation = (invoiceKey,amountKey,label) => '<div class="field-pair">' +
      combo(invoiceKey,label + ' 청구',r) + amountField(amountKey,label + ' 배분액') + '</div>';
    html += section('청구별 배분',radios('action','배분 방식',[['single','단일 배분'],['split','분할 배분']]) +
      allocation('invoice','amount','1차') +
      (state.draft.action === 'split' ? allocation('secondInvoice','secondAmount','2차') : '') + reasonField() +
      '<div class="projection"><div class="line-pair"><span>입력 금액</span><b data-role="amount-helper" data-numeric></b></div><div class="line-pair"><span>예상 미배분</span><b data-role="live-remaining" data-numeric></b></div><div id="allocation-flow"></div></div>');
  }
  html += section('전표 명세',details([['입금 계좌',r.account],['거래번호',r.reference],['입금일',r.day]]));
  const allocations = book.allocations.filter(a => a.receipt === r.id);
  const dispositions = book.dispositions.filter(d => d.receipt === r.id);
  if (allocations.length || dispositions.length) html += section('배분 내역', '<ul class="history">' +
    allocations.map(a => '<li>' + num(a.invoice) + ' · ' + esc(a.name + ' · ' + a.title) + '<br>' + num(fmt(a.amount) + '원') + ' · ' + esc(a.reason) + '</li>').join('') +
    dispositions.map(d => '<li>학생 이월 · ' + num(fmt(d.amount) + '원') + ' · ' + esc(d.reason) + '</li>').join('') + '</ul>');
  return html;
}
function lineForm(r) {
  const posting = book.postings.find(p => p.invoice === (state.draft.posting || r.orderId));
  let html = voucherSummary([['예정 입금',fmt(r.net) + '원'],['실입금',r.actual == null ? '미확인' : fmt(r.actual) + '원']]);
  if (r.confirmed) {
    html += section('입금 대조',deltaBar(delta(r),r.net) + traceButton(r.bankReceipt,'연결 통장 입금'));
  } else {
    const bankId = state.draft.bankReceipt || r.bankReceipt;
    const candidates = bankId ? [bankId] : optionsFor('bankReceipt',r).map(bank => bank.id);
    const links = candidates.map(id => traceButton(id,'연결 통장 입금')).join('');
    html += section('입금 대조',combo('posting','수납 전표',r) + combo('bankReceipt','통장 입금',r) +
      '<div class="field-pair actual-reason">' + amountField('actual','실입금액') + reasonField() + '</div>' +
      '<div class="projection" id="delta-reading"></div>');
    if (links) html += section(bankId ? '연결 입금' : '통장 입금 후보',links);
  }
  return html + section('전표 명세',details([['거래번호',r.reference],['거래일 / 예정일',r.tradeDay + ' / ' + r.dueDay],
    ['카드사',r.issuer],['매출 − 수수료',fmt(r.gross) + ' − ' + fmt(r.fee) + '원']])) +
    section('수납 근거',invoiceDetails(state.draft.posting || r.orderId) +
      details([['수납 참조번호',posting?.reference],['주문번호',r.orderId],['결제 식별자',r.paymentKey],['통장 거래번호',r.bankReference]]));
}
function requestForm(r) {
  const basis = r.snapshot.basis, stage = status(r), limit = refundLimit(r);
  let html = voucherSummary([['반환 기준액',basis ? fmt(limit) + '원' : '미확인'],
    ['신청액 − 기준액',basis ? signed(r.payment.amount-limit) + '원' : '미확인']]);
  if (stage === 'action') {
    const caution = state.draft.decision === 'no' ? '<p class="decision-caution">반려 선택 시 사유 입력 필수 · 지급 실행 차단</p>' : '';
    html += section('결재 결과',radios('decision','결재 결과',[['yes','승인'],['no','반려']]) + caution + reasonField());
  } else {
    html += section('결재 결과',details([['상태',statusText(r)],['결재 근거',r.decisionReason]]));
  }
  html += section('전표 명세',details([['신청 사유',r.payment.reason],['대상 과목',r.snapshot.targetTitle || r.title],
    ['실납부 / 기환불',fmt(basis?.paid ?? r.snapshot.received) + ' / ' + fmt(basis?.previousRefunded ?? r.snapshot.refunded) + '원']]));
  if (basis) html += section('반환 기준',details([['반환 사유 발생일',basis.causeDay],
    ['수업 경과',basis.elapsedMinutes + '분 / ' + r.snapshot.tuition.totalMinutes + '분'],
    ['반환 비율',basis.numerator + '/' + basis.denominator]]) + refundChart(r));
  return html + section('청구 내역',invoiceDetails(r.invoice));
}
function editable(r) {
  return isOpen(r,state.mode) && r.purpose !== 'settlement';
}
function renderVoucher() {
  const r = current(), open = Boolean(r);
  inspector.hidden = !open;
  inspector.dataset.empty = String(!open);
  inspector.dataset.open = String(open);
  $('.workspace').classList.toggle('split',open);
  $('.veil').hidden = !open;
  syncOverlay();
  if (!open) {
    delete inspector.dataset.recordId;
    $('#voucher-body').replaceChildren();
    return;
  }
  inspector.dataset.recordId = r.id;
  const rows = visibleRows(), index = rows.indexOf(r);
  $('[data-action="prev-record"]').disabled = index <= 0;
  $('[data-action="next-record"]').disabled = index < 0 || index === rows.length - 1;
  const content = {receipt:receiptForm,line:lineForm,request:requestForm}[state.mode](r);
  $('#voucher-body').innerHTML = '<div class="voucher-title"><div class="line-pair">' + num(r.id) + badge(r) + '</div><div class="voucher-figures"><h2>' +
    esc(party(r)) + '</h2><div class="voucher-amount" data-numeric>' + fmt(amount(r)) + '원</div></div></div>' + content +
    section('<span class="label">AUDIT</span> 처리 이력','<ul class="history">' + (state.audit.get(r.id) ?? []).slice().reverse().map(log =>
      '<li>' + num('KST ' + log.time) + ' · ' + esc(log.actor) + ' · ' + esc(log.message) + '</li>').join('') + '</ul>');
  $('#voucher-state').textContent = statusText(r);
  const submit = $('[data-action="submit-command"]');
  submit.hidden = !editable(r);
  submit.textContent = {receipt:'배분 확정',line:'입금 대조 저장',request:r.allowed ? '승인된 환불 실행' : '결재 결과 저장'}[state.mode];
  syncDraft();
}
function splits(draft) {
  const result = [[draft.invoice,Number(draft.amount)]];
  if (draft.action === 'split') result.push([draft.secondInvoice,Number(draft.secondAmount)]);
  return result;
}
function validate(r,d) {
  if (!editable(r)) return {ready:false};
  const reason = d.reason.trim();
  if (state.mode === 'receipt') {
    const entries = splits(d);
    if (sum(entries,e => e[1]) > r.remaining) return {error:'배분 가능 잔액을 초과했습니다.'};
    if (d.action === 'split' && d.invoice && d.invoice === d.secondInvoice) return {error:'2차 배분에는 다른 청구를 선택해 주세요.'};
    if (entries.some(([id,value]) => id && value > due(invoice(id)))) return {error:'선택한 청구의 미수 잔액을 초과했습니다.'};
    return {ready:reason && entries.every(([id,value]) => id && Number.isSafeInteger(value) && value > 0)};
  }
  if (state.mode === 'line') {
    const bank = optionsFor('bankReceipt',r).find(b => b.id === d.bankReceipt);
    if (d.actual !== '' && d.actual !== r.net) return {error:'입금 차이가 남아 있습니다. 실입금액을 확인해 주세요.'};
    if (bank && d.actual > bank.value) return {error:'통장 입금의 미배분 잔액을 초과했습니다.'};
    return {ready:reason && d.actual === r.net && bank && optionsFor('posting',r).some(p => p.id === d.posting)};
  }
  if (r.approver !== book.actor || r.owner === book.actor) return {error:'지정된 결재 담당자를 확인해 주세요.'};
  if (r.allowed == null) {
    if (d.decision === 'no' && !reason) return {error:'반려 사유를 입력해 주세요.'};
    return {ready:d.decision && reason};
  }
  const item = invoice(r.invoice);
  if (r.payment.amount > item.received - item.refunded) return {error:'환불 가능 잔액을 초과했습니다.'};
  return {ready:r.state === 'approved'};
}
function koreanAmount(value) {
  if (value < 10000) return fmt(value) + '원';
  const rest = value % 10000;
  return fmt(Math.floor(value / 10000)) + '만' + (rest ? ' ' + fmt(rest) : '') + ' 원';
}
function syncDraft() {
  const r = current(), d = state.draft;
  const check = validate(r,d);
  const alert = $('[role="alert"]',inspector);
  alert.hidden = !check.error;
  alert.textContent = check.error || '';
  $('[data-action="submit-command"]').disabled = state.busy || !check.ready;
  if ($('#allocation-flow')) {
    const entries = splits(d), total = sum(entries,e => e[1]), remaining = r.remaining-total;
    $('[data-role="amount-helper"]').textContent = koreanAmount(total);
    $('[data-role="live-remaining"]').textContent = fmt(r.remaining) + '원 → ' + fmt(remaining) + '원';
    $('#allocation-flow').innerHTML = bar([[r.amount-r.remaining,filled],[entries[0][1],'var(--ink-2)'],
      [entries[1]?.[1] ?? 0,'var(--ink-3)'],[remaining,signal]],r.amount,'기배분 · 이번 배분 · 미배분 ' + fmt(remaining) + '원');
  }
  if ($('#delta-reading')) {
    const diff = d.actual === '' ? null : d.actual - r.net;
    $('#delta-reading').innerHTML = '<div class="line-pair">입금 차이 Δ ' + num(diff == null ? '미확인' : signed(diff) + '원') + '</div>' + deltaBar(diff,r.net);
  }
}
function commit() {
  const r = current(), d = state.draft;
  if (state.busy || !r || !validate(r,d).ready) return;
  state.busy = true;
  inspector.setAttribute('aria-busy','true');
  inspector.inert = true;
  search.disabled = true;
  const submit = $('[data-action="submit-command"]');
  submit.disabled = true;
  submit.textContent = '저장 중';
  const mode = state.mode, reason = d.reason.trim();
  setTimeout(() => {
    let message;
    if (mode === 'receipt') {
      for (const [id,value] of splits(d)) {
        const item = invoice(id);
        book.allocations.push({id:'ALLOC-LOCAL-' + (book.allocations.length+1),receipt:r.id,invoice:id,
          title:item.title,name:item.name,day:dateKst.format(new Date()),amount:value,reason,reverses:null,reversed:false});
        item.received += value;
        r.remaining -= value;
      }
      message = '배분 확정 · 미배분 ' + fmt(r.remaining) + '원';
    } else if (mode === 'line') {
      const bank = book.receipts.find(b => b.id === d.bankReceipt);
      Object.assign(r,{actual:d.actual,day:bank.day,confirmed:true,invoice:d.posting,bankReceipt:bank.id,bankReference:bank.reference});
      bank.remaining -= d.actual;
      message = '입금 대조 완료 · ' + fmt(d.actual) + '원';
      audit(bank.id,r.id + ' · ' + message);
    } else if (r.allowed == null) {
      r.allowed = d.decision === 'yes';
      Object.assign(r,{state:r.allowed ? 'approved' : null,decisionReason:reason,decidedBy:book.actor});
      message = statusText(r);
    } else {
      invoice(r.invoice).refunded += r.payment.amount;
      r.state = 'done';
      message = '환불 완료 · ' + fmt(r.payment.amount) + '원';
    }
    audit(r.id,message + (reason ? ' · ' + reason : ''));
    state.busy = false;
    state.dirty = false;
    inspector.inert = false;
    inspector.removeAttribute('aria-busy');
    search.disabled = false;
    if (!visibleRows().includes(r)) clearSelection();
    else state.draft = newDraft(r);
    renderSummary(); renderLedger(); renderVoucher();
    $('#notice').textContent = r.id + ' · ' + message;
    if (current()) focusVoucher(); else search.focus();
  },150);
}
let continuation = null;
let lastField = null;
let composing = false;
let paletteOrigin = null;
let skyOnly = false;
let activeCombo = null;

function syncOverlay() {
  const modal = !inspector.hidden && window.innerWidth <= 1024;
  for (const element of [$('header'),$('[data-role="ledger"]'),$('.footline')]) element.inert = modal;
  if (modal) {
    inspector.setAttribute('role','dialog');
    inspector.setAttribute('aria-modal','true');
  } else {
    inspector.removeAttribute('role');
    inspector.removeAttribute('aria-modal');
  }
}
function focusVoucher() {
  $('[data-action="close-drawer"]',inspector).focus({preventScroll:true});
}
function guarded(fn) {
  if (state.busy || guard.open) return;
  if (!state.dirty) return fn();
  continuation = fn;
  guard.showModal();
  $('[data-action="stay"]').focus();
}
function resolveGuard(discard) {
  const move = continuation;
  continuation = null;
  guard.close();
  if (discard && move) { state.dirty = false; move(); }
  else if (lastField?.isConnected) lastField.focus();
  else if (current()) focusVoucher();
}
function clearSelection() {
  closeCombo(false);
  state.id = ''; state.draft = null; state.dirty = false; lastField = null;
}
function closeVoucher() {
  if (!current()) return;
  const id = state.id;
  guarded(() => {
    clearSelection(); renderLedger(); renderVoucher();
    ($('.record[data-record-id="' + id + '"]') || search).focus({preventScroll:true});
  });
}
function selectRecord(r) {
  state.id = r.id; state.draft = newDraft(r); state.dirty = false;
  lastField = null; activeCombo = null;
  audit(r.id,'전표 조회');
  renderLedger(); renderVoucher();
  $('#voucher-body').scrollTop = 0;
  focusVoucher();
}
function openRow(id) {
  if (state.id === id) return;
  const r = tracks[state.mode].rows.find(item => item.id === id);
  if (r) guarded(() => selectRecord(r));
}
function changeMode(mode,id = '') {
  if (mode === state.mode && id === state.id) return;
  guarded(() => {
    clearSelection();
    Object.assign(state,{mode,only:false,query:'',sort:'',direction:1});
    state.checked.clear(); search.value = '';
    $('#notice').textContent = '';
    renderSummary();
    if (id) selectRecord(tracks[mode].rows.find(r => r.id === id));
    else { renderLedger(); renderVoucher(); $('[data-mode="' + mode + '"]').focus({preventScroll:true}); }
    $('[data-role="ledger"]').scrollTop = 0;
  });
}
function jump(id) {
  const mode = Object.keys(tracks).find(k => tracks[k].rows.some(r => r.id === id));
  if (mode) changeMode(mode,id);
}
function filterLedger(query,only,reset = false) {
  const oldQuery = state.query, oldOnly = state.only;
  state.query = query; state.only = only;
  const hidesSelection = current() && !visibleRows().includes(current());
  state.query = oldQuery; state.only = oldOnly;
  const apply = () => {
    Object.assign(state,{query,only});
    search.value = query;
    if (reset || hidesSelection) clearSelection();
    state.checked.clear();
    renderLedger();
    if (!current()) renderVoucher();
    else {
      const rows = visibleRows(), index = rows.indexOf(current());
      $('[data-action="prev-record"]').disabled = index <= 0;
      $('[data-action="next-record"]').disabled = index === rows.length - 1;
    }
    if (reset) search.focus();
  };
  if (state.busy) { search.value = oldQuery; return; }
  if (reset || hidesSelection) { search.value = oldQuery; guarded(apply); }
  else apply();
}
function moveRecord(step) {
  const rows = visibleRows(), at = rows.indexOf(current());
  if (rows[at+step]) openRow(rows[at+step].id);
}
function toggleTheme() {
  const root = document.documentElement;
  const dark = root.dataset.theme !== 'dark';
  root.dataset.theme = dark ? 'dark' : 'light';
  const button = $('[data-action="theme"]');
  button.setAttribute('aria-pressed',dark);
  button.textContent = dark ? '테마: 다크' : '테마: 라이트';
}
function toggleSignal() {
  const root = document.documentElement;
  const vermilion = root.dataset.signal === 'blue';
  root.dataset.signal = vermilion ? 'vermilion' : 'blue';
  const button = $('[data-action="signal"]');
  button.setAttribute('aria-pressed',vermilion);
  button.textContent = vermilion ? '강조: 버밀리온' : '강조: 블루';
}
function bulkConfirm() {
  if (!state.checked.size) return;
  guarded(() => {
    const ids = Array.from(state.checked);
    for (const id of ids) {
      state.reviewed.add(id);
      audit(id,'원장 검토 일괄 확정');
    }
    state.checked.clear();
    if (current()) state.draft = newDraft(current());
    renderLedger(); renderVoucher();
    $('#notice').textContent = ids.length + '건의 원장 검토를 확정했습니다.';
  });
}
function closeCombo(restore) {
  if (!activeCombo) return;
  const combo = activeCombo;
  activeCombo = null;
  const menu = $('.combo-menu',combo);
  menu.hidePopover?.();
  menu.hidden = true;
  $('[role="combobox"]',combo).setAttribute('aria-expanded','false');
  if (restore) $('[role="combobox"]',combo).focus();
}
function renderOptions(container) {
  const key = container.dataset.field;
  const term = $('.option-search',container).value.toLowerCase();
  const rows = optionsFor(key,current()).filter(i => (i.id + ' ' + i.label).toLowerCase().includes(term));
  $('.options',container).innerHTML = rows.map(i => {
    const chosen = state.draft[key] === i.id;
    return '<button role="option" class="option" data-value="' + i.id + '" aria-selected="' + chosen + '"><span>' + (chosen ? '● ' : '') +
      esc(i.label) + '<small data-numeric>' + i.id + '</small></span>' + num(fmt(i.value)) + '</button>';
  }).join('') || '<p>일치하는 후보가 없습니다.</p>';
}
function positionCombo() {
  if (!activeCombo) return;
  const menu = $('.combo-menu',activeCombo);
  const rect = $('[role="combobox"]',activeCombo).getBoundingClientRect();
  const pane = $('#voucher-body').getBoundingClientRect();
  if (rect.bottom < pane.top || rect.top > pane.bottom) return closeCombo(false);
  // A validation alert can raise the footer above the reserved bottom clearance.
  const above = Math.max(0,rect.top - 48);
  const below = Math.max(0,Math.min(window.innerHeight - rect.bottom - 68,pane.bottom - rect.bottom));
  const up = below < Math.min(236,above);
  menu.style.width = rect.width + 'px';
  menu.style.left = rect.left + 'px';
  menu.style.maxHeight = (up ? above : below) + 'px';
  menu.style.top = up ? 'auto' : rect.bottom + 'px';
  menu.style.bottom = up ? window.innerHeight - rect.top + 'px' : 'auto';
}
function openCombo(container) {
  if (activeCombo === container) return closeCombo(true);
  closeCombo(false); activeCombo = container;
  $('[role="combobox"]',container).setAttribute('aria-expanded','true');
  const menu = $('.combo-menu',container);
  menu.hidden = false;
  menu.showPopover?.();
  positionCombo();
  $('.option-search',container).value = '';
  renderOptions(container);
  $('.option-search',container).focus();
}
function setDraftChoice(container,value) {
  const key = container.dataset.field;
  if (state.draft[key] !== value) state.dirty = true;
  state.draft[key] = value;
  closeCombo(false);
  renderVoucher();
  const wrapper = $('[data-field="' + key + '"]',inspector);
  const control = $('[role="combobox"],[aria-checked="true"]',wrapper);
  control?.focus({preventScroll:true});
}
function formatInput(input) {
  const digits = input.value.replaceAll(',','');
  if (!/^\d*$/.test(digits) || (digits && !Number.isSafeInteger(Number(digits)))) {
    input.value = currency(state.draft[input.dataset.field]);
    return;
  }
  const before = input.value.slice(0,input.selectionStart).replaceAll(',','').length;
  const value = digits === '' ? '' : Number(digits);
  input.value = currency(value);
  let pos = 0, count = 0;
  while (pos < input.value.length && count < before) if (input.value[pos++] !== ',') count++;
  input.setSelectionRange(pos,pos);
  state.draft[input.dataset.field] = value;
}
function bandRange(index) {
  const time = minutes => [Math.floor(minutes / 60),minutes % 60].map(n => String(n).padStart(2,'0')).join(':');
  return time(bands[index][0]) + '–' + time(bands[(index + 1) % bands.length][0] - 1);
}
function commandList() {
  const commands = [{label:'AUTO (실시간 KST)',hint:'현재 시간대 복귀',run:() => setBand(null)}];
  bands.forEach((b,i) => commands.push({label:bandLabel(i),hint:b[2],band:i,run:() => setBand(i)}));
  if (skyOnly) return commands;
  const modes = Object.entries(tracks).map(([mode,t]) => ({label:t.title,hint:t.index + ' ' + t.label,run:() => changeMode(mode)}));
  const controls = [
    {label:'예외만 보기 전환',hint:'원장 필터',run:() => filterLedger(state.query,!state.only)},
    {label:'다크 모드 전환',hint:'I',run:toggleTheme},
    {label:'예외 강조색 전환',hint:'C',run:toggleSignal}
  ];
  const records = Object.values(tracks).flatMap(t => t.rows.map(r => ({label:r.id + ' · ' + party(r),hint:t.title,run:() => jump(r.id)})));
  return [...modes,...controls,...commands,...records];
}
let matches = [];
function renderCommands() {
  const term = $('#command-search').value.toLowerCase();
  matches = commandList().filter(c => [c.label,c.hint,c.band != null ? bandRange(c.band) : ''].join(' ').toLowerCase().includes(term));
  $('#commands').innerHTML = matches.map((c,i) => {
    let range = '', chips = '';
    if (c.band != null) {
      range = '<span class="band-range" data-numeric>' + bandRange(c.band) + ' KST</span>';
      chips = '<span class="chips" aria-hidden="true">' + bands[c.band][3].split(' ').map(color =>
        '<span class="sky-chip" data-atmosphere="ribbon" style="background-color:' + color + '"></span>').join('') + '</span>';
    }
    return '<button class="command" data-command="' + i + '"' + (c.band != null ? ' data-action="select-sky"' : '') + '><span>' + esc(c.label) + range +
      '</span><span class="command-hint"><small>' + esc(c.hint) + '</small>' + chips + '</span></button>';
  }).join('') || '<p>검색 결과가 없습니다.</p>';
}
function showPalette(sky) {
  if (guard.open || state.busy) return;
  if (palette.open) return closePalette();
  skyOnly = sky; paletteOrigin = document.activeElement;
  palette.dataset.view = sky ? 'sky' : 'commands';
  closeCombo(false);
  $('#palette-title').textContent = sky ? 'KST 시간대 미리보기' : '명령 검색';
  const input = $('#command-search');
  input.placeholder = sky ? 'KST 시간대 또는 마감 상태 검색' : '명령, 시간대, 전표 검색';
  input.setAttribute('aria-label',input.placeholder);
  input.value = ''; renderCommands();
  palette.showModal(); $('#command-search').focus();
}
function closePalette() {
  palette.close();
  if (paletteOrigin?.isConnected) paletteOrigin.focus({preventScroll:true});
}
function setBand(value) { preview = value; updateSky(); }
function runCommand(index) {
  const command = matches[index];
  if (command) { closePalette(); command.run(); }
}
function updatePrintTime() {
  $('#print-time').textContent = '출력 KST ' + dateKst.format(new Date()) + ' ' + nowTime();
}
const actions = {
  'prev-record':() => moveRecord(-1),'next-record':() => moveRecord(1),'close-drawer':closeVoucher,'close-overlay':closeVoucher,
  'filter-exception':() => filterLedger(state.query,!state.only),reset:() => filterLedger('',false,true),
  'open-palette':() => showPalette(false),'close-palette':closePalette,
  theme:toggleTheme,signal:toggleSignal,print:() => { updatePrintTime(); window.print(); },
  bulk:bulkConfirm,'submit-command':commit,stay:() => resolveGuard(false),discard:() => resolveGuard(true)
};
document.addEventListener('click',event => {
  const target = event.target;
  if (state.busy || !(target instanceof Element)) return;
  if (activeCombo && !activeCombo.contains(target)) closeCombo(false);
  if (target.closest('.check-cell')) return;
  const button = target.closest('button');
  if (button) {
    if (button.disabled) return;
    if (button.matches('[role="radio"],[role="option"]')) return setDraftChoice(button.closest('[data-field]'),button.dataset.value);
    if (button.matches('[role="combobox"]')) return openCombo(button.closest('.combobox'));
    if (button.hasAttribute('data-command')) return runCommand(Number(button.dataset.command));
    if (button.hasAttribute('data-jump')) return jump(button.dataset.jump);
    if (button.matches('[data-role="kst-sky"]')) return showPalette(true);
    if (button.dataset.mode || button.dataset.track) return changeMode(button.dataset.mode || button.dataset.track);
    if (button.dataset.sort) {
      state.direction = state.sort === button.dataset.sort ? -state.direction : 1;
      state.sort = button.dataset.sort; renderLedger();
      $('[data-sort="' + state.sort + '"]').focus({preventScroll:true});
      if (current()) {
        const ordered = visibleRows();
        $('[data-action="prev-record"]').disabled = ordered[0] === current();
        $('[data-action="next-record"]').disabled = ordered.at(-1) === current();
      }
      return;
    }
    if (actions[button.dataset.action]) return actions[button.dataset.action]();
  }
  const row = target.closest('.record');
  if (row) openRow(row.dataset.recordId);
});
document.addEventListener('change',event => {
  const check = event.target;
  if (!check.matches('[data-bulk-check]')) return;
  if (state.busy) { check.checked = state.checked.has(check.dataset.bulkCheck); return; }
  if (check.checked) state.checked.add(check.dataset.bulkCheck);
  else state.checked.delete(check.dataset.bulkCheck);
  renderBulk();
});
document.addEventListener('focusin',event => {
  if (inspector.contains(event.target) && event.target.closest('[data-field]')) lastField = event.target;
  if (activeCombo && !activeCombo.contains(event.target)) closeCombo(false);
});
document.addEventListener('input',event => {
  const input = event.target;
  if (input === search) return filterLedger(search.value,state.only);
  if (input.id === 'command-search') return renderCommands();
  if (input.matches('.option-search')) return renderOptions(input.closest('.combobox'));
  if (state.busy || !input.matches('input[data-field]') || !state.draft) return;
  if (input.inputMode === 'numeric') formatInput(input);
  else state.draft[input.dataset.field] = input.value;
  state.dirty = true; syncDraft();
});
document.addEventListener('compositionstart',() => { composing = true; });
document.addEventListener('compositionend',() => { composing = false; });
guard.addEventListener('cancel',event => { event.preventDefault(); resolveGuard(false); });
palette.addEventListener('cancel',event => { event.preventDefault(); closePalette(); });
function listKeys(event,items) {
  const idx = items.indexOf(document.activeElement);
  if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
    event.preventDefault();
    const next = event.key === 'ArrowDown' ? (idx + 1) % items.length : (idx <= 0 ? items.length - 1 : idx - 1);
    items[next]?.focus();
    return true;
  }
  if (event.key === 'Enter') {
    event.preventDefault(); (items[idx] || items[0])?.click(); return true;
  }
  return false;
}
document.addEventListener('keydown',event => {
  const {key,target} = event;
  if (event.isComposing || composing || event.keyCode === 229 || state.busy || guard.open) return;
  if ((event.metaKey || event.ctrlKey) && key.toLowerCase() === 'k') {
    event.preventDefault(); showPalette(false); return;
  }
  if (event.metaKey || event.ctrlKey || event.altKey) return;
  if (palette.open) {
    if (target.matches('#command-search,.command')) listKeys(event,$$('.command',palette));
    return;
  }
  if (activeCombo) {
    if (key === 'Escape') { event.preventDefault(); closeCombo(true); }
    else listKeys(event,$$('[role="option"]',activeCombo));
    return;
  }
  if (key === 'Escape') {
    event.preventDefault();
    if (target === search) { filterLedger('',state.only); search.blur(); }
    else closeVoucher();
    return;
  }
  if (key === 'Tab' && inspector.getAttribute('aria-modal') === 'true') {
    const controls = $$('button:not(:disabled),input',inspector).filter(el => el.tabIndex >= 0 && el.getClientRects().length);
    if (event.shiftKey && target === controls[0]) { event.preventDefault(); controls.at(-1)?.focus(); }
    else if (!event.shiftKey && target === controls.at(-1)) { event.preventDefault(); controls[0]?.focus(); }
  }
  if (target.matches('input,textarea,[contenteditable="true"]')) return;
  if (target.matches('[role="combobox"]') && ['ArrowUp','ArrowDown'].includes(key)) {
    event.preventDefault(); openCombo(target.closest('.combobox')); return;
  }
  if (target.matches('[role="radio"]') && ['ArrowLeft','ArrowRight','ArrowDown','ArrowUp'].includes(key)) {
    event.preventDefault();
    target.parentElement.querySelector('[role="radio"]:not([data-value="' + target.dataset.value + '"])').click(); return;
  }
  if (key === '/') { event.preventDefault(); search.focus(); search.select(); return; }
  if (['1','2','3'].includes(key)) { event.preventDefault(); changeMode(Object.keys(tracks)[Number(key)-1]); return; }
  if (key.toLowerCase() === 'i') return toggleTheme();
  if (key.toLowerCase() === 'c') return toggleSignal();
  if (inspector.contains(target)) return;
  const row = target.closest('.record');
  if (row && (key === 'Enter' || key === ' ')) {
    event.preventDefault(); openRow(row.dataset.recordId); return;
  }
  if (['j','k','ArrowUp','ArrowDown'].includes(key)) {
    event.preventDefault();
    const rows = $$('.record'), idx = rows.indexOf(row), down = key === 'j' || key === 'ArrowDown';
    rows[Math.max(0,Math.min(rows.length-1,idx + (down ? 1 : -1)))]?.focus();
  }
});
window.addEventListener('resize',() => { placeSortButtons(); syncOverlay(); positionCombo(); });
$('#voucher-body').addEventListener('scroll',positionCombo);
window.addEventListener('beforeprint',updatePrintTime);
$('#period').innerHTML = esc(book.meta.period.slice(0,4)) + '<b>' + esc(book.meta.period.slice(5)) + '</b>';
$('#byline').textContent = book.meta.academy + '　/　' + book.meta.actor;
$('#snapshot').textContent = '원장 기준　' + book.meta.asOf;
updateSky(); setInterval(updateSky,1000);
renderSummary(); renderLedger(); renderVoucher(); updatePrintTime();
