import { useState, type FormEvent } from 'react';
import { UsersRound } from 'lucide-react';
import { useTheme } from './useTheme';
import { AccessEntry } from './AccessEntry';
import { ApiError, send } from './api';

export function StaffLogin({ onLogin, showFilePreview }: { onLogin: () => void; showFilePreview: boolean }) {
  useTheme('system');
  const [email, setEmail] = useState('');
  const [busy, setBusy] = useState(false),
    [error, setError] = useState('');
  async function login(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (busy) return;
    const form = new FormData(e.currentTarget);
    setBusy(true);
    setError('');
    try {
      await send('/auth/sign-in/email', { email: email.trim(), password: form.get('password'), rememberMe: false });
      onLogin();
    } catch (e) {
      setError(
        e instanceof ApiError && e.status === 401
          ? '이메일과 비밀번호를 확인해 주세요.'
          : e instanceof Error ? e.message : '로그인하지 못했습니다. 다시 시도해 주세요.',
      );
    } finally {
      setBusy(false);
    }
  }
  return <AccessEntry title="직원 로그인" description="학원 업무를 시작하려면 직원 계정으로 로그인하세요."
    emailLabel="직원 이메일" email={email} onEmailChange={setEmail} busy={busy} error={error} onSubmit={(e) => void login(e)}
    options={<details className="login-demo">
      <summary>가명 계정 선택</summary>
      <div>
        {[
          ['운영 담당 · 윤서진', 'desk@academy.example'],
          ['강사 · 한도윤', 'teacher@academy.example'],
        ].map(([name, address]) => (
          <button key={address} type="button" className="button compact" onClick={(e) => {
            setEmail(address);
            const password = e.currentTarget.closest('section')?.querySelector<HTMLInputElement>('input[name=password]');
            if (password) { password.value = ''; password.focus(); }
          }}>
            <UsersRound size={14} aria-hidden />
            {name}
          </button>
        ))}
      </div>
      <p>비밀번호는 설치 폴더의 <code>.staff-accounts.env</code>에서 확인할 수 있습니다.</p>
    </details>}
    routes={showFilePreview ? [{href:'/portal/',label:'보호자 포털'},{href:'/portal/?as=student',label:'학생 포털'}] : undefined}
  />;
}
