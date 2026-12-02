import { readFileSync } from 'node:fs';
import { getMigrations } from 'better-auth/db/migration';
import { authPool, staffAuth } from '../server/identity.ts';
import { runMigrations } from '../server/migrations.ts';

export const staffAccounts = [
  { actor: 'M1', name: '윤서진', email: 'desk@academy.example', key: 'STAFF_DESK_PASSWORD' },
  { actor: 'T1', name: '한도윤', email: 'teacher@academy.example', key: 'STAFF_TEACHER_PASSWORD' },
];

export async function provisionSchool(ownerUrl, passwords, {through} = {}) {
  const pool = authPool(ownerUrl);
  const c = await pool.connect();
  try {
    await c.query("SELECT pg_advisory_lock(hashtext('staff-school-install'))");
    await c.query('CREATE SCHEMA IF NOT EXISTS staff_auth');
    const auth = staffAuth(pool, true);
    const migrations = await getMigrations(auth.options);
    if (migrations.schemaProblems.length) throw Error(migrations.schemaProblems.join('\n'));
    await migrations.runMigrations();
    const profiles = [];
    for (const staff of staffAccounts) {
      const existing = await c.query('SELECT id FROM staff_auth."user" WHERE email=$1', [staff.email]);
      const id =
        existing.rows[0]?.id ??
        (
          await auth.api.signUpEmail({
            body: { name: staff.name, email: staff.email, password: passwords[staff.key] },
          })
        ).user.id;
      profiles.push([staff.actor, id, staff.name]);
    }
    await c.query('BEGIN');
    await c.query('GRANT USAGE ON SCHEMA staff_auth TO staff_app');
    await c.query('GRANT SELECT ON ALL TABLES IN SCHEMA staff_auth TO staff_app');
    await c.query('GRANT INSERT, UPDATE, DELETE ON staff_auth.session TO staff_app');
    await runMigrations(c, { from: '0002', through, inTransaction: true });
    for (const profile of profiles) {
      await c.query(
        'INSERT INTO school.employees(actor,auth_id,name) VALUES ($1,$2,$3) ON CONFLICT (actor) DO NOTHING',
        profile,
      );
    }
    await c.query(readFileSync(new URL('../server/school-seed.sql', import.meta.url), 'utf8'));
    await c.query('COMMIT');
  } catch (error) {
    await c.query('ROLLBACK');
    throw error;
  } finally {
    await c.query("SELECT pg_advisory_unlock(hashtext('staff-school-install'))");
    c.release();
    await pool.end();
  }
}
