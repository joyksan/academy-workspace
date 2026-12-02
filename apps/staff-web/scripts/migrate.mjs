import { Pool } from 'pg';
import { runMigrations } from '../server/migrations.ts';

process.loadEnvFile('.env.local');
process.loadEnvFile('.db-owner.env');

const ownerUrl = new URL(process.env.STAFF_DATABASE_URL);
ownerUrl.username = 'staff_owner';
ownerUrl.password = process.env.STAFF_OWNER_PASSWORD;

const pool = new Pool({ connectionString: ownerUrl.toString() });
try {
  const result = await runMigrations(pool);
  console.log(
    `스키마 마이그레이션 완료 · 적용 ${result.applied.length}건 (${result.applied.join(', ') || '없음'}) · 건너뜀 ${result.skipped.length}건 · 총 ${result.total}건`,
  );
} finally {
  await pool.end();
}
