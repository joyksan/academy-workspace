import { ServiceUnavailableException } from '@nestjs/common';

interface Merchant {
  mid: string;
  org: string;
  label: string;
  clientKey: string;
  secretKey: string;
  webhookKey: string;
}
const configurationError = () => new ServiceUnavailableException('토스 시험 상점 연결 설정을 확인하세요.');

// The server registry is private. Only MID, display label and the checkout client key may reach clients.
export function testMerchants(includeInactive = false): Merchant[] {
  const raw = process.env.STAFF_TOSS_TEST_MERCHANTS;
  if (raw === undefined || (!includeInactive && process.env.STAFF_PG_MODE !== 'toss-test')) return [];
  let entries;
  try {
    entries = JSON.parse(raw);
  } catch {
    throw configurationError();
  }
  if (
    !Array.isArray(entries) ||
    entries.some(
      (m) =>
        !m ||
        typeof m.mid !== 'string' ||
        !/^[a-zA-Z0-9_-]{1,64}$/.test(m.mid) ||
        typeof m.org !== 'string' ||
        !m.org.trim() ||
        typeof m.label !== 'string' ||
        !m.label.trim() ||
        m.label.length > 60 ||
        typeof m.clientKey !== 'string' ||
        !/^test_ck_\S+$/.test(m.clientKey) ||
        typeof m.secretKey !== 'string' ||
        !/^test_sk_\S+$/.test(m.secretKey) ||
        typeof m.webhookKey !== 'string' ||
        !/^[a-f0-9]{64}$/i.test(m.webhookKey),
    )
  )
    throw configurationError();
  for (const field of ['mid', 'clientKey', 'secretKey', 'webhookKey']) {
    if (new Set(entries.map((m) => m[field])).size !== entries.length) throw configurationError();
  }
  return entries;
}
export function orderMerchant(org: string, mid: string) {
  const merchant = testMerchants().find((m) => m.mid === mid && m.org === org);
  if (!merchant) throw configurationError();
  return merchant;
}
export const hasMerchantRegistry = () =>
  process.env.STAFF_PG_MODE === 'toss-test' && process.env.STAFF_TOSS_TEST_MERCHANTS !== undefined;
