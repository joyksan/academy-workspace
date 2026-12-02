import { appendFileSync, existsSync, writeFileSync } from 'node:fs';
import { randomBytes } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { Pool } from 'pg';
import { runMigrations } from '../server/migrations.ts';
import { provisionSchool, staffAccounts } from './provision-school.mjs';
const secret = () => randomBytes(32).toString('hex');
const runtimeFile = '.env.local';
const ownerFile = '.db-owner.env';
const accountsFile = '.staff-accounts.env';
const privateOptions = { mode: 0o600, flag: 'wx' };
if (!existsSync(runtimeFile)) {
  writeFileSync(
    runtimeFile,
    'STAFF_DATABASE_URL=postgresql://staff_app:' + secret() + '@127.0.0.1:55447/staff_prototype\nSTAFF_WEB_PORT=4327\nSTAFF_ORIGIN=http://127.0.0.1:4327\n',
    privateOptions,
  );
}
if (!existsSync(ownerFile))
  writeFileSync(ownerFile, 'STAFF_OWNER_PASSWORD=' + secret() + '\n', privateOptions);
process.loadEnvFile(runtimeFile);
if (!process.env.STAFF_AUTH_SECRET) {
  const authSecret = secret();
  appendFileSync(runtimeFile, '\nSTAFF_AUTH_SECRET=' + authSecret + '\n');
  process.env.STAFF_AUTH_SECRET = authSecret;
}
process.loadEnvFile(ownerFile);
execFileSync('docker', ['compose', '--env-file', ownerFile, 'up', '-d', '--wait'], { stdio: 'inherit' });
const url = new URL(process.env.STAFF_DATABASE_URL);
const password = decodeURIComponent(url.password);
url.username = 'staff_owner';
url.password = process.env.STAFF_OWNER_PASSWORD;
const pool = new Pool({ connectionString: url.toString() });
const client = await pool.connect();
try {
  await client.query('BEGIN');
  if (!process.env.STAFF_MERCHANT_ENCRYPTION_KEY) {
    const table = await client.query("SELECT to_regclass('billing.toss_connections') AS present");
    if (
      table.rows[0].present &&
      (await client.query('SELECT 1 FROM billing.toss_connections LIMIT 1')).rowCount
    )
      throw Error('등록된 상점에 사용한 STAFF_MERCHANT_ENCRYPTION_KEY를 복원해 주세요.');
    const key = secret();
    appendFileSync(runtimeFile, '\nSTAFF_MERCHANT_ENCRYPTION_KEY=' + key + '\n');
    process.env.STAFF_MERCHANT_ENCRYPTION_KEY = key;
  }
  const role = await client.query("SELECT 1 FROM pg_roles WHERE rolname='staff_app'");
  if (!role.rowCount) {
    const quoted = await client.query(
      "SELECT format('CREATE ROLE staff_app LOGIN PASSWORD %L', $1::text) AS ddl",
      [password],
    );
    await client.query(quoted.rows[0].ddl);
  }
  await runMigrations(client, { through: '0001', inTransaction: true });
  if (!existsSync(accountsFile)) {
    const authTable = await client.query(`SELECT to_regclass('staff_auth."user"') AS present`);
    if (authTable.rows[0].present) {
      const existing = await client.query(
        'SELECT 1 FROM staff_auth."user" WHERE email=ANY($1::text[]) LIMIT 1',
        [staffAccounts.map((account) => account.email)],
      );
      if (existing.rowCount) throw Error('기존 가명 계정의 .staff-accounts.env를 복원해 주세요.');
    }
  }
  await client.query('COMMIT');
} catch (e) {
  await client.query('ROLLBACK');
  throw e;
} finally {
  client.release();
  await pool.end();
}
if (!existsSync(accountsFile))
  writeFileSync(
    accountsFile,
    staffAccounts
      .map((a) => '# ' + a.name + ' · ' + a.email + '\n' + a.key + '=' + secret().slice(0, 20) + '\n')
      .join('\n'),
    privateOptions,
  );
process.loadEnvFile(accountsFile);
await provisionSchool(url.toString(), process.env);
console.log('가명 직원 DB 준비 완료 · 로그인 정보는 .staff-accounts.env');
