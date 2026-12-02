import { BadRequestException, ConflictException, NotFoundException } from '@nestjs/common';
import { createHash } from 'node:crypto';
import type { PoolClient } from 'pg';
import {
  registerTemplate,
  type RegisterProfile,
  type RegisterScope,
  type RegisterStudent,
  type RegisterPreview,
  type RegisterRow,
  type RegisterIssue,
} from '../shared/student-register.ts';
import { isCalendarDay } from '../shared/school.ts';

export const registerMissing = () => new NotFoundException('수강생 대장 원본을 찾을 수 없습니다.');
export const registerConflict = () =>
  new ConflictException('원본이 변경됐습니다. 현재 내용과 판을 다시 확인하세요.');
export function registerText(
  value: unknown,
  limit: number,
  label: string,
  optional = false,
): string {
  if (
    typeof value !== 'string' ||
    value.length > limit ||
    /[\u0000-\u001f\u007f]/u.test(value) ||
    (!optional && !value.trim())
  )
    throw new BadRequestException(label + '을 확인하세요.');
  return value.trim().normalize('NFC');
}
export function registerDay(value: unknown): string {
  if (typeof value !== 'string' || !isCalendarDay(value))
    throw new BadRequestException('달력 날짜를 확인하세요.');
  return value;
}
export function registerScope(classId: unknown, day: unknown, subject: unknown): RegisterScope {
  return {
    classId: registerText(classId, 200, '반'),
    day: registerDay(day),
    subject: registerText(subject ?? '', 100, '교습과목', true),
  };
}
export function readProfile(body: RegisterProfile): RegisterProfile {
  if (
    !body ||
    !Array.isArray(body.periods) ||
    !Array.isArray(body.subjects) ||
    body.periods.length > 200 ||
    body.subjects.length > 2000
  )
    throw new BadRequestException('입퇴원 및 수강 원본을 확인하세요.');
  const periods = body.periods
    .map((p) => ({
      admittedOn: registerDay(p?.admittedOn),
      leftOn: p?.leftOn === null ? null : registerDay(p?.leftOn),
    }))
    .sort((a, b) => a.admittedOn.localeCompare(b.admittedOn));
  for (const [i, p] of periods.entries()) {
    if (
      (p.leftOn && p.leftOn < p.admittedOn) ||
      (i > 0 && (!periods[i - 1].leftOn || periods[i - 1].leftOn! >= p.admittedOn))
    )
      throw new BadRequestException(
        '실제 입원일과 퇴원일을 확인하고 겹치는 학원 재원 기간을 정정하세요.',
      );
  }
  const seen = new Set<string>();
  const subjects = body.subjects
    .map((e) => {
      const classId = registerText(e?.classId, 200, '반'),
        startsOn = registerDay(e?.startsOn),
        key = JSON.stringify([classId, startsOn]);
      if (seen.has(key) || !Array.isArray(e.subjects) || e.subjects.length > 100)
        throw new BadRequestException('수강 원본별 교습과목을 확인하세요.');
      seen.add(key);
      return {
        classId,
        startsOn,
        subjects: [...new Set(e.subjects.map((v) => registerText(v, 100, '교습과목')))].sort(),
      };
    })
    .sort((a, b) => a.classId.localeCompare(b.classId) || a.startsOn.localeCompare(b.startsOn));
  return {
    registrationNumber: registerText(body.registrationNumber, 80, '등록번호', true),
    address: registerText(body.address, 250, '주소', true),
    phone: registerText(body.phone, 60, '전화번호', true),
    periods,
    subjects,
  };
}
const latestProfile = `LEFT JOIN LATERAL (SELECT v.profile,v.version FROM school.register_profiles v WHERE (v.org,v.student)=(s.org,s.id) ORDER BY v.version DESC LIMIT 1) p ON true`;
const empty: RegisterProfile = {
  registrationNumber: '',
  address: '',
  phone: '',
  periods: [],
  subjects: [],
};
export async function registerStudentSource(
  db: PoolClient,
  student: string,
): Promise<RegisterStudent> {
  const result = await db.query(
    `SELECT s.id,s.name,p.profile,coalesce(p.version,0) AS version,
    coalesce((SELECT jsonb_agg(jsonb_build_object('classId',e.class_id,'startsOn',e.starts_on,'endsOn',e.ends_on,'className',c.name) ORDER BY e.starts_on,c.name,c.id)
      FROM school.enrollments e JOIN school.classes c ON (c.org,c.id)=(e.org,e.class_id) WHERE (e.org,e.student)=(s.org,s.id)),'[]'::jsonb) AS enrollments
    FROM school.students s ${latestProfile} WHERE s.id=$1`,
    [student],
  );
  if (!result.rowCount) throw registerMissing();
  const { profile, ...studentRow } = result.rows[0];
  return { ...empty, ...profile, ...studentRow };
}
export const issueColumns =
  'i.id,i.version,i.at AS "issuedAt",i.issuer_name AS issuer,i.reason,i.digest';
interface SourceRow {
  student: string;
  name: string;
  startsOn: string;
  endsOn: string | null;
  profile: RegisterProfile | null;
  version: number;
}
export async function previewRegister(
  db: PoolClient,
  scope: RegisterScope,
): Promise<RegisterPreview> {
  const cls = await db.query('SELECT name,campus FROM school.classes WHERE id=$1', [scope.classId]);
  if (!cls.rowCount) throw registerMissing();
  const sources = await db.query<SourceRow>(
    `SELECT s.id AS student,s.name,e.starts_on::text AS "startsOn",e.ends_on::text AS "endsOn",p.profile,coalesce(p.version,0) AS version
    FROM school.enrollments e JOIN school.students s ON (s.org,s.id)=(e.org,e.student) ${latestProfile}
    WHERE e.class_id=$1 AND e.starts_on<=$2 AND (e.ends_on IS NULL OR e.ends_on>e.starts_on)
    ORDER BY s.name,s.id,e.starts_on`,
    [scope.classId, scope.day],
  );
  const subjects = new Set<string>(),
    rows = new Map<string, RegisterRow>();
  for (const source of sources.rows) {
    const profile = source.profile ?? empty;
    const assigned =
      profile.subjects.find((e) => e.classId === scope.classId && e.startsOn === source.startsOn)
        ?.subjects ?? [];
    const overlapping = profile.periods.filter(
      (p) =>
        (!source.endsOn || p.admittedOn < source.endsOn) &&
        (!p.leftOn || source.startsOn <= p.leftOn),
    );
    // A later enrollment can predate a confirmed new admission or have no matching academy
    // admission on file. Only the first case has evidence for excluding it before that date.
    const periods = overlapping.length
      ? overlapping.filter((p) => p.admittedOn <= scope.day)
      : [{ admittedOn: null, leftOn: null }];
    if (!periods.length) continue;
    for (const s of assigned) subjects.add(s);
    if (scope.subject && assigned.length && !assigned.includes(scope.subject)) continue;
    for (const period of periods) {
      const key = JSON.stringify([source.student, period.admittedOn]);
      const row = rows.get(key) ?? {
        student: source.student,
        name: source.name,
        registrationNumber: profile.registrationNumber,
        address: profile.address,
        phone: profile.phone,
        admittedOn: period.admittedOn,
        leftOn: period.leftOn && period.leftOn <= scope.day ? period.leftOn : null,
        profileVersion: source.version,
        missing: [],
        enrollments: [],
      };
      row.enrollments.push({
        startsOn: source.startsOn,
        endsOn: source.endsOn && source.endsOn <= scope.day ? source.endsOn : null,
        subjects: assigned,
      });
      rows.set(key, row);
    }
  }
  for (const row of rows.values()) {
    row.missing = [
      !row.registrationNumber && '등록번호',
      !row.address && '주소',
      !row.phone && '전화번호',
      !row.admittedOn && '입원일',
      row.enrollments.some((e) => !e.subjects.length) && '교습과목',
    ].filter((s): s is string => !!s);
  }
  const snapshot = {
    ...scope,
    className: cls.rows[0].name,
    campus: cls.rows[0].campus,
    template: registerTemplate,
    rows: [...rows.values()],
  };
  const digest = createHash('sha256').update(JSON.stringify(snapshot)).digest('hex');
  const issues = await db.query<RegisterIssue>(
    `SELECT ${issueColumns} FROM school.register_issues i WHERE (i.class_id,i.day,i.subject)=($1,$2,$3) ORDER BY i.version DESC`,
    [scope.classId, scope.day, scope.subject],
  );
  return { snapshot, digest, issues: issues.rows, subjects: [...subjects].sort() };
}
