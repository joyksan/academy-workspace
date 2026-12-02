import { betterAuth } from 'better-auth';
import { Pool } from 'pg';

export function authPool(connectionString: string) {
  return new Pool({
    connectionString,
    options: '-c search_path=staff_auth',
    max: 4,
    connectionTimeoutMillis: 15000,
  });
}

export function staffAuth(database: Pool, allowLocalProvisioning = false) {
  const secret = process.env.STAFF_AUTH_SECRET;
  if (!secret || secret.length < 32) throw new Error('npm run db:up으로 직원 인증을 준비해 주세요.');
  const baseURL = process.env.STAFF_ORIGIN || 'http://127.0.0.1:4327';
  return betterAuth({
    appName: '학원 직원 웹',
    database,
    baseURL,
    secret,
    trustedOrigins: [baseURL, 'http://127.0.0.1:4328'],
    emailAndPassword: { enabled: true, disableSignUp: !allowLocalProvisioning, autoSignIn: false },
    session: { expiresIn: 12 * 60 * 60, cookieCache: { enabled: false } },
    advanced: { cookiePrefix: 'academy-staff' },
    telemetry: { enabled: false },
  });
}
