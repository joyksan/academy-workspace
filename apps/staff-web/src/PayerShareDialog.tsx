import Script from 'next/script';
import { useEffect, useState } from 'react';
import { Link2, MessageCircle, MessageSquareText } from 'lucide-react';
import { Modal } from './ui';
import type { ToastNotice } from './Toast';

export interface InvoiceShare {
  url: string;
  kakaoKey?: string;
}

interface KakaoShareSdk {
  init: (javascriptKey: string) => void;
  isInitialized: () => boolean;
  Share: {
    sendDefault: (message: {
      objectType: 'text';
      text: string;
      link: { webUrl: string; mobileWebUrl: string };
      buttonTitle: string;
    }) => void;
  };
}
declare global {
  interface Window {
    Kakao?: KakaoShareSdk;
  }
}

const message = '학원 청구서입니다. 링크에서 납부 정보를 확인해 주세요.';

export function PayerShareDialog({
  target,
  onClose,
  notify,
}: {
  target: InvoiceShare;
  onClose: () => void;
  notify: (notice: ToastNotice) => void;
}) {
  const [sdkLoaded, setSdkLoaded] = useState(false);
  const kakaoReady = !!target.kakaoKey && (sdkLoaded || !!window.Kakao);
  const [hint, setHint] = useState('');
  const [selectAddress, setSelectAddress] = useState(false);
  const url = target.url;
  const payload = { text: message, url };
  const canShare =
    typeof navigator.share === 'function' && (!navigator.canShare || navigator.canShare(payload));
  const appleMobile =
    /iPad|iPhone|iPod/.test(navigator.userAgent) ||
    (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
  const nativeSms = appleMobile && canShare;
  useEffect(() => {
    setHint('');
    setSelectAddress(false);
  }, [target]);

  async function copy(instruction = '') {
    try {
      await navigator.clipboard.writeText(url);
      onClose();
      notify({ message: '청구서 주소를 복사했습니다.' + (instruction ? ' ' + instruction : '') });
    } catch {
      setSelectAddress(true);
      setHint('아래 주소를 선택해 복사해 주세요.');
    }
  }

  async function systemShare() {
    try {
      await navigator.share(payload);
      onClose();
    } catch (error) {
      if (error instanceof Error && error.name === 'AbortError') return;
      setHint('공유 목록을 열지 못했습니다. 주소를 복사해 전달해 주세요.');
    }
  }

  function shareKakao() {
    const sdk = window.Kakao;
    if (target.kakaoKey && sdk) {
      try {
        if (!sdk.isInitialized()) sdk.init(target.kakaoKey);
        sdk.Share.sendDefault({
          objectType: 'text',
          text: message,
          link: { webUrl: url, mobileWebUrl: url },
          buttonTitle: '청구서 열기',
        });
        onClose();
      } catch {
        setHint('카카오톡을 열지 못했습니다. 주소를 복사해 전달해 주세요.');
      }
    } else if (canShare) {
      void systemShare();
    } else {
      void copy('카카오톡 대화에 붙여 넣어 주세요.');
    }
  }

  return (
    <Modal dismissOnBackdrop closePlacement="header" title="청구서 전달" className="payer-share" onClose={onClose}>
      {target.kakaoKey && !kakaoReady && (
        <Script
          src="https://t1.kakaocdn.net/kakao_js_sdk/2.8.5/kakao.min.js"
          integrity="sha384-v6JKY3z4FUkWq21oZDHZe74YvuPk/WUrVLrDHTBojHXClOSa3iXy7sCXPY1jkFbj"
          crossOrigin="anonymous"
          referrerPolicy="no-referrer"
          onReady={() => setSdkLoaded(!!window.Kakao)}
          onError={() => setSdkLoaded(false)}
        />
      )}
      <p>전달받은 사람은 이 청구 한 건의 납부 정보를 볼 수 있습니다.</p>
      <div className="payer-share-channels">
        <button type="button" onClick={shareKakao}>
          <MessageCircle size={20} aria-hidden />
          <span>
            카카오톡으로 전달
            {!kakaoReady && (
              <small>{canShare ? '공유 목록에서 카카오톡 선택' : '주소를 복사해 대화에 붙여넣기'}</small>
            )}
          </span>
        </button>
        {nativeSms ? (
          <button type="button" onClick={systemShare}>
            <MessageSquareText size={20} aria-hidden />
            <span>SMS 문자로 전달<small>공유 목록에서 메시지 선택</small></span>
          </button>
        ) : (
          <a href={appleMobile ? 'sms:' : 'sms:?body=' + encodeURIComponent(message + '\n' + url)}>
            <MessageSquareText size={20} aria-hidden />
            <span>
              SMS 문자로 전달
              <small>{appleMobile ? '주소 복사 후 문자 앱에서 붙여넣기' : '문자 앱에서 받는 사람 선택'}</small>
            </span>
          </a>
        )}
        <button type="button" onClick={() => void copy()}>
          <Link2 size={20} aria-hidden />
          <span>주소 복사</span>
        </button>
      </div>
      <p role="status">{hint}</p>
      {selectAddress && (
        <input
          className="payer-share-address"
          aria-label="전달할 청구서 주소"
          readOnly
          value={url}
          onFocus={(event) => event.currentTarget.select()}
        />
      )}
    </Modal>
  );
}
