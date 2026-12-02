import { readFileSync } from 'node:fs';
import { Pool } from 'pg';

process.loadEnvFile('.env.local');
process.loadEnvFile('.db-owner.env');
const url = new URL(process.env.STAFF_DATABASE_URL);
if (!['127.0.0.1', 'localhost'].includes(url.hostname) ||
    url.port !== '55447' || url.pathname !== '/staff_prototype') {
  throw new Error('학원 C 시연은 로컬 staff_prototype DB에 설치합니다.');
}
url.username = 'staff_owner';
url.password = process.env.STAFF_OWNER_PASSWORD;

const pool = new Pool({ connectionString: url.toString() });
const db = await pool.connect();
try {
  await db.query('BEGIN');
  await db.query("SELECT pg_advisory_xact_lock(hashtext('staff-academy-demo-C'))");
  const { rowCount } = await db.query(
    "INSERT INTO school.organizations(id,name) VALUES('C','학원 C') ON CONFLICT DO NOTHING RETURNING id",
  );
  if (rowCount === 1) {
    await db.query(readFileSync(new URL('./academy-demo.sql', import.meta.url), 'utf8'));
  } else {
    const existing = await db.query("SELECT 1 FROM school.classes WHERE org='C' AND id='C-READ-A'");
    if (!existing.rowCount) throw new Error('학원 C 주소가 이미 사용 중입니다.');
  }
  await db.query('COMMIT');
  console.log(rowCount === 1 ? '가명 학원 C 설치 완료' : '가명 학원 C 기존 기록 유지');
} catch (error) {
  await db.query('ROLLBACK');
  throw error;
} finally {
  db.release();
  await pool.end();
}
