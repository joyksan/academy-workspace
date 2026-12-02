import { createHash, randomUUID } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import {
  BadRequestException,
  Catch,
  HttpException,
  Injectable,
  NotFoundException,
  type ArgumentsHost,
  type CanActivate,
  type ExceptionFilter,
  type ExecutionContext,
} from '@nestjs/common';
import type { NestFastifyApplication } from '@nestjs/platform-fastify';
import type { FastifyReply, FastifyRequest } from 'fastify';
import { schoolAreas } from '../shared/contracts.ts';

const UUID_RE = /^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i;
const SENSITIVE_KEY_RE =
  /password|secret|token|cookie|authorization|clientkey|secretkey|webhookkey|phone|email/i;
const PHONE_RE = /(?:\+82[\s.-]?(?:\(0\)[\s.-]?)?|0)1[016789][\s.-]?\d{3,4}[\s.-]?\d{4}\b/g;
const EMAIL_RE = /[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g;
const SECRET_RE = /\b(?:bearer\s+[A-Za-z0-9._~+/=-]+|(?:test|live)_(?:g?sk|g?ck)_[A-Za-z0-9_-]+|(?:secret|token|password|client[_-]?key|secret[_-]?key|webhook[_-]?key)["']?\s*[=:]\s*(?:"[^"\r\n]*"|'[^'\r\n]*'|[^\s,;}]+))/gi;

function scrubLogText(value: string): string {
  return value.replace(PHONE_RE, '[REDACTED]').replace(EMAIL_RE, '[REDACTED]').replace(SECRET_RE, '[REDACTED]');
}

export interface RequestWithId extends FastifyRequest {
  requestId?: string;
}

export interface ListQueryOptions<S extends string> {
  allowedSort: readonly S[];
  defaultSort: S;
  defaultDir: 'asc' | 'desc';
  defaultLimit: number;
  maxLimit: number;
}

export interface CursorToken {
  v: string;
  id: string;
}

export interface ParsedListParams<S extends string> {
  sortBy: S;
  sortDir: 'asc' | 'desc';
  limit: number;
  cursor: CursorToken | null;
}

/**
 * Thrown when query/body input violates schema bounds so callers receive field-level errors.
 */
export class ValidationException extends BadRequestException {
  constructor(message: string, fieldErrors: Record<string, string>) {
    super({ message, code: 'VALIDATION_ERROR', fieldErrors });
  }
}

export function escapeLike(value: string): string {
  return value.replace(/[\\%_]/g, '\\$&');
}

export function encodeCursor(v: string, id: string): string {
  return Buffer.from(JSON.stringify({ v, id }), 'utf8').toString('base64url');
}

export function redactLogPayload(value: unknown, seen = new WeakSet<object>()): unknown {
  if (typeof value === 'string') return scrubLogText(value);
  if (value === null || value === undefined || typeof value !== 'object') return value;
  if (value instanceof Error) return { name: scrubLogText(value.name), message: scrubLogText(value.message) };
  if (Buffer.isBuffer(value) || ArrayBuffer.isView(value)) return '[Binary]';
  if (seen.has(value)) return '[Circular]';
  seen.add(value);
  if (Array.isArray(value)) return value.map((item) => redactLogPayload(item, seen));
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(value)) {
    out[k] = SENSITIVE_KEY_RE.test(k) ? '[REDACTED]' : redactLogPayload(v, seen);
  }
  return out;
}

export function parseListParams<S extends string>(
  raw: Record<string, unknown>,
  opts: ListQueryOptions<S>,
): ParsedListParams<S> {
  const fieldErrors: Record<string, string> = {};

  let sortBy: S = opts.defaultSort;
  if (raw.sortBy !== undefined && raw.sortBy !== '') {
    if (typeof raw.sortBy !== 'string' || !opts.allowedSort.includes(raw.sortBy as S)) {
      fieldErrors.sortBy = '허용되지 않은 정렬 기준입니다.';
    } else {
      sortBy = raw.sortBy as S;
    }
  }

  let sortDir: 'asc' | 'desc' = opts.defaultDir;
  if (raw.sortDir !== undefined && raw.sortDir !== '') {
    if (raw.sortDir !== 'asc' && raw.sortDir !== 'desc') {
      fieldErrors.sortDir = '정렬 방향은 asc 또는 desc여야 합니다.';
    } else {
      sortDir = raw.sortDir;
    }
  }

  let limit = opts.defaultLimit;
  if (raw.limit !== undefined && raw.limit !== '') {
    if (
      typeof raw.limit !== 'string' ||
      !/^\d{1,4}$/.test(raw.limit) ||
      Number(raw.limit) < 1 ||
      Number(raw.limit) > opts.maxLimit
    ) {
      fieldErrors.limit = `조회 건수는 1~${opts.maxLimit} 사이여야 합니다.`;
    } else {
      limit = Number(raw.limit);
    }
  }

  let cursor: CursorToken | null = null;
  if (raw.cursor !== undefined && raw.cursor !== '') {
    if (typeof raw.cursor !== 'string' || raw.cursor.length > 512) {
      fieldErrors.cursor = '커서 형식을 확인해 주세요.';
    } else {
      try {
        const decoded = JSON.parse(Buffer.from(raw.cursor, 'base64url').toString('utf8'));
        if (
          !decoded ||
          typeof decoded !== 'object' ||
          Array.isArray(decoded) ||
          typeof decoded.v !== 'string' ||
          decoded.v.length > 200 ||
          typeof decoded.id !== 'string' ||
          !decoded.id.length ||
          decoded.id.length > 200
        ) {
          fieldErrors.cursor = '커서 형식을 확인해 주세요.';
        } else {
          cursor = { v: decoded.v, id: decoded.id };
        }
      } catch {
        fieldErrors.cursor = '커서 형식을 확인해 주세요.';
      }
    }
  }

  if (Object.keys(fieldErrors).length) {
    throw new ValidationException('조회 정렬·페이지 조건을 확인해 주세요.', fieldErrors);
  }
  return { sortBy, sortDir, limit, cursor };
}

const STATUS_CODES: Record<number, string> = {
  400: 'BAD_REQUEST',
  401: 'UNAUTHORIZED',
  403: 'FORBIDDEN',
  404: 'NOT_FOUND',
  409: 'CONFLICT',
  429: 'TOO_MANY_REQUESTS',
  503: 'SERVICE_UNAVAILABLE',
};

@Injectable()
@Catch()
export class PlatformExceptionFilter implements ExceptionFilter {
  private staticRoot: string | null = null;

  /**
   * Configures the exported static root used to serve dynamic org shells and 404.html.
   */
  setStaticRoot(root: string): void {
    this.staticRoot = root;
  }

  catch(exception: unknown, host: ArgumentsHost) {
    const http = host.switchToHttp();
    const req = http.getRequest<RequestWithId>();
    const reply = http.getResponse<FastifyReply>();
    const requestId = req.requestId || randomUUID();
    reply.header('X-Request-Id', requestId);

    const method = req.raw?.method ?? req.method;
    const rawUrl =
      (req.raw as { originalUrl?: string } | undefined)?.originalUrl ?? req.raw?.url ?? req.url;
    const isRouteNotFound =
      exception instanceof NotFoundException &&
      (exception.message === `Cannot ${method} ${rawUrl}` ||
        exception.message === `Cannot ${req.method} ${req.url}`);

    if (isRouteNotFound) {
      const pathOnly = req.url.split('?')[0];
      if (!pathOnly.startsWith('/api/') && this.staticRoot && (method === 'GET' || method === 'HEAD')) {
        return this.sendStaticFallback(method, reply, pathOnly, requestId);
      }
      reply.code(404).send({
        statusCode: 404,
        code: 'NOT_FOUND',
        message: '요청한 경로를 찾을 수 없습니다.',
        requestId,
      });
      return;
    }

    if (exception instanceof HttpException) {
      const status = exception.getStatus();
      const body = exception.getResponse();
      let message = exception.message;
      let fieldErrors: Record<string, string> | undefined;
      let explicitCode: string | undefined;

      if (typeof body === 'string') {
        message = body;
      } else if (body && typeof body === 'object') {
        const record = body as Record<string, unknown>;
        if (Array.isArray(record.message)) message = record.message.map(String).join(', ');
        else if (typeof record.message === 'string') message = record.message;
        if (record.fieldErrors && typeof record.fieldErrors === 'object' && !Array.isArray(record.fieldErrors)) {
          fieldErrors = record.fieldErrors as Record<string, string>;
        }
        if (typeof record.code === 'string') explicitCode = record.code;
      }

      const code = explicitCode ?? (fieldErrors ? 'VALIDATION_ERROR' : STATUS_CODES[status] ?? 'HTTP_ERROR');
      reply.code(status).send({
        statusCode: status,
        code,
        message,
        ...(fieldErrors ? { fieldErrors } : {}),
        requestId,
      });
      return;
    }

    console.error(
      JSON.stringify({
        level: 'error',
        requestId,
        method: req.method,
        path: req.routeOptions.url ?? scrubLogText(req.url.split('?')[0]),
        error: redactLogPayload(exception),
      }),
    );
    reply.code(500).send({
      statusCode: 500,
      code: 'INTERNAL_SERVER_ERROR',
      message: '요청을 처리하지 못했습니다. 잠시 후 다시 시도해 주세요.',
      requestId,
    });
  }

  private async sendStaticFallback(
    method: string,
    reply: FastifyReply,
    pathOnly: string,
    requestId: string,
  ): Promise<void> {
    const match = pathOnly.match(/^\/s\/([A-Za-z0-9_-]{1,24})\/([a-z]+)\/?$/);
    if (match && (schoolAreas as readonly string[]).includes(match[2])) {
      try {
        const html = await readFile(join(this.staticRoot!, 's', 'A', match[2], 'index.html'), 'utf8');
        reply.code(200).type('text/html; charset=utf-8').send(method === 'HEAD' ? '' : html);
        return;
      } catch {}
    }
    try {
      const notFound = await readFile(join(this.staticRoot!, '404.html'), 'utf8');
      reply.code(404).type('text/html; charset=utf-8').send(method === 'HEAD' ? '' : notFound);
      return;
    } catch {}
    reply.code(404).send({
      statusCode: 404,
      code: 'NOT_FOUND',
      message: '요청한 경로를 찾을 수 없습니다.',
      requestId,
    });
  }
}

@Injectable()
export class RateLimitGuard implements CanActivate {
  private readonly hits = new Map<string, { count: number; resetAt: number }>();
  private readonly windowMs = Math.max(1000, Number(process.env.STAFF_RATE_LIMIT_WINDOW_MS || 60000));
  private readonly authMax = Math.max(1, Number(process.env.STAFF_RATE_LIMIT_AUTH_MAX || 40));
  private readonly apiMax = Math.max(1, Number(process.env.STAFF_RATE_LIMIT_API_MAX || 600));

  canActivate(ctx: ExecutionContext): boolean {
    const req = ctx.switchToHttp().getRequest<RequestWithId>();
    const urlPath = req.url.split('?')[0];
    if (!urlPath.startsWith('/api/')) return true;

    const now = Date.now();
    if (this.hits.size > 5000) {
      for (const [k, entry] of this.hits) {
        if (entry.resetAt <= now) this.hits.delete(k);
      }
    }

    const bucket = urlPath.startsWith('/api/auth/') ? 'auth' : 'api';
    const limit = bucket === 'auth' ? this.authMax : this.apiMax;
    const cookie = req.headers.cookie ?? '';
    const sessionDigest = cookie ? createHash('sha256').update(cookie).digest('hex').slice(0, 16) : 'anon';
    const key = createHash('sha256')
      .update(`${bucket}|${req.ip || 'local'}|${sessionDigest}`)
      .digest('hex')
      .slice(0, 24);

    let entry = this.hits.get(key);
    if (!entry || entry.resetAt <= now) {
      entry = { count: 0, resetAt: now + this.windowMs };
      this.hits.set(key, entry);
    }
    entry.count++;

    if (entry.count > limit) {
      const reply = ctx.switchToHttp().getResponse<FastifyReply>();
      reply.header('Retry-After', String(Math.max(1, Math.ceil((entry.resetAt - now) / 1000))));
      throw new HttpException(
        { code: 'TOO_MANY_REQUESTS', message: '요청이 너무 많습니다. 잠시 후 다시 시도해 주세요.' },
        429,
      );
    }
    return true;
  }
}

export function attachPlatformHooks(app: NestFastifyApplication) {
  const fastify = app.getHttpAdapter().getInstance();
  fastify.addHook('onRequest', async (req: RequestWithId, reply: FastifyReply) => {
    const incoming = req.headers['x-request-id'];
    const requestId = typeof incoming === 'string' && UUID_RE.test(incoming) ? incoming : randomUUID();
    req.requestId = requestId;
    reply.header('X-Request-Id', requestId);
  });
  fastify.addHook('onSend', async (_req: RequestWithId, reply: FastifyReply, payload: unknown) => {
    if (!reply.hasHeader('X-Content-Type-Options')) reply.header('X-Content-Type-Options', 'nosniff');
    if (!reply.hasHeader('X-Frame-Options')) reply.header('X-Frame-Options', 'DENY');
    if (!reply.hasHeader('Referrer-Policy')) reply.header('Referrer-Policy', 'strict-origin-when-cross-origin');
    if (!reply.hasHeader('Permissions-Policy')) reply.header('Permissions-Policy', 'camera=(), microphone=(), geolocation=()');
    if (!reply.hasHeader('Cross-Origin-Opener-Policy')) reply.header('Cross-Origin-Opener-Policy', 'same-origin-allow-popups');
    return payload;
  });
}

export function registerDynamicOrgFallback(app: NestFastifyApplication, outDir: string) {
  app.get(PlatformExceptionFilter).setStaticRoot(outDir);
}
