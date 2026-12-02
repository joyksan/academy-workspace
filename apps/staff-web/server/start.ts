import { fileURLToPath } from 'node:url';
import { buildServer } from './api.ts';
import { registerDynamicOrgFallback } from './platform.ts';
import { publicDemoOrg, restrictPublicDemo } from './public-demo.ts';
process.env.STAFF_OUTBOX_POLL_MS ??= '5000';
const outDir = fileURLToPath(new URL('../../out/', import.meta.url));
const publicOrg = publicDemoOrg();
const app = await buildServer();
if (publicOrg) {
  restrictPublicDemo(app.getHttpAdapter().getInstance(), new URL(process.env.STAFF_ORIGIN ?? ''), publicOrg);
}
app.useStaticAssets({ root: outDir, index: ['index.html'] });
registerDynamicOrgFallback(app, outDir);
app.enableShutdownHooks();
await app.listen(Number(process.env.STAFF_WEB_PORT || 4327), process.env.STAFF_WEB_HOST || '127.0.0.1');
console.log('직원 웹 프로토타입 ' + (await app.getUrl()));
