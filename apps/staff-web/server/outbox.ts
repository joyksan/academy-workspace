import { Injectable, type OnApplicationShutdown, type OnModuleInit } from '@nestjs/common';
import type { PoolClient } from 'pg';
import { applyNoticeObservation, finalState, loadNoticeTarget, NoticeGateway } from './notice-gateway.ts';
import { redactLogPayload } from './platform.ts';
import { Store } from './store.ts';

export type OutboxTopic =
  | 'inbox.notify'
  | 'billing.notice.dispatch'
  | 'billing.notice.poll'
  | 'export.audit.async';

export interface EnqueueOutboxInput {
  org: string;
  topic: OutboxTopic;
  dedupeKey: string;
  payload: Record<string, unknown>;
  actor: string;
  requestId: string;
  maxAttempts?: number;
}

interface OutboxEventRow {
  id: string;
  org: string;
  topic: OutboxTopic;
  dedupe_key: string;
  payload: Record<string, unknown>;
  actor: string;
  request_id: string;
  attempts: number;
  max_attempts: number;
}

export function sanitizeErrorMessage(error: unknown): string {
  const redacted = redactLogPayload(error);
  return (typeof redacted === 'object' && redacted !== null
    ? JSON.stringify(redacted)
    : String(redacted ?? 'Unknown error')).slice(0, 1000);
}

export async function enqueueOutbox(c: PoolClient, input: EnqueueOutboxInput): Promise<string | null> {
  const { rows } = await c.query<{ id: string }>(
    `INSERT INTO school.outbox_events(org, topic, dedupe_key, payload, actor, request_id, max_attempts)
     VALUES ($1, $2, $3, $4::jsonb, $5, $6, $7)
     ON CONFLICT (org, topic, dedupe_key) DO NOTHING
     RETURNING id::text`,
    [
      input.org,
      input.topic,
      input.dedupeKey,
      JSON.stringify(input.payload),
      input.actor,
      input.requestId,
      input.maxAttempts ?? 5,
    ],
  );
  return rows[0]?.id ?? null;
}

/**
 * Polls pending outbox events with FOR UPDATE SKIP LOCKED and executes handlers inside
 * tenant/actor RLS context after verifying active organization and membership.
 */
@Injectable()
export class OutboxWorker implements OnModuleInit, OnApplicationShutdown {
  private timer: ReturnType<typeof setInterval> | null = null;
  private inflight: Promise<{ processed: number; succeeded: number; failed: number }> | null = null;

  constructor(
    private readonly db: Store,
    private readonly gateway: NoticeGateway,
  ) {}

  onModuleInit() {
    const intervalMs = Number(process.env.STAFF_OUTBOX_POLL_MS || 0);
    if (!Number.isFinite(intervalMs) || intervalMs <= 0) return;
    const clamped = Math.max(250, intervalMs);
    this.timer = setInterval(() => {
      if (this.inflight) return;
      void this.drainOnce().catch((err) => {
        console.error(JSON.stringify({ level: 'error', component: 'OutboxWorker', error: sanitizeErrorMessage(err) }));
      });
    }, clamped);
    this.timer.unref();
  }

  async onApplicationShutdown() {
    if (this.timer) {
      clearInterval(this.timer);
      this.timer = null;
    }
    if (this.inflight) {
      await this.inflight.catch(() => {});
    }
  }

  async drainOnce(limit = 10, staleSeconds = 60): Promise<{ processed: number; succeeded: number; failed: number }> {
    if (this.inflight) return this.inflight;
    this.inflight = this.runBatch(limit, staleSeconds).finally(() => {
      this.inflight = null;
    });
    return this.inflight;
  }

  private async runBatch(limit: number, staleSeconds: number) {
    const claimed = await this.db.transaction(async (c) => {
      const { rows } = await c.query<OutboxEventRow>(
        'SELECT * FROM school.claim_outbox_events($1, $2)',
        [limit, staleSeconds],
      );
      return rows;
    });

    let succeeded = 0;
    let failed = 0;
    for (const ev of claimed) {
      try {
        await this.db.transaction(async (c) => {
          const roleRes = await c.query<{ role: string | null }>(
            'SELECT school.worker_actor_role($1, $2) AS role',
            [ev.org, ev.actor],
          );
          const role = roleRes.rows[0]?.role;
          if (!role) {
            throw new Error('조직 또는 담당자 권한이 비활성화되었습니다.');
          }
          await c.query(
            `SELECT set_config('school.org', $1, true),
                    set_config('school.actor', $2, true),
                    set_config('school.role', $3, true),
                    set_config('school.request', $4, true)`,
            [ev.org, ev.actor, role, ev.request_id],
          );
          await this.handleEvent(c, ev);
          await c.query('SELECT school.complete_outbox_event($1)', [ev.id]);
        });
        succeeded++;
      } catch (err) {
        failed++;
        const backoffSeconds = Math.min(300, 5 * 2 ** Math.min(Math.max(ev.attempts - 1, 0), 6));
        const safeError = sanitizeErrorMessage(err);
        await this.db.transaction((c) =>
          c.query('SELECT school.fail_outbox_event($1, $2, $3)', [ev.id, safeError, backoffSeconds]),
        );
      }
    }
    return { processed: claimed.length, succeeded, failed };
  }

  private async handleEvent(c: PoolClient, ev: OutboxEventRow) {
    const p = ev.payload ?? {};
    if (ev.topic === 'inbox.notify') {
      await c.query('SELECT school.deliver_inbox_notification($1, $2, $3, $4, $5, $6, $7, $8)', [
        ev.org,
        String(p.recipient ?? ''),
        String(p.kind ?? 'system'),
        String(p.title ?? ''),
        String(p.targetArea ?? 'work'),
        p.targetStudent ? String(p.targetStudent) : null,
        p.targetId ? String(p.targetId) : null,
        p.dedupeKey ? String(p.dedupeKey) : ev.dedupe_key,
      ]);
      return;
    }

    if (ev.topic === 'billing.notice.dispatch') {
      const invoice = String(p.invoice ?? '');
      const student = String(p.student ?? '');
      const n = await loadNoticeTarget(c, invoice);
      if (!n || finalState(n.state) || n.state !== 'requested') return;
      const entitlement = await c.query<{
        entitled: boolean;
        paid: boolean;
        pending: boolean;
        invoiceProvider: string;
      }>(
        `SELECT billing.lock_recipient(i.student, i.guardian) AS entitled,
                EXISTS(SELECT FROM billing.entries e WHERE e.invoice = i.id AND e.kind = 'receipt') AS paid,
                EXISTS(SELECT FROM billing.operations o WHERE o.invoice = i.id AND o.state = 'pending') AS pending,
                i.provider AS "invoiceProvider"
         FROM billing.invoices i
         WHERE i.org = $1 AND i.id = $2`,
        [ev.org, invoice],
      );
      const state = entitlement.rows[0];
      if (!state || !state.entitled || state.paid || state.pending || state.invoiceProvider === 'manual') {
        await c.query("UPDATE billing.notices SET state = 'withdrawn' WHERE invoice = $1", [invoice]);
        return;
      }
      const obs = await this.gateway.submit(c, n);
      await applyNoticeObservation(c, n, obs);
      if (obs.state === 'accepted') {
        await enqueueOutbox(c, {
          org: ev.org,
          topic: 'billing.notice.poll',
          dedupeKey: `billing-notice-poll:${invoice}`,
          payload: { student, invoice },
          actor: ev.actor,
          requestId: ev.request_id,
        });
      }
      return;
    }

    if (ev.topic === 'billing.notice.poll') {
      const invoice = String(p.invoice ?? '');
      const n = await loadNoticeTarget(c, invoice);
      if (!n || finalState(n.state)) return;
      const obs = await this.gateway.read(c, n);
      if (!obs || obs.state === 'accepted') {
        throw new Error('공급자 최종 도달 결과 대기 중');
      }
      await applyNoticeObservation(c, n, obs);
      return;
    }

    if (ev.topic === 'export.audit.async') {
      if (p.recipient && p.title) {
        await c.query('SELECT school.deliver_inbox_notification($1, $2, $3, $4, $5, $6, $7, $8)', [
          ev.org,
          String(p.recipient),
          'system',
          String(p.title),
          String(p.targetArea ?? 'work'),
          null,
          null,
          ev.dedupe_key,
        ]);
      }
    }
  }
}
