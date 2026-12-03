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
const view = { mode: 'receipt', id: book.receipts[0].id, query: '', only: false, dirty: false, busy: false };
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
    done += mode.rows.filter(r => status(r, key) === 'complete').length;
    count += mode.rows.length;
    $(`[data-queue="${key}"] b`).textContent = open;
    $(`[data-mode="${key}"]`).setAttribute('aria-pressed', String(view.mode === key));
  }
  const rate = done / count * 100;
  $('#rate').textContent = rate.toFixed(1) + '%';
  $('#fraction').textContent = done + ' / ' + count;
  $('#orbit').setAttribute('stroke-dasharray', rate + ' 100');
  $('#eclipse-tick').setAttribute('transform', `rotate(${rate * 1.8} 76 50)`);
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
  $('#summary').innerHTML = `<span>${caption}</span><strong data-numeric>${value}</strong><span>${unit}</span>`;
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
    <span class="first-value align">${first}</span><span class="align">${last}</span><span class="state-head align">처리 상태</span>`;
  $('#records').innerHTML = rows.map(r => {
    const state = status(r, view.mode), active = r.id === view.id;
    const gate = view.mode === 'request' ? `<small class="gate-mini" data-numeric>${refundStages[state]}</small>` : '';
    return `<div role="button" tabindex="${active ? 0 : -1}" class="record ledger-grid" data-record-id="${r.id}" data-selected="${active}"
      aria-pressed="${active}" data-status="${state}" data-exception="${isOpen(r,view.mode)}">
      <span class="code" data-numeric>${r.id}</span><span class="date" data-numeric>${shortDay(r.tradeDay || r.day)}</span>${cells(r)}
      <span class="flag-cell"><span class="flag">${glyph[state]} ${statusName(r,view.mode)}</span>${gate}</span></div>`;
  }).join('');
  $('#legend').innerHTML = legend;
  $('#count').textContent = rows.length + ' / ' + modes[view.mode].rows.length + '건';
  $('[data-role="empty-state"]').hidden = rows.length !== 0;
}

const option = (id, text) => `<option value="${escapeHTML(id)}">${escapeHTML(text)}</option>`;
const select = (key, title, options) => `<select data-field="${key}" aria-label="${title}">${options}</select>`;
const amountInput = (key, label, value = '') => `<input class="amount-input" inputmode="numeric" autocomplete="off" data-field="${key}" data-numeric aria-label="${label}" placeholder="0" value="${value}">`;
const reasonInput = '<label>처리 근거<input data-field="reason" autocomplete="off" placeholder="대조 근거 입력"></label>';
const submit = label => `<button class="primary" type="button" data-action="submit-command">${label}</button>`;
const feedback = '<div class="feedback"><span role="alert" hidden></span></div>';
const facts = pairs => '<dl class="facts">' + pairs.map(([label, value]) => `<dt>${label}</dt><dd>${value}</dd>`).join('') + '</dl>';
const instrument = (caption, body) => `<section class="instrument"><h3>${caption}</h3>${body}</section>`;
const reading = (value, unit='원') => `<div class="reading"><strong data-numeric>${value}</strong> <small>${unit}</small></div>`;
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
function receiptBench(r) {
  const meter = instrument('입금 → 청구 배분', reading(fmt(r.amount)) +
    `<p class="detail">${num(r.account)} · ${num(r.reference)}</p><div id="flow"></div><div class="equation" id="equation" data-numeric></div>
    <p class="detail">기배분 ${num(fmt(r.amount-r.remaining))}원 · 미배분 ${num(fmt(r.remaining))}원</p>`);
  if (r.purpose === 'settlement') {
    return meter + `<section class="wide"><h3>가맹점 정산 입금</h3><p class="detail">대조한 정산 전표 ${num(book.lines.filter(l=>l.bankReceipt===r.id && l.confirmed).length)}건</p>
      <button data-open-lines>정산 명세 열기 →</button></section>`;
  }
  if (!r.remaining) {
    const history = book.allocations.filter(a=>a.receipt===r.id).map(a=>[escapeHTML(a.name+' · '+a.title), num(fmt(a.amount)+'원')]);
    for (const d of book.dispositions.filter(d=>d.receipt===r.id)) history.push(['학생 이월',num(fmt(d.amount)+'원')]);
    return meter + `<section class="wide"><h3>배분 내역</h3>${facts(history)}</section>`;
  }
  const items = openInvoices();
  const options = option('', '청구 선택') + items.map(i => option(i.id, i.name+' · '+i.title+' · '+i.id)).join('');
  const split = (n, inv, amt) => `<div class="split"><span data-numeric>${n}차</span>
    ${select(inv,n+'차 배분 청구',options)}${amountInput(amt,n+'차 배분액 (원)')}</div>`;
  return meter + candidateList(items) + `<section class="editor" aria-label="배분 작성">
    <div class="edit-head"><h3 class="cap">청구별 배분액 · 원</h3>${select('action','배분 방식',option('single','단일 배분')+option('split','분할 배분'))}</div>
    ${split(1,'invoice','amount')}
    <div class="split-space"><button class="add" data-action="add-split">+ 2차 배분 추가</button><div id="second" hidden>${split(2,'secondInvoice','secondAmount')}</div></div>
    <div class="reserve"><span data-role="amount-helper"></span><span data-role="live-remaining" data-numeric aria-live="polite"></span></div>
    <div class="finish">${reasonInput}${submit('배분 확정 →')}</div>${feedback}</section>`;
}
function settlementBench(r) {
  const meter = instrument('입금 차이 Δ', '<div id="delta-reading"></div><div id="delta-spectrum"></div>' +
    `<p class="equation">매출 ${num(fmt(r.gross))} − 수수료 ${num(fmt(r.fee))} = 예정 ${num(fmt(r.net))}원</p>`);
  const evidence = `<section><h3>정산 명세</h3>${facts([['거래 번호',num(r.reference)],['거래일',num(r.tradeDay)],['예정일',num(r.dueDay)],['실입금일',num(r.day ?? '미확인')],['카드사',escapeHTML(r.issuer)]])}</section>`;
  if (r.confirmed) return meter + evidence + `<section><h3>대사 완료</h3>${facts([['수납 전표',num(r.invoice)],['통장 입금',num(r.bankReceipt)],['실입금액',num(fmt(r.actual)+'원')]])}<p class="detail">${escapeHTML(r.reason)}</p></section>`;
  const postOptions = postings(r).map(p=>option(p.invoice,p.name+' · '+p.invoice));
  if (r.invoice && !postings(r).some(p=>p.invoice===r.invoice)) postOptions.push(option(r.invoice,r.invoice+' · 기존 전표'));
  const candidates = banks(r);
  const bankOptions = option('',candidates.length ? '통장 입금 선택' : '대조 가능한 입금 없음') +
    candidates.map(b=>option(b.id,b.id+' · '+fmt(b.remaining)+'원')).join('');
  return meter + evidence + `<section class="editor"><h3>입금 대조</h3><div class="match-grid">
    <label>수납 전표${select('posting','수납 전표',option('','수납 전표 선택')+postOptions.join(''))}</label>
    <label>통장 입금${select('bankReceipt','통장 입금',bankOptions)}</label>
    <label>실입금액 · 원${amountInput('actual','실입금액',r.actual ?? '')}</label>${reasonInput}</div>
    ${submit('입금 대조 저장 →')}${feedback}</section>`;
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
function refundBench(r) {
  const b = r.snapshot.basis, limit = cap(b);
  const paid = b?.paid ?? r.snapshot.received, prior = b?.previousRefunded ?? r.snapshot.refunded;
  const meter = instrument('이번 환불 신청액', reading(fmt(r.payment.amount)) + refundChart(r,paid,prior,limit) +
    `<p class="equation">실납부 ${num(fmt(paid))}원 · 기환불 ${num(fmt(prior))}원</p><p class="detail">${escapeHTML(r.payment.reason)}</p>`);
  const basis = b ? facts([['산정 비율',num(b.numerator+'/'+b.denominator)], ['반환 기준액',num(fmt(limit)+'원')],
    ['신청액 − 기준액',num(signed(r.payment.amount-limit)+'원')], ['반환기한',num(deadline(b))]]) : '<p>산정 근거가 없습니다.</p>';
  const stage = status(r,'request');
  const gate = `<div class="steps" aria-label="환불 처리 단계"><${stage==='action'?'strong':'span'}>01 결재</${stage==='action'?'strong':'span'}> →
    <${stage==='pending'?'strong':'span'}>02 실행</${stage==='pending'?'strong':'span'}></div>`;
  let controls = `<p>${statusName(r,'request')}</p><p class="detail">${escapeHTML(r.decisionReason)}</p>`;
  if (stage === 'action') controls = `<div class="match-grid"><label>결재 결과${select('decision','결재 결과',option('','결과 선택')+option('yes','승인')+option('no','반려'))}</label>${reasonInput}</div>${submit('결재 결과 저장')}`;
  if (stage === 'pending') controls += submit('승인된 환불 실행');
  return meter + `<section><h3>학원법 시행령 제18조</h3>${basis}<p class="basis">${escapeHTML(r.snapshot.targetTitle ?? r.title)} · ${num(r.invoice)}</p></section>
    <section class="editor"><h3>환불 처리</h3>${gate}${controls}${feedback}</section>`;
}
function renderBench() {
  lastField = null;
  const r = current();
  inspector.dataset.empty = String(!r);
  if (!r) {
    delete inspector.dataset.recordId;
    $('#bench-content').replaceChildren();
    return;
  }
  inspector.dataset.recordId = r.id;
  const name = escapeHTML(r.payer ?? r.merchant ?? r.name);
  const panels = { receipt: receiptBench, line: settlementBench, request: refundBench };
  $('#bench-content').innerHTML = `<div class="bench-head"><span class="index">INSPECTOR · 전표 대조</span><h2>${name}</h2>
    <span class="ref">${num(r.id)} · ${statusName(r,view.mode)}</span></div><div class="bench-body">${panels[view.mode](r)}</div>`;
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
  if (formField('action').value === 'split') slots.push(['secondInvoice','secondAmount']);
  return slots.map(([key,amount]) => ({ id: formField(key).value, amount: amountValue(amount) }));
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
    const actual = amountValue('actual'), bank = banks(r).find(b=>b.id===formField('bankReceipt').value);
    const posting = formField('posting').value;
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
  const ready = approval ? formField('decision').value && reason : r.allowed && r.state === 'approved';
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
    $('#delta-reading').innerHTML = reading(signed(delta),delta == null ? '' : '원');
    $('#delta-spectrum').innerHTML = spectrum(delta);
  }
  const btn = $('[data-action="submit-command"]', inspector);
  if (btn) {
    const { ready, error } = checkDraft(r);
    const alert = $('[role="alert"]', inspector);
    alert.hidden = !error;
    alert.textContent = error;
    btn.disabled = view.busy || !ready;
  }
}
function setSplit(show) {
  formField('action').value = show ? 'split' : 'single';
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
  formField(slot===0 ? 'invoice' : 'secondInvoice').value = id;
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
  const posting = formField('posting')?.value, bank = book.receipts.find(b=>b.id===formField('bankReceipt')?.value);
  const decision = formField('decision')?.value;
  view.busy = true;
  inspector.setAttribute('aria-busy','true');
  for (const el of inspector.querySelectorAll('button,input,select')) el.disabled = true;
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
    if (!rows.some(row=>row.id===view.id)) view.id = rows[0]?.id ?? '';
    renderHeader();
    renderLedger(rows);
    renderBench();
    $('[role="status"]').textContent = r.id + ' · ' + message;
    (selectedRow() || search).focus({ preventScroll:true });
  }, 140);
}
function changeView(patch, focusSelection = false) {
  if (view.busy || dialog.open) return;
  const next = { ...view, ...patch };
  const rows = visibleRows(next);
  const id = rows.some(r=>r.id===next.id) ? next.id : rows[0]?.id ?? '';
  const leaving = next.mode !== view.mode || id !== view.id;
  const apply = () => {
    Object.assign(view, { mode:next.mode, query:next.query, only:next.only, id });
    search.value = view.query;
    renderHeader();
    renderLedger(rows);
    if (leaving) {
      view.dirty = false;
      $('[role="status"]').textContent = '';
      renderBench();
    }
    if (focusSelection) {
      if (id && matchMedia('(max-width: 650px)').matches) {
        inspector.focus({ preventScroll:true });
        inspector.scrollIntoView({ block:'start' });
      } else (selectedRow() || search).focus({ preventScroll:true });
    }
  };
  if (leaving && view.dirty) {
    search.value = view.query;
    pendingChange = apply;
    dialog.showModal();
    $('#stay').focus();
  } else apply();
}
function closeGuard(discard) {
  const apply = pendingChange;
  pendingChange = null;
  dialog.close();
  if (discard) apply?.();
  else (lastField?.isConnected ? lastField : selectedRow() || search).focus({ preventScroll:true });
}
function toggleAppearance(key) {
  const root = document.documentElement;
  const [first,second] = key === 'theme' ? ['light','dark'] : ['blue','vermilion'];
  const active = root.dataset[key] === first;
  root.dataset[key] = active ? second : first;
  $('#'+key).setAttribute('aria-pressed', String(active));
}
function chooseMode(mode, only = false) {
  changeView({ mode, only, query:'' });
}
document.addEventListener('click', event => {
  const btn = event.target.closest('button,.record');
  if (!btn || btn.disabled || view.busy) return;
  if (dialog.open) {
    if (btn.id === 'stay' || btn.id === 'discard') closeGuard(btn.id === 'discard');
    return;
  }
  if (btn.dataset.mode) chooseMode(btn.dataset.mode);
  else if (btn.dataset.queue) chooseMode(btn.dataset.queue,true);
  else if (btn.matches('.record')) changeView({ id:btn.dataset.recordId },true);
  else if (btn.dataset.action === 'filter-exception') changeView({ only:!view.only });
  else if (btn.dataset.action === 'add-split') {
    setSplit(true);
    markDirty();
    formField('secondInvoice').focus();
  } else if (btn.dataset.assign) assign(btn.dataset.assign);
  else if (btn.dataset.action === 'submit-command') commit();
  else if (btn.id === 'theme' || btn.id === 'signal') toggleAppearance(btn.id);
  else if (btn.hasAttribute('data-open-lines')) chooseMode('line');
});
dialog.addEventListener('cancel', event => { event.preventDefault(); closeGuard(false); });
function edit(event) {
  if (view.busy || !event.target.matches('[data-field]')) return;
  lastField = event.target;
  if (event.target.dataset.field === 'action') setSplit(event.target.value === 'split');
  markDirty();
}
inspector.addEventListener('input',edit);
inspector.addEventListener('change',edit);
inspector.addEventListener('focusin',event=>{ if (event.target.matches('[data-field]')) lastField = event.target; });
search.addEventListener('input',event=>{ if (!composing && !event.isComposing) changeView({query:search.value}); });
document.addEventListener('compositionstart',()=>{ composing = true; });
document.addEventListener('compositionend',event=>{
  composing = false;
  if (event.target === search) changeView({ query:search.value });
});
document.addEventListener('keydown', event => {
  if (composing || event.isComposing || event.keyCode === 229 || dialog.open || view.busy ||
      event.ctrlKey || event.altKey || event.metaKey) return;
  const key = event.key.toLowerCase();
  if (key === 'escape') {
    event.preventDefault();
    if (event.target === search && view.query) changeView({ query:'' });
    if (!dialog.open) (selectedRow() || search).focus();
    return;
  }
  if (event.target.matches('input,select,textarea')) {
    if (event.target === search && key === 'enter') selectedRow()?.focus();
    return;
  }
  const mode = { '1':'receipt','2':'line','3':'request' }[key];
  if (mode) chooseMode(mode);
  else if (key === '/') { event.preventDefault(); search.focus(); search.select(); }
  else if (key === 'i' || key === 'c') toggleAppearance(key === 'i' ? 'theme' : 'signal');
  else if (['j','k','arrowup','arrowdown'].includes(key)) {
    event.preventDefault();
    const rows = [...document.querySelectorAll('.record')];
    const index = rows.indexOf(event.target.closest('.record') || selectedRow());
    const step = key === 'j' || key === 'arrowdown' ? 1 : -1;
    rows[Math.max(0,Math.min(rows.length-1,index+step))]?.focus();
  } else if ((key === 'enter' || key === ' ') && event.target.matches('.record')) {
    event.preventDefault();
    changeView({ id:event.target.dataset.recordId },true);
  }
});
$('#modes').innerHTML = Object.entries(modes).map(([key,m]) =>
  `<button data-mode="${key}" aria-label="${m.index} · ${m.title}"><span class="index" data-numeric>${m.index}</span><span>${m.title}</span></button>`).join('');
$('#queues').innerHTML = Object.entries(modes).map(([key,m]) =>
  `<button data-queue="${key}" title="${m.queue} 전표 보기">${m.queue} <b data-numeric></b></button>`).join('');
$('#period').textContent = book.meta.period.replace('-','.');
$('#academy').textContent = book.meta.academy;
$('#actor').textContent = book.meta.actor;
$('#stamp').textContent = book.meta.asOf;
renderHeader();
renderLedger(visibleRows(view));
renderBench();
