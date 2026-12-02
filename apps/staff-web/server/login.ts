import {
  Controller,
  ForbiddenException,
  Get,
  Injectable,
  Post,
  Req,
  Res,
  UnauthorizedException,
} from '@nestjs/common';
import type { FastifyReply, FastifyRequest } from 'fastify';
import { fromNodeHeaders } from 'better-auth/node';
import { authPool, staffAuth } from './identity.ts';
import { Store } from './store.ts';
import { publicDemoOrg } from './public-demo.ts';
import type { SchoolSessionResponse, Session } from '../shared/contracts.ts';

export function checkOrigin(req: FastifyRequest) {
  const origin = req.headers.origin;
  const trusted = [process.env.STAFF_ORIGIN || 'http://127.0.0.1:4327', 'http://127.0.0.1:4328'];
  if (req.headers['sec-fetch-site'] === 'cross-site' || (origin && !trusted.includes(origin)))
    throw new ForbiddenException('요청 출처를 확인해 주세요.');
}

@Injectable()
export class AcademicAuth {
  private readonly pool = authPool(process.env.STAFF_DATABASE_URL!);
  readonly auth = staffAuth(this.pool);
  constructor(private readonly db: Store) {}
  async onApplicationShutdown() {
    await this.pool.end();
  }

  private async userId(req: FastifyRequest) {
    const session = await this.auth.api.getSession({ headers: fromNodeHeaders(req.headers) });
    return session?.user.id;
  }
  async identify(req: FastifyRequest) {
    const id = await this.userId(req);
    if (!id) throw new UnauthorizedException('직원 로그인이 필요합니다.');
    return id;
  }
  async session(req: FastifyRequest): Promise<Session | null> {
    const authId = await this.userId(req);
    if (!authId) return null;
    const { rows } = await this.db.pool.query(
      `SELECT e.actor, e.name, m.org, m.role, o.name AS org_name
       FROM school.employees e
       JOIN school.memberships m USING(actor)
       JOIN school.organizations o ON o.id = m.org
       WHERE e.auth_id = $1 AND m.active AND o.active AND ($2::text IS NULL OR m.org = $2)
       ORDER BY m.org`,
      [authId, publicDemoOrg()],
    );
    if (!rows.length) throw new ForbiddenException('이용 가능한 학원이 없습니다.');
    return {
      actor: rows[0].actor,
      name: rows[0].name,
      org: rows[0].org,
      memberships: rows.map((r) => ({
        id: r.org,
        name: r.org_name,
        role: r.role === 'operator' ? '운영 담당' : r.role === 'teacher' ? '담당 강사' : '조교',
      })),
    };
  }
}

@Controller('api')
export class LoginController {
  constructor(private readonly identity: AcademicAuth) {}
  @Get('school/session')
  async session(@Req() req: FastifyRequest, @Res({ passthrough: true }) reply: FastifyReply): Promise<SchoolSessionResponse> {
    reply.header('Cache-Control', 'private, no-store');
    return { session: await this.identity.session(req), showFilePreview: !publicDemoOrg() };
  }
  @Post(['auth/sign-in/email', 'auth/sign-out'])
  async login(@Req() req: FastifyRequest, @Res() reply: FastifyReply) {
    checkOrigin(req);
    const url = new URL(req.url, process.env.STAFF_ORIGIN || 'http://127.0.0.1:4327');
    const response = await this.identity.auth.handler(
      new Request(url, {
        method: 'POST',
        headers: fromNodeHeaders(req.headers),
        body: JSON.stringify(req.body ?? {}),
      }),
    );
    const cookies = response.headers.getSetCookie();
    if (cookies.length) reply.header('set-cookie', cookies);
    reply.header('Cache-Control', 'private, no-store');
    if (!response.ok)
      return reply.code(response.status).send({
        message:
          response.status === 429 ? '잠시 후 다시 로그인해 주세요.' : '이메일과 비밀번호를 확인해 주세요.',
      });
    return reply.code(200).send({ ok: true });
  }
}
