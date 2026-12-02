import { BadRequestException, ConflictException, ServiceUnavailableException } from '@nestjs/common';
import { CompactEncrypt, compactDecrypt } from 'jose';
import { createHash } from 'node:crypto';
import type { Pool, PoolClient } from 'pg';
import { testMerchants } from './toss-merchants.ts';

type DB = Pool | PoolClient;
interface Input {
  mid?: string;
  connectionId?: string;
  label: string;
  version: number;
  clientKey: string;
  secretKey: string;
  webhookKey?: string;
}
function encryptionKey() {
  const key = process.env.STAFF_MERCHANT_ENCRYPTION_KEY;
  if (!key || !/^[a-f0-9]{64}$/i.test(key))
    throw new ServiceUnavailableException('서버의 연결 암호화 키를 확인하세요.');
  return Buffer.from(key, 'hex');
}
export async function savedMerchants(db: DB) {
  return (
    await db.query<{
      id: string;
      mid: string | null;
      label: string;
      version: number;
      webhookConfigured: boolean;
    }>(
      `SELECT DISTINCT ON (c.mid) c.mid AS id,
         CASE WHEN b.provider_mid=c.client_key AND b.provider_mid=c.mid THEN NULL ELSE b.provider_mid END AS mid,
         c.label,c.version,
         c.webhook_configured AS "webhookConfigured"
       FROM billing.toss_connections c LEFT JOIN billing.toss_merchant_ids b ON b.connection_id=c.mid
       ORDER BY c.mid,c.version DESC`,
    )
  ).rows;
}
export async function bindMerchantMid(
  db: DB,
  id: string,
  org: string,
  providerMid: string,
  invoice: string | null,
) {
  if (testMerchants(true).some((m) => m.mid === providerMid)) return false;
  const { rows } = await db.query('SELECT billing.bind_toss_mid($1,$2,$3,$4) AS matches', [
    id,
    org,
    providerMid,
    invoice,
  ]);
  return rows[0].matches === true;
}
export async function saveMerchant(db: PoolClient, org: string, body: Input) {
  const text = (v: unknown, pattern: RegExp) => typeof v === 'string' && pattern.test(v);
  if (
    !body ||
    (body.mid !== undefined && body.mid !== '' && !text(body.mid, /^[A-Za-z0-9_-]{1,64}$/)) ||
    (body.connectionId !== undefined &&
      (!body.version ||
        body.mid ||
        !text(body.connectionId, /^(?:[A-Za-z0-9_-]{1,64}|~[A-Za-z0-9_-]{43})$/))) ||
    !text(body.label, /^.{1,60}$/u) ||
    !body.label.trim() ||
    !text(body.clientKey, /^test_ck_[A-Za-z0-9_-]{1,200}$/) ||
    !text(body.secretKey, /^test_sk_[A-Za-z0-9_-]{1,200}$/) ||
    (body.webhookKey !== undefined && body.webhookKey !== '' && !text(body.webhookKey, /^[a-f0-9]{64}$/i)) ||
    !Number.isSafeInteger(body.version) ||
    body.version < 0
  )
    throw new BadRequestException('상점 이름과 API 개별 연동 테스트 키 형식을 확인하세요.');
  if (body.version === 0 && body.mid && /^(test|live)_(g?ck|g?sk)_/.test(body.mid))
    throw new BadRequestException('토스 API 키가 입력됐습니다. 개발자센터에서 상점 ID(MID)를 확인해 입력하세요.');
  // The public client key survives secret rotation. "~" cannot collide with a legacy MID.
  const keyId = '~' + createHash('sha256').update(body.clientKey).digest('base64url');
  const id = body.connectionId ?? (body.mid || keyId);
  if ((id.startsWith('~') && id !== keyId) || (id.startsWith('test_ck_') && id !== body.clientKey))
    throw new BadRequestException('이 연결에 처음 등록한 클라이언트 키를 입력하세요.');
  await db.query('SELECT pg_advisory_xact_lock(hashtextextended($1,38))', [body.clientKey]);
  await db.query('SELECT pg_advisory_xact_lock(hashtextextended($1,37))', [id]);
  const previous = (await db.query('SELECT org,version FROM billing.toss_connection($1)', [id])).rows[0];
  if (
    (previous && previous.org !== org) ||
    (previous?.version ?? 0) !== body.version ||
    testMerchants(true).some((m) => m.mid === id || m.clientKey === body.clientKey) ||
    (await db.query('SELECT billing.toss_client_used_elsewhere($1,$2) AS used', [id, body.clientKey])).rows[0]
      .used
  )
    throw new ConflictException('이미 등록됐거나 변경된 상점입니다. 상점 목록을 다시 확인하세요.');
  let webhookKey = body.webhookKey || null;
  if (previous && !webhookKey) {
    const current = await resolveMerchant(db, id, org);
    if (!current) throw new ConflictException('상점 목록을 다시 확인하세요.');
    if (current.webhookKey && current.secretKey !== body.secretKey)
      throw new BadRequestException(
        '웹훅을 사용하는 상점입니다. 새 시크릿 키와 함께 발급된 보안 키를 입력하세요.',
      );
    webhookKey = current.webhookKey;
  }
  const version = body.version + 1;
  const payload = JSON.stringify({
    org,
    mid: id,
    version,
    clientKey: body.clientKey,
    secretKey: body.secretKey,
    webhookKey,
  });
  const encrypted = await new CompactEncrypt(Buffer.from(payload))
    .setProtectedHeader({ alg: 'dir', enc: 'A256GCM' })
    .encrypt(encryptionKey());
  await db.query(
    'INSERT INTO billing.toss_connections(mid,version,label,client_key,encrypted,webhook_configured) VALUES($1,$2,$3,$4,$5,$6)',
    [id, version, body.label.trim(), body.clientKey, encrypted, !!webhookKey],
  );
  if (version === 1 && !id.startsWith('~') && !(await bindMerchantMid(db, id, org, id, null)))
    throw new ConflictException('이미 연결된 상점입니다. 상점 목록을 다시 확인하세요.');
  return { id, ...(id.startsWith('~') ? {} : { mid: id }), version };
}
export async function resolveMerchant(db: DB, mid: string, org?: string) {
  const legacy = testMerchants().find((m) => m.mid === mid && (!org || org === m.org));
  if (legacy) return legacy;
  const row = (await db.query('SELECT * FROM billing.toss_connection($1)', [mid])).rows[0];
  if (!row || (org && row.org !== org)) return null;
  try {
    const { plaintext } = await compactDecrypt(row.encrypted, encryptionKey(), {
      keyManagementAlgorithms: ['dir'],
      contentEncryptionAlgorithms: ['A256GCM'],
    });
    const m = JSON.parse(new TextDecoder().decode(plaintext));
    if (m.org !== row.org || m.mid !== mid || m.version !== row.version) throw Error();
    return { ...m, label: row.label } as {
      org: string;
      mid: string;
      label: string;
      clientKey: string;
      secretKey: string;
      webhookKey: string | null;
    };
  } catch {
    throw new ServiceUnavailableException('상점 자격증명을 열지 못했습니다.');
  }
}
export async function selectedStoredMerchant(db: PoolClient) {
  return (
    await db.query<{
      mid: string;
    }>(`SELECT c.mid FROM (SELECT merchant_mid FROM billing.collection_settings ORDER BY version DESC LIMIT 1) s
    JOIN billing.toss_connections c ON c.mid=s.merchant_mid LIMIT 1`)
  ).rows[0]?.mid;
}
