'use strict';

const book = structuredClone(window.RECONCILE_SEED);
const tracks = {
  receipt: { index: '01 RECEIPT', name: '입금 배분', list: '통장 입금 원장', queue: '입금 미배분', rows: book.receipts, columns: ['입금일', '입금자 / 전표 번호', '입금액', '처리 잔액', '처리 상태'] },
  line: { index: '02 SETTLEMENT', name: 'PG·단말 정산', list: '정산 명세 원장', queue: '정산 차이·미확인', rows: book.lines, columns: ['거래일', '가맹점 / 전표 번호', '예정 입금액', '입금 차이 Δ', '대사 상태'] },
  request: { index: '03 REFUND', name: '환불 결재', list: '환불 신청 원장', queue: '환불 결재·실행', rows: book.requests, columns: ['신청일', '학생 / 전표 번호', '실납부액', '신청액', '결재 상태'] }
};
const $ = s => document.querySelector(s);
const search = $('[data-role="search-input"]');
const inspector = $('.inspector');
const modal = $('dialog');
const fmt = n => Number(n).toLocaleString('ko-KR').replace('-', '−');
const signed = n => n > 0 ? '+' + fmt(n) : fmt(n);
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const num = value => '<span data-numeric>' + esc(value) + '</span>';
const money = n => num(fmt(n)) + '원';
const byId = (rows,id) => rows.find(row => row.id === id);
const invoice = id => byId(book.invoices,id);
const day = book.meta.asOf.slice(0,10);
const glyph = { complete:'●', pending:'○', action:'◈', rejected:'✕' };
let mode = 'receipt', selected = book.receipts[0], cursor = selected.id;
let query = '', exceptions = false, dirty = false, busy = false, composing = false;
let draft, original, pendingMove, lastField, message = '';

function state(track,r) {
  if (track === 'receipt') {
    const payout = r.purpose === 'settlement';
    return r.remaining ? ['action',payout ? '대사 잔액' : '미배분'] : ['complete',payout ? '대사 완료' : '배분 완료'];
  }
  if (track === 'line') return r.confirmed ? ['complete','대사 완료'] : r.actual === null ? ['pending','미확인'] : ['action','차이 확인'];
  if (r.allowed === false) return ['rejected','반려'];
  if (r.state === 'declined') return ['rejected','환불 거절'];
  if (r.state === 'done') return ['complete','환불 완료'];
  return r.allowed ? ['pending','승인 · 실행 대기'] : ['action','결재 대기'];
}
const exceptional = (track,r) => ['action','pending'].includes(state(track,r)[0]);
const stateMark = ([type,label]) => '<span class="row-state '+type+'"><span aria-hidden="true">'+glyph[type]+'</span>'+label+'</span>';

function header() {
  const entries = Object.entries(tracks);
  const total = entries.reduce((sum,[,t]) => sum+t.rows.length,0);
  const done = entries.reduce((sum,[k,t]) => sum+t.rows.filter(r => state(k,r)[0] === 'complete').length,0);
  const rate = done / total;
  $('#pct').innerHTML = (rate*100).toFixed(1)+'<small>%</small>';
  $('#rate-caption').innerHTML = '완료 '+num(done)+' / 전체 '+num(total)+'건';
  const polar = (fraction,r) => {
    const angle = Math.PI*(1-fraction);
    return [56+r*Math.cos(angle),55-r*Math.sin(angle)].map(n=>n.toFixed(2)).join(' ');
  };
  const arc = $('#arc');
  arc.setAttribute('aria-label','당월 대사 완료 '+done+'건 / 전체 '+total+'건');
  const path = (end,r) => 'M '+polar(0,r)+' A '+r+' '+r+' 0 0 1 '+polar(end,r);
  // One graduation per accounting record in the period.
  arc.innerHTML = Array.from({length:total+1},(_,i)=>'<path d="M '+polar(i/total,46)+' L '+polar(i/total, i%5 ? 49 : 53)+'" stroke="'+(i<=done?'var(--signal)':'var(--sub)')+'"/>').join('')+
    '<path d="'+path(1,42)+'" fill="none" stroke="var(--line)"/><path d="'+path(rate,42)+'" fill="none" stroke="var(--signal)"/><path d="M 56 55 L '+polar(rate,39)+'" stroke="var(--signal)"/><circle cx="56" cy="55" r="2" fill="var(--signal)"/>';
  $('#queues').innerHTML = entries.map(([k,t])=>'<button data-queue="'+k+'"><span>'+t.queue+'</span><span class="queue-num"><b data-numeric>'+t.rows.filter(r=>exceptional(k,r)).length+'</b>건</span><span aria-hidden="true" class="jump">↗</span></button>').join('');
  $('#modes').innerHTML = entries.map(([k,t])=>'<button data-mode="'+k+'" aria-pressed="'+(k===mode)+'"><span class="index">'+t.index+' ·</span> <strong>'+t.name+'</strong><span class="tab-count" data-numeric>'+t.rows.length+'</span></button>').join('');
}

function records(filter=query,ex=exceptions) {
  const needle = filter.trim().toLocaleLowerCase();
  return tracks[mode].rows.filter(r=>{
    const text = [r.id,r.reference,r.account,r.payer,r.merchant,r.issuer,r.name,r.title,r.invoice,r.day,r.tradeDay,...state(mode,r)].join(' ').toLocaleLowerCase();
    return (!ex || exceptional(mode,r)) && text.includes(needle);
  });
}
function balanceData(r) {
  if(mode==='receipt') return [r.day,r.payer,r.amount,r.remaining];
  if(mode==='line') return [r.tradeDay,r.merchant,r.net,r.actual===null ? null : r.actual-r.net];
  return [r.day,r.name,r.snapshot.target?.amount ?? r.snapshot.received,r.payment.amount];
}
function ledger() {
  const rows=records(), track=tracks[mode];
  $('#list-title').textContent=track.list;
  $('#caption').textContent=track.list+' · 금액 단위 원';
  $('#list-count').textContent=rows.length+'건';
  $('[data-action="filter-exception"]').setAttribute('aria-pressed',exceptions);
  $('thead').innerHTML='<tr>'+track.columns.map(s=>'<th scope="col">'+s+'</th>').join('')+'</tr>';
  $('tbody').innerHTML=rows.map(r=>{
    const [date,name,amount,difference]=balanceData(r), status=state(mode,r);
    const highlight=exceptional(mode,r) && difference !== null;
    return '<tr data-record-id="'+r.id+'" data-selected="'+(r===selected)+'" aria-current="'+(r===selected)+'" data-status="'+status[0]+'" data-exception="'+exceptional(mode,r)+'" tabindex="'+(cursor===r.id?0:-1)+'" aria-label="'+esc(name+' '+r.id+' '+status[1])+'"><td data-numeric title="'+date+'">'+date.slice(5).replace('-','.')+'</td><td><b title="'+esc(name)+'"><span class="mobile-state" aria-hidden="true">'+glyph[status[0]]+'</span>'+esc(name)+'</b><span class="ref">'+r.id+'</span></td><td data-numeric>'+fmt(amount)+'</td><td data-numeric class="'+(highlight?'accent':'')+'">'+(difference===null?'—':mode==='line'?signed(difference):fmt(difference))+'</td><td>'+stateMark(status)+'</td></tr>';
  }).join('');
  $('[data-role="empty-state"]').hidden=!!rows.length;
  const sum=rows.reduce((a,r)=>a+balanceData(r)[2],0);
  $('#totals').innerHTML='<span>조회 합계 · '+num(rows.length)+'건</span><span>'+track.columns[2]+' <b data-numeric>'+fmt(sum)+'</b> <small>KRW</small></span>';
}
function newDraft() {
  draft={action:'allocate',invoice:'',amount:'',secondInvoice:'',secondAmount:'',split:false,reason:'',allocation:'',student:'',posting:'',bankReceipt:'',actual:selected?.actual?.toString() ?? '',decision:'yes'};
  if(mode==='receipt' && selected?.remaining===0 && reversible().length) draft.action='reverse';
  original={...draft};dirty=false;lastField=null;
}
function reversible() {
  return book.allocations.filter(a=>a.receipt===selected?.id && !a.reverses && !a.reversed);
}
function amountValue(key) {return Number(String(draft[key]).replaceAll(',',''));}
function koreanAmount(n) {
  if (!Number.isSafeInteger(n) || n<=0) return '';
  const groups=[Math.floor(n/100000000),Math.floor(n%100000000/10000),n%10000];
  return groups.map((v,i)=>v?fmt(v)+['억','만',''][i]:'').filter(Boolean).join(' ')+' 원';
}
function selectBox(key,title,options,placeholder='선택하세요') {
  const opts=placeholder? [['',placeholder],...options]:options;
  return '<select data-field="'+key+'" aria-label="'+title+'">'+opts.map(([v,name])=>'<option value="'+esc(v)+'" '+(v===draft[key]?'selected':'')+'>'+esc(name)+'</option>').join('')+'</select>';
}
function field(title,element) {return '<label class="field"><span>'+title+'</span>'+element+'</label>';}
function input(key,title,numeric=false) {
  return field(title,'<input data-field="'+key+'" value="'+esc(draft[key])+'" autocomplete="off" '+(numeric?'inputmode="numeric" placeholder="0"':'maxlength="240" placeholder="근거를 입력하세요"')+'>'+(numeric && mode==='receipt'?'<span class="helper" data-role="'+(key==='amount'?'amount-helper':'second-helper')+'"></span>':''));
}
function dataLine(label,value) {return '<div class="datum"><dt>'+label+'</dt><dd>'+value+'</dd></div>';}
function subject(name,meta,label,amount) {
  return '<div class="block voucher"><div class="subject"><h3>'+esc(name)+'</h3>'+stateMark(state(mode,selected))+'</div><div class="metadata">'+meta+'</div><div class="readout"><span class="label">'+label+'</span><strong data-numeric>'+fmt(amount)+'</strong><span class="unit">KRW</span></div></div>';
}
function gauge(name,label) {return '<svg data-telemetry="'+name+'" viewBox="0 0 400 34" preserveAspectRatio="none" role="img" aria-label="'+label+'"></svg>';}
function receiptPlot(r) {
  return '<figure class="block plot"><div class="plot-title"><b>'+(r.purpose==='settlement'?'정산 대조 현황':'입금 배분 흐름')+'</b><span class="unit">KRW</span></div>'+gauge('allocation-flow','입금액 대비 처리 금액')+'<div class="ends">'+num('0')+num(fmt(r.amount))+'</div><div class="legend"><span><i></i>'+(r.purpose==='settlement'?'대사 완료':'기처리')+'</span><span><i class="new"></i>이번 처리</span><span><i class="rest"></i>잔액</span></div><div class="result"><span>'+(r.purpose==='settlement'?'대사 잔액':'반영 후 미배분')+'</span><strong data-role="live-remaining" data-numeric></strong></div></figure>';
}
function receiptFields(r) {
  const actions=[];
  if(r.remaining) actions.push(['allocate','청구에 배분']);
  if(reversible().length) actions.push(['reverse','배분 정정']);
  if(r.remaining && book.policy.allowCredit) actions.push(['credit','학생 이월']);
  if(r.remaining && book.policy.allowReturn) actions.push(['return','미배분 환급']);
  if(!actions.length || r.purpose==='settlement') return '';
  const eligible=book.invoices.filter(i=>i.provider==='manual' && !i.groupMode && i.amount>i.received);
  const choices=eligible.map(i=>[i.id,i.name+' · '+i.title+' · '+fmt(i.amount-i.received)+'원']);
  let fields='';
  if(draft.action==='allocate') {
    fields='<div class="fields">'+field('배분할 청구',selectBox('invoice','배분할 청구',choices,'청구 선택'))+input('amount','배분액 (원)',true)+'</div>';
    if(draft.split) fields+='<div class="fields">'+field('추가 배분할 청구',selectBox('secondInvoice','추가 배분할 청구',choices.filter(([id])=>id!==draft.invoice),'청구 선택'))+input('secondAmount','추가 배분액 (원)',true)+'</div>';
    fields+='<button class="split" type="button" data-action="add-split">'+(draft.split?'− 추가 배분 취소':'+ 청구 나누어 배분')+'</button>';
  } else if(draft.action==='reverse') fields=field('정정할 배분',selectBox('allocation','정정할 배분',reversible().map(a=>[a.id,a.name+' · '+a.title+' · '+fmt(a.amount)+'원'])));
  else {
    if(draft.action==='credit') fields=field('이월 대상 학생',selectBox('student','이월 대상 학생',book.students.map(s=>[s.id,s.name+' · '+s.id])));
    fields+=input('amount',draft.action==='credit'?'이월액 (원)':'실환급액 (원)',true);
  }
  return '<form class="form" id="edit"><div class="entry-title"><h3>입금 처리</h3>'+selectBox('action','입금 처리',actions,'')+'</div>'+fields+input('reason','처리 근거')+'</form>';
}
function history(r) {
  const entries=[...book.allocations.filter(a=>a.receipt===r.id).map(a=>[a.reverses?'✕ 배분 정정':a.reversed?'✕ 정정된 배분':'● 배분',a.name+' · '+a.title,a.amount,a.reason]),...book.dispositions.filter(d=>d.receipt===r.id).map(d=>[d.kind==='credit'?'학생 이월':'환급','',d.amount,d.reason])];
  if(!entries.length) return '';
  return '<section class="block trace"><h3>처리 내역</h3>'+entries.map(([s,n,v,reason])=>'<p>'+esc(s+' '+n)+' · '+money(v)+'</p><p class="metadata">'+esc(reason)+'</p>').join('')+'</section>';
}
function postings(r) {
  return book.postings.filter(p=>p.amount===r.gross && (p.method===null || (r.channel==='terminal' && p.method==='terminal')) && (!r.cancelKey || p.reference==='refund/'+r.cancelKey) && (!r.orderId || p.invoice===r.orderId) && (!r.paymentKey || p.paymentKey===r.paymentKey));
}
function lineDetail(r) {
  const banks=book.receipts.filter(b=>b.purpose==='settlement' && b.remaining>0);
  let html=subject(r.merchant,esc(r.issuer)+' · '+num(r.reference)+' · '+num(r.tradeDay),'예정 입금액',r.net)+
    '<figure class="block plot"><div class="plot-title"><b>입금 차이 Δ</b><span>실입금액 − 예정 입금액</span></div>'+gauge('delta-spectrum','실입금액의 영점 편차')+'<div class="ends" id="delta-scale"></div><div class="result"><span>영점 대비 차이</span><strong id="delta-value" data-numeric></strong></div></figure>'+
    '<dl class="block">'+dataLine('매출 − 수수료',money(r.gross)+' − '+money(r.fee))+dataLine('입금 예정일',num(r.dueDay))+'</dl>';
  if(r.confirmed) return html+'<dl class="block">'+dataLine('원 청구',num(r.invoice))+dataLine('통장 원거래',num(r.bankReference))+dataLine('실입금액',money(r.actual))+(r.reason?dataLine('매칭 근거',esc(r.reason)):'')+'</dl>';
  const posting = field('원장 거래',selectBox('posting','원장 거래',postings(r).map(p=>[p.reference,p.name+' · '+p.title+' · '+p.invoice]),'원장 거래 선택'));
  const bank = field('가맹점 지급 통장 원본',selectBox('bankReceipt','가맹점 지급 통장 원본',banks.map(b=>[b.id,b.account+' · '+b.reference+' · '+fmt(b.remaining)+'원']),'통장 원거래 선택'));
  return html+'<form class="form paired-form" id="edit"><div class="entry-title"><h3>원장·정산·통장 대조</h3></div>'+
    posting+bank+input('actual','실입금액 (원)',true)+input('reason','매칭 근거')+'</form>';
}
function refundData(r) {
  const s=r.snapshot,b=s.basis;
  const paid=s.target?.amount ?? s.received, prior=s.priorTargetRefund ?? s.refunded;
  const limit=b?Math.max(0,Math.floor(b.paid*b.numerator/b.denominator)-b.previousRefunded):null;
  return {paid,prior,limit};
}
function refundDetail(r) {
  const {paid,prior,limit}=refundData(r), s=r.snapshot,b=s.basis;
  const excess=limit===null?null:r.payment.amount-limit;
  const summary=excess===null?'산정 자료 없음':excess>0?'기준 초과 '+signed(excess)+'원':excess===0?'기준액과 일치':'기준 이내';
  const rail='<div class="rail"><'+(r.allowed===null?'b':'span')+'>결재 심사</'+(r.allowed===null?'b':'span')+'><i></i><'+(r.state==='approved'?'b':'span')+'>승인 · 실행 대기</'+(r.state==='approved'?'b':'span')+'><i></i><span>환불 완료</span></div>';
  let html=subject(r.name,esc(r.title)+' · '+num(r.invoice),'환불 신청액',r.payment.amount)+
    '<figure class="block plot"><div class="plot-title"><b>반환 기준 대조</b><span>학원법 시행령 제18조</span></div>'+gauge('refund-gauge','실납부 대비 기환불, 신청액 및 산정 기준')+'<div class="ends">'+num('0')+num(fmt(paid))+'</div><div class="legend"><span><i></i>기환불</span><span><i class="new"></i>이번 신청</span>'+(b?'<span>│ 반환 기준</span>':'')+'</div><div class="result"><span>'+summary+'</span><strong data-numeric>'+(limit===null?'—':fmt(limit)+'원')+'</strong></div></figure>'+
    '<dl class="block">'+dataLine('실납부 / 기환불',money(paid)+' / '+money(prior))+(b?dataLine('경과 시간 · 반환 비율',num(b.elapsedMinutes)+'분 · '+num(b.numerator+'/'+b.denominator)): '')+dataLine('신청 근거',esc(r.payment.reason))+dataLine('결재 담당',esc(byId(book.operators,r.approver)?.name ?? r.approver))+(r.decisionReason?dataLine('결재 사유',esc(r.decisionReason)):'')+'</dl>';
  if(['complete','rejected'].includes(state(mode,r)[0])) return html;
  return html+'<form class="form paired-form" id="edit">'+rail+(r.allowed?'':field('결재 결과',selectBox('decision','결재 결과',[['yes','승인'],['no','반려']],''))+input('reason','결재 사유'))+'</form>';
}
function detail() {
  inspector.dataset.recordId=selected?.id || ''; inspector.dataset.empty=String(!selected);
  $('#ins-id').textContent=selected?.id || '—';
  let html='<p class="empty-ins">대조할 전표가 없습니다.</p>';
  if(selected) {
    const r=selected;
    if(mode==='line') html=lineDetail(r);
    else if(mode==='request') html=refundDetail(r);
    else {
      html=subject(r.payer,num(r.day)+' · '+esc(r.account)+' · '+num(r.reference),'통장 입금액',r.amount)+receiptPlot(r);
      if(r.purpose==='settlement') html+='<section class="block trace"><h3>가맹점 지급 원거래</h3>'+book.lines.filter(l=>l.bankReceipt===r.id).map(l=>'<p>'+num(l.id)+' · '+money(l.actual)+' · '+state('line',l)[1]+'</p>').join('')+'<button type="button" data-queue="line">정산 대조 열기 ↗</button></section>';
      else html+=receiptFields(r)+history(r);
    }
  }
  $('#detail').innerHTML=html;
  $('.command').hidden=!$('#edit') && !message;
  live();
}

const xPos=(v,total)=>2+396*Math.max(0,Math.min(1,v/Math.max(1,total)));
const stroke=(x1,y1,x2,y2,color='var(--sub)',dash='')=>'<line x1="'+x1+'" y1="'+y1+'" x2="'+x2+'" y2="'+y2+'" stroke="'+color+'" stroke-dasharray="'+dash+'"/>';
function segment(from,to,total,y,h,fill,outline='',dash='') {
  const x=xPos(from,total),w=xPos(to,total)-x;
  return w>0?'<rect x="'+x+'" y="'+y+'" width="'+w+'" height="'+h+'" fill="'+fill+'" stroke="'+(outline||'none')+'" stroke-dasharray="'+dash+'"/>':'';
}
function ticks(n=20) {
  return Array.from({length:n+1},(_,i)=>stroke(xPos(i,n),25,xPos(i,n),i%5?28:32)).join('');
}
function allocationPreview(r) {
  const previous=r.amount-r.remaining;
  if(draft.action==='reverse'){
    const a=byId(reversible(),draft.allocation);
    return {used:previous-(a?.amount||0),first:0,second:0,after:r.remaining+(a?.amount||0)};
  }
  const first=amountValue('amount')||0,second=draft.split ? amountValue('secondAmount')||0 : 0;
  return {used:previous,first,second,after:r.remaining-first-second};
}
function drawReceipt(r) {
  const {used,first,second,after}=allocationPreview(r);
  const svg=$('[data-telemetry="allocation-flow"]');
  let drawing=segment(0,used,r.amount,8,13,'var(--ink)')+
    segment(used,used+first,r.amount,8,13,'var(--signal)')+
    segment(used+first,used+first+second,r.amount,8,13,'none','var(--signal)')+
    segment(used+first+second,r.amount,r.amount,8,13,'none','var(--sub)','3 3');
  if(after<0) drawing=segment(0,r.amount,r.amount,8,13,'none','var(--signal)')+Array.from({length:49},(_,i)=>stroke(3+i*8,21,10+i*8,8,'var(--signal)')).join('');
  svg.innerHTML=drawing+ticks();
  svg.setAttribute('aria-label','기처리 '+fmt(used)+'원, 1차 '+fmt(first)+'원, 2차 '+fmt(second)+'원, 잔액 '+fmt(after)+'원');
  $('[data-role="live-remaining"]').textContent=fmt(after)+'원';
  const labels=$('.plot .legend');
  if(r.purpose!=='settlement' && draft.action==='allocate') labels.innerHTML='<span><i></i>기배분</span><span><i class="new"></i>1차 배분</span>'+(draft.split?'<span><i class="second"></i>2차 배분</span>':'')+'<span><i class="rest"></i>미배분</span>';
  for(const [key,selector] of [['amount','amount-helper'],['secondAmount','second-helper']]){
    const helper=$('[data-role="'+selector+'"]'); if(helper) helper.textContent=koreanAmount(amountValue(key));
  }
}
function drawLine(r) {
  const actual=draft.actual.trim()!=='' && validNumber('actual')?amountValue('actual'):null;
  const delta=actual===null?null:actual-r.net;
  const deltas=book.lines.filter(l=>l.actual!==null).map(l=>Math.abs(l.actual-l.net));
  const range=Math.max(1000,Math.ceil(Math.max(...deltas,Math.abs(delta||0))/1000)*1000);
  const pos=200+196*(delta||0)/range;
  let drawing=stroke(4,18,396,18,'var(--sub)')+stroke(200,1,200,33,'var(--ink)');
  for(let i=0;i<=8;i++) drawing+=stroke(4+i*49,16,4+i*49,22);
  if(delta!==null) drawing+=stroke(200,10,pos,10,'var(--signal)')+stroke(pos,8,pos,20,'var(--signal)')+'<rect x="'+(pos-3)+'" y="7" width="6" height="6" fill="var(--signal)"/>';
  const svg=$('[data-telemetry="delta-spectrum"]');
  svg.innerHTML=drawing;svg.setAttribute('aria-label',delta===null?'실입금 미확인':'입금 차이 '+signed(delta)+'원');
  $('#delta-scale').innerHTML=num(signed(-range))+num(0)+num(signed(range));
  $('#delta-value').textContent=delta===null?'미확인':signed(delta)+'원';
}
function drawRefund(r) {
  const {paid,prior,limit}=refundData(r),end=prior+r.payment.amount,total=Math.max(paid,end);
  const marker=xPos(prior+(limit||0),total);
  const svg=$('[data-telemetry="refund-gauge"]');
  svg.innerHTML=segment(0,paid,total,10,12,'none','var(--sub)')+segment(0,prior,total,10,12,'var(--ink)')+
    segment(prior,end,total,12,8,'var(--signal)')+ticks()+
    (limit===null?'':stroke(marker,2,marker,25,'var(--ink)')+'<path d="M '+(marker-4)+' 1 h 8 l -4 5 z" fill="var(--ink)"/>');
  $('.plot .ends').innerHTML=num(0)+num(fmt(total));
  svg.setAttribute('aria-label','실납부 '+fmt(paid)+'원, 기환불 '+fmt(prior)+'원, 이번 신청 '+fmt(r.payment.amount)+'원, 산정 기준액 '+(limit===null?'없음':fmt(limit)+'원'));
}

function validNumber(k) {
  const raw=String(draft[k]);
  return /^(?:\d+|\d{1,3}(?:,\d{3})+)$/.test(raw) && Number.isSafeInteger(amountValue(k));
}
function receiptValidation(r) {
  const action=draft.action;
  if(action==='reverse') {
    if(!draft.allocation) return '정정할 배분을 선택하세요.';
  } else {
    if(draft.amount && !validNumber('amount') || draft.split && draft.secondAmount && !validNumber('secondAmount')) return '금액을 원 단위 정수로 입력하세요.';
    if(allocationPreview(r).after<0) return '배분 가능 잔액을 초과했습니다.';
    if(action==='allocate' && !draft.invoice) return '배분할 청구를 선택하세요.';
    if(action==='credit' && !draft.student) return '이월 대상 학생을 선택하세요.';
    if(amountValue('amount')<=0) return '처리할 금액을 입력하세요.';
    if(action==='allocate'){
      if(draft.split && (!draft.secondInvoice || amountValue('secondAmount')<=0)) return '추가 배분할 청구와 금액을 입력하세요.';
      for(const [id,value] of [[draft.invoice,amountValue('amount')],[draft.secondInvoice,amountValue('secondAmount')]]){
        if(!id) continue;
        const bill=invoice(id);
        if(value>bill.amount-bill.received) return '선택한 청구의 미수액을 초과했습니다.';
      }
    }
  }
  return draft.reason.trim()?'':'처리 근거를 입력하세요.';
}
function validation() {
  const r=selected;
  if(mode==='receipt') return receiptValidation(r);
  if(mode==='line'){
    if(!draft.posting) return postings(r).length?'원장 거래를 선택하세요.':'일치하는 원장 거래가 없습니다.';
    if(!draft.bankReceipt) return '가맹점 지급 통장 원본을 선택하세요.';
    if(!validNumber('actual') || amountValue('actual')<=0) return '실입금액을 원 단위로 입력하세요.';
    if(amountValue('actual')>byId(book.receipts,draft.bankReceipt).remaining) return '통장 원거래 대사 잔액을 초과했습니다.';
    return draft.reason.trim()?'':'매칭 근거를 입력하세요.';
  }
  if(r.approver!==book.actor) return '지정된 결재 담당자가 처리할 수 있습니다.';
  if(r.allowed===true || draft.decision==='yes'){
    const {paid,prior,limit}=refundData(r);
    if(r.payment.amount>paid-prior || r.payment.amount>invoice(r.invoice).received-invoice(r.invoice).refunded) return '순납부액을 초과한 신청입니다.';
    if(limit!==null && r.payment.amount>limit) return '산정 기준액을 초과한 신청입니다.';
  }
  if(r.allowed) return '';
  return draft.reason.trim()?'':'결재 사유를 입력하세요.';
}
function live() {
  if(!selected) return;
  if(mode==='receipt') drawReceipt(selected);
  else if(mode==='line') drawLine(selected);
  else drawRefund(selected);
  const button=$('[data-action="submit-command"]'), alert=$('.command [role="alert"]'),status=$('.command [role="status"]');
  button.hidden=!$('#edit');
  alert.hidden=true;status.textContent=message;
  if(button.hidden) return;
  const problem=validation();
  const isError=/초과|정수/.test(problem);
  alert.hidden=!isError;alert.textContent=isError?'◈ '+problem:'';
  status.textContent=message || (isError?'':problem || (selected.allowed?'승인된 신청액을 환불합니다.':'입력한 내용으로 저장할 수 있습니다.'));
  const text=mode==='receipt'?({allocate:'배분 확정',reverse:'배분 정정',credit:'학생 이월 확정',return:'실환급 기록'})[draft.action]:mode==='line'?'입금 대조 저장':selected.allowed?'승인된 환불 실행':'결재 결과 저장';
  button.disabled=busy || !!problem;button.innerHTML=(busy?'저장 중':text)+'<span aria-hidden="true">↵</span>';
}
function applyReceipt(r) {
  const n=amountValue('amount'),reason=draft.reason.trim();
  if(draft.action==='return' || draft.action==='credit'){
    book.dispositions.push({receipt:r.id,kind:draft.action,student:draft.student,day,amount:n,reason});
    r.remaining-=n;return;
  }
  function post(id,value,reverses=null) {
    const bill=invoice(id);bill.received+=value;r.remaining-=value;
    book.allocations.push({id:'ALLOC-'+String(book.allocations.length+1).padStart(3,'0'),receipt:r.id,invoice:id,title:bill.title,name:bill.name,day,amount:value,reason,reverses,reversed:false});
  }
  if(draft.action==='reverse'){
    const a=byId(reversible(),draft.allocation);
    a.reversed=true;post(a.invoice,-a.amount,a.id);return;
  }
  post(draft.invoice,n);
  if(draft.split) post(draft.secondInvoice,amountValue('secondAmount'));
}
function applyCommand() {
  const r=selected;
  if(mode==='receipt') {applyReceipt(r);return '저장했습니다. 미배분 '+fmt(r.remaining)+'원';}
  if(mode==='line'){
    const bank=byId(book.receipts,draft.bankReceipt), p=postings(r).find(p=>p.reference===draft.posting);
    Object.assign(r,{actual:amountValue('actual'),invoice:p.invoice,entry:p.reference,bankReceipt:bank.id,day:bank.day,bankReference:bank.reference,reason:draft.reason.trim()});
    r.confirmed=r.actual===r.net;
    if(r.confirmed) bank.remaining-=r.actual;
    return r.confirmed?'입금 대조를 완료했습니다.':'입금 차이를 기록했습니다.';
  }
  if(r.allowed===true){
    invoice(r.invoice).refunded+=r.payment.amount;r.state='done';
    return '승인된 환불을 실행했습니다.';
  }
  r.allowed=draft.decision==='yes';r.state=r.allowed?'approved':null;r.decisionReason=draft.reason.trim();r.decidedBy=book.actor;
  return r.allowed?'결재 결과를 저장했습니다. 환불 실행 대기 중입니다.':'반려 결과를 저장했습니다.';
}
async function submit(event) {
  event.preventDefault();
  if(busy || composing || modal.open || !selected || validation()) return;
  busy=true;live();
  $('#edit').inert=true;
  await new Promise(resolve=>setTimeout(resolve,180));
  message=applyCommand();busy=false;
  const rows=records();
  if(!rows.includes(selected)) selected=rows[0] || null;
  cursor=selected?.id || '';newDraft();header();ledger();detail();
}
function showRecord(row,scroll=false) {
  selected=row;cursor=row?.id || '';message='';newDraft();ledger();detail();
  $('.ins-scroll').scrollTop=0;
  if(scroll && matchMedia('(max-width:850px)').matches) inspector.scrollIntoView({block:'start'});
}
function guarded(move) {
  if(busy || modal.open) return;
  if(!dirty){move();return;}
  pendingMove=move;modal.showModal();$('#stay').focus();
}
function closeGuard(discard) {
  const move=pendingMove;pendingMove=null;modal.close();
  if(discard){dirty=false;move?.();}
  else (lastField?.isConnected?lastField:$('#edit [data-field]'))?.focus();
}
function changeTrack(k,ex=false) {
  if(k===mode && !ex) return;
  guarded(()=>{
    mode=k;exceptions=ex;query='';search.value='';
    header();showRecord(records()[0] || null);
    $('.table-scroll').scrollTop=0;
  });
}
function setFilter(nextQuery,nextExceptions) {
  if(busy || modal.open){search.value=query;return;}
  const nextRows=records(nextQuery,nextExceptions),same=nextRows.includes(selected);
  const change=()=>{
    query=nextQuery;search.value=query;exceptions=nextExceptions;
    if(!same) showRecord(nextRows[0] || null);
    else {cursor=selected.id;ledger();}
  };
  if(!same && dirty){search.value=query;guarded(change);}
  else change();
}
function selectRecord(r,scroll=true) {
  if(!r) return;
  if(r===selected){if(scroll && matchMedia('(max-width:850px)').matches) inspector.scrollIntoView({block:'start'});return;}
  guarded(()=>{showRecord(r,scroll);if(!matchMedia('(max-width:850px)').matches) focusRow();});
}
function focusRow() {
  const row=$('tbody [data-record-id="'+cursor+'"]');
  if(row){row.tabIndex=0;row.focus({preventScroll:true});row.scrollIntoView({block:'nearest'});}
}
function moveCursor(step) {
  const rows=records();if(!rows.length) return;
  const i=rows.findIndex(r=>r.id===cursor);
  cursor=rows[Math.max(0,Math.min(rows.length-1,i+step))].id;
  $('tbody [tabindex="0"]')?.setAttribute('tabindex','-1');focusRow();
}
function toggleTheme(){const root=document.documentElement;root.dataset.theme=root.dataset.theme==='dark'?'light':'dark';}
function toggleSignal(){const root=document.documentElement;root.dataset.signal=root.dataset.signal==='blue'?'vermilion':'blue';}
function updateField(target) {
  const k=target.dataset.field;if(!k || busy) return;
  const value=target.value;
  if(draft[k]===value) return;
  draft[k]=value;message='';
  if(k==='action'){
    Object.assign(draft,{split:false,invoice:'',secondInvoice:'',amount:'',secondAmount:'',allocation:'',student:''});
  }
  if(k==='invoice' && draft.invoice===draft.secondInvoice) draft.secondInvoice='';
  dirty=Object.keys(draft).some(key=>draft[key]!==original[key]);
  if(k==='action' || k==='invoice' && draft.split){detail();$('[data-field="'+k+'"]').focus();}
  else live();
}

$('#academy').textContent=book.meta.academy;
$('#period').textContent=book.meta.period.replace('-',' / ');
$('#as-of').textContent=book.meta.asOf;
$('#operator').textContent='담당자 · '+book.meta.actor;
$('#theme').onclick=toggleTheme;$('#signal').onclick=toggleSignal;
$('#stay').onclick=()=>closeGuard(false);$('#leave').onclick=()=>closeGuard(true);
modal.addEventListener('cancel',e=>{e.preventDefault();closeGuard(false);});
document.addEventListener('click',e=>{
  const tab=e.target.closest('[data-mode]'),queue=e.target.closest('[data-queue]'),row=e.target.closest('tbody tr'),action=e.target.closest('[data-action]')?.dataset.action;
  if(tab) changeTrack(tab.dataset.mode);
  else if(queue) changeTrack(queue.dataset.queue,true);
  else if(row) selectRecord(byId(tracks[mode].rows,row.dataset.recordId));
  else if(action==='filter-exception') setFilter(query,!exceptions);
  else if(action==='add-split' && !busy){
    draft.split=!draft.split;draft.secondInvoice='';draft.secondAmount='';message='';
    dirty=Object.keys(draft).some(k=>draft[k]!==original[k]);detail();
    $(draft.split?'[data-field="secondInvoice"]':'[data-action="add-split"]').focus();
  }
});
document.addEventListener('submit',submit);
document.addEventListener('focusin',e=>{if(e.target.matches('[data-field]')) lastField=e.target;});
document.addEventListener('input',e=>{
  if(e.target===search){if(!composing && !e.isComposing) setFilter(search.value,exceptions);}
  else updateField(e.target);
});
document.addEventListener('change',e=>updateField(e.target));
document.addEventListener('compositionstart',()=>{composing=true;});
document.addEventListener('compositionend',e=>{composing=false;if(e.target===search) setFilter(search.value,exceptions);});
document.addEventListener('keydown',e=>{
  if(composing || e.isComposing || e.keyCode===229){if(e.key==='Enter')e.preventDefault();return;}
  if(modal.open || busy || e.ctrlKey || e.altKey || e.metaKey) return;
  if(e.key==='Escape'){
    e.preventDefault();
    if(e.target===search && query) setFilter('',exceptions);
    if(!modal.open) focusRow();
    return;
  }
  if(e.target===search && e.key==='Enter'){
    e.preventDefault();selectRecord(records()[0],false);if(!modal.open)focusRow();return;
  }
  if(e.target.matches('input,select,textarea,[contenteditable=true]')) return;
  const key=e.key.toLowerCase();
  if(key==='/' || ['j','k','arrowdown','arrowup'].includes(key)) e.preventDefault();
  if(key==='/'){search.focus();search.select();}
  else if(['1','2','3'].includes(key)) changeTrack(Object.keys(tracks)[Number(key)-1]);
  else if(key==='j' || key==='arrowdown') moveCursor(1);
  else if(key==='k' || key==='arrowup') moveCursor(-1);
  else if(key==='enter' && e.target.closest('tbody tr')) {e.preventDefault();selectRecord(byId(tracks[mode].rows,cursor));}
  else if(key==='i') toggleTheme();
  else if(key==='c') toggleSignal();
});
header();showRecord(selected);
