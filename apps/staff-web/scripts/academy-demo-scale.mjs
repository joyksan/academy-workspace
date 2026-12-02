import { randomBytes } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { authPool, staffAuth } from '../server/identity.ts';

process.loadEnvFile('.env.local');
process.loadEnvFile('.db-owner.env');
const url = new URL(process.env.STAFF_DATABASE_URL);
if (!['127.0.0.1', 'localhost'].includes(url.hostname) || url.port !== '55447' ||
    !/^\/(?:staff_prototype|staff_demo_check_[a-f0-9]+)$/.test(url.pathname)) {
  throw new Error('가명 학원 확장은 이 Mac의 직원 시연 DB에서 실행하세요.');
}
url.username = 'staff_owner';
url.password = process.env.STAFF_OWNER_PASSWORD;

const employeesByRole = {
  operator: ['강문정', '김혜원', '유정민'],
  teacher: ['배예은', '최민혁', '심지혜', '유선우', '조은비', '한재원', '서지현', '장유나', '고현수', '임민서', '박예지', '양현준'],
  assistant: ['신하영', '이준혁', '정수빈'],
};
const employees = Object.entries(employeesByRole).flatMap(([role, names]) =>
  names.map((name, index) => ({ role, name, actor: `DA-${role}-${String(index + 1).padStart(2, '0')}` })),
);
const pool = authPool(url.toString());
const auth = staffAuth(pool, true);
const db = await pool.connect();
try {
  await db.query('BEGIN');
  await db.query("SELECT pg_advisory_xact_lock(hashtext('staff-academy-demo-scale-A'))");
  const seeded = await db.query("SELECT 1 FROM school.classes WHERE org='A' AND id='DA-01'");
  if (!seeded.rowCount) {
    for (const { actor, name, role } of employees) {
      const email = `${actor.toLowerCase()}@academy.example`;
      const { rows } = await db.query('SELECT id FROM staff_auth."user" WHERE email=$1', [email]);
      const authId = rows[0]?.id ?? (await auth.api.signUpEmail({
        body: { email, name, password: randomBytes(32).toString('base64url') },
      })).user.id;
      await db.query('INSERT INTO school.employees(actor,auth_id,name) VALUES($1,$2,$3)', [actor, authId, name]);
      await db.query("INSERT INTO school.memberships(org,actor,role) VALUES('A',$1,$2)", [actor, role]);
    }
    await db.query(readFileSync(new URL('./academy-demo-scale.sql', import.meta.url), 'utf8'));
  }
  const { rows: [counts] } = await db.query(`SELECT
    (SELECT count(*)::int FROM school.memberships WHERE org='A' AND active) AS employees,
    (SELECT count(*)::int FROM school.students WHERE org='A') AS students`);
  if (!seeded.rowCount && (counts.employees !== 20 || counts.students !== 200)) {
    throw new Error('기존 학원 A 인원과 시연 추가분을 다시 확인하세요.');
  }
  await db.query('COMMIT');
  console.log(`가명 학원 A ${seeded.rowCount ? '기존 기록 유지' : '확장 완료'} · 직원 ${counts.employees}명 · 학생 ${counts.students}명`);
} catch (error) {
  await db.query('ROLLBACK');
  throw error;
} finally {
  db.release();
  await pool.end();
}
