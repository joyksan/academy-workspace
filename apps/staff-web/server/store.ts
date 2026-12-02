import { randomUUID } from 'node:crypto';
import { ForbiddenException, Injectable, UnauthorizedException } from '@nestjs/common';
import { Pool } from 'pg';
import type { PoolClient } from 'pg';
import type { Actor, AuditEntry, FileItem, Org, Session } from '../shared/contracts.ts';
import { forActor, notices, people, sources } from './fixtures.ts';

interface SessionRow {
  id: string;
  actor: Actor;
  org: Org;
  fail_list: boolean;
  failed_originals: string[];
}
export interface RequestScope {
  id: string;
  requestId: string;
}
async function setScope(c: PoolClient, id: string, org: string, actor: string, requestId: string) {
  await c.query(
    "SELECT set_config('staff.sandbox',$1,true),set_config('staff.org',$2,true),set_config('staff.actor',$3,true),set_config('staff.request',$4,true)",
    [id, org, actor, requestId],
  );
}

@Injectable()
export class Store {
  readonly pool = new Pool({
    connectionString: process.env.STAFF_DATABASE_URL,
    min: 1,
    max: 6,
    idleTimeoutMillis: 300000,
    connectionTimeoutMillis: 15000,
  });
  constructor() {
    this.pool.on('error', (err) => console.error('직원 웹 유휴 DB 연결 종료', err.name));
  }
  async onModuleInit() {
    await this.pool.query('SELECT 1');
  }
  async onApplicationShutdown() {
    await this.pool.end();
  }
  async transaction<T>(job: (c: PoolClient) => Promise<T>): Promise<T> {
    const c = await this.pool.connect();
    try {
      await c.query('BEGIN');
      const value = await job(c);
      await c.query('COMMIT');
      return value;
    } catch (error) {
      await c.query('ROLLBACK');
      throw error;
    } finally {
      c.release();
    }
  }
  async create(requestId: string) {
    const id = randomUUID();
    await this.transaction(async (c) => {
      await c.query("INSERT INTO staff.sessions VALUES ($1,'M1','A',now() + interval '12 hours')", [id]);
      for (const org of ['A', 'B'] as const) {
        await setScope(c, id, org, 'fixture', requestId);
        const files = sources.filter((x) => x.org === org).map((x) => x.file);
        const actors = (Object.keys(people) as Actor[]).filter((actor) =>
          people[actor].memberships.some((m) => m.id === org),
        );
        await c.query(
          `INSERT INTO staff.files(sandbox,org,file_id,name,parent)
          SELECT $1,$2,id,name,parent FROM jsonb_to_recordset($3::jsonb) AS f(id text,name text,parent text)`,
          [id, org, JSON.stringify(files)],
        );
        await c.query(
          `INSERT INTO staff.grants(sandbox,org,file_id,actor,active)
          SELECT sandbox,org,file_id,a,true FROM staff.files CROSS JOIN unnest($1::text[]) AS a`,
          [actors],
        );
      }
    });
    return id;
  }
  async session(id: string): Promise<Session | null> {
    const { rows } = await this.pool.query<SessionRow>(
      'SELECT actor,org FROM staff.sessions WHERE id=$1 AND expires_at>now()',
      [id],
    );
    return rows[0] ? forActor(rows[0].actor, rows[0].org) : null;
  }
  async scoped<T>(scope: RequestScope, org: Org | null, job: (c: PoolClient, s: SessionRow) => Promise<T>) {
    return this.transaction(async (c) => {
      const result = await c.query<SessionRow>(
        'SELECT * FROM staff.sessions WHERE id=$1 AND expires_at>now() FOR UPDATE',
        [scope.id],
      );
      const s = result.rows[0];
      if (!s) throw new UnauthorizedException('시안 세션을 다시 열어 주세요.');
      if (org !== null && (s.org !== org || !people[s.actor].memberships.some((m) => m.id === org)))
        throw new ForbiddenException('이 조직을 이용할 수 없습니다.');
      await setScope(c, s.id, s.org, s.actor, scope.requestId);
      return job(c, s);
    });
  }
  async files(c: PoolClient, s: SessionRow, q = ''): Promise<FileItem[]> {
    const { rows } = await c.query<{ file_id: string; name: string; parent: string }>(
      `
      SELECT f.file_id,f.name,f.parent FROM staff.files f JOIN staff.grants g USING(sandbox,org,file_id)
      WHERE g.actor=$1 AND g.active AND strpos(lower(f.name),lower($2))>0 ORDER BY f.file_id`,
      [s.actor, q.trim().normalize('NFC')],
    );
    return rows.map((r) => ({
      ...sources.find((x) => x.org === s.org && x.file.id === r.file_id)!.file,
      name: r.name,
      parent: r.parent,
    }));
  }
  async notices(c: PoolClient, s: SessionRow, files: FileItem[]) {
    const read = await c.query('SELECT notice_id FROM staff.reads WHERE actor=$1', [s.actor]);
    return notices(s.org, files, new Set<string>(read.rows.map((r) => r.notice_id)));
  }
  async audit(c: PoolClient, s: SessionRow) {
    if (s.actor !== 'M1' || s.org !== 'A') throw new ForbiddenException('변경 이력을 볼 수 없습니다.');
    const result = await c.query<AuditEntry>(
      "SELECT id::text,at,actor,entity,operation,target,before_value,after_value,request_id FROM staff.audit WHERE actor <> 'fixture' ORDER BY id DESC LIMIT 50",
    );
    return result.rows;
  }
}
