import { fileURLToPath } from 'node:url';
import { PHASE_DEVELOPMENT_SERVER } from 'next/constants.js';

export default function config(phase) {
  const dev = phase === PHASE_DEVELOPMENT_SERVER;
  return {
    outputFileTracingRoot: fileURLToPath(new URL('./', import.meta.url)),
    ...(dev
      ? { rewrites: async () => [{ source: '/api/:path*', destination: (process.env.STAFF_ORIGIN ?? 'http://127.0.0.1:4327') + '/api/:path*' }] }
      : { output: 'export' }),
    trailingSlash: true,
    devIndicators: false,
  };
}
