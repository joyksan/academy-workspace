'use strict';

const db = structuredClone(window.RECONCILE_SEED);
const $ = selector => document.querySelector(selector);
const inspector = $('[data-role="inspector"]');
const search = $('[data-role="search-input"]');
const dialog = $('dialog');
const kinds = {
  receipt: { rows: db.receipts, name: '입금 배분', queue: '입금 미배분', index: 'RECEIPT' },
  line: { rows: db.lines, name: 'PG·단말 정산', queue: '정산 미대사', index: 'SETTLEMENT' },
  request: { rows: db.requests, name: '환불 결재', queue: '환불 미처리', index: 'REFUND' }
};
const modes = Object.keys(kinds);
let mode = 'receipt', selected = db.receipts[0], query = '', exceptions = false;
let draft, initial, saving = false, composing = false, deferred, lastField;
const amountFormat = new Intl.NumberFormat('ko-KR');
const format = value => (value < 0 ? '−' : '') + amountFormat.format(Math.abs(value));
const signed = value => (value > 0 ? '+' : '') + format(value);
const esc = value => String(value ?? '').replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'})[c]);
const number = value => '<span data-numeric>' + esc(value) + '</span>';
const invoice = id => db.invoices.find(row => row.id === id);
const posting = row => db.postings.find(p => p.evidence === row.reference);
const short = id => id.replace('-2612-', '-');
const bankFor = id => db.receipts.find(r => r.id === id);
const basisAmount = b => b && Math.max(0, Math.floor(b.paid * b.numerator / b.denominator) - b.previousRefunded);
const stateLabels = {
  receipt: { action:'미배분', complete:'배분 완료' },
  line: { action:'입금 차이', pending:'미확인', complete:'대사 완료' },
  request: { action:'결재 대기', pending:'승인 · 실행 대기', complete:'환불 완료', rejected:'반려' }
};
function status(type, r) {
  if (type === 'receipt') return r.remaining > 0 ? 'action' : 'complete';
  if (type === 'line') return r.confirmed ? 'complete' : r.actual == null || r.actual === r.net ? 'pending' : 'action';
  if (r.allowed === false || r.state === 'declined') return 'rejected';
  if (r.state === 'done') return 'complete';
  return r.allowed ? 'pending' : 'action';
}
function stateText(type,r) {
  return r.state === 'declined' ? '환불 거절' : stateLabels[type][status(type,r)];
}
const exception = (type,r) => ['action','pending'].includes(status(type,r));
function party(type,r) {
  if (type === 'line') return invoice(r.invoice || r.orderId || posting(r)?.invoice)?.name || r.merchant;
  return r.payer || r.name;
}
function visibleRows(text = query, only = exceptions) {
  const q = text.toLocaleLowerCase().trim();
  return kinds[mode].rows.filter(r => (!only || exception(mode,r)) &&
    [r.id,short(r.id),party(mode,r),r.reference,r.merchant,r.invoice,r.title,r.account].some(v => String(v || '').toLocaleLowerCase().includes(q)));
}
function newDraft(r) {
  if (!r) return {};
  if (mode === 'receipt') return {action:'allocate',invoice:'',amount:'',secondInvoice:'',secondAmount:'',student:'',reason:''};
  if (mode === 'line') return {posting:r.invoice || posting(r)?.invoice || '',bankReceipt:r.bankReceipt || '',actual:String(r.actual ?? ''),reason:''};
  return {decision:'yes',reason:r.decisionReason || ''};
}
function initialize(r) {
  selected = r;
  draft = newDraft(r);
  initial = JSON.stringify(draft);
  lastField = null;
}
function guard(fn) {
  if (saving || dialog.open) return;
  if (JSON.stringify(draft) === initial) return fn();
  deferred = fn;
  dialog.showModal();
  $('#stay').focus();
}
function closeGuard(discard) {
  const fn = deferred;
  deferred = null;
  dialog.close();
  if (discard) fn?.();
  else (lastField?.isConnected ? lastField : $('#strip [data-selected=true]'))?.focus();
}
function selectRecord(r, focus = false) {
  if (!r || r === selected) return;
  const stepper = document.activeElement?.closest('.steppers button')?.id;
  guard(() => {
    initialize(r);
    render();
    if (stepper && !$('#'+stepper).disabled) $('#'+stepper).focus({preventScroll:true});
    else if (focus || stepper) $('#strip [data-selected=true]')?.focus({preventScroll:true});
  });
}
function switchMode(next, only = false) {
  if (next === mode && !only) return;
  guard(() => {
    mode = next;
    exceptions = only;
    query = search.value = '';
    initialize(visibleRows()[0]);
    render();
  });
}
function filter(text, only) {
  const rows = visibleRows(text, only);
  const update = () => {
    query = search.value = text;
    exceptions = only;
    const changeRecord = !rows.includes(selected);
    if (changeRecord) initialize(rows[0]);
    render(changeRecord);
  };
  if (saving) {search.value = query;return;}
  if (!rows.includes(selected) && JSON.stringify(draft) !== initial) {
    search.value = query;
    guard(update);
  } else update();
}
function renderHeader() {
  let done = 0, total = 0;
  for (const [key,{rows}] of Object.entries(kinds)) {
    done += rows.filter(r => status(key,r) === 'complete').length;
    total += rows.length;
    const q = $('#queues [data-queue="'+key+'"] b');
    q.textContent = rows.filter(r => exception(key,r)).length + '건';
    $('[data-mode="'+key+'"]').setAttribute('aria-pressed',String(key === mode));
  }
  const pct = done / total * 100;
  $('#rate').textContent = pct.toFixed(1) + '%';
  $('#fraction').textContent = done + ' / ' + total;
  $('#arc').setAttribute('stroke-dasharray',pct + ' 100');
  $('#needle').setAttribute('transform','rotate(' + pct * 1.8 + ' 27 30)');
  $('#queue-name').textContent = kinds[mode].name;
  $('[data-action="filter-exception"]').setAttribute('aria-pressed',String(exceptions));
}
function stripValue(r) {
  if (mode === 'line') return r.actual == null ? format(r.net) : signed(r.actual-r.net);
  if (mode === 'request') return format(r.payment.amount);
  return format(r.remaining || r.amount);
}
// Each decimal digit of the serial supplies four binary bars. The lower hairline
// measures the open share of a receipt, relative settlement delta, or share requested back.
function barcode(r) {
  const digits = r.id.split('-').slice(1).join('');
  const bars = Array.from(digits).flatMap((d,i) =>
    Array.from(Number(d).toString(2).padStart(4,'0'),(bit,j) =>
      '<rect x="'+(i*12+j*2.5)+'" width="'+(bit === '1' ? 1.9 : .8)+'" height="8"/>')).join('');
  let ratio;
  if (mode === 'receipt') ratio = r.remaining / r.amount;
  if (mode === 'line') ratio = r.actual == null ? 0 : Math.abs(r.actual-r.net)/Math.max(1,...db.lines.filter(l=>l.actual!=null).map(l=>Math.abs(l.actual-l.net)));
  if (mode === 'request') ratio = r.payment.amount/r.snapshot.received;
  return '<svg class="barcode" viewBox="0 0 84 12" preserveAspectRatio="none" fill="currentColor" aria-hidden="true">'+bars+
    '<rect y="11" width="'+Math.min(84,84*ratio)+'" height="1"/></svg>';
}
function renderStrip() {
  const strip = $('#strip');
  const rows = visibleRows();
  strip.style.setProperty('--columns',kinds[mode].rows.length);
  strip.style.setProperty('--grid-rows',Math.ceil(kinds[mode].rows.length/6));
  strip.style.setProperty('--mobile-rows',Math.ceil(kinds[mode].rows.length/2));
  strip.innerHTML = rows.map(r => {
    const st = status(mode,r), name = party(mode,r);
    const label = (mode === 'line' ? (r.actual == null ? '예정 입금액' : '입금 차이') : mode === 'request' ? '환불 신청액' : (r.remaining ? '미배분' : '입금액'));
    const title = [r.id,name,stateText(mode,r),label,stripValue(r)+'원'].join(' · ');
    return '<button class="tick" data-record-id="'+r.id+'" data-status="'+st+'" data-exception="'+exception(mode,r)+'" data-selected="'+(r===selected)+'" aria-pressed="'+(r===selected)+'" title="'+esc(title)+'" aria-label="'+esc(title)+'">'+
      '<span class="tick-id" data-numeric>'+short(r.id)+'</span>'+barcode(r)+'<span class="tick-name">'+esc(name)+'</span><span class="tick-value" data-numeric>'+stripValue(r)+'</span></button>';
  }).join('');
}
function step(dir, onlyExceptions = false, focus = false) {
  const rows = visibleRows(), start = rows.indexOf(selected);
  for (let n=1;n<rows.length;n++) {
    const next = rows[(start + dir*n + rows.length)%rows.length];
    if (!onlyExceptions || exception(mode,next)) return selectRecord(next,focus);
  }
}
const field = (key,label,control) => '<label class="field" for="edit-'+key+'"><span>'+label+'</span>'+control+'</label>';
function input(key,label,money = false) {
  return field(key,label,'<input id="edit-'+key+'" data-field="'+key+'" value="'+esc(draft[key])+'" autocomplete="off" '+
    (money ? 'data-numeric inputmode="numeric" placeholder="0"' : 'placeholder="근거 입력"')+'>');
}
function select(key,label,options) {
  return field(key,label,'<select id="edit-'+key+'" data-field="'+key+'">'+options.map(([value,text]) =>
    '<option value="'+esc(value)+'" '+(value===draft[key]?'selected':'')+'>'+esc(text)+'</option>').join('')+'</select>');
}
const emptyOption = text => [['',text]];
function receiptFields() {
  const actions = [['allocate','청구 배분']];
  if (db.policy.allowCredit) actions.push(['credit','선수금 이월']);
  if (db.policy.allowReturn) actions.push(['return','입금 반환']);
  const inv = emptyOption('청구 선택').concat(db.invoices.filter(i=>i.amount>i.received).map(i=>[i.id,i.name+' · '+i.title+' · '+format(i.amount-i.received)+'원']));
  let targets = '';
  if (draft.action === 'allocate') {
    targets = select('invoice','배분 청구',inv)+input('amount','배분액 (원)',true)+select('secondInvoice','추가 청구 (선택)',inv)+input('secondAmount','추가 배분액 (원)',true);
  } else {
    if (draft.action === 'credit') targets = select('student','귀속 학생',emptyOption('학생 선택').concat(db.students.map(s=>[s.id,s.name+' · '+s.id])));
    targets += input('amount','처리 금액 (원)',true);
  }
  return '<div class="fields">'+targets+'</div><div class="helper"><span data-role="amount-helper" data-numeric></span><span data-role="live-remaining" aria-live="polite" aria-atomic="true" data-numeric></span></div>'+
    '<div class="confirm">'+select('action','처리 유형',actions)+input('reason','처리 근거')+submitButton()+'</div>';
}
function lineFields(r) {
  const p = posting(r), id = r.invoice || r.orderId || p?.invoice;
  const options = emptyOption('원장 선택');
  if (id) options.push([id,(invoice(id)?.name || '')+' · '+id]);
  const banks = db.receipts.filter(b=>b.purpose==='settlement' && (b.id===r.bankReceipt || b.payer.includes(r.merchant)));
  return '<div class="fields line-fields">'+select('posting','수납 원장',options)+select('bankReceipt','통장 입금',emptyOption('입금 선택').concat(banks.map(b=>[b.id,b.reference+' · '+format(b.remaining)+'원'])))+
    input('actual','실입금액 (원)',true)+'</div><div class="confirm">'+input('reason','대조 근거')+submitButton()+'</div>';
}
function submitText() {
  if (mode==='receipt') return {allocate:'배분 확정',credit:'선수금 이월 확정',return:'입금 반환 확정'}[draft.action];
  if (mode==='line') return '입금 대조 저장';
  return selected.allowed ? '승인된 환불 실행' : '결재 결과 저장';
}
const submitButton = () => '<button type="submit" class="command" data-action="submit-command">'+submitText()+'</button>';
function refundFields(r) {
  if (r.allowed) return '<p class="details">'+esc(r.decisionReason)+'</p><div class="actions">'+submitButton()+'</div>';
  return '<div class="confirm">'+select('decision','결재 결과',[['yes','승인'],['no','반려']])+input('reason','결재 근거')+submitButton()+'</div>';
}
function receiptHistory(r) {
  const allocations = db.allocations.filter(a => a.receipt===r.id && !a.reversed && !a.reverses);
  const entries = allocations.map(a=>a.name+' · '+a.title+' '+format(a.amount)+'원');
  for (const d of db.dispositions.filter(d=>d.receipt===r.id)) entries.push((d.kind==='credit'?'선수금 이월':'입금 반환')+' '+format(d.amount)+'원');
  return entries.length ? '<p class="details">처리 내역 · '+esc(entries.join(' / '))+'</p>' : '';
}
function bench(r) {
  if (mode === 'receipt' && r.purpose==='settlement') return '<div class="bench"><p class="details">정산 입금은 PG·단말 정산에서 원장과 대조합니다.</p><button id="open-lines">정산 전표 보기 →</button></div>';
  if (!exception(mode,r)) return '<div class="bench"><h3>'+stateText(mode,r)+'</h3>'+
    (mode==='receipt' ? receiptHistory(r) : '<p class="details">'+esc(r.decisionReason || r.reason || r.bankReference)+'</p>')+'</div>';
  const fields = mode==='receipt' ? receiptFields() : mode==='line' ? lineFields(r) : refundFields(r);
  return '<form class="bench" id="edit"><h3>'+({receipt:'배분 지시',line:'정산 입금 대조',request:'환불 심사'}[mode])+'</h3>'+fields+'<p role="alert"></p></form>';
}
function proof(r) {
  const label = {receipt:'통장 입금액',line:'예정 입금액',request:'환불 신청액'}[mode];
  const amount = r.amount ?? r.net ?? r.payment.amount;
  const history = mode==='receipt' && r.remaining>0 ? receiptHistory(r) : '';
  const ref = mode==='receipt' ? r.account+' · '+r.reference : mode==='line' ? r.merchant+' · '+r.reference : r.title+' · '+r.invoice;
  const name = party(mode,r), rows = visibleRows();
  return '<div class="paper-head"><span class="axis">'+kinds[mode].index+'</span><strong>'+kinds[mode].name+' 전표</strong>'+
    '<div class="steppers"><kbd>J / K</kbd><button id="prev" '+(rows.length<2?'disabled':'')+'>← 이전</button><button id="next" '+
    (!rows.some(row=>row!==r && exception(mode,row))?'disabled':'')+'>다음 예외 →</button></div></div>'+
    '<div class="hero"><div><span class="serial" data-numeric>'+r.id+'</span><h2 class="'+(name.length>10?'long':'')+'">'+esc(name)+'</h2>'+
    '<p class="meta" data-numeric>'+esc(ref)+'</p></div><div class="amount"><p class="meta">'+label+'</p><strong data-numeric>'+format(amount)+' <em>KRW</em></strong>'+
    '<p class="meta" data-numeric>'+esc(r.day || r.dueDay)+' · '+stateText(mode,r)+'</p></div></div>'+
    '<figure id="gauge"></figure>'+history+bench(r);
}
function render(showProof = true) {
  renderHeader();
  renderStrip();
  inspector.dataset.empty = String(!selected);
  if (selected) inspector.dataset.recordId = selected.id;
  else delete inspector.dataset.recordId;
  const empty = $('[data-role="empty-state"]');
  empty.hidden = !!selected;
  if (!selected) {
    empty.querySelector('h2').textContent = exceptions && !query.trim() ? '처리할 예외 전표가 없습니다.' : '일치하는 전표가 없습니다.';
  }
  if (showProof) {
    inspector.innerHTML = selected ? proof(selected) : '';
    if (selected) refresh();
  }
  const rows = visibleRows();
  if (selected) {
    $('#prev').disabled = rows.length < 2;
    $('#next').disabled = !rows.some(r=>r!==selected && exception(mode,r));
  }
  $('#result').textContent = '';
}
function readMoney(raw) {
  const text = String(raw ?? '').trim();
  if (!text) return 0;
  if (!/^(?:\d+|\d{1,3}(?:,\d{3})+)$/.test(text)) return NaN;
  const amount = Number(text.replaceAll(',',''));
  return Number.isSafeInteger(amount) ? amount : NaN;
}
function koreanMoney(value) {
  if (!Number.isFinite(value)) return '금액을 확인하세요';
  const man = Math.floor(value/10000), won = value%10000;
  if (!man) return format(won)+'원';
  return format(man)+'만'+(won?' '+format(won):'')+' 원';
}
function parts() {
  return [readMoney(draft.amount),draft.action==='allocate' ? readMoney(draft.secondAmount) : 0];
}
function receiptError(r) {
  const [first,second] = parts();
  if (![first,second].every(Number.isFinite)) return '원 단위의 정수를 입력하세요.';
  if (first+second>r.remaining) return '배분 가능 잔액을 초과했습니다.';
  if (!first) return '';
  if (draft.action==='credit' && !draft.student) return '';
  if (draft.action==='allocate') {
    if (draft.invoice && draft.invoice===draft.secondInvoice) return '추가 청구는 다른 청구를 선택하세요.';
    for (const [id,amount] of [[draft.invoice,first],[draft.secondInvoice,second]]) {
      const i = invoice(id);
      if (i && amount > i.amount-i.received) return '선택한 청구의 미수 잔액을 초과했습니다.';
    }
  }
  return '';
}
function validation(r) {
  const reason = !!draft.reason?.trim();
  if (mode==='receipt') {
    const [first,second] = parts(), error = receiptError(r);
    let ready = first>0 && reason;
    if (draft.action==='allocate') ready &&= !!draft.invoice && (!!draft.secondInvoice === (second>0));
    if (draft.action==='credit') ready &&= !!draft.student && db.policy.allowCredit;
    if (draft.action==='return') ready &&= db.policy.allowReturn;
    return {error,ready:ready && !error};
  }
  if (mode==='line') {
    const actual = readMoney(draft.actual), bank = bankFor(draft.bankReceipt);
    let error = '';
    if (!Number.isFinite(actual)) error = '실입금액을 원 단위의 정수로 입력하세요.';
    else if (bank && actual > bank.remaining) error = '선택한 통장 입금의 잔액을 초과했습니다.';
    return {error,ready:!error && reason && !!draft.posting && !!bank && actual>0};
  }
  const i = invoice(r.invoice);
  if (r.approver !== db.actor) return {error:'이 신청의 결재 담당자를 확인하세요.',ready:false};
  if ((r.allowed || draft.decision==='yes') && (!i || r.payment.amount>i.received-i.refunded))
    return {error:'환불 신청액이 순납부액을 초과했습니다.',ready:false};
  return {error:'',ready:!!r.allowed || reason};
}
const x = (part,total) => 2 + Math.max(0,Math.min(1,part/Math.max(total,1))) * 996;
const ink = 'currentColor', signal = 'var(--signal)';
const line = (x1,y1,x2,y2,color=ink,extra='') => '<line x1="'+x1+'" y1="'+y1+'" x2="'+x2+'" y2="'+y2+'" stroke="'+color+'" '+extra+'/>';
const marker = (pos,color=signal) => line(pos,1,pos,24,color);
const block = (from,to,top,height,color) => '<rect x="'+from+'" width="'+Math.max(0,to-from)+'" y="'+top+'" height="'+height+'" fill="'+color+'"/>';
const metric = (label,value) => '<span>'+esc(label)+' <b>'+number(value)+'</b></span>';
function diagram(kind,title,caption,marks,metrics,detail='') {
  let ticks = '';
  for(let i=0;i<=40;i++) ticks+=line(2+i*24.9,26,2+i*24.9,i%5===0?19:23,'var(--edge)');
  return '<figcaption class="fig-head"><strong>'+title+'</strong><span data-numeric>'+esc(caption)+'</span></figcaption>'+
    '<svg data-telemetry="'+kind+'" role="img" aria-label="'+esc(title+' · '+caption)+'" viewBox="0 0 1000 28" preserveAspectRatio="none">'+ticks+marks+'</svg>'+
    '<div class="stats">'+metrics.join('')+'</div>'+detail;
}
function allocationGraph(r) {
  const [first,second] = parts().map(n=>Number.isFinite(n)?n:0);
  const spent = r.amount-r.remaining, after = r.remaining-first-second;
  const used = x(spent,r.amount), split = x(spent+first,r.amount), end = x(spent+first+second,r.amount);
  let marks = line(2,12,998,12,'var(--edge)','stroke-dasharray="3 3"')+block(2,used,7,9,ink)+block(used,split,7,9,signal)+block(split,end,7,9,signal);
  if (second>0) marks+=line(split,7,split,16,'var(--paper)');
  if (after<0) marks=line(2,8,998,8,signal)+line(2,16,998,16,signal)+line(2,12,998,12,signal,'stroke-dasharray="3 2"');
  marks+=marker(end);
  return diagram('allocation-flow','입금 배분 흐름',format(r.amount)+'원 기준',marks,
    [metric('기배분',format(spent)+'원'),metric('이번 처리',format(first+second)+'원'),metric('잔여 미배분',format(after)+'원')]);
}
function deltaGraph(r) {
  const actual = draft.actual==='' ? null : readMoney(draft.actual);
  const delta = Number.isFinite(actual) ? actual-r.net : null;
  const radius = Math.max(1, Math.abs(delta || 0), ...db.lines.filter(l=>l.actual!=null).map(l=>Math.abs(l.actual-l.net)));
  const pos = 500+498*(delta || 0)/radius;
  const marks = line(2,12,998,12,'var(--edge)')+marker(500,ink)+(delta==null?'':line(500,12,pos,12,signal)+marker(pos));
  return diagram('delta-spectrum','정산 입금 차이',delta==null?'실입금 미확인':'Δ '+signed(delta)+'원',marks,
    [metric('매출',format(r.gross)),metric('수수료',format(r.fee)),metric('예정',format(r.net)),metric('실입금',delta==null?'미확인':format(actual))],
    '<div class="scale" data-numeric><span>'+signed(-radius)+'</span><span>0원</span><span>'+signed(radius)+'</span></div>');
}
function refundGraph(r) {
  const b = r.snapshot.basis, paid = b?.paid ?? r.snapshot.received, prior=b?.previousRefunded ?? r.snapshot.refunded;
  const basis = basisAmount(b), ask = r.payment.amount, excess = b ? ask-basis : 0;
  const marks = line(2,15,998,15,'var(--edge)')+block(2,x(prior,paid),9,7,ink)+block(x(prior,paid),x(prior+ask,paid),9,7,signal)+
    (b?marker(x(prior+basis,paid),ink):'');
  const words = b?'경과 '+b.elapsedMinutes+'분 · 반환 비율 '+b.numerator+'/'+b.denominator:'산정 근거 미등록';
  const detail='<p class="details">'+esc(r.payment.reason)+'</p>';
  return diagram('refund-gauge','학원법 시행령 제18조 반환 기준',words,marks,
    [metric('대상 실납부',format(paid)),metric('기환불',format(prior)),metric('이번 신청',format(ask)),metric('기준액',b?format(basis):'미등록'),...(excess>0?[metric('기준 초과',signed(excess))]:[])],detail);
}
function refresh() {
  const r = selected;
  $('#gauge').innerHTML = mode==='receipt' ? allocationGraph(r) : mode==='line' ? deltaGraph(r) : refundGraph(r);
  const button = inspector.querySelector('[data-action="submit-command"]');
  if (!button) return;
  const {error,ready} = validation(r);
  const alert = inspector.querySelector('[role="alert"]');
  alert.textContent = error;
  alert.style.visibility = error ? 'visible' : 'hidden';
  button.disabled = !ready || saving;
  if (mode==='receipt') {
    const [first,second] = parts();
    $('[data-role="amount-helper"]').textContent = koreanMoney(first)+(second>0?' + '+koreanMoney(second):'');
    $('[data-role="live-remaining"]').textContent = Number.isFinite(first+second) ? '반영 후 미배분 '+format(r.remaining-first-second)+'원' : '반영 후 미배분 —';
  }
}
function commitReceipt(r) {
  const [first,second] = parts();
  if (draft.action==='allocate') {
    for (const [id,value] of [[draft.invoice,first],[draft.secondInvoice,second]]) {
      if (!value) continue;
      const i = invoice(id);
      i.received += value;
      db.allocations.push({receipt:r.id,invoice:id,title:i.title,name:i.name,amount:value,reason:draft.reason});
    }
  } else db.dispositions.push({receipt:r.id,kind:draft.action,student:draft.student,amount:first,reason:draft.reason});
  r.remaining -= first+second;
  return '처리를 저장했습니다. 미배분 '+format(r.remaining)+'원';
}
function commitLine(r) {
  const bank = bankFor(draft.bankReceipt);
  const actual = readMoney(draft.actual);
  bank.remaining -= actual;
  Object.assign(r,{actual,confirmed:true,invoice:draft.posting,bankReceipt:bank.id,bankReference:bank.reference,day:bank.day,reason:draft.reason});
  return '입금 대조를 저장했습니다. 입금 차이 '+signed(actual-r.net)+'원';
}
function commitRefund(r) {
  if (r.allowed) {
    invoice(r.invoice).refunded += r.payment.amount;
    r.state = 'done';
    return '승인된 환불을 실행했습니다.';
  }
  r.allowed = draft.decision==='yes';
  r.decidedBy = db.actor;
  r.decisionReason = draft.reason.trim();
  r.state = r.allowed ? 'approved' : null;
  return r.allowed ? '결재 결과를 저장했습니다. 환불 실행 대기 중입니다.' : '반려 결과를 저장했습니다.';
}
async function save(event) {
  event.preventDefault();
  if (saving || composing || dialog.open || !validation(selected).ready) return;
  saving = true;
  const form = event.target, r = selected;
  form.setAttribute('aria-busy','true');
  for (const control of form.elements) control.disabled = true;
  $('[data-action="submit-command"]').textContent = '저장 중';
  search.readOnly = true;
  try {
    await new Promise(resolve=>setTimeout(resolve,170));
    const message = mode==='receipt' ? commitReceipt(r) : mode==='line' ? commitLine(r) : commitRefund(r);
    const rows = visibleRows();
    initialize(rows.includes(r) ? r : rows[0]);
    render();
    $('#result').textContent = r.id+' · '+message;
    ($('#strip [data-selected=true]') || search).focus({preventScroll:true});
  } finally {
    saving = false;
    search.readOnly = false;
    if (selected) refresh();
  }
}
function handleField(e) {
  const key = e.target.dataset.field;
  if (!key || saving || draft[key]===e.target.value) return;
  draft[key] = e.target.value;
  lastField = e.target;
  if (key==='action') {
    Object.assign(draft,{invoice:'',secondInvoice:'',secondAmount:'',student:''});
    inspector.innerHTML = proof(selected);
    lastField = $('[data-field="action"]');
    lastField.focus();
  }
  refresh();
}
function togglePreference(key,a,b) {
  const html = document.documentElement;
  html.dataset[key] = html.dataset[key]===a ? b : a;
}
$('#academy').textContent = db.meta.academy;
$('#period').textContent = db.meta.period;
$('#actor').textContent = '대조 담당 · '+db.meta.actor;
$('#asof').textContent = db.meta.asOf+' 기준';
$('#modes').innerHTML = modes.map((key,i)=>'<button data-mode="'+key+'">'+number(String(i+1).padStart(2,'0'))+kinds[key].name+'</button>').join('');
$('#queues').innerHTML = modes.map(key=>'<button data-queue="'+key+'">'+kinds[key].queue+' <b data-numeric></b></button>').join('');
document.addEventListener('click',e=>{
  const btn=e.target.closest('button');
  if (!btn || btn.disabled) return;
  if (btn.dataset.mode) return switchMode(btn.dataset.mode);
  if (btn.dataset.queue) return switchMode(btn.dataset.queue,true);
  if (btn.dataset.recordId) return selectRecord(kinds[mode].rows.find(r=>r.id===btn.dataset.recordId),true);
  if (btn.dataset.action==='filter-exception') return filter(query,!exceptions);
  switch(btn.id) {
    case 'prev': return step(-1);
    case 'next': return step(1,true);
    case 'open-lines': return switchMode('line',true);
    case 'reset': filter('',false); search.focus(); break;
    case 'theme': return togglePreference('theme','light','dark');
    case 'signal': return togglePreference('signal','blue','vermilion');
    case 'stay': return closeGuard(false);
    case 'discard': return closeGuard(true);
  }
});
dialog.addEventListener('cancel',e=>{e.preventDefault();closeGuard(false);});
inspector.addEventListener('submit',save);
inspector.addEventListener('input',handleField);
inspector.addEventListener('change',handleField);
inspector.addEventListener('focusin',e=>{if(e.target.dataset.field) lastField=e.target;});
search.addEventListener('input',()=>{if(!composing) filter(search.value,exceptions);});
document.addEventListener('compositionstart',()=>{composing=true;});
document.addEventListener('compositionend',e=>{
  composing=false;
  if (e.target===search && search.value!==query) filter(search.value,exceptions);
});
document.addEventListener('keydown',e=>{
  if (e.isComposing || composing || e.keyCode===229) {
    if (e.key==='Enter') e.preventDefault();
    return;
  }
  if (dialog.open || saving || e.altKey || e.ctrlKey || e.metaKey || e.defaultPrevented) return;
  const target = e.target, key = e.key.toLowerCase();
  const activeTick = $('#strip [data-selected=true]');
  if (key==='escape') {
    e.preventDefault();
    if (target===search && query) filter('',exceptions);
    if (!dialog.open) ($('#strip [data-selected=true]') || search).focus();
    return;
  }
  if (target.matches('input,select,textarea')) {
    if (target===search && key==='enter') {e.preventDefault();activeTick?.focus();}
    return;
  }
  if (key==='/') {e.preventDefault();search.focus();search.select();return;}
  if (['1','2','3'].includes(key)) return switchMode(modes[Number(key)-1]);
  if (key==='i') return $('#theme').click();
  if (key==='c') return $('#signal').click();
  const dir = ['j','arrowdown','arrowright'].includes(key) ? 1 : ['k','arrowup','arrowleft'].includes(key) ? -1 : 0;
  if (dir) {
    e.preventDefault();
    const ticks = Array.from($('#strip').children);
    if (!ticks.length) return;
    const i = ticks.indexOf(target.closest('.tick') || activeTick);
    ticks[(i+dir+ticks.length)%ticks.length].focus();
  }
});
initialize(selected);
render();
