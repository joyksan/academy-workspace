import { createHash } from 'node:crypto';
import type { PoolClient } from 'pg';
import type {
  Movement,
  SettlementContract,
  SettlementExtra,
  SettlementLine,
  SettlementUnit,
  SettlementPreview,
  SettlementReport,
  Statement,
} from '../shared/settlements.ts';
import { calendarMonthRange } from '../shared/school.ts';

export async function contracts(db: PoolClient) {
  return (
    await db.query<SettlementContract>(`SELECT c.id,c.teacher,e.name,c.starts_on::text AS "startsOn",
    c.ends_on::text AS "endsOn",c.base_amount AS base,c.base_day AS "baseDay",c.rate_bp AS rate,c.reason,c.per_student AS "perStudent",c.per_makeup AS "perMakeup",c.per_renewal AS "perRenewal",
    ARRAY(SELECT cc.class_id FROM billing.settlement_contract_classes cc WHERE (cc.org,cc.contract)=(c.org,c.id) ORDER BY cc.class_id) AS "classIds"
    FROM billing.settlement_contracts c JOIN school.employees e ON e.actor=c.teacher
    ORDER BY c.teacher,c.starts_on,c.id`)
  ).rows;
}
export async function saved(db: PoolClient, month: string): Promise<SettlementPreview | undefined> {
  return (
    await db.query<SettlementPreview>(
      `SELECT report,digest,true AS closed,actor AS "closedBy",at AS "closedAt"
    FROM billing.settlement_closings WHERE month=$1`,
      [month + '-01'],
    )
  ).rows[0];
}

export async function movementRows(db: PoolClient, month: string, late = false) {
  // Rounding the running share, then taking the change, reverses every won on a full refund.
  return (
    await db.query<Movement>(
      `WITH running AS (
    SELECT m.*,sum(net) OVER (PARTITION BY org,item ORDER BY recorded_at,invoice,reference ROWS UNBOUNDED PRECEDING) AS balance
    FROM billing.settlement_movements m
  )
  SELECT m.invoice,m.reference,m.item,coalesce(i.title,doc.title) AS title,m.day::text,m.kind,m.net,
    a.id AS allocation,coalesce(a.version,0) AS version,cl.name AS "className",c.teacher,c.id AS contract,c.rate_bp AS rate,
    (round(m.balance*c.rate_bp/10000::numeric)-round((m.balance-m.net)*c.rate_bp/10000::numeric))::int AS share,
    a.service_from::text AS "serviceFrom",a.service_to::text AS "serviceTo",a.reason AS evidence,
    EXISTS(SELECT FROM billing.settlement_postings sb WHERE sb.org=m.org AND sb.item=m.item) AS "postedBefore",
    to_char(m.day,'YYYY-MM') AS "sourceMonth",coalesce(paid.month,to_char(rc.month,'YYYY-MM')) AS "priorMonth",r.reason AS "carryReason"
  FROM running m JOIN billing.invoices doc ON doc.org=m.org AND doc.id=m.invoice
  LEFT JOIN billing.invoices i ON i.org=m.org AND i.id=m.item
  LEFT JOIN LATERAL (SELECT * FROM billing.settlement_allocations WHERE org=m.org AND invoice=m.item
    ORDER BY version DESC LIMIT 1) a ON true
  LEFT JOIN billing.settlement_contracts c ON c.org=a.org AND c.id=a.contract
  LEFT JOIN school.classes cl ON cl.org=a.org AND cl.id=a.class_id
  LEFT JOIN billing.settlement_postings p ON p.org=m.org AND p.invoice=m.invoice AND p.reference=m.reference AND p.item=m.item
  LEFT JOIN billing.settlement_carries r ON r.org=m.org AND r.invoice=m.invoice AND r.reference=m.reference AND r.item=m.item
  LEFT JOIN billing.settlement_closings rc ON rc.org=r.org AND rc.month=r.source_month
  LEFT JOIN LATERAL (SELECT to_char(min(month),'YYYY-MM') AS month FROM billing.settlement_postings
    WHERE org=m.org AND item=m.item AND kind='receipt' AND m.kind='refund') paid ON true
  WHERE p.month IS NULL AND CASE WHEN $2::boolean THEN
    date_trunc('month',m.day)::date<$1::date AND r.month IS NULL AND EXISTS
      (SELECT FROM billing.settlement_closings z WHERE z.org=m.org AND z.month=date_trunc('month',m.day)::date)
    ELSE coalesce(r.month,date_trunc('month',m.day)::date)=$1::date END
  ORDER BY m.day,m.invoice,m.reference,m.item`,
      [month + '-01', late],
    )
  ).rows;
}
async function contractUnits(db: PoolClient, from: string, to: string) {
  return (
    await db.query<SettlementUnit>(
      `WITH terms AS (
    SELECT c.*,least($2::date,$1::date+c.base_day-1) AS basis FROM billing.settlement_contracts c
    WHERE c.starts_on<=$2 AND c.ends_on>=$1
  ), units AS (
    SELECT c.id AS contract,c.teacher,'student' AS kind,c.basis AS day,cc.class_id,
      json_build_array(e.student,e.starts_on)::text AS source,c.per_student AS unit
    FROM terms c JOIN billing.settlement_contract_classes cc ON (cc.org,cc.contract)=(c.org,c.id)
      JOIN school.enrollments e ON (e.org,e.class_id)=(cc.org,cc.class_id)
    WHERE c.per_student>0 AND c.basis BETWEEN c.starts_on AND c.ends_on AND e.starts_on<=c.basis AND (e.ends_on IS NULL OR e.ends_on>c.basis)
    UNION ALL
    SELECT c.id,c.teacher,'makeup',l.day,l.class_id,l.id,c.per_makeup
    FROM terms c JOIN school.lessons l ON (l.org,l.teacher)=(c.org,c.teacher) WHERE c.per_makeup>0
      AND l.day BETWEEN greatest(c.starts_on,$1::date) AND least(c.ends_on,$2::date) AND l.kind='보강' AND l.cancelled_at IS NULL
      AND EXISTS(SELECT FROM school.makeup_cases m WHERE (m.org,m.target_lesson)=(l.org,l.id) AND m.status='completed')
    UNION ALL
    SELECT c.id,c.teacher,'renewal',r.effective,r.target_class,r.command::text,c.per_renewal
    FROM terms c JOIN billing.settlement_contract_classes cc ON (cc.org,cc.contract)=(c.org,c.id)
    JOIN school.enrollment_changes r ON (r.org,r.target_class)=(cc.org,cc.class_id) WHERE c.per_renewal>0 AND r.action='renew'
      AND r.effective BETWEEN greatest(c.starts_on,$1::date) AND least(c.ends_on,$2::date)
  ) SELECT u.contract,u.teacher,u.kind,u.day::text,cl.name AS "className",u.source,u.unit FROM units u
    JOIN school.classes cl ON cl.org=current_setting('school.org') AND cl.id=u.class_id ORDER BY u.contract,u.kind,u.day,u.class_id,u.source`,
      [from, to],
    )
  ).rows;
}
export async function preview(db: PoolClient, month: string): Promise<SettlementPreview> {
  const frozen = await saved(db, month);
  if (frozen) return frozen;
  const allContracts = await contracts(db);
  const { from, to } = calendarMonthRange(month);
  const movements = await movementRows(db, month);
  const extras = (
    await db.query<SettlementExtra>(
      `SELECT x.id,x.teacher,e.name,x.amount,x.label,x.reason,x.personnel_request AS "personnelRequest",x.original_day::text AS "originalDay"
    FROM billing.settlement_extras x JOIN school.employees e ON e.actor=x.teacher WHERE month=$1 ORDER BY teacher,id`,
      [from],
    )
  ).rows;
  const selected = allContracts.filter(
    (c) => (c.startsOn <= to && c.endsOn >= from) || movements.some((m) => m.contract === c.id),
  );
  const statements = new Map<string, Statement>();
  function add(teacher: string, name: string, line?: SettlementLine) {
    const statement = statements.get(teacher) ?? { teacher, name, month, total: 0, lines: [] };
    if (line) {
      statement.lines.push(line);
      statement.total += line.amount;
    }
    statements.set(teacher, statement);
  }
  for (const c of selected) {
    const day = month + '-' + String(Math.min(c.baseDay, Number(to.slice(-2)))).padStart(2, '0');
    add(
      c.teacher,
      c.name,
      c.startsOn <= day && day <= c.endsOn
        ? { kind: 'base', label: '계약 기본액', amount: c.base, day }
        : undefined,
    );
  }
  let attributed = 0;
  for (const m of movements) {
    if (!m.teacher || !m.contract || m.share === null || m.rate === null) continue;
    const contract = selected.find((c) => c.id === m.contract)!;
    attributed += m.net;
    add(m.teacher, contract.name, {
      kind: m.kind,
      label: m.kind === 'receipt' ? '수납 배분' : '환불 조정',
      amount: m.share,
      net: m.net,
      rate: m.rate,
      day: m.day,
      className: m.className!,
      ...(m.priorMonth ? { originalMonth: m.priorMonth } : {}),
    });
  }
  const units = await contractUnits(db, from, to);
  const lines = new Map<string, { teacher: string; line: SettlementLine }>();
  const labels = { student: '재원생 인당 수당', makeup: '보강 회차 수당', renewal: '재등록 수당' };
  for (const u of units) {
    const group = JSON.stringify([u.contract, u.kind, u.day, u.className]);
    const entry = lines.get(group) ?? {
      teacher: u.teacher,
      line: {
        kind: u.kind,
        label: labels[u.kind],
        className: u.className,
        day: u.day,
        amount: 0,
        count: 0,
        unit: u.unit,
      },
    };
    entry.line.amount += u.unit;
    entry.line.count = (entry.line.count ?? 0) + 1;
    lines.set(group, entry);
  }
  for (const { teacher, line } of lines.values())
    add(teacher, selected.find((c) => c.teacher === teacher)!.name, line);
  for (const x of extras)
    add(x.teacher, x.name, {
      kind: 'extra',
      label: x.label,
      amount: x.amount,
      ...(x.originalDay ? { day: x.originalDay, originalMonth: x.originalDay.slice(0, 7) } : {}),
    });
  const ledger = movements.reduce((n, m) => n + m.net, 0);
  const report: SettlementReport = {
    month,
    contracts: selected,
    extras,
    movements,
    units,
    ledger,
    attributed,
    unresolved: ledger - attributed,
    statements: [...statements.values()].sort((a, b) => a.teacher.localeCompare(b.teacher, 'en')),
  };
  return { report, digest: createHash('sha256').update(JSON.stringify(report)).digest('hex'), closed: false };
}
