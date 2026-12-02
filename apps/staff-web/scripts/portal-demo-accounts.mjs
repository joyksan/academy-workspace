import { randomBytes } from 'node:crypto';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { mergePortalAccountEnv, portalAccountEnv, readPortalAccountEnv } from './portal-account-env.mjs';
import { verifyPassword } from 'better-auth/crypto';
import { authPool, staffAuth } from '../server/identity.ts';

const guardians = [
  { name: '가명 보호자 가', email: 'guardian-a@academy.example', key: 'GUARDIAN_A_PASSWORD' },
  { name: '가명 보호자 나', email: 'guardian-b@academy.example', key: 'GUARDIAN_B_PASSWORD' },
];
function validTarget(url, disposable, review) {
  const expected = disposable
    ? /^\/staff_check_[0-9a-f]{16}$/.test(url.pathname)
    : url.pathname === (review ? '/staff_review_p4_b21ad409' : '/staff_prototype');
  if (
    url.protocol !== 'postgresql:' ||
    !['localhost', '127.0.0.1'].includes(url.hostname) ||
    url.port !== '55447' ||
    !expected
  )
    throw Error('보호자 가명 계정은 지정된 로컬 가명 DB에서만 준비합니다.');
}
export async function prepareGuardianDemo({ ownerUrl, file = portalAccountEnv, disposable = false, review = false }) {
  const url = new URL(ownerUrl);
  validTarget(url, disposable, review);
  if (disposable && file === portalAccountEnv) throw Error('임시 검증의 보호자 계정 파일 경로를 지정해 주세요.');
  const pool = authPool(url.href),
    db = await pool.connect();
  try {
    await db.query("SELECT pg_advisory_lock(hashtext('staff-guardian-demo-install'))");
    const installed = (await db.query("SELECT to_regclass('school.guardian_accounts') IS NOT NULL AS ready"))
      .rows[0].ready;
    if (!installed) throw Error('로컬 학원 DB에 Phase 2 마이그레이션을 먼저 적용해 주세요.');
    const users = (
      await db.query(
        `SELECT u.email,a.password FROM staff_auth."user" u
      LEFT JOIN staff_auth.account a ON a."userId"=u.id AND a."providerId"='credential' WHERE u.email=ANY($1::text[])`,
        [guardians.map((g) => g.email)],
      )
    ).rows;
    const values = readPortalAccountEnv(file);
    for (const g of guardians) {
      if (!Object.hasOwn(values,g.key) && users.some((u) => u.email === g.email))
        throw Error('기존 가명 보호자 계정 파일을 복원해 주세요.');
      if (Object.hasOwn(values,g.key) && !/^[0-9a-f]{48}$/.test(values[g.key]))
        throw Error('기존 가명 보호자 계정 파일을 확인해 주세요.');
    }
    // Reuse only the credentials issued to this installation, including after an interrupted first run.
    for (const u of users) {
      const g = guardians.find((g) => g.email === u.email);
      if (!u.password || !(await verifyPassword({ hash: u.password, password: values[g.key] })))
        throw Error('DB와 일치하는 기존 가명 보호자 계정 파일을 확인해 주세요.');
    }
    mergePortalAccountEnv(Object.fromEntries(guardians.flatMap((g) => [
      [g.key.replace('_PASSWORD','_EMAIL'),g.email],
      [g.key,values[g.key] ??= randomBytes(24).toString('hex')],
    ])),file);
    const auth = staffAuth(pool, true);
    for (const g of guardians) {
      if (!users.some((u) => u.email === g.email))
        await auth.api.signUpEmail({ body: { name: g.name, email: g.email, password: values[g.key] } });
    }
    return guardians.map((g) => g.email);
  } finally {
    try {
      await db.query("SELECT pg_advisory_unlock(hashtext('staff-guardian-demo-install'))");
    } finally {
      db.release();
      await pool.end();
    }
  }
}
if (process.argv[1] && pathToFileURL(resolve(process.argv[1])).href === import.meta.url) {
  process.loadEnvFile('.env.local');
  process.loadEnvFile('.db-owner.env');
  const url = new URL(process.env.STAFF_DATABASE_URL);
  validTarget(url, false);
  url.username = 'staff_owner';
  url.password = process.env.STAFF_OWNER_PASSWORD;
  await prepareGuardianDemo({ ownerUrl: url.href });
  console.log('가명 보호자 계정 준비 완료 · 로그인 정보는 앱 폴더의 .env');
}
