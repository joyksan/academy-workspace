import { isDeepStrictEqual } from 'node:util';
import { BadRequestException, ConflictException } from '@nestjs/common';
import type { IssueInvoice, PaymentCommand } from '../shared/billing.ts';
import { tuitionAmount, withdrawalBasis, type RefundBasis, type TuitionBasis } from '../shared/tuition.ts';

export function invoiceTuition(body: IssueInvoice): TuitionBasis | null {
  if (body.tuition === undefined) return null;
  if (tuitionAmount(body.tuition) !== body.amount)
    throw new BadRequestException('교습기간과 수강료 산정 내역을 확인하세요.');
  const { startsOn, endsOn, totalMinutes, baseAmount, discount, discountReason, months } = body.tuition;
  const normalized: TuitionBasis = {
    startsOn,
    endsOn,
    totalMinutes,
    baseAmount,
    discount,
    discountReason: discount ? discountReason.trim() : '',
  };
  if (months !== undefined) {
    normalized.months = months.map((m) => ({
      startsOn: m.startsOn,
      endsOn: m.endsOn,
      totalMinutes: m.totalMinutes,
      amount: m.amount,
    }));
  }
  return normalized;
}

export function refundCalculation(
  target: { tuition?: TuitionBasis | null; amount: number },
  body: PaymentCommand,
) {
  if (body.withdrawal === undefined) return null;
  if (body.kind !== 'refund' || !target.tuition) {
    if (body.targetInvoice)
      throw new BadRequestException('교습비 산정 근거가 있는 원 항목에서만 경과 교습시간으로 계산할 수 있습니다.');
    throw new BadRequestException('반환사유 발생일과 경과한 교습시간을 확인하세요.');
  }
  const basis = withdrawalBasis(target.tuition, body.withdrawal, target.amount);
  if (!basis || (body.businessDay && basis.causeDay > body.businessDay))
    throw new BadRequestException('반환사유 발생일과 경과한 교습시간을 확인하세요.');
  return basis;
}

export function checkPreviousRefunds(basis: RefundBasis | null, refunded: number) {
  if (basis && basis.previousRefunded !== refunded)
    throw new ConflictException('먼저 기록된 환불이 있습니다. 원장에서 금액을 다시 확인하세요.');
}

export function sameBasis(stored: unknown, requested: unknown) {
  return isDeepStrictEqual(stored ?? null, requested ?? null);
}
