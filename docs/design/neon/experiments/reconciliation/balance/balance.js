'use strict';

// Compare the two faces against a private copy of the shared rehearsal ledger.
const book = structuredClone(window.RECONCILE_SEED);
const modes = {
  receipt: { rows: book.receipts, source: '통장 입금', target: '청구 배분', queue: '미배분', columns: ['입금일', '입금자', '입금액', '잔액', '처리 상태'] },
  line: { rows: book.lines, source: '카드 매출', target: '통장 대조', queue: '정산', columns: ['거래일', '가맹점', '예정 입금', '차이 Δ', '처리 상태'] },
  request: { rows: book.requests, source: '원납부', target: '환불 결재', queue: '환불', columns: ['신청일', '신청인', '신청액', '기준액', '처리 상태'] }
};
const $ = selector => document.querySelector(selector);
const inspector = $('[data-role="inspector"]');
const search = $('[data-role="search-input"]');
const guard = $('dialog');
const view = { mode: 'receipt', id: book.receipts[0].id, query: '', exception: false, dirty: false, busy: false, notice: '' };
let pendingLeave, lastField, composing = false;

const esc = value => String(value ?? '').replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const wonFormat = new Intl.NumberFormat('ko-KR');
const fmt = n => n == null ? '—' : (n < 0 ? '−' : '') + wonFormat.format(Math.abs(n));
const signed = n => n > 0 ? '+' + fmt(n) : fmt(n);
const numeric = value => '<span data-numeric>' + esc(value) + '</span>';
const field = name => inspector.querySelector('[data-field="' + name + '"]');
const invoice = id => book.invoices.find(i => i.id === id);
const openAmount = i => Math.max(0, i.amount - i.received);
const openInvoices = () => book.invoices.filter(i => openAmount(i) > 0);
const active = () => modes[view.mode].rows.find(r => r.id === view.id);
const legalCap = r => {
  const b = r.snapshot.basis;
  return b ? Math.max(0, Math.floor(b.paid * b.numerator / b.denominator) - b.previousRefunded) : null;
};
function state(mode, r) {
  if (mode === 'receipt') {
    const settlement = r.purpose === 'settlement';
    if (r.remaining) return ['action', settlement ? '정산 잔액' : '미배분'];
    return ['complete', settlement ? '대사 완료' : '배분 완료'];
  }
  if (mode === 'line') {
    if (r.confirmed) return ['complete', '대사 완료'];
    return r.actual === null ? ['pending', '미확인'] : ['action', '차이 확인'];
  }
  if (r.state === 'done') return ['complete', '환불 완료'];
  if (r.allowed === false) return ['rejected', '반려'];
  if (r.state === 'declined') return ['rejected', '환불 거절'];
  return r.allowed ? ['pending', '승인 · 실행 대기'] : ['action', '결재 대기'];
}
const isException = (mode, r) => ['action','pending'].includes(state(mode,r)[0]) || r.state === 'declined';
const symbols = {complete:'●',pending:'○',action:'◈',rejected:'✕'};
function rowValues(mode, r) {
  if (mode === 'receipt') return [r.day, r.payer, r.amount, fmt(r.remaining)];
  if (mode === 'line') return [r.tradeDay, r.merchant, r.net, r.actual == null ? '—' : signed(r.actual-r.net)];
  return [r.day, r.name, r.payment.amount, fmt(legalCap(r))];
}
function visibleRows(mode = view.mode, query = view.query, exception = view.exception) {
  const term = query.trim().toLowerCase();
  return modes[mode].rows.filter(r => (!exception || isException(mode,r)) &&
    [r.id,...rowValues(mode,r),r.account,r.reference,r.title,r.issuer,r.invoice,state(mode,r)[1]].join(' ').toLowerCase().includes(term));
}
function header() {
  const entries = Object.entries(modes);
  const count = entries.reduce((n,[,m]) => n + m.rows.length,0);
  const done = entries.reduce((n,[k,m]) => n + m.rows.filter(r => state(k,r)[0] === 'complete').length,0);
  const percent = done * 100 / count;
  $('#rate').textContent = percent.toFixed(1) + '% · ' + done + ' / ' + count;
  $('#arc').setAttribute('stroke-dasharray', percent + ' 100');
  $('#queues').innerHTML = entries.map(([k,m]) => `<button data-queue="${k}" title="${m.target} 예외만 보기">${m.queue} ${numeric(m.rows.filter(r => isException(k,r)).length)}</button>`).join('');
  document.querySelectorAll('[data-mode]').forEach(el => el.setAttribute('aria-pressed',el.dataset.mode === view.mode));
}
function ledger(rows) {
  const m = modes[view.mode];
  $('#source-kind').textContent = m.source;
  $('#target-kind').textContent = m.target;
  $('#count').textContent = rows.length + '건';
  $('[data-action="filter-exception"]').setAttribute('aria-pressed',view.exception);
  $('#columns').innerHTML = m.columns.map(t => '<span>' + t + '</span>').join('');
  $('#records').innerHTML = rows.map(r => {
    const [day,party,amount,balance] = rowValues(view.mode,r);
    const [status,label] = state(view.mode,r);
    const selected = r.id === view.id;
    return `<button class="record row-grid" data-record-id="${r.id}" data-selected="${selected}" aria-pressed="${selected}" data-exception="${isException(view.mode,r)}" data-status="${status}" title="${esc(r.id + ' · ' + party)}">
      <span class="date" data-numeric>${day.slice(5).replace('-','/')}</span><span class="party">${esc(party)}</span>${numeric(fmt(amount))}<span data-numeric class="${status==='action'?'exception':''}">${balance}</span><span class="status ${status}">${symbols[status]} ${label}</span></button>`;
  }).join('');
  $('[data-role="empty-state"]').hidden = rows.length > 0;
  const total = rows.reduce((n,r) => n + rowValues(view.mode,r)[2],0);
  $('#subtotal').innerHTML = `<span>조회 ${m.columns[2]} 합계</span><strong data-numeric>${fmt(total)} 원</strong>`;
}
function sourceReading(r) {
  const mode = view.mode;
  let name, code, amount, label, facts;
  if (mode === 'receipt') {
    name = r.payer; code = r.account; amount = r.amount; label = '통장 입금액';
    facts = [['거래일',r.day],['은행 거래번호',r.reference]];
  } else if (mode === 'line') {
    name = r.merchant; code = r.issuer; amount = r.gross; label = '카드 매출';
    facts = [['수수료',fmt(r.fee)],['예정 입금',fmt(r.net)],['거래번호',r.reference]];
  } else {
    name = r.name; code = r.snapshot.targetTitle || r.title;
    amount = r.snapshot.basis?.paid ?? r.snapshot.received; label = '대상 실납부';
    facts = [['경과 / 총 수업',r.snapshot.basis ? r.snapshot.basis.elapsedMinutes + ' / ' + r.snapshot.tuition.totalMinutes + '분' : '근거 없음'],['기환불',fmt(r.snapshot.basis?.previousRefunded ?? r.snapshot.refunded)],['원 청구',r.invoice]];
  }
  return `<div class="reading-top"><b>${esc(name)}</b><span>${esc(code)}</span></div>
    <div class="measure-line"><strong class="measure" data-numeric>${fmt(amount)}</strong><span class="unit">원 · ${label}</span></div>
    <div class="source-facts">${facts.map(([k,v]) => `<div><span>${k}</span> ${numeric(v)}</div>`).join('')}</div>`;
}
function render() {
  const rows = visibleRows();
  if (!rows.some(r => r.id === view.id)) view.id = rows[0]?.id ?? '';
  const r = active();
  header(); ledger(rows);
  search.value = view.query;
  inspector.dataset.empty = String(!r);
  if (r) inspector.dataset.recordId = r.id;
  else delete inspector.dataset.recordId;
  $('#source-id').textContent = r?.id || '';
  $('#source-reading').innerHTML = r ? sourceReading(r) : '';
  $('#target-state').textContent = r ? state(view.mode,r)[1] : '';
  lastField = null;
  if (!r) {
    $('#work').innerHTML = '<p class="empty">대조할 전표가 없습니다.</p>';
    beam(null,1); return;
  }
  const body = view.mode === 'receipt' ? receiptEditor(r) : view.mode === 'line' ? lineEditor(r) : refundEditor(r);
  const code = {receipt:'allocation-flow',line:'delta-spectrum',request:'refund-gauge'}[view.mode];
  $('#work').innerHTML = `<div class="target-reading"><div class="reading-top"><b id="metric-label"></b><span>단위 원</span></div>
    <div class="measure-line"><strong class="measure" data-numeric id="metric"></strong><span class="unit" id="metric-unit"></span></div>
    <div class="equation" id="equation"></div><svg class="plot" data-telemetry="${code}" viewBox="0 0 500 25" preserveAspectRatio="none" role="img"></svg></div>
    <div class="editor">${body}<div class="feedback"><p role="alert" hidden></p><p role="status" aria-live="polite"></p></div></div>`;
  sync();
}
const opt = (value,text,selected=false) => `<option value="${esc(value)}"${selected?' selected':''}>${esc(text)}</option>`;
const select = (key,opts) => `<select data-field="${key}">${opts}</select>`;
const label = (title,control) => `<label class="field"><span>${title}</span>${control}</label>`;
const moneyInput = (key,value='') => `<input data-field="${key}" data-numeric inputmode="numeric" autocomplete="off" placeholder="0" value="${value}">`;
const reason = (name='처리 근거') => `<div class="reason">${label(name,'<input data-field="reason" maxlength="300" placeholder="확인한 내용을 입력하세요">')}</div>`;
const command = (name,hint) => `<div class="command"><span class="caption">${hint}</span><button type="button" data-action="submit-command">${name}</button></div>`;
const fact = (k,v,number=false) => `<div class="fact"><span>${k}</span><b${number?' data-numeric':''}>${esc(v)}</b></div>`;
function allocationHistory(r) {
  const rows = [...book.allocations,...book.dispositions].filter(a => a.receipt === r.id);
  if (!rows.length) return '';
  return `<details><summary>기존 처리 내역 ${numeric(rows.length)}건</summary>${rows.map(a => `<p>${esc(a.invoice || '선수금')} · ${numeric(fmt(a.amount))}원 · ${esc(a.reason)}</p>`).join('')}</details>`;
}
function receiptEditor(r) {
  if (r.purpose === 'settlement') return `<div class="group-heading"><h3>가맹점 정산 입금</h3></div><p>가맹점 매출과 통장 입금을 정산 원장에서 대조합니다.</p><button data-go-line>정산 원장 열기 ↗</button>`;
  if (!r.remaining) return '<div class="group-heading"><h3>배분 완료</h3></div>' + allocationHistory(r);
  const candidates = openInvoices();
  const options = opt('','청구 선택') + candidates.map(i => opt(i.id,i.name+' · '+i.id+' · '+fmt(openAmount(i))+'원')).join('');
  const split = (second=false) => `<div class="fields" ${second?'id="second-split" hidden':''}>
    ${label(second?'두 번째 청구':'첫 번째 청구',select(second?'secondInvoice':'invoice',options))}
    ${label(second?'두 번째 배분액':'배분액',moneyInput(second?'secondAmount':'amount') + '<span class="help" data-role="'+(second?'second-helper':'amount-helper')+'"></span>')}</div>`;
  return `<div class="group-heading"><h3>미수 청구</h3><span>미수 잔액까지 바로 배분</span></div>
    <div class="candidates">${candidates.map(i => `<div class="candidate">${numeric(i.id)}<strong>${esc(i.name)}</strong>${numeric(fmt(openAmount(i)))}<button class="assign" data-assign="${i.id}" aria-label="${esc(i.name)} 미수 청구 배분">＋ 배분</button></div>`).join('') || '<p>미수 청구가 없습니다.</p>'}</div>
    <div class="group-heading"><h3>배분 명세</h3><label>배분 방식　${select('action',opt('single','단일 배분')+opt('split','분할 배분'))}</label></div>
    ${split()}${split(true)}<button type="button" class="split-add" data-action="add-split">＋ 두 번째 청구</button>
    ${reason('배분 근거')}${command('배분 확정','<span data-role="live-remaining" data-numeric></span>')}${allocationHistory(r)}`;
}
function lineEditor(r) {
  if (r.confirmed) return `<div class="group-heading"><h3>입금 대조 내역</h3></div><div class="evidence">${fact('원 청구',r.invoice,true)}${fact('정산 입금',r.bankReceipt,true)}${fact('실입금액',fmt(r.actual)+'원',true)}${fact('확인 근거',r.reason || r.bankReference)}</div>`;
  const postings = book.postings.filter(p => p.merchant === r.merchant && p.amount === r.gross && (p.evidence === r.reference || (p.paymentKey && p.paymentKey === r.paymentKey)));
  let postingOpts = opt('','수납 원장 선택');
  if (r.invoice) postingOpts += opt(r.invoice,r.invoice+' · '+invoice(r.invoice).name,true);
  postingOpts += postings.map(p => opt(p.invoice,p.invoice+' · '+p.name)).join('');
  const banks = book.receipts.filter(b => b.purpose === 'settlement' && b.payer.includes(r.merchant));
  const bankOpts = opt('','정산 입금 선택')+banks.map(b => opt(b.id,b.id+' · 잔액 '+fmt(b.remaining)+'원',r.bankReceipt===b.id)).join('');
  return `<div class="group-heading"><h3>가맹점 정산 대조</h3><span>${numeric(r.dueDay)} 입금 예정</span></div>
   <div class="fields">${label('매칭 수납 원장',select('posting',postingOpts))}${label('통장 정산 입금',select('bankReceipt',bankOpts))}</div>
   <div class="fields">${fact('은행 거래번호',r.bankReference || '연결 전')}${label('실입금액',moneyInput('actual',r.actual ?? ''))}</div>
   ${reason('대조 근거')}${command('입금 대조 저장','실입금액과 예정 입금액을 대조합니다.')}`;
}
function refundEditor(r) {
  const b = r.snapshot.basis;
  const next = r.allowed === null, executable = r.allowed && r.state === 'approved';
  return `<div class="group-heading"><h3>반환 산정 근거</h3><span>학원법 시행령 제18조</span></div>
    <div class="evidence">${fact('신청 사유',r.payment.reason)}${fact('산정 비율 · 경과 시간',b ? b.numerator+'/'+b.denominator+' · '+b.elapsedMinutes+'분' : '산정 근거 없음',!!b)}
    ${fact('신청액',fmt(r.payment.amount)+'원',true)}${fact('법정 반환 기준액',legalCap(r) == null ? '근거 없음' : fmt(legalCap(r))+'원',legalCap(r)!=null)}</div>
    ${next ? `<div class="fields">${label('결재 결과',select('decision',opt('yes','승인')+opt('no','반려')))}${fact('결재 담당',book.operators.find(o=>o.id===r.approver)?.name)}</div>${reason('결재 근거')}${command('결재 결과 저장','1 / 2　결재 후 실행 가능')}` :
    `<div class="group-heading"><h3>${state('request',r)[1]}</h3></div><p>${esc(r.decisionReason)}</p>${executable ? command('승인된 환불 실행','2 / 2　승인 금액 '+fmt(r.payment.amount)+'원') : ''}`}`;
}

function moneyValue(key) {
  const raw = field(key)?.value.trim() || '';
  if (!raw) return 0;
  if (!/^(?:\d+|\d{1,3}(?:,\d{3})+)$/.test(raw)) return NaN;
  const n = Number(raw.replaceAll(',',''));
  return Number.isSafeInteger(n) ? n : NaN;
}
function korean(n) {
  if (!Number.isSafeInteger(n) || n <= 0) return '';
  const parts = [];
  for (const [unit,word] of [[1e12,'조'],[1e8,'억'],[1e4,'만'],[1,'']]) {
    if (n >= unit) parts.push(fmt(Math.floor(n/unit))+word);
    n %= unit;
  }
  return parts.join(' ')+' 원';
}
function splits() {
  if (!field('action')) return [];
  const items = [[field('invoice').value,moneyValue('amount')]];
  if (field('action').value==='split') items.push([field('secondInvoice').value,moneyValue('secondAmount')]);
  return items;
}
const totalAmount = items => items.reduce((n,[,a]) => n + (Number.isFinite(a) ? a : 0),0);
function beam(delta,scale) {
  const angle = delta ? Math.sign(delta)*Math.min(13,2+11*Math.abs(delta)/Math.max(1,scale)) : 0;
  $('#lever').setAttribute('transform','rotate('+angle+' 60 16)');
  $('#lever').style.visibility = delta == null ? 'hidden' : '';
  $('#beam').setAttribute('aria-label',delta == null ? '균형계 · 대조값 없음' : '균형계 · 차이 '+signed(delta)+'원');
}
const path = (d,style='track',extra='') => `<path class="${style}" d="${d}" ${extra}/>`;
function ruler() {
  return Array.from({length:41},(_,i) => `M${2+i*12.4} 20v${i%10===0? -9 : i%5===0? -6:-3}`).join('');
}
function graduation(x,style) {
  return path('M'+x+' 2v19',style)+`<path d="m${x-3} 1h6l-3 4Z" class="${style}" />`;
}
function reading(label,value,unit,equation,plot,offset,scale) {
  $('#metric-label').textContent = label;
  $('#metric').textContent = value;
  $('#metric').dataset.wide = value.length>11;
  $('#metric-unit').textContent = unit;
  $('#equation').innerHTML = equation;
  const svg = $('.plot');
  svg.innerHTML = path(ruler())+plot;
  svg.setAttribute('aria-label',label+' '+value+' '+unit+' · '+$('#equation').textContent);
  beam(offset,scale);
}
function receiptEquation(r) {
  const items = splits();
  const allocated = r.amount-r.remaining;
  const sum = totalAmount(items);
  const left = r.remaining-sum;
  const amountLine = (amount,caption) => numeric(fmt(amount))+' '+caption;
  const terms = [];
  if (allocated) terms.push(amountLine(allocated,r.purpose==='settlement'?'연결':'기처리'));
  items.forEach(([,a]) => { if (a>0) terms.push(numeric(fmt(a))); });
  terms.push('<span class="accent">['+amountLine(left,r.purpose==='settlement'?'대사 잔액':'미배분')+']</span>');
  const axis = value => 2+496*Math.max(0,Math.min(1,value/r.amount));
  let chart = path('M2 11H498','track','stroke-dasharray="3 3"');
  if (allocated) chart += path('M2 11H'+axis(allocated),'ink-line');
  let running = allocated;
  items.forEach(([,n]) => {
    if (n>0) {
      const x = axis(running); running+=n;
      chart += path('M'+x+' 11H'+axis(running),'signal-line')+graduation(axis(running),'signal-line');
    }
  });
  if (!sum) chart+=graduation(axis(allocated),'ink-line');
  if (left<0) chart+=path('M2 4H498v17H2Z','signal-line','stroke-dasharray="4 2"');
  const metric = r.purpose==='settlement'?'가맹점 대사 잔액':'예상 미배분';
  reading(metric,fmt(left),'원',numeric(fmt(r.amount))+' = '+terms.join(' + '),chart,left,r.amount);
  if (field('amount')) {
    $('[data-role="amount-helper"]').textContent = korean(moneyValue('amount'));
    $('[data-role="second-helper"]').textContent = korean(moneyValue('secondAmount'));
    $('[data-role="live-remaining"]').textContent = '미배분 '+fmt(r.remaining)+' → '+fmt(left)+'원';
    document.querySelectorAll('[data-assign]').forEach(btn => {
      const used = items.some(([id])=>id===btn.dataset.assign);
      btn.disabled = view.busy || used || left<=0 || (items.length===2 && items.every(([id])=>id));
      btn.textContent = used?'✓ 선택':'＋ 배분';
    });
  }
}
function lineEquation(r) {
  const a = field('actual');
  const actual = a ? (a.value.trim() && Number.isFinite(moneyValue('actual')) ? moneyValue('actual') : null) : r.actual;
  const delta = actual == null ? null : actual-r.net;
  const range = Math.max(1, ...book.lines.filter(l=>l.actual!=null).map(l=>Math.abs(l.actual-l.net)),Math.abs(delta ?? 0));
  let chart=path('M2 12H498')+path('M250 3v18','ink-line');
  if (delta != null) {
    const x=250+247*delta/range;
    chart+=path('M250 12H'+x,'signal-line')+graduation(x,'signal-line');
  }
  const eq = '실입금 '+numeric(fmt(actual))+' − 예정 '+numeric(fmt(r.net))+' = Δ '+numeric(signed(delta));
  reading('입금 차이 Δ',signed(delta),actual == null ? '실입금 미입력' : delta===0 ? '원 · 일치' : '원',eq,chart,delta,range);
}
function refundEquation(r) {
  const b = r.snapshot.basis, cap = legalCap(r), requested = r.payment.amount;
  const paid = b?.paid ?? r.snapshot.received, prior = b?.previousRefunded ?? r.snapshot.refunded;
  const delta = cap==null ? null : requested-cap;
  const pos = v => 2+496*Math.min(1,v/Math.max(1,paid,prior+requested));
  let chart = path('M2 12H498')+path('M2 12H'+pos(prior),'ink-line')+graduation(pos(prior+requested),'signal-line');
  if (cap!=null) chart+=path('M'+pos(prior+cap)+' 5v18','ink-line','stroke-dasharray="2 2"');
  const eq = b ? numeric(fmt(paid))+' × '+numeric(b.numerator+'/'+b.denominator)+' − '+numeric(fmt(prior))+' = '+numeric(fmt(cap)) : '반환 산정 근거가 없습니다.';
  reading('법정 반환 기준액',fmt(cap),delta==null ? '' : '원 · 신청 차이 '+signed(delta)+'원',eq,chart,delta,paid);
}
function validation(r) {
  if (view.mode==='receipt') {
    const items=splits(), sum=totalAmount(items);
    if (sum>r.remaining) return '배분 가능 잔액을 초과했습니다.';
    if (items.some(([,a])=>!Number.isFinite(a))) return '원 단위 양의 정수를 입력하세요.';
    if (items.some(([id,a])=>id && (!invoice(id) || a>openAmount(invoice(id))))) return '선택한 청구의 미수 잔액을 초과했습니다.';
    if (items.length===2 && items[0][0] && items[0][0]===items[1][0]) return '서로 다른 청구를 선택하세요.';
    if (!items.length || items.some(([id,a])=>!id || a<=0)) return false;
  } else if (view.mode==='line') {
    if (!field('actual') || !field('actual').value.trim()) return false;
    const actual=moneyValue('actual'), bank=book.receipts.find(b=>b.id===field('bankReceipt').value);
    if (!Number.isFinite(actual)) return '실입금액을 원 단위로 입력하세요.';
    if (actual!==r.net) return '입금 차이가 남아 있습니다. 수납 원장과 실입금액을 확인하세요.';
    if (bank && actual>bank.remaining) return '선택한 통장 정산 잔액을 초과했습니다.';
    if (!bank || !field('posting').value) return false;
  } else {
    if (r.approver!==book.actor || r.owner===book.actor) return '이 전표의 결재 담당자를 확인하세요.';
    if (r.allowed && r.state==='approved') {
      const i=invoice(r.invoice);
      return i && r.payment.amount<=i.received-i.refunded ? true : '순납부 잔액을 초과해 실행할 수 없습니다.';
    }
    if (r.allowed!==null) return false;
  }
  return !!field('reason')?.value.trim();
}
function sync() {
  const r=active();
  if (!r) return;
  if (view.mode==='receipt') receiptEquation(r);
  else if (view.mode==='line') lineEquation(r);
  else refundEquation(r);
  const btn=$('[data-action="submit-command"]');
  const valid=btn ? validation(r) : false;
  if (btn) btn.disabled=view.busy || valid!==true;
  const alert=inspector.querySelector('[role="alert"]');
  alert.hidden=typeof valid!=='string';
  alert.textContent=alert.hidden?'':valid;
  inspector.querySelector('[role="status"]').textContent=view.notice;
}
function toggleSplit(show) {
  field('action').value = show?'split':'single';
  $('#second-split').hidden=!show;
  $('[data-action="add-split"]').hidden=show;
  if (!show) { field('secondInvoice').value=''; field('secondAmount').value=''; }
}
function assign(id) {
  const items=splits(), index=items.findIndex(([key])=>!key);
  const slot=index<0 ? items.length : index;
  const available=active().remaining-totalAmount(items.filter((_,i)=>i!==slot));
  if (slot>1 || available<=0) return;
  if (slot===1) toggleSplit(true);
  field(slot===0?'invoice':'secondInvoice').value=id;
  field(slot===0?'amount':'secondAmount').value=Math.min(available,openAmount(invoice(id)));
  view.dirty=true; view.notice=''; sync();
}
function commit() {
  const r=active();
  if (!r || view.busy || validation(r)!==true) return;
  const note=field('reason')?.value.trim();
  const entries=splits(), decision=field('decision')?.value, posting=field('posting')?.value;
  const bank=book.receipts.find(b=>b.id===field('bankReceipt')?.value), actual=moneyValue('actual');
  view.busy=true;
  const btn=$('[data-action="submit-command"]');
  btn.textContent='저장 중'; btn.disabled=true;
  inspector.querySelectorAll('input,select,button').forEach(el=>el.disabled=true);
  search.disabled=true;
  setTimeout(()=>{
    if (view.mode==='receipt') {
      for (const [id,a] of entries) {
        const i=invoice(id);
        book.allocations.push({receipt:r.id,invoice:id,title:i.title,name:i.name,amount:a,reason:note,day:book.meta.asOf.slice(0,10)});
        i.received+=a; r.remaining-=a;
      }
      view.notice='배분을 저장했습니다. 미배분 '+fmt(r.remaining)+'원';
    } else if (view.mode==='line') {
      Object.assign(r,{invoice:posting,bankReceipt:bank.id,bankReference:bank.reference,actual,confirmed:true,reason:note,day:bank.day});
      bank.remaining-=actual;
      view.notice='입금 대조를 저장했습니다.';
    } else if (r.allowed===null) {
      Object.assign(r,{allowed:decision==='yes',state:decision==='yes'?'approved':null,decidedBy:book.actor,decisionReason:note});
      view.notice=decision==='yes'?'승인했습니다. 환불 실행을 확인하세요.':'반려 사유를 저장했습니다.';
    } else {
      r.state='done'; invoice(r.invoice).refunded+=r.payment.amount;
      view.notice='승인된 환불을 실행했습니다.';
    }
    view.notice=r.id+' · '+view.notice;
    view.dirty=false; view.busy=false; search.disabled=false;
    render();
    ($('[data-action="submit-command"]:enabled') || selectedRow() || search).focus({preventScroll:true});
  },180);
}
function askLeave(callback) {
  if (view.busy || guard.open) return;
  if (!view.dirty) { callback(); return; }
  pendingLeave=callback;
  guard.showModal();
}
function changeView({mode=view.mode,query=view.query,exception=view.exception,id}, focusBench=false) {
  if (view.busy) return;
  const rows=visibleRows(mode,query,exception);
  const nextId=id ?? (mode===view.mode && rows.some(r=>r.id===view.id)?view.id:rows[0]?.id || '');
  const changed=mode!==view.mode || nextId!==view.id;
  const apply=()=>{
    Object.assign(view,{mode,query,exception,id:nextId});
    if (changed) {
      view.dirty=false; view.notice=''; render();
    } else if (!id) {
      ledger(rows); header(); search.value=view.query;
    }
    if (focusBench) {
      if (matchMedia('(max-width:820px)').matches) {
        inspector.focus({preventScroll:true});
        inspector.scrollIntoView({block:'start'});
      } else selectedRow()?.focus({preventScroll:true});
    }
  };
  if (changed && view.dirty) search.value=view.query;
  if (changed) askLeave(apply); else apply();
}
function selectedRow() { return $('#records [data-selected="true"]'); }
function chooseMode(mode,exception=false) { changeView({mode,query:'',exception}); }
function keepDraft() {
  pendingLeave=null; guard.close();
  (lastField?.isConnected ? lastField : field('reason') || selectedRow())?.focus({preventScroll:true});
}
$('#stay').onclick=keepDraft;
$('#discard').onclick=()=>{const change=pendingLeave; pendingLeave=null; guard.close(); change?.(); (selectedRow()||search).focus({preventScroll:true});};
guard.addEventListener('cancel',e=>{e.preventDefault();keepDraft();});
function toggleTheme() {
  const root=document.documentElement;
  root.dataset.theme=root.dataset.theme==='light'?'dark':'light';
}
function toggleSignal() {
  const root=document.documentElement;
  root.dataset.signal=root.dataset.signal==='blue'?'vermilion':'blue';
}
$('#theme').onclick=toggleTheme;
$('#signal').onclick=toggleSignal;
document.addEventListener('click',e=>{
  const btn=e.target.closest('button');
  if (!btn || view.busy || guard.open) return;
  if (btn.dataset.mode) chooseMode(btn.dataset.mode);
  else if (btn.dataset.queue) chooseMode(btn.dataset.queue,true);
  else if (btn.matches('.record')) changeView({id:btn.dataset.recordId},true);
  else if (btn.dataset.action==='filter-exception') changeView({exception:!view.exception});
  else if (btn.dataset.assign) assign(btn.dataset.assign);
  else if (btn.dataset.action==='add-split') {toggleSplit(true); view.dirty=true; sync(); field('secondInvoice').focus();}
  else if (btn.dataset.action==='submit-command') commit();
  else if (btn.hasAttribute('data-go-line')) chooseMode('line');
});
function updateDraft(e) {
  if (!e.target.matches('[data-field]') || view.busy) return;
  lastField=e.target; view.dirty=true; view.notice='';
  if (e.target===field('action')) toggleSplit(e.target.value==='split');
  sync();
}
inspector.addEventListener('input',updateDraft);
inspector.addEventListener('change',updateDraft);
inspector.addEventListener('focusin',e=>{if(e.target.matches('[data-field]')) lastField=e.target;});
search.addEventListener('input',()=>{if (!composing) changeView({query:search.value});});
document.addEventListener('compositionstart',()=>{composing=true;});
document.addEventListener('compositionend',e=>{composing=false;if(e.target===search) changeView({query:search.value});});
document.addEventListener('keydown',e=>{
  if (composing || e.isComposing || e.keyCode===229) return;
  if (view.busy || guard.open || e.altKey || e.ctrlKey || e.metaKey) return;
  const key=e.key.toLowerCase();
  if (key==='escape') {
    e.preventDefault();
    if (e.target===search && view.query) changeView({query:''});
    if (!guard.open) (selectedRow()||search).focus();
    return;
  }
  if (e.target.matches('input,select,textarea')) {
    if (e.target===search && key==='enter') (selectedRow()||search).focus();
    return;
  }
  const mode={'1':'receipt','2':'line','3':'request'}[key];
  if (mode) {e.preventDefault();chooseMode(mode);return;}
  if (key==='/') {e.preventDefault();search.focus();search.select();return;}
  if (key==='i') toggleTheme();
  if (key==='c') toggleSignal();
  if (['j','k','arrowdown','arrowup'].includes(key)) {
    e.preventDefault();
    const rows=[...document.querySelectorAll('.record')];
    const from=rows.indexOf(document.activeElement.matches('.record')?document.activeElement:selectedRow());
    const step=key==='j'||key==='arrowdown'?1:-1;
    rows[Math.max(0,Math.min(rows.length-1,from+step))]?.focus();
  }
  // Native button activation handles Enter and Space for focused ledger rows.
});
$('#academy').textContent=book.meta.academy;
$('#period').textContent=book.meta.period.replace('-','.');
$('#asof').textContent=book.meta.asOf;
$('#actor').textContent='담당　'+book.meta.actor;
render();
