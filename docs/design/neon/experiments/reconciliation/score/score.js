
'use strict';

const db = structuredClone(window.RECONCILE_SEED);
const $ = (selector, root = document) => root.querySelector(selector);
const $$ = (selector, root = document) => [...root.querySelectorAll(selector)];
const modes = {
  receipt: {title:'입금 배분', index:'01 RECEIPT', queue:'미배분', records:db.receipts},
  line: {title:'PG·단말 정산', index:'02 SETTLEMENT', queue:'정산 예외', records:db.lines},
  request: {title:'환불 결재', index:'03 REFUND', queue:'환불 처리', records:db.requests},
};
const statusLabels = {
  receipt:{complete:'배분 완료', action:'미배분'},
  line:{complete:'대사 완료', action:'입금 차이', pending:'미확인'},
  request:{complete:'환불 완료', action:'결재 대기', pending:'승인 · 실행 대기', rejected:'반려', declined:'환불 거절'},
};
const page = {mode:'receipt', selected:db.receipts[0].id, query:'', exceptions:false, dirty:false, busy:false};
const search = $('[data-role="search-input"]');
const inspector = $('[data-role="inspector"]');
const dialog = $('dialog');
const fmt = value => Math.abs(value).toLocaleString('ko-KR');
const signed = value => (value < 0 ? '−' : value > 0 ? '+' : '') + fmt(value);
const esc = value => String(value ?? '').replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const num = value => `<span data-numeric>${esc(value)}</span>`;
const dayNumber = date => Date.parse(date + 'T00:00:00Z') / 86400000;
const iso = day => new Date(day * 86400000).toISOString().slice(0,10);
const short = date => date.slice(5).replace('-', '.');
const dateX = (day, axis) => 4 + 92 * (dayNumber(day) - axis[0]) / (axis.at(-1) - axis[0]);
const total = (rows, get) => rows.reduce((sum, r) => sum + get(r), 0);
const selected = () => modes[page.mode].records.find(r => r.id === page.selected);
const receiptScale = Math.ceil(Math.max(...db.receipts.map(r => r.amount)) / 500000) * 500000;
const moneyTicks = Array.from({length:6}, (_, i) => ({at:i*20, text:i ? fmt(receiptScale*i/5/10000)+'만' : '0원'}));
const range = (a,b) => Array.from({length:b-a+1}, (_,i)=>a+i);
const lineDates = db.lines.flatMap(r => [r.tradeDay,r.dueDay,r.day].filter(Boolean).map(dayNumber));
const lineAxis = range(Math.min(...lineDates),Math.max(...lineDates));
const refundDates = db.requests.flatMap(r => r.snapshot.basis ? [dayNumber(r.snapshot.basis.causeDay),dayNumber(r.snapshot.basis.causeDay)+5] : []);
const refundAxis = range(Math.min(...refundDates),Math.max(...refundDates));
const dateTicks = axis => axis.map(day=>({at:dateX(iso(day),axis),text:short(iso(day))}));
const splitCap = r => {
  const b = r.snapshot.basis;
  return b ? Math.max(0,Math.floor(b.paid*b.numerator/b.denominator)-b.previousRefunded) : null;
};
function status(r, mode = page.mode) {
  if (mode === 'receipt') return r.remaining ? 'action' : 'complete';
  if (mode === 'line') return r.confirmed ? 'complete' : r.actual == null ? 'pending' : 'action';
  if (r.state === 'done') return 'complete';
  if (r.state === 'declined') return 'declined';
  if (r.allowed === false) return 'rejected';
  return r.allowed ? 'pending' : 'action';
}
function exception(r,mode = page.mode) {
  return !['complete','rejected'].includes(status(r,mode));
}
function visibleRows(mode=page.mode, query=page.query, only=page.exceptions) {
  const term=query.trim().toLowerCase();
  return modes[mode].records.filter(r => (!only || exception(r,mode)) &&
    [r.id,r.payer,r.account,r.reference,r.merchant,r.issuer,r.name,r.title,r.invoice,r.orderId,r.bankReference,r.day,statusLabels[mode][status(r,mode)]]
      .some(v=>String(v??'').toLowerCase().includes(term)));
}
function renderConductor() {
  const entries=Object.entries(modes);
  const all=total(entries,([,m])=>m.records.length);
  const done=total(entries,([key,m])=>m.records.filter(r=>status(r,key)==='complete').length);
  const rate=100*done/all;
  $('#rate').textContent=rate.toFixed(1)+'%';
  $('#fraction').textContent=`${done} / ${all}`;
  $('#arc').setAttribute('stroke-dasharray',`${rate} 100`);
  for (const [key,m] of entries) {
    $(`[data-mode="${key}"]`).setAttribute('aria-pressed',key===page.mode);
    $(`[data-queue="${key}"] b`).textContent=m.records.filter(r=>exception(r,key)).length;
  }
  $('[data-action="filter-exception"]').setAttribute('aria-pressed',page.exceptions);
}
const gridlines = ticks => ticks.map(t=>`<i aria-hidden="true" class="gridline" style="left:calc(${t.at}% - ${t.at===100?1:0}px)"></i>`).join('');
const ruler = ticks => `<span class="ruler">${ticks.map(t=>`<span data-numeric style="left:${t.at}%">${t.text}</span>`).join('')}</span>`;
const moneyReadout = (value,accent=false) => `<span class="readout${accent?' accent':''}" data-numeric>${value}</span>`;
const labelCell = (name,title=name) => `<span class="name" title="${esc(title)}">${esc(name)}</span>`;
function receiptTrack(r) {
  const allocated=(r.amount-r.remaining)/r.amount*100;
  return `<span class="name" title="${esc(r.payer)}">${esc(r.payer)}<small class="mobile-amount" data-numeric>${fmt(r.amount)}원</small></span><span class="plot" aria-label="처리액 ${fmt(r.amount-r.remaining)}원, 미배분 ${fmt(r.remaining)}원">
    ${gridlines(moneyTicks)}<span class="bar" style="width:${100*r.amount/receiptScale}%"><i class="solid" style="width:${allocated}%"></i><i class="unassigned" style="width:${100-allocated}%"></i></span></span>`+
    moneyReadout(fmt(r.amount))+moneyReadout(fmt(r.remaining),r.remaining>0);
}
function lineTrack(r) {
  const t=dateX(r.tradeDay,lineAxis), d=dateX(r.dueDay,lineAxis);
  const a=r.day ? dateX(r.day,lineAxis) : d;
  const color=exception(r)?'var(--signal)':'var(--ink)';
  // Stations on the same date share x. Separate y lanes keep each stop legible.
  const graph=`<svg class="track-svg" aria-hidden="true">
    <line x1="${t}%" y1="50%" x2="${d}%" y2="50%" stroke="var(--ink)"/>
    <svg x="${d}%" y="50%" overflow="visible"><path d="m-11 -2 4 2-4 2" fill="none" stroke="var(--ink)"/></svg>
    <line x1="${d}%" y1="28%" x2="${d}%" y2="50%" stroke="var(--ink)"/>
    <line x1="${d}%" y1="50%" x2="${a}%" y2="73%" stroke="${color}" ${r.day?'':'stroke-dasharray="2 2"'}/>
    <circle cx="${t}%" cy="50%" r="3.2" fill="var(--ink)"/>
    <svg x="${d}%" y="28%" overflow="visible"><path d="m0 -4 4 4-4 4-4-4z" fill="var(--panel)" stroke="var(--ink)"/></svg>
    <svg x="${a}%" y="73%" overflow="visible"><rect x="-3" y="-3" width="6" height="6" fill="${r.day?color:'var(--panel)'}" stroke="${color}" ${r.day?'':'stroke-dasharray="2 1"'}/></svg>
    </svg>`;
  const delta=r.actual==null?null:r.actual-r.net;
  const offset=Math.min(50,Math.abs(delta)/deltaRange*50);
  const deviation=delta==null?'':`<i class="mini-spectrum" aria-hidden="true"><i style="left:${delta<0?50-offset:50}%;width:${offset}%"></i></i>`;
  return labelCell(`${r.merchant} · ${r.issuer}`)+`<span class="plot" aria-label="거래일 ${r.tradeDay}, 수수료 ${fmt(r.fee)}원, 예정일 ${r.dueDay}, 실입금일 ${r.day??'미확인'}">${gridlines(dateTicks(lineAxis))}${graph}<span class="fee" data-numeric style="left:${(t+d)/2}%">${fmt(r.fee)}</span></span>`+
    moneyReadout(fmt(r.net))+moneyReadout((delta==null?'미확인':signed(delta))+deviation,exception(r));
}
function refundTrack(r) {
  const b=r.snapshot.basis, mins=r.snapshot.tuition?.totalMinutes;
  const name=labelCell(r.name,r.name+' · '+r.title);
  const elapsed=b&&mins?`<span class="course-note" data-numeric>${b.elapsedMinutes}분 / ${mins}분</span><span class="course-bed"><i style="width:${100*b.elapsedMinutes/mins}%"></i></span>`:'경과 미확인';
  let calendar='기준일 미확인';
  if (b) {
    const due=iso(dayNumber(b.causeDay)+5);
    const start=dateX(b.causeDay,refundAxis), end=dateX(due,refundAxis);
    calendar=`${gridlines(dateTicks(refundAxis))}<span style="position:absolute;left:${start}%;width:${end-start}%;top:50%;border-top:1px solid var(--ink)"></span>
      <span class="deadline" style="left:${end}%" title="반환기한 ${due}"><b data-numeric style="right:0">${short(due)}</b></span>`;
  }
  const cap=splitCap(r);
  const capBar=b?`<i class="cap-scale" title="신청액 ${fmt(r.payment.amount)}원 · 기준액 ${fmt(cap)}원"><i style="width:${100*r.payment.amount/b.paid}%"></i><b style="left:${100*cap/b.paid}%"></b></i>`:'';
  return name+`<span class="plot">${elapsed}</span><span class="plot">${calendar}</span><span class="readout" data-numeric>${fmt(r.payment.amount)}${capBar}<small class="${exception(r)?'accent':''}">${statusLabels.request[status(r)]}</small></span>`;
}
function renderStage() {
  const {mode}=page, rows=visibleRows(), m=modes[mode];
  $('#stage').className=mode;
  $('#stage-index').textContent=m.index;
  $('#stage-title').textContent=m.title;
  const config={
    receipt:['미배분 합계',r=>r.remaining,'입금일','입금자',ruler(moneyTicks),'입금액','미배분','<span><i class="solid"></i>처리액</span><span><i class="unassigned"></i>미배분</span>'],
    line:['예정입금 합계',r=>r.net,'거래일','가맹점 · 카드사',ruler(dateTicks(lineAxis)),'예정입금','입금 차이 Δ','<span>● 거래일</span><span>◇ 예정일</span><span>■ 실입금일</span><span>□ 미확인</span>'],
    request:['신청액 합계',r=>r.payment.amount,'신청일','신청자','<span>수업 경과 / 총 교습시간</span>','반환 사유일 → 반환기한','신청액 · 결재','<span>━ 수업 경과</span><span>│ 반환기한 · 사유 발생일부터 5일</span><span>┬ 반환 기준액</span>'],
  }[mode];
  const [sumLabel,amount,dateLabel,party,axis,head5,head6,legend]=config;
  $('#stage-summary').innerHTML=`<small>${sumLabel}</small><strong data-numeric>${fmt(total(rows,amount))}</strong><em>원</em>`;
  $('#column-head').innerHTML=`<span>전표</span><span>${dateLabel}</span><span>${party}</span>${axis}<span>${head5}</span><span>${head6}</span>`;
  $('#records').innerHTML=rows.map(r=>{
    const s=status(r), active=r.id===page.selected, desc=statusLabels[mode][s];
    const marker={complete:'●',action:'◈',pending:'○',rejected:'×',declined:'×'}[s];
    const track=mode==='receipt'?receiptTrack(r):mode==='line'?lineTrack(r):refundTrack(r);
    return `<button type="button" class="track track-grid" data-record-id="${r.id}" data-selected="${active}" aria-pressed="${active}" data-exception="${exception(r)}" data-status="${s==='declined'?'rejected':s}" title="${esc([r.id,r.payer||r.merchant||r.name,desc].join(' · '))}">
      <span class="seq" data-numeric><i>${marker}</i>${r.id.slice(-2)}</span><span class="date" data-numeric>${short(r.tradeDay||r.day)}</span>${track}</button>`;
  }).join('');
  $('[data-role="empty-state"]').hidden=rows.length!==0;
  $('#record-count').textContent=`표시 ${rows.length} / ${m.records.length}건`;
  $('#legend').innerHTML=legend;
}


const field = name => $(`[data-field="${name}"]`,inspector);
const value = name => field(name)?.value ?? '';
const numericValue = name => {
  const text=value(name).trim();
  if (!text) return 0;
  if (!/^(?:\d+|\d{1,3}(?:,\d{3})+)$/.test(text)) return NaN;
  const n=Number(text.replaceAll(',',''));
  return Number.isSafeInteger(n) ? n : NaN;
};
const opt = (val,label) => `<option value="${esc(val)}">${esc(label)}</option>`;
const selectField = (name,label,options) => `<select aria-label="${label}" data-field="${name}">${options}</select>`;
const moneyInput = (name,label,initial='') => `<input aria-label="${label}" data-field="${name}" data-numeric inputmode="numeric" autocomplete="off" placeholder="0" value="${initial}">`;
const availableInvoices = () => db.invoices.filter(i=>i.provider==='manual'&&!i.groupMode&&i.amount>i.received);
function matchingPostings(r) {
  return db.postings.filter(p=>p.amount===r.gross && (!r.paymentKey||p.paymentKey===r.paymentKey) &&
    (!r.orderId||p.invoice===r.orderId) && (p.method==null||p.method===r.channel) && p.evidence===r.reference);
}
const availableBanks = r => db.receipts.filter(b=>b.purpose==='settlement' && b.remaining>0 && r.merchant===b.payer.split(' ')[0]);
function amountWords(n) {
  if (!Number.isFinite(n)||n<=0) return '';
  const units=[[100000000,'억'],[10000,'만'],[1,'']];
  return units.map(([factor,unit])=>{
    const chunk=Math.floor(n/factor);
    n%=factor;
    return chunk ? fmt(chunk)+unit : '';
  }).filter(Boolean).join(' ')+' 원';
}
function command(label,reason=true) {
  return `<div class="command">${reason?'<label class="field-cap">처리 근거<textarea data-field="reason" placeholder="전표를 대조한 근거 입력"></textarea></label>':''}
    <button type="submit" class="primary" data-action="submit-command">${label}</button><div class="reserve"><span role="alert" hidden></span></div></div>`;
}
function gauge(type, label, drawing) {
  return `<svg class="gauge" data-telemetry="${type}" role="img" aria-label="${esc(label)}" viewBox="0 0 300 30" preserveAspectRatio="none">${drawing}</svg>`;
}
function allocationGauge(r, first=0,second=0) {
  const scale=n=>n/r.amount*298;
  const x=scale(r.amount-r.remaining), a=scale(first||0), b=scale(second||0);
  const label=`처리액 ${fmt(r.amount-r.remaining)}원, 이번 배분 ${fmt((first||0)+(second||0))}원`;
  if (first+second>r.remaining) {
    return gauge('allocation-flow','배분 가능 잔액 초과',`<defs><pattern id="warning-lines" patternUnits="userSpaceOnUse" width="6" height="6"><path d="m-1 1 2-2m-1 7 6-6m-1 7 2-2" stroke="var(--signal)"/></pattern></defs><rect x="1" y="8" width="298" height="14" stroke="var(--signal)" fill="url(#warning-lines)"/>`);
  }
  return gauge('allocation-flow',label,`<rect x="1" y="8" width="298" height="14" fill="none" stroke="var(--muted)" stroke-dasharray="3 2"/>
    <rect x="1" y="8" width="${x}" height="14" fill="var(--ink)"/>
    <rect x="${1+x}" y="8" width="${a+b}" height="14" fill="var(--signal)"/>
    ${b?`<line x1="${1+x+a}" x2="${1+x+a}" y1="8" y2="22" stroke="var(--panel)"/>`:''}`);
}
function receiptBench(r) {
  const instrument=`<div class="instrument"><h3>${esc(r.payer)}</h3><p>${num(r.account)} · ${num(r.reference)}</p>
    <div id="allocation-flow">${allocationGauge(r)}</div><p class="gauge-caption">입금 ${num(fmt(r.amount))}원 · 처리 ${num(fmt(r.amount-r.remaining))}원</p><p class="flow-key"><i></i>이번 배분 <i></i>잔여 미배분</p></div>`;
  if (r.purpose==='settlement'||!r.remaining) {
    const entries=db.allocations.filter(a=>a.receipt===r.id).map(a=>`${esc(a.name)} · ${esc(a.title)} ${num((a.amount<0?'−':'')+fmt(a.amount))}원`);
    entries.push(...db.dispositions.filter(d=>d.receipt===r.id).map(d=>`학생 이월 ${num(fmt(d.amount))}원`));
    if (r.purpose==='settlement') entries.push(`정산 대사 잔액 ${num(fmt(r.remaining))}원`);
    return `<div class="bench">${instrument}<div><h3 class="field-cap">${r.purpose==='settlement'?'가맹점 지급 원거래':'배분 내역'}</h3><p class="readonly">${entries.join('<br>')}</p>${r.purpose==='settlement'?'<button class="link-btn" type="button" data-open-lines>정산 명세 열기 →</button>':''}</div></div>`;
  }
  const options=opt('','청구 선택')+availableInvoices().map(i=>opt(i.id,`${i.name} · ${i.title} · ${fmt(i.amount-i.received)}원`)).join('');
  const allocationRow=(label,invoice,amount)=>`<div class="split-line"><span>${label}</span>${selectField(invoice,label+' 청구',options)}${moneyInput(amount,label+' 배분액')}</div>`;
  return `<form class="bench">${instrument}<div class="inputs"><div class="field-cap"><input type="hidden" data-field="action" value="allocate">청구 분할 배분 · 원</div>
    ${allocationRow('1차','invoice','amount')}${allocationRow('2차','secondInvoice','secondAmount')}
    <div class="helpers"><span data-role="amount-helper"></span><strong data-role="live-remaining" data-numeric aria-live="polite"></strong></div></div>${command('배분 확정')}</form>`;
}
const deltaRange=Math.max(1,...db.lines.filter(r=>r.actual!=null).map(r=>Math.abs(r.actual-r.net)));
function deltaGauge(delta) {
  const x=150+Math.max(-1,Math.min(1,delta/deltaRange))*144;
  return gauge('delta-spectrum',delta==null?'실입금 미확인':`입금 차이 ${signed(delta)}원`,`<path d="M5 17h290M150 4v23" stroke="var(--muted)" fill="none"/>
    ${delta==null?'':`<path d="M150 17H${x}V8" stroke="var(--signal)" fill="none"/><rect x="${x-3}" y="6" width="6" height="6" fill="var(--signal)"/>`}`);
}
function settlementBench(r) {
  const postings=matchingPostings(r), banks=availableBanks(r);
  const delta=r.actual==null?null:r.actual-r.net;
  const instrument=`<div class="instrument"><h3>${esc(r.merchant)}</h3><p>${num(r.reference)} · ${esc(r.issuer)}</p><div id="delta-gauge">${deltaGauge(delta)}</div><p class="gauge-caption" id="delta-text">입금 차이 Δ ${delta==null?'미확인':num(signed(delta))+'원'}</p></div>`;
  const breakdown=`매출 ${num(fmt(r.gross))} − 수수료 ${num(fmt(r.fee))} = 예정 ${num(fmt(r.net))}원`;
  if (r.confirmed) return `<div class="bench">${instrument}<div><h3 class="field-cap">대사 완료</h3><p>${breakdown}</p><p class="readonly">${num(r.invoice)} · ${num(r.bankReceipt)}<br>실입금 ${num(fmt(r.actual))}원 · ${num(r.day)}</p></div></div>`;
  const invoiceOptions=opt('','수납 전표 선택')+postings.map(p=>opt(p.invoice,p.name+' · '+p.title)).join('')+
    (!postings.length&&r.invoice?opt(r.invoice,r.invoice+' · 기존 전표'):'');
  const bankOptions=opt('','통장 입금 선택')+banks.map(b=>opt(b.id,b.account+' · '+fmt(b.remaining)+'원')).join('');
  return `<form class="bench">${instrument}<div class="inputs"><p class="field-cap">${breakdown}</p>
    <div class="input-pair"><label>수납 전표${selectField('posting','수납 전표',invoiceOptions)}</label><label>통장 입금${selectField('bankReceipt','통장 입금',bankOptions)}</label></div>
    <label class="one-field">실입금액 · 원${moneyInput('actual','실입금액',r.actual??'')}</label></div>${command('입금 대조 저장')}</form>`;
}
function refundGauge(r) {
  const b=r.snapshot.basis, paid=b?.paid??r.snapshot.received, prior=b?.previousRefunded??r.snapshot.refunded;
  const cap=splitCap(r), scale=298/Math.max(1,paid,prior+r.payment.amount);
  const mark=1+((cap??0)+prior)*scale;
  return gauge('refund-gauge',`기환불 ${fmt(prior)}원, 이번 신청 ${fmt(r.payment.amount)}원, 반환 기준액 ${cap==null?'미확인':fmt(cap)+'원'}`,
    `<path d="M1 22h298" stroke="var(--muted)"/><rect x="1" y="12" height="9" width="${prior*scale}" fill="var(--ink)"/>
    <rect x="${1+prior*scale}" y="12" height="9" width="${r.payment.amount*scale}" fill="var(--signal)"/>
    ${cap==null?'':`<path d="M${mark} 5v21m-3-21h6" stroke="var(--ink)" fill="none"/>`}`);
}
function refundBench(r) {
  const b=r.snapshot.basis, paid=b?.paid??r.snapshot.received, prior=b?.previousRefunded??r.snapshot.refunded;
  const cap=splitCap(r), diff=r.payment.amount-cap;
  const basis=b?`실납부 ${num(fmt(paid))} × ${num(b.numerator+'/'+b.denominator)} − 기환불 ${num(fmt(prior))}원`:'반환 기준 미확인';
  const deadline=b?`학원법 시행령 제18조 반환기한 · ${num(iso(dayNumber(b.causeDay)+5))}`:'반환 사유일 미확인';
  const instrument=`<div class="instrument"><h3>${esc(r.name)} · ${esc(r.snapshot.targetTitle??r.title)}</h3><p>${basis}</p>${refundGauge(r)}<p class="gauge-caption">기준액 ${cap==null?'미확인':num(fmt(cap))+'원'} · 신청 ${num(fmt(r.payment.amount))}원</p>${cap!=null&&diff>0?`<p class="accent">기준 초과 ${num(signed(diff))}원</p>`:''}</div>`;
  const current=status(r);
  const steps=`<div class="steps"><${current==='action'?'strong':'span'}>01 결재</${current==='action'?'strong':'span'}> → <${current==='pending'?'strong':'span'}>02 실행</${current==='pending'?'strong':'span'}></div>`;
  const decision=current==='action' ? selectField('decision','결재 결과',opt('yes','승인')+opt('no','반려')) : `<b>${statusLabels.request[current]}</b>`;
  const writable=(current==='action'&&r.approver===db.actor)||current==='pending';
  return `<form class="bench">${instrument}<div class="inputs">${steps}<p class="support">${deadline}</p><p class="readonly">${esc(r.payment.reason)}</p>
    <p class="support">${current==='action'?'결재 결과':'결재 근거 · '+esc(r.decisionReason||'미기록')}</p>${decision}</div>
    ${writable?command(current==='action'?'결재 결과 저장':'승인된 환불 실행',current==='action'):''}</form>`;
}
function renderInspector() {
  const r=selected();
  inspector.dataset.empty=String(!r);
  if (!r) {
    inspector.removeAttribute('data-record-id');
    $('#selection').textContent='';
    $('#detail').replaceChildren();
    return;
  }
  inspector.dataset.recordId=r.id;
  $('#selection').textContent=r.id+' · '+statusLabels[page.mode][status(r)];
  $('#detail').innerHTML=page.mode==='receipt'?receiptBench(r):page.mode==='line'?settlementBench(r):refundBench(r);
  refreshForm();
}
function render() {
  renderConductor();
  renderStage();
  renderInspector();
}


function splitDraft() {
  return [['invoice','amount'],['secondInvoice','secondAmount']].map(([invoice,amount])=>({
    invoice:db.invoices.find(i=>i.id===value(invoice)), amount:numericValue(amount), typed:!!value(amount).trim()
  }));
}
function splitError(r,parts) {
  if (parts.some(p=>!Number.isFinite(p.amount))) return '금액을 원 단위 정수로 입력하세요.';
  if (total(parts,p=>p.amount)>r.remaining) return '배분 가능 잔액을 초과했습니다.';
  if (parts[0].invoice&&parts[0].invoice===parts[1].invoice) return '2차 배분에는 다른 청구를 선택하세요.';
  if (parts.some(p=>p.invoice&&p.amount>p.invoice.amount-p.invoice.received)) return '청구의 미수 잔액을 초과했습니다.';
  if (parts.some(p=>p.typed&&p.amount===0)) return '배분액은 1원 이상이어야 합니다.';
  return '';
}
function formState() {
  const r=selected();
  if (page.mode==='receipt') {
    const parts=splitDraft();
    const error=splitError(r,parts);
    const valid=parts[0].invoice&&parts[0].amount>0&&Boolean(parts[1].invoice)===parts[1].typed;
    return {error,ready:valid&&value('reason').trim()};
  }
  if (page.mode==='line') {
    const actual=numericValue('actual'), bank=db.receipts.find(b=>b.id===value('bankReceipt'));
    let error='';
    if (value('actual')&&(!Number.isFinite(actual)||actual<=0)) error='실입금액을 원 단위 양수로 입력하세요.';
    else if (bank && actual>bank.remaining) error='선택한 통장 입금의 대사 잔액을 초과했습니다.';
    return {error,ready:value('posting')&&bank&&actual>0&&value('reason').trim()};
  }
  if (r.allowed===true) {
    const invoice=db.invoices.find(i=>i.id===r.invoice);
    const sufficient=invoice&&r.payment.amount<=invoice.received-invoice.refunded;
    return {error:sufficient?'':'원 청구의 환불 가능 잔액을 초과했습니다.',ready:r.state==='approved'&&sufficient};
  }
  return {error:'',ready:r.allowed===null&&r.approver===db.actor&&value('decision')&&value('reason').trim()};
}
function refreshForm() {
  const submit=$('[data-action="submit-command"]',inspector);
  if (!submit) return;
  const r=selected();
  const {error,ready}=formState();
  const alert=$('[role="alert"]',inspector);
  alert.hidden=!error;
  if (alert.textContent!==error) alert.textContent=error;
  submit.disabled=page.busy||!!error||!ready;
  if (page.mode==='receipt') {
    const first=numericValue('amount'), second=numericValue('secondAmount');
    const rem=r.remaining-first-second;
    $('[data-role="amount-helper"]').textContent=[amountWords(first),amountWords(second)].filter(Boolean).join(' + ');
    $('[data-role="live-remaining"]').textContent=`미배분 ${fmt(r.remaining)} → ${Number.isFinite(rem)?(rem<0?'−':'')+fmt(rem):'—'}원`;
    $('#allocation-flow').innerHTML=allocationGauge(r,first,second);
    field('amount').setAttribute('aria-invalid',!!error);
  } else if (page.mode==='line') {
    const actual=numericValue('actual');
    const delta=value('actual')&&Number.isFinite(actual)?actual-r.net:null;
    $('#delta-gauge').innerHTML=deltaGauge(delta);
    $('#delta-text').textContent='입금 차이 Δ '+(delta==null?'미확인':signed(delta)+'원');
  }
}
let pending=null, lastField=null, composing=false;
function protect(change) {
  if (page.busy||dialog.open) return;
  if (!page.dirty) {change();return;}
  pending=change;
  dialog.showModal();
  $('#stay').focus();
}
function stay() {
  dialog.close();
  pending=null;
  if (lastField?.isConnected) lastField.focus();
}
function switchRecord(id, focus=false) {
  if (id===page.selected) return;
  protect(()=>{
    page.selected=id;
    page.dirty=false;
    lastField=null;
    $('#result').textContent='';
    render();
    if (focus) rowFor(id)?.focus();
  });
}
function changeView(mode,query,exceptions) {
  const keepMode=mode===page.mode, rows=visibleRows(mode,query,exceptions);
  const keepRecord=keepMode&&rows.some(r=>r.id===page.selected);
  const apply=()=>{
    Object.assign(page,{mode,query,exceptions});
    search.value=query;
    $('#result').textContent='';
    if (!keepRecord) {
      page.selected=rows[0]?.id??null;
      page.dirty=false;
      lastField=null;
    }
    renderConductor();
    renderStage();
    if (!keepRecord) renderInspector();
    $('#score-window').scrollTop=0;
  };
  if (page.busy) {search.value=page.query;return;}
  if (keepRecord) apply();
  else {
    search.value=page.query;
    protect(apply);
  }
}
function edit(event) {
  if (!event.target.matches('[data-field]')||page.busy) return;
  lastField=event.target;
  page.dirty=$$('input,textarea,select',inspector).some(el=>el.tagName==='SELECT'
    ? el.selectedIndex!==0
    : el.value!==el.defaultValue);
  refreshForm();
}
function applyReceipt(r) {
  const parts=splitDraft().filter(p=>p.invoice&&p.amount);
  for (const p of parts) {
    db.allocations.push({receipt:r.id,invoice:p.invoice.id,name:p.invoice.name,title:p.invoice.title,amount:p.amount,reason:value('reason').trim(),day:db.meta.asOf.slice(0,10),reversed:false});
    p.invoice.received+=p.amount;
    r.remaining-=p.amount;
  }
  return `배분을 확정했습니다. 미배분 ${fmt(r.remaining)}원`;
}
function applyLine(r) {
  const bank=db.receipts.find(b=>b.id===value('bankReceipt'));
  const actual=numericValue('actual');
  // A mismatch stays open for investigation and never consumes the bank balance twice.
  const matched=actual===r.net;
  Object.assign(r,{actual,day:bank.day,bankReference:bank.reference,bankReceipt:bank.id,invoice:value('posting'),confirmed:matched,reason:value('reason').trim()});
  if (matched) bank.remaining-=actual;
  return matched?'수납 전표와 통장 입금 대사를 완료했습니다.':`입금 차이 ${signed(actual-r.net)}원을 기록했습니다.`;
}
function applyRefund(r) {
  if (r.allowed===true) {
    db.invoices.find(i=>i.id===r.invoice).refunded+=r.payment.amount;
    r.state='done';
    return '승인된 환불을 실행했습니다.';
  }
  r.allowed=value('decision')==='yes';
  r.decisionReason=value('reason').trim();
  r.decidedBy=db.actor;
  r.state=r.allowed?'approved':null;
  return r.allowed?'환불을 승인했습니다. 실행을 기다리고 있습니다.':'환불 신청을 반려했습니다.';
}
async function commit(event) {
  event.preventDefault();
  const submit=$('[data-action="submit-command"]',inspector);
  if (composing||page.busy||!submit||submit.disabled) return;
  const {error,ready}=formState();
  if (error||!ready) return;
  page.busy=true;
  inspector.setAttribute('aria-busy','true');
  submit.textContent='저장 중';
  for (const el of $$('input,textarea,select,button',inspector)) el.disabled=true;
  const r=selected();
  await new Promise(resolve=>setTimeout(resolve,170));
  const message=page.mode==='receipt'?applyReceipt(r):page.mode==='line'?applyLine(r):applyRefund(r);
  page.busy=false;
  page.dirty=false;
  lastField=null;
  inspector.removeAttribute('aria-busy');
  const rows=visibleRows();
  if (!rows.some(item=>item.id===r.id)) page.selected=rows[0]?.id??null;
  render();
  $('#result').textContent=message;
  const next=$('[data-action="submit-command"]:enabled',inspector)??rowFor(page.selected)??search;
  next.focus({preventScroll:true});
}
const rowFor=id=>id?$(`.track[data-record-id="${id}"]`):null;
function modeSwitch(mode) {
  if (mode!==page.mode) changeView(mode,'',false);
}
function themeSwitch() {
  const html=document.documentElement;
  html.dataset.theme=html.dataset.theme==='dark'?'light':'dark';
}
function signalSwitch() {
  const html=document.documentElement;
  html.dataset.signal=html.dataset.signal==='blue'?'vermilion':'blue';
}
function keyboard(event) {
  if (event.defaultPrevented||event.altKey||event.ctrlKey||event.metaKey) return;
  if (composing||event.isComposing||event.keyCode===229) {
    if (event.key==='Enter') event.preventDefault();
    return;
  }
  if (dialog.open||page.busy) return;
  const key=event.key.toLowerCase();
  if (key==='escape') {
    event.preventDefault();
    if (document.activeElement===search&&page.query) changeView(page.mode,'',page.exceptions);
    if (!dialog.open) (rowFor(page.selected)??search).focus();
    return;
  }
  if (event.target.matches('input,textarea,select')) {
    if (event.target===search&&key==='enter') {event.preventDefault();rowFor(page.selected)?.focus();}
    return;
  }
  if ('123'.includes(key)&&key.length===1) {
    modeSwitch(Object.keys(modes)[Number(key)-1]);
  } else if (key==='/') {
    search.focus();search.select();
  } else if (key==='i') themeSwitch();
  else if (key==='c') signalSwitch();
  else if (['j','k','arrowdown','arrowup'].includes(key)) {
    const rows=$$('.track');
    const index=rows.indexOf(document.activeElement.closest('.track')??rowFor(page.selected));
    const offset=key==='j'||key==='arrowdown'?1:-1;
    rows[Math.max(0,Math.min(rows.length-1,index+offset))]?.focus();
  } else return;
  event.preventDefault();
}
$('#academy').textContent=db.meta.academy;
$('#period').textContent=db.meta.period.replace('-','.');
$('#operator').textContent=db.meta.actor+' · '+db.meta.asOf;
$('#modes').innerHTML=Object.entries(modes).map(([mode,m],i)=>`<button data-mode="${mode}" aria-keyshortcuts="${i+1}"><span data-numeric>0${i+1}</span>${m.title}</button>`).join('');
$('#queues').innerHTML=Object.entries(modes).map(([mode,m])=>`<button data-queue="${mode}" title="${m.queue} 전표 보기">${m.queue}<b data-numeric></b></button>`).join('');
$('#modes').addEventListener('click',e=>{const btn=e.target.closest('[data-mode]');if(btn)modeSwitch(btn.dataset.mode);});
$('#queues').addEventListener('click',e=>{const btn=e.target.closest('[data-queue]');if(btn)changeView(btn.dataset.queue,'',true);});
$('[data-action="filter-exception"]').onclick=()=>changeView(page.mode,page.query,!page.exceptions);
$('#records').onclick=e=>{const row=e.target.closest('.track');if(row)switchRecord(row.dataset.recordId,true);};
search.addEventListener('input',()=>{if(!composing)changeView(page.mode,search.value,page.exceptions);});
document.addEventListener('compositionstart',()=>{composing=true;});
document.addEventListener('compositionend',e=>{composing=false;if(e.target===search)changeView(page.mode,search.value,page.exceptions);});
document.addEventListener('keydown',keyboard);
inspector.addEventListener('input',edit);
inspector.addEventListener('change',edit);
inspector.addEventListener('submit',commit);
inspector.addEventListener('click',e=>{if(e.target.closest('[data-open-lines]'))changeView('line',selected().payer.split(' ')[0],false);});
$('#theme').onclick=themeSwitch;
$('#signal').onclick=signalSwitch;
$('#stay').onclick=stay;
dialog.addEventListener('cancel',e=>{e.preventDefault();stay();});
$('#discard').onclick=()=>{
  const change=pending;
  pending=null;
  page.dirty=false;
  dialog.close();
  change?.();
};
render();

