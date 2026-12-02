import 'reflect-metadata';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { randomBytes, randomUUID } from 'node:crypto';
import { Pool } from 'pg';
import type { FastifyInstance } from 'fastify';
import { getMigrations } from 'better-auth/db/migration';
import { buildServer } from './api.ts';
import { saveConsultation } from './consultations.ts';
import { authPool, staffAuth } from './identity.ts';
import { listMigrations, MigrationChecksumError, runMigrations } from './migrations.ts';
import { NoticeGateway } from './notice-gateway.ts';
import { OutboxWorker } from './outbox.ts';
import { SchoolStore } from './school.ts';

async function schemaSnapshot(pool: Pool) {
  const tables = await pool.query(
    `SELECT schemaname, tablename FROM pg_tables
     WHERE schemaname IN ('school', 'billing', 'staff')
     ORDER BY 1, 2`,
  );
  const indexes = await pool.query(
    `SELECT schemaname, tablename, indexname FROM pg_indexes
     WHERE schemaname IN ('school', 'billing', 'staff')
     ORDER BY 1, 2, 3`,
  );
  const policies = await pool.query(
    `SELECT schemaname, tablename, policyname FROM pg_policies
     WHERE schemaname IN ('school', 'billing', 'staff')
     ORDER BY 1, 2, 3`,
  );
  const procs = await pool.query(
    `SELECT n.nspname, p.proname FROM pg_proc p
     JOIN pg_namespace n ON n.oid = p.pronamespace
     WHERE n.nspname IN ('school', 'billing', 'staff')
     ORDER BY 1, 2`,
  );
  return {
    tables: tables.rows,
    indexes: indexes.rows,
    policies: policies.rows,
    procs: procs.rows,
  };
}

test('버전 관리 SQL 마이그레이션 러너 수렴·무결성·권한 경계를 검증한다', async (t) => {
  const ownerUrl = new URL(process.env.STAFF_TEST_OWNER_URL!);
  const appBaseUrl = new URL(process.env.STAFF_DATABASE_URL!);
  const admin = new Pool({ connectionString: new URL('/postgres', ownerUrl).href });
  const dbClean = `staff_mig_clean_${randomBytes(6).toString('hex')}`;
  const dbLegacy = `staff_mig_legacy_${randomBytes(6).toString('hex')}`;
  await admin.query(`CREATE DATABASE ${dbClean} TEMPLATE template0`);
  await admin.query(`CREATE DATABASE ${dbLegacy} TEMPLATE template0`);

  const cleanOwnerUrl = new URL(`/${dbClean}`, ownerUrl).href;
  const legacyOwnerUrl = new URL(`/${dbLegacy}`, ownerUrl).href;
  const cleanAppUrl = new URL(`/${dbClean}`, appBaseUrl).href;

  const cleanOwner = new Pool({ connectionString: cleanOwnerUrl });
  const legacyOwner = new Pool({ connectionString: legacyOwnerUrl });
  const cleanAuth = authPool(cleanOwnerUrl);
  const legacyAuth = authPool(legacyOwnerUrl);
  const appRolePool = new Pool({ connectionString: cleanAppUrl });

  t.after(async () => {
    await Promise.all([
      cleanOwner.end(),
      legacyOwner.end(),
      cleanAuth.end(),
      legacyAuth.end(),
      appRolePool.end(),
    ]);
    await admin.query(`DROP DATABASE IF EXISTS ${dbClean}`);
    await admin.query(`DROP DATABASE IF EXISTS ${dbLegacy}`);
    await admin.end();
  });

  const baseMigrations = listMigrations();
  const versions = baseMigrations.map((migration) => migration.version);

  const r1 = await runMigrations(cleanOwner, { through: '0001' });
  assert.deepEqual(r1.applied, ['0001']);
  await cleanOwner.query('CREATE SCHEMA IF NOT EXISTS staff_auth');
  const authClean = await getMigrations(staffAuth(cleanAuth, true).options);
  await authClean.runMigrations();
  const r2 = await runMigrations(cleanOwner, { from: '0002' });
  assert.deepEqual(r2.applied, versions.slice(1));
  const r3 = await runMigrations(cleanOwner);
  assert.deepEqual(r3.applied, []);
  assert.deepEqual(r3.skipped, versions);

  await legacyOwner.query(baseMigrations[0].sql);
  await legacyOwner.query('CREATE SCHEMA IF NOT EXISTS staff_auth');
  const authLegacy = await getMigrations(staffAuth(legacyAuth, true).options);
  await authLegacy.runMigrations();
  for (const m of baseMigrations.slice(1, 12)) {
    await legacyOwner.query(m.sql);
  }
  const legacyRun = await runMigrations(legacyOwner);
  assert.deepEqual(legacyRun.applied, versions);

  assert.deepEqual(await schemaSnapshot(cleanOwner), await schemaSnapshot(legacyOwner));

  await assert.rejects(
    appRolePool.query(
      "INSERT INTO public.schema_migrations(version, name, checksum) VALUES ('9999', 'evil', 'x')",
    ),
    /permission denied/,
  );

  await cleanOwner.query("UPDATE public.schema_migrations SET checksum = 'tampered' WHERE version = '0013'");
  await assert.rejects(() => runMigrations(cleanOwner), MigrationChecksumError);
});

test('트랜잭셔널 아웃박스 워커·롤백·중복방지·백오프/DLQ·PII 마스킹·조직 격리를 검증한다', async (t) => {
  const app = await buildServer();
  await app.init();
  const web: FastifyInstance = app.getHttpAdapter().getInstance();
  const owner = new Pool({ connectionString: process.env.STAFF_TEST_OWNER_URL });
  const school = app.get(SchoolStore);
  const worker = app.get(OutboxWorker);
  const gateway = app.get(NoticeGateway);
  await owner.query('DELETE FROM school.outbox_events; DELETE FROM school.inbox_notifications;');
  t.after(async () => {
    await owner.query('DELETE FROM school.outbox_events; DELETE FROM school.inbox_notifications;');
    await app.close();
    await owner.end();
  });

  const origin = process.env.STAFF_ORIGIN!;
  const login = async (email: string, password: string) => {
    const res = await web.inject({
      method: 'POST',
      url: '/api/auth/sign-in/email',
      headers: { origin },
      payload: { email, password },
    });
    assert.equal(res.statusCode, 200);
    return res.cookies.map((c) => `${c.name}=${c.value}`).join('; ');
  };
  const manager = await login('desk@academy.example', process.env.STAFF_DESK_PASSWORD!);
  const teacher = await login('teacher@academy.example', process.env.STAFF_TEACHER_PASSWORD!);
  const tAuthId = (await owner.query("SELECT auth_id FROM school.employees WHERE actor = 'T1'")).rows[0]
    .auth_id;

  const consultId = randomUUID();
  await t.test('상담 롤백 시 아웃박스 미생성 및 커밋 후 Inbox 배달/중복방지', async () => {
    await assert.rejects(
      school.scope(tAuthId, 'A', async (c, m) => {
        await saveConsultation(c, m, 'A', 'S2', consultId, {
          day: '2026-11-26',
          counselor: 'T1',
          title: '롤백 상담',
          body: '롤백될 상담입니다.',
          followups: [{ kind: 'contact', owner: 'M1', due: '', done: false }],
          expectedVersion: 0,
          commandId: randomUUID(),
        });
        throw Error('rollback');
      }),
      /rollback/,
    );
    assert.equal((await owner.query('SELECT FROM school.outbox_events')).rowCount, 0);

    const put = await web.inject({
      method: 'PUT',
      url: `/api/school/A/students/S2/consultations/${consultId}`,
      headers: { origin, cookie: teacher },
      payload: {
        day: '2026-11-26',
        counselor: 'T1',
        title: '아웃박스 배정 테스트',
        body: '운영 담당에게 연락 후속 조치를 배정합니다.',
        followups: [{ kind: 'contact', owner: 'M1', due: '', done: false }],
        expectedVersion: 0,
        commandId: randomUUID(),
      },
    });
    assert.equal(put.statusCode, 200);

    const queued = await owner.query('SELECT topic, status FROM school.outbox_events');
    assert.equal(queued.rowCount, 1);
    assert.equal(queued.rows[0].topic, 'inbox.notify');
    assert.equal(queued.rows[0].status, 'pending');

    const firstDrain = await worker.drainOnce();
    assert.deepEqual(firstDrain, { processed: 1, succeeded: 1, failed: 0 });
    assert.deepEqual(await worker.drainOnce(), { processed: 0, succeeded: 0, failed: 0 });

    const space = (await web.inject({ url: '/api/school/A/space', headers: { cookie: manager } })).json();
    assert.equal(space.notices.length, 1);
    assert.equal(space.notices[0].targetArea, 'consultations');
    assert.equal(space.notices[0].targetStudent, 'S2');
    assert.equal(space.notices[0].targetId, consultId);

    const dedupeCheck = await owner.query(
      "SELECT school.deliver_inbox_notification('A','M1','consultation','중복','consultations','S2',$1,$2) AS inserted",
      [consultId, `consult-followup:${consultId}:1:contact:M1`],
    );
    assert.equal(dedupeCheck.rows[0].inserted, false);
  });

  await t.test('청구 안내 실패 재시도, PII 마스킹, DLQ 및 비활성 조직 차단', async () => {
    const invoiceId = randomUUID();
    const issueRes = await web.inject({
      method: 'PUT',
      url: `/api/school/A/students/S3/billing/${invoiceId}`,
      headers: { origin, cookie: manager },
      payload: { title: '아웃박스 청구 테스트', amount: 80000, guardian: 'G3' },
    });
    assert.equal(issueRes.statusCode, 200);

    const origSubmit = gateway.submit;
    const origRead = gateway.read;
    gateway.submit = async () => {
      throw new Error('timeout for 010-9876-5432 secretKey=sk_live_secret user@test.example');
    };
    const logs: string[] = [];
    const originalError = console.error;
    try {
      console.error = (message) => logs.push(String(message));
      const failReq = await web.inject({
        method: 'PUT',
        url: `/api/school/A/students/S3/billing/${invoiceId}/notice`,
        headers: { origin, cookie: manager },
      });
      assert.equal(failReq.statusCode, 500);
      const errorLog = logs.find((line) => line.includes(failReq.json().requestId));
      assert.ok(errorLog);
      assert.match(errorLog, /\[REDACTED\]/);
      assert.doesNotMatch(errorLog, /010-9876-5432|sk_live_secret|user@test\.example/);

      const failDrain = await worker.drainOnce();
      assert.deepEqual(failDrain, { processed: 1, succeeded: 0, failed: 1 });
      const errRow = (
        await owner.query("SELECT status, attempts, last_error FROM school.outbox_events WHERE topic = 'billing.notice.dispatch'")
      ).rows[0];
      assert.equal(errRow.status, 'pending');
      assert.equal(errRow.attempts, 1);
      assert.match(errRow.last_error, /\[REDACTED\]/);
      assert.ok(!errRow.last_error.includes('010-9876-5432'));
      assert.ok(!errRow.last_error.includes('sk_live_secret'));
      assert.ok(!errRow.last_error.includes('user@test.example'));
    } finally {
      console.error = originalError;
      gateway.submit = origSubmit;
    }

    await owner.query("UPDATE school.outbox_events SET available_at = clock_timestamp() WHERE topic = 'billing.notice.dispatch'");
    assert.deepEqual(await worker.drainOnce(), { processed: 1, succeeded: 1, failed: 0 });
    assert.deepEqual(await worker.drainOnce(), { processed: 1, succeeded: 1, failed: 0 });

    const noticeView = (
      await web.inject({
        url: `/api/school/A/students/S3/billing/${invoiceId}/notice`,
        headers: { cookie: manager },
      })
    ).json();
    assert.deepEqual(
      noticeView.history.map((h: { state: string }) => h.state),
      ['requested', 'accepted', 'delivered'],
    );

    const dlqInvoice = randomUUID();
    await web.inject({
      method: 'PUT',
      url: `/api/school/A/students/S3/billing/${dlqInvoice}`,
      headers: { origin, cookie: manager },
      payload: { title: 'DLQ 테스트 청구', amount: 50000, guardian: 'G3' },
    });
    const dlqKey = `billing-notice-poll:${dlqInvoice}`;
    const dlqNoticeRes = await web.inject({
      method: 'PUT',
      url: `/api/school/A/students/S3/billing/${dlqInvoice}/notice`,
      headers: { origin, cookie: manager },
    });
    assert.equal(dlqNoticeRes.statusCode, 200);
    await owner.query('UPDATE school.outbox_events SET max_attempts = 2 WHERE dedupe_key = $1', [dlqKey]);
    gateway.read = async () => {
      throw new Error('provider read error phone 010-1111-2222');
    };
    try {
      assert.deepEqual(await worker.drainOnce(), { processed: 1, succeeded: 0, failed: 1 });
      await owner.query('UPDATE school.outbox_events SET available_at = clock_timestamp() WHERE dedupe_key = $1', [
        dlqKey,
      ]);
      assert.deepEqual(await worker.drainOnce(), { processed: 1, succeeded: 0, failed: 1 });
      const deadRow = (
        await owner.query('SELECT status, attempts, last_error FROM school.outbox_events WHERE dedupe_key = $1', [
          dlqKey,
        ])
      ).rows[0];
      assert.equal(deadRow.status, 'dead');
      assert.equal(deadRow.attempts, 2);
      assert.ok(!deadRow.last_error.includes('010-1111-2222'));
      assert.deepEqual(await worker.drainOnce(), { processed: 0, succeeded: 0, failed: 0 });
    } finally {
      gateway.read = origRead;
    }

    await owner.query(
      `INSERT INTO school.outbox_events(org, topic, dedupe_key, payload, actor, request_id)
       VALUES ('B', 'inbox.notify', 'org-b-block', '{"recipient":"M1","kind":"system","title":"비활성 차단","targetArea":"work"}', 'M1', $1)`,
      [randomUUID()],
    );
    await owner.query("UPDATE school.organizations SET active = false WHERE id = 'B'");
    try {
      assert.deepEqual(await worker.drainOnce(), { processed: 1, succeeded: 0, failed: 1 });
      assert.equal((await owner.query("SELECT FROM school.inbox_notifications WHERE org = 'B'")).rowCount, 0);
      await school.scope(tAuthId, 'A', async (c) => {
        const rows = await c.query("SELECT FROM school.outbox_events WHERE org = 'B'");
        assert.equal(rows.rowCount, 0);
      });
      await assert.rejects(
        school.scope(tAuthId, 'A', (c) => c.query("UPDATE school.outbox_events SET status = 'done' WHERE false")),
        /permission denied/,
      );
    } finally {
      await owner.query("UPDATE school.organizations SET active = true WHERE id = 'B'");
    }
  });
});
