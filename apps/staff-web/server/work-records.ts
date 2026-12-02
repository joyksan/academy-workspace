import { testMerchants } from './toss-merchants.ts';
import { saveMerchant, savedMerchants } from './merchant-connections.ts';
import {
  Body,
  Controller,
  Get,
  HttpCode,
  Param,
  Post,
  Put,
  Query,
  Req,
  Res,
  UseGuards,
} from '@nestjs/common';
import type { FastifyReply } from 'fastify';
import type { PoolClient } from 'pg';
import { groupInvoices } from './invoice-groups.ts';
import { PaymentGateway } from './payment-gateway.ts';
import { reviseInvoice, releaseGroup } from './invoice-changes.ts';
import type { GroupCommand, IssueInvoice } from '../shared/billing.ts';
import { operator } from './billing-ledger.ts';
import { collectionSettings, saveCollectionSettings } from './billing-collections.ts';
import type { CollectionSettings } from '../shared/billing.ts';
import { billingReport, exportInvoices, invoicePage } from './billing-query.ts';
import { SchoolGuard, SchoolStore, type StaffRequest } from './school.ts';

@Controller('api/school/:org/billing')
@UseGuards(SchoolGuard)
export class WorkRecordsController {
  constructor(private readonly school: SchoolStore, private readonly gateway: PaymentGateway) {}

  private finance<T>(req: StaffRequest, org: string, read: (db: PoolClient) => Promise<T>) {
    return this.school.scope(
      req.authId,
      org,
      (db, member) => {
        operator(member);
        return read(db);
      },
      req.requestId,
    );
  }

  @Get()
  invoices(@Req() req: StaffRequest, @Param('org') org: string, @Query() query: Record<string, string>) {
    return this.finance(req, org, (db) => invoicePage(db, org, query));
  }

  @Put('groups/:id')
  group(@Req() req: StaffRequest, @Param('org') org: string, @Param('id') id: string, @Body() body: GroupCommand) {
    return this.finance(req, org, db => groupInvoices(db, this.gateway, org, id, body));
  }

  @Put('invoices/:id/revisions/:command')
  revise(@Req() req: StaffRequest, @Param('org') org: string, @Param('id') id: string,
    @Param('command') command: string, @Body() body: IssueInvoice & { reason: string }) {
    return this.finance(req, org, db => reviseInvoice(db, this.gateway, org, id, command, body));
  }

  @Put('groups/:id/releases/:command')
  release(@Req() req: StaffRequest, @Param('org') org: string, @Param('id') id: string,
    @Param('command') command: string, @Body() body: { reason: string }) {
    return this.finance(req, org, db => releaseGroup(db, this.gateway, org, id, command, body));
  }

  @Get('report')
  report(@Req() req: StaffRequest, @Param('org') org: string, @Query() query: Record<string, string>) {
    return this.finance(req, org, (db) => billingReport(db, org, query.month, query.period));
  }

  @Get('connections/toss')
  connections(@Req() req: StaffRequest, @Param('org') org: string) {
    return this.finance(req, org, async (db) => [
      ...(await savedMerchants(db)),
      ...testMerchants()
        .filter((m) => m.org === org)
        .map(({ mid, label }) => ({ id: mid, mid, label, serverManaged: true })),
    ]);
  }

  @Put('connections/toss')
  saveConnection(
    @Req() req: StaffRequest,
    @Param('org') org: string,
    @Body() body: Parameters<typeof saveMerchant>[2],
  ) {
    return this.finance(req, org, (db) => saveMerchant(db, org, body));
  }

  @Get('methods')
  methods(@Req() req: StaffRequest, @Param('org') org: string) {
    return this.finance(req, org, collectionSettings);
  }

  @Put('methods')
  changeMethods(@Req() req: StaffRequest, @Param('org') org: string, @Body() body: CollectionSettings) {
    return this.finance(req, org, (db) => saveCollectionSettings(db, org, body));
  }

  @Post('export')
  @HttpCode(200)
  async download(
    @Req() req: StaffRequest,
    @Param('org') org: string,
    @Body() body: { ids?: unknown },
    @Res({ passthrough: true }) res: FastifyReply,
  ) {
    const file = await this.finance(req, org, (db) => exportInvoices(db, org, body?.ids));
    res
      .header('Content-Disposition', "attachment; filename*=UTF-8''" + encodeURIComponent('선택한 청구.xlsx'))
      .type('application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
    return file;
  }
}
