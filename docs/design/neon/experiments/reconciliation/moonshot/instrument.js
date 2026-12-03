'use strict';

// The score is a session-local projection of the shared pseudonymous ledger.
const db = structuredClone(window.RECONCILE_SEED);
const axes = {
  receipt: {index:'01 RECEIPT', title:'입금 배분', book:'통장 입금', queue:'입금 미배분', rows:db.receipts},
  line: {index:'02 SETTLEMENT', title:'PG·단말 정산', book:'정산 명세', queue:'정산 차이·미확인', rows:db.lines},
  request: {index:'03 REFUND', title:'환불 결재', book:'환불 신청', queue:'환불 결재·실행', rows:db.requests}
};
const $ = selector => document.querySelector(selector);
const inspector = $('[data-role="inspector"]');
const search = $('[data-role="search-input"]');
const dialog = $('dialog');
const num = new Intl.NumberFormat('ko-KR');
const f = n => num.format(n).replace('-', '−');
const signed = n => (n > 0 ? '+' : '') + f(n);
const esc = v => String(v ?? '').replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const ntag = value => '<span data-numeric>' + esc(value) + '</span>';
const clamped = (x,min,max) => Math.max(min, Math.min(max,x));
const invoice = id => db.invoices.find(i => i.id === id);
const owed = i => i.amount - i.received;
const openInvoices = () => db.invoices.filter(i => i.provider === 'manual' && !i.groupMode && owed(i)>0);
const marks = {action:'◈',complete:'●',pending:'○',rejected:'✕'};
let mode = 'receipt', id = db.receipts[0].id, query = '', exceptions = false;
let draft, baseline, lastField, pendingMove, busy = false, composing = false;
const current = () => axes[mode].rows.find(r => r.id === id);
function status(key,r) {
  if (key === 'receipt') return r.remaining ? ['action',r.purpose === 'settlement'?'가맹점 대사 잔액':'미배분'] : ['complete',r.purpose === 'settlement'?'대사 완료':'배분 완료'];
  if (key === 'line') return r.confirmed ? ['complete','대사 완료'] : r.actual === null ? ['pending','미확인'] : ['action','입금 차이'];
  if (r.allowed === false) return ['rejected','반려'];
  if (r.state === 'declined') return ['rejected','환불 거절'];
  if (r.state === 'done') return ['complete','환불 완료'];
  return r.allowed ? ['pending','승인 · 실행 대기'] : ['action','결재 대기'];
}
const isException = (k,r) => ['action','pending'].includes(status(k,r)[0]) || r.state === 'declined';
function visibleRows(q=query, ex=exceptions) {
  const needle=q.toLowerCase().trim();
  return axes[mode].rows.filter(r => (!ex || isException(mode,r)) &&
    [r.id,r.payer,r.reference,r.account,r.day,r.dueDay,r.tradeDay,r.name,r.title,r.merchant,r.issuer,r.invoice,status(mode,r)[1]]
    .join(' ').toLowerCase().includes(needle));
}
function initDraft(){
  const r=current();
  draft={action:'allocate',invoice:'',secondInvoice:'',amount:'',secondAmount:'',reason:'',
    posting:r?.invoice||'',bankReceipt:r?.bankReceipt||'',actual:r?.actual==null?'':String(r.actual),decision:''};
  baseline=JSON.stringify(draft);
  lastField=null;
}
function guard(fn) {
  if(busy || dialog.open) return;
  if(JSON.stringify(draft)===baseline){ fn(); return; }
  pendingMove=fn;
  dialog.showModal();
  $('#stay').focus();
}
function dismiss(discard){
  const move=pendingMove;
  pendingMove=null;
  dialog.close();
  if(discard){initDraft();move?.();}
  else (lastField?.isConnected?lastField:inspector.querySelector('[data-field]'))?.focus();
}
$('#stay').onclick=()=>dismiss(false);
$('#leave').onclick=()=>dismiss(true);
dialog.addEventListener('cancel',e=>{e.preventDefault();dismiss(false);});

function selectRecord(next,focus=false) {
  if(next===id || busy)return;
  guard(()=>{id=next;initDraft();render();if(focus)focusRecord();});
}
function focusRecord(){ $('#records [data-selected="true"]')?.focus(); }
function setMode(next,ex=false){
  if(mode===next && exceptions===ex && !query)return;
  guard(()=>{mode=next;exceptions=ex;query='';id=visibleRows()[0]?.id||'';initDraft();render();});
}
function filter(q,ex) {
  if(busy){search.value=query;return;}
  const rows=visibleRows(q,ex), next=rows.some(r=>r.id===id)?id:rows[0]?.id||'';
  const apply=()=>{
    const changed=id!==next;
    query=q;exceptions=ex;id=next;
    if(changed)initDraft();
    renderList();
    if(changed){renderExposure();renderInspector();}
    $('#result').textContent='';
  };
  if(next!==id){search.value=query;guard(apply);}else apply();
}
function renderSummary(){
  const keys=Object.keys(axes), total=keys.reduce((s,k)=>s+axes[k].rows.length,0);
  const completed=keys.reduce((s,k)=>s+axes[k].rows.filter(r=>!isException(k,r)).length,0);
  const pct=Math.round(completed/total*100);
  $('#progress').innerHTML=`<svg class="arc" viewBox="0 0 150 89" role="img" aria-label="당월 대사율 ${pct}%, ${total}건 중 ${completed}건 처리" data-telemetry="header-arc">
    <path d="M10 68 A65 58 0 0 1 140 68" stroke="var(--line)" fill="none"/>
    <path d="M10 68 A65 58 0 0 1 140 68" pathLength="100" stroke-dasharray="${completed/total*100} 100" stroke="var(--sig)" fill="none"/>
    <text x="75" y="56" text-anchor="middle" class="arc-number" data-numeric>${pct}%</text>
    </svg><span class="arc-count" data-numeric aria-hidden="true">${completed} / ${total}</span>`;
  $('#queues').innerHTML=keys.map(k=>`<button class="queue" data-queue="${k}" title="${axes[k].title} 예외만 보기">${axes[k].queue}<b data-numeric>${axes[k].rows.filter(r=>isException(k,r)).length}</b></button>`).join('');
}
function renderExposure(){
  const rows=axes[mode].rows;
  const values=rows.map(r=>mode==='receipt'?r.remaining:mode==='line'?(r.actual===null?0:Math.abs(r.actual-r.net)):(isException(mode,r)?r.payment.amount:0));
  const max=Math.max(1,...values), total=values.reduce((s,v)=>s+v,0);
  const label={receipt:'미배분 잔액 합계',line:'확인된 절대 차이 합계',request:'미처리 신청액 합계'}[mode];
  const w=144/rows.length;
  $('#exposure').innerHTML=`<small class="index">${axes[mode].index}</small><h2>${label}</h2><strong class="exposure-total" data-numeric>${f(total)}</strong><span class="muted"> 원</span>
    <svg width="100%" height="54" viewBox="0 0 144 54" preserveAspectRatio="none" data-telemetry="queue-distribution" role="img" aria-label="${label} ${f(total)}원, 전표 순서별 금액"><path d="M0 49H144" stroke="var(--line)"/>${values.map((v,i)=>`<rect x="${w*i+2}" y="${48-40*v/max}" width="${Math.max(1,w-4)}" height="${1+40*v/max}" fill="${rows[i].id===id?'var(--sig)':'var(--mid)'}"/>`).join('')}</svg>`;
}
function deltaScale(){
  return Math.max(1,...db.lines.filter(r=>r.actual!==null).map(r=>Math.abs(r.actual-r.net)));
}
function spectrum(delta,max){
  const x=50+45*clamped((delta??0)/max,-1,1);
  return `<svg class="spectrum" data-telemetry="delta-spectrum" viewBox="0 0 100 24" preserveAspectRatio="none" aria-hidden="true">
    <path d="M5 12H95" stroke="var(--line)"/><path d="M50 0V24" stroke="var(--mid)"/>
    ${delta===null?'':`<path d="M50 12H${x}M${x} 6V18" stroke="${delta?'var(--sig)':'var(--ink)'}"/><rect x="${x-1.5}" y="10.5" width="3" height="3" fill="${delta?'var(--sig)':'var(--ink)'}"/>`}</svg>`;
}
function renderRecord(r) {
  const [s,label]=status(mode,r), selected=r.id===id;
  const attrs=`type="button" data-record-id="${r.id}" data-selected="${selected}" data-exception="${isException(mode,r)}" data-status="${s}" aria-pressed="${selected}"`;
  const symbol=`<span class="symbol" aria-label="${label}">${marks[s]}</span>`;
  if(mode==='line'){
    const cell=(amount,date)=>`<span class="datum" data-numeric><small>${date?.slice(5)??'—'}</small>${amount===null?'—':f(amount)}</span>`;
    const d=r.actual===null?null:r.actual-r.net;
    return `<button ${attrs} class="record ledger-line" title="${r.merchant} · ${r.issuer} · ${label}"><span class="code">${symbol} ${r.id}</span>${cell(r.gross,r.tradeDay)}${cell(r.net,r.dueDay)}${cell(r.actual,r.day)}<span class="delta ${d?'variance':''}">${spectrum(d,deltaScale())}${ntag(d===null?'미확인':signed(d))}</span></button>`;
  }
  const name=r.payer||r.name;
  return `<button ${attrs} class="record ticket" title="${esc(name)} · ${label} · ${r.id}"><span class="code" data-numeric>${r.id}</span>
    <span class="name">${esc(name)}</span><span class="reading">${mode==='request'?`<span class="symbol">${marks[s]} ${label}</span>`:symbol}${ntag(f(mode==='receipt'?r.remaining:r.payment.amount))}</span></button>`;
}
function renderList(){
  const rows=visibleRows();
  search.value=query;
  $('[data-action="filter-exception"]').setAttribute('aria-pressed',String(exceptions));
  $('#list-heading').innerHTML=axes[mode].book+' <span data-numeric>'+rows.length+'</span>건';
  $('#list-unit').textContent={receipt:'미배분 잔액 · KRW',line:'거래일 / 예정일 / 입금일 · KRW',request:'신청액 · KRW'}[mode];
  const legend=$('#line-legend');
  legend.hidden=mode!=='line';
  if(!legend.hidden)legend.innerHTML='<span>정산 전표</span><span>카드 승인</span><span>예정 입금</span><span>실입금</span><span>−　　0　　+　 입금 차이 Δ</span>';
  const list=$('#records');
  list.className=mode+'-grid';
  list.innerHTML=rows.map(renderRecord).join('');
  $('[data-role="empty-state"]').hidden=!!rows.length;
}
function opt(value,text,selected){
  return `<option value="${esc(value)}"${selected===value?' selected':''}>${esc(text)}</option>`;
}
function fieldSelect(key,label,items,placeholder='선택'){
  return `<label class="field">${label}<select data-field="${key}">${placeholder?opt('',placeholder,draft[key]):''}${items.map(([v,t])=>opt(v,t,draft[key])).join('')}</select></label>`;
}
function moneyField(key,label,helper=''){
  return `<label class="field">${label}<input class="money" data-field="${key}" inputmode="numeric" autocomplete="off" maxlength="15" value="${esc(draft[key])}">${helper?`<span class="help" data-role="${helper}"></span>`:''}</label>`;
}
function endbar(command,extra='',needReason=true) {
  return `<div class="endbar">${extra}${needReason?`<label class="field">처리 근거<input data-field="reason" maxlength="200" value="${esc(draft.reason)}" placeholder="확인한 근거 입력"></label>`:''}
    <button class="primary" data-action="submit-command">${command}</button></div>
    <div class="reserve"><span role="alert" hidden></span><span data-role="instruction"></span></div>`;
}
function caption(title,r){
  return `<div class="section-label"><h3><small class="index">INSPECTOR</small>${title}</h3><span class="mono" data-numeric>${r.id}</span></div>`;
}
function koreanWon(n) {
  if(!Number.isSafeInteger(n) || n<=0)return '—';
  const m=Math.floor(n/10000),rest=n%10000;
  return [m?f(m)+'만':'', rest?f(rest):''].filter(Boolean).join(' ')+' 원';
}
function parseAmount(value){
  if(!value)return 0;
  return /^(?:\d+|\d{1,3}(?:,\d{3})+)$/.test(value)?Number(value.replaceAll(',','')):NaN;
}
const ints = () => [parseAmount(draft.amount),parseAmount(draft.secondAmount)];
function booked(r){return db.allocations.filter(a=>a.receipt===r.id && !a.reversed && !a.reverses);}
function receiptHistory(r) {
  const entries=[...db.allocations.filter(a=>a.receipt===r.id),...db.dispositions.filter(a=>a.receipt===r.id)];
  if(!entries.length)return '';
  return `<details class="history"><summary>배분·처리 내역 ${ntag(entries.length)}건</summary>${entries.map(a=>`<p>${a.reversed||a.reverses?'✕':'●'} ${esc(a.name||'학생 이월')}　${ntag(a.invoice||a.student)}　${ntag(f(a.amount))}원　${esc(a.reason)}</p>`).join('')}</details>`;
}
function receiptPanel(r){
  const editable=r.purpose==='tuition' && r.remaining>0;
  const available=openInvoices(), history=booked(r);
  const bookedIds=new Set(history.map(a=>a.invoice));
  const targets=db.invoices.filter(i=>bookedIds.has(i.id) || (editable && available.includes(i)));
  const targetList=targets.map(i=>`<button class="endpoint" data-target="${i.id}" aria-pressed="false" ${editable&&available.includes(i)?'':'disabled'} title="${esc(i.name+' · '+i.title+' · '+i.id)}">
      <span class="ell">${esc(i.name)}</span><span class="code">${i.id}</span>${ntag(f(editable?owed(i):booked(r).filter(a=>a.invoice===i.id).reduce((v,a)=>v+a.amount,0)))}</button>`).join('');
  const lane=(second)=>{
    const items=available.map(i=>[i.id,i.name+' · '+i.title+' · '+i.id]);
    return `<div class="lane"><strong data-numeric>${second?'02':'01'}</strong>
      ${fieldSelect(second?'secondInvoice':'invoice',second?'분할 청구':'배분 청구',items,'청구 선택')}
      ${moneyField(second?'secondAmount':'amount','배분액 (원)',second?'second-helper':'amount-helper')}</div>`;
  };
  const source=`<div class="source"><span class="muted">통장 입금 · ${esc(r.account)}</span><h3>${esc(r.payer)}</h3><div class="principal" data-numeric>${f(r.amount)}<small>원</small></div>
    <p class="meta mono">${r.day}　${esc(r.reference)}</p></div>`;
  return caption('입금·청구 연결',r)+`<div class="patch-label"><span>입금 원본</span><span>${editable?'미수 청구 선택 · 배분액 자동 입력':'연결 내역'}　→</span></div><div class="patch">${source}
    <div class="routing"><div class="wire-track">
      <svg class="wires" data-telemetry="invoice-routing" preserveAspectRatio="none" role="img" aria-label="입금과 청구 연결"></svg>
    </div>
    <div class="endpoints" aria-label="청구별 미수">${targetList||'<span class="muted">연결할 수강료 청구 없음</span>'}</div></div></div>
    <div class="flow-box"><div class="sum-line"><span id="flow-key"></span><strong class="sig" data-role="live-remaining" data-numeric></strong></div>
    <svg class="gauge" data-telemetry="allocation-flow" viewBox="0 0 1000 22" preserveAspectRatio="none" role="img" aria-label="입금 배분 비율"></svg></div>
    ${editable?`<div class="bench">${lane(false)}${lane(true)}</div>${endbar('배분 확정',fieldSelect('action','처리 방식',[['allocate','청구 배분']],''))}`:r.purpose==='settlement'?'<button data-jump="line">PG·단말 정산 열기 →</button>':''}
    ${receiptHistory(r)}`;
}
function postings(r){
  const candidates=db.postings.filter(p=>p.amount===r.gross && (p.method===null || (r.channel==='terminal'&&p.method==='terminal')) &&
    (!r.orderId || r.orderId===p.invoice) && (!r.paymentKey || r.paymentKey===p.paymentKey));
  if(r.invoice && !candidates.some(p=>p.invoice===r.invoice)){
    const i=invoice(r.invoice);
    if(i)candidates.unshift({invoice:i.id,name:i.name,title:i.title});
  }
  return candidates;
}
function banks(r){
  return db.receipts.filter(b=>b.purpose==='settlement' && (b.remaining>0||b.id===r.bankReceipt) &&
    db.lines.some(l=>l.merchant===r.merchant&&l.bankReceipt===b.id));
}
function linePanel(r){
  const d=r.actual===null?null:r.actual-r.net;
  return caption('매출·예정·실입금 대조',r)+`<div class="review"><div><small class="muted">카드 승인</small><h3>${esc(r.issuer)}</h3><p>${esc(r.merchant)} · ${ntag(r.reference)}</p></div>
    <div><small class="muted">매출 − 수수료 = 예정 입금</small><h3 data-numeric>${f(r.net)}원</h3><p data-numeric>${f(r.gross)} − ${f(r.fee)}</p></div>
    <div><small class="muted">입금 차이 Δ · 원</small><h3 id="live-delta" data-numeric>${d===null?'미확인':signed(d)}</h3><div id="line-ruler">${spectrum(d,deltaScale())}</div></div></div>
    ${r.confirmed?`<div class="history">● 대사 완료　${ntag(r.invoice)}　${ntag(r.bankReceipt)}</div>`:`<div class="line-fields">
    ${fieldSelect('posting','카드 매출 전표',postings(r).map(p=>[p.invoice,p.invoice+' · '+p.name]))}
    ${fieldSelect('bankReceipt','통장 정산 입금',banks(r).map(b=>[b.id,b.id+' · '+b.payer]))}
    ${moneyField('actual','실입금액 (원)')}</div>${endbar('입금 대조 저장')}`}`;
}
function cap(r){
  const b=r.snapshot.basis;
  return b ? Math.max(0,Math.floor(b.paid*b.numerator/b.denominator)-b.previousRefunded) : null;
}
function gauge(parts,max,marker,label,kind){
  const scale=v=>clamped(v/Math.max(max,1)*1000,0,1000);
  let offset=0;
  const rects=parts.map(([value,fill])=>{
    const x=scale(offset);offset+=value;
    return `<rect x="${x}" y="9" width="${scale(offset)-x}" height="4" fill="${fill}"/>`;
  }).join('');
  const x=scale(marker);
  return `<svg class="gauge" data-telemetry="${kind}" viewBox="0 0 1000 22" preserveAspectRatio="none" role="img" aria-label="${esc(label)}"><path d="M0 11H1000" stroke="var(--mid)" stroke-dasharray="2 3"/>${rects}${marker===null?'':`<path d="M${x} 2V20" stroke="var(--ink)"/>`}</svg>`;
}
function refundPanel(r){
  const b=r.snapshot.basis,t=r.snapshot.tuition,limit=cap(r),amount=r.payment.amount,stage=status('request',r);
  const prior=b?.previousRefunded??r.snapshot.refunded,paid=b?.paid??r.snapshot.received;
  const pending=r.allowed===null,execute=stage[0]==='pending',excess=limit===null?null:amount-limit;
  return caption('환불 기준 대조',r)+`<div class="review"><div><small class="muted">${esc(r.invoice)} · ${esc(r.snapshot.targetTitle||r.title)}</small><h3>${esc(r.name)}</h3><p>${esc(r.payment.reason)}</p></div>
    <div><small class="muted">수업 경과 / 총 교습시간</small><h3 data-numeric>${b&&t?f(b.elapsedMinutes)+'분 / '+f(t.totalMinutes)+'분':'자료 없음'}</h3>
    ${b&&t?gauge([[b.elapsedMinutes,'var(--ink)']],t.totalMinutes,b.elapsedMinutes,'수업 경과 시간','elapsed-time'):''}
    <p class="muted">${b?'사유 발생일 '+esc(b.causeDay):'산정 기준 미등록'}</p></div></div>
    <div class="flow-box"><div class="sum-line"><strong>학원법 시행령 제18조 산정 기준</strong><span>${limit===null?'산정 자료 없음':ntag(b.numerator+'/'+b.denominator)+' · 기준액 '+ntag(f(limit))+'원'}</span></div>
    ${gauge([[prior,'var(--ink)'],[amount,'var(--sig)']],paid,limit===null?null:prior+limit,'기환불과 신청액 및 산정 기준 표시','refund-gauge')}
    <div class="sum-line"><span>실납부 ${ntag(f(paid))}원 · 기환불 ${ntag(f(prior))}원 · 신청 ${ntag(f(amount))}원</span><strong class="${excess>0?'sig':''}">${excess===null?'기준 미확인':excess>0?'기준 초과 '+signed(excess)+'원':'기준 이내'}</strong></div></div>
    <div class="stages"><div class="gate ${pending?'current':''}"><b data-numeric>01</b> 결재　${pending?'◈ 대기':r.allowed?'● 승인':'✕ 반려'}</div><div class="gate ${execute?'current':''}"><b data-numeric>02</b> 실행　${execute?'○ 대기':r.state==='done'?'● 완료':r.state==='declined'?'✕ 거절':'—'}</div></div>
    ${r.decisionReason?`<p class="muted">결재 근거　${esc(r.decisionReason)}</p>`:''}
    ${pending?`<div class="refund-fields">${fieldSelect('decision','결재 결과',[['yes','승인'],['no','반려']])}</div>${endbar('결재 결과 저장')}`:execute?endbar('승인된 환불 실행','',false):''}`;
}
function drawReceipt(r) {
  const amounts=ints().map(v=>Number.isFinite(v)?v:0);
  const applied=amounts[0]+amounts[1], remaining=r.remaining-applied;
  const committed=r.amount-r.remaining, over=remaining<0;
  const keys=[draft.invoice,draft.secondInvoice];
  const ports=[...inspector.querySelectorAll('[data-target]')];
  const svg=inspector.querySelector('.wires'),height=Math.max(1,ports.length)*24;
  svg.setAttribute('viewBox',`0 0 160 ${height}`);
  const paths=ports.map((el,i)=>{
    const key=el.dataset.target,lane=keys.indexOf(key),history=booked(r).filter(a=>a.invoice===key);
    const active=lane>=0, linked=history.length>0;
    const amount=active?amounts[lane]:linked?history.reduce((v,a)=>v+a.amount,0):owed(invoice(key));
    el.setAttribute('aria-pressed',String(active));
    el.querySelector('[data-numeric]').textContent=f(amount);
    el.setAttribute('aria-label',invoice(key).name+' · '+key+' · '+(active?'이번 배분 ':linked?'기배분 ':'미수 ')+f(amount)+'원');
    const y=12+i*24, turn=32+(i*14);
    return `<path d="M${active||linked?2:17} ${height/2} H${turn} V${y} H160" stroke="${active?'var(--sig)':linked?'var(--ink)':'var(--line)'}" ${active||linked?'':'stroke-dasharray="3 3"'}/>`;
  });
  // Draw active conduits last so a later open socket cannot cover a live trunk.
  svg.innerHTML=paths.filter((_,i)=>!keys.includes(ports[i].dataset.target)).join('')+
    paths.filter((_,i)=>keys.includes(ports[i].dataset.target)).join('')+
    (ports.length?`<rect x="0" y="${height/2-2}" width="4" height="4" fill="var(--ink)"/>`:'');
  svg.setAttribute('aria-label',keys.some(Boolean)?'이번 배분 '+keys.map((k,i)=>k?k+' '+f(amounts[i])+'원':'').filter(Boolean).join(', '):'이번 배분 없음');
  const flow=inspector.querySelector('[data-telemetry="allocation-flow"]');
  const units=v=>clamped(v/r.amount*1000,0,1000);
  let start=0;
  const bars=[committed,...amounts].map((v,i)=>{
    const left=units(start);start+=v;
    return `<rect x="${left}" y="7" width="${units(start)-left}" height="8" fill="${i?'var(--sig)':'var(--ink)'}"/>${i&&v?`<path d="M${left} 6v10" stroke="var(--paper)"/>`:''}`;
  }).join('');
  flow.innerHTML=`<rect x=".5" y="7" width="999" height="8" fill="none" stroke="var(--mid)" stroke-dasharray="3 3"/>${bars}
    ${Array.from({length:21},(_,i)=>`<path d="M${i*49.95} 17v${i%5===0?5:2}" stroke="var(--mid)"/>`).join('')}
    ${over?'<path d="M0 4H1000M0 18H1000" stroke="var(--sig)" stroke-dasharray="5 2"/>':''}`;
  $('#flow-key').innerHTML='기배분 '+ntag(f(committed))+'　/　이번 배분 '+ntag(f(applied));
  const live=inspector.querySelector('[data-role="live-remaining"]');
  live.textContent='미배분 '+f(r.remaining)+'원'+(applied?' → '+f(remaining)+'원':'');
  flow.setAttribute('aria-label','기배분 '+f(committed)+'원, 이번 배분 '+f(applied)+'원, 미배분 '+f(remaining)+'원');
  ['amount-helper','second-helper'].forEach((key,i)=>{
    const helper=inspector.querySelector('[data-role="'+key+'"]');
    if(helper)helper.textContent=koreanWon(amounts[i]);
  });
}
function check(r) {
  const need = hint=>({hint}), fail = error=>({error});
  if(mode==='receipt'){
    if(r.purpose!=='tuition'||!r.remaining)return need('배분할 수 있는 입금이 없습니다.');
    const [a,b]=ints();
    if(!Number.isSafeInteger(a)||!Number.isSafeInteger(b))return fail('금액을 원 단위의 양의 정수로 입력해 주세요.');
    if(a+b>r.remaining)return fail('배분 가능 잔액을 초과했습니다.');
    if(draft.invoice && draft.invoice===draft.secondInvoice)return fail('서로 다른 청구를 선택해 주세요.');
    for(const [key,amount] of [[draft.invoice,a],[draft.secondInvoice,b]]){
      if(key && (!openInvoices().some(i=>i.id===key)||amount>owed(invoice(key))))return fail('청구의 미수 잔액을 초과했습니다.');
    }
    if(!draft.invoice || a<=0)return need('배분할 청구와 금액을 입력해 주세요.');
    if((draft.secondInvoice && !b)||(!draft.secondInvoice && b))return need('분할 청구와 금액을 함께 입력해 주세요.');
  }else if(mode==='line'){
    if(r.confirmed)return need('대사 완료');
    if(!postings(r).some(p=>p.invoice===draft.posting) || !banks(r).some(b=>b.id===draft.bankReceipt))return need('매출 전표와 통장 정산 입금을 선택해 주세요.');
    const actual=parseAmount(draft.actual);
    if(!draft.actual)return need('실입금액을 입력해 주세요.');
    if(!Number.isSafeInteger(actual)||actual<=0)return fail('실입금액을 원 단위의 양의 정수로 입력해 주세요.');
    const bank=db.receipts.find(b=>b.id===draft.bankReceipt);
    const previous=r.bankReceipt===bank.id?r.actual||0:0;
    if(actual>bank.remaining+previous)return fail('통장 정산 입금의 잔액을 초과했습니다.');
  }else{
    const execute=r.allowed===true && r.state==='approved';
    if(r.allowed!==null&&!execute)return need(status(mode,r)[1]);
    if(!execute && !['yes','no'].includes(draft.decision))return need('결재 결과를 선택해 주세요.');
    if((execute || draft.decision==='yes') && r.payment.amount>invoice(r.invoice).received-invoice(r.invoice).refunded)return fail('신청액이 원 청구의 순납부액을 초과했습니다.');
    if(execute)return {};
  }
  return draft.reason.trim()?{}:need('처리 근거를 입력해 주세요.');
}
function updateDraftView(){
  const r=current();if(!r)return;
  if(mode==='receipt')drawReceipt(r);
  if(mode==='line' && !r.confirmed){
    const value=parseAmount(draft.actual),d=draft.actual && Number.isFinite(value)?value-r.net:null;
    $('#live-delta').textContent=d===null?'미확인':signed(d);
    $('#line-ruler').innerHTML=spectrum(d,Math.max(deltaScale(),Math.abs(d??0)));
  }
  const button=inspector.querySelector('[data-action="submit-command"]');
  if(!button)return;
  const {hint,error}=check(r);
  const alert=inspector.querySelector('[role="alert"]');
  alert.hidden=!error;alert.textContent=error||'';
  inspector.querySelector('[data-role="instruction"]').textContent=hint||'';
  button.disabled=busy||!!hint||!!error;
}
function renderInspector(){
  const r=current();
  inspector.dataset.empty=String(!r);
  if(!r){delete inspector.dataset.recordId;inspector.replaceChildren();return;}
  inspector.dataset.recordId=id;
  inspector.innerHTML=mode==='receipt'?receiptPanel(r):mode==='line'?linePanel(r):refundPanel(r);
  updateDraftView();
}
function render(){
  $('#section-index').textContent=axes[mode].index;
  $('#section-title').textContent=axes[mode].title;
  document.querySelectorAll('[data-mode]').forEach(b=>b.setAttribute('aria-pressed',String(mode===b.dataset.mode)));
  renderSummary();renderExposure();renderList();renderInspector();$('#result').textContent='';
}
function patchTarget(el){
  if(busy || el.disabled)return;
  const r=current(),key=el.dataset.target,first=key===draft.invoice,second=key===draft.secondInvoice;
  if(first||second){
    if(first){draft.invoice=draft.secondInvoice;draft.amount=draft.secondAmount;}
    draft.secondInvoice='';draft.secondAmount='';
  }else{
    const lane=draft.invoice?'secondInvoice':'invoice';
    if(lane==='secondInvoice' && draft.secondInvoice){
      $('#result').textContent='교체할 청구를 먼저 해제해 주세요.';return;
    }
    const available=r.remaining-(lane==='invoice'?0:parseAmount(draft.amount)||0);
    const amount=Math.max(0,Math.min(available,owed(invoice(key))));
    draft[lane]=key;draft[lane==='invoice'?'amount':'secondAmount']=amount?String(amount):'';
  }
  for(const field of inspector.querySelectorAll('[data-field]'))field.value=draft[field.dataset.field];
  lastField=el;$('#result').textContent='';updateDraftView();
}
function commit(r) {
  if(mode==='receipt'){
    const [a,b]=ints();
    for(const [key,amount] of [[draft.invoice,a],[draft.secondInvoice,b]]){
      if(!key)continue;
      const i=invoice(key);
      db.allocations.push({id:'ALLOC-'+String(db.allocations.length+1).padStart(3,'0'),receipt:r.id,invoice:key,
        title:i.title,name:i.name,day:db.meta.asOf.slice(0,10),amount,reason:draft.reason.trim(),reverses:null,reversed:false});
      i.received+=amount;
    }
    r.remaining-=a+b;
    return '배분을 확정했습니다. 미배분 '+f(r.remaining)+'원';
  }
  if(mode==='line'){
    const b=db.receipts.find(b=>b.id===draft.bankReceipt),actual=parseAmount(draft.actual);
    const previous=db.receipts.find(receipt=>receipt.id===r.bankReceipt);
    if(previous)previous.remaining+=r.actual||0;
    b.remaining-=actual;
    Object.assign(r,{actual,day:b.day,bankReceipt:b.id,bankReference:b.reference,invoice:draft.posting,
      posting:postings(r).find(p=>p.invoice===draft.posting)?.reference,reason:draft.reason.trim(),confirmed:actual===r.net});
    return r.confirmed?'입금 대조를 저장했습니다.':'입금 차이 '+signed(actual-r.net)+'원을 기록했습니다.';
  }
  if(r.allowed===null){
    r.allowed=draft.decision==='yes';r.state=r.allowed?'approved':null;r.decidedBy=db.actor;r.decisionReason=draft.reason.trim();
    return r.allowed?'승인을 저장했습니다. 환불 실행 대기 중입니다.':'반려를 저장했습니다.';
  }
  invoice(r.invoice).refunded+=r.payment.amount;r.state='done';
  return '승인된 환불을 실행했습니다.';
}
async function save(){
  const r=current();
  if(!r || busy || composing || dialog.open)return;
  const {hint,error}=check(r);
  if(hint||error)return;
  busy=true;
  inspector.setAttribute('aria-busy','true');
  const button=inspector.querySelector('[data-action="submit-command"]');
  button.disabled=true;button.textContent='저장 중';
  inspector.querySelectorAll('input,select,button').forEach(el=>el.disabled=true);
  await new Promise(resolve=>setTimeout(resolve,160));
  const savedId=id, message=commit(r);
  busy=false;inspector.removeAttribute('aria-busy');
  if(!visibleRows().some(row=>row.id===id))id=visibleRows()[0]?.id||'';
  initDraft();render();
  $('#result').textContent=savedId+' · '+message;
  (inspector.querySelector('[data-action="submit-command"]:not(:disabled)')||$('#records [data-selected="true"]'))?.focus({preventScroll:true});
}
function onField(e){
  const key=e.target.dataset.field;if(!key||busy)return;
  draft[key]=e.target.value;lastField=e.target;$('#result').textContent='';updateDraftView();
}
inspector.addEventListener('input',onField);
inspector.addEventListener('change',onField);
inspector.addEventListener('click',e=>{
  const b=e.target.closest('button');if(!b||busy)return;
  if(b.dataset.target)patchTarget(b);
  if(b.dataset.action==='submit-command')void save();
  if(b.dataset.jump)setMode(b.dataset.jump);
});
$('#records').addEventListener('click',e=>{const row=e.target.closest('[data-record-id]');if(row)selectRecord(row.dataset.recordId,true);});
$('#modes').addEventListener('click',e=>{const b=e.target.closest('[data-mode]');if(b)setMode(b.dataset.mode);});
$('#queues').addEventListener('click',e=>{const b=e.target.closest('[data-queue]');if(b)setMode(b.dataset.queue,true);});
$('[data-action="filter-exception"]').onclick=()=>filter(query,!exceptions);
search.addEventListener('input',()=>{if(!composing)filter(search.value,exceptions);});
document.addEventListener('compositionstart',()=>composing=true);
document.addEventListener('compositionend',e=>{composing=false;if(e.target===search)filter(search.value,exceptions);});
function theme(){
  const root=document.documentElement;
  root.dataset.theme=root.dataset.theme==='light'?'dark':'light';
}
$('#theme').onclick=theme;
document.addEventListener('keydown',e=>{
  if(composing||e.isComposing||e.keyCode===229){if(e.key==='Enter')e.preventDefault();return;}
  if(busy||dialog.open||e.metaKey||e.ctrlKey||e.altKey)return;
  const key=e.key.toLowerCase(),target=e.target;
  if(key==='escape'){
    if(target===search && query)filter('',exceptions);
    if(!dialog.open)focusRecord();e.preventDefault();return;
  }
  if(target.matches('input,textarea,select'))return;
  const axis=Object.keys(axes)[Number(key)-1];
  if(axis){e.preventDefault();setMode(axis);return;}
  if(key==='i'){theme();return;}
  if(key==='c'){const root=document.documentElement;root.dataset.signal=root.dataset.signal==='blue'?'vermilion':'blue';return;}
  if(key==='/'){e.preventDefault();search.focus();search.select();return;}
  if(['j','k','arrowdown','arrowup'].includes(key)){
    const rows=[...$('#records').children];if(!rows.length)return;
    const focused=rows.indexOf(document.activeElement);
    const i=focused<0?rows.findIndex(b=>b.dataset.recordId===id):focused;
    e.preventDefault();
    rows[clamped(i+(['j','arrowdown'].includes(key)?1:-1),0,rows.length-1)].focus();
  }
});
$('#academy').textContent=db.meta.academy;
$('#asof').textContent=db.meta.asOf;
$('#period').textContent=db.meta.period.replace('-',' / ');
$('#modes').innerHTML=Object.entries(axes).map(([key,a])=>`<button class="mode" data-mode="${key}"><small class="index">${a.index}</small><strong>${a.title}</strong></button>`).join('');
initDraft();render();
