import { spawn } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { createServer } from 'node:net';
import { Pool } from 'pg';
import { runMigrations } from '../server/migrations.ts';
import { provisionSchool, staffAccounts } from './provision-school.mjs';

process.loadEnvFile('.env.local');
process.loadEnvFile('.db-owner.env');
const appUrl = new URL(process.env.STAFF_DATABASE_URL);
const ownerUrl = new URL(appUrl);
ownerUrl.username = 'staff_owner';
ownerUrl.password = process.env.STAFF_OWNER_PASSWORD;
const admin = new Pool({ connectionString: ownerUrl.toString() });
const name = 'staff_check_' + randomBytes(8).toString('hex');
const checks = new Map([
  ['--phase5-access-browser', 'tests/phase5-access-browser.mjs'],
  ['--groups', 'tests/invoice-groups.mjs'],
  ['--browser', 'tests/school-browser.mjs'],
  ['--phase2-browser', 'tests/phase2-browser.mjs'],
  ['--phase3-browser', 'tests/phase3-browser.mjs'],
  ['--phase4-browser', 'tests/phase4-browser.mjs'],
  ['--restore', 'tests/restore.mjs'],
  ['--files', 'tests/browser.mjs'],
  ['--appearance', 'tests/desk-appearance.mjs'],
]);
const scenario = checks.get(process.argv[2]);
const singleSuite = process.argv[2] === '--suite' ? process.argv[3] : null;
if (process.argv[2] && !scenario && !/^[a-z0-9-]+$/.test(singleSuite ?? '')) {
  throw new Error('Choose a registered check or --suite <server-test-name>.');
}
if (scenario?.endsWith('browser.mjs')) await import('./check-ui-controls.mjs');
process.env.STAFF_PG_MODE = 'local';
delete process.env.STAFF_TOSS_TEST_MERCHANTS;
process.env.STAFF_MERCHANT_ENCRYPTION_KEY = randomBytes(32).toString('hex');
process.env.STAFF_ALIM_MODE = 'local';
async function run(command, args) {
  const child = spawn(command, args, { stdio: 'inherit', env: process.env });
  await new Promise((resolve, reject) => {
    child.once('error', reject);
    child.once('exit', (code) => (code === 0 ? resolve() : reject(Error(command + ' 종료 코드 ' + code))));
  });
}
async function freePort() {
  const socket = createServer();
  await new Promise((r) => socket.listen(0, '127.0.0.1', r));
  const { port } = socket.address();
  await new Promise((r) => socket.close(r));
  return port;
}
try {
  await admin.query('CREATE DATABASE ' + name);
  try {
    appUrl.pathname = ownerUrl.pathname = '/' + name;
    process.env.STAFF_DATABASE_URL = appUrl.toString();
    process.env.STAFF_TEST_OWNER_URL = ownerUrl.toString();
    process.env.STAFF_AUTH_SECRET = randomBytes(32).toString('hex');
    process.env.STAFF_ORIGIN = 'http://127.0.0.1:' + (await freePort());
    for (const a of staffAccounts) process.env[a.key] = randomBytes(16).toString('hex');
    const owner = new Pool({ connectionString: ownerUrl.toString() });
    try {
      await runMigrations(owner, { through: '0001' });
    } finally {
      await owner.end();
    }
    // Upgrade enrolled Phase 1 pupils, guardians and lessons before exercising Phase 2.
    await provisionSchool(ownerUrl.toString(), process.env, { through: '0015' });
    const upgrade = new Pool({ connectionString: ownerUrl.toString() });
    try {
      await runMigrations(upgrade);
    } finally {
      await upgrade.end();
    }
    if (scenario) {
      await run(process.execPath, [scenario]);
    } else {
      // Each suite starts with the same roster, accounts and empty ledgers.
      const suites = [
        ['billing', 'billing-notices', 'consultations', 'desk', 'outbox-migrations', 'platform', 'school'],
        ['admissions'],
        ['level-tests'],
        ['class-waitlist'],
        ['lesson-schedule'],
        ['textbook-stock', 'textbook-stock-plan'],
        ['attendance-device'],
        ['shuttle-dispatch'],
        ['makeup'],
        ['schedule-series'],
        ['enrollment-operations'],
        ['academic-requests'],
        ['admissions-evidence'],
        ['exam-assignment'],
        ['student-register'],
        ['learning'],
        ['learning-evidence'],
        ['portal'],
        ['settlement'],
        ['phase2-chain'],
        ['supplier-accounts'],
        ['rate-policy'],
        ['bank-reconciliation'],
        ['personnel'],
        ['phase4-month'],
        ['operating-registers'],
      ];
      for (const suite of singleSuite ? [[singleSuite]] : suites) {
        const isolated = 'staff_check_' + randomBytes(8).toString('hex');
        await admin.query('CREATE DATABASE ' + isolated + ' TEMPLATE ' + name);
        try {
          process.env.STAFF_DATABASE_URL = new URL('/' + isolated, appUrl).href;
          process.env.STAFF_TEST_OWNER_URL = new URL('/' + isolated, ownerUrl).href;
          await run(process.execPath, [
            '--test',
            '--test-concurrency=1',
            ...suite.map((s) => 'dist/server/' + s + '.test.js'),
          ]);
        } finally {
          await admin.query('DROP DATABASE ' + isolated);
        }
      }
    }
  } finally {
    await admin.query('DROP DATABASE ' + name);
  }
} finally {
  await admin.end();
}
