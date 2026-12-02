import {
  BadRequestException,
  Body,
  ConflictException,
  Controller,
  Get,
  NotFoundException,
  Param,
  Put,
  Req,
  UseGuards,
} from '@nestjs/common';
import type { PoolClient } from 'pg';
import type { BankCommand } from '../shared/bank-reconciliation.ts';
import { SchoolGuard, SchoolStore, type StaffRequest } from './school.ts';
import { operator } from './billing-ledger.ts';
import { BillingService } from './billing.ts';
import { bankBoard } from './bank-reconciliation-read.ts';
import { allocateBank, key, matchLine, saveLine, saveReceipt } from './bank-reconciliation-payments.ts';
import { decideRefund, requestRefund, saveRefundPolicy } from './bank-reconciliation-refunds.ts';

@Controller('api/school/:org/bank-reconciliation')
@UseGuards(SchoolGuard)
export class BankReconciliationController {
  constructor(
    private readonly school: SchoolStore,
    private readonly billing: BillingService,
  ) {}
  private scope<T>(req: StaffRequest, org: string, job: (db: PoolClient, actor: string) => Promise<T>) {
    return this.school.scope(
      req.authId,
      org,
      (db, m) => {
        operator(m);
        return job(db, m.actor);
      },
      req.requestId,
    );
  }
  @Get() board(@Req() req: StaffRequest, @Param('org') org: string) {
    return this.scope(req, org, bankBoard);
  }
  @Put('commands/:id') command(
    @Req() req: StaffRequest,
    @Param('org') org: string,
    @Param('id') raw: string,
    @Body() b: BankCommand,
  ) {
    const id = key(raw);
    if (
      !b ||
      typeof b !== 'object' ||
      ![
        'receipt',
        'allocate',
        'reverse',
        'return',
        'credit',
        'line',
        'match',
        'policy',
        'request',
        'decide',
      ].includes(b.kind)
    )
      throw new BadRequestException('처리할 업무를 확인하세요.');
    return this.scope(req, org, async (db, actor) => {
      const claim = await db.query(
        'INSERT INTO billing.bank_commands(id,input) VALUES($1,$2) ON CONFLICT DO NOTHING',
        [id, b],
      );
      if (!claim.rowCount) {
        if (
          !(
            await db.query('SELECT FROM billing.bank_commands WHERE id=$1 AND actor=$2 AND input=$3::jsonb', [
              id,
              actor,
              b,
            ])
          ).rowCount
        )
          throw new ConflictException('다른 업무에 사용한 명령 번호입니다.');
        if (b.kind === 'receipt') return { id: await saveReceipt(db, id, b) };
        if (b.kind === 'line') return { id: await saveLine(db, id, b) };
        return { id };
      }
      switch (b.kind) {
        case 'receipt':
          return { id: await saveReceipt(db, id, b) };
        case 'line':
          return { id: await saveLine(db, id, b) };
        case 'match':
          await matchLine(db, org, id, b);
          break;
        case 'policy':
          await saveRefundPolicy(db, org, b);
          break;
        case 'request':
          await requestRefund(db, org, id, b);
          break;
        case 'decide':
          await decideRefund(db, org, actor, b);
          break;
        default:
          await allocateBank(db, org, id, b);
      }
      return { id };
    });
  }
  @Put('refunds/:id/execute') async execute(
    @Req() req: StaffRequest,
    @Param('org') org: string,
    @Param('id') raw: string,
  ) {
    const id = key(raw);
    const row = await this.scope(req, org, async (db) => {
      const found = (
        await db.query(
          `SELECT r.invoice,r.payment,i.student,d.allowed FROM billing.refund_requests r JOIN billing.invoices i ON (i.org,i.id)=(r.org,r.invoice)
        LEFT JOIN billing.refund_decisions d ON (d.org,d.request)=(r.org,r.id) WHERE r.id=$1`,
          [id],
        )
      ).rows[0];
      if (!found) throw new NotFoundException('환불 신청을 찾을 수 없습니다.');
      if (!found.allowed) throw new ConflictException('승인된 신청에서 환불을 실행하세요.');
      return found;
    });
    return this.billing.execute(
      { authId: req.authId, org, student: row.student, invoice: row.invoice },
      id,
      row.payment,
    );
  }
}
