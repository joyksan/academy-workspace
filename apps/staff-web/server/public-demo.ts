import type { FastifyInstance } from 'fastify';

const publicPath = /^(?:\/$|\/index\.(?:html|txt)$|\/(?:s|portal|payment|_next|providers|notices)(?:\/|$)|\/api\/(?:school|portal|auth|payer|pg)\/)/;

export function publicDemoOrg() {
  if (process.env.STAFF_PUBLIC_DEMO !== '1') return null;
  const org = process.env.STAFF_PUBLIC_DEMO_ORG;
  if (!org || !/^[A-Za-z0-9_-]{1,24}$/.test(org)) throw new Error('공개 시연의 학원을 지정하세요.');
  return org;
}

export function restrictPublicDemo(server: FastifyInstance, origin: URL, org: string) {
  if (origin.protocol !== 'https:') throw new Error('공개 시연에는 HTTPS 출처가 필요합니다.');
  server.addHook('onRequest', (request, reply, done) => {
    if (request.headers.host !== origin.host) {
      reply.code(421).send();
      return;
    }
    let path: string;
    try {
      path = decodeURIComponent(new URL(request.url, origin).pathname);
    } catch {
      reply.code(400).send();
      return;
    }
    if (!publicPath.test(path) || path.includes('\\') || path.split('/').some((part) => part === '.' || part === '..')) {
      reply.code(404).send();
      return;
    }
    const routeOrg = /^\/s\/([^/]+)/.exec(path)?.[1];
    if ((request.method === 'GET' || request.method === 'HEAD') && routeOrg && routeOrg !== org) {
      reply.header('Cache-Control', 'no-store').redirect(`/s/${org}/work/`);
      return;
    }
    done();
  });
}
