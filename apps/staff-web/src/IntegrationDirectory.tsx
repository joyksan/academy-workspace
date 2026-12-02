import { ExternalLink, Plus } from 'lucide-react';
import { useContext, useLayoutEffect, useRef, useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { ApiError, isAccessDenied, send, useResource } from './api';
import { Field, SettingsSection, Spinner } from './FormControls';
import { ToastContext } from './Toast';
import { PageHeading } from './PageHeading';
import { demoRegistrationKey, PaymentProviderDemo, paymentProviders, readDemoRegistrations, type PaymentProvider } from './PaymentProviderDemo';
import { RecordWorkspace } from './RecordWorkspace';
import { WorkFrame } from './WorkFrame';
import { useDraftLeave } from './useDraftLeave';
import type { Route } from './navigation';
import type { AnimateSplit } from './splitViewMotion';

type Connection = {
  id: string;
  mid: string | null;
  label: string;
  version: number;
  webhookConfigured: boolean;
};
const empty: Connection = { id: '', mid: null, label: '', version: 0, webhookConfigured: false };

type Editor = { kind: 'toss'; entry: Connection } | { kind: 'provider'; provider: PaymentProvider };

export function IntegrationDirectory({
  scope,
  prefix,
  version,
  route,
  animateSplit,
}: {
  scope: string;
  prefix: string;
  version: string;
  route: Route;
  animateSplit: AnimateSplit;
}) {
  const path = prefix + '/billing/connections/toss';
  const list = useResource<(Connection | { id: string; mid: string; label: string; serverManaged: true })[]>(
    path,
    version,
  );
  const cache = useQueryClient();
  const [edit, setEdit] = useState<Editor | null>(null);
  const [registrations, setRegistrations] = useState(() => readDemoRegistrations(scope));
  const [full, setFull] = useState(false);
  const trigger = useRef<HTMLButtonElement | null>(null);
  const toast = useContext(ToastContext);
  function open(editor: Editor, button: HTMLButtonElement) {
    animateSplit({ area: 'settings', open: true }, () => {
      trigger.current = button;
      setFull(false);
      setEdit(editor);
    });
  }
  function clearEditor() {
    setEdit(null);
    setFull(false);
  }
  function close() {
    animateSplit({ area: 'settings', open: false }, clearEditor);
  }
  function saveDemo(provider: PaymentProvider, name: string) {
    try {
      localStorage.setItem(demoRegistrationKey(scope, provider), name);
    } catch {
      return false;
    }
    animateSplit({ area: 'settings', open: false }, () => {
      setRegistrations((previous) => ({ ...previous, [provider.id]: name }));
      clearEditor();
    });
    toast({ message: '시연 등록을 저장했습니다.' });
    return true;
  }
  const expand = () => setFull((value) => !value);
  useLayoutEffect(() => {
    if (isAccessDenied(list.error)) animateSplit(null, clearEditor);
  }, [animateSplit, list.error]);
  useLayoutEffect(() => {
    if (!edit && trigger.current) {
      trigger.current.focus({ preventScroll: true });
      trigger.current = null;
    }
  }, [edit]);
  return (
    <div className="school-page sheet-page academy-settings">
      <RecordWorkspace route={route} open={!!edit} full={full}>
        <div className="desk-list" data-split-pane="list">
          <PageHeading title="외부 서비스 연동" />
          <div className="settings-body">
            <SettingsSection title="온라인 결제">
              <div className="integration-row">
                <img src="/providers/tosspayments.png" alt="" width="28" height="28" />
                <div className="integration-name">
                  <strong>토스페이먼츠</strong>
                  <small>시험 상점{list.data && ` · ${list.data.length}개 등록`}</small>
                </div>
                <button
                  className="button"
                  disabled={!list.data || !!edit}
                  onClick={(e) => open({ kind: 'toss', entry: empty }, e.currentTarget)}
                >
                  <Plus size={14} aria-hidden /> 상점 등록
                </button>
              </div>
              {list.data?.length ? (
                <ul className="settings-merchant-list">
                  {list.data.map((m) => (
                    <li key={m.id}>
                      <div className="merchant-info">
                        <strong>{m.label}</strong>
                        <small>{m.mid ? 'MID ' + m.mid : '첫 거래 확인 전'}</small>
                        <details>
                          <summary>웹훅 설정</summary>
                          <p>
                            {'serverManaged' in m || m.webhookConfigured ? '보안 키 등록됨' : '보안 키 미등록'} ·
                            개발자센터에 공개 HTTPS 주소와 아래 경로를 등록하세요.
                          </p>
                          <code>/api/pg/toss-test/{encodeURIComponent(m.id)}/events</code>
                        </details>
                      </div>
                      {'serverManaged' in m ? (
                        <small>서버 관리</small>
                      ) : (
                        <button
                          className="text-button"
                          aria-label={m.label + ' 키 교체'}
                          disabled={!!edit}
                          onClick={(e) => open({ kind: 'toss', entry: m }, e.currentTarget)}
                        >
                          키 교체
                        </button>
                      )}
                    </li>
                  ))}
                </ul>
              ) : (
                <p role="status" className="merchant-status">
                  {list.error
                    ? '상점 목록을 열지 못했습니다.'
                    : list.data
                      ? '등록한 시험 상점이 없습니다.'
                      : '시험 상점을 불러오는 중입니다.'}
                  {list.error && (
                    <button className="text-button" onClick={() => void list.refetch()}>
                      다시 조회
                    </button>
                  )}
                </p>
              )}
            </SettingsSection>
            <SettingsSection title="다른 결제 서비스">
              <ul className="integration-directory-list" role="list">
                {paymentProviders.map((provider) => {
                  const registration = registrations[provider.id];
                  const detail = registration ? '시연 등록됨 · ' + registration : provider.category;
                  const action = registration ? '관리' : '등록';
                  return (
                    <li className="integration-row" key={provider.id}>
                      <img src={`/providers/${provider.id}.png`} alt="" width="28" height="28" />
                      <div className="integration-name">
                        <strong>{provider.name}</strong>
                        <small title={registration ? detail : undefined}>{detail}</small>
                      </div>
                      <button
                        type="button"
                        className="button"
                        disabled={!!edit || isAccessDenied(list.error)}
                        aria-label={`${provider.name} ${action}`}
                        onClick={(event) => open({ kind: 'provider', provider }, event.currentTarget)}
                      >
                        {!registration && <Plus size={14} aria-hidden />} {action}
                      </button>
                    </li>
                  );
                })}
              </ul>
            </SettingsSection>
            <SettingsSection title="메시지">
              <div className="integration-row">
                <img src="/providers/nhn-cloud.png" alt="" width="28" height="28" />
                <div className="integration-name">
                  <strong>보호자 청구 알림톡</strong>
                  <small>NHN Cloud · 서버 관리</small>
                </div>
                <a
                  className="text-button"
                  aria-label="NHN Cloud 알림톡 안내 (새 탭)"
                  href="https://docs.nhncloud.com/ko/Notification/KakaoTalk%20Bizmessage/ko/alimtalk-api-guide/"
                  target="_blank"
                  rel="noreferrer"
                >
                  안내 <ExternalLink size={14} aria-hidden />
                </a>
              </div>
            </SettingsSection>
          </div>
        </div>
        {edit && (
          <div className="desk-panel" data-split-pane="detail">
            {edit.kind === 'provider' ? (
              <PaymentProviderDemo
                key={edit.provider.id}
                provider={edit.provider}
                initialName={registrations[edit.provider.id] ?? ''}
                full={full}
                expand={expand}
                close={close}
                save={(name) => saveDemo(edit.provider, name)}
              />
            ) : (
              <ConnectionEditor
                key={edit.entry.id}
                entry={edit.entry}
                path={path}
                full={full}
                expand={expand}
                denied={() => {
                  animateSplit(null, clearEditor);
                  void list.refetch();
                }}
                close={close}
                saved={async () => {
                  close();
                  await cache.invalidateQueries({ queryKey: ['staff', version] });
                  toast({ message: '시험 상점 키를 저장했습니다.' });
                }}
              />
            )}
          </div>
        )}
      </RecordWorkspace>
    </div>
  );
}

function ConnectionEditor({
  entry,
  path,
  full,
  expand,
  denied,
  close,
  saved,
}: {
  entry: Connection;
  path: string;
  full: boolean;
  expand: () => void;
  denied: () => void;
  close: () => void;
  saved: () => Promise<void>;
}) {
  const [label, setLabel] = useState(entry.label);
  const [clientKey, setClientKey] = useState('');
  const [secretKey, setSecretKey] = useState('');
  const [webhookKey, setWebhookKey] = useState('');
  const [touched, setTouched] = useState<Record<string, boolean>>({});
  const touch = (k: string) => setTouched((prev) => (prev[k] ? prev : { ...prev, [k]: true }));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [leave, setLeave] = useState<(() => void) | null>(null);
  const lastInput = useRef<HTMLInputElement | null>(null);
  const leaving = useDraftLeave(
    label !== entry.label || !!(clientKey || secretKey || webhookKey),
    busy,
    (resume) => setLeave(() => resume),
  );
  return (
    <WorkFrame
      title={entry.version ? '시험 상점 키 교체' : '시험 상점 등록'}
      full={full}
      expand={expand}
      close={() => {
        if (!busy) close();
      }}
    >
      <form
        className="merchant-form"
        autoComplete="off"
        onFocus={(event) => {
          if (event.target instanceof HTMLInputElement) lastInput.current = event.target;
        }}
        onSubmit={async (e) => {
          e.preventDefault();
          if (busy || leave) return;
          setBusy(true);
          setError('');
          try {
            await send(
              path,
              {
                label: label.trim(),
                clientKey: clientKey.trim(),
                secretKey,
                ...(webhookKey ? { webhookKey } : {}),
                version: entry.version,
                connectionId: entry.id || undefined,
              },
              'PUT',
            );
            await saved();
          } catch (cause) {
            if (isAccessDenied(cause)) {
              denied();
              return;
            }
            setError(cause instanceof ApiError ? cause.message : '저장하지 못했습니다. 다시 시도해 주세요.');
          } finally {
            setBusy(false);
          }
        }}
      >
        <div className="merchant-key-guide">
          <p>같은 시험 상점의 ‘결제창(구버전)’용 API 개별 연동 키를 입력하세요.</p>
          <a href="https://developers.tosspayments.com/my/api-keys" target="_blank" rel="noreferrer">
            개발자센터 열기 <ExternalLink size={14} aria-hidden />
          </a>
        </div>
        <Field
          label="상점 이름"
          error={touched.label && !label.trim() ? '상점 이름을 입력하세요.' : undefined}
          reserveSlot
        >
          {(fp) => (
            <input
              {...fp}
              name="label"
              autoFocus
              required
              maxLength={60}
              value={label}
              onBlur={() => touch('label')}
              onChange={(e) => setLabel(e.currentTarget.value)}
            />
          )}
        </Field>
        <Field
          label="클라이언트 키"
          error={touched.clientKey && !clientKey.trim() ? '클라이언트 키를 입력하세요.' : undefined}
          reserveSlot
        >
          {(fp) => (
            <input
              {...fp}
              name="clientKey"
              required
              placeholder="test_ck_…"
              spellCheck={false}
              value={clientKey}
              onBlur={() => touch('clientKey')}
              onChange={(e) => setClientKey(e.currentTarget.value)}
            />
          )}
        </Field>
        <Field
          label="시크릿 키"
          error={touched.secretKey && !secretKey ? '시크릿 키를 입력하세요.' : undefined}
          reserveSlot
        >
          {(fp) => (
            <input
              {...fp}
              name="secretKey"
              type="password"
              required
              placeholder="test_sk_…"
              autoComplete="new-password"
              value={secretKey}
              onBlur={() => touch('secretKey')}
              onChange={(e) => setSecretKey(e.currentTarget.value)}
            />
          )}
        </Field>
        <div className="merchant-webhook-field">
          <label htmlFor="merchant-webhook-input">
            웹훅 보안 키{entry.webhookConfigured ? '' : ' (선택)'}
          </label>
          <input
            id="merchant-webhook-input"
            name="webhookKey"
            type="password"
            aria-describedby="merchant-webhook-hint"
            minLength={64}
            maxLength={64}
            autoComplete="new-password"
            value={webhookKey}
            onChange={(e) => setWebhookKey(e.currentTarget.value)}
          />
          <p id="merchant-webhook-hint">
            {entry.webhookConfigured
              ? '시크릿 키를 교체할 때는 함께 발급된 보안 키를 입력하세요.'
              : '결제·환불 상태 변경을 웹훅으로 받으려면 보안 키를 등록하세요.'}
          </p>
        </div>
        {error && <p className="school-error" role="alert">{error}</p>}
        {leave ? (
          <div className="consult-discard" role="alert">
            <p>저장하지 않은 입력을 버리고 이동할까요?</p>
            <div className="consult-actions">
              <button className="button" type="button" autoFocus onClick={() => {
                setLeave(null);
                lastInput.current?.focus();
              }}>
                계속 편집
              </button>
              <button
                className="button"
                type="button"
                onClick={() => {
                  leaving.current = true;
                  leave();
                }}
              >
                입력 버리기
              </button>
            </div>
          </div>
        ) : (
          <div className="consult-actions">
            <button type="button" disabled={busy} className="button" onClick={close}>
              취소
            </button>
            <button className="primary" aria-busy={busy || undefined} disabled={busy}>
              {busy && <Spinner />}
              {busy ? '저장 중' : '저장'}
            </button>
          </div>
        )}
      </form>
    </WorkFrame>
  );
}
