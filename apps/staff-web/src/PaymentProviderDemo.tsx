import { ExternalLink } from 'lucide-react';
import { useRef, useState } from 'react';
import { Field } from './FormControls';
import { WorkFrame, type FrameActions } from './WorkFrame';
import { useDraftLeave } from './useDraftLeave';

export const paymentProviders = [
  {
    id: 'payssam', name: '결제선생', category: '모바일 청구서',
    guide: '파트너 계약 안내', url: 'https://guide.payssam.kr/ko/articles/파트너-계약-절차-619baf13',
  },
  {
    id: 'nhn-kcp', name: 'NHN KCP', category: '온라인 결제 대행',
    guide: '가맹 신청 열기', url: 'https://developer.kcp.co.kr/support/signup',
  },
  {
    id: 'kg-inicis', name: 'KG이니시스', category: '온라인 결제 대행',
    guide: '전자계약 안내', url: 'https://www.inicis.com/pg-econtract',
  },
  {
    id: 'portone', name: '포트원', category: '여러 결제대행사 연동',
    guide: '전자결제 신청 안내', url: 'https://developers.portone.io/opi/ko/console/guide/reg?v=v2',
  },
  {
    id: 'rallyz', name: '랠리즈', category: '학원 청구·수납',
    guide: '수납 서비스 도입 안내', url: 'https://www.rallyz.co.kr/introduce/payment',
  },
] as const;

export type PaymentProvider = typeof paymentProviders[number];
const registrationNameLimit = 60;

export function demoRegistrationKey(scope: string, provider: PaymentProvider) {
  return `staff-web-provider-demo:${scope}:${provider.id}`;
}

export function readDemoRegistrations(scope: string): Partial<Record<PaymentProvider['id'], string>> {
  const registrations: Partial<Record<PaymentProvider['id'], string>> = {};
  try {
    for (const provider of paymentProviders) {
      const name = localStorage.getItem(demoRegistrationKey(scope, provider))?.trim();
      if (name && name.length <= registrationNameLimit) registrations[provider.id] = name;
    }
  } catch {}
  return registrations;
}

export function PaymentProviderDemo({
  provider, initialName, full, expand, close, save,
}: FrameActions & {
  provider: PaymentProvider;
  initialName: string;
  save: (name: string) => boolean;
}) {
  const [name, setName] = useState(initialName);
  const [storageError, setStorageError] = useState(false);
  const [leave, setLeave] = useState<(() => void) | null>(null);
  const input = useRef<HTMLInputElement>(null);
  const leaving = useDraftLeave(name !== initialName, false, (resume) => setLeave(() => resume));
  return (
    <WorkFrame title={provider.name + (initialName ? ' 관리' : ' 등록')} full={full} expand={expand} close={close}>
      <form className="merchant-form" onSubmit={(event) => {
        event.preventDefault();
        if (!leave && name.trim()) setStorageError(!save(name.trim()));
      }}>
        <div className="merchant-key-guide">
          <p>시연용 등록 이름을 이 브라우저에 저장합니다.</p>
          <a href={provider.url} target="_blank" rel="noreferrer" aria-label={`${provider.name} ${provider.guide} (새 탭)`}>
            {provider.guide} <ExternalLink size={14} aria-hidden />
          </a>
        </div>
        <Field label="등록 이름">
          {(props) => (
            <input
              {...props}
              ref={input}
              name="registration-name"
              required
              autoFocus
              maxLength={registrationNameLimit}
              value={name}
              onChange={(event) => setName(event.currentTarget.value)}
            />
          )}
        </Field>
        {storageError && <p className="school-error" role="alert">등록을 저장하지 못했습니다. 다시 시도해 주세요.</p>}
        {leave ? (
          <div className="consult-discard" role="alert">
            <p>저장하지 않은 입력을 버리고 이동할까요?</p>
            <div className="consult-actions">
              <button type="button" className="button" autoFocus onClick={() => {
                setLeave(null);
                input.current?.focus();
              }}>
                계속 편집
              </button>
              <button type="button" className="button" onClick={() => {
                leaving.current = true;
                leave();
              }}>
                입력 버리기
              </button>
            </div>
          </div>
        ) : (
          <div className="consult-actions">
            <button type="button" className="button" onClick={close}>취소</button>
            <button className="primary" disabled={!name.trim()}>{initialName ? '저장' : '등록'}</button>
          </div>
        )}
      </form>
    </WorkFrame>
  );
}
