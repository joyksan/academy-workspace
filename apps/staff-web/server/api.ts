import 'reflect-metadata';
import {
  BadRequestException,
  Body,
  Controller,
  ForbiddenException,
  Get,
  HttpCode,
  Injectable,
  Module,
  NotFoundException,
  Param,
  Post,
  Put,
  Query,
  Req,
  Res,
  ServiceUnavailableException,
  UnauthorizedException,
  UseGuards,
} from '@nestjs/common';
import type { CanActivate, ExecutionContext } from '@nestjs/common';
import { APP_FILTER, APP_GUARD, NestFactory } from '@nestjs/core';
import { FastifyAdapter } from '@nestjs/platform-fastify';
import type { NestFastifyApplication } from '@nestjs/platform-fastify';
import type { FastifyReply, FastifyRequest } from 'fastify';
import { randomUUID } from 'node:crypto';
import type { Actor, DemoCase, Org, Original, Space } from '../shared/contracts.ts';
import { folders, forActor, people, sources } from './fixtures.ts';
import { Store } from './store.ts';
import type { RequestScope } from './store.ts';
import { sourceBytes } from './original.ts';
import { AcademicAuth, LoginController } from './login.ts';
import { SchoolController, SchoolGuard, SchoolStore } from './school.ts';
import { PlatformExceptionFilter, RateLimitGuard, attachPlatformHooks } from './platform.ts';
import { PlatformFeaturesController } from './platform-features.ts';
import { SettlementController } from './settlements.ts';
import { LearningController } from './learning.ts';
import { LearningReportsController, RecentLearningReportsController } from './learning-reports.ts';
import { PortalStudySeatsController } from './portal-study-seats.ts';
import { TeacherPortalController, GuardianPortalController, PortalAdminController } from './portal.ts';
import { AdmissionsController } from './admissions.ts';
import { LevelTestsController } from './level-tests.ts';
import { ClassWaitlistController } from './class-waitlist.ts';
import { StudentRegisterController } from './student-register.ts';
import { FinanceLedgerController } from './finance-ledger.ts';
import { OperatingRegistersController } from './operating-registers.ts';
import { TuitionCertificatesController } from './tuition-certificates.ts';
import { BankReconciliationController } from './bank-reconciliation.ts';
import { PersonnelController } from './personnel.ts';
import { RatePolicyController } from './rate-policy.ts';
import { FeeScheduleWorker } from './rate-policy-worker.ts';
import { AdmissionsEvidenceController, EvidencePortalController } from './admissions-evidence.ts';
import { ExamAccessController, ExamResultPortalController } from './exam-access.ts';
import { EnrollmentOperationsController } from './enrollment-operations.ts';
import { AcademicRequestsController, AcademicRequestPortalController } from './academic-requests.ts';
import { MakeupController } from './makeups.ts';
import { LessonScheduleController } from './lesson-schedule.ts';
import { TextbookStockController } from './textbook-stock.ts';
import { AttendanceDeviceController } from './attendance-device.ts';
import { ShuttleDispatchController } from './shuttle-dispatch.ts';
import { ShuttlePortalController } from './shuttle-portal.ts';
import { StudentRegistrationController } from './student-registration.ts';
import { BillingController, BillingService, PaymentEventsController } from './billing.ts';
import { PaymentGateway } from './payment-gateway.ts';
import { TossWebhookAdapter } from './payment-webhook.ts';
import { BillingNoticeController } from './billing-notices.ts';
import { NoticeGateway } from './notice-gateway.ts';
import { OutboxWorker } from './outbox.ts';
import { ConsultationsController } from './consultations.ts';
import { ConsultationDeskController } from './consultation-desk.ts';
import { WorkRecordsController } from './work-records.ts';
import { InvoiceLinksController, PayerInvoiceController } from './payer-links.ts';

interface ScopedRequest extends FastifyRequest {
  staff: RequestScope;
}
const missing = () => new NotFoundException('자료를 볼 수 없습니다.');
const retry = () => new ServiceUnavailableException('자료를 불러오지 못했습니다. 다시 시도해 주세요.');

@Injectable()
class SessionGuard implements CanActivate {
  constructor(private store: Store) {}
  async canActivate(ctx: ExecutionContext) {
    const req = ctx.switchToHttp().getRequest<ScopedRequest>();
    const reply = ctx.switchToHttp().getResponse<FastifyReply>();
    reply.header('Cache-Control', 'private, no-store').header('X-Content-Type-Options', 'nosniff');
    const origin = req.headers.origin;
    if (
      req.method !== 'GET' &&
      (req.headers['sec-fetch-site'] === 'cross-site' ||
        (origin && !['http://' + req.headers.host, 'https://' + req.headers.host].includes(origin)))
    )
      throw new ForbiddenException('요청 출처를 확인해 주세요.');
    const requestId = randomUUID();
    const cookie = req.headers.cookie?.match(
      /(?:^|;\s*)staff_demo=([a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12})(?:;|$)/,
    )?.[1];
    let id = cookie;
    if (!id || !(await this.store.session(id))) {
      if (req.method !== 'GET' || req.url.split('?')[0] !== '/api/session')
        throw new UnauthorizedException('시안 세션을 다시 열어 주세요.');
      id = await this.store.create(requestId);
      reply.header('Set-Cookie', 'staff_demo=' + id + '; Path=/; HttpOnly; SameSite=Strict; Max-Age=43200');
    }
    req.staff = { id, requestId };
    return true;
  }
}

@Controller('api')
@UseGuards(SessionGuard)
class SessionController {
  constructor(private db: Store) {}
  @Get('session') session(@Req() req: ScopedRequest) {
    return this.db.session(req.staff.id);
  }
  @Post('session/org')
  @HttpCode(200)
  switchOrg(@Req() req: ScopedRequest, @Body('org') org: Org) {
    return this.db.scoped(req.staff, null, async (c, s) => {
      if (!people[s.actor].memberships.some((m) => m.id === org))
        throw new ForbiddenException('이 조직을 이용할 수 없습니다.');
      await c.query('UPDATE staff.sessions SET org=$2 WHERE id=$1', [s.id, org]);
      return forActor(s.actor, org);
    });
  }
  @Post('demo/actor')
  @HttpCode(200)
  switchActor(@Req() req: ScopedRequest, @Body('actor') actor: Actor) {
    if (actor !== 'M1' && actor !== 'T1') throw new BadRequestException('시안 계정을 선택해 주세요.');
    return this.db.scoped(req.staff, null, async (c, s) => {
      await c.query("UPDATE staff.sessions SET actor=$2,org='A' WHERE id=$1", [s.id, actor]);
      return forActor(actor, 'A');
    });
  }
}

@Controller('api/w/:org')
@UseGuards(SessionGuard)
class WorkspaceController {
  constructor(private db: Store) {}
  @Get('space') async space(@Req() req: ScopedRequest, @Param('org') org: Org) {
    const result = await this.db.scoped(req.staff, org, async (c, s) => {
      if (s.fail_list) {
        await c.query('UPDATE staff.sessions SET fail_list=false WHERE id=$1', [s.id]);
        return null;
      }
      const files = await this.db.files(c, s);
      return {
        org,
        files,
        folders: folders(org),
        areas: ['work', 'files'],
        notices: await this.db.notices(c, s, files),
      } satisfies Space;
    });
    if (!result) throw retry();
    return result;
  }
  @Get('search') search(@Req() req: ScopedRequest, @Param('org') org: Org, @Query('q') q?: string) {
    return this.db.scoped(req.staff, org, (c, s) => this.db.files(c, s, String(q ?? '')));
  }
  @Get('audit') audit(@Req() req: ScopedRequest, @Param('org') org: Org) {
    return this.db.scoped(req.staff, org, (c, s) => this.db.audit(c, s));
  }
  @Put('notices/:id/read') read(@Req() req: ScopedRequest, @Param('org') org: Org, @Param('id') id: string) {
    return this.db.scoped(req.staff, org, async (c, s) => {
      const list = await this.db.notices(c, s, await this.db.files(c, s));
      if (!list.some((n) => n.id === id)) throw missing();
      await c.query('INSERT INTO staff.reads VALUES ($1,$2,$3,$4) ON CONFLICT DO NOTHING', [
        s.id,
        org,
        s.actor,
        id,
      ]);
      return { ok: true };
    });
  }
  @Get('files/:id/:format') async original(
    @Req() req: ScopedRequest,
    @Param('org') org: Org,
    @Param('id') id: string,
    @Param('format') format: string,
    @Res({ passthrough: true }) res: FastifyReply,
  ) {
    if (format !== 'reader' && format !== 'original') throw missing();
    const result = await this.db.scoped(req.staff, org, async (c, s) => {
      const file = (await this.db.files(c, s)).find((f) => f.id === id);
      if (!file) throw missing();
      if (id === 'A06' && !s.failed_originals.includes(s.actor)) {
        await c.query(
          'UPDATE staff.sessions SET failed_originals=array_append(failed_originals,$2) WHERE id=$1',
          [s.id, s.actor],
        );
        return null;
      }
      const source = sources.find((d) => d.org === org && d.file.id === id)!;
      const doc: Original = { file, title: source.title, paragraphs: source.paragraphs };
      if (format === 'reader') return doc;
      const bytes = Buffer.from(await sourceBytes(doc));
      await c.query('SELECT staff.record_original_request($1)', [file.id]);
      return { file, bytes };
    });
    if (!result) throw retry();
    if ('bytes' in result) {
      const mime = {
        PDF: 'application/pdf',
        CSV: 'text/csv; charset=utf-8',
        TXT: 'text/plain; charset=utf-8',
      }[result.file.kind];
      return res
        .type(mime)
        .header('Content-Disposition', "inline; filename*=UTF-8''" + encodeURIComponent(result.file.name))
        .send(result.bytes);
    }
    return result;
  }
  @Post('demo/case')
  @HttpCode(200)
  scenario(@Req() req: ScopedRequest, @Param('org') org: Org, @Body('action') action: DemoCase) {
    return this.db.scoped(req.staff, org, async (c, s) => {
      switch (action) {
        case 'move':
          if (org !== 'A' || s.actor !== 'M1')
            throw new ForbiddenException('운영 담당 시안 계정에서 이용할 수 있습니다.');
          await c.query(
            "UPDATE staff.files SET name='읽기 자료 개정.pdf',parent='A-office' WHERE file_id='F1'",
          );
          break;
        case 'revoke':
          if (org !== 'A') throw missing();
          await c.query("UPDATE staff.grants SET active=false WHERE file_id='F1' AND actor=$1", [s.actor]);
          break;
        case 'fail-list':
          await c.query('UPDATE staff.sessions SET fail_list=true WHERE id=$1', [s.id]);
          break;
        case 'reset':
          if (s.actor !== 'M1') throw new ForbiddenException('운영 담당 시안 계정에서 이용할 수 있습니다.');
          if (org === 'A')
            await c.query("UPDATE staff.files SET name='독해.pdf',parent='A-ga' WHERE file_id='F1'");
          await c.query('UPDATE staff.grants SET active=true WHERE NOT active');
          await c.query('DELETE FROM staff.reads');
          await c.query("UPDATE staff.sessions SET fail_list=false,failed_originals='{}' WHERE id=$1", [
            s.id,
          ]);
          break;
        default:
          throw new BadRequestException('시나리오를 선택해 주세요.');
      }
      return { ok: true };
    });
  }
}

@Module({
  controllers: [
    SessionController, WorkspaceController, LoginController, SchoolController, PlatformFeaturesController,
    ConsultationsController, ConsultationDeskController, WorkRecordsController,
    BillingController, PaymentEventsController, BillingNoticeController, LearningController, LearningReportsController, RecentLearningReportsController, SettlementController,
    GuardianPortalController, PortalAdminController, TeacherPortalController, PortalStudySeatsController, AdmissionsController,
    FinanceLedgerController, PersonnelController, RatePolicyController, TuitionCertificatesController,
    BankReconciliationController, OperatingRegistersController, TextbookStockController, AttendanceDeviceController, ShuttleDispatchController, ShuttlePortalController,
    LevelTestsController, ClassWaitlistController, LessonScheduleController, MakeupController, EnrollmentOperationsController, AcademicRequestsController, AcademicRequestPortalController, AdmissionsEvidenceController, EvidencePortalController, ExamAccessController, ExamResultPortalController, StudentRegisterController, StudentRegistrationController, InvoiceLinksController, PayerInvoiceController,
  ],
  providers: [
    Store, SessionGuard, AcademicAuth, SchoolStore, SchoolGuard, BillingService, PaymentGateway, TossWebhookAdapter, NoticeGateway, OutboxWorker,
    PlatformExceptionFilter, FeeScheduleWorker,
    { provide: APP_FILTER, useExisting: PlatformExceptionFilter },
    { provide: APP_GUARD, useClass: RateLimitGuard },
  ],
})
class StaffModule {}
export const buildServer = async () => {
  const app = await NestFactory.create<NestFastifyApplication>(
    StaffModule,
    new FastifyAdapter(),
    { logger: false, rawBody: true },
  );
  attachPlatformHooks(app);
  return app;
};
