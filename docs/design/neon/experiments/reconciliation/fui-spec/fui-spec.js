(() => {
'use strict';

let db = structuredClone(window.RECONCILE_SEED);
const $ = (selector, scope = document) => scope.querySelector(selector);
const $$ = (selector, scope = document) => Array.from(scope.querySelectorAll(selector));
const root = document.documentElement;
const inspector = $('[data-role="inspector"]');
const palette = $('[data-role="command-palette"]');
const guard = $('#guard');
const invoiceDialog = $('#invoice-detail');
const search = $('[data-role="search-input"]');
const money = new Intl.NumberFormat('ko-KR');
const fmt = value => money.format(value);
const signed = value => value < 0 ? `−${fmt(-value)}` : value > 0 ? `+${fmt(value)}` : '0';
const html = value => String(value ?? '').replace(/[&<>"']/g, ch => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'})[ch]);
const num = value => `<span data-numeric>${html(value)}</span>`;
const sum = (rows, read) => rows.reduce((total, row) => total + read(row), 0);
const tracks = {
  receipt: {rows:db.receipts, serial:'01', index:'RECEIPT', title:'입금 배분'},
  line: {rows:db.lines, serial:'02', index:'SETTLEMENT', title:'정산 대조'},
  request: {rows:db.requests, serial:'03', index:'REFUND', title:'환불 결재'}
};
const ADAPTIVE_THRESHOLD = 16;
const SEQ_PAGE_SIZE = 8;
const state = {
  mode:'receipt', id:'', query:'', dayFilter:'', exceptions:false, sort:'', direction:1,
  scale:'seed', seqView:'queue', seqPage:{receipt:0, line:0, request:0},
  checked:new Set(), draft:null, dirty:false, saving:false
};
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
const isException = (r,mode) => status(r,mode) === 'action';
const actor = db.operators.find(op => op.id === db.actor).name;
const formatter = new Intl.DateTimeFormat('en-GB', {timeZone:'Asia/Seoul', hour:'2-digit', minute:'2-digit', second:'2-digit', hourCycle:'h23'});
const kstDate = new Intl.DateTimeFormat('sv-SE',{timeZone:'Asia/Seoul',year:'numeric',month:'2-digit',day:'2-digit'});
const slots = [
  ['04:00','05:44','dawn',1,'새벽 마감 전'],
  ['05:45','06:29','dawn',1,'이른 개원 준비'],
  ['06:30','07:44','dawn',1,'개원 준비'],
  ['07:45','10:59','morning',1,'오전 개원 · 수납'],
  ['11:00','14:29','noon',2,'정오 수납 · 점검'],
  ['14:30','16:59','golden',3,'16:00 은행 마감 임박'],
  ['17:00','18:09','golden',3,'정산 대조 마감'],
  ['18:10','18:39','dusk',3,'일일 정산 마감'],
  ['18:40','20:59','dusk',4,'야간 환불·결재 마감'],
  ['21:00','03:59','night',4,'심야 자동 마감']
];
const pad = value => String(value).padStart(2,'0');
const slotLabel = slot => pad(slot[3])+' '+slot[4];
const signals = {vermilion:'버밀리온',blue:'블루',rose:'로즈'};
let pinned = null;
function orbitPoint(t) {
  const s = 1-t;
  return {x:340+680*t, y:89*s*s-128*s*t+85*t*t};
}
function drawMilestones(stage) {
  const schedule = [[9,'개원'],[12,'정오'],[16,'마감'],[21,'결산']];
  $('#milestones').innerHTML = schedule.map(([hour,label],i) => {
    const {x,y} = orbitPoint(hour/24);
    const dy = i === 3 ? 10 : i%2 === 0 ? 18 : 29;
    const active = stage === i+1;
    return `<g class="milestone" transform="translate(${x} ${y})">
      <path d="M0 0 l${-dy} ${dy} h-11"/><circle r="${active ? 4.5 : 2}"/>
      <text x="${-dy-15}" y="${dy+3}" text-anchor="end">P${i+1}</text>
      <text class="point-label" x="${-dy-15}" y="${dy+16}" text-anchor="end">${pad(hour)}:00 ${label}</text></g>`;
  }).join('');
}
function updateClock() {
  const live = formatter.format(new Date());
  const liveBand = slots.findLastIndex(([start]) => live >= start);
  const band = pinned ?? (liveBand < 0 ? slots.length-1 : liveBand);
  const slot = slots[band];
  const time = pinned == null ? live : slot[0]+':00';
  $('#clock').textContent = time;
  const [h,m,s] = time.split(':').map(Number);
  const dayRatio = (h+m/60+s/3600)/24;
  const {x,y} = orbitPoint(dayRatio);
  $('#orb').setAttribute('cx',x);
  $('#orb').setAttribute('cy',y);
  $('#mobile-orb')?.style.setProperty('left',`${(dayRatio*100).toFixed(2)}%`);
  $('.preview').hidden = pinned == null;
  const bandId = pad(band+1);
  if (root.dataset.todBand === bandId && $('#slot').textContent) return;
  root.dataset.tod = slot[2];
  root.dataset.todBand = bandId;
  $('#band').textContent = `KST · ${bandId}/10`;
  $('#slot').textContent = slotLabel(slot);
  $('.steps').innerHTML = slots.map((_,i) => `<i class="${i === band ? 'active' : ''}"></i>`).join('');
  drawMilestones(slot[3]);
  $('[data-role="kst-sky"]').setAttribute('aria-label',slotLabel(slot)+' · KST 시간대 미리보기');
}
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

function mulberry32(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6D2B79F5) >>> 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
function buildBulkDataset() {
  const data = structuredClone(window.RECONCILE_SEED);
  const rand = mulberry32(20261203);
  const pick = list => list[Math.floor(rand() * list.length)];
  const surnames = ['김','이','박','최','정','강','조','윤','장','임','한','오','서','신','권','황','안','송','전','홍'];
  const given = ['민준','서연','도윤','지우','하은','시우','지호','예은','주원','수빈','현우','채원','우진','지민','건우','소윤','준혁','유진','성민','하린'];
  const courses = ['12월 고등 수학','12월 영어 정규','12월 물리 심화','12월 중등 국어','겨울특강 수학','12월 화학 특강','12월 수리 논술','12월 독해 집중','12월 영문법 S1','12월 미적분 정규'];
  const accounts = ['신한-014','우리-009','국민-021'];
  const banks = ['NH','KB','WR','HN','SH','IBK'];
  const rushDays = ['2026-12-01','2026-12-01','2026-12-02','2026-12-02','2026-12-02','2026-12-03','2026-12-03','2026-12-04','2026-12-05','2026-12-06','2026-12-07','2026-12-08','2026-12-09','2026-12-10','2026-12-11','2026-12-12'];
  const prevDate = (iso, deltaDays) => new Date(Date.parse(iso) - deltaDays * 86400000).toISOString().slice(0,10);
  const issuers = ['현대카드','신한카드','삼성카드','KB국민','우리카드','비씨카드','하나카드','롯데카드','NH농협'];
  const feeRates = {pg:0.03, terminal:0.02};
  let nextInv = 301;
  const openRcvSlots = new Set([15,24,33,42,51,60,69,78,87,96,105,114,123,132,141,150,159,165,171]);

  for (let idx = 13; idx <= 180; idx++) {
    const id = `RCV-2612-${String(idx).padStart(3,'0')}`;
    const isBatch = idx > 172;
    const dayStr = rushDays[(idx * 7 + Math.floor(rand()*3)) % rushDays.length];
    const studentName = surnames[idx % surnames.length] + given[(idx * 3 + Math.floor(rand()*4)) % given.length];
    const courseTitle = pick(courses);
    if (isBatch) {
      const pg = idx % 2 === 1;
      const batchDays = ['2026-12-01','2026-12-01','2026-12-02','2026-12-02','2026-12-03','2026-12-04','2026-12-05','2026-12-06'];
      const bDay = batchDays[idx - 173];
      const amt = (1200 + Math.floor(rand()*13) * 100) * 1000;
      const openBatch = idx <= 176 ? 850000 : 0;
      data.receipts.push({
        id, purpose:'settlement', account:'기업-002',
        reference:`${pg ? 'PG' : 'KIS'}-SET-${bDay.replace(/-/g,'').slice(2)}-${String(idx-170).padStart(2,'0')}`,
        payer:`${pg ? '토스페이먼츠' : 'KIS단말'} 정산`, day:bDay, amount:amt, remaining:openBatch
      });
      continue;
    }
    const amt = (26 + Math.floor(rand()*38)) * 10000;
    const isExc = openRcvSlots.has(idx);
    const invId = `INV-2612-${nextInv++}`;
    const payerName = rand() < 0.3 ? `${studentName}(모)` : rand() < 0.25 ? `${studentName}(부)` : studentName;
    const partial = isExc && idx % 2 === 0;
    const paidPart = partial ? Math.floor(amt / 20000) * 10000 : isExc ? 0 : amt;
    const rem = amt - paidPart;
    const ref = `${pick(banks)}-${dayStr.replace(/-/g,'').slice(2)}-${String(1000 + idx * 37).slice(-4)}`;
    data.receipts.push({
      id, purpose:'tuition', account:pick(accounts), reference:ref,
      payer:payerName, day:dayStr, amount:amt, remaining:rem
    });
    data.invoices.push({
      id:invId, title:courseTitle, student:`S-${String(200 + idx)}`, name:studentName,
      amount:amt, received:paidPart, refunded:0, provider:'manual', groupMode:null, items:[], tuition:true
    });
    if (paidPart > 0) {
      data.allocations.push({
        id:`ALLOC-${String(data.allocations.length + 1).padStart(3,'0')}`,
        receipt:id, invoice:invId, title:courseTitle, name:studentName,
        day:dayStr, amount:paidPart, reason:rem ? '1차 분할 수납 확인' : '수강료 완납 배분',
        reverses:null, reversed:false
      });
    }
  }

  const diffOffsets = [-3200,-2400,-1800,-1200,500,800,1200,1600];
  const lineExcIdx = new Set([14,27,41,54,68,81,95,109]);
  const linePendIdx = new Set([19,29,39,49,59,69,79,89,99,105,113,118]);
  let excCursor = 0;

  for (let idx = 11; idx <= 120; idx++) {
    const id = `STL-2612-${String(idx).padStart(3,'0')}`;
    const channel = idx % 3 === 0 ? 'terminal' : 'pg';
    const merchant = channel === 'pg' ? '토스페이먼츠' : 'KIS단말';
    const issuer = issuers[idx % issuers.length];
    const lag = 1 + (idx % 4);
    const dueStr = rushDays[(idx * 5) % rushDays.length];
    const tradeStr = prevDate(dueStr, lag);
    const gross = (24 + Math.floor(rand()*42)) * 10000;
    const fee = Math.round(gross * feeRates[channel] / 100) * 100;
    const net = gross - fee;
    const invId = `INV-2612-${nextInv++}`;
    const studentName = surnames[(idx + 4) % surnames.length] + given[(idx * 5) % given.length];
    const courseTitle = pick(courses);
    data.invoices.push({
      id:invId, title:courseTitle, student:`S-${String(400 + idx)}`, name:studentName,
      amount:gross, received:gross, refunded:0, provider:channel === 'pg' ? 'toss-test' : 'manual',
      groupMode:null, items:[], tuition:true
    });
    const ref = channel === 'pg' ? `TOSS-${885000 + idx}` : `KIS-${331000 + idx}`;
    const isExc = lineExcIdx.has(idx);
    const isPend = !isExc && linePendIdx.has(idx);
    if (isPend) {
      data.postings.push({
        invoice:invId, reference:`pay/${tradeStr.replace(/-/g,'')}-${String(idx).padStart(3,'0')}`,
        title:courseTitle, name:studentName, day:tradeStr, amount:gross, merchant,
        method:channel === 'terminal' ? 'terminal' : null, evidence:ref,
        paymentKey:channel === 'pg' ? `tpay_${tradeStr.slice(2).replace(/-/g,'')}_${idx}` : null
      });
      data.lines.push({
        id, channel, merchant, issuer, reference:ref,
        orderId:channel === 'pg' ? invId : null,
        paymentKey:channel === 'pg' ? `tpay_${tradeStr.slice(2).replace(/-/g,'')}_${idx}` : null,
        cancelKey:null, tradeDay:tradeStr, dueDay:dueStr, gross, fee, net,
        actual:null, day:null, confirmed:null, invoice:null, bankReceipt:null, bankReference:null
      });
    } else if (isExc) {
      const dAmt = diffOffsets[excCursor++ % diffOffsets.length];
      data.lines.push({
        id, channel, merchant, issuer, reference:ref,
        orderId:channel === 'pg' ? invId : null,
        paymentKey:channel === 'pg' ? `tpay_${tradeStr.slice(2).replace(/-/g,'')}_${idx}` : null,
        cancelKey:null, tradeDay:tradeStr, dueDay:dueStr, gross, fee, net,
        actual:net + dAmt, day:dueStr, confirmed:false, invoice:invId,
        bankReceipt:null, bankReference:`ERR-${ref}`
      });
    } else {
      const bankIdx = 173 + (idx % 8);
      const bankRcv = data.receipts.find(r => r.id === `RCV-2612-${String(bankIdx).padStart(3,'0')}`) ?? data.receipts[10];
      data.lines.push({
        id, channel, merchant, issuer, reference:ref,
        orderId:channel === 'pg' ? invId : null,
        paymentKey:channel === 'pg' ? `tpay_${tradeStr.slice(2).replace(/-/g,'')}_${idx}` : null,
        cancelKey:null, tradeDay:tradeStr, dueDay:dueStr, gross, fee, net,
        actual:net, day:dueStr, confirmed:true, invoice:invId,
        bankReceipt:bankRcv.id, bankReference:bankRcv.reference
      });
    }
  }

  for (let idx = 7; idx <= 20; idx++) {
    const id = `REF-2612-${String(idx).padStart(3,'0')}`;
    const invId = `INV-2612-${nextInv++}`;
    const dayStr = rushDays[(idx * 3) % rushDays.length];
    const studentName = surnames[(idx + 9) % surnames.length] + given[(idx * 2) % given.length];
    const courseTitle = pick(courses);
    const paid = (27 + (idx % 10) * 3) * 10000;
    const overHalf = idx === 16;
    const frac = idx === 8 || idx === 12 ? [1,1] : overHalf ? [0,1] : [2,3];
    const limit = Math.floor(paid * frac[0] / frac[1]);
    const excess = (idx === 9 || idx === 14) ? 15000 : 0;
    const reqAmt = overHalf ? Math.floor(paid * 0.25) : Math.max(60000, limit + excess);
    const isAction = [7,9,14,19].includes(idx);
    const isPending = [11,17].includes(idx);
    const isRejected = idx === 16;
    const refundedAfter = (!isAction && !isPending && !isRejected) ? reqAmt : 0;
    data.invoices.push({
      id:invId, title:courseTitle, student:`S-${String(600 + idx)}`, name:studentName,
      amount:paid, received:paid, refunded:refundedAfter, provider:'toss-test', groupMode:null, items:[], tuition:true
    });
    data.requests.push({
      id, day:dayStr, invoice:invId, title:courseTitle, name:studentName,
      approver:'OP-01', owner:'OP-03',
      payment:{
        kind:'refund', amount:reqAmt,
        reason:excess ? `기준 초과 배려 환불 요청 (+${fmt(excess)}원)` : '수강 시간표 조정에 따른 철회'
      },
      snapshot:{
        received:paid, refunded:0, title:courseTitle,
        tuition:{startsOn:'2026-12-01',endsOn:'2026-12-31',totalMinutes:900,baseAmount:paid,discount:0,discountReason:''},
        basis:{rule:'classroom-withdrawal-v1',causeDay:dayStr,started:frac[0]!==1,elapsedMinutes:frac[0]===1?0:overHalf?520:210,previousRefunded:0,paid,numerator:frac[0],denominator:frac[1]},
        target:null, priorTargetRefund:null,
        course:{id:`CRS-B-${idx}`,name:courseTitle,startsOn:'2026-12-01',source:'학원 A'},
        targetTitle:null
      },
      allowed:isAction ? null : isRejected ? false : true,
      decisionReason:isAction ? null : isRejected ? '수업 1/2 경과로 반환 기준 미충족' : '증빙 및 기준 적정 승인',
      decidedBy:isAction ? null : 'OP-01',
      state:isAction || isRejected ? null : isPending ? 'approved' : 'done'
    });
  }
  return data;
}
function loadDataset(scale) {
  state.scale = scale;
  db = scale === 'bulk' ? buildBulkDataset() : structuredClone(window.RECONCILE_SEED);
  tracks.receipt.rows = db.receipts;
  tracks.line.rows = db.lines;
  tracks.request.rows = db.requests;
  logs.clear();
  loadHistory();
  state.checked.clear();
  state.id = '';
  state.draft = null;
  state.dirty = false;
  state.query = '';
  state.dayFilter = '';
  state.exceptions = false;
  state.sort = '';
  state.direction = 1;
  state.seqPage = {receipt:0, line:0, request:0};
  if (scale === 'seed') state.seqView = 'queue';
  search.value = '';
  $('[data-action="scale"]').textContent = `규모: ${scale === 'bulk' ? '320' : '28'}건`;
  $('.seq-view-switch').hidden = scale !== 'bulk' && !Object.values(tracks).some(t => t.rows.length > ADAPTIVE_THRESHOLD);
  $('[data-action="seq-view-queue"]').setAttribute('aria-pressed', String(state.seqView === 'queue'));
  $('[data-action="seq-view-daily"]').setAttribute('aria-pressed', String(state.seqView === 'daily'));
  renderLedger();
  renderVoucher();
  summary();
  $('#notice').textContent = scale === 'bulk'
    ? '대량 320건 스트레스 테스트 전환 · 입금 180 · 정산 120 · 환불 20'
    : '기본 28건 시드 원장 복원 · 입금 12 · 정산 10 · 환불 6';
}
function toggleScale() {
  confirmDiscardIfDirty(() => loadDataset(state.scale === 'seed' ? 'bulk' : 'seed'));
}
function setSeqView(view) {
  if (state.seqView === view) return;
  state.seqView = view;
  $('[data-action="seq-view-queue"]').setAttribute('aria-pressed', String(view === 'queue'));
  $('[data-action="seq-view-daily"]').setAttribute('aria-pressed', String(view === 'daily'));
  if (view === 'queue' && state.dayFilter) {
    state.dayFilter = '';
    renderLedger();
    if (current()) syncRecordNav();
  }
  summary();
}
function clearDayFilter() {
  if (!state.dayFilter) return;
  filter(state.query, state.exceptions, '');
}

function visibleRows() {
  const term = state.query.trim().toLocaleLowerCase();
  const list = rows().filter(r => (!state.exceptions || isException(r,state.mode)) &&
    (!state.dayFilter || day(r) === state.dayFilter) &&
    [r.id,party(r),day(r),r.reference,r.account,r.invoice,r.issuer,r.orderId,r.paymentKey,r.bankReference,
      r.bankReceipt,r.title,r.snapshot?.target?.title,statusText(r)].some(value => value && value.toLocaleLowerCase().includes(term)));
  if (!state.sort || state.sort === 'default') return list;
  const read = {day,amount,exception:r => Math.abs(difference(r) ?? 0),status:statusText}[state.sort];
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
function svg(label, body, height = 10) {
  return `<svg data-telemetry viewBox="0 0 100 ${height}" preserveAspectRatio="none" role="img" aria-label="${html(label)}">${body}</svg>`;
}
function bar(label,parts,max,marker = null,frame = false) {
  const unit = 100/Math.max(max,1);
  let x = 0;
  const bands = parts.map(([value,paint]) => {
    const width = Math.max(0,Math.min(100-x,value*unit));
    const start = x;
    x += width;
    return `<rect x="${start}" y="3" width="${width}" height="4" fill="var(--${paint})"/>`;
  }).join('');
  const ticks = [0,25,50,75,100].map(p => `M${p} 2v6`).join(' ');
  const outline = frame ? `<rect x="0" y="1.5" width="${x}" height="7" stroke="var(--hairline)" fill="none" vector-effect="non-scaling-stroke"/>` : '';
  const limit = marker == null ? '' : `<path d="M${Math.min(99.8,marker*unit)} 0v10" stroke="var(--ink-1)"/>`;
  return svg(label,`<path d="M0 5h100 ${ticks}" stroke="var(--hairline-strong)"/>${outline}${bands}${limit}`);
}
const recordIndex = (r,t) => t.serial+'.'+pad(t.rows.indexOf(r)+1);
const modeFor = id => Object.keys(tracks).find(key => tracks[key].rows.some(r => r.id === id));
const actionCount = (key) => tracks[key].rows.filter(r => status(r,key) === 'action').length;
function readout(r,mode = state.mode) {
  const track = tracks[mode];
  let text;
  if (r) {
    const diff = difference(r,mode);
    const reading = mode === 'receipt' ? '잔액 '+won(r.remaining) : mode === 'line' && diff != null ? 'Δ '+signed(diff)+'원' : won(amount(r));
    text = `${recordIndex(r,track)} ${r.id} · ${party(r)} · ${statusText(r,mode)} · ${reading}`;
  } else {
    const amountText = mode === 'receipt' ? '미배분 '+fmt(sum(db.receipts,r => r.remaining))+' KRW' :
      mode === 'line' ? '미확인 '+db.lines.filter(r => r.actual == null).length+'건' :
      '실행 대기 '+db.requests.filter(r => status(r,'request') === 'pending').length+'건';
    text = amountText+' · 예외 '+actionCount(mode)+'건';
  }
  $('#seq-readout').textContent = text;
  $('#seq-readout').title = text;
}
function dayGroups(list) {
  const map = new Map();
  for (const r of list) {
    const d = day(r);
    if (!map.has(d)) map.set(d, []);
    map.get(d).push(r);
  }
  return Array.from(map.entries()).sort((a,b) => a[0].localeCompare(b[0]));
}
function minimapMarkup(key, list) {
  const total = list.length || 1;
  const width = 240;
  const step = width / total;
  const rects = list.map((r, i) => {
    const kind = status(r, key);
    const x = +(i * step).toFixed(2);
    const selected = state.id === r.id;
    const isExc = kind === 'action';
    const isPend = kind === 'pending';
    const w = isExc || selected ? Math.max(1.8, step) : Math.max(1, step - 0.35);
    const h = selected || isExc ? 8 : isPend ? 5 : 2;
    const y = selected || isExc ? 0 : isPend ? 3 : 6;
    const fill = selected ? 'var(--ink-1)' : isExc ? 'var(--signal-vivid)' : isPend ? 'var(--ink-2)' : 'var(--hairline-strong)';
    return `<rect x="${x}" y="${y}" width="${+w.toFixed(2)}" height="${h}" fill="${fill}"/>`;
  }).join('');
  return `<button class="seq-minimap-btn" data-minimap="${key}" aria-label="${tracks[key].title} 전체 ${total}건 분포 미니맵 (클릭 시 이동)" title="클릭하여 해당 구간의 전표로 이동"><svg class="seq-minimap" data-telemetry viewBox="0 0 ${width} 8" preserveAspectRatio="none" aria-hidden="true">${rects}</svg></button>`;
}
function seqKeyMarkup(r, key, t) {
  const kind = status(r,key);
  const label = r.id+' · '+party(r)+' · '+statusText(r,key);
  return `<button class="seq-key" data-seq-id="${r.id}" data-status="${kind}" data-exception="${kind === 'action'}" aria-pressed="${state.id === r.id}" aria-label="${html(label)}" title="${html(label)}"><span data-numeric>${pad(t.rows.indexOf(r)+1)}</span><i aria-hidden="true">${{action:'!',pending:'',complete:'',rejected:'×'}[kind]}</i></button>`;
}
function bayQuietSummary(key, t, count) {
  if (key === 'receipt') {
    return `<div class="bay-quiet"><span>미배분 ${num(fmt(sum(t.rows, r => r.remaining)))}원</span><span>${num(count)}건 대기</span></div>`;
  }
  if (key === 'line') {
    const unknown = t.rows.filter(r => r.actual == null).length;
    const netDelta = sum(t.rows, r => delta(r) ?? 0);
    return `<div class="bay-quiet"><span>차이 ${num(count)} · 미확인 ${num(unknown)}</span><span>Δ ${num(signed(netDelta))}원</span></div>`;
  }
  const waitExec = t.rows.filter(r => status(r, 'request') === 'pending').length;
  const openAmt = sum(t.rows.filter(r => outstanding(r, 'request')), amount);
  return `<div class="bay-quiet"><span>결재 ${num(count)} · 실행 ${num(waitExec)}</span><span>${num(fmt(openAmt))}원</span></div>`;
}
function summary() {
  let all = 0, finished = 0, exceptions = 0;
  const showAdaptiveGlobal = state.seqView === 'daily' || state.scale === 'bulk' || Object.values(tracks).some(t => t.rows.length > ADAPTIVE_THRESHOLD);
  $('.seq-view-switch').hidden = !showAdaptiveGlobal;
  $('.seq-deck').innerHTML = Object.entries(tracks).map(([key,t]) => {
    const total = t.rows.length;
    const done = t.rows.filter(r => status(r,key) === 'complete').length;
    const count = actionCount(key);
    const active = state.mode === key;
    all += total;
    finished += done;
    exceptions += count;
    let slotMarkup = '';
    if (!active) {
      slotMarkup = bayQuietSummary(key, t, count);
    } else if (state.seqView === 'daily') {
      const groups = dayGroups(t.rows).slice(-14);
      const maxCount = Math.max(1, ...groups.map(([,items]) => items.length));
      const tiles = groups.map(([date, items]) => {
        const excCount = items.filter(r => status(r,key) === 'action').length;
        const pct = Math.max(14, Math.round(100 * items.length / maxCount));
        const selectedDay = state.dayFilter === date;
        const label = `${date} · ${items.length}건 · 예외 ${excCount}건`;
        return `<button class="seq-day" data-seq-day="${key}:${date}" data-has-exception="${excCount > 0}" aria-pressed="${selectedDay}" aria-label="${label}" title="${label}">
          <span class="day-top"><span class="day-label" data-numeric>${date.slice(8)}</span>${excCount ? `<b class="day-exc" data-numeric>${excCount}</b>` : ''}</span>
          <span class="day-track"><span class="day-bar" style="width:${pct}%"></span></span></button>`;
      }).join('');
      slotMarkup = `<div class="key-array daily">${tiles}</div>`;
    } else if (total <= ADAPTIVE_THRESHOLD) {
      slotMarkup = `<div class="key-array">${t.rows.map(r => seqKeyMarkup(r, key, t)).join('')}</div>`;
    } else {
      const exc = t.rows.filter(r => status(r,key) === 'action');
      if (!exc.length) {
        slotMarkup = `<div class="key-array"><div class="seq-zero">● 예외 0건 · 전체 ${total}건 처리</div></div>`;
      } else if (exc.length <= 10) {
        slotMarkup = `<div class="key-array">${exc.map(r => seqKeyMarkup(r, key, t)).join('')}</div>`;
      } else {
        const pages = Math.ceil(exc.length / SEQ_PAGE_SIZE);
        const selIdx = state.id ? exc.findIndex(r => r.id === state.id) : -1;
        if (selIdx >= 0) state.seqPage[key] = Math.floor(selIdx / SEQ_PAGE_SIZE);
        const page = Math.max(0, Math.min(pages - 1, state.seqPage[key] ?? 0));
        state.seqPage[key] = page;
        const slice = exc.slice(page * SEQ_PAGE_SIZE, (page + 1) * SEQ_PAGE_SIZE);
        const remAfter = Math.max(0, exc.length - (page + 1) * SEQ_PAGE_SIZE);
        const prevBtn = `<button class="seq-pager" data-seq-page="${key}:-1" ${page === 0 ? 'disabled' : ''} aria-label="이전 예외 묶음">‹</button>`;
        const nextBtn = `<button class="seq-pager next" data-seq-page="${key}:1" ${page >= pages - 1 ? 'disabled' : ''} aria-label="다음 예외 묶음">${remAfter ? `+${remAfter} ›` : `${page+1}/${pages}`}</button>`;
        slotMarkup = `<div class="key-array paged">${prevBtn}${slice.map(r => seqKeyMarkup(r, key, t)).join('')}${nextBtn}</div>`;
      }
    }
    const body = minimapMarkup(key, t.rows) + slotMarkup;
    return `<div class="bay" data-active="${active}"><button class="channel" data-mode="${key}" aria-pressed="${active}">
      <span class="serial" data-numeric>${t.serial}</span><strong>${t.title}</strong>
      <span class="ratio" data-numeric>${done}/${total} <small>(${(100*done/total).toFixed(1)}%)</small></span>
      <span class="channel-count">예외 ${num(count)}</span></button>${body}</div>`;
  }).join('');
  $('#progress').textContent = `${finished}/${all} (${(100*finished/all).toFixed(1)}%)`;
  $('#open-count').innerHTML = `예외 ${num(exceptions)} · 미확인 ${num(db.lines.filter(r => r.actual == null).length)}`;
  $('#unallocated').textContent = fmt(sum(db.receipts,r => r.remaining))+' KRW';
  readout();
}
const sortLabels = {default:'기본',day:'일자',amount:'금액',exception:'예외',status:'상태'};
function columnHeaders() {
  const t = tracks[state.mode];
  $('#ledger-code').textContent = `${t.serial} / ${t.index}`;
  $('.columns').innerHTML = `<span class="index">NO.</span><span>대상 · 전표번호</span><span class="source">거래 근거 · 일자</span><span class="measure">${{receipt:'배분 측정',line:'정산 소요일',request:'반환 기준 대조 · | 기준선'}[state.mode]}</span><span class="value">금액 / KRW</span><span class="state-cell">처리 상태</span>`;
  $('.sort-bar').innerHTML = Object.entries(sortLabels).map(([key,label]) => {
    const active = key === (state.sort || 'default');
    return `<button data-sort="${key}" aria-pressed="${active}">${label}${active && key !== 'default' ? (state.direction > 0 ? ' ↑' : ' ↓') : ''}</button>`;
  }).join('');
}
function timeline(r, max = 1) {
  const days = Math.round((Date.parse(r.dueDay)-Date.parse(r.tradeDay))/86400000);
  const end = 2 + 96*days/Math.max(1, max);
  const range = `${r.tradeDay.slice(5)} → ${r.dueDay.slice(5)} (T+${days})`;
  return `${svg(range,`<path d="M2 4H98" stroke="var(--hairline)" vector-effect="non-scaling-stroke"/><path d="M2 1v6 M2 4H${end} M${end} 1v6" stroke="var(--ink-2)" fill="none" vector-effect="non-scaling-stroke"/>`)}
    <div class="measure-meta"><span class="meta-range" data-numeric>${range}</span><span class="meta-sub">${html(r.issuer)} · 수수료 ${num(fmt(r.fee))}</span></div>`;
}
function refundChart(r) {
  const b = r.snapshot.basis, prior = b?.previousRefunded ?? r.snapshot.refunded;
  const limit = refundLimit(r), within = Math.min(amount(r),limit ?? 0);
  return bar('기환불 · 신청액 · 반환 기준선',[[prior,'ink-3'],[within,'ink-1'],[amount(r)-within,limit == null ? 'hairline-strong' : 'signal-vivid']],
    Math.max(b?.paid ?? r.snapshot.received,prior+amount(r)),limit == null ? null : prior+limit);
}
function refundLegend(r,inDrawer = false) {
  const b = r.snapshot.basis;
  if (!b) return '<div class="chart-legend">반환 기준 미확인</div>';
  const limit = refundLimit(r);
  const within = Math.min(amount(r),limit);
  const diff = difference(r,'request');
  if (inDrawer) {
    return `<div class="chart-legend">기환불 ${num(fmt(b.previousRefunded))} · 기준 내 ${num(fmt(within))} · 초과 ${num(signed(diff))} | 기준선</div>`;
  }
  const parts = [];
  if (b.previousRefunded > 0) parts.push(`기환불 ${num(fmt(b.previousRefunded))}`);
  if (within > 0) parts.push(`기준 내 ${num(fmt(within))}`);
  else if (limit === 0) parts.push(`기준액 ${num('0')}`);
  if (diff > 0) {
    const cls = status(r,'request') === 'action' ? ' class="exception"' : '';
    parts.push(`<span${cls}>초과 ${num(signed(diff))}</span>`);
  } else if (!parts.length) {
    parts.push(`기준액 ${num(fmt(limit))}`);
  }
  return `<div class="chart-legend">${parts.join(' · ')}</div>`;
}
function rowMarkup(r, maxDays = 1) {
  const mode = state.mode, t = tracks[mode], kind = status(r);
  let chart, reading;
  if (mode === 'receipt') {
    chart = bar('기배분 및 미배분',[[r.amount-r.remaining,'ink-2'],[r.remaining,'signal-vivid']],r.purpose === 'tuition' ? 700000 : 2500000,null,kind === 'complete');
    reading = r.remaining ? '미배분 '+fmt(r.remaining) : '배분 완료';
  } else if (mode === 'line') {
    chart = timeline(r, maxDays);
    reading = delta(r) == null ? '미확인' : 'Δ '+signed(delta(r));
  } else {
    chart = refundChart(r)+refundLegend(r);
    reading = difference(r) > 0 ? signed(difference(r))+' 초과' : statusText(r);
  }
  const badge = kind === 'action' ? reading : statusText(r);
  const badgeText = html(badge).replace(/[+−]?[0-9][0-9,]*/g, value => num(value));
  return `<div class="entry" role="group" tabindex="0" aria-label="${html(r.id+' '+party(r))}" data-record-id="${r.id}" data-status="${kind}" data-selected="${state.id === r.id}" data-exception="${isException(r,mode)}">
    <span class="address"><label class="check"><input type="checkbox" data-bulk-check aria-label="${r.id} 선택" ${state.checked.has(r.id)?'checked':''}></label><span data-numeric>${recordIndex(r,t)}</span></span>
    <span class="party"><b title="${html(party(r))}">${html(party(r))}</b><small data-numeric>${r.id}</small></span>
    <span class="source"><span data-numeric>${html(r.reference ?? r.invoice)}</span><small data-numeric>${day(r)}</small></span>
    <span class="measure">${chart}</span><strong class="value" data-numeric>${fmt(amount(r))}</strong>
    <span class="state-cell"><span class="badge" data-status="${kind}"><i aria-hidden="true">${{action:'!',pending:'○',complete:'●',rejected:'×'}[kind]}</i><span class="badge-label">${badgeText}</span></span></span></div>`;
}
function bulkRows() { return rows().filter(r => state.checked.has(r.id)); }
function renderBulk() {
  const checked = bulkRows(), n = checked.length, k = checked.filter(r => status(r) === 'complete').length;
  $('#bulk').hidden = !n;
  $('#bulk-count').innerHTML = `선택 ${num(n)}건 · 합계 ${num(fmt(sum(checked,amount)))}원`;
  $('#bulk-eligibility').textContent = `검토 가능 ${k}건 ${n>k ? '· 미처리 '+(n-k)+'건 제외' : ''}`;
  $('[data-action="bulk"]').textContent = `검토 완료 기록 (${k}건)`;
  $('[data-action="bulk"]').disabled = k === 0;
}
function renderLedger() {
  const list = orderedRows(), total = fmt(sum(list,amount));
  const maxDays = state.mode === 'line' ? Math.max(1, ...db.lines.map(l => Math.round((Date.parse(l.dueDay)-Date.parse(l.tradeDay))/86400000))) : 1;
  $('#ledger-title').textContent = tracks[state.mode].title;
  $('#ledger-total').innerHTML = `${num(list.length)}건 · 합계 ${num(total)}원`;
  $('[data-action="filter-exception"]').setAttribute('aria-pressed',String(state.exceptions));
  $('#day-filter-chip').hidden = !state.dayFilter;
  $('#day-filter-chip').textContent = state.dayFilter ? `${state.dayFilter} ×` : '';
  columnHeaders();
  if (state.mode === 'receipt') {
    $('#entries').innerHTML = [['tuition','개별 수강료 입금','70'],['settlement','PG·단말 일괄 정산 입금','250']].map(([purpose,label,scale]) => {
      const group = list.filter(r => r.purpose === purpose);
      return group.length ? `<div class="group-heading">${label} <span>· 0원–${scale}만 원 축 (${group.length}건)</span></div>${group.map(r => rowMarkup(r, maxDays)).join('')}` : '';
    }).join('');
  } else $('#entries').innerHTML = list.map(r => rowMarkup(r, maxDays)).join('');
  $('[data-role="empty-state"]').hidden = !!list.length;
  $('#empty-title').textContent = state.query || state.dayFilter ? '조건에 일치하는 전표가 없습니다.' : rows().every(r => status(r) === 'complete') ? '100% 완료 · 남은 예외가 없습니다.' : '남은 예외가 없습니다.';
  const pending = list.filter(r => outstanding(r,state.mode));
  const quantity = state.mode === 'request' ? sum(pending,amount) : sum(list,r => Math.abs(difference(r) ?? 0));
  const type = {receipt:'미배분 합계',line:'차액 절댓값 합계',request:'미처리 합계'}[state.mode];
  const unknown = state.mode === 'line' ? list.filter(r => delta(r) == null).length : 0;
  $('#print-caption').textContent = tracks[state.mode].title+' · '+list.length+'건';
  $('#print-measure').textContent = {receipt:'미배분 (원)',line:'차액 (원)',request:'기준 초과 (원)'}[state.mode];
  $('#print-rows').innerHTML = list.map(r => {
    const diff = difference(r);
    const reading = diff == null ? '미확인' : state.mode === 'receipt' ? fmt(diff) : signed(diff);
    return `<tr><td>${html(r.id)}</td><td>${day(r)}</td><td>${html(party(r))}</td><td>${fmt(amount(r))}</td><td>${reading}</td><td>${html(statusText(r))}</td></tr>`;
  }).join('');
  $('.print-totals').textContent = `합계 ${list.length}건 · 총액 ${total}원 · ${type} ${fmt(quantity)}원${unknown ? ' · 미확인 '+unknown+'건' : ''}`;
  renderBulk();
}
function details(items) {
  return `<dl class="details">${items.filter(([,value]) => value != null && value !== '').map(([label,value,mono = false,exception = false]) =>
    `<dt>${html(label)}</dt><dd${mono ? ' data-numeric' : ''}${exception ? ' class="exception"' : ''}>${html(value)}</dd>`).join('')}</dl>`;
}
const section = (title,body,cls = '') => `<section class="v-section ${cls}"><h3>${title}</h3>${body}</section>`;
const pair = (a,b) => `${fmt(a)} / ${fmt(b)}원`;
const shortSpan = (from, to) => `${from.slice(2).replace(/-/g,'.')} → ${to.slice(5).replace(/-/g,'.')}`;
const won = n => `${fmt(n)}원`;
function invoiceDetails(item,basis,compact = false) {
  if (!item) return '<p>연결된 원청구가 없습니다.</p>';
  const grouped = Boolean(item.groupMode || (basis && basis.paid !== item.received));
  const paidLabel = grouped ? '원청구 실납부(묶음) / 기환불' : compact ? '실납부 / 기환불' : '원청구 실납부 / 기환불';
  return details([['청구번호',item.id,true],['과목명',item.title],['청구액',won(item.amount),true],
    [paidLabel,pair(item.received,item.refunded),true]]);
}
function trace(r) { return `<button class="trace" data-jump="${r.id}">${r.id.startsWith('STL') ? '연결 정산' : '입금전표'} ${num(r.id)} 열기 →</button>`; }
function invoiceLink(id) {
  return invoice(id) ? `<button type="button" class="trace" data-invoice="${html(id)}">원청구 ${num(id)} 열기 →</button>` : '';
}
function showInvoice(id) {
  const item = invoice(id);
  if (!item) return;
  const receipts = db.receipts.filter(r => db.allocations.some(a => a.receipt === r.id && a.invoice === id));
  const lines = db.lines.filter(r => r.invoice === id || r.orderId === id);
  $('#invoice-content').innerHTML = invoiceDetails(item)+details([['학생',item.name],['학번',item.student,true]])+
    [...receipts,...lines].map(trace).join('');
  invoiceDialog.showModal();
}
function bankMatches(bank,line) {
  return bank.purpose === 'settlement' && (bank.reference === line.bankReference || (!line.bankReference && bank.payer.includes(line.merchant) && bank.day === line.dueDay));
}
function readOnly(r) {
  if (state.mode === 'request') {
    const b = r.snapshot.basis, limit = refundLimit(r), diff = limit == null ? null : amount(r)-limit;
    return section('전표 명세',details([['대상 과목',targetTitle(r)],['신청 사유',r.payment.reason],['결재 근거',r.decisionReason]])) +
      section('학원법 시행령 제18조',details(b ? [
        ['과목 실납부(교습비) / 기환불',pair(b.paid,b.previousRefunded),true],
        ['경과 시간 / 반환 비율',`${b.elapsedMinutes}분 / ${b.numerator}/${b.denominator}`,true],
        ['신청액 − 기준액',`${signed(diff)}원`,true,diff>0]
      ] : [['산정 근거','반환 기준 미확인']])+refundChart(r)+refundLegend(r,true),'refund-basis') +
      section('원청구 내역',invoiceDetails(invoice(r.invoice),b)+invoiceLink(r.invoice),'original');
  }
  if (state.mode === 'line') {
    const diff = delta(r);
    const linked = db.receipts.filter(b => r.bankReceipt ? r.bankReceipt === b.id : bankMatches(b,r));
    const span = Math.max(1,Math.abs(diff ?? 0),...db.lines.map(l => Math.abs(delta(l) ?? 0)));
    const point = 50+48*(diff ?? 0)/span;
    const spectrum = svg('입금 차이 '+(diff == null ? '미확인' : signed(diff)),`<path d="M2 4h96 M50 0v8" stroke="var(--hairline-strong)" vector-effect="non-scaling-stroke"/>${diff == null ? '' : `<path d="M50 4H${point} M${point} 0v8" stroke="var(--signal)" vector-effect="non-scaling-stroke"/>`}`);
    const posting = db.postings.find(p => p.invoice === (state.draft.posting || r.orderId));
    return section('전표 명세',details([['거래번호',r.reference,true],['카드사',r.issuer],['거래일 / 예정일',shortSpan(r.tradeDay,r.dueDay),true],['매출 / 수수료',pair(r.gross,r.fee),true]])+spectrum) +
      section('원청구 내역',invoiceDetails(invoice(state.draft.posting || r.orderId),null,true) +
        details([['수납 참조번호',posting?.reference,true],['주문번호',r.orderId,true],['결제 식별자',r.paymentKey,true],['통장 거래번호',r.bankReference,true]])+invoiceLink(state.draft.posting || r.orderId)) +
      section('통장 입금 근거',linked.map(trace).join('') || '연결 가능한 통장 입금이 없습니다.','original');
  }
  const history = db.allocations.filter(a => a.receipt === r.id);
  const dispositions = db.dispositions.filter(d => d.receipt === r.id);
  const evidence = history.map(a => details([['청구번호',a.invoice,true],['수납 과목',a.title],['배분액',won(a.amount),true],['처리 근거',a.reason]])).join('')+
    dispositions.map(d => details([['이월액',won(d.amount),true],['처리 근거',d.reason]])).join('');
  const links = db.lines.filter(l => bankMatches(r,l));
  return section('전표 명세',details([['입금자',r.payer],['계좌',r.account,true],['거래번호',r.reference,true],['입금일',r.day,true]])) +
    section('수납 근거',evidence+Array.from(new Set(history.map(a => a.invoice)),invoiceLink).join('') || (links.length ? links.map(trace).join('') : '연결된 청구가 없습니다.'));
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
function numberField(key,label,chips = '',headExtra = '') {
  const value = state.draft[key];
  return `<div class="field"><div class="field-head"><label for="field-${key}">${label} · 원</label>${headExtra}</div><input id="field-${key}" data-field="${key}" data-numeric inputmode="numeric" value="${value === '' ? '' : fmt(value)}" autocomplete="off" placeholder="0">${chips}</div>`;
}
function reasonField(headExtra = '') {
  return `<div class="field"><div class="field-head"><label for="field-reason">처리 근거</label>${headExtra}</div><input id="field-reason" data-field="reason" value="${html(state.draft.reason)}" autocomplete="off" placeholder="확인한 내용 입력"></div>`;
}
const chip = (action,label,disabled = false) => `<button type="button" class="chip" data-quick="${action}" ${disabled ? 'disabled' : ''}>${label}</button>`;
function allocationField(r,key,moneyKey,ordinal) {
  const second = key === 'secondInvoice';
  const shortcuts = `<div class="quick-strip">${chip(second?'second-due':'due','청구 잔액 채우기',!state.draft[key])}${chip(second?'second-full':'full','입금 전액 채우기')}</div>`;
  return `<div class="field-pair">${combo(key,ordinal+' 청구',r)}${numberField(moneyKey,ordinal+' 배분액',shortcuts)}</div>`;
}
function actionForm(r) {
  if (!outstanding(r,state.mode) || r.purpose === 'settlement') return '';
  if (state.mode === 'receipt') {
    const split = state.draft.action === 'split';
    return section('청구별 배분',allocationField(r,'invoice','amount','1차')+
      radios('action','배분 방식',[['single','단일 배분'],['split','+ 분할 배분 추가']])+
      (split ? allocationField(r,'secondInvoice','secondAmount','2차') : '')+
      '<div class="projection"><span>입력 금액 <b data-role="amount-helper"></b></span><span>예상 미배분 <b data-role="live-remaining" data-numeric></b></span><div id="allocation-flow"></div></div>'+reasonField(),'action-form');
  }
  if (state.mode === 'line') return section('입금 대조',
    `<div class="field-pair">${combo('posting','수납 전표',r)}${combo('bankReceipt','통장 입금',r)}</div>
    <div class="quick-strip">${chip('match','후보 1-클릭 매칭')}<span id="line-reading"></span></div>
    ${numberField('actual','실입금액','',`<div class="quick-strip">${chip('net','예정액 자동 입력')}</div>`)}
    ${reasonField()}`,'action-form');
  if (r.allowed === true) return section('환불 실행',`승인된 신청액 ${num(won(amount(r)))}을 환불합니다.`,'action-form');
  return section('결재 결과',radios('decision','결재 결과',[['yes','승인'],['no','반려']])+
    reasonField(`<div class="quick-strip">${chip('approve','기준 충족 승인',refundLimit(r) == null || difference(r)>0)}${chip('excess','배려 초과 승인',!(difference(r)>0))}${chip('reject','기준 미충족 반려')}</div>`),'action-form');
}
function quickFill(key) {
  const d = state.draft, r = current();
  if (!d || state.saving) return;
  const before = {...d};
  if (key === 'match') {
    const postings = options('posting',r);
    const banks = options('bankReceipt',r).filter(b => b.value >= r.net);
    if (postings.length === 1) d.posting = postings[0].id;
    if (banks.length === 1) d.bankReceipt = banks[0].id;
    $('#notice').textContent = [postings.length === 1 ? '수납 전표 선택' : '수납 전표 확인 필요',
      banks.length === 1 ? '통장 입금 선택' : '통장 입금 확인 필요'].join(' · ');
  } else if (key === 'net') {
    d.actual = r.net;
  } else if (state.mode === 'receipt') {
    const second = key.startsWith('second-');
    const available = Math.max(0,r.remaining-(second ? Number(d.amount) : d.action === 'split' ? Number(d.secondAmount) : 0));
    const item = invoice(second ? d.secondInvoice : d.invoice);
    d[second ? 'secondAmount' : 'amount'] = key.endsWith('due') ? Math.min(due(item),available) : available;
  } else {
    d.decision = key === 'reject' ? 'no' : 'yes';
    d.reason = {approve:'반환 기준 충족 확인',excess:'반환 기준 초과분 '+won(difference(r))+' 배려 승인',reject:'반환 기준 미충족으로 반려'}[key];
  }
  state.dirty ||= Object.keys(d).some(field => before[field] !== d[field]);
  renderVoucher();
  $(`[data-quick="${key}"]`,inspector)?.focus({preventScroll:true});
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
  if (!entries.length) {
    return '<section class="v-section audit empty"><span class="index">AUDIT</span><span>기록된 변경 이력 없음</span></section>';
  }
  return section('<span class="index">AUDIT</span> 처리 이력',`<ol>${entries.map(e =>
    `<li>${[e.time && num(e.time),html(e.actor)].filter(Boolean).join(' · ')}<br>${html(e.message)}</li>`).join('')}</ol>`,'audit');
}
function metrics(r) {
  if (state.mode === 'receipt') return [['입금액',amount(r),false,false],['기배분',amount(r)-r.remaining,false,false],['미배분',r.remaining,false,r.remaining>0]];
  if (state.mode === 'line') {
    const d = delta(r);
    return [['예정 입금',r.net,false,false],['실입금',r.actual,false,false],['입금 차이 Δ',d,true,d != null && d !== 0]];
  }
  return [['신청액',amount(r),false,false],['반환 기준액',refundLimit(r),false,false],['기환불',r.snapshot.basis?.previousRefunded ?? r.snapshot.refunded,false,false]];
}
let drawerCleanup;
function renderVoucher() {
  const r = current(), open = !!r;
  clearTimeout(drawerCleanup);
  if (open) inspector.hidden = false;
  inspector.inert = !open;
  inspector.setAttribute('aria-hidden',String(!open));
  inspector.dataset.open = String(open);
  inspector.dataset.empty = String(!open);
  $('.workspace').classList.toggle('split',open);
  syncOverlay();
  $('.veil').hidden = !open;
  if (!open) {
    inspector.dataset.recordId = '';
    const clearDrawer = () => {
      inspector.hidden = true;
      $('.voucher-scroll').replaceChildren();
      $('#voucher-id').textContent = '';
    };
    if (inspector.hidden || matchMedia('(prefers-reduced-motion: reduce)').matches) clearDrawer();
    else drawerCleanup = setTimeout(clearDrawer,260);
    return;
  }
  inspector.dataset.recordId = r.id;
  const name = party(r), stage = status(r);
  $('#voucher-id').innerHTML = `<span class="index">VOUCHER</span> // ${num(r.id)} · ${html(name)}`;
  $('#voucher-id').title = $('#voucher-id').textContent;
  syncRecordNav();
  $('.voucher-scroll').innerHTML = `<div class="voucher-title"><div><small>전표 명세 · ${num(day(r))}</small><h2>${html(name)}</h2></div><b class="${stage === 'action' ? 'exception' : ''}">${html(statusText(r))}</b></div>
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
  if (!item) return {error:'원청구 내역을 확인하세요.'};
  if (amount(r) > item.received-item.refunded) return {error:'환불 가능 잔액을 초과했습니다.'};
  if (r.snapshot.target && amount(r) > r.snapshot.basis.paid-r.snapshot.basis.previousRefunded) return {error:'대상 과목의 환불 가능 잔액을 초과했습니다.'};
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
    $('#notice').textContent = `${r.id} · ${message}`;
  },140);
}

let continuation = null, composing = false, lastEditor = null;
const rowElement = id => $(`.entry[data-record-id="${id}"]`);
function confirmDiscardIfDirty(action) {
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
  summary();
  if (r) {
    $('.voucher-scroll').scrollTop = 0;
    $('[data-action="close-drawer"]').focus({preventScroll:true});
  }
}
function changeMode(mode,id = '') {
  if (mode === state.mode && (!id || id === state.id) && !state.dayFilter) return;
  confirmDiscardIfDirty(() => {
    state.mode = mode;
    state.checked.clear();
    Object.assign(state,{query:'',dayFilter:'',exceptions:false,sort:'',direction:1});
    search.value = '';
    select(rows().find(r => r.id === id));
    if (!id) $(`[data-mode="${mode}"]`).focus({preventScroll:true});
  });
}
function openRow(r) {
  if (!r || r.id === state.id) return;
  confirmDiscardIfDirty(() => {
    select(r);
    rowElement(r.id)?.scrollIntoView({block:'nearest'});
  });
}
function jump(id) {
  const mode = modeFor(id);
  if (!mode) return;
  const reveal = () => rowElement(id)?.scrollIntoView({block:'nearest',behavior:matchMedia('(prefers-reduced-motion: reduce)').matches ? 'instant' : 'smooth'});
  if (mode === state.mode && state.id === id) return reveal();
  confirmDiscardIfDirty(() => {
    if (mode !== state.mode) {
      state.mode = mode;
      Object.assign(state,{query:'',dayFilter:'',exceptions:false,sort:'',direction:1});
      state.checked.clear();
    }
    const r = rows().find(item => item.id === id);
    if (!visibleRows().includes(r)) Object.assign(state,{query:'',dayFilter:'',exceptions:false});
    search.value = state.query;
    select(r);
    reveal();
  });
}
function nextException() {
  const all = Object.entries(tracks).flatMap(([key,t]) => t.rows.map(r => ({r,key})));
  const start = state.id ? all.findIndex(({r}) => r.id === state.id) : all.findIndex(({key}) => key === state.mode)-1;
  for (let step=1; step<=all.length; step++) {
    const {r,key} = all[(start+step+all.length)%all.length];
    if (isException(r,key)) return jump(r.id);
  }
  $('#notice').textContent = '남은 예외가 없습니다.';
}
function closeVoucher() {
  const id = state.id;
  confirmDiscardIfDirty(() => { select(null); (rowElement(id) ?? search).focus({preventScroll:true}); });
}
function filter(query, exceptions, dayFilter = state.dayFilter) {
  if (state.saving) return;
  const before = state.query, previous = state.exceptions, prevDay = state.dayFilter, r = current();
  Object.assign(state,{query,exceptions,dayFilter});
  const keep = r && visibleRows().includes(r);
  Object.assign(state,{query:before,exceptions:previous,dayFilter:prevDay});
  const apply = () => {
    Object.assign(state,{query,exceptions,dayFilter});
    search.value = query;
    const ids = new Set(visibleRows().map(item => item.id));
    for (const id of state.checked) if (!ids.has(id)) state.checked.delete(id);
    if (r && !keep) select(null);
    else {
      renderLedger();
      summary();
      if (r) syncRecordNav();
    }
  };
  if (r && !keep && state.dirty) {
    search.value = before;
    confirmDiscardIfDirty(apply);
  } else apply();
}
function toggleDayBucket(key, date) {
  const nextDay = (state.mode === key && state.dayFilter === date) ? '' : date;
  confirmDiscardIfDirty(() => {
    if (state.mode !== key) {
      state.mode = key;
      state.checked.clear();
      state.query = '';
      state.exceptions = false;
      state.sort = '';
      state.direction = 1;
      search.value = '';
    }
    state.dayFilter = nextDay;
    const list = visibleRows();
    if (!list.includes(current())) {
      state.id = '';
      state.draft = null;
      state.dirty = false;
    }
    renderLedger();
    renderVoucher();
    summary();
  });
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
  menu.style.transformOrigin = innerHeight-rect.bottom >= height+4 ? 'top left' : 'bottom left';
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
    label:slotLabel(s),sub:`${s[0]}–${s[1]} KST`,run:() => pin(i)
  }))];
  if (scheduleOnly) return schedule;
  return [
    ...Object.entries(tracks).map(([mode,t]) => ({label:`${t.serial} ${t.title}`,run:() => changeMode(mode)})),
    {label:'예외만 보기 전환',run:() => filter(state.query,!state.exceptions)},
    {label:`데이터 규모 전환 (현재 ${state.scale === 'bulk' ? '320' : '28'}건)`,run:toggleScale},
    {label:'시퀀서: 예외 큐 보기',run:() => setSeqView('queue')},
    {label:'시퀀서: 일별 버킷 히트맵',run:() => setSeqView('daily')},
    {label:'테마 전환',sub:$('[data-action="theme"]').textContent,run:toggleTheme},
    {label:'강조색 전환',sub:$('[data-action="signal"]').textContent,run:cycleSignal},
    ...Object.values(tracks).flatMap(t => t.rows.map(r => ({label:`${r.id} · ${party(r)}`,sub:r.title ?? r.reference,run:() => jump(r.id)}))),
    ...schedule
  ];
}
function renderCommands() {
  const term = $('#command-search').value.trim().toLowerCase();
  shownCommands = commands().filter(c => `${c.label} ${c.sub ?? ''}`.toLowerCase().includes(term));
  $('#commands').innerHTML = shownCommands.map((c,i) => `<button class="command" data-command="${i}"><span>${html(c.label)}</span>${c.sub ? `<small>${html(c.sub)}</small>` : ''}</button>`).join('') || '<p>일치하는 명령 또는 전표가 없습니다.</p>';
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
  theme:toggleTheme,signal:cycleSignal,scale:toggleScale,print:() => window.print(),
  'seq-view-queue':() => setSeqView('queue'),'seq-view-daily':() => setSeqView('daily'),'clear-day':clearDayFilter,
  'filter-exception':() => filter(state.query,!state.exceptions),reset:() => filter('',false,''),
  'next-exception':nextException, 'open-palette':() => showPalette(), 'close-palette':closePalette,
  'prev-record':() => stepRecord(-1),'next-record':() => stepRecord(1),'close-overlay':closeVoucher,'close-drawer':closeVoucher,
  'close-invoice':() => invoiceDialog.close(), 'submit-command':commit,stay:() => resolveGuard(false),discard:() => resolveGuard(true),
  bulk:reviewBulk,'clear-bulk':() => { state.checked.clear(); renderLedger(); }
};
document.addEventListener('click',e => {
  const t = e.target;
  if (state.saving) return;
  if (comboKey && !t.closest('.combo-menu,[role="combobox"]')) closeCombo();
  const button = t.closest('button');
  if (button) {
    if (button.dataset.seqId) return jump(button.dataset.seqId);
    if (button.dataset.seqPage) {
      const [key, deltaPage] = button.dataset.seqPage.split(':');
      state.seqPage[key] = Math.max(0, (state.seqPage[key] ?? 0) + Number(deltaPage));
      summary();
      $(`.bay button[data-seq-id]`, $(`.bay:has([data-mode="${key}"])`))?.focus({preventScroll:true});
      return;
    }
    if (button.dataset.seqDay) {
      const [key, date] = button.dataset.seqDay.split(':');
      return toggleDayBucket(key, date);
    }
    if (button.dataset.minimap) {
      const key = button.dataset.minimap;
      const list = tracks[key].rows;
      if (!list.length) return;
      const rect = button.getBoundingClientRect();
      const ratio = e.clientX ? Math.min(0.999, Math.max(0, (e.clientX - rect.left) / Math.max(1, rect.width))) : 0;
      const idx = Math.floor(ratio * list.length);
      let hit = list[idx];
      for (let d = 0; d <= 3; d++) {
        if (list[idx + d] && status(list[idx + d], key) === 'action') { hit = list[idx + d]; break; }
        if (idx - d >= 0 && status(list[idx - d], key) === 'action') { hit = list[idx - d]; break; }
      }
      if (hit) jump(hit.id);
      return;
    }
    if (button.dataset.quick) return quickFill(button.dataset.quick);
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
    if (button.dataset.invoice) return showInvoice(button.dataset.invoice);
    if (button.dataset.jump) {
      if (invoiceDialog.open) invoiceDialog.close();
      return jump(button.dataset.jump);
    }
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
  if (composing || e.isComposing || e.keyCode === 229 || state.saving || guard.open || invoiceDialog.open) return;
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
  if (key === 'n') return nextException();
  if (key === 'i') return toggleTheme();
  if (key === 'c') return cycleSignal();
  if (key === '/') {
    e.preventDefault();
    if (inspector.getAttribute('aria-modal') === 'true') confirmDiscardIfDirty(() => { select(null); search.focus(); });
    else search.focus();
    return;
  }
  if (t.matches('[role="combobox"]') && ['arrowdown','arrowup'].includes(key)) {
    e.preventDefault(); openCombo(t.closest('[data-field]').dataset.field); return;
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
$('.voucher-scroll').addEventListener('scroll',positionMenu);
const deck = $('.seq-deck');
function previewKey(e) {
  const seqBtn = e.target.closest?.('[data-seq-id]');
  if (seqBtn) {
    const key = modeFor(seqBtn.dataset.seqId);
    return readout(tracks[key].rows.find(r => r.id === seqBtn.dataset.seqId),key);
  }
  const dayBtn = e.target.closest?.('[data-seq-day]');
  if (dayBtn) {
    const [key, date] = dayBtn.dataset.seqDay.split(':');
    const items = tracks[key].rows.filter(r => day(r) === date);
    const done = items.filter(r => status(r,key) === 'complete').length;
    const exc = items.filter(r => status(r,key) === 'action').length;
    const text = `${date} · ${tracks[key].title} ${items.length}건 (완료 ${done} · 예외 ${exc})`;
    $('#seq-readout').textContent = text;
    $('#seq-readout').title = text;
    return;
  }
  const miniBtn = e.target.closest?.('[data-minimap]');
  if (miniBtn) {
    const key = miniBtn.dataset.minimap;
    const list = tracks[key].rows;
    const text = `${tracks[key].title} 전체 ${list.length}건 분포 (예외 ${actionCount(key)}건) · 클릭 시 해당 구간 이동`;
    $('#seq-readout').textContent = text;
    $('#seq-readout').title = text;
    return;
  }
  readout();
}
deck.addEventListener('pointerenter',previewKey,true);
deck.addEventListener('focusin',previewKey);
deck.addEventListener('pointerleave',() => readout());
deck.addEventListener('focusout',() => readout());
$('#actor').textContent = db.actor+' '+actor;
$('#period').textContent = db.meta.period.replace('-',' / ');
$('#as-of').textContent = db.meta.asOf.slice(0,10);
$('#print-context').textContent = db.meta.academy+' · '+db.meta.asOf+' · KRW';
$('#print-actor').textContent = '작성자 · '+actor;
syncAppearance();
loadHistory();
updateClock();
setInterval(updateClock,1000);
summary();
renderLedger();
})();
