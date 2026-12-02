import { useContext, useLayoutEffect, useRef, useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import {
  collectionMethods,
  type CollectionMethod,
  type CollectionSettings as Settings,
  type DepositInstructions,
} from '../shared/billing';
import { ApiError, send, useResource } from './api';
import { Field, SettingsRow, SettingsSection, Spinner, Switch } from './FormControls';
import { StaffSelect } from './StaffSelect';
import { ToastContext } from './Toast';

const methodDescriptions: Record<CollectionMethod, string> = {
  bank: '보호자에게 계좌 입금을 안내하고 확인 후 원장에 수납을 기록합니다.',
  terminal: '학원 현장 카드 단말기 결제 내역을 원장에 수납으로 기록합니다.',
  cash: '현금 수납 내역을 원장에 직접 기록합니다.',
};

const depositFields = [
  ['academy', '청구 학원명'],
  ['bank', '은행'],
  ['number', '계좌번호'],
  ['holder', '예금주'],
] as const;

export function CollectionSettingsForm({
  prefix,
  version,
  inline = false,
  autoFocus = false,
  onCancel,
}: {
  prefix: string;
  version: string;
  inline?: boolean;
  autoFocus?: boolean;
  onCancel?: () => void;
}) {
  const path = prefix + '/billing/methods';
  const cache = useQueryClient();
  const settings = useResource<Settings>(path, version);
  const [busy, setBusy] = useState(false);
  const [draft, setDraft] = useState<Settings | null>(null);
  const [error, setError] = useState('');
  const [touchedNumber, setTouchedNumber] = useState(false);
  const formRef = useRef<HTMLFormElement>(null);
  const toast = useContext(ToastContext);
  const selection = draft ?? settings.data;

  useLayoutEffect(() => {
    if (autoFocus && selection)
      formRef.current?.querySelector<HTMLElement>('button, select, input')?.focus({ preventScroll: true });
  }, [autoFocus, !!selection]);

  const rawNumber = selection?.deposit?.number.trim() ?? '';
  const accountNumberError =
    touchedNumber && rawNumber && !/^[0-9][0-9-]{4,30}[0-9]$/.test(rawNumber)
      ? '숫자와 하이픈(-) 6~32자리로 입력하세요.'
      : undefined;

  async function save() {
    if (!draft || busy) return;
    setBusy(true);
    setError('');
    try {
      const deposit =
        draft.deposit && Object.values(draft.deposit).some((field) => field.trim()) ? draft.deposit : null;
      await send(path, { ...draft, deposit }, 'PUT');
      await cache.invalidateQueries({
        queryKey: ['staff', version],
        predicate: ({ queryKey }) => {
          const url = queryKey[2];
          return (
            url === path ||
            (typeof url === 'string' &&
              url.startsWith(prefix + '/students/') &&
              (url.endsWith('/billing') || url.endsWith('/payer-link')))
          );
        },
      });
      setDraft(null);
      setTouchedNumber(false);
      if (!inline) onCancel?.();
      toast({ message: '수납 방식을 저장했습니다.' });
    } catch (e) {
      setError(e instanceof Error ? e.message : '수납 방식을 저장하지 못했습니다.');
      if (e instanceof ApiError && e.status === 409) {
        setDraft(null);
        await settings.refetch();
      }
    } finally {
      setBusy(false);
    }
  }

  return (
    <form
      ref={formRef}
      aria-label="수납 방식 설정"
      className={inline ? 'settings-inline-form' : 'settings-inline-form collection-panel-form'}
      onSubmit={(e) => {
        e.preventDefault();
        void save();
      }}
    >
      {!selection && (
        <SettingsSection title="수납 방식">
          <div className="settings-subblock">
            <p role="status">
              {settings.error ? '수납 방식을 열지 못했습니다.' : '수납 방식을 불러오는 중입니다.'}{' '}
              {settings.error && (
                <button type="button" className="text-button" onClick={() => void settings.refetch()}>
                  다시 조회
                </button>
              )}
            </p>
          </div>
        </SettingsSection>
      )}

      {selection?.merchants && (
        <SettingsSection
          title="토스 시험 상점"
          description="상점을 선택하면 이 학원의 청구 목록과 새 청구가 시험 환경으로 전환됩니다. 기존 청구의 상점은 유지됩니다."
        >
          <SettingsRow
            label="새 청구의 시험 상점"
            description={selection.merchant ? '학원별 PG 시험 상점 연동 중' : '연결 안 함 (모의 PG / 직접 수납)'}
            control={
              <StaffSelect
                name="merchant"
                label="새 청구의 시험 상점"
                value={selection.merchant ? 'mid/' + selection.merchant : 'none'}
                disabled={busy}
                options={[
                  { value: 'none', label: '연결 안 함' },
                  ...selection.merchants.map((m) => ({ ...m, value: 'mid/' + m.value })),
                ]}
                onChange={(value) =>
                  setDraft({ ...selection, merchant: value === 'none' ? null : value.slice(4) })
                }
              />
            }
          />
        </SettingsSection>
      )}

      {selection && !selection.merchant && (
        <SettingsSection
          title="직접 수납 방식"
          description="이 학원에서 직원이 직접 수납을 기록할 결제 수단을 선택합니다."
        >
          {(Object.keys(collectionMethods) as CollectionMethod[]).map((method) => {
            const inputId = 'collection-method-' + method;
            const enabled = selection.methods.includes(method);
            return (
              <SettingsRow
                key={method}
                htmlFor={inputId}
                label={collectionMethods[method]}
                description={methodDescriptions[method]}
                control={
                  <Switch
                    id={inputId}
                    label={collectionMethods[method]}
                    showLabel={false}
                    checked={enabled}
                    disabled={busy}
                    onChange={(checked) =>
                      setDraft({
                        ...selection,
                        methods: checked
                          ? [...selection.methods, method]
                          : selection.methods.filter((m) => m !== method),
                      })
                    }
                  />
                }
              />
            );
          })}
        </SettingsSection>
      )}

      {selection && (
        <SettingsSection
          title="대납 링크"
          description={
            selection.merchants
              ? '대납 허용을 끄면 기존 한 건 대납 링크가 만료됩니다.'
              : '대납 또는 계좌 입금을 끄거나 입금 계좌를 바꾸면 기존 한 건 대납 링크가 만료됩니다.'
          }
          footer={
            <div className="settings-section-actions">
              {(!inline || draft !== null) && (
                <button
                  type="button"
                  className="button"
                  disabled={busy}
                  onClick={() => {
                    if (inline) {
                      setDraft(null);
                      setError('');
                      setTouchedNumber(false);
                    } else onCancel?.();
                  }}
                >
                  취소
                </button>
              )}
              <button
                type="submit"
                className="primary"
                aria-busy={busy || undefined}
                disabled={!draft || busy}
              >
                {busy && <Spinner />}
                {busy ? '저장 중' : '저장'}
              </button>
            </div>
          }
        >
          <SettingsRow
            htmlFor="allow-invoice-share"
            label="전달받은 사람의 한 건 대납 허용"
            description="보호자가 발급한 결제 링크를 통해 타인이 해당 청구를 대신 납부할 수 있습니다."
            control={
              <Switch
                id="allow-invoice-share"
                label="전달받은 사람의 한 건 대납 허용"
                showLabel={false}
                checked={selection.allowInvoiceShare}
                disabled={busy}
                onChange={(checked) => setDraft({ ...selection, allowInvoiceShare: checked })}
              />
            }
          />
          {!selection.merchant && selection.allowInvoiceShare && selection.methods.includes('bank') && (
            <div className="settings-subblock">
              <div className="settings-row-info">
                <strong className="settings-row-title">납부자에게 안내할 입금 계좌</strong>
                <small className="settings-row-desc">
                  계좌 입금 방식과 한 건 대납이 모두 켜져 있을 때 결제 화면에 표시됩니다.
                </small>
              </div>
              <div className="deposit-fields-grid">
                {depositFields.map(([key, label]) => (
                  <Field
                    key={key}
                    label={label}
                    error={key === 'number' ? accountNumberError : undefined}
                    reserveSlot={key === 'number'}
                  >
                    {(fp) => (
                      <input
                        {...fp}
                        value={selection.deposit?.[key] ?? ''}
                        maxLength={key === 'number' ? 32 : 60}
                        disabled={busy}
                        autoComplete="off"
                        onBlur={() => {
                          if (key === 'number') setTouchedNumber(true);
                        }}
                        onChange={(e) => {
                          const account: DepositInstructions = selection.deposit ?? {
                            academy: '',
                            bank: '',
                            number: '',
                            holder: '',
                          };
                          setDraft({
                            ...selection,
                            deposit: { ...account, [key]: e.currentTarget.value },
                          });
                        }}
                      />
                    )}
                  </Field>
                ))}
              </div>
            </div>
          )}
          {error && (
            <div className="settings-subblock">
              <p role="alert" className="school-error">
                {error}
              </p>
            </div>
          )}
        </SettingsSection>
      )}
    </form>
  );
}
