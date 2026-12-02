import { createHash } from 'node:crypto';
import type { PoolClient } from 'pg';
import { isCalendarDay } from '../shared/school.ts';
import {
  feeConditions,
  feeUnits,
  type FeePolicy,
  type FeeRow,
  type FeeRule,
  type FeeSettings,
  type FeeSnapshot,
} from '../shared/rate-policy.ts';
import { creditBalances, feeInvalid, feeNumber, feeText } from './rate-policy-credit.ts';

export const feeDay = (day: unknown): day is string => typeof day === 'string' && isCalendarDay(day);
const interval = (from: unknown, until: unknown) =>
  feeDay(from) && (until === null || (feeDay(until) && until >= from));
const inPeriod = (day: string, from: string, until: string | null) =>
  day >= from && (!until || day <= until);
export function validFeeSettings(s: FeeSettings): boolean {
  if (
    !s ||
    !interval(s.from, s.until) ||
    !Object.hasOwn(feeUnits, s.unit) ||
    !feeNumber(s.amount, 1, 999999999) ||
    !feeNumber(s.basisDay, 1, 31) ||
    !feeNumber(s.dueDay, 1, 31) ||
    [s.credit, s.scheduled, s.retroactive].some((flag) => typeof flag !== 'boolean') ||
    (s.material !== undefined && typeof s.material !== 'boolean') ||
    !Array.isArray(s.rules) ||
    s.rules.length > 16
  )
    return false;
  const keys = new Set<string>(),
    priorities = new Set<number>();
  return s.rules.every((r: FeeRule) => {
    if (
      !r ||
      !Object.hasOwn(feeConditions, r.kind) ||
      !interval(r.from, r.until) ||
      typeof r.stack !== 'boolean' ||
      !feeNumber(r.amount, 1, 999999999) ||
      !feeNumber(r.priority, 1, 1000) ||
      priorities.has(r.priority) ||
      (r.kind === 'scholarship' ? !feeText(r.policy, 120) : r.policy !== '')
    )
      return false;
    const key = JSON.stringify([r.kind, r.policy]);
    if (keys.has(key)) return false;
    keys.add(key);
    priorities.add(r.priority);
    return true;
  });
}
export function monthBounds(cycle: string) {
  if (!feeDay(cycle) || !cycle.endsWith('-01')) throw feeInvalid();
  const end = new Date(cycle + 'T00:00:00Z');
  end.setUTCMonth(end.getUTCMonth() + 1, 0);
  return { end: end.toISOString().slice(0, 10), days: end.getUTCDate() };
}
const atDay = (month: string, day: number, max: number) =>
  month.slice(0, 8) + String(Math.min(day, max)).padStart(2, '0');
export const feeDigest = (obj: unknown) =>
  createHash('sha256').update(JSON.stringify(obj)).digest('hex');
export const feeKey = (item: string, student: string, start: string) =>
  feeDigest([item, student, start]);
export async function listFeePolicies(db: PoolClient, org: string, through: string | null = null) {
  return (
    await db.query<FeePolicy>(
      `SELECT DISTINCT ON(i.id) i.id,i.class_id AS "classId",c.name AS "className",i.item,p.version,p.settings
    FROM billing.fee_items i JOIN school.classes c ON(c.org,c.id)=(i.org,i.class_id) JOIN billing.fee_policies p ON(p.org,p.item)=(i.org,i.id)
    WHERE i.org=$1 AND ($2::date IS NULL OR (p.settings->>'from')::date<=$2) ORDER BY i.id,p.version DESC`,
      [org, through],
    )
  ).rows;
}
type StudentSource = {
  student: string;
  name: string;
  startsOn: string;
  endsOn: string | null;
  lessons: string[];
  siblings: string[];
  courses: string[];
  decisions: { policy: string; caseId: string; decision: string; version: number }[];
  payers: { id: string; name: string }[];
};
async function candidates(
  db: PoolClient,
  org: string,
  p: FeePolicy,
  cycle: string,
  end: string,
  basis: string,
  student?: string,
) {
  return (
    await db.query<StudentSource>(
      `SELECT e.student,s.name,e.starts_on::text AS "startsOn",e.ends_on::text AS "endsOn",
  ARRAY(SELECT l.id FROM school.lessons l WHERE (l.org,l.class_id)=(e.org,e.class_id) AND l.cancelled_at IS NULL AND l.kind='정규'
    AND l.day BETWEEN greatest($3::date,e.starts_on,$7::date) AND least($4::date,coalesce(e.ends_on-1,$4::date),coalesce($8::date,$4::date)) ORDER BY l.day,l.starts_at,l.id) lessons,
  ARRAY(SELECT other FROM (SELECT DISTINCT ON(f.first_student,f.second_student) CASE WHEN f.first_student=e.student THEN f.second_student ELSE f.first_student END other,f.linked
    FROM school.sibling_changes f WHERE f.org=e.org AND e.student IN(f.first_student,f.second_student) ORDER BY f.first_student,f.second_student,f.version DESC) family
    WHERE linked AND EXISTS(SELECT FROM school.enrollments z WHERE z.org=e.org AND z.student=other AND z.starts_on<=anchor.effective_day AND (z.ends_on IS NULL OR z.ends_on>anchor.effective_day)) ORDER BY other) siblings,
  ARRAY(SELECT DISTINCT subject FROM (SELECT x.profile FROM school.register_profiles x WHERE (x.org,x.student)=(e.org,e.student) ORDER BY x.version DESC LIMIT 1) profile
    CROSS JOIN LATERAL jsonb_array_elements(profile.profile->'subjects') reg
    CROSS JOIN LATERAL jsonb_array_elements_text(reg->'subjects') subjects(subject)
    JOIN school.enrollments z ON (z.org,z.student)=(e.org,e.student) AND z.class_id=reg->>'classId' AND z.starts_on=(reg->>'startsOn')::date
    WHERE z.starts_on<=anchor.effective_day AND (z.ends_on IS NULL OR z.ends_on>anchor.effective_day) ORDER BY subject) courses,
  coalesce((SELECT jsonb_agg(jsonb_build_object('policy',d.policy,'decision',d.decision,'caseId',d.case_id,'version',d.version) ORDER BY d.policy,d.decision)
   FROM (SELECT DISTINCT ON(d1.decision) d1.* FROM school.evidence_decisions d1 WHERE (d1.org,d1.student)=(e.org,e.student) AND d1.kind='scholarship'
     ORDER BY d1.decision,d1.version DESC) d WHERE d.state='approved' AND d.invoice IS NULL AND (d.class_id,d.enrollment_start)=(e.class_id,e.starts_on)
     AND anchor.effective_day BETWEEN d.starts_on AND d.ends_on AND d.basis=(SELECT max(r.version) FROM school.evidence_revisions r WHERE (r.org,r.case_id)=(d.org,d.case_id))), '[]') decisions,
  coalesce((SELECT jsonb_agg(jsonb_build_object('id',g.id,'name',g.name) ORDER BY g.name,g.id) FROM school.guardians g
    WHERE g.org=e.org AND EXISTS(SELECT FROM school.guardian_links k WHERE (k.org,k.guardian,k.student)=(g.org,g.id,e.student) AND k.billing
      AND k.starts_on<=(now() AT TIME ZONE 'Asia/Seoul')::date AND (k.ends_on IS NULL OR k.ends_on>(now() AT TIME ZONE 'Asia/Seoul')::date))), '[]') payers
 FROM school.enrollments e JOIN school.students s ON(s.org,s.id)=(e.org,e.student) CROSS JOIN LATERAL (SELECT CASE WHEN $9='package' THEN e.starts_on ELSE $5::date END AS effective_day) anchor
 WHERE e.org=$1 AND e.class_id=$2 AND e.starts_on<=$4 AND
 (e.ends_on IS NULL OR e.ends_on>$3) AND ($6::text IS NULL OR e.student=$6) ORDER BY s.name,e.student,e.starts_on`,
      [
        org,
        p.classId,
        cycle,
        end,
        basis,
        student ?? null,
        p.settings.from,
        p.settings.until,
        p.settings.unit,
      ],
    )
  ).rows;
}
export async function feePreview(
  db: PoolClient,
  org: string,
  cycle: string,
  onlyItem?: string,
  onlyStudent?: string,
): Promise<FeeRow[]> {
  const { end, days } = monthBounds(cycle),
    rows: FeeRow[] = [];
  const policies = await listFeePolicies(db, org, end);
  for (const p of policies) {
    const s = p.settings,
      basis = atDay(cycle, s.basisDay, days);
    for (const c of await candidates(db, org, p, cycle, end, basis, onlyStudent)) {
      const day = s.unit === 'package' ? c.startsOn : basis;
      if (
        !inPeriod(day, s.from, s.until) ||
        (s.unit === 'package' && c.startsOn.slice(0, 7) !== cycle.slice(0, 7)) ||
        (s.unit === 'month' && (c.startsOn > basis || (c.endsOn && c.endsOn <= basis)))
      )
        continue;
      const units = s.unit === 'lesson' ? c.lessons.length : 1,
        gross = units * s.amount;
      if (!units) continue;
      if (!feeNumber(gross, 1, 999999999)) throw feeInvalid();
      let remaining = gross;
      const discounts: FeeSnapshot['discounts'] = [];
      for (const r of [...s.rules].sort((a, b) => a.priority - b.priority)) {
        if (!inPeriod(day, r.from, r.until)) continue;
        const sources =
          r.kind === 'sibling'
            ? c.siblings
            : r.kind === 'multiple'
              ? c.courses.length > 1
                ? c.courses
                : []
              : c.decisions
                  .filter((d) => d.policy === r.policy)
                  .map((d) => [d.caseId, d.decision, d.version].join('/'));
        if (!sources.length || (!r.stack && discounts.length)) continue;
        const applied = Math.min(r.amount, remaining);
        discounts.push({ ...r, applied, sources });
        remaining -= applied;
        if (!remaining || !r.stack) break;
      }
      const credits: FeeSnapshot['credits'] = [];
      const snapshot: FeeSnapshot = {
        item: p.id,
        title: p.item,
        student: c.student,
        name: c.name,
        classId: p.classId,
        className: p.className,
        startsOn: c.startsOn,
        cycle,
        day,
        due: atDay(cycle, s.dueDay, days),
        version: p.version,
        settings: s,
        units,
        lessons: s.unit === 'lesson' ? c.lessons : [],
        gross,
        eligible: { sibling: c.siblings, multiple: c.courses.length > 1 ? c.courses : [] },
        discounts,
        discount: discounts.reduce((sum, r) => sum + r.applied, 0),
        credits,
        credit: credits.reduce((sum, r) => sum + r.applied, 0),
        net: remaining,
      };
      rows.push({
        ...snapshot,
        key: feeKey(p.id, c.student, c.startsOn),
        digest: feeDigest([snapshot, c.payers]),
        payers: c.payers,
        occurrence: null,
        invoice: null,
        voided: false,
      });
    }
  }
  const saved = await db.query(
    `SELECT o.id,o.invoice,o.snapshot,o.digest,o.guardian,g.name, v.occurrence IS NOT NULL voided FROM billing.fee_occurrences o
 JOIN school.guardians g ON(g.org,g.id)=(o.org,o.guardian) LEFT JOIN billing.fee_voids v ON(v.org,v.occurrence)=(o.org,o.id)
 WHERE o.org=$1 AND o.cycle=$2 AND ($3::text IS NULL OR o.student=$3)`,
    [org, cycle, onlyStudent ?? null],
  );
  const results = new Map(rows.map((r) => [r.key, r]));
  for (const hit of saved.rows) {
    const s: FeeSnapshot = hit.snapshot,
      key = feeKey(s.item, s.student, s.startsOn);
    results.set(key, {
      ...s,
      key,
      digest: hit.digest,
      payers: [{ id: hit.guardian, name: hit.name }],
      occurrence: hit.id,
      invoice: hit.invoice,
      voided: hit.voided,
    });
  }
  const sorted = [...results.values()].sort(
    (a, b) =>
      a.name.localeCompare(b.name, 'ko') ||
      a.title.localeCompare(b.title, 'ko') ||
      a.key.localeCompare(b.key),
  );
  const balances = new Map<string, Awaited<ReturnType<typeof creditBalances>>>();
  for (const r of sorted) {
    if (r.occurrence || !r.settings.credit) continue;
    if (!balances.has(r.student)) balances.set(r.student, await creditBalances(db, org, r.student));
    for (const lot of balances.get(r.student)!) {
      if (!r.net) break;
      const applied = Math.min(lot.remaining, r.net);
      if (applied) {
        r.credits.push({ ...lot, applied });
        r.net -= applied;
        r.credit += applied;
        lot.remaining -= applied;
      }
    }
    const { key, digest, payers, occurrence, invoice, voided, ...snapshot } = r;
    r.digest = feeDigest([snapshot, payers]);
  }
  return onlyItem ? sorted.filter((r) => r.item === onlyItem) : sorted;
}
