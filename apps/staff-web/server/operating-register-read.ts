import { BadRequestException, ForbiddenException, NotFoundException } from '@nestjs/common';
import { createHash } from 'node:crypto';
import type { PoolClient } from 'pg';
import { readCashLedger } from './finance-ledger.ts';
import { registerDay, registerText } from './register-records.ts';
import {
  templates,
  unassignedCampus,
  staffFields,
  receiptFields,
  type OperatingKind,
  type IssuedKind,
  type OperatingRow,
  type OperatingSnapshot,
  type OperatingIssue,
  type BookPermission,
} from '../shared/operating-registers.ts';

export const absentRegister = () => new NotFoundException('장부 원본을 찾을 수 없습니다.');
export function validKind(v: string): OperatingKind {
  if (!['cash', 'staff', 'receipts', 'students'].includes(v)) throw absentRegister();
  return v as OperatingKind;
}
export async function lockBookOrganization(db: PoolClient) {
  if (!(await db.query('SELECT school.lock_operating_organization() AS allowed')).rows[0].allowed)
    throw new ForbiddenException('이 학원에서 장부를 열 수 없습니다.');
}
export function campusScope(value: unknown) {
  return registerText(value ?? '', 100, '점검 지점', true);
}
export async function registerCampuses(db: PoolClient): Promise<string[]> {
  return (
    await db.query(`SELECT campus FROM school.classes UNION SELECT campus FROM billing.cash_expenses
    UNION SELECT campus FROM billing.supplier_bills UNION SELECT data->>'campus' FROM school.operating_register_sources WHERE kind='staff'
    UNION SELECT campus FROM school.operating_register_issues UNION SELECT campus FROM school.operating_register_permissions
    UNION SELECT campus FROM school.operating_register_sources WHERE kind='location' ORDER BY 1`)
  ).rows
    .map((r) => r.campus)
    .filter((v) => v && v !== unassignedCampus);
}
export async function bookRights(
  db: PoolClient,
  employee: string,
  kind: OperatingKind,
  campus = '',
): Promise<BookPermission> {
  const items = (
    await db.query(
      `SELECT DISTINCT ON(campus) campus,readable,printable,version
    FROM school.operating_register_permissions WHERE employee=$1 AND kind=$2 AND ($3='' OR campus IN ('',$3))
    ORDER BY campus,version DESC`,
      [employee, kind, campus],
    )
  ).rows;
  const rights = {
    readable: items.every((r) => r.readable),
    printable: items.every((r) => r.printable),
    version: items.find((r) => r.campus === campus)?.version ?? 0,
  };
  if (kind === 'students') {
    const old = (
      await db.query(
        'SELECT allowed FROM school.register_print_permissions WHERE employee=$1 ORDER BY version DESC LIMIT 1',
        [employee],
      )
    ).rows[0];
    rights.printable &&= old?.allowed ?? true;
  }
  return rights;
}
export async function requireBook(
  db: PoolClient,
  actor: string,
  kind: OperatingKind,
  print = false,
  campus = '',
) {
  const rights = await bookRights(db, actor, kind, campus);
  if (!rights.readable || (print && !rights.printable))
    throw new ForbiddenException(
      print ? '이 장부의 발급·출력 권한이 필요합니다.' : '이 장부의 열람 권한이 필요합니다.',
    );
}
type Source = { source: string; version: number; data: Record<string, string> };
export async function latestSources(db: PoolClient, kind: string, campus = ''): Promise<Source[]> {
  return (
    await db.query<Source>(
      'SELECT DISTINCT ON(source) source,version,data FROM school.operating_register_sources WHERE kind=$1 AND campus=$2 ORDER BY source,version DESC',
      [kind, campus],
    )
  ).rows;
}
function latestByKey(entries: Source[]) {
  return new Map(entries.map((e) => [e.source, e]));
}
function sourceDate(value: string) {
  return value ? registerDay(value) : '';
}
export function readSource(kind: string, raw: unknown) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw))
    throw new BadRequestException('장부 원본을 입력하세요.');
  const input = raw as Record<string, unknown>,
    out: Record<string, string> = {};
  if (kind === 'location')
    return { location: registerText(input.location, 200, '비치 위치'), day: registerDay(input.day) };
  const fields = kind === 'staff' ? staffFields : receiptFields;
  for (const [key, label] of Object.entries(fields))
    out[key] = registerText(input[key] ?? '', key === 'address' ? 240 : 100, label, true);
  if (kind === 'staff') {
    out.campus = campusScope(input.campus);
    if (out.campus === unassignedCampus) throw new BadRequestException('직원 소속 지점을 확인하세요.');
    out.campusEffective = sourceDate(
      registerText(input.campusEffective || (out.campus && out.hired) || '', 10, '지점 적용일', true),
    );
    if (out.campus && (!out.campusEffective || (out.hired && out.campusEffective < out.hired)))
      throw new BadRequestException('소속 지점 적용일을 확인하세요.');
    out.employee = registerText(input.employee ?? '', 100, '직원 계정', true);
    for (const k of ['hired', 'left', 'birth']) sourceDate(out[k]);
    if (out.left && (!out.hired || out.left < out.hired))
      throw new BadRequestException('채용·해임일을 확인하세요.');
  } else {
    for (const k of ['start', 'end', 'birth', 'voucherStart', 'voucherEnd']) sourceDate(out[k]);
    if (out.end && out.start > out.end) throw new BadRequestException('교습기간을 확인하세요.');
    for (const k of ['tuition', 'other', 'external']) {
      if (out[k] && !/^\d{1,9}$/.test(out[k]))
        throw new BadRequestException('금액은 원 단위로 입력하세요.');
      out[k] = String(Number(out[k] || 0));
    }
    if (!['', 'card', 'cash'].includes(out.substitute))
      throw new BadRequestException('대체 전표 종류를 확인하세요.');
  }
  return out;
}
async function staffRows(db: PoolClient, from: string, to: string): Promise<OperatingRow[]> {
  const sources = await latestSources(db, 'staff');
  const staff = await db.query(
    "SELECT m.actor,e.name FROM school.memberships m JOIN school.employees e USING(actor) WHERE m.org=current_setting('school.org') ORDER BY m.actor",
  );
  const assignments = new Map(
    (
      await db.query(
        `SELECT DISTINCT ON(source) source,data->>'campus' AS campus,data->>'campusEffective' AS effective
    FROM school.operating_register_sources WHERE kind='staff' AND nullif(data->>'campusEffective','')::date <= $1
    ORDER BY source,(data->>'campusEffective')::date DESC,version DESC`,
        [to],
      )
    ).rows.map((r) => [r.source, r]),
  );
  const rows: OperatingRow[] = [];
  for (const s of sources) {
    if (s.data.hired && s.data.hired > to) continue;
    const d: Record<string, string> = {
      ...s.data,
      campus: assignments.get(s.source)?.campus ?? '',
      campusEffective: assignments.get(s.source)?.effective ?? '',
      left: s.data.left && s.data.left <= to ? s.data.left : '',
    };
    const missing = Object.entries(staffFields)
      .filter(([k]) => k !== 'left' && !d[k as keyof typeof d])
      .map(([, v]) => v);
    rows.push({
      ...s,
      data: d,
      campus: d.campus,
      name: d.name || '직원 원본',
      day: d.hired,
      cells: Object.keys(staffFields).map((k) => d[k as keyof typeof d] || ''),
      missing,
    });
  }
  for (const m of staff.rows.filter((m) => !sources.some((s) => s.data.employee === m.actor))) {
    rows.push({
      source: 'member/' + m.actor,
      name: m.name,
      day: '',
      version: 0,
      data: { name: m.name, employee: m.actor },
      cells: ['', '', m.name, '', '', '', '', '', '', ''],
      missing: ['채용·해임 원본 확인'],
    });
  }
  return rows.sort(
    (a, b) =>
      a.data.serial?.localeCompare(b.data.serial ?? '', 'ko', { numeric: true }) ||
      a.source.localeCompare(b.source),
  );
}
export function receiptSourceKey(invoice: string, reference: string) {
  return JSON.stringify([invoice, reference]);
}
async function receiptRows(db: PoolClient, from: string, to: string): Promise<OperatingRow[]> {
  const sources = latestByKey(await latestSources(db, 'receipts'));
  const entries = await db.query(
    `SELECT m.invoice,m.reference,m.kind,m.item,m.grouped,m.campus,CASE WHEN m.kind='refund' THEN -m.net ELSE m.net END AS amount,
      e.method,m.title,m.student,s.name,ba.reverses,rev.day::text AS cancelled,
      coalesce((SELECT string_agg(f.reference || ' · ' || (-f.net) || '원', ', ' ORDER BY f.day,f.reference)
      FROM school.operating_receipt_items f WHERE (f.org,f.invoice)=(m.org,m.invoice) AND f.item IS NOT DISTINCT FROM m.item AND f.kind='refund' AND f.day<=$2),'') AS refunds,
      m.day::text FROM school.operating_receipt_items m JOIN billing.entries e USING(org,invoice,reference)
      JOIN school.students s ON (s.org,s.id)=(m.org,m.student)
      LEFT JOIN billing.bank_allocations ba ON (ba.org,ba.invoice)=(m.org,m.invoice) AND 'bank/'||ba.id::text=m.reference
      LEFT JOIN billing.bank_allocations rev ON (rev.org,rev.reverses)=(ba.org,ba.id) AND rev.day<=$2
      WHERE m.day BETWEEN $1 AND $2 ORDER BY m.day,m.invoice,m.reference,m.item`,
    [from, to],
  );
  return entries.rows.map((e) => {
    const source = e.grouped
        ? JSON.stringify([e.invoice, e.reference, e.item])
        : receiptSourceKey(e.invoice, e.reference),
      v = sources.get(source),
      d = v?.data ?? {};
    if (e.kind === 'refund' || e.amount < 0 || e.cancelled) {
      const correction = e.kind === 'refund' ? '환불' : e.amount < 0 ? '배분 정정' : '취소된 원 배분';
      const reference = e.reverses
        ? 'bank/' + e.reverses
        : e.kind === 'refund'
          ? e.reference
          : '취소일 ' + e.cancelled;
      return {
        source,
        day: e.day,
        campus: e.campus,
        invoice: e.invoice,
        student: e.student,
        amount: e.amount,
        version: v?.version ?? 0,
        data: d,
        missing: [],
        excluded: true,
        correction: e.cancelled ? undefined : correction,
        cancelledAllocation: !!e.cancelled,
        name: e.name + ' · ' + correction,
        cells: [
          e.day,
          d.serial ?? '',
          e.name,
          '',
          '',
          '',
          correction,
          reference + ' · ' + Math.abs(e.amount) + '원',
        ],
      };
    }
    const excluded = !!v && Number(d.external) === e.amount && Number(d.tuition) + Number(d.other) === 0;
    const missing: string[] = [];
    if (!excluded) {
      const required: (keyof typeof receiptFields)[] = d.substitute
        ? ['serial', 'subject', 'start', 'end', 'issuer']
        : ['serial', 'registration', 'payer', 'birth', 'subject', 'issuer'];
      for (const key of required) if (!d[key]) missing.push(receiptFields[key]);
      if (
        (d.substitute === 'card' && (e.method === 'bank' || e.method === 'cash')) ||
        (d.substitute === 'cash' && e.method === 'terminal')
      )
        missing.push('원 수납 방식과 대체 전표 종류 대조');
      if (!d.substitute && !d.period && !d.start) missing.push('연월(분기)');
      if (
        d.substitute &&
        (!d.voucher ||
          d.learner !== e.name ||
          !d.subject ||
          d.voucherSubject !== d.subject ||
          !d.start ||
          d.start !== d.voucherStart ||
          !d.end ||
          d.end !== d.voucherEnd)
      )
        missing.push('대체 전표의 번호·학습자 성명·과목·교습기간 대조');
    }
    if (Number(d.external) > 0 && !d.merchant) missing.push('별도 판매자');
    if (!v || Number(d.tuition) + Number(d.other) + Number(d.external) !== e.amount)
      missing.push('원 수납액과 금액 분류');
    return {
      source,
      day: e.day,
      amount: e.amount,
      campus: e.campus,
      invoice: e.invoice,
      student: e.student,
      version: v?.version ?? 0,
      name: e.name + ' · ' + e.title,
      excluded,
      missing,
      data: d,
      cells: [
        e.day,
        d.serial ?? '',
        d.payer || d.learner || '',
        d.subject ?? '',
        d.tuition ?? '',
        d.other ?? '',
        excluded ? '별도 판매' : d.substitute ? '대체 전표' : '별지 제24호',
        e.refunds,
      ],
    };
  });
}
export function periodScope(kind: string, start: unknown, end: unknown, campus?: unknown) {
  if (!['cash', 'receipts', 'staff'].includes(kind)) throw absentRegister();
  const from = registerDay(start),
    to = registerDay(end);
  if (from > to || Date.parse(to) - Date.parse(from) > 366 * 86400000)
    throw new BadRequestException('1년 이내의 점검 기간을 선택하세요.');
  return { kind: kind as IssuedKind, from, to, campus: campusScope(campus) };
}
export async function inspectBook(db: PoolClient, scope: ReturnType<typeof periodScope>) {
  const { kind, from, to, campus } = scope;
  if (campus && campus !== unassignedCampus && !(await registerCampuses(db)).includes(campus))
    throw absentRegister();
  const inCampus = (row: OperatingRow) => !campus || (row.campus || unassignedCampus) === campus;
  let columns: string[], rows: OperatingRow[], summary: string;
  if (kind === 'cash') {
    const cash = await readCashLedger(
      db,
      from,
      to,
      campus === unassignedCampus ? '' : campus,
      campus === unassignedCampus,
    );
    columns = ['거래일', '구분', '거래 내용', '거래·증빙 번호', '지점·과목', '수입', '지출', '누계'];
    let balance = cash.opening;
    rows = cash.rows.map((r) => {
      balance += r.income - r.expense;
      return {
        campus: r.campus,
        source: r.id,
        name: r.label,
        version: 0,
        day: r.day,
        data: { reference: r.reference },
        missing: [],
        cells: [
          r.day,
          r.kind,
          r.label,
          r.reference,
          [r.campus, r.subject].filter(Boolean).join(' · '),
          String(r.income),
          String(r.expense),
          String(balance),
        ],
      };
    });
    summary =
      '기초 ' +
      cash.opening +
      '원 · 수입 ' +
      cash.income +
      '원 · 지출 ' +
      cash.expense +
      '원 · 기말 ' +
      cash.closing +
      '원';
  } else if (kind === 'staff') {
    columns = Object.values(staffFields);
    rows = (await staffRows(db, from, to)).filter(inCampus);
    summary = '기준일 ' + to + ' · ' + rows.length + '건';
  } else {
    columns = [
      '수납일',
      '일련번호',
      '납부자',
      '교습과목',
      '교습비',
      '기타경비',
      '발급 형태',
      '같은 청구의 환불',
    ];
    rows = (await receiptRows(db, from, to)).filter(inCampus);
    summary =
      '원 수납 ' +
      rows.filter((r) => !r.correction).length +
      '건 · 학원 명의 ' +
      rows.filter((r) => !r.excluded).length +
      '건 · 환불·정정 ' +
      rows.filter((r) => r.correction).length +
      '건';
  }
  const organization = (
    await db.query("SELECT name FROM school.organizations WHERE id=current_setting('school.org')")
  ).rows[0].name;
  const snapshot: OperatingSnapshot = {
    ...scope,
    organization,
    template: templates[kind],
    columns,
    rows,
    summary,
  };
  const digest = createHash('sha256').update(JSON.stringify(snapshot)).digest('hex');
  const issues = (
    await db.query<OperatingIssue>(
      'SELECT id,version,issuer,at,reason,digest FROM school.operating_register_issues WHERE (kind,starts,ends,campus)=($1,$2,$3,$4) ORDER BY version DESC',
      [kind, from, to, campus],
    )
  ).rows;
  return { snapshot, digest, issues };
}
