import { createHash } from 'node:crypto';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import type { Pool, PoolClient } from 'pg';

export interface MigrationDescriptor {
  version: string;
  name: string;
  sql: string;
  checksum: string;
}

export interface MigrationResult {
  applied: string[];
  skipped: string[];
  total: number;
}

export class MigrationChecksumError extends Error {
  version: string;
  expected: string;
  actual: string;
  constructor(version: string, expected: string, actual: string) {
    super(`마이그레이션 ${version} 체크섬이 일치하지 않습니다.`);
    this.name = 'MigrationChecksumError';
    this.version = version;
    this.expected = expected;
    this.actual = actual;
  }
}

const BASE_SQL_FILES: readonly { version: string; name: string; file: string }[] = [
  { version: '0001', name: 'staff_demo_schema', file: 'schema.sql' },
  { version: '0002', name: 'school_schema', file: 'school-schema.sql' },
  { version: '0003', name: 'student_registration', file: 'student-registration.sql' },
  { version: '0004', name: 'consultations', file: 'consultations.sql' },
  { version: '0005', name: 'consultation_export_period', file: 'consultation-export-period.sql' },
  { version: '0006', name: 'billing', file: 'billing.sql' },
  { version: '0007', name: 'tuition_basis', file: 'tuition-basis.sql' },
  { version: '0008', name: 'billing_collections', file: 'billing-collections.sql' },
  { version: '0009', name: 'payer_links', file: 'payer-links.sql' },
  { version: '0010', name: 'billing_notices', file: 'billing-notices.sql' },
  { version: '0011', name: 'invoice_groups', file: 'invoice-groups.sql' },
  { version: '0012', name: 'platform_core', file: 'platform-core.sql' },
];

const serverDirUrl = existsSync(new URL('./school-schema.sql', import.meta.url))
  ? new URL('./', import.meta.url)
  : new URL('../../server/', import.meta.url);

function sha256(sql: string): string {
  return createHash('sha256').update(sql, 'utf8').digest('hex');
}

export function listMigrations(): MigrationDescriptor[] {
  const list: MigrationDescriptor[] = BASE_SQL_FILES.map((entry) => {
    const sql = readFileSync(new URL(entry.file, serverDirUrl), 'utf8');
    return { version: entry.version, name: entry.name, sql, checksum: sha256(sql) };
  });

  const migrationsUrl = new URL('./migrations/', serverDirUrl);
  if (existsSync(migrationsUrl)) {
    const files = readdirSync(migrationsUrl)
      .filter((f) => /^\d{4}_[a-z0-9_]+\.sql$/.test(f))
      .sort();
    for (const file of files) {
      const match = file.match(/^(\d{4})_([a-z0-9_]+)\.sql$/)!;
      const sql = readFileSync(new URL(file, migrationsUrl), 'utf8');
      list.push({ version: match[1], name: match[2], sql, checksum: sha256(sql) });
    }
  }
  return list.sort((a, b) => a.version.localeCompare(b.version));
}

function isPool(target: Pool | PoolClient): target is Pool {
  return !('release' in target && typeof (target as PoolClient).release === 'function');
}

const MIGRATION_LOCK_KEY = 'staff-schema-migrations';

async function applyWithClient(
  c: PoolClient,
  opts: { from?: string; through?: string; inTransaction?: boolean },
): Promise<MigrationResult> {
  const all = listMigrations().filter(
    (m) => (!opts.from || m.version >= opts.from) && (!opts.through || m.version <= opts.through),
  );
  const inTx = Boolean(opts.inTransaction);
  if (inTx) {
    await c.query('SELECT pg_advisory_xact_lock(hashtext($1))', [MIGRATION_LOCK_KEY]);
  } else {
    await c.query('SELECT pg_advisory_lock(hashtext($1))', [MIGRATION_LOCK_KEY]);
  }

  const applied: string[] = [];
  const skipped: string[] = [];
  try {
    await c.query(`
      CREATE TABLE IF NOT EXISTS public.schema_migrations (
        version text PRIMARY KEY,
        name text NOT NULL,
        checksum text NOT NULL,
        applied_at timestamptz NOT NULL DEFAULT clock_timestamp()
      );
      REVOKE ALL ON public.schema_migrations FROM PUBLIC;
      GRANT SELECT ON public.schema_migrations TO staff_app;
    `);
    const existing = await c.query<{ version: string; checksum: string }>(
      'SELECT version, checksum FROM public.schema_migrations',
    );
    const byVersion = new Map(existing.rows.map((r) => [r.version, r.checksum]));

    for (const m of all) {
      const recorded = byVersion.get(m.version);
      if (recorded !== undefined) {
        if (recorded !== m.checksum) {
          throw new MigrationChecksumError(m.version, recorded, m.checksum);
        }
        skipped.push(m.version);
        continue;
      }
      if (!inTx) await c.query('BEGIN');
      try {
        await c.query(m.sql);
        await c.query(
          'INSERT INTO public.schema_migrations(version, name, checksum) VALUES ($1, $2, $3)',
          [m.version, m.name, m.checksum],
        );
        if (!inTx) await c.query('COMMIT');
        applied.push(m.version);
      } catch (err) {
        if (!inTx) await c.query('ROLLBACK');
        throw err;
      }
    }
    return { applied, skipped, total: all.length };
  } finally {
    if (!inTx) {
      await c.query('SELECT pg_advisory_unlock(hashtext($1))', [MIGRATION_LOCK_KEY]).catch(() => {});
    }
  }
}

/**
 * Applies versioned schema migrations sequentially with SHA-256 checksum verification.
 */
export async function runMigrations(
  target: Pool | PoolClient,
  opts: { from?: string; through?: string; inTransaction?: boolean } = {},
): Promise<MigrationResult> {
  if (isPool(target)) {
    const client = await target.connect();
    try {
      return await applyWithClient(client, opts);
    } finally {
      client.release();
    }
  }
  return applyWithClient(target, opts);
}
