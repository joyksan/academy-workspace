import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  NotFoundException,
} from '@nestjs/common';
import { createHash } from 'node:crypto';
import type { PoolClient } from 'pg';
import type { FastifyReply } from 'fastify';
import sharp from 'sharp';
import { PDFDocument } from 'pdf-lib';
import { isCalendarDay, isCommandId, seoulDay } from '../shared/school.ts';
import { evidenceMaxBytes, type EvidenceCase, type StaffEvidence } from '../shared/evidence.ts';

export const missing = () => new NotFoundException('현재 이 서류를 열 수 없습니다.');
export const invalid = () => new BadRequestException('서류와 입력값을 확인하세요.');
export const changed = () => new ConflictException('서류가 변경됐습니다. 최신 판을 확인하세요.');
export const bounded = (v: unknown, n: number) =>
  typeof v === 'string' && !!v.trim() && v.trim().length <= n && !v.includes('\0');
export const dateOrNull = (v: unknown) => v === null || (typeof v === 'string' && isCalendarDay(v));
export const hash = (v: Buffer | string) => createHash('sha256').update(v).digest('hex');
const commonColumns = `c.org,c.id,c.kind,c.title,c.required_form AS "requiredForm",c.channel,c.keep_until::text AS "keepUntil",
 CASE WHEN v.version IS NULL THEN c.initial_due ELSE v.due END::text AS due, coalesce(v.version,0) version,coalesce(v.state,'requested') state`;
const caseColumns = commonColumns + ',coalesce(v.note,\'\') note,v.file,f.name AS "fileName"';
export const caseTables = ` FROM school.evidence_cases c LEFT JOIN LATERAL(SELECT * FROM school.evidence_revisions x
 WHERE (x.org,x.case_id)=(c.org,c.id) ORDER BY x.version DESC LIMIT 1) v ON true
 LEFT JOIN school.evidence_files f ON(f.org,f.case_id,f.file)=(v.org,v.case_id,v.file)`;
export async function staffCases(db: PoolClient, id: string | null = null) {
  return (
    await db.query<StaffEvidence>(
      'SELECT ' +
        commonColumns +
        `,CASE WHEN current_setting('school.actor') IN (c.custodian,c.reviewer) THEN coalesce(v.note,'') ELSE '' END note,
          CASE WHEN current_setting('school.actor') IN (c.custodian,c.reviewer) THEN v.file END file,f.name AS "fileName"` +
        `,coalesce(c.student,i.student) student,c.inquiry,coalesce(s.name,i.name) name,c.reviewer,
    current_setting('school.actor') IN(c.custodian,c.reviewer) AS "canReview",current_setting('school.actor')=c.custodian AS "canManage",c.custodian,
     NOT EXISTS (SELECT FROM school.memberships m WHERE (m.org,m.actor)=(c.org,c.custodian) AND m.active AND m.role='operator') AS "canTakeOver"  ` +
        caseTables +
        ` LEFT JOIN school.inquiries i ON(i.org,i.id)=(c.org,c.inquiry) LEFT JOIN school.students s ON(s.org,s.id)=(c.org,c.student)
    WHERE ($1::uuid IS NULL OR c.id=$1) ORDER BY c.created_at DESC,c.id`,
      [id],
    )
  ).rows;
}
export async function caseRow(db: PoolClient, org: string, id: string) {
  const row = (
    await db.query<EvidenceCase>(
      'SELECT ' + caseColumns + caseTables + ' WHERE (c.org,c.id)=($1,$2)',
      [org, id],
    )
  ).rows[0];
  if (!row) throw missing();
  return row;
}
export async function decodeEvidence(b: Record<string, unknown>) {
  if (
    !bounded(b.name, 180) ||
    typeof b.data !== 'string' ||
    b.data.length > 4 * Math.ceil(evidenceMaxBytes / 3) ||
    !b.data.length ||
    !/^[A-Za-z0-9+/]+={0,2}$/.test(b.data)
  )
    throw new BadRequestException('PDF·PNG·JPEG 파일을 512KB 이하로 선택하세요.');
  const name = (b.name as string).trim();
  if (/[\/\\\r\n\x00-\x1f]/.test(name)) throw invalid();
  const bytes = Buffer.from(b.data, 'base64');
  if (!bytes.length || bytes.length > evidenceMaxBytes || bytes.toString('base64') !== b.data)
    throw invalid();
  let format: string;
  if (bytes.subarray(0, 5).toString() === '%PDF-' && /\.pdf$/i.test(name)) {
    try {
      const pdf = await PDFDocument.load(bytes, { updateMetadata: false });
      if (!pdf.getPageCount()) throw Error();
    } catch {
      throw new BadRequestException('열 수 있는 PDF 파일로 교체하세요.');
    }
    format = 'application/pdf';
  } else if (
    bytes.subarray(0, 8).equals(Buffer.from('89504e470d0a1a0a', 'hex')) &&
    bytes.subarray(12, 16).toString() === 'IHDR' &&
    /\.png$/i.test(name)
  )
    format = 'image/png';
  else if (
    bytes.subarray(0, 3).equals(Buffer.from('ffd8ff', 'hex')) &&
    bytes.subarray(-2).equals(Buffer.from('ffd9', 'hex')) &&
    /\.jpe?g$/i.test(name)
  )
    format = 'image/jpeg';
  else throw new BadRequestException('파일 형식과 확장자를 확인하고 PDF·PNG·JPEG로 교체하세요.');
  if (format === 'image/png' || format === 'image/jpeg') {
    try {
      const image = sharp(bytes, {
        failOn: 'warning',
        limitInputPixels: 16_000_000,
        animated: false,
      });
      const metadata = await image.metadata();
      if (
        !metadata.width ||
        !metadata.height ||
        metadata.width * metadata.height > 16_000_000 ||
        metadata.format !== (format === 'image/jpeg' ? 'jpeg' : 'png') ||
        (metadata.pages ?? 1) !== 1
      )
        throw Error();
      // Decoding all pixels catches truncation after a valid header. The raw buffer is discarded.
      await image.raw().toBuffer();
    } catch {
      throw new BadRequestException('손상되지 않은 1,600만 화소 이하 PNG·JPEG로 교체하세요.');
    }
  }
  return { name, bytes, format, digest: hash(bytes) };
}
export async function revise(
  db: PoolClient,
  org: string,
  id: string,
  actor: string,
  b: Record<string, unknown>,
  external: boolean,
) {
  if (
    !isCommandId(b?.command) ||
    !Number.isSafeInteger(b.expected) ||
    Number(b.expected) < 0 ||
    !['upload', 'onsite', 'supplement', 'verify'].includes(String(b.action)) ||
    (b.note != null &&
      (typeof b.note !== 'string' || b.note.length > 1000 || b.note.includes('\0'))) ||
    !dateOrNull(b.due ?? null)
  )
    throw invalid();
  if (external && b.action !== 'upload') throw missing();
  await db.query('SELECT pg_advisory_xact_lock(hashtextextended($1,328))', [
    JSON.stringify([org, id]),
  ]);
  const row = await caseRow(db, org, id);
  const file = b.action === 'upload' ? await decodeEvidence(b) : null;
  const note = String(b.note ?? '').trim(),
    signature = hash(
      JSON.stringify([
        b.action,
        b.expected,
        note,
        b.due ?? null,
        file?.name ?? null,
        file?.digest ?? null,
      ]),
    );
  const prior = (
    await db.query(
      'SELECT version,signature FROM school.evidence_revisions WHERE org=$1 AND case_id=$2 AND actor=$3 AND command=$4',
      [org, id, actor, b.command],
    )
  ).rows[0];
  if (prior) {
    if (prior.signature !== signature) throw changed();
    return { version: prior.version };
  }
  if (row.version !== b.expected) throw changed();
  if (
    (b.action === 'upload' && row.channel === 'onsite') ||
    (b.action === 'onsite' && row.channel === 'online')
  )
    throw invalid();
  if (
    (b.action === 'supplement' && !note) ||
    (b.action === 'onsite' && !note) ||
    (row.state === 'verified' && !note)
  )
    throw new BadRequestException('확인 내용 또는 보완·정정 사유를 입력하세요.');
  if (
    (b.action === 'verify' && row.state !== 'submitted') ||
    (b.action === 'supplement' && row.state === 'requested')
  )
    throw changed();
  if (file && row.keepUntil && row.keepUntil < seoulDay())
    throw new BadRequestException('서류 보관 기한을 확인하세요.');
  const state =
    b.action === 'upload' ? 'submitted' : b.action === 'supplement' ? 'supplement' : 'verified';
  let fileId = row.file;
  if (file) {
    fileId = b.command;
    await db.query(
      'INSERT INTO school.evidence_files(org,case_id,file,name,format,digest,bytes) VALUES($1,$2,$3,$4,$5,$6,$7)',
      [org, id, fileId, file.name, file.format, file.digest, file.bytes],
    );
  }
  if (b.action === 'onsite') fileId = null;
  const version = row.version + 1;
  await db.query(
    'INSERT INTO school.evidence_revisions(org,case_id,version,action,state,file,note,due,actor,command,signature) VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11)',
    [
      org,
      id,
      version,
      b.action,
      state,
      fileId,
      note,
      b.action === 'supplement' ? (b.due ?? row.due) : row.due,
      actor,
      b.command,
      signature,
    ],
  );
  return { version };
}
export async function evidenceFile(db: PoolClient, org: string, id: string, file: string) {
  if (!isCommandId(file)) throw missing();
  const row = (
    await db.query(
      `SELECT f.name,f.format,f.bytes FROM school.evidence_files f JOIN school.evidence_cases c ON(c.org,c.id)=(f.org,f.case_id)
    WHERE(f.org,f.case_id,f.file)=($1,$2,$3) AND f.bytes IS NOT NULL AND (c.keep_until IS NULL OR c.keep_until>=(now() AT TIME ZONE 'Asia/Seoul')::date)`,
      [org, id, file],
    )
  ).rows[0];
  if (!row) throw missing();
  return row;
}
export function sendEvidence(
  reply: FastifyReply,
  row: { name: string; format: string; bytes: Buffer },
  preview: boolean,
) {
  return reply
    .type(row.format)
    .header('X-Content-Type-Options', 'nosniff')
    .header('Content-Security-Policy', "sandbox; default-src 'none'")
    .header('Referrer-Policy', 'no-referrer')
    .header(
      'Content-Disposition',
      (preview ? 'inline' : 'attachment') +
        "; filename*=UTF-8''" +
        encodeURIComponent(row.name).replace(/['()*]/g, (c) => '%' + c.charCodeAt(0).toString(16)),
    )
    .send(row.bytes);
}
export async function reviewer(db: PoolClient, id: string, manage = false) {
  if (!isCommandId(id)) throw missing();
  const row = (await staffCases(db, id))[0];
  if (!row) throw missing();
  if (manage ? !row.canManage : !row.canReview)
    throw new ForbiddenException('이 서류의 확인 담당에게 문의하세요.');
  return row;
}
