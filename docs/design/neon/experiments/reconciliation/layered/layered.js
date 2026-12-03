'use strict';

// Only this page's copy is edited. All three instruments share the same ledger.
const book = structuredClone(window.RECONCILE_SEED);
const modes = {
  receipt: { index: '01 RECEIPT', title: '입금 배분', queue: '미배분', rows: book.receipts },
  line: { index: '02 SETTLEMENT', title: 'PG·단말 정산', queue: '정산 예외', rows: book.lines },
  request: { index: '03 REFUND', title: '환불 결재', queue: '환불 처리', rows: book.requests }
};
const labels = {
  receipt: { action: '미배분', complete: '배분 완료' },
  line: { action: '입금 차이', pending: '미확인', complete: '대사 완료' },
  request: { action: '결재 대기', pending: '승인 · 실행 대기', complete: '환불 완료', rejected: '반려' }
};
const glyph = { complete: '●', pending: '○', action: '◈', rejected: '✕' };
const view = { mode: 'receipt', id: '', open: false, query: '', only: false, dirty: false, busy: false };
const $ = (selector, root = document) => root.querySelector(selector);
const inspector = $('[data-role="inspector"]');
const search = $('[data-role="search-input"]');
const dialog = $('dialog');
const formField = key => $(`[data-field="${key}"]`, inspector);
const current = () => modes[view.mode].rows.find(row => row.id === view.id);
const selectedRow = () => $('.record[data-selected="true"]');
const invoice = id => book.invoices.find(item => item.id === id);
const balance = item => item.amount - item.received;
const openInvoices = () => book.invoices.filter(i => i.provider === 'manual' && !i.groupMode && balance(i) > 0);
const banks = row => book.receipts.filter(b => b.purpose === 'settlement' && b.remaining > 0 && b.payer === row.merchant + ' 정산');
const postings = row => book.postings.filter(p => p.evidence === row.reference && p.amount === row.gross &&
  p.merchant === row.merchant && (!row.paymentKey || p.paymentKey === row.paymentKey) &&
  (!row.orderId || p.invoice === row.orderId) && (!p.method || p.method === row.channel));
const total = (list, fn) => list.reduce((acc, item) => acc + fn(item), 0);
const escapeHTML = value => String(value ?? '').replace(/[&<>"']/g, ch => ({ '&':'&amp;', '<':'&lt;', '>':'&gt;', '"':'&quot;', "'":'&#39;' })[ch]);
const numberFormat = new Intl.NumberFormat('ko-KR');
const fmt = value => value == null ? '미확인' : numberFormat.format(value).replace('-', '−');
const signed = n => n > 0 ? '+' + fmt(n) : fmt(n);
const num = text => `<span data-numeric>${escapeHTML(text)}</span>`;
const shortDay = date => date.slice(5).replace('-', '.');
const dayIndex = date => Date.parse(date + 'T00:00:00Z') / 86400000;
const deadline = basis => new Date((dayIndex(basis.causeDay) + 5) * 86400000).toISOString().slice(0,10);
const cap = b => b ? Math.max(0, Math.floor(b.paid * b.numerator / b.denominator) - b.previousRefunded) : null;
const diff = row => row.actual == null ? null : row.actual - row.net;
const deltaScale = () => Math.max(1, ...book.lines.map(r => Math.abs(diff(r) ?? 0)));
const receiptScale = Math.ceil(Math.max(...book.receipts.map(r => r.amount)) / 500000) * 500000;
const ticks = Array.from({ length: 6 }, (_, n) => n);
const dates = book.lines.flatMap(r => [r.tradeDay, r.dueDay, r.day].filter(Boolean)).map(dayIndex);
const refundDeadlines = book.requests.filter(r=>r.snapshot.basis).map(r=>deadline(r.snapshot.basis));
const refundStart = Math.min(...book.requests.filter(r=>r.snapshot.basis).map(r=>dayIndex(r.snapshot.basis.causeDay)));
const refundSpan = Math.max(...refundDeadlines.map(dayIndex)) - refundStart;
const firstTradeDay = Math.min(...dates), lastPostingDay = Math.max(...dates);
const datePosition = day => 5 + 89 * (dayIndex(day) - firstTradeDay) / (lastPostingDay - firstTradeDay);
const routeTicks = Array.from({ length:lastPostingDay-firstTradeDay+1 }, (_, i) =>
  shortDay(new Date((firstTradeDay+i)*86400000).toISOString().slice(0,10)));

let composing = false;
let pendingChange = null;
let lastField = null;

function status(row, mode) {
  if (mode === 'receipt') return row.remaining ? 'action' : 'complete';
  if (mode === 'line') return row.confirmed ? 'complete' : row.actual == null ? 'pending' : 'action';
  if (row.state === 'done') return 'complete';
  if (row.allowed === false || row.state === 'declined') return 'rejected';
  return row.allowed === true ? 'pending' : 'action';
}
function statusName(row, mode) {
  if (row.state === 'declined') return '환불 거절';
  return labels[mode][status(row, mode)];
}
function isOpen(row, mode) {
  return ['action', 'pending'].includes(status(row, mode));
}
function visibleRows({ mode, query, only }) {
  const term = query.trim().toLowerCase();
  return modes[mode].rows.filter(r => (!only || isOpen(r, mode)) &&
    [r.id, r.payer, r.account, r.reference, r.merchant, r.issuer, r.invoice, r.bankReceipt,
      r.orderId, r.bankReference, r.title, r.name, r.tradeDay, r.day, r.dueDay, statusName(r, mode)]
      .some(v => String(v ?? '').toLowerCase().includes(term)));
}
function renderHeader() {
  let done = 0, count = 0;
  for (const [key, mode] of Object.entries(modes)) {
    const open = mode.rows.filter(r => isOpen(r, key)).length;
    const complete = mode.rows.filter(r => status(r, key) === 'complete').length;
    done += complete;
    $('#track-' + key).textContent = complete + '/' + mode.rows.length;
    count += mode.rows.length;
    $(`[data-queue="${key}"] b`).textContent = open;
    $(`[data-mode="${key}"]`).setAttribute('aria-pressed', String(view.mode === key));
  }
  const rate = done / count * 100;
  $('#rate').textContent = rate.toFixed(1) + '%';
  $('#fraction').textContent = done + ' / ' + count;
  $('#altitude').style.transform = `translateY(${100-rate}%)`;
  const steps = Math.floor(rate / 10);
  $('.deciles').innerHTML = Array.from({ length: 10 }, (_, i) => {
    const active = i === steps && rate % 10 > 0;
    return `<rect x="1" y="${1+i*8}" width="5" height="5" fill="${i<steps ? 'currentColor' : 'none'}" stroke="currentColor"/>` +
      (active ? `<path d="M6 ${3.5+i*8}h8" stroke="var(--signal)" stroke-width="3"/>` : '');
  }).join('');
  $('#eclipse').setAttribute('aria-label', `당월 대사율 ${rate.toFixed(1)}%, ${count}건 중 ${done}건 완료`);
  $('[data-action="filter-exception"]').setAttribute('aria-pressed', String(view.only));
  $('#index').textContent = modes[view.mode].index;
  $('#title').textContent = modes[view.mode].title;
  const summaries = {
    receipt: ['미배분 합계', fmt(total(book.receipts, r => r.remaining)), '원'],
    line: ['정산 차액 Δ', signed(total(book.lines, r => diff(r) ?? 0)), '원'],
    request: ['결재·실행 대기', book.requests.filter(r => isOpen(r, 'request')).length, '건']
  };
  const [caption, value, unit] = summaries[view.mode];
  const currency = unit === '원' ? `<span class="index">${book.meta.currency}</span>` : '';
  $('#summary').innerHTML = `<span>${caption}</span><strong data-numeric>${value}</strong>${currency || '<span>'+unit+'</span>'}`;
}
const party = (name, description = name) => `<span class="party" title="${escapeHTML(description)}">${escapeHTML(name)}</span>`;
const moneyCell = (value, css) => `<span class="money ${css}" data-numeric>${value}</span>`;
function receiptCells(r) {
  const assigned = (r.amount - r.remaining) / r.amount * 100;
  return party(r.payer) + `<span class="trace" aria-label="기배분 ${fmt(r.amount-r.remaining)}원, 미배분 ${fmt(r.remaining)}원">
    ${ticks.map(i => `<i class="grid-tick" style="left:calc(${i*20}% - ${i===5?1:0}px)"></i>`).join('')}
    <span class="bar" style="width:${r.amount / receiptScale * 100}%"><i style="width:${assigned}%"></i><i style="width:${100-assigned}%"></i></span></span>` +
    moneyCell(fmt(r.amount), 'first-value') + moneyCell(fmt(r.remaining), 'last-value' + (r.remaining ? ' accent' : ''));
}
function spectrum(delta, inline = false) {
  const range = Math.max(deltaScale(), Math.abs(delta ?? 0));
  const x = 50 + 46 * (delta ?? 0) / range;
  const scale = inline ? '' : `
    <g class="rule-stroke"><line x1="4%" x2="4%" y1="45%" y2="66%"/><line x1="96%" x2="96%" y1="45%" y2="66%"/></g>
    <g font-size="9" text-anchor="middle"><text data-numeric x="4%" y="9">−</text><text data-numeric x="50%" y="9">0</text><text data-numeric x="96%" y="9">+</text></g>`;
  const stem = delta == null ? '' : `<line x1="50%" x2="${x}%" y1="55%" y2="55%" stroke="var(--signal)" stroke-width="2"/>
    <line x1="${x}%" x2="${x}%" y1="${inline ? '28%' : '40%'}" y2="82%" stroke="var(--signal)" stroke-width="2"/>`;
  return `<svg class="spectrum" ${inline ? 'aria-hidden="true"' : 'data-telemetry="delta-spectrum" role="img" aria-label="영점 기준 입금 차이 '+signed(delta)+'"'}><line x1="0" x2="100%" y1="55%" y2="55%" class="faint-stroke"/>
    <line x1="50%" x2="50%" y1="${inline ? '10%' : '40%'}" y2="93%" stroke="var(--ink-2)"/>${scale}${stem}</svg>`;
}
function route(r) {
  const start = datePosition(r.tradeDay), due = datePosition(r.dueDay), actual = r.day ? datePosition(r.day) : due;
  // Separate vertical lanes keep scheduled and received marks legible on the same date.
  return `<svg class="route" role="img" aria-label="거래일 ${r.tradeDay}, 수수료 ${fmt(r.fee)}원, 예정일 ${r.dueDay}, 실입금일 ${r.day ?? '미확인'}">
    <line x1="${start}%" x2="${due}%" y1="68%" y2="68%" stroke="var(--ink-2)"/>
    <line x1="${due}%" x2="${actual}%" y1="68%" y2="24%" stroke="var(--ink-2)" ${r.day ? '' : 'stroke-dasharray="2 2"'}/>
    <circle cx="${start}%" cy="68%" r="3" fill="var(--ink-1)"/>
    <svg x="${due}%" y="68%" overflow="visible"><path d="m-11 -2 4 2-4 2m11-8 4 4-4 4-4-4Z" stroke="var(--ink-1)" fill="var(--bg-canvas)"/></svg>
    <svg x="${actual}%" y="24%" overflow="visible"><rect x="-3" y="-3" width="6" height="6" stroke="var(--ink-2)" fill="${r.day ? 'var(--ink-2)' : 'var(--bg-canvas)'}"/></svg>
    <text data-numeric x="${(start+due)/2}%" y="42%" text-anchor="middle" font-size="9">${fmt(r.fee)}</text>
    </svg>`;
}
function lineCells(r) {
  return party(r.merchant + ' · ' + r.issuer) + `<span class="trace">${route(r)}</span>` +
    moneyCell(fmt(r.net), 'first-value') + moneyCell(spectrum(diff(r), true) + signed(diff(r)), 'last-value delta-cell' + (diff(r) ? ' accent' : ''));
}
function refundCells(r) {
  const b = r.snapshot.basis, minutes = r.snapshot.tuition?.totalMinutes;
  const limit = cap(b);
  const comparison = limit != null && r.payment.amount > limit
    ? `<small class="compare accent" data-numeric>기준 ${fmt(limit)} · +${fmt(r.payment.amount-limit)} 초과</small>`
    : `<small class="compare" data-numeric>기준 ${fmt(limit)}</small>`;
  let calendar = '미확인';
  if (b) {
    const due = deadline(b);
    const start = 4 + 92 * (dayIndex(b.causeDay) - refundStart) / refundSpan;
    const end = 4 + 92 * (dayIndex(due) - refundStart) / refundSpan;
    calendar = `<span class="deadline" title="사유일 ${b.causeDay} · 반환기한 ${due}"><i style="left:${start}%;width:${end-start}%"></i>${shortDay(due)}</span>`;
  }
  const elapsed = b && minutes ? `<span class="elapsed"><i style="width:${100*b.elapsedMinutes/minutes}%"></i></span>${num(b.elapsedMinutes + '분 / ' + minutes + '분')}` : '경과 미확인';
  return party(r.name, r.name+' · '+r.title) + `<span class="trace">${elapsed}</span>` +
    moneyCell(calendar, 'first-value') +
    moneyCell(fmt(r.payment.amount) + comparison, 'last-value');
}
const refundStages = {
  action: '<span class="accent">01 결재</span> → 02 실행',
  pending: '01 ✓ → <span class="accent">02 실행</span>',
  complete: '01 ✓ · 02 ✓',
  rejected: '결재 종결'
};
function renderLedger(rows) {
  const scale = `<span class="axis" data-numeric>${ticks.map(i => `<span>${i ? (receiptScale*i/5/10000)+'만' : '0원'}</span>`).join('')}</span>`;
  const layouts = {
    receipt: ['입금일','입금자',scale,'입금액','미배분','<i class="swatch"></i> 기배분 <i class="swatch new"></i> 미배분', receiptCells],
    line: ['거래일','가맹점 · 카드사',`<span class="axis route-axis" data-numeric>${routeTicks.map(d=>'<span>'+d+'</span>').join('')}</span>`,'예정입금','입금 차이 Δ','● 거래일　◇ 예정일　■ 실입금일　□ 미확인', lineCells],
    request: ['신청일','신청자','수업 경과 / 총 교습시간','반환기한','신청액 / 기준','│ 반환 사유 발생일 + 5일　·　01 결재 → 02 실행', refundCells]
  };
  const [date, name, trace, first, last, legend, cells] = layouts[view.mode];
  $('#ledger').dataset.track = view.mode;
  $('#ledger').style.setProperty('--capacity', modes[view.mode].rows.length);
  $('#columns').innerHTML = `<span class="code">전표 번호</span><span class="date">${date}</span><span>${name}</span><span class="trace-head">${trace}</span>
    <span class="first-value align">${first}</span><span class="align">${last}</span><span class="state-head align">처리 상태</span><span></span>`;
  const tabStop = rows.find(r=>r.id===view.id) ?? rows[0];
  $('#records').innerHTML = rows.map(r => {
    const state = status(r, view.mode), active = r.id === view.id;
    const gate = view.mode === 'request' ? `<small class="gate-mini" data-numeric>${refundStages[state]}</small>` : '';
    return `<div role="button" tabindex="${r === tabStop ? 0 : -1}" class="record ledger-grid" data-record-id="${r.id}" data-selected="${active}"
      aria-pressed="${active}" data-status="${state}" data-exception="${isOpen(r,view.mode)}">
      <span class="code" data-numeric>${r.id}</span><span class="date" data-numeric>${shortDay(r.tradeDay || r.day)}</span>${cells(r)}
      <span class="flag-cell"><span class="flag">${glyph[state]} ${statusName(r,view.mode)}</span>${gate}</span><span class="row-arrow" data-numeric aria-hidden="true">↗</span></div>`;
  }).join('');
  $('#legend').innerHTML = legend;
  $('#count').textContent = rows.length + ' / ' + modes[view.mode].rows.length + '건';
  $('[data-role="empty-state"]').hidden = rows.length !== 0;
}

const chart = (kind, desc, marks) => `<svg data-telemetry="${kind}" role="img" aria-label="${escapeHTML(desc)}" viewBox="0 0 300 30" preserveAspectRatio="none">${marks}</svg>`;
function allocationChart(r, amounts) {
  const used = r.amount - r.remaining;
  if (total(amounts, a => a) > r.remaining) {
    return chart('allocation-flow','배분 가능 잔액 초과', `<defs><pattern id="excess" width="6" height="6" patternUnits="userSpaceOnUse"><path d="M-1 1l2-2M0 6l6-6M5 7l2-2" stroke="var(--signal)"/></pattern></defs><rect x="1" y="9" width="298" height="12" stroke="var(--signal)" fill="url(#excess)"/>`);
  }
  let x = 1;
  const parts = [used, ...amounts].map((amount, i) => {
    const width = 298 * amount / r.amount;
    const rect = `<rect x="${x}" y="9" width="${width}" height="12" fill="var(--${i ? 'signal' : 'ink-1'})"/>`;
    const joint = i > 1 && amount ? `<path d="M${x} 8v14" stroke="var(--bg-elevated)"/>` : '';
    x += width;
    return rect + joint;
  }).join('');
  return chart('allocation-flow', `입금 ${fmt(r.amount)}원, 기배분 ${fmt(used)}원, 이번 배분 ${fmt(total(amounts,a=>a))}원`,
    '<rect x="1" y="9" width="298" height="12" fill="none" stroke="var(--ink-3)" stroke-dasharray="3 2"/>' + parts);
}
function amountWords(value) {
  if (!value) return '';
  let rest = value;
  const words = [];
  for (const [unit, name] of [[100000000,'억'], [10000,'만'], [1,'']]) {
    const n = Math.floor(rest / unit);
    if (n) words.push(fmt(n) + name);
    rest %= unit;
  }
  return words.join(' ') + ' 원';
}
function candidateList(items) {
  return `<section class="candidates"><h3>미수 청구 · 빠른 배분</h3>${items.map(i =>
    `<div class="candidate"><span class="ellipsis" title="${escapeHTML(i.name+' · '+i.title+' · '+i.id)}">${escapeHTML(i.name)}<small>${escapeHTML(i.title)}</small></span>${num(fmt(balance(i)))}
    <button class="assign" data-assign="${i.id}" aria-label="${escapeHTML(i.name+' '+i.title)} 배분">+배분</button></div>`).join('') || '미수 청구가 없습니다.'}</section>`;
}
function refundChart(r, paid, prior, limit) {
  const scale = 298 / Math.max(1, paid, prior + r.payment.amount);
  const mark = 1 + (prior + limit) * scale;
  return chart('refund-gauge', `실납부 ${fmt(paid)}원, 기환불 ${fmt(prior)}원, 이번 신청 ${fmt(r.payment.amount)}원, 기준액 ${fmt(limit)}`,
    `<path d="M1 22h${paid*scale}v-5" class="rule-stroke"/>
    <rect x="1" y="12" width="${prior*scale}" height="9" fill="var(--ink-1)"/>
    <rect x="${1+prior*scale}" y="12" width="${r.payment.amount*scale}" height="9" fill="var(--signal)"/>
    ${limit == null ? '' : `<path d="M${mark} 4v22m-3-22h6" fill="none" stroke="var(--ink-1)"/>`}`);
}

const fieldValue = key => formField(key)?.dataset.value ?? formField(key)?.value ?? '';
const submitButton = $('[data-action="submit-command"]', inspector);
const palette = $('[data-role="command-palette"]');
const commandSearch = $('#command-search');
const sheetMedia = matchMedia('(max-width: 768px)');
const setFocus = el => el?.focus({ preventScroll: true });
const money = n => num(fmt(n) + '원');
let openBox = null;
let paletteCaller = null;
let commandItems = [];
let commandIndex = 0;

function matrix(pairs) {
  return '<section><h3 class="index">SPEC MATRIX</h3><dl class="spec-matrix">' +
    pairs.map(([key, val]) => `<div><dt>${key}</dt><dd>${val}</dd></div>`).join('') + '</dl></section>';
}
function monitor(label, value, graphic, equation) {
  const corners = ['tl','tr','bl','br'].map(pos => `<i class="corner-mark ${pos}" aria-hidden="true"></i>`).join('');
  return `<section class="monitor">${corners}<h3><span class="index">TELEMETRY</span> · ${label}</h3>
    <div class="reading" data-numeric>${value}</div>${graphic}<p class="equation" data-numeric>${equation}</p></section>`;
}
function radio(key, label, options, selected = '') {
  return `<div role="radiogroup" data-field="${key}" aria-label="${label}" data-value="${selected}">${options.map(([id, title], i) =>
    `<button type="button" role="radio" data-value="${id}" aria-checked="${selected===id}" tabindex="${selected===id || (!selected && !i) ? 0 : -1}">${title}</button>`).join('')}</div>`;
}
function combobox(key, label, choices) {
  const options = choices.map(([id, name, amount]) => `<button type="button" role="option" tabindex="-1" aria-selected="false" data-value="${escapeHTML(id)}">
    <span class="check" aria-hidden="true">●</span><span class="option-name">${escapeHTML(name)}<small data-numeric>${escapeHTML(id)}</small></span>${money(amount)}</button>`).join('');
  return `<div class="combobox" data-field="${key}" data-value="">
    <button type="button" role="combobox" aria-label="${label}" aria-expanded="false" aria-controls="list-${key}" aria-haspopup="listbox">
      <span class="combo-name">${label} 선택</span><span class="combo-amount" data-numeric></span>
      <svg width="10" height="7" aria-hidden="true"><path d="m1 1 4 4 4-4" fill="none" stroke="currentColor"/></svg>
    </button><div role="listbox" id="list-${key}" aria-label="${label}" hidden>
      <input class="option-search" type="search" autocomplete="off" aria-label="${label} 후보 검색" placeholder="후보 검색">
      <div class="options">${options}</div><p class="no-options" ${choices.length ? 'hidden' : ''}>일치하는 후보가 없습니다.</p>
    </div></div>`;
}
const amountInput = (key, label, value='') => `<input inputmode="numeric" autocomplete="off" class="amount-input" data-field="${key}" data-numeric aria-label="${label}" placeholder="0" value="${value}">`;
const reasonInput = '<label>처리 근거<input data-field="reason" autocomplete="off" placeholder="대조 근거 입력"></label>';
function receiptBench(r) {
  const meter = monitor('입금 → 청구 배분', fmt(r.amount) + '원', '<div id="flow"></div>', '<span id="equation"></span>');
  const details = matrix([['입금 계좌', num(r.account)], ['거래 번호', num(r.reference)], ['기배분', money(r.amount-r.remaining)], ['미배분', money(r.remaining)]]);
  if (r.purpose === 'settlement') {
    return meter + details + '<section><button data-open-lines>정산 명세 열기 →</button></section>';
  }
  const history = book.allocations.filter(a=>a.receipt===r.id).map(a=>[escapeHTML(a.name+' · '+a.title), money(a.amount)]);
  for (const d of book.dispositions.filter(d=>d.receipt===r.id)) history.push(['학생 이월',money(d.amount)]);
  if (!r.remaining) return meter + details + (history.length ? matrix(history) : '');
  const items = openInvoices();
  const choices = items.map(i => [i.id, i.name+' · '+i.title, balance(i)]);
  const slot = (n, inv, amt) => `<div class="split"><span data-numeric>${n}차</span>${combobox(inv,n+'차 배분 청구',choices)}${amountInput(amt,n+'차 배분액 (원)')}</div>`;
  return meter + details + `<section class="editor"><div class="edit-head"><h3>청구별 배분액 · 원</h3>
    ${radio('action','배분 방식',[['single','단일 배분'],['split','분할 배분']],'single')}</div>
    ${slot(1,'invoice','amount')}<button class="add" data-action="add-split">+ 2차 배분 추가</button>
    <div id="second" hidden>${slot(2,'secondInvoice','secondAmount')}</div>${reasonInput}</section>` + candidateList(items);
}
function settlementBench(r) {
  const meter = monitor('입금 차이 Δ', '<span id="delta-reading"></span>', '<div id="delta-spectrum"></div>',
    `매출 ${fmt(r.gross)} − 수수료 ${fmt(r.fee)} = 예정 ${fmt(r.net)}원`);
  const info = [['거래 번호',num(r.reference)], ['카드사',escapeHTML(r.issuer)], ['거래일',num(r.tradeDay)], ['예정일',num(r.dueDay)],
    ['실입금일',num(r.day ?? '미확인')], ['실입금액',r.actual == null ? '미확인' : money(r.actual)]];
  if (r.confirmed) return meter + matrix([...info,['수납 전표',num(r.invoice)],['통장 입금',num(r.bankReceipt)]]);
  const posts = postings(r).map(p=>[p.invoice,p.name+' · '+p.title,p.amount]);
  if (r.invoice && !posts.some(([id])=>id===r.invoice)) posts.push([r.invoice,'기존 수납 전표',r.gross]);
  const choices = banks(r).map(b=>[b.id,b.payer,b.remaining]);
  return meter + matrix(info) + `<section class="editor"><h3>입금 대조</h3><div>수납 전표${combobox('posting','수납 전표',posts)}</div>
    <div>통장 입금${combobox('bankReceipt','통장 입금',choices)}</div><label>실입금액 · 원${amountInput('actual','실입금액',r.actual ?? '')}</label>${reasonInput}</section>`;
}
function refundBench(r) {
  const b = r.snapshot.basis, limit = cap(b);
  const paid = b?.paid ?? r.snapshot.received, prior = b?.previousRefunded ?? r.snapshot.refunded;
  const meter = monitor('이번 환불 신청액', fmt(r.payment.amount)+'원', refundChart(r,paid,prior,limit),
    `실납부 ${fmt(paid)} − 기환불 ${fmt(prior)} = 순납부 ${fmt(paid-prior)}원`);
  const details = [['원 청구',num(r.invoice)],['대상 과목',escapeHTML(r.snapshot.targetTitle ?? r.title)]];
  if (b) details.push(['수업 경과',num(b.elapsedMinutes+'분 / '+r.snapshot.tuition.totalMinutes+'분')],
    ['반환기한',num(deadline(b))],['반환 기준액 · '+b.numerator+'/'+b.denominator,money(limit)],['신청액 − 기준액',num(signed(r.payment.amount-limit)+'원')]);
  const stage = status(r,'request');
  return meter + matrix(details) + `<section class="editor"><h3>환불 처리</h3><div class="steps" data-numeric>${refundStages[stage]}</div>
    <p>${escapeHTML(r.payment.reason)}</p><p class="detail">${b ? '학원법 시행령 제18조 · '+escapeHTML(r.snapshot.course.name) : '산정 근거가 없습니다.'}</p>
    ${stage==='action' ? radio('decision','결재 결과',[['yes','승인'],['no','반려']]) + reasonInput : escapeHTML(r.decisionReason)}</section>`;
}

function updateNavigation() {
  const rows = visibleRows(view);
  const i = rows.findIndex(row=>row.id===view.id);
  $('[data-action="prev-record"]').disabled = i <= 0;
  $('[data-action="next-record"]').disabled = i < 0 || i >= rows.length-1;
}
function renderBench() {
  closeBox(false);
  lastField = null;
  const r = view.open && current();
  inspector.dataset.open = String(!!r);
  inspector.dataset.empty = String(!r);
  document.body.classList.toggle('drawer-open', !!r);
  $('.drawer-scrim').classList.toggle('open', !!r);
  syncLayers();
  $('#bench-content').replaceChildren();
  $('#bench-content').scrollTop = 0;
  for (const el of inspector.querySelectorAll('[role="alert"], .reserve span')) el.textContent = '';
  $('[role="alert"]', inspector).hidden = true;
  submitButton.hidden = true;
  if (!r) {
    delete inspector.dataset.recordId;
    $('#drawer-id').textContent = '';
    return;
  }
  inspector.dataset.recordId = r.id;
  $('#drawer-id').textContent = r.id;
  const state = status(r,view.mode);
  const panels = { receipt: receiptBench, line: settlementBench, request: refundBench };
  $('#bench-content').innerHTML = `<section class="bench-head"><div class="index">${modes[view.mode].index}</div><h2>${escapeHTML(r.payer ?? r.merchant ?? r.name)}</h2>
    <span>${glyph[state]} ${statusName(r,view.mode)}</span></section>${panels[view.mode](r)}`;
  const editable = isOpen(r,view.mode) && !(view.mode==='receipt' && r.purpose==='settlement');
  submitButton.hidden = !editable;
  submitButton.textContent = {receipt:'배분 확정',line:'입금 대조 저장',request:state==='pending' ? '승인된 환불 실행' : '결재 결과 저장'}[view.mode];
  updateNavigation();
  syncDraft();
}
function amountValue(key) {
  const text = formField(key)?.value.trim() ?? '';
  if (!text) return null;
  if (!/^(?:\d+|\d{1,3}(?:,\d{3})+)$/.test(text)) return NaN;
  const n = Number(text.replaceAll(',', ''));
  return Number.isSafeInteger(n) ? n : NaN;
}
function draftSplits() {
  if (!formField('action')) return [];
  const slots = [['invoice','amount']];
  if (fieldValue('action') === 'split') slots.push(['secondInvoice','secondAmount']);
  return slots.map(([key,amount]) => ({ id: fieldValue(key), amount: amountValue(amount) }));
}
function receiptError(r, items) {
  if (items.some(i=>Number.isNaN(i.amount))) return '배분액을 원 단위 정수로 입력하세요.';
  if (total(items,i=>i.amount ?? 0) > r.remaining) return '배분 가능 잔액을 초과했습니다.';
  if (items.length === 2 && items[0].id && items[0].id === items[1].id) return '서로 다른 청구를 선택하세요.';
  if (items.some(i=>i.id && (!invoice(i.id) || i.amount > balance(invoice(i.id))))) return '선택한 청구의 미수 잔액을 초과했습니다.';
  return '';
}
function checkDraft(r) {
  const reason = formField('reason')?.value.trim();
  if (view.mode === 'receipt') {
    const items = draftSplits(), error = receiptError(r, items);
    return { error, ready: items.length > 0 && items.every(i=>i.id && i.amount > 0) && !!reason && !error };
  }
  if (view.mode === 'line') {
    const actual = amountValue('actual'), bank = banks(r).find(b=>b.id===fieldValue('bankReceipt'));
    const posting = fieldValue('posting');
    let error = '';
    if (Number.isNaN(actual)) error = '실입금액을 원 단위 정수로 입력하세요.';
    else if (actual != null && actual !== r.net) error = '입금 차이가 남아 있습니다. 실입금액을 대조하세요.';
    else if (bank && actual > bank.remaining) error = '선택한 통장 정산 잔액을 초과했습니다.';
    const matched = posting && (posting === r.invoice || postings(r).some(p=>p.invoice===posting));
    return { error, ready: !!(bank && matched && actual > 0 && reason && !error) };
  }
  const approval = r.allowed == null;
  const record = invoice(r.invoice);
  let error = '';
  if (r.approver !== book.actor || r.owner === book.actor) error = '이 전표의 결재 담당자를 확인하세요.';
  else if (!approval && (!record || r.payment.amount > record.received-record.refunded)) error = '순납부 잔액을 초과해 실행할 수 없습니다.';
  const ready = approval ? fieldValue('decision') && reason : r.allowed && r.state === 'approved';
  return { error, ready: !!ready && !error };
}
function syncAllocation(r) {
  const items = draftSplits();
  const amounts = items.map(i=>Number.isFinite(i.amount) ? i.amount : 0);
  const left = r.remaining - total(amounts,n=>n);
  $('#flow').innerHTML = allocationChart(r, amounts);
  const terms = [];
  if (r.amount !== r.remaining) terms.push(fmt(r.amount-r.remaining)+' 기배분');
  terms.push(...amounts.filter(n=>n>0).map(fmt));
  terms.push(fmt(left)+' 잔여');
  $('#equation').textContent = fmt(r.amount) + ' = ' + terms.join(' + ');
  if (!items.length) return;
  $('[data-role="amount-helper"]').textContent = amounts.map(amountWords).filter(Boolean).join(' / ');
  $('[data-role="live-remaining"]').textContent = `미배분 ${fmt(r.remaining)}원 → ${fmt(left)}원`;
  for (const btn of inspector.querySelectorAll('[data-assign]')) {
    const used = items.some(i=>i.id === btn.dataset.assign);
    btn.disabled = view.busy || used || left <= 0 || (items.length === 2 && items.every(i=>i.id));
    btn.textContent = used ? '선택됨' : '+배분';
  }
}
function syncDraft() {
  const r = current();
  if (!r) return;
  if (view.mode === 'receipt') syncAllocation(r);
  if (view.mode === 'line') {
    const actual = formField('actual') ? amountValue('actual') : r.actual;
    const delta = Number.isFinite(actual) ? actual - r.net : null;
    $('#delta-reading').innerHTML = signed(delta) + (delta == null ? '' : '원');
    $('#delta-spectrum').innerHTML = spectrum(delta);
  }
  const btn = $('[data-action="submit-command"]', inspector);
  if (!btn.hidden) {
    const { ready, error } = checkDraft(r);
    const alert = $('[role="alert"]', inspector);
    alert.hidden = !error;
    alert.textContent = error;
    btn.disabled = view.busy || !ready;
  }
}
function setSplit(show) {
  setChoice(formField('action'), show ? 'split' : 'single');
  $('#second').hidden = !show;
  $('[data-action="add-split"]').hidden = show;
}
function markDirty() {
  view.dirty = true;
  $('[role="status"]').textContent = '';
  syncDraft();
}
function assign(id) {
  const slots = draftSplits();
  const slot = slots[0].id ? 1 : 0;
  const due = openInvoices().find(i=>i.id===id);
  if (!due || slots[slot]?.id || slots.some(i=>i.id===id)) return;
  const left = current().remaining - total(slots.filter((_,i)=>i!==slot), i=>i.amount ?? 0);
  if (!Number.isFinite(left) || left <= 0) return;
  if (slot === 1) setSplit(true);
  setChoice(formField(slot===0 ? 'invoice' : 'secondInvoice'), id);
  const field = formField(slot===0 ? 'amount' : 'secondAmount');
  field.value = Math.min(left, balance(due));
  markDirty();
  field.focus({ preventScroll: true });
}
function commit() {
  const r = current();
  if (view.busy || !r || !checkDraft(r).ready) return;
  const mode = view.mode;
  const reason = formField('reason')?.value.trim();
  const splits = draftSplits(), actual = amountValue('actual');
  const posting = fieldValue('posting'), bank = book.receipts.find(b=>b.id===fieldValue('bankReceipt'));
  const decision = fieldValue('decision');
  view.busy = true;
  inspector.setAttribute('aria-busy','true');
  inspector.inert = true;
  submitButton.disabled = true;
  $('[data-action="submit-command"]', inspector).textContent = '저장 중';
  search.disabled = true;
  $('[role="status"]').textContent = r.id + ' · 저장 중';

  setTimeout(() => {
    let message;
    if (mode === 'receipt') {
      for (const { id, amount } of splits) {
        const item = invoice(id);
        book.allocations.push({ receipt:r.id, invoice:id, amount, name:item.name, title:item.title, reason, day:book.meta.asOf.slice(0,10) });
        item.received += amount;
        r.remaining -= amount;
      }
      message = '배분을 저장했습니다. 미배분 ' + fmt(r.remaining) + '원';
    } else if (mode === 'line') {
      Object.assign(r, { invoice:posting, bankReceipt:bank.id, bankReference:bank.reference, confirmed:true, actual, day:bank.day, reason });
      bank.remaining -= actual;
      message = '입금 대조를 저장했습니다.';
    } else if (r.allowed == null) {
      Object.assign(r, { allowed:decision==='yes', state:decision==='yes' ? 'approved' : null, decisionReason:reason, decidedBy:book.actor });
      message = statusName(r,mode);
    } else {
      invoice(r.invoice).refunded += r.payment.amount;
      r.state = 'done';
      message = '환불 완료';
    }
    view.busy = false;
    view.dirty = false;
    search.disabled = false;
    inspector.removeAttribute('aria-busy');
    const rows = visibleRows(view);
    if (!rows.some(row=>row.id===view.id)) { view.id = ''; view.open = false; }
    renderHeader();
    renderLedger(rows);
    renderBench();
    $('[role="status"]').textContent = r.id + ' · ' + message;
    setFocus(view.open ? (submitButton.hidden || submitButton.disabled ? $('[data-action="close-drawer"]') : submitButton) : search);
  }, 140);
}

function setChoice(group, value) {
  group.dataset.value = value;
  if (group.matches('[role="radiogroup"]')) {
    for (const button of group.querySelectorAll('[role="radio"]')) {
      const active = button.dataset.value === value;
      button.setAttribute('aria-checked', String(active));
      button.tabIndex = active ? 0 : -1;
    }
    return;
  }
  for (const opt of group.querySelectorAll('[role="option"]')) {
    const active = opt.dataset.value === value;
    opt.setAttribute('aria-selected', String(active));
    if (active) {
      $('.combo-name',group).textContent = $('.option-name',opt).firstChild.textContent;
      $('.combo-amount',group).textContent = opt.lastElementChild.textContent;
    }
  }
}
function closeBox(restore) {
  if (!openBox) return;
  const trigger = $('[role="combobox"]',openBox);
  $('[role="listbox"]',openBox).hidden = true;
  trigger.setAttribute('aria-expanded','false');
  openBox = null;
  if (restore) setFocus(trigger);
}
function filterOptions() {
  const term = $('.option-search',openBox).value.trim().toLocaleLowerCase();
  for (const opt of openBox.querySelectorAll('[role="option"]')) opt.hidden = !opt.textContent.toLocaleLowerCase().includes(term);
  $('.no-options',openBox).hidden = !!$('[role="option"]:not([hidden])',openBox);
}
function fitOpenBox() {
  if (!openBox) return;
  const rect = openBox.getBoundingClientRect();
  const bounds = $('#bench-content').getBoundingClientRect();
  const below = bounds.bottom - rect.bottom;
  const above = rect.top - bounds.top;
  const flip = below < 220 && above > below;
  openBox.classList.toggle('above', flip);

  const option = $('[role="option"]:not([hidden])',openBox);
  if (!option) return;
  const space = flip ? above : below;
  const budget = Math.max(120, Math.min(220, space - 48));
  // The search field, two borders and bottom padding share the chosen side.
  const available = Math.min(budget, space - $('.option-search',openBox).offsetHeight - 3);
  const rowHeight = option.getBoundingClientRect().height;
  if (rowHeight > 0) {
    const rows = Math.max(1, Math.floor(available / rowHeight));
    $('.options',openBox).style.maxHeight = rows * rowHeight + 'px';
  }
}
window.addEventListener('resize',fitOpenBox);
$('#bench-content').addEventListener('scroll',fitOpenBox,{passive:true});
function toggleBox(box) {
  if (openBox === box) return closeBox(true);
  closeBox(false);
  openBox = box;
  const list = $('[role="listbox"]',box);
  list.hidden = false;
  $('[role="combobox"]',box).setAttribute('aria-expanded','true');
  const input = $('.option-search',box);
  input.value = '';
  filterOptions();
  fitOpenBox();
  $('.options',box).scrollTop = 0;
  setFocus(input);
}
function guard(apply) {
  if (view.busy || dialog.open) return;
  if (!view.dirty) return apply();
  pendingChange = apply;
  dialog.showModal();
  setFocus($('#stay'));
}
function closeGuard(discard) {
  const apply = pendingChange;
  pendingChange = null;
  dialog.close();
  if (discard) { view.dirty = false; apply?.(); }
  else setFocus(lastField?.isConnected ? lastField : $('[data-action="close-drawer"]'));
}

// Only a deliberate selection opens a dossier. Query changes can keep an existing draft in place.
function navigate(patch, focus = '') {
  if (view.busy || dialog.open) return;
  const next = { ...view, ...patch };
  const rows = visibleRows(next);
  if (!rows.some(r=>r.id===next.id)) { next.id = ''; next.open = false; }
  const leaving = next.mode!==view.mode || next.id!==view.id || next.open!==view.open;
  const apply = () => {
    Object.assign(view, { mode:next.mode, id:next.id, open:next.open, query:next.query, only:next.only });
    search.value = view.query;
    renderHeader();
    renderLedger(rows);
    if (leaving) {
      view.dirty = false;
      $('[role="status"]').textContent = '';
      renderBench();
    } else if (view.open) updateNavigation();
    if (focus==='drawer' && view.open) setFocus($('[data-action="close-drawer"]'));
    if (focus==='row') setFocus(selectedRow() || $('.record') || search);
    if (!focus && leaving && document.activeElement===document.body) setFocus($('[data-mode="'+view.mode+'"]'));
  };
  if (leaving && view.dirty) {
    search.value = view.query;
    guard(apply);
  } else apply();
}
function chooseMode(mode, only=false) {
  navigate({ mode, only, query:'', id:'', open:false });
}
function closeDrawer() {
  if (view.open) navigate({ open:false }, 'row');
}
function stepRecord(step) {
  const rows = visibleRows(view);
  const next = rows[rows.findIndex(r=>r.id===view.id)+step];
  if (next) navigate({ id:next.id, open:true },'drawer');
}
function toggleAppearance(key) {
  const root = document.documentElement;
  const [first,second] = key==='theme' ? ['light','dark'] : ['blue','vermilion'];
  root.dataset[key] = root.dataset[key]===first ? second : first;
  $('#'+key).setAttribute('aria-pressed',String(root.dataset[key]===second));
}
function syncLayers() {
  $('.workspace').inert = !palette.hidden || (sheetMedia.matches && view.open);
  inspector.inert = !view.open || !palette.hidden || view.busy;
}
sheetMedia.addEventListener('change',syncLayers);
function paletteEntries() {
  const commands = Object.entries(modes).map(([key,m])=>({label:m.title, code:m.index, run:()=>chooseMode(key)}));
  commands.push({label:'예외만 토글',run:()=>navigate({only:!view.only})},
    {label:'테마 전환',code:'I',run:()=>toggleAppearance('theme')},
    {label:'시그널 전환',code:'C',run:()=>toggleAppearance('signal')},
    {label:'드로어 닫기',code:'ESC',run:closeDrawer});
  const records = Object.entries(modes).flatMap(([mode,m])=>m.rows.map(r=>({
    label:r.payer ?? r.name ?? (r.merchant+' · '+r.issuer), code:r.id, group:'전표',
    terms:[m.title,r.title,r.name,r.reference].filter(Boolean).join(' '),
    run:()=>navigate({mode,id:r.id,query:'',only:false,open:true},'drawer')
  })));
  return [...commands,...records];
}
function highlightCommand(index, scroll=true) {
  commandIndex = Math.max(0,Math.min(commandItems.length-1,index));
  for (const btn of palette.querySelectorAll('[data-command]')) {
    const active = Number(btn.dataset.command)===commandIndex;
    btn.classList.toggle('highlight',active);
    btn.setAttribute('aria-selected',String(active));
  }
  const active = $('#command-'+commandIndex);
  if (active) {
    commandSearch.setAttribute('aria-activedescendant',active.id);
    if (scroll) active.scrollIntoView({block:'nearest'});
  } else commandSearch.removeAttribute('aria-activedescendant');
}
function renderCommands() {
  const query = commandSearch.value.trim().toLowerCase();
  commandItems = paletteEntries().filter(item=>[item.code,item.label,item.terms].some(v=>v?.toLowerCase().includes(query)));
  const groups = new Map();
  for (const [i,item] of commandItems.entries()) {
    const group = item.group ?? '실행 명령';
    if (!groups.has(group)) groups.set(group, []);
    const code = item.code?.includes(' ') ? `<span class="index">${item.code}</span>` : num(item.code);
    groups.get(group).push(`<button type="button" role="option" tabindex="-1" id="command-${i}" data-command="${i}"><span>${escapeHTML(item.label)}</span>${code}</button>`);
  }
  $('#commands').innerHTML = Array.from(groups, ([group,options]) =>
    `<div role="group" aria-label="${group}"><h3 aria-hidden="true">${group}</h3>${options.join('')}</div>`).join('') ||
    '<p>일치하는 명령이나 전표가 없습니다.</p>';
  $('#commands').scrollTop = 0;
  highlightCommand(0,false);
}
function openPalette() {
  if (view.busy || dialog.open || !palette.hidden) return;
  closeBox(false);
  paletteCaller = document.activeElement;
  palette.hidden = false;
  $('.palette-scrim').hidden = false;
  syncLayers();
  commandSearch.value = '';
  renderCommands();
  setFocus(commandSearch);
}
function closePalette() {
  palette.hidden = true;
  $('.palette-scrim').hidden = true;
  syncLayers();
  setFocus(paletteCaller?.isConnected ? paletteCaller : search);
}
function runCommand(index) {
  const entry = commandItems[index];
  if (!entry) return;
  closePalette();
  entry.run();
}
dialog.addEventListener('cancel',e=>{ e.preventDefault(); closeGuard(false); });
document.addEventListener('click',event=>{
  const target = event.target;
  const btn = target.closest('button,.record');
  if (view.busy || btn?.disabled) return;
  if (dialog.open) {
    if (btn?.id==='stay' || btn?.id==='discard') closeGuard(btn.id==='discard');
    return;
  }
  if (!palette.hidden) {
    if (target.matches('.palette-scrim') || btn?.dataset.action==='close-palette') closePalette();
    else if (btn?.hasAttribute('data-command')) runCommand(Number(btn.dataset.command));
    return;
  }
  if (openBox && !openBox.contains(target)) closeBox(false);
  if (!btn) {
    if (target.matches('.drawer-scrim') || (target.closest('.workspace') && !target.closest('input,label,.command-bar'))) closeDrawer();
    return;
  }
  const action = btn.dataset.action;
  if (btn.dataset.mode) chooseMode(btn.dataset.mode);
  else if (btn.dataset.queue) chooseMode(btn.dataset.queue,true);
  else if (btn.matches('.record')) navigate({id:btn.dataset.recordId,open:true},'drawer');
  else if (btn.matches('[role="radio"]')) {
    const group = btn.closest('[role="radiogroup"]');
    if (group.dataset.value===btn.dataset.value) return;
    if (group.dataset.field==='action') setSplit(btn.dataset.value==='split');
    else setChoice(group,btn.dataset.value);
    lastField = btn;
    markDirty();
  } else if (btn.matches('[role="combobox"]')) toggleBox(btn.closest('.combobox'));
  else if (btn.matches('[role="option"]')) {
    setChoice(openBox,btn.dataset.value);
    closeBox(true);
    markDirty();
  } else if (action==='add-split') {
    setSplit(true);
    setFocus($('[role="combobox"]',formField('secondInvoice')));
    markDirty();
  } else if (btn.dataset.assign) assign(btn.dataset.assign);
  else if (action==='submit-command') commit();
  else if (action==='filter-exception') navigate({only:!view.only});
  else if (action==='prev-record' || action==='next-record') stepRecord(action==='prev-record' ? -1 : 1);
  else if (action==='open-palette') openPalette();
  else if (action==='close-drawer') closeDrawer();
  else if (btn.id==='theme' || btn.id==='signal') toggleAppearance(btn.id);
  else if (btn.hasAttribute('data-open-lines')) chooseMode('line');
});
inspector.addEventListener('focusin',event=>{
  if (event.target.matches('[data-field],[role="radio"],[role="combobox"]')) lastField = event.target;
});
document.addEventListener('focusin',event=>{
  if (openBox && !openBox.contains(event.target)) closeBox(false);
});
function inputChanged(target) {
  if (target===search) navigate({query:search.value});
  else if (target===commandSearch) renderCommands();
  else if (openBox && target.matches('.option-search')) filterOptions();
  else if (target.matches('input[data-field]')) { lastField = target; markDirty(); }
}
document.addEventListener('input',event=>{
  if (!view.busy && !composing && !event.isComposing) inputChanged(event.target);
});
document.addEventListener('compositionstart',()=>{composing=true;});
document.addEventListener('compositionend',e=>{composing=false; inputChanged(e.target);});
function trapTab(event,root) {
  const controls = [...root.querySelectorAll('button:enabled,input:enabled')].filter(el=>el.tabIndex>=0 && el.getClientRects().length);
  const first = controls[0], last = controls.at(-1);
  if (event.shiftKey && event.target===first) { event.preventDefault(); setFocus(last); }
  if (!event.shiftKey && event.target===last) { event.preventDefault(); setFocus(first); }
}
document.addEventListener('keydown',event=>{
  if (composing || event.isComposing || event.keyCode===229 || view.busy || dialog.open) return;
  const key = event.key.toLowerCase(), target = event.target;
  if ((event.metaKey || event.ctrlKey) && key==='k') {
    event.preventDefault();
    palette.hidden ? openPalette() : closePalette();
    return;
  }
  if (event.altKey || event.ctrlKey || event.metaKey) return;
  if (!palette.hidden) {
    if (key==='tab') return trapTab(event,palette);
    if (key==='escape') { event.preventDefault(); closePalette(); }
    if (key==='arrowdown' || key==='arrowup') { event.preventDefault(); highlightCommand(commandIndex+(key==='arrowdown' ? 1 : -1)); }
    if (key==='enter' && target===commandSearch) { event.preventDefault(); runCommand(commandIndex); }
    return;
  }
  if (openBox) {
    const options = [...openBox.querySelectorAll('[role="option"]:not([hidden])')];
    if (key==='escape') { event.preventDefault(); closeBox(true); }
    if (key==='arrowdown' || key==='arrowup') {
      event.preventDefault();
      const i = options.indexOf(target);
      const step = key==='arrowdown' ? 1 : -1;
      const start = step===1 ? 0 : options.length-1;
      const index = i===-1 ? start : Math.max(0,Math.min(options.length-1,i+step));
      options[index]?.focus();
    }
    if (key==='enter' && target.matches('.option-search')) { event.preventDefault(); options[0]?.click(); }
    return;
  }
  if (key==='escape') {
    event.preventDefault();
    if (view.open) closeDrawer();
    else if (target===search) navigate({query:''},'row');
    return;
  }
  if (key==='tab' && sheetMedia.matches && view.open) return trapTab(event,inspector);
  if (target.matches('input,textarea')) {
    if (target===search && key==='enter') { event.preventDefault(); setFocus($('.record')); }
    return;
  }
  if (target.matches('[role="combobox"]') && (key==='arrowdown' || key==='arrowup')) {
    event.preventDefault(); toggleBox(target.closest('.combobox')); return;
  }
  if (target.matches('[role="radio"]') && ['arrowleft','arrowright','arrowup','arrowdown'].includes(key)) {
    event.preventDefault();
    const buttons = [...target.parentElement.querySelectorAll('button')];
    const step = ['arrowleft','arrowup'].includes(key) ? -1 : 1;
    const next = buttons[(buttons.indexOf(target)+step+buttons.length)%buttons.length];
    next.focus(); next.click(); return;
  }
  const mode = {'1':'receipt','2':'line','3':'request'}[key];
  if (mode) chooseMode(mode);
  else if (key==='/' && !$('.workspace').inert) { event.preventDefault(); search.focus(); search.select(); }
  else if (key==='i' || key==='c') toggleAppearance(key==='i' ? 'theme' : 'signal');
  else if (['j','k','arrowdown','arrowup'].includes(key) && !target.closest('[data-role="inspector"]')) {
    event.preventDefault();
    const rows = [...document.querySelectorAll('.record')];
    const i = rows.indexOf(target.closest('.record') || selectedRow());
    rows[Math.max(0,Math.min(rows.length-1,i+(['j','arrowdown'].includes(key) ? 1 : -1)))]?.focus();
  } else if ((key==='enter' || key===' ') && target.matches('.record')) { event.preventDefault(); target.click(); }
});
$('#modes').innerHTML = Object.entries(modes).map(([key,m])=>
  `<button data-mode="${key}" aria-label="${m.index} · ${m.title}"><span class="index">${m.index}</span>${m.title}</button>`).join('');
$('#queues').innerHTML = Object.entries(modes).map(([key,m])=>
  `<button data-queue="${key}" title="${m.queue} 전표 보기">${m.queue} <b data-numeric></b></button>`).join('');
$('#scale').innerHTML = [[100,'receipt','입금'],[67,'line','정산'],[33,'request','환불'],[0,'','']].map(([percent,key,label])=>
  `<svg y="${100-percent}%" overflow="visible" height="1" width="100%"><path d="M1 0h6" class="rule-stroke"/>
    <text x="99%" y="3" text-anchor="end" data-numeric>${percent}%</text>${key ? `<text x="12" y="3">${label}</text><text x="12" y="17" id="track-${key}" data-numeric></text>` : ''}</svg>`).join('');
$('#period').textContent = book.meta.period.replace('-','.');
$('#academy').textContent = book.meta.academy;
$('#actor').textContent = book.meta.actor;
$('#stamp').innerHTML = escapeHTML(book.meta.asOf.replace(/ KST$/,''))+' <span class="index">KST</span>';
renderHeader();
renderLedger(visibleRows(view));
renderBench();
