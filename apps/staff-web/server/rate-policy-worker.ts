import { Injectable, type OnModuleInit, type OnApplicationShutdown } from '@nestjs/common';
import { seoulDay } from '../shared/school.ts';
import { SchoolStore } from './school.ts';
import { Store } from './store.ts';
import { feePreview } from './rate-policy-preview.ts';
import { feeSelection, postFee } from './rate-policy-write.ts';
import { operator } from './billing-ledger.ts';

export function feeScheduleInterval() {
  const value = Number(process.env.STAFF_FEE_POLL_MS || 0);
  return Number.isSafeInteger(value) && value >= 1000 && value <= 2147483647 ? value : 0;
}
@Injectable()
export class FeeScheduleWorker implements OnModuleInit, OnApplicationShutdown {
  private timer: ReturnType<typeof setInterval> | null = null;
  private active: Promise<void> | null = null;
  constructor(
    private readonly store: Store,
    private readonly school: SchoolStore,
  ) {}
  onModuleInit() {
    const ms = feeScheduleInterval();
    if (ms) {
      this.timer = setInterval(() => {
        if (!this.active)
          this.active = this.runOnce()
            .catch(() => console.error('정기 청구 조회 실패'))
            .finally(() => {
              this.active = null;
            });
      }, ms);
      this.timer.unref();
    }
  }
  async onApplicationShutdown() {
    if (this.timer) clearInterval(this.timer);
    await this.active;
  }
  async runOnce(day = seoulDay()) {
    const cycle = day.slice(0, 7) + '-01';
    const targets = await this.store.pool.query<{ org: string; account: string; item: string }>(
      'SELECT * FROM billing.fee_schedule_targets()',
    );
    for (const t of targets.rows) {
      try {
        const preview = await this.school.scope(t.account, t.org, async (db, m) => {
          operator(m);
          return feePreview(db, t.org, cycle, t.item);
        });
        for (const row of preview.filter(
          (r) => !r.occurrence && r.settings.scheduled && r.day <= day && r.payers.length === 1,
        )) {
          try {
            await this.school.scope(t.account, t.org, async (db, m) => {
              operator(m);
              return postFee(db, t.org, cycle, feeSelection(row), 'scheduled', day);
            });
          } catch {
            console.warn('정기 청구 발행을 다음 조회에서 다시 확인합니다.');
          }
        }
      } catch {
        console.warn('정기 청구 담당 권한과 요금표를 확인하세요.');
      }
    }
  }
}
